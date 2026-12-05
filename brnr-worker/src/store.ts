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
  creator INTEGER NOT NULL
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

/** Whether a statement changed a row. The cursor is drained first: its count is "so far". */
function written(cursor: SqlStorageCursor<Record<string, SqlStorageValue>>): boolean {
  cursor.toArray();
  return cursor.rowsWritten > 0;
}

/**
 * One room's storage. `PRAGMA user_version` isn't available in Durable Object SQLite, so the
 * schema is found by reading `sqlite_master` (a read, never a write) and its version sits in the
 * chat row.
 */
export class Store {
  private readonly sql: SqlStorage;

  constructor(private readonly storage: DurableObjectStorage) {
    this.sql = storage.sql;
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
      this.sql.exec(SCHEMA_V1);
      this.sql.exec(
        "INSERT INTO chat (k, schema, state, ttl_option, ttl_sec, created_at, ends_at, units, outsider_units, absent_since, swept_at) VALUES (1, 1, 'open', ?, ?, ?, ?, ?, 0, ?, ?)",
        input.ttlOption,
        input.ttlSec,
        input.now,
        input.endsAt,
        input.units,
        input.absentSince,
        input.now,
      );
      this.sql.exec(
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
    return written(this.sql.exec("UPDATE chat SET units = units + ? WHERE units + ? <= ?", n, n, cap));
  }

  /**
   * Work from someone not seated (a lookup, an upgrade, a block before its secret is checked, a
   * frame before a hello) also draws on its own pool, `poolCap` units, so outsiders can't use up
   * the chat's budget. False, with nothing written, when either total would pass its cap.
   */
  spendOutsider(n: number, poolCap: number, cap: number): boolean {
    return written(
      this.sql.exec(
        "UPDATE chat SET units = units + ?, outsider_units = outsider_units + ? WHERE outsider_units + ? <= ? AND units + ? <= ?",
        n,
        n,
        n,
        poolCap,
        n,
        cap,
      ),
    );
  }

  /** Session grace: when the last socket left, or null while someone is here. Writes only on change. */
  setAbsentSince(at: number | null): void {
    if (at === null) this.sql.exec("UPDATE chat SET absent_since = NULL WHERE absent_since IS NOT NULL");
    else this.sql.exec("UPDATE chat SET absent_since = ? WHERE absent_since IS NULL", at);
  }

  /**
   * Ends the chat and keeps only the tombstone: the chat row (reason, seat letter, times) and the
   * seats' random ids, which name who ended it. Messages and the bundle go, and each seat's secret
   * hash is cleared, so no seat can act again.
   */
  end(reason: string, by: SeatLetter | null, now: number): boolean {
    let ended = false;
    this.storage.transactionSync(() => {
      ended = written(
        this.sql.exec(
          "UPDATE chat SET state = 'ended', end_reason = ?, ended_by = ?, ended_at = ?, absent_since = NULL WHERE state = 'open'",
          reason,
          by,
          now,
        ),
      );
      if (!ended) return;
      this.sql.exec("DELETE FROM message");
      this.sql.exec("DELETE FROM bundle");
      this.sql.exec("UPDATE seat SET secret_hash = ''");
    });
    return ended;
  }

  seats(): SeatRow[] {
    return this.sql
      .exec<SeatRow>("SELECT letter, participant_id, box_pk, secret_hash, state, claimed_at, creator FROM seat ORDER BY letter")
      .toArray();
  }

  claimSeat(letter: SeatLetter, participantId: string, boxPk: string, secretHash: string, now: number): void {
    this.sql.exec(
      "INSERT INTO seat (letter, participant_id, box_pk, secret_hash, state, claimed_at, creator) VALUES (?, ?, ?, ?, 'active', ?, 0)",
      letter,
      participantId,
      boxPk,
      secretHash,
      now,
    );
  }

  /** A seat that leaves is gone for good (D2): it still counts toward two, but its secret is cleared. */
  leaveSeat(letter: SeatLetter): void {
    this.sql.exec("UPDATE seat SET state = 'left', secret_hash = '' WHERE letter = ?", letter);
  }

  bundle(): string | null {
    return this.sql.exec<{ json: string }>("SELECT json FROM bundle").toArray()[0]?.json ?? null;
  }

  putBundle(json: string): void {
    this.sql.exec("INSERT INTO bundle (k, json) VALUES (1, ?)", json);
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
    this.sql.exec(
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
    this.sql.exec("DELETE FROM message WHERE id = ?", id);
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
      this.sql.exec("DELETE FROM message WHERE expires_at <= ?", now);
      this.sql.exec("UPDATE chat SET swept_at = ?", now);
    });
  }

  /** The room's single alarm, in real time. */
  getAlarm(): Promise<number | null> {
    return this.storage.getAlarm();
  }

  setAlarm(at: number): Promise<void> {
    return this.storage.setAlarm(at);
  }

  /** Removes everything this room ever stored: the final purge. */
  async purge(): Promise<void> {
    await this.storage.deleteAlarm();
    await this.storage.deleteAll();
  }

  /** TEST_HOOKS only: the room's clock offset, kept so it outlives an eviction. */
  async testClock(): Promise<number> {
    return (await this.storage.get<number>("test-clock")) ?? 0;
  }

  setTestClock(offset: number): Promise<void> {
    return this.storage.put("test-clock", offset);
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
