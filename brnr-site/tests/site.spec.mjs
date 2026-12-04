// The brand site in a real browser, served by `wrangler dev` (C3, and the @a11y part of C1).
// SPEC.md: headers, redirects that keep the link's #, the old app's service worker removing
// itself, no request to another origin but the chat app's prefetch, axe in both schemes.
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer as createHttp, request as httpRequest } from "node:http";
import { createServer as createHttps } from "node:https";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { CHAT, PAGES, parseHeaders, REDIRECTS, serveSite } from "../../scripts/site-gates.mjs";

const site = resolve(import.meta.dirname, "..");
const root = resolve(site, "..");
const ALL = [...Object.keys(PAGES), "/404-test-missing"];
const INVITE = "0123456789AB.24h.Y29tbWl0bWVudA.cHNr";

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
      expect(h["cache-control"], path).toBe("no-cache, no-transform");
      expect(h["content-type"], path).toMatch(/^text\/html/);
    }
    const sw = await request.get("/sw.js");
    expect(sw.headers()["cache-control"]).toBe("no-cache, no-transform");
    expect(sw.headers()["content-type"]).toMatch(/javascript/);
    const font = readFileSync(join(site, "dist/index.html"), "utf8").match(/href="(\/fonts\/[^"]+)"/)[1];
    expect((await request.get(font)).headers()["cache-control"]).toBe("public, max-age=31536000, immutable");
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
    // Chromium's prefetch skips Playwright's routing and request events once the chat host
    // resolves (since S2), so prefetches are read from DevTools' Preload domain instead.
    const prefetched = [];
    const cdp = await context.newCDPSession(page);
    await cdp.send("Preload.enable");
    cdp.on("Preload.prefetchStatusUpdated", (e) => prefetched.push(e.prefetchUrl));
    for (const path of Object.keys(PAGES)) {
      await page.goto(path, { waitUntil: "networkidle" });
    }
    expect(seen.filter((u) => !u.startsWith(baseURL)), "requests to other origins").toEqual([]);
    expect(prefetched, "prefetches before any hover").toEqual([]);
    await page.goto("/", { waitUntil: "networkidle" });
    await page.getByRole("link", { name: "Start a chat" }).first().hover();
    await expect.poll(() => prefetched.length, { message: "hover prefetches the chat app" }).toBeGreaterThan(0);
    expect(new Set(prefetched)).toEqual(new Set([`${CHAT}/`]));
    expect(seen.filter((u) => !u.startsWith(baseURL) && u !== `${CHAT}/`)).toEqual([]);
  });
});

