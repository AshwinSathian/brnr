import * as Haptics from "expo-haptics";

export const useHaptics = () => ({
  tap: () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light),
  success: () =>
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success),
  warning: () =>
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning),
});
