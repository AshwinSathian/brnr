import { rgbOf } from "./lib/rgbOf";
import React, { lazy, Suspense, useEffect, useRef, useState, ViewTransition } from "react";
import { BrowserRouter, Routes, Route, Navigate, useLocation, useNavigate } from "react-router-dom";
import { X } from "lucide-react";
import "./index.css";
import "./ui.css";
import { sweepEndedChats } from "./crypto/e2ee";
import { StartPage } from "./pages/StartPage";
import { JoinPage } from "./pages/JoinPage";
import { Button } from "./components/ui/Button";
import { usePreferences } from "./hooks/usePreferences";
import { applyUpdate } from "./lib/swUpdate";

/**
 * "System" (the default) leaves data-theme unset so CSS follows the OS, and the two
 * theme-color metas in index.html keep their media queries. An explicit Light or Dark pins
 * data-theme, and both metas take the computed page background (no colour lives in TSX).
 */
function ThemeApplier(): null {
  const { prefs } = usePreferences();
  useEffect(() => {
    const root = document.documentElement;
    const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
    if (prefs.themeMode === "system") {
      root.removeAttribute("data-theme");
      metas.forEach((m) => {
        if (m.dataset.base) m.content = m.dataset.base;
      });
      return;
    }
    root.setAttribute("data-theme", prefs.themeMode);
    const bg = rgbOf(getComputedStyle(document.body).backgroundColor);
    metas.forEach((m) => {
      m.dataset.base ??= m.content;
      m.content = bg;
    });
  }, [prefs.themeMode]);
  return null;
}

const SWEEP_INTERVAL_MS = 5 * 60_000;

/**
 * Discreet mode (O6, UX-17): `data-discreet` blurs message text until pressed (CSS), and
 * `data-away` blurs the whole app while the tab is hidden, which also keeps it out of most
 * task-switcher snapshots.
 */
function DiscreetApplier(): null {
  const { prefs } = usePreferences();
  useEffect(() => {
    const root = document.documentElement;
    if (!prefs.discreet) {
      delete root.dataset.discreet;
      delete root.dataset.away;
      return;
    }
    root.dataset.discreet = "";
    const away = () => {
      if (document.visibilityState === "hidden") root.dataset.away = "";
      else delete root.dataset.away;
    };
    document.addEventListener("visibilitychange", away);
    return () => document.removeEventListener("visibilitychange", away);
  }, [prefs.discreet]);
  return null;
}

/**
 * After an in-app navigation, focus lands on the new page's h1 (A11Y-7), unless the page
 * already put it somewhere (the composer, a refusal heading). The first load keeps the
 * browser's own focus.
 */
/**
 * The installed app focuses an open window for a link (manifest launch_handler
 * focus-existing); the link itself arrives here, so an invite tapped while BRNR is open
 * still opens its invite page.
 */
function LaunchLinks(): null {
  const navigate = useNavigate();
  useEffect(() => {
    const q = (window as unknown as { launchQueue?: { setConsumer(fn: (p: { targetURL?: string }) => void): void } }).launchQueue;
    q?.setConsumer((p) => {
      if (!p.targetURL) return;
      const u = new URL(p.targetURL);
      // Only an invite or a drop link moves the window; tapping the icon (start_url) keeps an open chat open.
      if (u.origin !== location.origin || !["/c", "/r", "/s", "/a"].includes(u.pathname) || u.href === location.href) return;
      void navigate(u.pathname + u.search + u.hash, { replace: true });
    });
  }, [navigate]);
  return null;
}

// Loaded on first use (ZCQ-1): Start and the invite page don't download the chat. The service
// worker precaches both chunks, so after the first visit they load from disk.
// A tab older than the last deploy asks for a chunk that's gone (each release replaces dist):
// reload once to get the new build, instead of a blank page. Not again within 10 s.
function reloadOnce(err: unknown): Promise<never> {
  try {
    if (Date.now() - Number(sessionStorage.getItem("brnr.chunkReload")) > 10_000) {
      sessionStorage.setItem("brnr.chunkReload", String(Date.now()));
      location.reload();
      return new Promise<never>(() => undefined);
    }
  } catch {
    // storage blocked: fall through
  }
  return Promise.reject(err instanceof Error ? err : new Error(String(err)));
}
const ChatPage = lazy(() => import("./pages/ChatPage").then((m) => ({ default: m.ChatPage }), reloadOnce));
// The link pages (docs/plans/drops) carry the drops' crypto: loaded only when opened.
const RequestPage = lazy(() => import("./pages/RequestPage").then((m) => ({ default: m.RequestPage }), reloadOnce));
const NotePage = lazy(() => import("./pages/NotePage").then((m) => ({ default: m.NotePage }), reloadOnce));
const ContactPage = lazy(() => import("./pages/ContactPage").then((m) => ({ default: m.ContactPage }), reloadOnce));
const LinksPage = lazy(() => import("./pages/LinksPage").then((m) => ({ default: m.LinksPage }), reloadOnce));

