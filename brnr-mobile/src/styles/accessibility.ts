type A11yCopy = Readonly<{
  labels: {
    howItWorks: string;
    openSettings: string;
    chatIdInput: string;
    pasteChatId: string;
    joinChat: string;
    startNewChat: string;
    back: string;
    requestNotificationPermission: string;
    resetOnboarding: string;
    retryConnection: string;
    haptics: string;
    sounds: string;
    messageComposer: string;
    sendMessage: string;
    shareChatId: string;
    copyChatId: string;
    encryptionDetails: string;
    chatActions: string;
    chatIdValue: string;
    jumpToLatest: string;
    destructiveConfirm: string;
    destructiveCancel: string;
    reportChat: string;
    blockChat: string;
    reportSubmit: string;
    reportCategory: string;
    reportNote: string;
  };
  hints: {
    howItWorks: string;
    openSettings: string;
    chatIdInput: string;
    pasteChatId: string;
    joinChat: string;
    startNewChat: string;
    back: string;
    requestNotificationPermission: string;
    resetOnboarding: string;
    retryConnection: string;
    themeMode: string;
    haptics: string;
    sounds: string;
    failedMessage: string;
    failedMessageActions: string;
    messageActions: string;
    messageComposer: string;
    sendMessage: string;
    shareChatId: string;
    copyChatId: string;
    encryptionDetails: string;
    chatActions: string;
    chatIdValue: string;
    jumpToLatest: string;
    destructiveConfirm: string;
    destructiveCancel: string;
    reportChat: string;
    blockChat: string;
    reportSubmit: string;
    reportCategory: string;
    reportNote: string;
  };
}>;

export const A11Y: A11yCopy = {
  labels: {
    howItWorks: "How BRNR works",
    openSettings: "Open settings",
    chatIdInput: "Chat code",
    pasteChatId: "Paste chat code",
    joinChat: "Join chat",
    startNewChat: "Start a chat",
    back: "Back",
    requestNotificationPermission: "Allow notifications",
    resetOnboarding: "View intro",
    retryConnection: "Try connecting again",
    haptics: "Haptics",
    sounds: "Sounds",
    messageComposer: "Message composer",
    sendMessage: "Send message",
    shareChatId: "Share chat code",
    copyChatId: "Copy chat code",
    encryptionDetails: "Encryption details",
    chatActions: "Chat actions",
    chatIdValue: "Chat code",
    jumpToLatest: "Jump to latest messages",
    destructiveConfirm: "Confirm destructive action",
    destructiveCancel: "Cancel destructive action",
    reportChat: "Report this chat",
    blockChat: "Block this chat",
    reportSubmit: "Send report",
    reportCategory: "Report category",
    reportNote: "Report note",
  },
  hints: {
    howItWorks: "Shows how BRNR chats work.",
    openSettings: "Opens app settings.",
    chatIdInput: "Paste or type a 12-character code to start or join a chat.",
    pasteChatId: "Pastes a valid chat code from your clipboard.",
    joinChat: "Starts or joins a chat with this code.",
    startNewChat: "Creates a chat with a random code and opens it.",
    back: "Returns to the previous screen.",
    requestNotificationPermission:
      "Opens the system prompt to allow notifications.",
    resetOnboarding: "Shows the intro screens again.",
    retryConnection: "Retries connecting to this chat.",
    themeMode: "Applies this appearance mode.",
    haptics: "Turns haptic feedback on or off.",
    sounds: "Turns sound effects on or off.",
    failedMessage: "Double tap to copy this failed message. Long press for more actions.",
    failedMessageActions: "Long press for more actions.",
    messageActions: "Long press for actions.",
    messageComposer: "Type a message.",
    sendMessage: "Sends your message.",
    shareChatId: "Opens the system share sheet with your chat code.",
    copyChatId: "Copies your chat code to the clipboard.",
    encryptionDetails: "Shows encryption status and verification options.",
    chatActions: "Report, leave, block or wipe this chat.",
    chatIdValue: "The code for this chat. Select the text to copy it.",
    jumpToLatest: "Scrolls to the newest message.",
    destructiveConfirm: "Confirms this irreversible action.",
    destructiveCancel: "Cancels and leaves the chat as it is.",
    reportChat: "Shows which messages a report would send, before you send it.",
    blockChat: "Ends this chat for both of you. Neither of you can rejoin it.",
    reportSubmit: "Sends the report shown above.",
    reportCategory: "Selects the reason for this report.",
    reportNote: "Optional context to include with your report.",
  },
};

export function buildMessageA11yLabel(input: {
  sender: string;
  messageText: string;
  timestampText: string;
  statusText?: string;
}): string {
  const parts = [
    `Sender: ${input.sender}.`,
    `Message: ${input.messageText}.`,
    `Time: ${input.timestampText}.`,
  ];
  if (input.statusText) {
    parts.push(`Status: ${input.statusText}.`);
  }
  return parts.join(" ");
}

export function buildThemeModeA11yLabel(mode: string): string {
  return `Theme ${mode}`;
}
