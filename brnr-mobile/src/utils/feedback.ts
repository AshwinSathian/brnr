import * as Haptics from "expo-haptics";

type FeedbackCall = () => Promise<unknown>;

function runSafely(call: FeedbackCall): void {
  // Never throw in unsupported environments; best-effort only.
  try {
    void call().catch(() => {
      // ignore
    });
  } catch {
    // ignore
  }
}

export const feedback = {
  tap(): void {
    // Light impact for generic button taps.
    runSafely(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light));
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
