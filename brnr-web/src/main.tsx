import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { Button } from "./components/ui/Button";
import { registerServiceWorker } from "./lib/swUpdate";
import { preferencesStore } from "./state/preferences";

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");

// An explicit theme applies before the first paint, so nothing transitions from the OS scheme.
const { themeMode } = preferencesStore.get();
if (themeMode !== "system") document.documentElement.dataset.theme = themeMode;

/** Anything that throws while rendering gets one plain screen with a way back, not a blank page. */
class CrashScreen extends React.Component<{ children: React.ReactNode }, { crashed: boolean }> {
  state = { crashed: false };
  static getDerivedStateFromError() {
    return { crashed: true };
  }
  render() {
    if (!this.state.crashed) return this.props.children;
    return (
      <main className="center-screen">
        <h1 className="ended-title">Something went wrong on this page.</h1>
        <p className="body-text ended-body">Reload it to carry on.</p>
        <Button onClick={() => location.reload()}>Reload</Button>
      </main>
    );
  }
}

createRoot(root).render(
  <React.StrictMode>
    <CrashScreen>
      <App />
    </CrashScreen>
  </React.StrictMode>,
);

registerServiceWorker();

// A page restored from the back/forward cache could still hold a chat in memory: start fresh.
window.addEventListener("pageshow", (e) => {
  if (e.persisted && location.pathname === "/chat") location.reload();
});
