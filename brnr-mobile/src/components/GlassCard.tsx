import { BlurView } from "expo-blur";
import React, { useEffect, useState } from "react";
import {
    AccessibilityInfo,
    Platform,
    StyleSheet,
    View,
    type StyleProp,
    type ViewStyle
} from "react-native";
import { R } from "../styles/theme";
import { useAppTheme } from "../theme/AppThemeContext";

type Props = Readonly<{
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  // Blur intensity clamped to [0, 25] to stay within GPU layer budget.
  // Never animate this prop — create/destroy the component instead.
  intensity?: number;
}>;

// Whether the device supports BlurView at runtime.
// Android requires API 31+ (renderEffect was added in Android 12).
function canBlur(): boolean {
  if (Platform.OS === "ios") return true;
  if (Platform.OS === "android") return Number(Platform.Version) >= 31;
  return false;
}

export function GlassCard({
  children,
  style,
  intensity = 20,
}: Props): React.ReactElement {
  const { tokens, resolved } = useAppTheme();
  const [reduceTransparency, setReduceTransparency] = useState(false);

  useEffect(() => {
    let cancelled = false;
    AccessibilityInfo.isReduceTransparencyEnabled().then((val) => {
      if (!cancelled) setReduceTransparency(val);
    });
    const sub = AccessibilityInfo.addEventListener(
      "reduceTransparencyChanged",
      setReduceTransparency,
    );
    return () => {
      cancelled = true;
      sub.remove();
    };
  }, []);

  const clampedIntensity = Math.min(25, Math.max(0, intensity));
  const useBlur = canBlur() && !reduceTransparency;
  const tint = resolved === "light" ? "light" : "dark";

  if (useBlur) {
    return (
      <BlurView
        intensity={clampedIntensity}
        tint={tint}
        style={[styles.base, style]}
      >
        <View style={[styles.overlay, { backgroundColor: tokens.glassSurface }]}>
          {children}
        </View>
      </BlurView>
    );
  }

  return (
    <View style={[styles.base, { backgroundColor: tokens.glassSurface }, style]}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  base: {
    borderRadius: R.md,
    overflow: "hidden",
  },
  overlay: {
    flex: 1,
  },
});
