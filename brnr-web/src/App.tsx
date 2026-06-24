import React, { useEffect, useCallback, useState } from "react";
import { BrowserRouter, Routes, Route, Navigate, useNavigate, useLocation, useParams } from "react-router-dom";
import type { ChatTtlOption } from "@brnr/contracts";
import { CHAT_ID_REGEX } from "@brnr/contracts";
import "./index.css";
import { ensureAuth } from "./api/auth";
import { OnboardingPage } from "./pages/OnboardingPage";
import { StartPage } from "./pages/StartPage";
import { ChatPage } from "./pages/ChatPage";
import { MatchmakingPage } from "./pages/MatchmakingPage";
import { PrivacyPage } from "./pages/PrivacyPage";
import { usePreferences, useResolvedTheme } from "./hooks/usePreferences";

const THEME_COLORS: Record<"dark" | "light", string> = {
  dark:  "#0D0B0A",
  light: "#FAF5F2",
};

function ThemeApplier(): null {
  const theme = useResolvedTheme();
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    // Keep the browser chrome (status bar on Android, address bar) in sync
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (meta) meta.content = THEME_COLORS[theme];
  }, [theme]);
  return null;
}

type BootState = "loading" | "ready" | "error";

function AppRoutes(): React.ReactElement {
  const [boot, setBoot] = useState<BootState>("loading");
  const navigate = useNavigate();
  const { prefs, setOnboardingCompleted } = usePreferences();

  useEffect(() => {
    ensureAuth()
      .then(() => setBoot("ready"))
      .catch(() => setBoot("error"));
  }, []);

  const handleOnboardingContinue = useCallback(() => {
    setOnboardingCompleted(true);
  }, [setOnboardingCompleted]);

  const handleJoin = useCallback(
    (chatId: string, ttl?: ChatTtlOption) => {
      navigate(`/chat/${chatId}`, { state: { ttl } });
    },
    [navigate],
  );

  if (boot === "loading") {
    return (
      <div
        style={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 16,
        }}
      >
        <div
          className="gradient-text"
          style={{
            fontFamily: "var(--font-mono)",
            fontSize: 36,
            fontWeight: 900,
            letterSpacing: "-0.04em",
          }}
        >
          BRNR
        </div>
        <div
          style={{
            width: 20,
            height: 20,
            border: "2px solid var(--border)",
            borderTopColor: "var(--fg)",
            borderRadius: "50%",
            animation: "spin 0.8s linear infinite",
          }}
        />
      </div>
    );
  }

  if (boot === "error") {
    return (
      <div
        style={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 16,
          padding: 24,
          textAlign: "center",
        }}
      >
        <p style={{ color: "var(--danger)", fontSize: 15, fontWeight: 600 }}>
          Couldn't connect to server.
        </p>
        <p style={{ color: "var(--text-muted)", fontSize: 13 }}>
          Check your connection and try again.
        </p>
        <button
          onClick={() => window.location.reload()}
          style={{
            background: "var(--fg)",
            color: "#fff",
            border: "none",
            borderRadius: "var(--r-lg)",
            padding: "10px 24px",
            fontSize: 14,
            fontWeight: 600,
            cursor: "pointer",
            marginTop: 8,
          }}
        >
          Try again
        </button>
      </div>
    );
  }

  return (
    <Routes>
      <Route
        path="/"
        element={
          !prefs.onboardingCompleted ? (
            <OnboardingPage onContinue={handleOnboardingContinue} />
          ) : (
            <StartPage onJoin={handleJoin} />
          )
        }
      />
      <Route path="/start" element={<StartPage onJoin={handleJoin} />} />
      <Route path="/chat/:chatId" element={<ChatPageWrapper />} />
      <Route path="/match" element={<MatchmakingPage />} />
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
    <div
      role="status"
      aria-live="polite"
      style={{
        position: "fixed",
        bottom: "calc(env(safe-area-inset-bottom, 0px) + 16px)",
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: 3000,
        display: "flex",
        alignItems: "center",
        gap: 12,
        padding: "12px 16px",
        background: "var(--panel2)",
        border: "1px solid var(--border)",
        borderRadius: "var(--r-lg)",
        boxShadow: "var(--shadow-lg)",
        fontSize: 13,
        fontWeight: 500,
        color: "var(--text-primary)",
        whiteSpace: "nowrap",
        animation: "fadeSlideUp 280ms var(--ease-out) both",
        maxWidth: "calc(100vw - 32px)",
      }}
    >
      <span>New version available</span>
      <button
        onClick={() => {
          // Tell the waiting SW to take over, then reload
          navigator.serviceWorker.getRegistration().then((reg) => {
            reg?.waiting?.postMessage({ type: "SKIP_WAITING" });
          });
          window.location.reload();
        }}
        style={{
          padding: "6px 14px",
          background: "var(--fg)",
          border: "none",
          borderRadius: "var(--r-md)",
          color: "#fff",
          fontSize: 13,
          fontWeight: 700,
          cursor: "pointer",
          fontFamily: "var(--font-sans)",
        }}
      >
        Refresh
      </button>
      <button
        onClick={() => setVisible(false)}
        aria-label="Dismiss"
        style={{
          background: "none",
          border: "none",
          color: "var(--text-muted)",
          cursor: "pointer",
          fontSize: 16,
          padding: "0 2px",
          lineHeight: 1,
        }}
      >
        ×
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
