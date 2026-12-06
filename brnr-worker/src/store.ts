/**
 * Every write a room makes goes through this file (scripts/guards.mjs fails on `sql.exec` or
 * `storage.` anywhere else). Durable Object storage keeps 30 days of point-in-time recovery,
 * deleted rows included, so only what the plan's "Blind storage" decision lists is ever written:
 * chat timing and state; per seat a random participantId, boxPk, SHA-256(seatSecret) and state;
 * the creator's bundle (public keys); per message the canonical MessageV3 without
 * `ad.conversationId`, random ids, the sender's seat letter, times and the burn flag; and the
 * end tombstone. No chat code, IP, nickname or plaintext.
 *
 * Tables are WITHOUT ROWID with no secondary index, so a stored message costs one row written.
 */

export type SeatLetter = "a" | "b";
export type ChatState = "open" | "ended";

export type ChatRow = {
  state: ChatState;
  ttl_option: string;
  ttl_sec: number;
  created_at: number;
  ends_at: number;
  units: number;
  outsider_units: number;
  absent_since: number | null;
  swept_at: number;
  end_reason: string | null;
  ended_by: SeatLetter | null;
  ended_at: number | null;
};

export type SeatRow = {
  letter: SeatLetter;
  participant_id: string;
  box_pk: string;
  secret_hash: string;
  state: "active" | "left";
  claimed_at: number;
  creator: number;
  reports: number;
};

export type MessageRow = {
  id: string;
  client_id: string | null;
  sender: SeatLetter;
  body: string;
  created_at: number;
  expires_at: number;
  burn: number;
};

/** Schema v1. Created only when a chat is created, so a lookup of a missing chat writes nothing. */
const SCHEMA_V1 = `
CREATE TABLE chat (
  k INTEGER PRIMARY KEY CHECK (k = 1),
  schema INTEGER NOT NULL,
  state TEXT NOT NULL,
  ttl_option TEXT NOT NULL,
  ttl_sec INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  units INTEGER NOT NULL,
  outsider_units INTEGER NOT NULL,
  absent_since INTEGER,
  swept_at INTEGER NOT NULL,
  end_reason TEXT,
  ended_by TEXT,
  ended_at INTEGER
);
CREATE TABLE seat (
  letter TEXT PRIMARY KEY,
  participant_id TEXT NOT NULL,
  box_pk TEXT NOT NULL,
  secret_hash TEXT NOT NULL,
  state TEXT NOT NULL,
  claimed_at INTEGER NOT NULL,
  creator INTEGER NOT NULL,
  reports INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;
CREATE TABLE bundle (
  k INTEGER PRIMARY KEY CHECK (k = 1),
  json TEXT NOT NULL
);
CREATE TABLE message (
  id TEXT PRIMARY KEY,
  seq INTEGER NOT NULL,
  client_id TEXT,
  sender TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  burn INTEGER NOT NULL
) WITHOUT ROWID;
`;

/**
 * TEST_METRICS only (C7): what a room has cost, kept through hibernation and the purge.
 * `rowsWritten` counts SQL rows written through Store.write(); alarm sets, the purge's deleteAll
 * and the metrics' own KV puts are left out, so it understates Cloudflare's count by a few a chat.
 */
export type Metrics = { fetch: number; ws: number; alarm: number; boots: number; rowsWritten: number };
const NO_METRICS: Metrics = { fetch: 0, ws: 0, alarm: 0, boots: 0, rowsWritten: 0 };

/**
 * Runs a statement that writes and returns the rows it wrote. The cursor is drained first: its
 * count is "so far".
 */
function run(sql: SqlStorage, query: string, ...bindings: SqlStorageValue[]): number {
  const cursor = sql.exec(query, ...bindings);
  cursor.toArray();
  return cursor.rowsWritten;
}

/** TEST_HOOKS only: a room's or Quota's clock offset, kept so it outlives an eviction. */
async function testClock(storage: DurableObjectStorage): Promise<number> {
  return (await storage.get<number>("test-clock")) ?? 0;
}

