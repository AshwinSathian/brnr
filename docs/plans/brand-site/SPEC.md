# Brand site spec

What `brnr.ashwinsathian.com` says, looks like and ships with. The plan (PLAN.md) holds the
decisions and slices; this file is the brief for S1 and the reference for review. Where it gives
copy, the copy is a draft: keep the facts, and rewrite under docs/voice.md and the
humanizing-writing skill if a line reads stiff.

## The job of the site

A visitor arrives from a shared link, a search, or an AI answer. In ten seconds they should know:

1. What it is: a private chat for two that runs in the browser and is gone within a day.
2. How to start: one button, which opens the app.
3. Whether to trust it: what the server can and can't see, said in plain facts, including the
   weak spots.

The research found every installable messenger needs an install, and every no-install tool
(Privnote, One Time Secret, Yopass) sends a one-shot note rather than a conversation. "A live,
end-to-end encrypted conversation from one link, in the browser, gone within a day, with no
sign-up" is not claimed by anyone. That is the position. Don't oversell it; let the specifics do it.

## Facts the copy may state (and their sources)

Use these, in these words or plainer. Anything not here needs a source in the repo before it
goes on the site.

| Fact | Source |
| --- | --- |
| Messages are end-to-end encrypted in the browser; the server stores ciphertext only | SECURITY.md, PrivacyPage.tsx |
| Encrypted messages are deleted from the server within 24 hours, sooner on a shorter timer | PrivacyPage.tsx |
| No account, email or phone number; a nickname only if you set one, and it isn't encrypted | PrivacyPage.tsx |
| One link joins one person; whoever opens it first gets the seat | the app's waiting card |
| The part of the link after `#` never reaches the server | browsers don't send fragments; invite format in SECURITY.md |
| Each side can compare a safety number to check nobody is in the middle | the app |
| View once: a message is shown once and gone 2 s after it's revealed; they could still screenshot it | the app's copy |
| The server sees metadata: when you connect, which chat, when messages are sent, roughly how long they are; IP kept up to a day for rate limits | PrivacyPage.tsx |
| Protocol: a hybrid key agreement (X25519 and ML-KEM-1024, a post-quantum algorithm) and the Double Ratchet, in BRNR's own library, not Signal's code | SECURITY.md "Protocol" |
| Limits the library accepts: no post-quantum protection after a key is compromised, no constant-time claim for ML-KEM in JavaScript | SECURITY.md "Accepted limits" |
| Whoever serves the app's JavaScript can read the link's `#` part; after this plan that is Cloudflare's network and the owner's account | SECURITY.md "Accepted limits" |
| Not independently audited; closed source | voice.md, LICENSE |
| No analytics, ad networks, cookies or trackers, on the site or the app | PrivacyPage.tsx, this plan |
| Free | product |
| Timers: messages burn 1 or 4 hours after they're sent, when the chat ends 24 hours after it starts, or 10 minutes after both have left | brnr-web/src/lib/ttlCopy.ts (added in S1) |

Never write: unhackable, military-grade, unbreakable, audited, fully anonymous, untraceable,
zero-knowledge, open source, "Signal Protocol", "quantum-proof", "nobody can ever read",
"self-destructing" as a guarantee. C1 greps the built pages and JSON-LD for these words
(case-insensitive) and fails on any hit except the exact sentences listed in
`scripts/site-gates.test.mjs` as allowed (for example "BRNR hasn't been independently audited.").
Adding an allowed sentence is a reviewed change to that test, never a looser pattern.

## Pages

### `/`

Order is the argument. One idea per section; each section is short enough to read in one look on a
phone. No section is a grid of three icon cards.

1. **Opening.**
   - H1 draft: "A private chat that burns out within a day."
   - One sentence under it: "Start a chat, send the link to one person, and talk end to end
     encrypted in your browser. Nobody signs up, nothing to install, and the server deletes it all
     within 24 hours."
   - Primary button "Start a chat" → `https://chat.brnr.ashwinsathian.com/`. The only ember button
     on the page.
   - Under it, small: "Free. Works in any modern browser."
   - Beside or under (by width): the product itself, drawn in HTML and CSS, not a screenshot: a
     short sample chat, labelled as a sample, in which a view-once message arrives, cools from
     ember to ash and burns to the app's ash line ("Opened · burned"). It plays once; under
     `prefers-reduced-motion` it shows the end state and nothing moves. The header's fuse burns
     once on a long duration. This is the page's one picture. (Changed 2026-12-05 from the
     waiting card, which shows the one state where nothing burns: brand-site-design S2.)
2. **How it works.** An ordered list, not cards, using the app's own words:
   start a chat; send the link to one person (whoever opens it first gets the seat); talk; it burns
   at the timer or when you both leave. One line each.
3. **What the server sees.** The proof section, designed as a two-column table: "Can see" (when you
   connect, which chat, message timing and rough length, your IP for up to a day) and "Can't see"
   (what you write, the key in your link, your safety number). Then one line: "Encrypted messages
   are deleted within 24 hours. Reported messages are the exception: kept 30 days so they can be
   reviewed." Link: "How the encryption works" → `/security`.