test.describe("design rules @design", () => {
  // Ember is resolved in both schemes, since a charcoal band sets color-scheme: dark inside a
  // light page; background images count too. --bubble-mine (the hero drawing's sent bubble, on
  // design-system.md's allowlist and outside the two-count) is counted, not exempted: at most
  // one, and only on the home page.
  test("ember paints at most two things a view (the wordmark and Start a chat)", async ({ page }) => {
    for (const scheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: scheme });
      for (const path of ALL) {
        await page.goto(path);
        const { ember, bubbles } = await page.evaluate(() => {
          const resolve = (scheme, value) => {
            const probe = document.createElement("i");
            probe.style.colorScheme = scheme;
            probe.style.color = value;
            document.body.append(probe);
            const c = getComputedStyle(probe).color;
            probe.remove();
            return c;
          };
          const accents = new Set(["light", "dark"].map((s) => resolve(s, "var(--accent)")));
          const bubble = new Set(["light", "dark"].map((s) => resolve(s, "var(--bubble-mine)")));
          const name = (el) => el.tagName + (el.className ? `.${el.className}` : "");
          const shown = [...document.querySelectorAll("body *")].filter((el) => el.getClientRects().length);
          // An element counts when it paints ember itself: its background (colour or image), a
          // visible border, or text colour it doesn't inherit from an ember parent.
          const isEmber = (el) => {
            const s = getComputedStyle(el);
            const border = parseFloat(s.borderTopWidth) > 0 && accents.has(s.borderTopColor);
            const text = accents.has(s.color) && !accents.has(getComputedStyle(el.parentElement).color);
            return accents.has(s.backgroundColor) || [...accents].some((a) => s.backgroundImage.includes(a)) || border || text;
          };
          return {
            ember: shown.filter(isEmber).map(name),
            bubbles: shown.filter((el) => !isEmber(el) && bubble.has(getComputedStyle(el).backgroundColor)).map(name),
          };
        });
        expect(ember.length, `${scheme} ${path}: ${ember.join(", ")}`).toBeLessThanOrEqual(2);
        expect(bubbles.length, `${scheme} ${path} sent bubbles: ${bubbles.join(", ")}`).toBeLessThanOrEqual(path === "/" ? 1 : 0);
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

test.describe("charcoal bands and display scale @s1", () => {
  test("every page opens and closes on the charcoal band, in both schemes", async ({ page }) => {
    for (const scheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: scheme });
      for (const path of ALL) {
        await page.goto(path);
        const r = await page.evaluate(() => {
          const probe = document.createElement("i");
          probe.style.cssText = "color-scheme: dark; background: var(--bg)";
          document.body.append(probe);
          const charcoal = getComputedStyle(probe).backgroundColor;
          probe.remove();
          const bg = (el) => getComputedStyle(el).backgroundColor;
          const h1 = document.querySelector("main h1");
          // The nearest ancestor that paints a ground.
          let ground = h1;
          while (ground && getComputedStyle(ground).backgroundColor === "rgba(0, 0, 0, 0)") ground = ground.parentElement;
          return { charcoal, head: bg(document.querySelector(".site-head")), h1: bg(ground), foot: bg(document.querySelector(".site-foot")) };
        });
        expect(r.head, `${scheme} ${path} header`).toBe(r.charcoal);
        expect(r.h1, `${scheme} ${path} h1 ground`).toBe(r.charcoal);
        expect(r.foot, `${scheme} ${path} footer`).toBe(r.charcoal);
      }
    }
    // The phone's browser chrome matches the band in both schemes.
    await page.goto("/");
    const colours = await page.locator('meta[name="theme-color"]').evaluateAll((ms) => ms.map((m) => m.content));
    expect(colours).toEqual(["#0e0c0a"]);
  });

  test("the home headline is sized to its column", async ({ page }) => {
    for (const [width, min] of [[390, 48], [1440, 90]]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      const h1 = page.locator("main h1");
      const size = await h1.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      expect(size, `h1 at ${width}`).toBeGreaterThanOrEqual(min);
      // It still fits: no line wider than its column.
      expect(await h1.evaluate((el) => el.scrollWidth <= el.clientWidth), `h1 fits at ${width}`).toBe(true);
      // The action stays above the fold.
      const cta = await page.locator(".cta").first().boundingBox();
      expect(cta.y + cta.height, `Start a chat above the fold at ${width}`).toBeLessThanOrEqual(900);
    }
  });

  test("Start a chat shows its hover state on focus: an underline, no ring", async ({ page }) => {
    await page.goto("/");
    const cta = page.locator(".cta").first();
    const look = () => cta.evaluate((el) => ({ line: getComputedStyle(el).textDecorationLine, outline: getComputedStyle(el).outlineStyle }));
    expect((await look()).line).toBe("none");
    await cta.focus();
    expect(await look()).toEqual({ line: "underline", outline: "none" });
  });
});

test.describe("the hero drawing burns @s2", () => {
  // The hero is the app's chat drawn in HTML: a view-once message is opened and burns to the
  // app's ash line, once. Reduced motion shows where it ends.
  const state = (page) =>
    page.locator(".demo").evaluate((demo) => {
      const once = demo.querySelector(".once");
      const shown = (el) => getComputedStyle(el).visibility === "visible" && Number(getComputedStyle(el).opacity) > 0.99;
      return {
        bubble: shown(once.querySelector(".b")),
        flag: shown(once.querySelector(".m-flag")),
        ash: shown(once.querySelector(".ash")) ? once.querySelector(".ash").textContent.trim() : null,
        box: JSON.stringify(demo.getBoundingClientRect()),
        anims: demo.getAnimations({ subtree: true }).map((a) => a.effect.getComputedTiming().iterations),
      };
    });

  test("it says it's a sample, and shows one sent bubble", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator(".demo figcaption")).toContainText("sample");
    await expect(page.locator(".demo [role=img]")).toHaveAttribute("aria-label", /sample/i);
    await expect(page.locator(".demo .theirs")).toHaveCount(2);
    await expect(page.locator(".demo .mine")).toHaveCount(1);
  });

  test("with motion the view-once message burns once to 'Opened · burned', and nothing moves", async ({ page }) => {
    await page.goto("/");
    const start = await state(page);
    expect(start.bubble || start.anims.length > 0, "the bubble is there to burn").toBe(true);
    expect(start.anims.length, "the drawing animates").toBeGreaterThan(3);
    expect(start.anims.every((n) => n === 1), `every animation runs once: ${start.anims}`).toBe(true);
    await page.locator(".demo").evaluate((d) => d.getAnimations({ subtree: true }).forEach((a) => a.finish()));
    const end = await state(page);
    expect(end).toMatchObject({ bubble: false, flag: false, ash: "Opened · burned" });
    expect(end.box, "the drawing keeps its size").toBe(start.box);
  });

  test("with reduced motion it starts burned, with nothing running", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    expect(await state(page)).toMatchObject({ bubble: false, flag: false, ash: "Opened · burned", anims: [] });
  });
});

