/**
 * One drop (docs/plans/drops/PLAN.md): a request link, a one-time note or a contact link. A
 * SQLite-backed Durable Object named dropRef(dropId); it stores no drop id. Like a room it never
 * calls out: the Worker sends pushes with the endpoints this hands back. One alarm purges the drop
 * at its expiry; every call also settles lazily, so a late alarm never serves an expired drop.
 */
import { DurableObject } from "cloudflare:workers";
import {
  ALIAS_IDLE_MS,
  ALIAS_KNOCKS_PER_HOUR,
  ALIAS_MAX_PENDING,
  ALIAS_MAX_PUSH,
  DROP_TTL_MS,
  dropHasTtl,
  type DropKind,
  type DropManageOp,
  type DropState,
  type DropStatusDto,
  type DropTakeDto,
  type DropTakeOptions,
  type DropTtlOption,
} from "@brnr/contracts";
import { DropStore, type DropRow } from "./store";

type DropEnv = Env & { TEST_HOOKS?: string };
const HOUR_MS = 3_600_000;

export type DropRefusal = "GONE" | "FORBIDDEN" | "FULL" | "PAUSED" | "TOO_MANY" | "WRONG_KIND";
type Result<T> = { ok: true; value: T } | { ok: false; code: DropRefusal };
const refuse = (code: DropRefusal): { ok: false; code: DropRefusal } => ({ ok: false, code });

export class Drop extends DurableObject<DropEnv> {
  private readonly store: DropStore;
  /** TEST_HOOKS only: how far this object's clock runs ahead of real time. Always 0 in production. */
  private clock = 0;

  constructor(ctx: DurableObjectState, env: DropEnv) {
    super(ctx, env);
    this.store = new DropStore(ctx.storage);
    if (env.TEST_HOOKS === "1") ctx.blockConcurrencyWhile(async () => void (this.clock = await this.store.testClock()));
  }

  private now(): number {
    return Date.now() + this.clock;
  }

  /** The drop while it lives; an expired one is purged here, so callers see it as missing. */
  private async live(): Promise<DropRow | null> {
    const d = this.store.drop();
    if (!d) return null;
    if (this.now() < d.expires_at && d.state !== "gone") return d;
    await this.store.purge();
    return null;
  }

  private async scheduleAlarm(at: number): Promise<void> {
    const real = at - this.clock;
    if ((await this.store.getAlarm()) !== real) await this.store.setAlarm(real);
  }

  async alarm(): Promise<void> {
    const d = this.store.drop();
    if (!d) return;
    if (this.now() >= d.expires_at || d.state === "gone") return this.store.purge();
    await this.scheduleAlarm(d.expires_at);
  }

  private async owned(ownerHash: string): Promise<Result<DropRow>> {
    const d = await this.live();
    // A missing drop and a wrong secret look the same, so an id alone confirms nothing.
    if (!d || d.owner_hash !== ownerHash) return refuse("FORBIDDEN");
    return { ok: true, value: d };
  }

  async create(input: { kind: DropKind; ownerHash: string; ttl?: DropTtlOption; note?: string }): Promise<boolean> {
    const now = this.now();
    const expiresAt = now + (dropHasTtl(input.kind) ? DROP_TTL_MS[input.ttl ?? "1h"] : ALIAS_IDLE_MS);
    const created = this.store.create({
      kind: input.kind,
      ownerHash: input.ownerHash,
      state: "open",
      now,
      expiresAt,
      note: input.kind === "note" ? (input.note ?? null) : null,
    });
    if (created) await this.scheduleAlarm(expiresAt);
    return created;
  }

  async status(): Promise<DropStatusDto | null> {
    const d = await this.live();
    return d ? { kind: d.kind as DropKind, state: d.state as DropState, expiresAt: d.expires_at } : null;
  }

  /** A request's one answer. */
  async put(sealed: string): Promise<Result<null>> {
    const d = await this.live();
    if (!d) return refuse("GONE");
    if (d.kind !== "request") return refuse("WRONG_KIND");
    if (d.state !== "open") return refuse("FULL");
    this.store.putItem({ id: crypto.randomUUID(), at: this.now(), sealed });
    this.store.setState("filled");
    return { ok: true, value: null };
  }

  /** Whether a knock would be taken now: checked before the room spends the chat's one knock. */
  async canKnock(): Promise<Result<null>> {
    const d = await this.live();
    if (!d) return refuse("GONE");
    if (d.kind !== "alias") return refuse("WRONG_KIND");
    if (d.state === "paused") return refuse("PAUSED");
    if (this.store.itemCount() >= ALIAS_MAX_PENDING) return refuse("FULL");
    const now = this.now();
    if (now - d.window_start < HOUR_MS && d.window_knocks >= ALIAS_KNOCKS_PER_HOUR) return refuse("TOO_MANY");
    return { ok: true, value: null };
  }

