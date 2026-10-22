import React from "react";
import { ChatScreen } from "../../src/screens/ChatScreen";
import { useAppSession } from "../../src/context/AppSessionContext";

export default function ChatRoute(): React.ReactElement | null {
  const {
    snap,
    showReadReceipts,
    sendMessage,
    deleteMessage,
    disconnectChat,
    panicWipe,
    retryConnection,
    participantJoinedAt,
    isPeerTyping,
    peerSeenMessageId,
    sendReadReceipt,
    typingStart,
    typingStop,
    getSafetyNumber,
    acknowledgeIdentityChange,
    getReportPreview,
    submitReport,
    blockChat,
  } = useAppSession();

  if (!snap.chatId || !snap.deviceId) return null;

  return (
    <ChatScreen
      chatId={snap.chatId}
      deviceId={snap.deviceId}
      connectionStatus={snap.connectionStatus}
      messages={snap.messages}
      decryptionFailedIds={snap.decryptionFailedIds}
      burnedIds={snap.burnedIds}
      onSend={sendMessage}
      onDelete={deleteMessage}
      onDisconnect={() => void disconnectChat()}
      onPanicWipe={panicWipe}
      onRetryConnection={retryConnection}
      participantJoinedAt={participantJoinedAt}
      isPeerTyping={isPeerTyping}
      peerSeenMessageId={showReadReceipts ? peerSeenMessageId : null}
      onTypingStart={() => {
        if (snap.chatId && snap.chatParticipantId) {
          typingStart({ chatId: snap.chatId, participantId: snap.chatParticipantId });
        }
      }}
      onTypingStop={() => {
        if (snap.chatId && snap.chatParticipantId) {
          typingStop({ chatId: snap.chatId, participantId: snap.chatParticipantId });
        }
      }}
      onSendReadReceipt={showReadReceipts ? sendReadReceipt : undefined}
      onGetSafetyNumber={getSafetyNumber}
      onAcknowledgeIdentityChange={acknowledgeIdentityChange}
      onGetReportPreview={getReportPreview}
      onSubmitReport={submitReport}
      onBlockChat={blockChat}
    />
  );
}