test.describe("home sections with their own forms @s3", () => {
  const colourOf = (page, scheme, value) =>
    page.evaluate(([scheme, value]) => {
      const probe = document.createElement("i");
      probe.style.cssText = `color-scheme: ${scheme}; color: ${value}`;
      document.body.append(probe);
      const c = getComputedStyle(probe).color;
      probe.remove();
      return c;
    }, [scheme, value]);

  test("How it works is a timeline: one row on wide screens, in primary text", async ({ page }) => {
    for (const scheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto("/");
      const steps = page.locator("ol.steps > li");
      await expect(steps).toHaveCount(4);
      const tops = await steps.evaluateAll((ls) => ls.map((l) => Math.round(l.getBoundingClientRect().top)));
      expect(new Set(tops).size, `one row at 1440: ${tops}`).toBe(1);
      const primary = await colourOf(page, scheme, "var(--text-primary)");
      for (const c of await page.locator("ol.steps p").evaluateAll((ps) => ps.map((p) => getComputedStyle(p).color))) expect(c, scheme).toBe(primary);
    }
    await page.setViewportSize({ width: 390, height: 900 });
    await page.goto("/");
    const tops = await page.locator("ol.steps > li").evaluateAll((ls) => ls.map((l) => Math.round(l.getBoundingClientRect().top)));
    expect(new Set(tops).size, "stacked at 390").toBe(4);
  });

  test("What the server sees is a full-bleed band that draws the link split at #", async ({ page }) => {
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      const band = page.locator("section:has(> .wrap > #sees)");
      const r = await band.evaluate((el) => ({ w: el.getBoundingClientRect().width, vw: document.documentElement.clientWidth, bg: getComputedStyle(el).backgroundColor, page: getComputedStyle(document.body).backgroundColor }));
      expect(r.w, `full bleed at ${width}`).toBe(r.vw);
      expect(r.bg, "its own ground").not.toBe(r.page);
      await expect(band.locator(".link-sent")).toHaveText("chat.brnr.ashwinsathian.com/c");
      await expect(band.locator(".link-key")).toHaveText(/^#/);
      await expect(band.locator("figcaption")).toContainText("never send the part after the #");
      await expect(band.locator("table")).toBeVisible();
    }
  });

  test("the two honest sections sit side by side on wide screens", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    const y = (id) => page.locator(`#${id}`).evaluate((h) => Math.round(h.getBoundingClientRect().top));
    expect(await y("else")).toBe(await y("limits"));
    await page.setViewportSize({ width: 390, height: 900 });
    await page.goto("/");
    expect(await y("else")).toBeLessThan(await y("limits"));
  });

  test("the page closes on the band with a display line and an ink Start a chat", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const scheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto("/");
      const close = page.locator("main > section:last-child");
      await expect(close).toHaveClass(/\bband\b/);
      const h2 = close.locator("h2");
      expect(await h2.evaluate((h) => parseFloat(getComputedStyle(h).fontSize))).toBeGreaterThanOrEqual(64);
      const cta = close.getByRole("link", { name: "Start a chat" });
      await expect(cta).toHaveAttribute("href", "https://chat.brnr.ashwinsathian.com/");
      expect(await cta.evaluate((a) => getComputedStyle(a).backgroundColor)).toBe(await colourOf(page, "dark", "var(--text-primary)"));
    }
  });

  test("section headings are display size", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    for (const size of await page.locator("main h2").evaluateAll((hs) => hs.map((h) => parseFloat(getComputedStyle(h).fontSize)))) expect(size).toBeGreaterThanOrEqual(48);
  });
});

