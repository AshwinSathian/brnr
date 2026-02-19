import { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";

type ReduceMotionState = Readonly<{
  reduceMotion: boolean;
}>;

export function useReduceMotion(): ReduceMotionState {
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    let mounted = true;

    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (!mounted) return;
        setReduceMotion(enabled);
      })
      .catch(() => {
        // Keep default false if this check fails.
      });

    let sub: { remove: () => void } | null = null;
    try {
      sub = AccessibilityInfo.addEventListener("reduceMotionChanged", (enabled) => {
        if (!mounted) return;
        setReduceMotion(enabled);
      });
    } catch {
      sub = null;
    }

    return () => {
      mounted = false;
      sub?.remove();
    };
  }, []);

  return { reduceMotion };
}