/**
 * One room's storage. `PRAGMA user_version` isn't available in Durable Object SQLite, so the
 * schema is found by reading `sqlite_master` (a read, never a write) and its version sits in the
 * chat row.
 */
export class Store {
  private readonly sql: SqlStorage;
  /** Rows written since the last countInvocation(), for C7's metrics. */
  private writes = 0;
  /** TEST_HOOKS only: the metrics, loaded once by loadMetrics() and written through on each count. */
  private counted: Metrics = { ...NO_METRICS };

  constructor(private readonly storage: DurableObjectStorage) {
    this.sql = storage.sql;
  }

  /** Every write goes through here, so C7 can count rows written. */
  private write(query: string, ...bindings: SqlStorageValue[]): number {
    const n = run(this.sql, query, ...bindings);
    this.writes += n;
    return n;
  }

  hasSchema(): boolean {
    return this.sql.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'chat'").toArray().length > 0;
  }

  chat(): ChatRow | null {
    if (!this.hasSchema()) return null;
    return (this.sql.exec<ChatRow>(
      "SELECT state, ttl_option, ttl_sec, created_at, ends_at, units, outsider_units, absent_since, swept_at, end_reason, ended_by, ended_at FROM chat",
    ).toArray()[0] ?? null);
  }

  /** Creates schema v1, the chat and the creator's seat (letter a). False if a chat exists. */
  create(input: {
    ttlOption: string;
    ttlSec: number;
    now: number;
    endsAt: number;
    units: number;
    absentSince: number | null;
    participantId: string;
    boxPk: string;
    secretHash: string;
  }): boolean {
    if (this.hasSchema()) return false;
    this.storage.transactionSync(() => {
      this.write(SCHEMA_V1);
      this.write(
        "INSERT INTO chat (k, schema, state, ttl_option, ttl_sec, created_at, ends_at, units, outsider_units, absent_since, swept_at) VALUES (1, 1, 'open', ?, ?, ?, ?, ?, 0, ?, ?)",
        input.ttlOption,
        input.ttlSec,
        input.now,
        input.endsAt,
        input.units,
        input.absentSince,
        input.now,
      );
      this.write(
        "INSERT INTO seat (letter, participant_id, box_pk, secret_hash, state, claimed_at, creator) VALUES ('a', ?, ?, ?, 'active', ?, 1)",
        input.participantId,
        input.boxPk,
        input.secretHash,
        input.now,
      );
    });
    return true;
  }

  /**
   * Adds `n` units only if the total stays at or under `cap`, in one statement, and says whether it
   * did. Called before the work it pays for, so a refusal leaves the count where it was.
   */
  spend(n: number, cap: number): boolean {
    return this.write("UPDATE chat SET units = units + ? WHERE units + ? <= ?", n, n, cap) > 0;
  }

  /**
   * Work from someone not seated (a lookup, an upgrade, a block before its secret is checked, a
   * frame before a hello) also draws on its own pool, `poolCap` units, so outsiders can't use up
   * the chat's budget. False, with nothing written, when either total would pass its cap.
   */
  spendOutsider(n: number, poolCap: number, cap: number): boolean {
    return (
      this.write(
        "UPDATE chat SET units = units + ?, outsider_units = outsider_units + ? WHERE outsider_units + ? <= ? AND units + ? <= ?",
        n,
        n,
        n,
        poolCap,
        n,
        cap,
      ) > 0
    );
  }

  /** Session grace: when the last socket left, or null while someone is here. Writes only on change. */
  setAbsentSince(at: number | null): void {
    if (at === null) this.write("UPDATE chat SET absent_since = NULL WHERE absent_since IS NOT NULL");
    else this.write("UPDATE chat SET absent_since = ? WHERE absent_since IS NULL", at);
  }

