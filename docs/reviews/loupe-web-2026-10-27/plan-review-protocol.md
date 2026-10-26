# Plan review round 2 — protocol/lifecycle (verified A1, A2 by main thread)
A1 throttler ttl→60_000 alone = global limits (tunnel → localhost:3000, no trust proxy). Fix: trust proxy loopback + ThrottlerGuard.getTracker = cf-connecting-ip when req.ip loopback. Test per-IP budgets.
A2 wipe ack sent after disconnect(true) (gateway ~972-983) → never arrives. Ack before emit/disconnect; client success = ack ok | ChatWiped event | CHAT_WIPED on hello; emitWithAck timeout 8s; NONCE_REUSED ≠ success. Same for Leave.
A3 seat TOCTOU (gateway 619-646; roster index RMW chat-roster.repo 66-78) → Lua claimSeat over HASH brnr:chat:{id}:seats, fields p:<participantId> {deviceId, signPk, secretHash, state active|left, claimedAt}; returns REJOIN|CLAIMED|FULL|MISMATCH|ENDED; left seats count. Test 10 concurrent → 1 claim.
A4 ChatRecord JSON RMW resets EX each write (chat-record.repo 52-62) → Redis HASH per-field HSET; fields state(open|ended), endReason(left|absent|wiped|frozen), ttlOption, createdAt, absentSince, wipedBy; sliding lifetime EXPIRE on seated hello + putMessage.
A5 sync returns OLDEST 50 ascending (message-store 453), client never sends since; tombstones capped; expired msgs no tombstone → new sync {ids: all live ids, messages: newest 200, wiped, serverNow}; merge keeps delivered only if id ∈ ids; keep queued/pending/sendFailed; wiped → clear.
A6 createdAt client-supplied (gateway 825) drives ZSET score → server stamps createdAt + expiresAt; ServerHello serverNow; client skew; queued get createdAt at flush.
A7 connect handler reuses stale closure token (useChatSession 438,467); socket.on("reconnect") dead (Manager event, :631); reconnectionAttempts 10 → dead after ~60s. → fresh token per connect, Infinity attempts, reconnect on online/visibility.
A8 sendBuffer flushes before hello → handlers emitUnauth; sends have no ack → silent loss. → hello emitWithAck; pre-hello events → NOT_READY; client gates emits on ready ref; sends with 10s ack timeout → sendFailed.
A9 refresh reuse detection revokes family (auth.service 88-100) on concurrent refresh / duplicated tab → single-flight refresh; expiry from accessExpiresInSec epoch; on refresh 401 clear tokens + new burner; device-registered flag keyed by userId (auth.ts 5-20 bug).
B1 two tabs same chat share deviceId/sessions/pin → exclusive Web Lock brnr-seat:<chatId> (ifAvailable), "Open in another tab [Use here]" steal; server SEAT_MOVED disconnects older socket.
B2 seat token issued over ServerHello: crash/race → lockout. → client-generated seat secret (IndexedDB under lock) sent every hello; server stores sha256, timingSafeEqual; creator claims seat 1 in POST /v1/chats {chatTtl, deviceId, seatSecretHash, signPk}. Drop userId from full rule (seated userId bypass lets 3rd entry today, gateway 622).
B3 bind seat to signPk from verified hello bundle; rejoin requires same signPk; mismatch → MISMATCH.
B4 ParticipantJoined keyed on per-tab userId (gateway 711) → fires on every reopen. Emit only on CLAIMED; REJOIN → chat:presence online.
B5 /chat/:id must never claim: hello intent rejoin|claim; only JoinPage tap claims; /chat/:id without local seat → replace to /c/:id; NOT_SEATED.
C1 userId irrelevant to seat authz; JWT only for rate/abuse.
C2 Leave never frees seat (state left, secretHash cleared, counts toward 2); all seats left → end chat (any TTL); remaining sees terminal contactLeft, composer off.
C3 absence ≠ leave: chat:presence {participantId, online} from PresenceRegistry 0↔1; ParticipantLeft terminal only; dropPeersNotInRoster uses active seats.
C4 grace: ZSET brnr:grace (deadline), disconnect with presence 0 → HSET absentSince + ZADD; seated hello after join → Lua touch (HDEL absentSince, ZREM, return state; ended → CHAT_ENDED); timer+60s sweep → Lua endIfAbsent(chatId, expectedAbsentSince). Refused hellos never touch.
C5 endChat(chatId, reason): Lua state=ended endReason EXPIRE record 86400; delete msgs/idx/tomb/seats/prekey/otp/waiters; emit chat:ended{reason}; disconnect. Availability: not_found (no record) | ended | waiting | full.
C6 hello writes roster/presence before wiped check (646 vs 666) → HGETALL record first; refuse; then claimSeat; join; touch.
C7 sync has no wiped flag → add.
C8 bundleResponse serves departed participants' bundles 30 min → found:false unless seat active; delete bundle+OTP on Leave.
C9 nickname per-tab sessionStorage vs server → ServerHello self.nickname.
C10 ghost "can't show" bubbles after reopen → collapse to one row "N earlier messages can't be shown in this tab."
C11 dropSessionsOfClosedChats (e2ee/index 368-377) kills other chats' sessions → exempt chats with seat:<chatId>; delete sessions with seat.
D1 queue flush serially awaiting send ack; trigger: peer bundle verified + pin ok + ready; never while pin blocked.
D2 queue lost on close; session chat grace → copy "Keep this tab open until they join." + beforeunload while queue non-empty.
E1 ids 12-char base36 rejection-sampled (~62 bits) not 48-bit hex; availability counts seats, returns {status} only.
E2 POST /v1/chats 10/min per real IP; metric.
F1 iOS PWA storage separate from Safari → copy "Chats opened in Safari stay in Safari."; manifest launch_handler focus-existing, handle_links preferred.
F2 stale precached shell loops on protocol refusal (DEVICE_NOT_REGISTERED reused) → CLIENT_OUTDATED code + SW update/skipWaiting/reload; delete dead public/sw.js.
F3 Return list shows "Chat from 14:02 · waiting/active", never the code, cap 5.
G1 block authorized by deviceId (block.service 42-52) → by seatSecret; block → endChat(frozen); check blocked hash on JoinPage.
N1 participantId=deviceId linkable across chats → note in privacy copy (or per-chat participant id).
N2 putMessage vs panicWipe race. N3 wipedBy. N4 metric brnr_seat_claim_total{result}.
Open Q answers: grace 600s ("Gone 10 minutes after you've both left"); offline wipe refuse + "Clear this screen now" local fallback; no "someone tried" signal; client seat secret + signPk binding is sound, no e2ee release.
Estimates: P0 1.5–2d, P1 4d (incl server), P2 5.5–6d; total ~26–27d.
