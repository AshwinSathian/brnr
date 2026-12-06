// C15 (docs/plans/cf-backend/PLAN.md, S9): the user-facing copy says what the Cloudflare backend
// stores. Each stale claim below described the old stack (Redis on one machine, burner tokens, API
// logs, IPs kept a day, plaintext nicknames) and fails here if it comes back. The overclaims fail
// in every file. Fix the copy, never this list. Run: node --test scripts/claims.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";

const root = resolve(import.meta.dirname, "..");
const FILES = [
  "SECURITY.md",
  "docs/privacy-policy.md",
  "brnr-site/src/pages/index.html",
  "brnr-site/src/pages/privacy.html",
  "brnr-site/src/pages/security.html",
  "brnr-web/src/pages/StartPage.tsx",
  "brnr-web/src/pages/ChatRefusal.tsx",
  "brnr-web/src/components/chat/ChatHeader.tsx",
  "brnr-web/src/components/chat/ConnectivityBanner.tsx",
  "brnr-web/README.md",
  "README.md",
  "brnr-site/public/llms.txt",
];
// JSX and Markdown wrap sentences across lines; match on one line of text.
const text = Object.fromEntries(FILES.map((f) => [f, readFileSync(resolve(root, f), "utf8").replace(/\s+/g, " ")]));

/** [file, phrase that must be gone, why it's stale]. */
const STALE = [
  ["brnr-site/src/pages/index.html", /IP address, kept up to a day/i, "IPs key rate limits and are never stored"],
  ["brnr-site/src/pages/index.html", /nickname, if you set one: it isn't encrypted/i, "nicknames are end-to-end encrypted"],
  ["brnr-site/src/pages/index.html", /optional and isn't encrypted/i, "nicknames are end-to-end encrypted"],
  ["brnr-site/src/pages/privacy.html", /IP addresses kept up to a day/i, "IPs are never stored"],
  ["brnr-site/src/pages/privacy.html", /nicknames are not encrypted/i, "nicknames are end-to-end encrypted"],
  ["brnr-site/src/pages/privacy.html", /sign-in token/i, "there are no burner tokens"],
  ["brnr-site/src/pages/privacy.html", /keeps it for up to a day/i, "IPs are never stored"],
  ["brnr-site/src/pages/privacy.html", /Server logs keep chat activity for 2 days/i, "the Worker's logs are off"],
  ["brnr-site/src/pages/privacy.html", /one private machine/i, "chats run on Cloudflare"],
  ["brnr-site/src/pages/privacy.html", /which we can read, and the chat's code/i, "reports are sealed to the reviewer's key"],
  ["brnr-site/src/pages/security.html", /<td data-label="Kept:">Up to a day<\/td>/i, "IPs are never stored"],
  ["brnr-site/src/pages/security.html", /Server logs of chat activity/i, "the Worker's logs are off"],
  ["brnr-site/src/pages/security.html", /message store keeps nothing on disk/i, "Durable Object storage keeps a 30-day recovery history"],
  ["docs/privacy-policy.md", /never written to a persistent database/i, "Durable Objects are persistent storage"],
  ["docs/privacy-policy.md", /deleted automatically when all participants leave/i, "a chat lasts until it ends, then a tombstone stays"],
  ["docs/privacy-policy.md", /do not collect, store, or transmit personal data/i, "the server handles IPs and stores ciphertext"],
  ["docs/privacy-policy.md", /Notification tokens/i, "the backend has no push"],
  ["docs/privacy-policy.md", /retains no user data after a session ends/i, "tombstone, reports and recovery history outlive a chat"],
  ["docs/privacy-policy.md", /XSalsa20-Poly1305/i, "protocol 3 uses ChaCha20-Poly1305"],
  ["docs/privacy-policy.md", /no data is collected from any user/i, "the server handles IPs and stores ciphertext"],
  ["SECURITY.md", /Redis/, "Redis is gone"],
  ["SECURITY.md", /self-hosted backend/i, "the backend runs on Cloudflare"],
  ["SECURITY.md", /burner/i, "there are no burner sessions"],
  ["SECURITY.md", /devices\/revoke|Device revocation/i, "there is no device registry"],
  ["SECURITY.md", /API logs|logs replace them/i, "the Worker's logs are off"],
  ["SECURITY.md", /PXAT/, "a Redis expiry"],
  ["SECURITY.md", /brnr-api\//, "brnr-api is deleted"],
  ["SECURITY.md", /messages, tokens, device identifiers/i, "there are no tokens or device registry"],
  ["SECURITY.md", /When a key is deleted or expires, it is gone/i, "deleted rows stay in the 30-day recovery history"],
  ["brnr-web/src/components/chat/ChatHeader.tsx", /Server logs keep chat activity for 2 days/i, "the Worker's logs are off"],
  ["brnr-web/src/components/chat/ConnectivityBanner.tsx", /runs on one machine/i, "the backend runs on Cloudflare"],
  ["brnr-web/src/pages/ChatRefusal.tsx", /BRNR restarted and lost it/i, "a restart loses nothing now"],
  ["brnr-web/src/pages/ChatRefusal.tsx", /Every message is gone from our server/i, "the recovery history keeps them 30 days"],
  ["brnr-web/README.md", /clears everything instantly/i, "the recovery history keeps the ciphertext 30 days"],
];

for (const [file, phrase, why] of STALE)
  test(`${file} drops "${phrase.source}" (${why})`, () => {
    assert.doesNotMatch(text[file], phrase);
  });

/** Claims no file may make, stack or no stack. */
const OVERCLAIMS = [
  /\banonymous(ly)?\b/i,
  /\bnothing (is )?stored\b/i,
  /\bstores? nothing\b/i,
  /\bkeeps nothing\b/i,
  /\bno logs\b/i,
  /\bno data is (collected|stored|kept)\b/i,
];

for (const claim of OVERCLAIMS)
  test(`no file claims "${claim.source}"`, () => {
    assert.deepEqual(FILES.filter((f) => claim.test(text[f])), []);
  });