  /**
   * Ends the chat and keeps only the tombstone: the chat row (reason, seat letter, times) and the
   * seats' random ids, which name who ended it. Messages and the bundle go, and each seat's secret
   * hash is cleared, so no seat can act again.
   */
  end(reason: string, by: SeatLetter | null, now: number): boolean {
    let ended = false;
    this.storage.transactionSync(() => {
      ended =
        this.write(
          "UPDATE chat SET state = 'ended', end_reason = ?, ended_by = ?, ended_at = ?, absent_since = NULL WHERE state = 'open'",
          reason,
          by,
          now,
        ) > 0;
      if (!ended) return;
      this.write("DELETE FROM message");
      this.write("DELETE FROM bundle");
      this.write("UPDATE seat SET secret_hash = ''");
    });
    return ended;
  }

  seats(): SeatRow[] {
    return this.sql
      .exec<SeatRow>("SELECT letter, participant_id, box_pk, secret_hash, state, claimed_at, creator, reports FROM seat ORDER BY letter")
      .toArray();
  }

  claimSeat(letter: SeatLetter, participantId: string, boxPk: string, secretHash: string, now: number): void {
    this.write(
      "INSERT INTO seat (letter, participant_id, box_pk, secret_hash, state, claimed_at, creator) VALUES (?, ?, ?, ?, 'active', ?, 0)",
      letter,
      participantId,
      boxPk,
      secretHash,
      now,
    );
  }

  /** Counts one more report from this seat if it has filed fewer than `cap`; false, writing nothing, if not. */
  takeReport(letter: SeatLetter, cap: number): boolean {
    return this.write("UPDATE seat SET reports = reports + 1 WHERE letter = ? AND reports < ?", letter, cap) > 0;
  }

  /** A seat that leaves is gone for good (D2): it still counts toward two, but its secret is cleared. */
  /**
   * Marks that this chat knocked on a contact link (docs/plans/drops): one knock per chat, so one
   * Turnstile-checked create buys one knock. False when it already had. A flag, no drop id.
   */
  async markKnocked(): Promise<boolean> {
    if (await this.storage.get<number>("knocked")) return false;
    await this.storage.put("knocked", 1);
    return true;
  }

  leaveSeat(letter: SeatLetter): void {
    this.write("UPDATE seat SET state = 'left', secret_hash = '' WHERE letter = ?", letter);
  }

  bundle(): string | null {
    return this.sql.exec<{ json: string }>("SELECT json FROM bundle").toArray()[0]?.json ?? null;
  }

  putBundle(json: string): void {
    this.write("INSERT INTO bundle (k, json) VALUES (1, ?)", json);
  }

  /** The message this sender already stored under `clientId`, if any (a resend). */
  sent(sender: SeatLetter, clientId: string): MessageRow | null {
    return (
      this.sql
        .exec<MessageRow>(
          "SELECT id, client_id, sender, body, created_at, expires_at, burn FROM message WHERE sender = ? AND client_id = ?",
          sender,
          clientId,
        )
        .toArray()[0] ?? null
    );
  }

  putMessage(m: MessageRow): void {
    this.write(
      // seq keeps the order messages were stored in; ids are random and createdAt repeats within
      // a millisecond. MAX scans at most the chat's 500 rows, and writes nothing extra.
      "INSERT INTO message (id, seq, client_id, sender, body, created_at, expires_at, burn) VALUES (?, (SELECT COALESCE(MAX(seq), 0) + 1 FROM message), ?, ?, ?, ?, ?, ?)",
      m.id,
      m.client_id,
      m.sender,
      m.body,
      m.created_at,
      m.expires_at,
      m.burn,
    );
  }

  /** One live message, or null. */
  message(id: string, now: number): MessageRow | null {
    return (
      this.sql
        .exec<MessageRow>(
          "SELECT id, client_id, sender, body, created_at, expires_at, burn FROM message WHERE id = ? AND expires_at > ?",
          id,
          now,
        )
        .toArray()[0] ?? null
    );
  }

  deleteMessage(id: string): void {
    this.write("DELETE FROM message WHERE id = ?", id);
  }

