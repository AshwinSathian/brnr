/**
 * `ReportInbox` (Reports decision): one Durable Object, named "global", that keeps sealed reports
 * for 30 days, at most 500 at once. It never sees a report's contents: the Worker seals them to a
 * key that never touches Cloudflare before calling here. Rooms never call it (Costs decision).
 */
import { DurableObject } from "cloudflare:workers";
import { ReportStore, type StoredReport } from "./store";

/** Reports kept at once, across all chats. */
export const REPORT_CAP = 500;
/** Days a report is kept: through the UTC day 30 days after it was filed. */
const KEEP_DAYS = 30;
const DAY_MS = 86_400_000;
/** Reports a page; 500 fit in 5 admin requests, under the 10 a minute every IP gets. */
const PAGE = 100;

type InboxEnv = Env & { TEST_HOOKS?: string };
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export class ReportInbox extends DurableObject<InboxEnv> {
  private readonly store: ReportStore;
  /** TEST_HOOKS only: how far this object's clock runs ahead of real time. Always 0 in production. */
  private clock = 0;

  constructor(ctx: DurableObjectState, env: InboxEnv) {
    super(ctx, env);
    this.store = new ReportStore(ctx.storage);
    if (env.TEST_HOOKS === "1") ctx.blockConcurrencyWhile(async () => void (this.clock = await this.store.testClock()));
  }

  private now(): number {
    return Date.now() + this.clock;
  }

  /** Stores a sealed report under `id`; false at the cap. */
  async put(id: string, sealed: string): Promise<boolean> {
    const now = this.now();
    const stored = this.store.put({ id, sealed, expires_day: dayOf(now + KEEP_DAYS * DAY_MS) }, dayOf(now), REPORT_CAP);
    if (stored) await this.scheduleAlarm();
    return stored;
  }

  /** A page of reports still kept, in id order after `after`; `next` is set when more follow. */
  list(after: string): { reports: { id: string; sealed: string; expiresDay: string }[]; next?: string } {
    // One row more than a page says whether another page follows.
    const rows = this.store.list(dayOf(this.now()), after, PAGE + 1);
    const reports = rows.slice(0, PAGE).map((r: StoredReport) => ({ id: r.id, sealed: r.sealed, expiresDay: r.expires_day }));
    return rows.length > PAGE ? { reports, next: reports[PAGE - 1]!.id } : { reports };
  }

  /** Deletes these reports; returns how many there were. */
  delete(ids: string[]): number {
    return this.store.delete(ids);
  }

  /** Deletes what has expired and sets the next alarm. */
  async alarm(): Promise<void> {
    this.store.expire(dayOf(this.now()));
    await this.scheduleAlarm();
  }

  /** The alarm runs at the start of the UTC day after the earliest last day, or not at all. */
  private async scheduleAlarm(): Promise<void> {
    const first = this.store.firstExpiry();
    if (first === null) return this.store.deleteAlarm();
    const at = Date.parse(`${first}T00:00:00Z`) + DAY_MS - this.clock;
    if ((await this.store.getAlarm()) !== at) await this.store.setAlarm(at);
  }

  /**
   * TEST_HOOKS only. `clock` moves this object's clock, `alarm` runs the alarm now, `fill` stores
   * `n` copies of `sealed` under new ids (C8's paging and cap cases), `state` reports the alarm,
   * the clock and the row count.
   */
  async test(op: string, data: { offsetMs?: number; n?: number; sealed?: string }): Promise<{ alarmAt: number | null; now: number; rows: number }> {
    if (this.env.TEST_HOOKS !== "1") throw new Error("test hooks are off");
    if (op === "clock" && Number.isSafeInteger(data.offsetMs)) {
      this.clock = data.offsetMs as number;
      await this.store.setTestClock(this.clock);
    } else if (op === "alarm") await this.alarm();
    else if (op === "fill" && Number.isSafeInteger(data.n))
      for (let i = 0; i < (data.n as number); i++) await this.put(crypto.randomUUID(), String(data.sealed ?? "placeholder"));
    const alarm = await this.store.getAlarm();
    return { alarmAt: alarm === null ? null : alarm + this.clock, now: this.now(), rows: this.store.count() };
  }
}
