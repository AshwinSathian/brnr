/**
 * The global cap on new chats a UTC day (Auth decision): one Durable Object, named "global", that
 * the Worker asks before each create. It keeps today's count and nothing about who created what.
 * Rooms never call it (Costs decision).
 */
import { DurableObject } from "cloudflare:workers";
import { QuotaStore } from "./store";

type QuotaEnv = Env & { TEST_HOOKS?: string };

export class Quota extends DurableObject<QuotaEnv> {
  private readonly store: QuotaStore;
  /** TEST_HOOKS only: how far this object's clock runs ahead of real time. Always 0 in production. */
  private clock = 0;

  constructor(ctx: DurableObjectState, env: QuotaEnv) {
    super(ctx, env);
    this.store = new QuotaStore(ctx.storage);
    if (env.TEST_HOOKS === "1") ctx.blockConcurrencyWhile(async () => void (this.clock = await this.store.testClock()));
  }

  private today(): string {
    return new Date(Date.now() + this.clock).toISOString().slice(0, 10);
  }

  /** Counts one more chat today if fewer than `cap` were started; false if the cap is reached. */
  take(cap: number): boolean {
    return this.store.take(this.today(), cap);
  }

  /** TEST_HOOKS only. `clock` moves this object's clock; `state` reports it and the stored days. */
  async test(op: string, offsetMs?: number): Promise<{ now: number; days: { day: string; count: number }[] }> {
    if (this.env.TEST_HOOKS !== "1") throw new Error("test hooks are off");
    if (op === "clock" && Number.isSafeInteger(offsetMs)) {
      this.clock = offsetMs as number;
      await this.store.setTestClock(this.clock);
    }
    return { now: Date.now() + this.clock, days: this.store.days() };
  }
}