  /** Live messages and their stored bytes, for the 500-message and 2 MiB caps. */
  liveTotals(now: number): { count: number; bytes: number } {
    const row = this.sql
      .exec<{ count: number; bytes: number | null }>(
        "SELECT COUNT(*) AS count, SUM(LENGTH(CAST(body AS BLOB))) AS bytes FROM message WHERE expires_at > ?",
        now,
      )
      .one();
    return { count: row.count, bytes: row.bytes ?? 0 };
  }

  /** The earliest expiry that comes before the chat's end, or null: only those need a sweep. */
  nextExpiry(): number | null {
    return (
      this.sql
        .exec<{ at: number | null }>("SELECT MIN(expires_at) AS at FROM message WHERE expires_at < (SELECT ends_at FROM chat)")
        .one().at ?? null
    );
  }

  /** Deletes expired rows and records the sweep. Reads already hide them, so this only frees space. */
  sweep(now: number): void {
    this.storage.transactionSync(() => {
      this.write("DELETE FROM message WHERE expires_at <= ?", now);
      this.write("UPDATE chat SET swept_at = ?", now);
    });
  }

  /** The room's single alarm, in real time. */
  getAlarm(): Promise<number | null> {
    return this.storage.getAlarm();
  }

  setAlarm(at: number): Promise<void> {
    return this.storage.setAlarm(at);
  }

  /**
   * Removes everything this room ever stored: the final purge. Under TEST_HOOKS the metrics are
   * put back, so C7 can count the purge's own alarm.
   */
  async purge(keepMetrics: boolean): Promise<void> {
    await this.storage.deleteAlarm();
    await this.storage.deleteAll();
    if (keepMetrics) await this.storage.put("test-metrics", this.metrics());
  }

  testClock(): Promise<number> {
    return testClock(this.storage);
  }

  setTestClock(offset: number): Promise<void> {
    return this.storage.put("test-clock", offset);
  }

  /** TEST_HOOKS only: reads the metrics into memory; the constructor calls it once. */
  async loadMetrics(): Promise<void> {
    this.counted = { ...NO_METRICS, ...(await this.storage.get<Metrics>("test-metrics")) };
  }

  /** TEST_HOOKS only: the room's metrics so far, rows written since the last count included. */
  metrics(): Metrics {
    return { ...this.counted, rowsWritten: this.counted.rowsWritten + this.writes };
  }

  /**
   * TEST_HOOKS only: counts one invocation (or a constructor run) and the rows it wrote. Written
   * through without a read, so the count outlives hibernation and costs the test little.
   */
  countInvocation(kind: "fetch" | "ws" | "alarm" | "boots"): Promise<void> {
    this.counted = this.metrics();
    this.writes = 0;
    this.counted[kind] += 1;
    return this.storage.put("test-metrics", this.counted);
  }

  databaseSize(): number {
    return this.sql.databaseSize;
  }

  /** Live messages, in the order they were stored. Expired rows are hidden even before the sweep deletes them. */
  liveMessages(now: number): MessageRow[] {
    return this.sql
      .exec<MessageRow>(
        "SELECT id, client_id, sender, body, created_at, expires_at, burn FROM message WHERE expires_at > ? ORDER BY seq",
        now,
      )
      .toArray();
  }
}

/**
 * The `Quota` object's storage: one row, today's count of new chats across all users, under the
 * daily cap (Auth decision). Nothing about who created what. Rows for other days are deleted.
 */
export class QuotaStore {
  private readonly sql: SqlStorage;

  constructor(private readonly storage: DurableObjectStorage) {
    this.sql = storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS day_count (day TEXT PRIMARY KEY, count INTEGER NOT NULL) WITHOUT ROWID");
  }

  /** Counts one more chat on `day` if fewer than `cap` were started; false, writing nothing, if not. */
  take(day: string, cap: number): boolean {
    return this.storage.transactionSync(() => {
      run(this.sql, "DELETE FROM day_count WHERE day <> ?", day);
      return (
        run(
          this.sql,
          "INSERT INTO day_count (day, count) SELECT ?, 1 WHERE ? > 0 ON CONFLICT (day) DO UPDATE SET count = count + 1 WHERE count < ?",
          day,
          cap,
          cap,
        ) > 0
      );
    });
  }

