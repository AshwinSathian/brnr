import type { ChatId } from "@brnr/contracts";
import React, { useEffect, useState } from "react";
import { ensureAuth } from "./api/auth";
import { ChatPage } from "./pages/ChatPage";
import { StartPage } from "./pages/StartPage";

type AppState =
  | { phase: "init" }
  | { phase: "start" }
  | { phase: "chat"; chatId: ChatId };

export function App(): React.ReactElement {
  const [appState, setAppState] = useState<AppState>({ phase: "init" });
  const [authError, setAuthError] = useState(false);

  useEffect(() => {
    ensureAuth()
      .then(() => setAppState({ phase: "start" }))
      .catch(() => setAuthError(true));
  }, []);

  if (authError) {
    return (
      <div
        style={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          color: "#f87171",
          gap: 16,
          padding: 24,
        }}
      >
        <p>Couldn't connect to server.</p>
        <button
          onClick={() => window.location.reload()}
          style={{
            background: "#7C3AED",
            color: "#fff",
            border: "none",
            borderRadius: 8,
            padding: "10px 20px",
            cursor: "pointer",
            fontSize: 14,
          }}
        >
          Try again
        </button>
      </div>
    );
  }

  if (appState.phase === "init") {
    return (
      <div
        style={{
          flex: 1,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: "#52525b",
        }}
      >
        Starting up…
      </div>
    );
  }

  if (appState.phase === "chat") {
    return (
      <ChatPage
        chatId={appState.chatId}
        onLeave={() => setAppState({ phase: "start" })}
      />
    );
  }

  return (
    <StartPage
      onJoin={(chatId) => setAppState({ phase: "chat", chatId: chatId as ChatId })}
    />
  );
}
