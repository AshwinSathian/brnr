import React from "react";
import { OnboardingScreen } from "../src/screens/OnboardingScreen";
import { useAppSession } from "../src/context/AppSessionContext";

export default function OnboardingRoute(): React.ReactElement {
  const {
    onboardingInfoMode,
    handleCompleteOnboarding,
    handleExitOnboardingInfo,
  } = useAppSession();

  return (
    <OnboardingScreen
      infoMode={onboardingInfoMode}
      onContinue={
        onboardingInfoMode
          ? handleExitOnboardingInfo
          : () => { void handleCompleteOnboarding(); }
      }
      onSkip={onboardingInfoMode ? undefined : () => { void handleCompleteOnboarding(); }}
      onBack={onboardingInfoMode ? handleExitOnboardingInfo : undefined}
    />
  );
}
