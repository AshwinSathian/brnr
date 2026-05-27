import React from "react";
import { StyleSheet, View } from "react-native";
import { type MatrixColors } from "../../styles/theme";
import { useAppTheme } from "../../theme/AppThemeContext";

// Bimodal ambient lighting — warm ember at the base, cooler ember-deep at the
// top-left — creates the "coal glow" depth that defines the Ember Glass v2 theme.
// Restrained opacities: the effect is felt, not seen.
export function AmbientBackground(): React.ReactElement {
  const { colors: C } = useAppTheme();
  const styles = React.useMemo(() => createStyles(C), [C]);

  return (
    <View pointerEvents="none" style={styles.layer}>
      {/* Warm ember anchor — lower-center */}
      <View style={styles.glowBottom} />
      {/* Cooler ember depth — upper-left counterpoint */}
      <View style={styles.glowTopLeft} />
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
      width: 540,
      height: 540,
      borderRadius: 999,
      bottom: -340,
      alignSelf: "center",
      backgroundColor: C.ember,
      opacity: 0.07,
    },
    glowTopLeft: {
      position: "absolute",
      width: 340,
      height: 340,
      borderRadius: 999,
      top: -190,
      left: -90,
      backgroundColor: C.emberDeep,
      opacity: 0.045,
    },
  });
}
