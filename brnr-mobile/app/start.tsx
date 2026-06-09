import React from "react";
import { StartChatScreen } from "../src/screens/StartChatScreen";
import { useAppSession } from "../src/context/AppSessionContext";
import { Copy } from "../src/styles/microcopy";
import type { ChatTtlOption } from "@brnr/contracts";

export default function StartRoute(): React.ReactElement {
  const {
    snap,
    bootstrapState,
    connectChat,
    randomChatAvailable,
    joinRandomQueue,
    openSettings,
    handleOpenOnboardingInfo,
  } = useAppSession();

  const actionsDisabled = bootstrapState === "loading";
  const statusText =
    bootstrapState === "loading"
      ? Copy.status.initializing
      : bootstrapState === "error"
        ? Copy.app.initializationFailedTapRetry
        : undefined;

  return (
    <StartChatScreen
      initialChatId={snap.chatId ?? undefined}
      onConnect={(chatId: string, ttl?: ChatTtlOption) => void connectChat(chatId, { ttl })}
      actionsDisabled={actionsDisabled}
      statusText={statusText}
      onOpenOnboardingInfo={handleOpenOnboardingInfo}
      onOpenSettings={openSettings}
      randomChatAvailable={randomChatAvailable}
      onRandomChat={() => void joinRandomQueue()}
    />
  );
}
