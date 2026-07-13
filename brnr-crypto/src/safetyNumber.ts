/**
 * Cross-platform safety-number ceremony. Both identity signing public keys
 * are combined order-independently (sorted first) and stretched through
 * PBKDF2-HMAC-SHA256 at a deliberately expensive iteration count, so the
 * result is a genuine key-confirmation value (not a single fast hash a
 * verifier could brute-force plausible near-matches against), producing a
 * Signal-style canonical form: 12 groups of 5 decimal digits.
 *
 * Web and mobile both call this function directly (no per-platform
 * reimplementation), so two devices comparing a conversation's safety number
 * always see byte-identical digit groups.
 */
import { pbkdf2 } from "@noble/hashes/pbkdf2";
import { sha256 } from "@noble/hashes/sha256";
import { utf8ToBytes } from "./codec";

const SAFETY_NUMBER_ITERATIONS = 5000;
const SAFETY_NUMBER_SALT = utf8ToBytes("brnr_safety_number_v1");
const SAFETY_NUMBER_GROUP_COUNT = 12;
const SAFETY_NUMBER_DIGITS_PER_GROUP = 5;
const SAFETY_NUMBER_MODULUS = 10 ** SAFETY_NUMBER_DIGITS_PER_GROUP;

export type SafetyNumberGroups = ReadonlyArray<string>;

/**
 * Derives the 12 five-digit groups for a conversation's safety number from
 * the two participants' identity signing public keys (base64). Order of the
 * two arguments never affects the result — both sides sort before deriving.
 */
export function computeSafetyNumber(
  identitySignPkAB64: string,
  identitySignPkBB64: string,
): SafetyNumberGroups {
  const [first, second] = [identitySignPkAB64, identitySignPkBB64].sort();
  const ikm = utf8ToBytes(`${first}:${second}`);
  const derived = pbkdf2(sha256, ikm, SAFETY_NUMBER_SALT, {
    c: SAFETY_NUMBER_ITERATIONS,
    dkLen: SAFETY_NUMBER_GROUP_COUNT * 2,
  });

  const groups: string[] = [];
  for (let i = 0; i < SAFETY_NUMBER_GROUP_COUNT; i += 1) {
    const high = derived[i * 2];
    const low = derived[i * 2 + 1];
    const num = ((high << 8) | low) % SAFETY_NUMBER_MODULUS;
    groups.push(num.toString().padStart(SAFETY_NUMBER_DIGITS_PER_GROUP, "0"));
  }
  return groups;
}

/** Canonical display form: 3 rows of 4 groups, matching BRNR's existing on-screen layout. */
export function formatSafetyNumber(groups: SafetyNumberGroups): string {
  const rows: string[] = [];
  for (let i = 0; i < groups.length; i += 4) {
    rows.push(groups.slice(i, i + 4).join(" "));
  }
  return rows.join("\n");
}
