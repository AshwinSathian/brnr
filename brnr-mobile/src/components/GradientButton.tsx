import { LinearGradient } from "expo-linear-gradient";
import React, { useMemo } from "react";
import {
    ActivityIndicator,
    StyleSheet,
    Text,
    type StyleProp,
    type ViewStyle
} from "react-native";
import { R } from "../styles/theme";
import { T, TMaxFontMultiplier } from "../styles/typography";
import { useAppTheme } from "../theme/AppThemeContext";
import { PressableScale } from "./PressableScale";

type Props = Readonly<{
  label: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  accessibilityHint?: string;
}>;

export function GradientButton({
  label,
  onPress,
  disabled = false,
  loading = false,
  style,
  accessibilityLabel,
  accessibilityHint,
}: Props): React.ReactElement {
  const { colors: C, tokens } = useAppTheme();
  const styles = useMemo(() => createStyles(), []);
  const isInteractive = !disabled && !loading;

  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !isInteractive }}
      onPress={onPress}
      disabled={!isInteractive}
      pressedScale={0.97}
      haptic="light"
      style={style}
    >
      <LinearGradient
        colors={tokens.gradientEmber}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={[styles.gradient, !isInteractive && styles.disabled]}
      >
        {loading ? (
          <ActivityIndicator size="small" color={C.text1} />
        ) : (
          <Text
            style={[T.button(C), styles.label]}
            maxFontSizeMultiplier={TMaxFontMultiplier.button}
            numberOfLines={1}
          >
            {label}
          </Text>
        )}
      </LinearGradient>
    </PressableScale>
  );
}

function createStyles(): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    gradient: {
      height: 52,
      borderRadius: R.lg,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 24,
    },
    label: {
      includeFontPadding: false,
    },
    disabled: {
      opacity: 0.4,
    },
  });
}
