import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { registerServiceWorker } from "./lib/swUpdate";

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");

createRoot(root).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

registerServiceWorker();

// A page restored from the back/forward cache could still hold a chat in memory: start fresh.
window.addEventListener("pageshow", (e) => {
  if (e.persisted && location.pathname === "/chat") location.reload();
});