  /** Stores a knock; hands back the endpoints to push to. */
  async knock(sealed: string): Promise<Result<string[]>> {
    const ok = await this.canKnock();
    if (!ok.ok) return ok;
    const d = this.store.drop()!;
    const now = this.now();
    const fresh = now - d.window_start >= HOUR_MS;
    this.store.countKnock(fresh ? now : d.window_start, fresh ? 1 : d.window_knocks + 1);
    this.store.putItem({ id: crypto.randomUUID(), at: now, sealed });
    return { ok: true, value: this.store.endpoints() };
  }

  /**
   * The owner's items. Acked items are deleted first. Without keep, a request's answer is handed
   * over once and the request is done, and a contact link's knocks are deleted as they are handed
   * over. With keep, they stay until acked; a request whose answer is acked is done. A vault's one
   * backup always stays. Contact links and vaults restart their idle clock.
   */
  async take(ownerHash: string, opts: DropTakeOptions = {}): Promise<Result<DropTakeDto>> {
    const r = await this.owned(ownerHash);
    if (!r.ok) return r;
    const d = r.value;
    if (d.kind === "note") return refuse("WRONG_KIND");
    let state = d.state as DropState;
    const consumable = d.kind !== "vault";
    if (consumable && opts.ack?.length) this.store.deleteItems([...opts.ack]);
    const items = this.store.items();
    if (consumable && !opts.keep) this.store.deleteItems(items.map((i) => i.id));
    let expiresAt = d.expires_at;
    // A request is done once its answer has left: handed over without keep, or acked.
    if (d.kind === "request" && state === "filled" && (items.length > 0 ? !opts.keep : true)) {
      state = "done";
      this.store.setState(state);
    }
    if (!dropHasTtl(d.kind as DropKind)) expiresAt = await this.renew();
    return { ok: true, value: { state, expiresAt, items } };
  }

  /** A vault's backup, replacing the one before; only its owner writes. */
  async save(ownerHash: string, sealed: string): Promise<Result<DropStatusDto>> {
    const r = await this.owned(ownerHash);
    if (!r.ok) return r;
    if (r.value.kind !== "vault") return refuse("WRONG_KIND");
    this.store.deleteItems(this.store.items().map((i) => i.id));
    this.store.putItem({ id: crypto.randomUUID(), at: this.now(), sealed });
    await this.renew();
    return { ok: true, value: (await this.status())! };
  }

  /** Restarts an idle-expiring drop's 30 days. */
  private async renew(): Promise<number> {
    const expiresAt = this.now() + ALIAS_IDLE_MS;
    this.store.setExpiresAt(expiresAt);
    await this.scheduleAlarm(expiresAt);
    return expiresAt;
  }

  /** A note's ciphertext, once. The note is gone after. */
  async read(): Promise<Result<string>> {
    const d = await this.live();
    if (!d || d.kind !== "note" || d.state !== "open") return refuse("GONE");
    const note = this.store.takeNote();
    await this.store.purge();
    return note ? { ok: true, value: note } : refuse("GONE");
  }

  async manage(ownerHash: string, op: DropManageOp, endpoint?: string): Promise<Result<DropStatusDto>> {
    const r = await this.owned(ownerHash);
    if (!r.ok) return r;
    const d = r.value;
    if (op === "close") {
      await this.store.purge();
      return { ok: true, value: { kind: d.kind as DropKind, state: "gone", expiresAt: this.now() } };
    }
    if (d.kind !== "alias") return refuse("WRONG_KIND");
    if (op === "pause") this.store.setState("paused");
    if (op === "resume") this.store.setState("open");
    if (op === "subscribe" && endpoint && !this.store.addEndpoint(endpoint, ALIAS_MAX_PUSH)) return refuse("TOO_MANY");
    if (op === "unsubscribe" && endpoint) this.store.removeEndpoint(endpoint);
    await this.renew();
    return { ok: true, value: (await this.status())! };
  }

  /** The push service said this endpoint is gone (404 or 410). */
  async forgetEndpoint(endpoint: string): Promise<void> {
    if (this.store.drop()) this.store.removeEndpoint(endpoint);
  }

  /** TEST_HOOKS only. `clock` moves this object's clock; `alarm` runs the alarm; every op reports the state. */
  async test(op: string, offsetMs?: number): Promise<{ now: number; exists: boolean; items: number; endpoints: string[]; alarmAt: number | null }> {
    if (this.env.TEST_HOOKS !== "1") throw new Error("test hooks are off");
    if (op === "clock" && Number.isSafeInteger(offsetMs)) {
      this.clock = offsetMs as number;
      await this.store.setTestClock(this.clock);
    } else if (op === "alarm") await this.alarm();
    const exists = this.store.drop() !== null;
    const alarm = await this.store.getAlarm();
    return {
      now: this.now(),
      exists,
      items: exists ? this.store.itemCount() : 0,
      endpoints: exists ? this.store.endpoints() : [],
      alarmAt: alarm === null ? null : alarm + this.clock,
    };
  }
}