test.describe("trust pages and the 404 @s4", () => {
  test("/security lists its sections under the title, each linking to its heading", async ({ page }) => {
    await page.goto("/security");
    const toc = page.getByRole("navigation", { name: "On this page" });
    const links = await toc.getByRole("link").evaluateAll((as) => as.map((a) => [a.getAttribute("href"), a.textContent.trim()]));
    const headings = await page.locator(".doc-sections h2").evaluateAll((hs) => hs.map((h) => [`#${h.id}`, h.textContent.trim()]));
    expect(links).toEqual(headings);
    expect(headings.length).toBe(6);
    // It sits in the band, with the title.
    expect(await toc.evaluate((n) => !!n.closest(".band"))).toBe(true);
  });

  test("/security's suite facts are set as a sheet on the panel ground", async ({ page }) => {
    await page.goto("/security");
    const [bg, panel] = await page.locator("dl.facts").evaluate((dl) => {
      const probe = document.createElement("i");
      probe.style.background = "var(--panel)";
      dl.append(probe);
      const p = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return [getComputedStyle(dl).backgroundColor, p];
    });
    expect(bg).toBe(panel);
  });

  test("the 404 says one dry line, links home, and its band meets the footer", async ({ page }) => {
    await page.goto("/404-test-missing");
    await expect(page.locator("main h1")).toHaveText("Nothing here.");
    await expect(page.locator("main p").first()).toHaveText("Not even ash.");
    await expect(page.locator("main").getByRole("link", { name: "Go to the BRNR home page" })).toHaveAttribute("href", "/");
    const gap = await page.evaluate(() => document.querySelector(".site-foot").getBoundingClientRect().top - document.querySelector(".notfound-band").getBoundingClientRect().bottom);
    expect(gap).toBe(0);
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
  const NO_API = "http://127.0.0.1:9";
  let tmp, app, appServer;
  test.beforeAll(() => {
    tmp = mkdtempSync(join(tmpdir(), "brnr-site-oldsw-"));
    app = join(tmp, "app");
    execFileSync("npx", ["vite", "build", "--outDir", app, "--emptyOutDir"], {
      cwd: join(root, "brnr-web"),
      stdio: "pipe",
      env: { ...process.env, NODE_ENV: "production", VITE_API_BASE_URL: NO_API, VITE_WS_BASE_URL: NO_API },
    });
  });
  test.afterAll(() => {
    appServer?.kill();
    if (tmp) rmSync(tmp, { recursive: true, force: true });
  });

  /** The built app as a static host with SPA fallback (what PM2's `serve -s` did on brnr.). */
  const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".txt": "text/plain" };
  function serveApp(port) {
    const server = createHttp((req, res) => {
      let file = join(app, decodeURIComponent(new URL(req.url, "http://x").pathname));
      if (!file.startsWith(app) || !existsSync(file) || statSync(file).isDirectory()) file = join(app, "index.html");
      res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" });
      res.end(readFileSync(file));
    }).listen(port, "127.0.0.1");
    return { kill: () => (server.closeAllConnections(), server.close()) };
  }

  /** Serves the built app at `origin`, with its real worker installed and controlling `page`. */
  async function oldApp(context, port) {
    const origin = `http://127.0.0.1:${port}`;
    appServer = serveApp(port);
    for (let i = 0; i < 100 && !(await fetch(origin).then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 100));
    const page = await context.newPage();
    await page.goto(`${origin}/`);
    // The real app worker installs and takes the page (vite-plugin-pwa, registered in main.tsx).
    await page.waitForFunction(async () => !!(await navigator.serviceWorker.ready).active, null, { timeout: 30_000 });
    expect(await page.evaluate(async () => (await caches.keys()).length)).toBeGreaterThan(0);
    return { origin, page };
  }

  /** An old-app tab, marked so a reload shows: `window.oldPage` is gone once it reloads. */
  async function tab(context, url, setup = () => undefined) {
    const p = await context.newPage();
    await p.goto(url);
    await p.evaluate(setup);
    await p.evaluate(() => (window.oldPage = true));
    return p;
  }

  /** The origin switches to the site, as brnr. does in S3. */
  async function becomeSite(port) {
    appServer.kill();
    const origin = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 50 && (await fetch(origin).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 100));
    return serveSite(site, port);
  }

  const reloaded = async (p) => (await p.evaluate(() => window.oldPage)) === undefined;
  const SITE_H1 = "A private chat that burns out within a day.";

  test("with no chat open it removes itself, /c#invite ends on the chat host, and every tab reloads as the site", async ({ browser }) => {
    const port = 8812;
    const host = await chatHost();
    const context = await browser.newContext(host.context);
    const { origin, page } = await oldApp(context, port);
    const startTab = await tab(context, `${origin}/`);
    // Loaded at /chat (a reloaded chat tab) but with no chat open: nothing to keep, and the
    // reload follows the site's /chat redirect to the app.
    const chatTab = await tab(context, `${origin}/chat`);
    const siteServer = await becomeSite(port);
    try {
      await page.goto(`${origin}/c#${INVITE}`);
      await expect(page).toHaveURL(`${CHAT}/c#${INVITE}`, { timeout: 30_000 });
      const check = await context.newPage();
      await check.goto(`${origin}/security`);
      await expect(check.locator("h1")).toBeVisible();
      expect(await check.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
      expect(await check.evaluate(async () => (await caches.keys()).length)).toBe(0);
      await expect(startTab.locator("main h1")).toHaveText(SITE_H1);
      expect(await reloaded(startTab)).toBe(true);
      // Reloaded at /chat, the site's 301 sends it on to the app.
      await expect(chatTab).toHaveURL(`${CHAT}/chat`, { timeout: 30_000 });
      expect(host.paths.sort()).toEqual(["/c", "/chat"]);
    } finally {
      siteServer.stop();
      await context.close();
      host.stop();
    }
  });

  // The old app holds "brnr-seat:<chatId>" while a chat is open (brnr-web/src/chat/session.ts);
  // the tab takes it here directly, as the app does in boot(). In Firefox and WebKit the worker
  // matches the lock's clientId to the tab and reloads only the others; Chromium names the holder
  // with another identifier, so the worker reloads nothing (sw.js).
  test("a tab with a chat open keeps running; others reload where the browser names the lock's tab @engines", async ({ browser, browserName }) => {
    const port = 8812;
    const context = await browser.newContext();
    const { origin } = await oldApp(context, port);
    const startTab = await tab(context, `${origin}/`);
    const liveTab = await tab(context, `${origin}/`, () => {
      navigator.locks.request("brnr-seat:test-chat", () => new Promise(() => {}));
      history.pushState(null, "", "/chat");
    });
    const siteServer = await becomeSite(port);
    try {
      const check = await context.newPage();
      await check.goto(`${origin}/security`);
      await expect(check.locator("h1")).toBeVisible();
      await expect.poll(() => check.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length), { timeout: 30_000 }).toBe(0);
      expect(await check.evaluate(async () => (await caches.keys()).length)).toBe(0);
      if (browserName === "chromium") {
        // Give a wrong reload time to happen before asserting it didn't.
        await check.waitForTimeout(2_000);
        expect(await reloaded(startTab), "chromium: no tab reloads while a chat is open").toBe(false);
      } else {
        await expect(startTab.locator("main h1")).toHaveText(SITE_H1, { timeout: 30_000 });
        expect(await reloaded(startTab)).toBe(true);
      }
      expect(await reloaded(liveTab), "the tab with a chat open keeps running").toBe(false);
      expect(await liveTab.evaluate(() => location.pathname)).toBe("/chat");
    } finally {
      siteServer.stop();
      await context.close();
    }
  });
});
