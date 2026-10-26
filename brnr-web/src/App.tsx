import React, { useEffect, useCallback, useState } from "react";
import { BrowserRouter, Routes, Route, Navigate, useNavigate, useLocation, useParams } from "react-router-dom";
import { X } from "lucide-react";
import type { ChatTtlOption } from "@brnr/contracts";
import { CHAT_ID_REGEX } from "@brnr/contracts";
import "./index.css";
import "./ui.css";
import { ensureAuth } from "./api/client";
import { StartPage } from "./pages/StartPage";
import { ChatPage } from "./pages/ChatPage";
import { PrivacyPage } from "./pages/PrivacyPage";
import { Button } from "./components/ui/Button";
import { usePreferences } from "./hooks/usePreferences";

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

function AppRoutes(): React.ReactElement {
  const [boot, setBoot] = useState<BootState>("loading");
  const navigate = useNavigate();

  useEffect(() => {
    ensureAuth()
      .then(() => setBoot("ready"))
      .catch(() => setBoot("error"));
  }, []);

  const handleJoin = useCallback(
    (chatId: string, ttl?: ChatTtlOption) => {
      navigate(`/chat/${chatId}`, { state: { ttl } });
    },
    [navigate],
  );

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
      <Route path="/" element={<StartPage onJoin={handleJoin} />} />
      <Route path="/start" element={<StartPage onJoin={handleJoin} />} />
      <Route path="/chat/:chatId" element={<ChatPageWrapper />} />
      <Route path="/privacy" element={<PrivacyPage />} />
      <Route path="/c/:chatId" element={<ShareLinkRedirect />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

function ChatPageWrapper(): React.ReactElement {
  const location = useLocation();
  const ttl = (location.state as { ttl?: ChatTtlOption } | null)?.ttl;
  return <ChatPage ttl={ttl} />;
}

// Handles /c/<chatId> share links — redirects to /chat/<chatId>
function ShareLinkRedirect(): React.ReactElement {
  const { chatId } = useParams<{ chatId: string }>();
  const id = chatId?.toLowerCase() ?? "";
  if (CHAT_ID_REGEX.test(id)) {
    return <Navigate to={`/chat/${id}`} replace />;
  }
  return <Navigate to="/" replace />;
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
        onClick={() => {
          // Tell the waiting SW to take over, then reload
          navigator.serviceWorker.getRegistration().then((reg) => {
            reg?.waiting?.postMessage({ type: "SKIP_WAITING" });
          });
          window.location.reload();
        }}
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