/** The privacy policy lives on the brand site; old bookmarks and cached links still land there. */
function PrivacyRedirect(): null {
  useEffect(() => location.replace("https://brnr.ashwinsathian.com/privacy"), []);
  return null;
}

function RouteFocus(): null {
  const { pathname } = useLocation();
  // The first path, not a first-run flag: StrictMode runs effects twice on mount.
  const initial = useRef<string | null>(pathname);
  useEffect(() => {
    if (pathname === initial.current) return;
    initial.current = null;
    // A lazy page has no h1 until its chunk arrives: keep looking for about a second.
    let t = 0;
    let tries = 60;
    const look = () => {
      const active = document.activeElement;
      if (active && active !== document.body && active.isConnected) return;
      const h1 = document.querySelector<HTMLElement>("main h1") ?? document.querySelector<HTMLElement>("h1");
      if (!h1) {
        if (--tries > 0) t = requestAnimationFrame(look);
        return;
      }
      if (!h1.hasAttribute("tabindex")) h1.tabIndex = -1;
      h1.focus({ preventScroll: true });
    };
    t = requestAnimationFrame(look);
    return () => cancelAnimationFrame(t);
  }, [pathname]);
  return null;
}

/**
 * Every route renders at once (WQ-4): sign-in happens on the first action that needs the API,
 * so / never calls it and Start paints without waiting on the network.
 */
function AppRoutes(): React.ReactElement {
  // Chats past their end leave nothing in this browser (D17): at startup, every few minutes
  // and on return to the tab, so a PWA left open sweeps too (COR-8). Local only: no network.
  useEffect(() => {
    const sweep = () => void sweepEndedChats().catch(() => undefined);
    const onVisible = () => document.visibilityState === "visible" && sweep();
    sweep();
    const t = setInterval(sweep, SWEEP_INTERVAL_MS);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  return (
    <Suspense fallback={null}>
      {/* Route changes cross over (old page out, new one rises in); ui.css styles ".route". */}
      <ViewTransition default="route">
      <Routes>
        <Route path="/" element={<StartPage />} />
        {/* An alias kept for old links and the e2e suite. */}
        <Route path="/start" element={<StartPage />} />
        <Route path="/c" element={<JoinPage />} />
        <Route path="/chat" element={<ChatPage />} />
        <Route path="/r" element={<RequestPage />} />
        <Route path="/s" element={<NotePage />} />
        <Route path="/a" element={<ContactPage />} />
        <Route path="/links" element={<LinksPage />} />
        <Route path="/privacy" element={<PrivacyRedirect />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </ViewTransition>
    </Suspense>
  );
}

// ── SW update banner ─────────────────────────────────────────────────────────

function UpdateBanner(): React.ReactElement | null {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const handler = () => setVisible(true);
    window.addEventListener("pwa-update-available", handler);
    return () => window.removeEventListener("pwa-update-available", handler);
  }, []);

  if (!visible) return null;

  return (
    <div role="status" className="update-banner">
      <span>New version ready</span>
      <Button
        onClick={applyUpdate}
      >
        Reload
      </Button>
      <button type="button" className="toast-close" onClick={() => setVisible(false)} aria-label="Dismiss">
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

// ── App root ──────────────────────────────────────────────────────────────────

export function App(): React.ReactElement {
  return (
    <BrowserRouter>
      <ThemeApplier />
      <DiscreetApplier />
      <RouteFocus />
      <LaunchLinks />
      <AppRoutes />
      <UpdateBanner />
    </BrowserRouter>
  );
}
