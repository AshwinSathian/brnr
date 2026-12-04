// The brand site in a real browser, served by `wrangler dev` (C3, and the @a11y part of C1).
// SPEC.md: headers, redirects that keep the link's #, the old app's service worker removing
// itself, no request to another origin but the chat app's prefetch, axe in both schemes.
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer as createHttp, request as httpRequest } from "node:http";
import { createServer as createHttps } from "node:https";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { CHAT, PAGES, parseHeaders, REDIRECTS, serveSite } from "../../scripts/site-gates.mjs";

const site = resolve(import.meta.dirname, "..");
const root = resolve(site, "..");
const ALL = [...Object.keys(PAGES), "/404-test-missing"];
const INVITE = "0123456789AB.24h.Y29tbWl0bWVudA.cHNr";
const chatStub = (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>chat</title><p>chat host</p>" });

/**
 * A stand-in for the chat host: an HTTPS server with a throwaway certificate, reached through a
 * CONNECT proxy that sends only chat.brnr.ashwinsathian.com to it. page.route can't do this, as
 * it never sees the request a redirect makes. Use with { proxy, ignoreHTTPSErrors: true }.
 */
async function chatHost() {
  const dir = mkdtempSync(join(tmpdir(), "brnr-site-chat-"));
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", `/CN=${new URL(CHAT).host}`, "-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem")], { stdio: "ignore" });
  const paths = [];
  // Firefox also asks for /favicon.ico; only page loads count.
  const https = createHttps({ key: readFileSync(join(dir, "key.pem")), cert: readFileSync(join(dir, "cert.pem")) }, (req, res) => {
    if (req.url !== "/favicon.ico") paths.push(req.url);
    res.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><title>chat</title><p>chat host</p>");
  });
  await new Promise((ok) => https.listen(0, "127.0.0.1", ok));
  // Plain http (the site on 127.0.0.1, for engines that don't bypass the proxy for it) passes through.
  const proxy = createHttp((req, res) => {
    const up = httpRequest(req.url, { method: req.method, headers: req.headers }, (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    });
    up.on("error", () => res.destroy());
    req.pipe(up);
  });
  proxy.on("connect", (req, socket) => {
    socket.on("error", () => {});
    if (req.url !== `${new URL(CHAT).host}:443`) return socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    const up = connect(https.address().port, "127.0.0.1", () => {
      socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      up.pipe(socket).pipe(up);
    });
    up.on("error", () => socket.destroy());
  });
  await new Promise((ok) => proxy.listen(0, "127.0.0.1", ok));
  return {
    context: { proxy: { server: `http://127.0.0.1:${proxy.address().port}`, bypass: "127.0.0.1" }, ignoreHTTPSErrors: true },
    paths,
    stop: () => {
      proxy.close();
      https.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

test.describe("pages and headers", () => {
  test("each page is served with the _headers the build wrote", async ({ request }) => {
    const want = parseHeaders(readFileSync(join(site, "dist/_headers"), "utf8"));
    for (const path of Object.keys(PAGES)) {
      const res = await request.get(path, { maxRedirects: 0 });
      expect(res.status(), path).toBe(200);
      const h = res.headers();
      for (const [k, v] of Object.entries(want["/*"])) expect(h[k], `${path} ${k}`).toBe(v);
      expect(h["cache-control"], path).toBe("no-cache");
      expect(h["content-type"], path).toMatch(/^text\/html/);
    }
    const sw = await request.get("/sw.js");
    expect(sw.headers()["cache-control"]).toBe("no-cache");
    expect(sw.headers()["content-type"]).toMatch(/javascript/);
    const font = readFileSync(join(site, "dist/index.html"), "utf8").match(/href="(\/fonts\/[^"]+)"/)[1];
    expect((await request.get(font)).headers()["cache-control"]).toMatch(/immutable/);
  });

  test("a missing page is a 404 with the site's page", async ({ request, page }) => {
    const res = await request.get("/no-such-page");
    expect(res.status()).toBe(404);
    expect(res.headers()["content-security-policy"]).toContain("default-src 'none'");
    await page.goto("/no-such-page");
    await expect(page.locator("h1")).toBeVisible();
    await expect(page.getByRole("link", { name: /BRNR/ }).first()).toHaveAttribute("href", "/");
  });

  test("old paths redirect with 301 to the chat host", async ({ request }) => {
    for (const [from, to] of REDIRECTS) {
      const res = await request.get(from, { maxRedirects: 0 });
      expect(res.status(), from).toBe(301);
      expect(res.headers().location, from).toBe(to);
    }
  });

  test("no console errors or CSP violations on any page", async ({ page }) => {
    const errors = [];
    // The 404 page's own status is logged as a failed load; that one is expected.
    page.on("console", (m) => m.type() === "error" && !(page.url().endsWith("/404-test-missing") && /status of 404/.test(m.text())) && errors.push(`${page.url()}: ${m.text()}`));
    page.on("pageerror", (e) => errors.push(String(e)));
    for (const path of ALL) await page.goto(path, { waitUntil: "networkidle" });
    expect(errors).toEqual([]);
  });
});

test.describe("redirects keep the link's fragment @engines", () => {
  test("/c#invite lands on the chat host's /c#invite", async ({ browser, baseURL }) => {
    const host = await chatHost();
    const context = await browser.newContext({ ...host.context, baseURL });
    try {
      const page = await context.newPage();
      await page.goto(`/c#${INVITE}`);
      await expect(page).toHaveURL(`${CHAT}/c#${INVITE}`);
      expect(await page.evaluate(() => location.hash)).toBe(`#${INVITE}`);
      await page.goto("/start");
      await expect(page).toHaveURL(`${CHAT}/`);
      // The fragment never reached a server.
      expect(host.paths).toEqual(["/c", "/"]);
    } finally {
      await context.close();
      host.stop();
    }
  });
});

test.describe("requests", () => {
  test("no request leaves the origin except the chat app's prefetch, which hover starts", async ({ page, context, baseURL }) => {
    const seen = [];
    context.on("request", (r) => seen.push(r.url()));
    await context.route(`${CHAT}/**`, chatStub);
    for (const path of Object.keys(PAGES)) {
      await page.goto(path, { waitUntil: "networkidle" });
    }
    const before = seen.filter((u) => !u.startsWith(baseURL));
    expect(before, "requests to other origins before any hover").toEqual([]);
    await page.goto("/", { waitUntil: "networkidle" });
    await page.getByRole("link", { name: "Start a chat" }).first().hover();
    await expect.poll(() => seen.filter((u) => u.startsWith(CHAT)).length, { message: "hover prefetches the chat app" }).toBeGreaterThan(0);
    const other = seen.filter((u) => !u.startsWith(baseURL) && !u.startsWith(`${CHAT}/`));
    expect(other).toEqual([]);
  });
});

test.describe("design rules", () => {
  test("ember paints at most two things a view (the wordmark and Start a chat)", async ({ page }) => {
    for (const scheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: scheme });
      for (const path of ALL) {
        await page.goto(path);
        const painted = await page.evaluate(() => {
          const probe = document.createElement("i");
          probe.style.color = "var(--accent)";
          document.body.append(probe);
          const accent = getComputedStyle(probe).color;
          probe.remove();
          // An element counts when it paints ember itself: its background, a visible border, or
          // text colour it doesn't inherit from an ember parent.
          return [...document.querySelectorAll("body *")]
            .filter((el) => {
              if (!el.getClientRects().length) return false;
              const s = getComputedStyle(el);
              const border = parseFloat(s.borderTopWidth) > 0 && s.borderTopColor === accent;
              const text = s.color === accent && getComputedStyle(el.parentElement).color !== accent;
              return s.backgroundColor === accent || border || text;
            })
            .map((el) => el.tagName + (el.className ? `.${el.className}` : ""));
        });
        expect(painted.length, `${scheme} ${path}: ${painted.join(", ")}`).toBeLessThanOrEqual(2);
      }
    }
  });

  test("the fuse burns once with motion, and stays still under reduced motion", async ({ page }) => {
    await page.goto("/");
    const anims = () => page.locator(".fuse").evaluate((el) => [el, ...el.querySelectorAll("*")].flatMap((e) => e.getAnimations()).map((a) => a.effect.getComputedTiming().iterations));
    expect(await anims()).toEqual([1]);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    expect(await anims()).toEqual([]);
  });

  test("nothing scrolls sideways at 320 px, and controls are at least 44 px", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    for (const path of ALL) {
      await page.goto(path);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), path).toBe(true);
      const small = await page.evaluate(() =>
        [...document.querySelectorAll("header a, nav a, footer a, .cta, summary, .site-foot a")]
          .filter((el) => el.getClientRects().length)
          .map((el) => [el.textContent.trim(), el.getBoundingClientRect()])
          .filter(([, r]) => r.height < 44 || r.width < 44)
          .map(([t, r]) => `${t} ${Math.round(r.width)}×${Math.round(r.height)}`),
      );
      expect(small, path).toEqual([]);
    }
  });
});

