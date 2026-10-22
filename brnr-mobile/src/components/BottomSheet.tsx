import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Animated,
  Dimensions,
  Modal,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useReduceMotion } from "../hooks/useReduceMotion";
import { Copy } from "../styles/microcopy";
import { getDuration, MotionDurations } from "../styles/motion";
import { rs } from "../styles/scale";
import { SR } from "../styles/spacing";
import { R, type MatrixColors } from "../styles/theme";
import { useAppTheme } from "../theme/AppThemeContext";

const SHEET_HEIGHT_FRACTION = 0.91; // 91% of screen height
const DISMISS_THRESHOLD = 80;       // px drag before auto-dismiss triggers
const HANDLE_AREA_HEIGHT = 28;      // draggable area above sheet content

type Props = Readonly<{
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
}>;

export function BottomSheet(props: Props): React.ReactElement | null {
  const { colors: C } = useAppTheme();
  const { reduceMotion } = useReduceMotion();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => createStyles(C), [C]);

  const screenHeight = Dimensions.get("window").height;
  const sheetHeight = screenHeight * SHEET_HEIGHT_FRACTION;

  // Modal stays mounted during close animation
  const [mounted, setMounted] = useState(false);

  const translateY = useRef(new Animated.Value(sheetHeight)).current;
  const backdropOpacity = useRef(new Animated.Value(0)).current;
  // Tracks live drag offset (separate from animation so PanResponder is smooth)
  const dragY = useRef(new Animated.Value(0)).current;

  const openSheet = useCallback(() => {
    if (reduceMotion) {
      translateY.setValue(0);
      backdropOpacity.setValue(1);
      dragY.setValue(0);
      return;
    }
    dragY.setValue(0);
    Animated.parallel([
      Animated.spring(translateY, {
        toValue: 0,
        useNativeDriver: true,
        speed: 22,
        bounciness: 4,
      }),
      Animated.timing(backdropOpacity, {
        toValue: 1,
        duration: getDuration(MotionDurations.standard, reduceMotion),
        useNativeDriver: true,
      }),
    ]).start();
  }, [backdropOpacity, dragY, reduceMotion, translateY]);

  const closeSheet = useCallback(
    (onDone?: () => void) => {
      if (reduceMotion) {
        translateY.setValue(sheetHeight);
        backdropOpacity.setValue(0);
        dragY.setValue(0);
        onDone?.();
        return;
      }
      dragY.setValue(0);
      Animated.parallel([
        Animated.timing(translateY, {
          toValue: sheetHeight,
          duration: getDuration(MotionDurations.standard, reduceMotion),
          useNativeDriver: true,
        }),
        Animated.timing(backdropOpacity, {
          toValue: 0,
          duration: getDuration(MotionDurations.fast, reduceMotion),
          useNativeDriver: true,
        }),
      ]).start(({ finished }) => {
        if (finished) onDone?.();
      });
    },
    [backdropOpacity, dragY, reduceMotion, sheetHeight, translateY],
  );

  // Mount on open, unmount after close animation
  useEffect(() => {
    if (props.visible) {
      setMounted(true);
    }
  }, [props.visible]);

  useEffect(() => {
    if (!mounted) return;
    if (props.visible) {
      openSheet();
    } else {
      closeSheet(() => setMounted(false));
    }
  }, [mounted, props.visible, openSheet, closeSheet]);

  const handleClose = useCallback(() => {
    props.onClose();
  }, [props]);

  // PanResponder: drag-to-dismiss from the handle area
  const scrollRef = useRef<ScrollView | null>(null);
  const scrollAtTopRef = useRef(true);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, { dy, dx }) => {
          // Only capture downward drags that are more vertical than horizontal
          // and only when the scroll content is at the top
          const isDownward = dy > 0;
          const isVertical = Math.abs(dy) > Math.abs(dx);
          return isDownward && isVertical && scrollAtTopRef.current;
        },
        onPanResponderGrant: () => {
          dragY.setValue(0);
        },
        onPanResponderMove: (_, { dy }) => {
          // Only allow downward drag
          if (dy > 0) {
            dragY.setValue(dy);
          }
        },
        onPanResponderRelease: (_, { dy, vy }) => {
          // Dismiss if dragged far enough or fast enough
          if (dy > DISMISS_THRESHOLD || vy > 0.5) {
            dragY.setValue(0);
            handleClose();
          } else {
            // Snap back
            Animated.spring(dragY, {
              toValue: 0,
              useNativeDriver: true,
              speed: 30,
              bounciness: 4,
            }).start();
          }
        },
        onPanResponderTerminate: () => {
          Animated.spring(dragY, {
            toValue: 0,
            useNativeDriver: true,
            speed: 30,
            bounciness: 0,
          }).start();
        },
      }),
    [dragY, handleClose],
  );

  if (!mounted) return null;

  const combinedTranslate = Animated.add(translateY, dragY);

  return (
    <Modal
      visible={mounted}
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={handleClose}
    >
      {/* Scrim — accessible so VoiceOver and XCUITest can dismiss via backdrop tap */}
      <Pressable
        testID="bottomsheet-backdrop"
        style={StyleSheet.absoluteFill}
        onPress={handleClose}
        accessibilityRole="button"
        accessibilityLabel={Copy.components.bannerDismiss}
      >
        <Animated.View
          style={[styles.backdrop, { opacity: backdropOpacity }]}
          pointerEvents="none"
        />
      </Pressable>

      {/* Sheet */}
      <Animated.View
        style={[
          styles.sheetContainer,
          {
            height: sheetHeight,
            transform: [{ translateY: combinedTranslate }],
            paddingBottom: insets.bottom,
          },
        ]}
      >
        {/* Handle zone — pan gestures attach here */}
        <View
          {...panResponder.panHandlers}
          style={styles.handleZone}
          accessible={false}
        >
          <View style={styles.handle} />
        </View>

        {/* Scrollable content */}
        <ScrollView
          ref={scrollRef}
          style={styles.scroll}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: SR.S5 + Math.max(insets.bottom, SR.S3) },
          ]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          scrollEventThrottle={16}
          onScroll={(e) => {
            scrollAtTopRef.current = e.nativeEvent.contentOffset.y <= 0;
          }}
        >
          {props.children}
        </ScrollView>
      </Animated.View>
    </Modal>
  );
}

function createStyles(C: MatrixColors): ReturnType<typeof StyleSheet.create> {
  return StyleSheet.create({
    backdrop: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: "rgba(0,0,0,0.62)",
    },
    sheetContainer: {
      position: "absolute",
      bottom: 0,
      left: 0,
      right: 0,
      backgroundColor: C.panel,
      borderTopLeftRadius: rs(24),
      borderTopRightRadius: rs(24),
      borderWidth: 1,
      borderBottomWidth: 0,
      borderColor: C.border,
      // Elevation shadow
      shadowColor: "#000",
      shadowOpacity: 0.55,
      shadowRadius: 32,
      shadowOffset: { width: 0, height: -8 },
      elevation: 24,
      overflow: "hidden",
    },
    handleZone: {
      height: HANDLE_AREA_HEIGHT,
      alignItems: "center",
      justifyContent: "center",
      paddingTop: rs(10),
    },
    handle: {
      width: rs(36),
      height: rs(4),
      borderRadius: R.pill,
      backgroundColor: C.border,
      opacity: 0.7,
    },
    scroll: {
      flex: 1,
    },
    scrollContent: {
      paddingHorizontal: SR.S4,
      paddingTop: SR.S2,
    },
  });
}
