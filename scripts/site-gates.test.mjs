// Brand site: the banned-claims scan over the built pages (C1), and the gates' own logic.
// ALLOWED is the only way a banned word reaches the site: an exact sentence, added here in a
// reviewed change, never a looser pattern (SPEC.md "Facts the copy may state").
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import {
  canaryAge, checkHeaders, checkPage, checkJsonLd, checkRedirects, checkRobots, checkSecurityTxt, cspFor, findBannedClaims, PAGES, visibleText,
} from "./site-gates.mjs";

export const ALLOWED = [
  "BRNR's code is public, but it hasn't been independently audited.",
  "BRNR's code is public, so anyone can read it, but it hasn't been independently audited.",
  "BRNR hasn't been independently audited.",
  "BRNR's code is public (https://github.com/AshwinSathian/brnr, AGPL-3.0), but it hasn't been independently audited.",
  "Neither BRNR nor brnr-e2ee, the library it uses, has been independently audited.",
  "BRNR's encryption has not been independently audited.",
];

const dist = resolve(import.meta.dirname, "../brnr-site/dist");

test("the built site makes no banned claim (C1)", () => {
  assert.ok(existsSync(join(dist, "index.html")), "build brnr-site first (npm -w brnr-site run build)");
  const files = [...Object.values(PAGES), "404.html", "llms.txt"];
  const hits = files.flatMap((f) => {
    const raw = readFileSync(join(dist, f), "utf8");
    return findBannedClaims(f.endsWith(".html") ? visibleText(raw) : raw, ALLOWED).map((s) => `${f}: ${s}`);
  });
  assert.deepEqual(hits, []);
});

test("every allowed sentence is still on the site", () => {
  const all = [...[...Object.values(PAGES), "404.html"].map((f) => visibleText(readFileSync(join(dist, f), "utf8"))), readFileSync(join(dist, "llms.txt"), "utf8")].join("\n");
  for (const s of ALLOWED) assert.ok(all.includes(s), `unused allowed sentence, delete it: ${s}`);
});

test("findBannedClaims: case-insensitive, sentence by sentence, exact allow only", () => {
  assert.deepEqual(findBannedClaims("Fine. It's Military-Grade. Also fine.", []), ["It's Military-Grade."]);
  assert.deepEqual(findBannedClaims("We are open source.", []), ["We are open source."]);
  assert.deepEqual(findBannedClaims("It uses the Signal Protocol.", []), ["It uses the Signal Protocol."]);
  assert.deepEqual(findBannedClaims("It hasn't been audited.", ["It hasn't been audited."]), []);
  // An allowed sentence doesn't cover a longer one around it.
  assert.deepEqual(findBannedClaims("It hasn't been audited by anyone.", ["It hasn't been audited."]), ["It hasn't been audited by anyone."]);
  assert.deepEqual(findBannedClaims("Messages self-destruct.", []), ["Messages self-destruct."]);
});

test("visibleText keeps JSON-LD strings and meta content, drops tags and styles", () => {
  const html = `<meta name="description" content="Zero-knowledge."><style>.a{}</style><p>Hi &amp; bye</p><script type="application/ld+json">{"x":"Unhackable."}</script>`;
  assert.equal(visibleText(html), "Zero-knowledge.\nHi & bye\nUnhackable.");
  // A heading ends a sentence: its words aren't joined to the next paragraph's.
  assert.deepEqual(findBannedClaims(visibleText("<h2>Audits</h2><p>It isn't audited.</p>"), ["It isn't audited."]), []);
});

test("checkJsonLd: FAQPage must match the visible questions word for word", () => {
  const qa = Array.from({ length: 6 }, (_, i) => [`Q${i}?`, `A${i}.`]);
  const details = qa.map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join("");
  const ld = (pairs) =>
    `<script type="application/ld+json">${JSON.stringify({
      "@graph": [
        { "@type": "WebSite", name: "BRNR", url: "https://brnr.ashwinsathian.com/" },
        { "@type": "WebApplication", url: "https://chat.brnr.ashwinsathian.com/", applicationCategory: "CommunicationApplication", operatingSystem: "Any modern web browser", offers: { "@type": "Offer", price: "0" } },
        { "@type": "FAQPage", mainEntity: pairs.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) },
      ],
    })}</script>`;
  assert.deepEqual(checkJsonLd(details + ld(qa)), []);
  const changed = qa.map(([q, a], i) => [q, i === 2 ? "Different." : a]);
  assert.equal(checkJsonLd(details + ld(changed)).length, 1);
});

