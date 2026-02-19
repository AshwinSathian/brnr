import * as Haptics from "expo-haptics";

type FeedbackCall = () => Promise<unknown>;
type FeedbackPreferences = {
  hapticsEnabled: boolean;
};

const feedbackPreferences: FeedbackPreferences = {
  hapticsEnabled: true,
};

function runSafely(call: FeedbackCall): void {
  // Never throw in unsupported environments; best-effort only.
  if (!feedbackPreferences.hapticsEnabled) return;

  try {
    void call().catch(() => {
      // ignore
    });
  } catch {
    // ignore
  }
}

export function setFeedbackPrefs(
  next: Partial<FeedbackPreferences>,
): void {
  if (typeof next.hapticsEnabled === "boolean") {
    feedbackPreferences.hapticsEnabled = next.hapticsEnabled;
  }
}

export const feedback = {
  tap(): void {
    // Light impact for generic button taps.
    runSafely(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light));
  },
  mediumTap(): void {
    // Slightly stronger tap for more prominent actions.
    runSafely(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium));
  },
  success(): void {
    // Success notification for completed actions.
    runSafely(() =>
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success),
    );
  },
  warning(): void {
    // Warning notification for cautionary/destructive actions.
    runSafely(() =>
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning),
    );
  },
  danger(): void {
    // Stronger signal for critical or irreversible actions.
    runSafely(() =>
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error),
    );
  },
  selection(): void {
    // Subtle tick for list/menu selections.
    runSafely(() => Haptics.selectionAsync());
  },
} as const;