4. **When to use something else.** Two or three sentences, plain: BRNR is for a conversation you
   don't want to keep, with someone you don't want to give your number to. For people you talk to
   every week, a messenger like Signal is the better tool. This is the section AI answers will
   quote; keep it factual and kind.
5. **What it doesn't protect against.** A short list: someone with your unlocked phone or
   computer; screenshots; a link forwarded before the right person opens it; a web app's code
   coming from the server on each visit (so you trust the server not to change it); BRNR hasn't
   been independently audited, and the code isn't public. One closing line may be dry, per voice.md.
6. **Questions.** Native `<details>`/`<summary>`, 6 to 8 of them, each answered in two sentences
   at most, first sentence a direct answer:
   Is BRNR free? Do I need an account? How long do messages last? Can BRNR read my messages?
   What if someone else opens the link first? Does it work on iPhone and Android? Has anyone
   checked the encryption? What's a safety number?
7. **Footer.** Privacy, Security, "Report a vulnerability" (mailto with `[BRNR Security]`),
   "Made by Ashwin Sathian", the year. No social icons.

### `/security`

For the reader who wants the mechanics. Plain first, details after. Sections:
how a chat is set up (the link carries a one-time key after `#`, which never reaches the server; the
joiner checks it against a commitment; a hybrid X25519 and ML-KEM-1024 handshake, then the
Double Ratchet); where keys live (this
browser's IndexedDB, one database per chat, deleted when the chat ends); what's stored on the
server and for how long (the table from `/`, with the 2-day logs and the end-of-chat record from
the privacy page); safety numbers; what it doesn't protect against (the list from `/`, longer);
audit status and how to report a vulnerability. Source every claim from SECURITY.md and the
brnr-e2ee docs it cites; when they disagree, stop and ask.

### `/privacy`

Port the app's Privacy page text, with one change the move forces: "Where data lives" now says the
site and the app's pages are served by Cloudflare's network, with Workers logging turned off, and
chats (the API and encrypted messages) run on one private machine reached through Cloudflare. Keep the warrant canary card and
its date. The app's own `/privacy` route is deleted in S3 and its links point here.

### 404

One line and a link home, in the site's styles. Served with status 404.

## Design

Use the app's identity so the hop from site to app feels like one product: Ash & Ember tokens
(copy the token block from `brnr-web/src/index.css` into the site's CSS at build, so there is one
source), Bricolage Grotesque 700 for the display lines, Figtree for text, OKLCH colours, light and
dark through `prefers-color-scheme` and `light-dark()`. Ember follows design-system.md's allowlist
and its two-per-view rule: the wordmark and the one primary button. The hero's fuse is ink, as
Start's timer fuse is in the app. Nothing else is ember, except the hero drawing's one sent
bubble, which uses the app's sent-bubble material (`--bubble-mine`): design-system.md's allowlist
permits it and keeps it outside the two-per-view count, and C3 counts it (one, on `/` only).

The page should look edited, not assembled. Specifically:

- Every page opens on a charcoal band (the header and the page's title) and closes on one (the
  footer), in both schemes: the band sets `color-scheme: dark`, so the tokens resolve to their
  dark values inside it. `theme-color` is the band's charcoal. Display lines are sized to their
  column (container query units plus a rem part). (Added 2026-12-05, brand-site-design S1.)

- Left-aligned, one column of measure (about 36rem for text) with the product drawing in the
  right-hand space on wide screens. Not a centred hero over a card grid.
- Type does the work: two large display lines (the opening h1 and the closing line, since
  2026-12-05: the page also closes on the band with an ink Start a chat), generous space, `text-wrap: balance` on headings and
  `pretty` on paragraphs. No gradients, glass, glows, blobs or stock illustration.
- The "what the server sees" table is the second visual anchor: real table markup, set like a spec
  sheet.
- Motion: the hero drawing's one sequence (the three messages arrive, the view-once message burns) and its fuse, plus cross-document view transitions between the three pages
  (`@view-transition { navigation: auto; }`). Everything respects `prefers-reduced-motion`.
- Touch targets at least 44 px; focus follows design-system.md (a focused control shows its hover
  state; forced colours get a 2px `Highlight` outline); contrast AA at least (aim AAA for body
  text).
- Before calling S1 done, run the loupe skill on all four pages at 390 and 1440 wide, in both
  schemes, and fix what it finds that applies.

## Performance budget (enforced by C1 and C2)

- No JavaScript files in the output, and no `<script>` except one `type="speculationrules"`
  block that prefetches `https://chat.brnr.ashwinsathian.com/` with moderate eagerness. Same-site,
  cross-origin prefetch must be confirmed in Chrome DevTools (Application > Speculative loads)
  before it ships; if Chrome won't do it, delete the block and the CSP keyword.
- Each HTML page with its inlined CSS: at most 30 KB gzipped.
- Fonts: the two woff2 files the app already ships (subset Bricolage display and Figtree), at most
  90 KB together; both preloaded (the body face since 2026-12-05: the fallbacks are sized for
  regular weight, so a late body face moved bold inline text); fallback faces with `size-adjust`
  so swapping causes no layout shift.
- The OG image is the only image over 10 KB; it's never loaded by the page itself.
- Lighthouse mobile on every page: Performance at least 0.98, Accessibility, Best Practices and
  SEO all 1.0. CLS 0.
- No request to any origin but the site's own, on any page, except the Speculation Rules prefetch
  of the chat app. C3 asserts that prefetch is the only cross-origin request.

## SEO, AEO, GEO

- Per page: a unique `<title>` (brand last on inner pages: "How BRNR's encryption works · BRNR"),
  a description of 140–160 characters that answers "what is this", a self-referencing canonical,
  `og:*` and `twitter:card=summary_large_image`, `og:site_name` BRNR, `<html lang="en">`.
- JSON-LD on `/`: `WebSite` (name BRNR, url), `WebApplication` (name, url of the app,
  applicationCategory CommunicationApplication, operatingSystem "Any modern web browser",
  `offers` price 0), and `FAQPage` mirroring the visible questions word for word. No
  ratings, ever.
- `robots.txt`: allow everything, list the sitemap. Name the AI search and training crawlers
  explicitly with `Allow: /` (OAI-SearchBot, GPTBot, ChatGPT-User, Claude-SearchBot, ClaudeBot,
  Claude-User, PerplexityBot, Google-Extended, Applebot-Extended) so a later managed robots.txt
  in the zone shows up as a conflict, not silently.
- `sitemap.xml`: the three pages with `lastmod` from the build.
- `llms.txt`: a short markdown summary with links to the three pages. Cheap; not expected to move
  anything.
- `/.well-known/security.txt` on the site (moved from the app), with an `Expires` a year out.
- Content written to be quoted: each fact stated once, as a full sentence that stands alone
  ("BRNR deletes encrypted messages from its server within 24 hours."), with numbers.
- The app host sends `X-Robots-Tag: noindex` on every response, and its HTML drops canonical and
  `og:url` pointing at `brnr.`; the share card for an invite link still works from `og:*`.

## Headers on the site (`_headers`)

`Content-Security-Policy: default-src 'none'; connect-src 'self'; style-src 'sha256-…' (generated per build);
font-src 'self'; img-src 'self'; script-src 'inline-speculation-rules'; base-uri 'none';
form-action 'none'; frame-ancestors 'none'` (`connect-src 'self'` added in S1: Lighthouse's
robots.txt audit fetches from inside the page, and the page runs no script that could use it), plus HSTS with `includeSubDomains`,
`Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, `Cross-Origin-Opener-Policy:
same-origin`, a `Permissions-Policy` that denies everything, and immutable caching for fonts.
Every other response, HTML, `/sw.js` and the 404 included, is `no-cache, no-transform`
(changed 2026-12-05: `no-transform` stops Cloudflare's JavaScript Detections injecting a script).

## The old app's service worker

`/sw.js` on the site: `skipWaiting()` on install; on activate, delete every Cache Storage entry,
`registration.unregister()`, then navigate each open window client to its own URL so it reloads
as the site, except a client with a chat open: one holding the old app's `brnr-seat:<chatId>` Web
Lock (`navigator.locks.query()`; it keeps running and gets the site on its next navigation). Where
a held lock's `clientId` matches no client (Chromium reports another identifier), navigate none.
(Changed 2026-12-05 from "clients on `/chat`": `Client.url` is the URL a tab loaded with, and the
app reaches `/chat` through the history API; PLAN.md's Log has the measurements.) A client on `/c` reloads into the 301 and lands on
`chat.…/c#…`; the old app's Join needs a tap, so the reload comes first in practice. C3 proves
this with the real old worker: serve the built app at a local origin, register its service
worker, swap that origin to the site build, open `/c#<invite>`, and assert the page ends on the
chat host's `/c#<invite>` and `navigator.serviceWorker.getRegistrations()` is empty. Nothing else. The site never registers a service worker itself. Keep the file at
least six months (until 2027-06), and note the removal date in MAINTENANCE.md.

## Owner steps (written out in MAINTENANCE.md by the builder, checked from outside)

- S3, before the switch: in the zone, Browser Cache TTL "Respect existing headers"; Web
  Analytics automatic setup off for both hosts (its injected script would break the site's CSP
  and its privacy claims); managed robots.txt off and AI Crawl Control set to allow.
- S3, after the switch: verify the site in Google Search Console and Bing Webmaster Tools (Bing
  also feeds ChatGPT search) and submit the sitemap; in Search Console, check the site is
  included in generative AI features.

## Redirects (`_redirects` on the site, all 301)

```
/c       https://chat.brnr.ashwinsathian.com/c
/chat    https://chat.brnr.ashwinsathian.com/chat
/start   https://chat.brnr.ashwinsathian.com/
```

The fragment (`#code.ttl.commitment.psk`) isn't part of the request; browsers re-attach it to the
redirect target. C3 proves it in a real browser.