test.describe("accessibility @a11y", () => {
  for (const scheme of ["light", "dark"]) {
    for (const width of [390, 1440]) {
      test(`axe finds nothing at ${width} px, ${scheme}`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ colorScheme: scheme });
        for (const path of ALL) {
          await page.goto(path);
          // Open every question, so the answers are checked too.
          await page.locator("details").evaluateAll((ds) => ds.forEach((d) => (d.open = true)));
          const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
          expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" | ")}`), path).toEqual([]);
        }
      });
    }
  }
});

test.describe("the old app's service worker", () => {
  test.setTimeout(240_000);
  let tmp, appServer;
  test.afterAll(() => {
    appServer?.kill();
    if (tmp) rmSync(tmp, { recursive: true, force: true });
  });

  test("removes itself: /c#invite ends on the chat host, other tabs reload as the site except one loaded at /chat, nothing is left", async ({ browser }) => {
    tmp = mkdtempSync(join(tmpdir(), "brnr-site-oldsw-"));
    const app = join(tmp, "app");
    const NO_API = "http://127.0.0.1:9";
    execFileSync("npx", ["vite", "build", "--outDir", app, "--emptyOutDir"], {
      cwd: join(root, "brnr-web"),
      stdio: "pipe",
      env: { ...process.env, NODE_ENV: "production", VITE_API_BASE_URL: NO_API, VITE_WS_BASE_URL: NO_API },
    });
    const port = 8812;
    const origin = `http://127.0.0.1:${port}`;
    appServer = spawn("node", [join(root, "node_modules/serve/build/main.js"), app, "-s", "-l", `tcp://127.0.0.1:${port}`, "--no-clipboard", "-L"], { stdio: "ignore" });
    for (let i = 0; i < 100 && !(await fetch(origin).then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 100));

    const host = await chatHost();
    const context = await browser.newContext(host.context);
    const page = await context.newPage();
    await page.goto(`${origin}/`);
    // The real app worker installs and takes the page (vite-plugin-pwa, registered in main.tsx).
    await page.waitForFunction(async () => !!(await navigator.serviceWorker.ready).active, null, { timeout: 30_000 });
    expect(await page.evaluate(async () => (await caches.keys()).length)).toBeGreaterThan(0);
    // Two more old-app tabs: one on Start, and one loaded at /chat (a tab reloaded on /chat). A
    // worker sees each tab at the URL it loaded with (Client.url ignores pushState and
    // replaceState in Chromium, Firefox and WebKit), so the /chat tab counts as /chat even
    // after the app sends a bare /chat on to Start.
    const startTab = await context.newPage();
    await startTab.goto(`${origin}/`);
    await startTab.evaluate(() => (window.oldPage = true));
    const chatTab = await context.newPage();
    await chatTab.goto(`${origin}/chat`);
    await chatTab.evaluate(() => (window.oldPage = true));
    // A chat started in-app reaches /chat by the history API (openChat.ts), so the worker sees
    // it at "/" and reloads it: the known limit of SPEC's /chat exception (PLAN.md Log,
    // 2026-12-04). Pinned here so a change in either direction shows.
    const liveChatTab = await context.newPage();
    await liveChatTab.goto(`${origin}/`);
    await liveChatTab.evaluate(() => {
      history.pushState(null, "", "/chat");
      window.oldPage = true;
    });

    // The origin switches to the site, as brnr. will in S3.
    appServer.kill();
    for (let i = 0; i < 50 && (await fetch(origin).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 100));
    const siteServer = await serveSite(site, port);
    try {
      await page.goto(`${origin}/c#${INVITE}`);
      await expect(page).toHaveURL(`${CHAT}/c#${INVITE}`, { timeout: 30_000 });
      const check = await context.newPage();
      await check.goto(`${origin}/security`);
      await expect(check.locator("h1")).toBeVisible();
      expect(await check.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
      expect(await check.evaluate(async () => (await caches.keys()).length)).toBe(0);
      // The Start tab reloaded as the site; the chat tab is the same old page, still on /chat.
      await expect(startTab.locator("main h1")).toHaveText("A private chat that burns out within a day.");
      expect(await startTab.evaluate(() => window.oldPage)).toBeUndefined();
      expect(await chatTab.evaluate(() => window.oldPage), "a tab loaded at /chat keeps running").toBe(true);
      await expect(liveChatTab.locator("main h1")).toHaveText("A private chat that burns out within a day.");
      expect(await liveChatTab.evaluate(() => window.oldPage), "a tab moved to /chat in-app is reloaded").toBeUndefined();
      expect(host.paths).toEqual(["/c"]);
    } finally {
      siteServer.stop();
      await context.close();
      host.stop();
    }
  });
});
