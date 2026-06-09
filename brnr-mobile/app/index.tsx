import { router } from "expo-router";
import React, { useEffect } from "react";
import { useAppSession } from "../src/context/AppSessionContext";

export default function IndexRoute(): React.ReactElement | null {
  const { settingsLoaded, onboardingCompleted } = useAppSession();

  useEffect(() => {
    if (!settingsLoaded) return;
    router.replace(onboardingCompleted ? "/start" : "/onboarding");
  }, [settingsLoaded, onboardingCompleted]);

  return null;
}
