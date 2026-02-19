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
    copyChatId: "Copy Chat ID",
    share: "Share",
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
    rows: {
      ephemeralTitle: "Messages are short-lived",
      ephemeralBody:
        "Chats are designed to be temporary. Share only what you are okay losing.",
      safetyTitle: "Safety tip",
      safetyBody:
        "Treat Chat IDs like passwords. Anyone with the ID can join the room.",
      panicTitle: "Panic wipe is permanent",
      panicBody: "It clears messages for everyone in the room and cannot be undone.",
      rejoinTitle: "Rejoin with the same Chat ID",
      rejoinBody:
        "You can reconnect from the same or another device unless the chat was wiped.",
    },
  },
  start: {
    subtitle: "Private chats with people you trust.",
    chatIdLabel: "Enter a chat ID",
    chatIdPlaceholder: "Paste or type 12 letters and numbers",
    chatIdValidHint: "Looks valid",
    chatIdInvalidHint: "Use 12 letters and numbers only",
  },
  chat: {
    composerPlaceholder: "Write a private message",
    sending: "Sending…",
    failedToSend: "Failed to send",
    tapToCopy: "Tap to copy",
  },
} as const;
