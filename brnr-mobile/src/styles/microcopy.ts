export const Copy = {
  actions: {
    back: "Back",
    continue: "Continue",
    backToStart: "Back to start",
    skip: "Skip",
    howItWorks: "How it works",
    paste: "Paste",
    joinChat: "Join chat",
    startNewChat: "Start new chat",
  },
  status: {
    initializing: "Initializing…",
    invalidChatId: "Invalid Chat ID",
    connecting: "Connecting",
    connected: "Connected",
    disconnected: "Disconnected",
    error: "Error",
  },
  onboarding: {
    title: "How BRNR Works",
  },
  start: {
    subtitle: "Private chats with people you trust.",
    chatIdLabel: "Enter a chat ID",
    chatIdPlaceholder: "Paste or type 12 letters and numbers",
    chatIdValidHint: "Looks valid",
    chatIdInvalidHint: "Use 12 letters and numbers only",
  },
} as const;
