import React, { useEffect, useState } from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { X } from "lucide-react";
import "./index.css";
import "./ui.css";
import { ensureAuth } from "./api/client";
import { sweepEndedChats } from "./crypto/e2ee";
import { StartPage } from "./pages/StartPage";
import { ChatPage } from "./pages/ChatPage";
import { JoinPage } from "./pages/JoinPage";
import { PrivacyPage } from "./pages/PrivacyPage";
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
    const bg = getComputedStyle(document.body).backgroundColor;
    metas.forEach((m) => {
      m.dataset.base ??= m.content;
      m.content = bg;
    });
  }, [prefs.themeMode]);
  return null;
}

type BootState = "loading" | "ready" | "error";

const SWEEP_INTERVAL_MS = 5 * 60_000;

function AppRoutes(): React.ReactElement {
  const [boot, setBoot] = useState<BootState>("loading");

  useEffect(() => {
    ensureAuth()
      .then(() => setBoot("ready"))
      .catch(() => setBoot("error"));
  }, []);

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

  if (boot === "loading") {
    return (
      <main className="center-screen" aria-busy="true">
        <h1 className="wordmark">BRNR</h1>
        <span className="spinner boot-spinner" aria-hidden="true" />
      </main>
    );
  }

  if (boot === "error") {
    return (
      <main className="center-screen">
        <h1 className="dialog-title">Can't reach BRNR.</h1>
        <p className="helper">Check your connection and try again.</p>
        <Button onClick={() => window.location.reload()}>Try again</Button>
      </main>
    );
  }

  return (
    <Routes>
      <Route path="/" element={<StartPage />} />
      {/* An alias kept for old links and the e2e suite. */}
      <Route path="/start" element={<StartPage />} />
      <Route path="/c" element={<JoinPage />} />
      <Route path="/chat" element={<ChatPage />} />
      <Route path="/privacy" element={<PrivacyPage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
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
      <AppRoutes />
      <UpdateBanner />
    </BrowserRouter>
  );
}