  days(): { day: string; count: number }[] {
    return this.sql.exec<{ day: string; count: number }>("SELECT day, count FROM day_count").toArray();
  }

  testClock(): Promise<number> {
    return testClock(this.storage);
  }

  setTestClock(offset: number): Promise<void> {
    return this.storage.put("test-clock", offset);
  }
}

export type StoredReport = { id: string; sealed: string; expires_day: string };

/**
 * The `ReportInbox` object's storage (Reports decision): per report only a random id, the blob
 * sealed to the reviewer's key, and the last UTC day it is kept. Nothing else, so the chat code,
 * the plaintext and who filed it never reach storage in the clear.
 */
export class ReportStore {
  private readonly sql: SqlStorage;

  constructor(private readonly storage: DurableObjectStorage) {
    this.sql = storage.sql;
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS report (id TEXT PRIMARY KEY, sealed TEXT NOT NULL, expires_day TEXT NOT NULL) WITHOUT ROWID",
    );
  }

  /**
   * Deletes reports kept past their last day, then stores this one if fewer than `cap` remain.
   * False, storing nothing, at the cap.
   */
  put(report: StoredReport, today: string, cap: number): boolean {
    return this.storage.transactionSync(() => {
      run(this.sql, "DELETE FROM report WHERE expires_day < ?", today);
      if (this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM report").one().n >= cap) return false;
      run(this.sql, "INSERT INTO report (id, sealed, expires_day) VALUES (?, ?, ?)", report.id, report.sealed, report.expires_day);
      return true;
    });
  }

  /** Up to `limit` reports still kept today, in id order, after `after`. */
  list(today: string, after: string, limit: number): StoredReport[] {
    return this.sql
      .exec<StoredReport>(
        "SELECT id, sealed, expires_day FROM report WHERE expires_day >= ? AND id > ? ORDER BY id LIMIT ?",
        today,
        after,
        limit,
      )
      .toArray();
  }

  /** Deletes these reports; returns how many there were. */
  delete(ids: string[]): number {
    return this.storage.transactionSync(() => ids.reduce((n, id) => n + run(this.sql, "DELETE FROM report WHERE id = ?", id), 0));
  }

  /** Deletes reports kept past their last day. */
  expire(today: string): void {
    run(this.sql, "DELETE FROM report WHERE expires_day < ?", today);
  }

  /** The earliest last day of any stored report, or null. */
  firstExpiry(): string | null {
    return this.sql.exec<{ d: string | null }>("SELECT MIN(expires_day) AS d FROM report").one().d;
  }

  count(): number {
    return this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM report").one().n;
  }

  getAlarm(): Promise<number | null> {
    return this.storage.getAlarm();
  }

  setAlarm(at: number): Promise<void> {
    return this.storage.setAlarm(at);
  }

  deleteAlarm(): Promise<void> {
    return this.storage.deleteAlarm();
  }

  testClock(): Promise<number> {
    return testClock(this.storage);
  }

  setTestClock(offset: number): Promise<void> {
    return this.storage.put("test-clock", offset);
  }
}

export type DropRow = {
  kind: string;
  owner_hash: string;
  state: string;
  created_at: number;
  expires_at: number;
  note: string | null;
  window_start: number;
  window_knocks: number;
};

export type DropItemRow = { id: string; at: number; sealed: string };

/**
 * One `Drop` object's storage (docs/plans/drops/PLAN.md): the kind, SHA-256(ownerSecret), state
 * and times; sealed items and a note's ciphertext, which only the link holder's key opens; and a
 * contact link's push endpoints. No drop id, label, IP or plaintext.
 */
export class DropStore {
  private readonly sql: SqlStorage;

  constructor(private readonly storage: DurableObjectStorage) {
    this.sql = storage.sql;
  }

  private hasSchema(): boolean {
    return this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'drop_row'").one().n > 0;
  }