test("checkHeaders: the spec's CSP, no-transform on /*, and fonts detach it", () => {
  const ok = `/*
  Content-Security-Policy: ${cspFor("abc=")}
  Strict-Transport-Security: max-age=63072000; includeSubDomains
  Referrer-Policy: no-referrer
  X-Content-Type-Options: nosniff
  Cross-Origin-Opener-Policy: same-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()
  Cache-Control: no-cache, no-transform

/fonts/*
  ! Cache-Control
  Cache-Control: public, max-age=31536000, immutable
`;
  assert.deepEqual(checkHeaders(ok, "abc="), []);
  assert.equal(checkHeaders(ok, "other=").length, 1);
  assert.ok(checkHeaders(ok.replace("camera=()", "camera=(self)"), "abc=").length >= 1);
  assert.ok(checkHeaders(ok.replace("no-cache, no-transform", "no-cache"), "abc=").length >= 1);
  assert.ok(checkHeaders(ok.replace("  ! Cache-Control\n", ""), "abc=").length >= 1);
  assert.ok(checkHeaders(ok.replace("/fonts/*", "/security\n  Cache-Control: no-cache\n/fonts/*"), "abc=").length >= 1);
});

test("checkPage: the Turnstile terms link passes on /privacy only, and never as a load", () => {
  const out = (path, html) => checkPage(path, html, { styleHash: "x" }).filter((f) => f.includes("another origin"));
  const link = '<a href="https://www.cloudflare.com/turnstile-privacy-policy/">terms</a>';
  assert.deepEqual(out("/privacy", link), []);
  assert.equal(out("/", link).length, 1);
  assert.equal(out("/privacy", '<script src="https://www.cloudflare.com/turnstile-privacy-policy/"></script>').length, 1);
  assert.equal(out("/privacy", '<a href="https://www.cloudflare.com/other/">x</a>').length, 1);
});

test("canaryAge counts months since the stated one; no date never passes", () => {
  const src = "As of <strong>October 2026</strong>, BRNR";
  assert.equal(canaryAge(src, new Date(2026, 9, 31)), 0);
  assert.equal(canaryAge(src, new Date(2026, 10, 7)), 1);
  assert.equal(canaryAge(src, new Date(2027, 0, 1)), 3);
  assert.equal(canaryAge("As of <strong>Octember 2026</strong>", new Date()), Infinity);
  assert.equal(canaryAge("", new Date()), Infinity);
});

test("checkRedirects, checkRobots and checkSecurityTxt reject drift", () => {
  const r = "/c https://chat.brnr.ashwinsathian.com/c 301\n/chat https://chat.brnr.ashwinsathian.com/chat 301\n/start https://chat.brnr.ashwinsathian.com/ 301\n";
  assert.deepEqual(checkRedirects(r), []);
  assert.equal(checkRedirects(r.replace(" 301\n/chat", " 302\n/chat")).length, 1);
  assert.ok(checkRobots("User-agent: *\nAllow: /\n").length > 0);
  const now = new Date("2026-12-04T00:00:00Z");
  const txt = "Contact: mailto:a@b.c\nExpires: 2027-12-04T00:00:00.000Z\nPreferred-Languages: en\nCanonical: https://brnr.ashwinsathian.com/.well-known/security.txt\nPolicy: https://brnr.ashwinsathian.com/security#report\n";
  assert.deepEqual(checkSecurityTxt(txt, "a@b.c", now), []);
  assert.equal(checkSecurityTxt(txt.replace("2027-12-04", "2027-01-04"), "a@b.c", now).length, 1);
});

test("site-live's headersFor applies _headers as Cloudflare does: join, then detach", async () => {
  const { headersFor } = await import("./site-live.mjs");
  const rules = "/*\n  A: 1\n  Cache-Control: no-cache, no-transform\n\n/fonts/*\n  ! Cache-Control\n  Cache-Control: immutable\n/x\n  A: 2\n";
  assert.deepEqual(headersFor(rules, "/"), { a: "1", "cache-control": "no-cache, no-transform" });
  assert.deepEqual(headersFor(rules, "/fonts/f.woff2"), { a: "1", "cache-control": "immutable" });
  assert.deepEqual(headersFor(rules, "/x"), { a: "1, 2", "cache-control": "no-cache, no-transform" });
  assert.deepEqual(headersFor(rules, "/x/y"), { a: "1", "cache-control": "no-cache, no-transform" });
});
