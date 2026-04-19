import React from "react";
import { StyleSheet, View } from "react-native";
import { type MatrixColors } from "../../styles/theme";
import { useAppTheme } from "../../theme/AppThemeContext";

// Static, very faint ember warmth at the bottom of the screen.
// No pulsing — the Cinder theme is restrained, not theatrical.
export function AmbientBackground(): React.ReactElement {
  const { colors: C } = useAppTheme();
  const styles = React.useMemo(() => createStyles(C), [C]);

  return (
    <View pointerEvents="none" style={styles.layer}>
      <View style={styles.glowBottom} />
    </View>
  );
}

function createStyles(C: MatrixColors): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    layer: {
      ...StyleSheet.absoluteFillObject,
      overflow: "hidden",
    },
    glowBottom: {
      position: "absolute",
      width: 500,
      height: 500,
      borderRadius: 999,
      bottom: -320,
      alignSelf: "center",
      backgroundColor: C.fg,
      opacity: 0.055,
    },
  });
}
