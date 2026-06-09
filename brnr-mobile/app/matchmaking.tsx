import React from "react";
import { MatchmakingScreen } from "../src/screens/MatchmakingScreen";
import { useAppSession } from "../src/context/AppSessionContext";

export default function MatchmakingRoute(): React.ReactElement {
  const {
    matchmakingStatus,
    matchmakingError,
    leaveRandomQueue,
    joinRandomQueue,
  } = useAppSession();

  return (
    <MatchmakingScreen
      matchmakingStatus={matchmakingStatus}
      matchmakingError={matchmakingError}
      onCancel={leaveRandomQueue}
      onRetry={() => void joinRandomQueue()}
    />
  );
}
