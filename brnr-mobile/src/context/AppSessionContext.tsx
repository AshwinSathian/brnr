import type {
  ChatId,
  ChatTtlOption,
  ReportBundleResponseDto,
  ReportCategory,
  TypingPayload,
  UUID,
} from "@brnr/contracts";
import React, { createContext, useContext } from "react";
import type { BannerState, BootstrapState } from "../app/types";
import type { ReportPreviewMessage } from "../hooks/useChatSession";
import type { ThemeMode } from "../state/preferences";
import type { SessionState } from "../state/session";

export type AppSessionContextValue = Readonly<{
  settingsLoaded: boolean;
  bootstrapState: BootstrapState;
  banner: BannerState | null;
  setBanner: (next: BannerState | null) => void;
  runBootstrap: (opts?: { clearBanner?: boolean }) => void;

  snap: SessionState;
  connectChat: (chatId: ChatId, opts?: { preserveScreen?: boolean; ttl?: ChatTtlOption }) => Promise<void>;
  sendMessage: (text: string, clientMessageId: UUID, opts?: { burnAfterReading?: boolean }) => Promise<void>;
  deleteMessage: (messageId: UUID) => Promise<void>;
  disconnectChat: () => Promise<void>;
  retryConnection: () => void;
  panicWipe: () => void;
  participantJoinedAt: number | null;
  isPeerTyping: boolean;
  peerSeenMessageId: string | null;
  sendReadReceipt: (messageId: string) => void;
  typingStart: (payload: TypingPayload) => void;
  typingStop: (payload: TypingPayload) => void;
  getSafetyNumber: () => Promise<{ number: string; changed: boolean } | null>;
  acknowledgeIdentityChange: () => Promise<void>;
  getReportPreview: () => ReportPreviewMessage[];
  submitReport: (input: {
    category: ReportCategory;
    note?: string;
    messages: ReadonlyArray<ReportPreviewMessage>;
  }) => Promise<ReportBundleResponseDto | null>;
  blockChat: () => Promise<void>;

  onboardingCompleted: boolean;
  themeMode: ThemeMode;
  hapticsEnabled: boolean;
  soundsEnabled: boolean;
  showReadReceipts: boolean;

  settingsOpen: boolean;
  openSettings: () => void;
  closeSettings: () => void;
  onboardingInfoMode: boolean;

  handleThemeModeChange: (mode: ThemeMode) => Promise<void>;
  handleHapticsEnabledChange: (enabled: boolean) => Promise<void>;
  handleSoundsEnabledChange: (enabled: boolean) => Promise<void>;
  handleShowReadReceiptsChange: (enabled: boolean) => Promise<void>;
  handleCompleteOnboarding: () => Promise<void>;
  handleResetOnboarding: () => Promise<void>;
  handleOpenOnboardingInfo: () => void;
  handleExitOnboardingInfo: () => void;
}>;

const AppSessionContext = createContext<AppSessionContextValue | null>(null);

export function AppSessionProvider({
  value,
  children,
}: {
  value: AppSessionContextValue;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <AppSessionContext.Provider value={value}>
      {children}
    </AppSessionContext.Provider>
  );
}

export function useAppSession(): AppSessionContextValue {
  const ctx = useContext(AppSessionContext);
  if (!ctx) throw new Error("useAppSession must be used inside AppSessionProvider");
  return ctx;
}