  drop(): DropRow | null {
    if (!this.hasSchema()) return null;
    return this.sql.exec<DropRow>("SELECT kind, owner_hash, state, created_at, expires_at, note, window_start, window_knocks FROM drop_row").toArray()[0] ?? null;
  }

  /** False when this drop already exists. */
  create(d: { kind: string; ownerHash: string; state: string; now: number; expiresAt: number; note: string | null }): boolean {
    if (this.hasSchema()) return false;
    this.storage.transactionSync(() => {
      this.sql.exec(`CREATE TABLE drop_row (
        k INTEGER PRIMARY KEY CHECK (k = 1), kind TEXT NOT NULL, owner_hash TEXT NOT NULL, state TEXT NOT NULL,
        created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, note TEXT,
        window_start INTEGER NOT NULL, window_knocks INTEGER NOT NULL)`);
      this.sql.exec("CREATE TABLE item (id TEXT PRIMARY KEY, at INTEGER NOT NULL, sealed TEXT NOT NULL) WITHOUT ROWID");
      this.sql.exec("CREATE TABLE push (endpoint TEXT PRIMARY KEY) WITHOUT ROWID");
      run(
        this.sql,
        "INSERT INTO drop_row (k, kind, owner_hash, state, created_at, expires_at, note, window_start, window_knocks) VALUES (1, ?, ?, ?, ?, ?, ?, ?, 0)",
        d.kind,
        d.ownerHash,
        d.state,
        d.now,
        d.expiresAt,
        d.note,
        d.now,
      );
    });
    return true;
  }

  setState(state: string): void {
    run(this.sql, "UPDATE drop_row SET state = ?", state);
  }

  setExpiresAt(at: number): void {
    run(this.sql, "UPDATE drop_row SET expires_at = ?", at);
  }

  /** Counts one knock in the hour that started at `windowStart` (a new hour resets the count). */
  countKnock(windowStart: number, knocks: number): void {
    run(this.sql, "UPDATE drop_row SET window_start = ?, window_knocks = ?", windowStart, knocks);
  }

  items(): DropItemRow[] {
    return this.sql.exec<DropItemRow>("SELECT id, at, sealed FROM item ORDER BY at, id").toArray();
  }

  itemCount(): number {
    return this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM item").one().n;
  }

  putItem(item: DropItemRow): void {
    run(this.sql, "INSERT INTO item (id, at, sealed) VALUES (?, ?, ?)", item.id, item.at, item.sealed);
  }

  deleteItems(ids: string[]): void {
    this.storage.transactionSync(() => {
      for (const id of ids) run(this.sql, "DELETE FROM item WHERE id = ?", id);
    });
  }

  /** Reads the note and deletes it in one step. */
  takeNote(): string | null {
    return this.storage.transactionSync(() => {
      const note = this.sql.exec<{ note: string | null }>("SELECT note FROM drop_row").one().note;
      run(this.sql, "UPDATE drop_row SET note = NULL, state = 'done'");
      return note;
    });
  }

  endpoints(): string[] {
    return this.sql.exec<{ endpoint: string }>("SELECT endpoint FROM push").toArray().map((r) => r.endpoint);
  }

  addEndpoint(endpoint: string, cap: number): boolean {
    return this.storage.transactionSync(() => {
      if (this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM push WHERE endpoint = ?", endpoint).one().n > 0) return true;
      if (this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM push").one().n >= cap) return false;
      run(this.sql, "INSERT INTO push (endpoint) VALUES (?)", endpoint);
      return true;
    });
  }

  removeEndpoint(endpoint: string): void {
    run(this.sql, "DELETE FROM push WHERE endpoint = ?", endpoint);
  }

  /** Deletes everything, the alarm included. */
  purge(): Promise<void> {
    return this.storage.deleteAll();
  }

  getAlarm(): Promise<number | null> {
    return this.storage.getAlarm();
  }

  setAlarm(at: number): Promise<void> {
    return this.storage.setAlarm(at);
  }

  testClock(): Promise<number> {
    return testClock(this.storage);
  }

  setTestClock(offset: number): Promise<void> {
    return this.storage.put("test-clock", offset);
  }
}
