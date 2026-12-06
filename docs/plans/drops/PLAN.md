# Drops: request links, one-time notes, contact links, and an MCP server

Status: in progress on `feat/agents-aliases` (2026-12-06). Built on top of the chat; nothing in
the chat protocol changes. Strategy: `reports/BRNR best chance product playbook.md` and the
"What I'd do" follow-up (shared core, then the agent and alias tracks).

## What ships

| Surface | Who uses it | Link |
|---|---|---|
| **Request link** | An agent (via `brnr-mcp`) or a person asks someone to send one secret | `/r#<dropId>.<pk>.<label>` |
| **One-time note** | An agent or a person hands someone one secret, readable once | `/s#<dropId>.<key>` |
| **Contact link** | A person puts one link in a bio or listing; each visitor starts a new chat with them | `/a#<dropId>.<pk>` |
| **brnr-mcp** | Coding agents: `request_secret`, `check_secret`, `send_secret`; the secret never enters the model's context | npm package |

All three link kinds sit on one server primitive, the **Drop**: one Durable Object per drop,
named `dropRef(dropId)`. The drop id travels only in POST bodies and link fragments, never a URL
path, like a chat code (D5).

## Protocol (v1)

- `dropId`: 16 random bytes, base64url (22 chars). `dropRef = b64u(SHA-256("brnr-drop|" + dropId))`.
- `ownerSecret`: 32 random bytes, base64url; the server keeps only its SHA-256 hex, as for seats.
- **Seal** (request items, contact-link knocks), `@brnr/contracts/seal`:
  `0x02 ‖ epk(32) ‖ nonce(24) ‖ XChaCha20-Poly1305(k, nonce, pt, ad = 0x02 ‖ epk ‖ ctx)`,
  `k = HKDF-SHA-256(X25519(esk, pk), salt = epk ‖ pk, info = "brnr-drop-seal v1")`,
  `ctx = kind + "|" + dropId`, so an item sealed for one drop can't be replayed into another.
- **Note**: `XChaCha20-Poly1305(key, nonce, pt, ad = "brnr-note v1|" + dropId)`; the 32-byte key
  rides only in the fragment.
- The link carries the owner's public key, so a server that lies about it is caught: there is no
  key lookup. The label is display text from whoever made the link, shown as untrusted.

### Kinds and lifecycles

- `request`: one item. States `open → filled → done` (owner took it) or `gone` at expiry (≤ 24 h).
- `note`: created with its ciphertext; the first `read` returns it and deletes it. ≤ 24 h.
- `alias`: up to 20 waiting items, at most 10 knocks an hour. Lives 30 days past the owner's last
  take or manage call. Owner can pause, resume, close (reset = close + new link) and register up
  to 5 Web Push subscriptions.

### Contact-link knock

A visitor can't seal an invite before the chat exists (the invite commits to the chat code), so:
1. The visitor creates an ordinary chat (`/v1/chats`: Turnstile and the daily cap apply).
2. Once its bundle is published, the visitor seals `{code, ttl, commitment, psk, note?}` to the
   link's key and calls `/v1/drops/knock` with the chat code and seat secret.
3. The Worker checks the drop can take an item, then has the room confirm seat A's secret, that
   seat 2 is free, and that this chat hasn't knocked before; then the drop stores the item and the
   Worker sends an empty Web Push to each subscription.
4. The owner's device takes the items, opens each, and joins through the normal `/c#…` flow.

Each knock is therefore paid for by one Turnstile-checked chat creation. The server learns which
chat knocked on which contact link: metadata, recorded in SECURITY.md.

### Endpoints (`POST`, JSON, behind the per-IP limit)

`/v1/drops` create · `/v1/drops/status` · `/v1/drops/put` (request) · `/v1/drops/knock` (alias) ·
`/v1/drops/take` (owner) · `/v1/drops/read` (note) · `/v1/drops/manage` (owner: pause, resume,
close, subscribe, unsubscribe).

Creates are limited to 2 a minute per IP (`RL_DROP`) and count against `DAILY_DROP_CAP` (1,000,
Quota, its own day counter). No Turnstile on create: an agent can't solve one. Many addresses
together can still use up the day's drops; the cap and the account's spend limit bound the cost. Push endpoints must be on a known push service host (no fetches to
arbitrary URLs). Pushes carry no payload, so no content or sender reaches the push service.

## Limits and known gaps

- Pending MCP requests live in the MCP process's memory; a restart forgets them.
- The drop's `take` answers 403 for a missing drop as for a wrong secret (an id alone confirms
  nothing); `brnr-mcp`, which holds the right secret, reads 403 as expired.
- Contact-link owner keys live in this browser's IndexedDB. Passkey (PRF) backup is next.
- A request link is a phishing tool in the wrong hands; the page says plainly that BRNR doesn't
  know who made the request.
- No URL-mode elicitation in brnr-mcp yet; the tool returns the link for the agent to show.

## Slices and checks

1. Contracts: types, link format, seal/open, note crypto. Unit tests (vitest).
2. Worker: `Drop` object, endpoints, knock, push. `test/s5-drops.test.mjs` on the real runtime.
3. Web: `/r`, `/s`, `/a`, `/links`, push in the service worker. Vitest + Playwright on the stack.
4. `brnr-mcp`: tools, end-to-end test against `wrangler dev`.
5. Deploy: migration v4, VAPID keys, worker then web; prod smoke of each link kind.
