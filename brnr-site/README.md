# brnr-site

BRNR's brand site, `brnr.ashwinsathian.com`: three pages (`/`, `/security`, `/privacy`), a 404
and the plumbing files, served by the `brnr-site` Worker as static assets only. There is no
framework and no JavaScript on the pages. The plan and the content spec are in
`docs/plans/brand-site/`.

## Commands

| Command | What it does |
| --- | --- |
| `npm -w brnr-site run build` | Builds `dist/` with `build.mjs` |
| `npm -w brnr-site run check` | Build, static gates (`scripts/site-gates.mjs`), the banned-claims test, `web-tells.sh`, and axe in a browser (C1) |
| `npm -w brnr-site run lighthouse` | Lighthouse mobile on each page: performance at least 98, the rest 100, CLS 0 (C2) |
| `npm -w brnr-site run test:e2e` | The browser suite against `wrangler dev`: headers, redirects keeping the `#`, the old service worker removing itself, requests, design rules, axe (C3) |
| `npm -w brnr-site run deploy` | Builds, gates and deploys to `brnr.ashwinsathian.com` |
| `node scripts/site-live.mjs` | The live site against `dist/`: bytes, headers, redirects, no edge rewrites (C6) |

The e2e suite builds brnr-web for the old service worker test, uses ports 8811 and 8812, and
needs `openssl` for the stand-in chat host.

## Where things come from

- **Copy** is in `src/pages/*.html`, one body fragment per page, with its title and description
  in the leading comment. Every fact on it is in SPEC.md's fact table or SECURITY.md. The banned
  words and the exact sentences allowed to use one are in `scripts/site-gates.test.mjs`.
- **The security contact** is read from SECURITY.md's `**Contact:**` line at build time.
- **Tokens** are copied at build time from `brnr-web/src/index.css` (the block between "Ash &
  Ember v3 tokens" and "Reset"). Change them there.
- **Fonts** are the app's Bricolage display file and Figtree's latin file, renamed by content
  hash and cached as immutable. The fallback faces in `src/site.css` are sized to them so the
  swap moves nothing. To measure them again, load the page in Chromium, run `measureText` on a
  sentence at 100px in each real face and in Arial, and set `size-adjust` to the width ratio,
  and `ascent-override` and `descent-override` to `fontBoundingBoxAscent` and
  `fontBoundingBoxDescent` divided by that ratio (values in `build.mjs`, `FALLBACK`).
- **`_headers`** is written by `build.mjs`, because the CSP carries the inline style's hash.
  Every response is `no-cache, no-transform`: `no-transform` stops Cloudflare's JavaScript
  Detections (Bot Fight Mode) injecting a script into the HTML. Only `/fonts/*` is immutable.
  `_redirects`, `robots.txt`, `llms.txt` and `sw.js` are in `public/`.
- **`og-image.png`** (1200×630) was rendered in Chromium from the site's fonts and tokens. It's
  the only image over 10 KB, and no page loads it.

## `sw.js`

It removes the old app's service worker from returning visitors' browsers: it clears the old
caches, unregisters, and reloads each open tab so it shows the site. Keep it until at least
2027-06 (MAINTENANCE.md). A tab with a chat open is never reloaded: the old app holds the Web
Lock `brnr-seat:<chatId>` while a chat is open, and the worker skips that lock's holder. Chromium
names the holder with an id that matches no tab, so there no tab is reloaded, and each shows the
site on its next navigation.
