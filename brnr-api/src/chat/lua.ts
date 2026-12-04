/**
 * Chat lifecycle scripts. Each runs atomically in Redis, so seat claims, grace and ending a
 * chat can't race each other (P-A3, P-A4, C4).
 *
 * Seat JSON: {deviceId, boxPk, secretHash, state: "active"|"left", claimedAt, creator?}. Seat secrets
 * are compared as SHA-256 hex digests; timing on a digest comparison reveals nothing usable.
 */

/** KEYS record, seats. ARGV ttlOption, ttlSec, createdAt, chatEndsAt, participantId, seatJson. 1 = created, 0 = code taken. */
export const CREATE_CHAT = `
if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end
redis.call('HSET', KEYS[1], 'state', 'open', 'ttlOption', ARGV[1], 'ttlSec', ARGV[2], 'createdAt', ARGV[3], 'chatEndsAt', ARGV[4])
redis.call('PEXPIREAT', KEYS[1], tonumber(ARGV[4]) + 86400000)
redis.call('HSET', KEYS[2], 'p:' .. ARGV[5], ARGV[6])
redis.call('PEXPIREAT', KEYS[2], ARGV[4])
return 1`;

/**
 * KEYS record, seats. ARGV participantId, boxPk, secretHash, intent, now, seatJson.
 * Returns {result, reason?, by?}. Left seats still count toward two (D2), and only intent
 * "claim" may take a free seat (P-B5).
 */
export const CLAIM_SEAT = `
local r = redis.call('HMGET', KEYS[1], 'state', 'chatEndsAt', 'endReason', 'endedBy')
if not r[1] then return {'NOT_FOUND'} end
if r[1] == 'ended' then return {'ENDED', r[3] or '', r[4] or ''} end
local ends = tonumber(r[2])
if ends <= tonumber(ARGV[5]) then return {'ENDED', 'expired', ''} end
local cur = redis.call('HGET', KEYS[2], 'p:' .. ARGV[1])
if cur then
  local s = cjson.decode(cur)
  if s.state ~= 'active' or s.secretHash == '' or s.secretHash ~= ARGV[3] then return {'NOT_SEATED'} end
  -- A seat stored before boxPk existed has none (nil ~= ARGV[2]): SEAT_MISMATCH.
  if s.boxPk ~= ARGV[2] then return {'SEAT_MISMATCH'} end
  return {'REJOIN'}
end
if ARGV[4] ~= 'claim' then return {'NOT_SEATED'} end
if redis.call('HLEN', KEYS[2]) >= 2 then return {'FULL'} end
redis.call('HSET', KEYS[2], 'p:' .. ARGV[1], ARGV[6])
redis.call('PEXPIREAT', KEYS[2], ends)
return {'CLAIMED'}`;

/** KEYS record, grace. ARGV chatId. A seated hello: the chat is no longer absent. 0 = not open. */
export const TOUCH = `
if redis.call('HGET', KEYS[1], 'state') ~= 'open' then return 0 end
redis.call('HDEL', KEYS[1], 'absentSince')
redis.call('ZREM', KEYS[2], ARGV[1])
return 1`;

/**
 * KEYS record, grace. ARGV chatId, now, deadline. Session chats only. 1 = grace started.
 * An earlier absentSince is kept, so a restart can't extend a grace already running.
 */
export const MARK_ABSENT = `
local r = redis.call('HMGET', KEYS[1], 'state', 'ttlOption', 'absentSince')
if r[1] ~= 'open' or r[2] ~= 'session' or r[3] then return 0 end
redis.call('HSET', KEYS[1], 'absentSince', ARGV[2])
redis.call('ZADD', KEYS[2], ARGV[3], ARGV[1])
return 1`;

/**
 * KEYS record, grace. ARGV chatId, reason, by, now, expectedAbsentSince ('' = any).
 * Flips an open chat to ended. 1 = ended now, 0 = already ended, gone, or back from absence.
 */
export const END_CHAT = `
local r = redis.call('HMGET', KEYS[1], 'state', 'absentSince')
if r[1] ~= 'open' then return 0 end
if ARGV[5] ~= '' and r[2] ~= ARGV[5] then return 0 end
redis.call('HSET', KEYS[1], 'state', 'ended', 'endReason', ARGV[2], 'endedBy', ARGV[3], 'endedAt', ARGV[4])
redis.call('HDEL', KEYS[1], 'absentSince')
redis.call('ZREM', KEYS[2], ARGV[1])
return 1`;

/** KEYS seats. ARGV participantId. Marks the seat left for good. Returns active seats left, or -1 if not seated. */
export const LEAVE_SEAT = `
local cur = redis.call('HGET', KEYS[1], 'p:' .. ARGV[1])
if not cur then return -1 end
local s = cjson.decode(cur)
if s.state ~= 'active' then return -1 end
s.state = 'left'
s.secretHash = ''
redis.call('HSET', KEYS[1], 'p:' .. ARGV[1], cjson.encode(s))
local active = 0
for _, v in ipairs(redis.call('HVALS', KEYS[1])) do
  if cjson.decode(v).state == 'active' then active = active + 1 end
end
return active`;

/**
 * KEYS record, msgs, msg, sent, seats. ARGV storedJson, createdAtMs, expiresAtMs, messageId, now,
 * maxMessages, ttlMs, sentField, sentJson. Stores a message only while the chat is open (N2)
 * and holds fewer than maxMessages. A sentField ("sender:clientMessageId") seen before returns
 * the first copy's sentJson instead, so a resend never stores twice (COR-7). Nothing is stored
 * until both seats are taken: a client can only encrypt to a contact who joined, so a lone seat
 * has no one to write to (ZSEC-1).
 * 1 = stored, 0 = chat not open, -1 = chat full, -2 = waiting for the contact, string = duplicate.
 */
export const PUT_MESSAGE = `
local r = redis.call('HMGET', KEYS[1], 'state', 'chatEndsAt')
if r[1] ~= 'open' or tonumber(r[2]) <= tonumber(ARGV[5]) then return 0 end
if redis.call('HLEN', KEYS[5]) < 2 then return -2 end
if ARGV[8] ~= '' then
  local dup = redis.call('HGET', KEYS[4], ARGV[8])
  if dup then return dup end
end
-- Index scores are createdAt: with a timer (ARGV[7] ms), anything older has expired.
if tonumber(ARGV[7]) > 0 then redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', '(' .. (tonumber(ARGV[5]) - tonumber(ARGV[7]))) end
if redis.call('ZCARD', KEYS[2]) >= tonumber(ARGV[6]) then return -1 end
redis.call('SET', KEYS[3], ARGV[1], 'PXAT', ARGV[3])
redis.call('ZADD', KEYS[2], ARGV[2], ARGV[4])
redis.call('PEXPIREAT', KEYS[2], r[2])
if ARGV[8] ~= '' then
  redis.call('HSET', KEYS[4], ARGV[8], ARGV[9])
  -- Each record lives as long as its message, so the hash stays bounded like the index.
  redis.call('HPEXPIREAT', KEYS[4], ARGV[3], 'FIELDS', 1, ARGV[8])
  redis.call('PEXPIREAT', KEYS[4], r[2])
end
return 1`;
