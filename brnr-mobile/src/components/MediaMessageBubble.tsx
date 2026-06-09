import type { BrnrMediaBodyPayload } from "@brnr/contracts";
import { Audio } from "expo-av";
import { MaterialIcons } from "@expo/vector-icons";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useMediaFetch } from "../hooks/useMediaFetch";
import { rf, rs } from "../styles/scale";
import { R, type MatrixColors } from "../styles/theme";
import type { SemanticTokens } from "../styles/tokens";
import { T } from "../styles/typography";
import { useAppTheme } from "../theme/AppThemeContext";

type Props = Readonly<{
  payload: BrnrMediaBodyPayload["_brnrMedia"];
  mine: boolean;
}>;

const IMAGE_MAX_W = rs(220);
const IMAGE_MAX_H = rs(200);

export function MediaMessageBubble({ payload, mine }: Props): React.ReactElement {
  const { colors: C, tokens } = useAppTheme();
  const styles = useMemo(() => createStyles(C, tokens, mine), [C, tokens, mine]);
  const { state, load } = useMediaFetch(payload);

  useEffect(() => {
    void load();
  }, [load]);

  const isImage = payload.mime.startsWith("image/");
  const isAudio = payload.mime.startsWith("audio/");

  if (state.status === "loading" || state.status === "idle") {
    return (
      <View style={styles.placeholder}>
        <ActivityIndicator size="small" color={C.ember} />
      </View>
    );
  }

  if (state.status === "error") {
    return (
      <View style={styles.placeholder}>
        <MaterialIcons name="broken-image" size={rf(20)} color={tokens.textMuted} />
        <Text style={styles.errorText}>Media unavailable</Text>
      </View>
    );
  }

  if (isImage) {
    return (
      <Image
        source={{ uri: state.dataUri }}
        style={styles.image}
        resizeMode="cover"
        accessibilityLabel="Image attachment"
      />
    );
  }

  if (isAudio) {
    return <AudioPlayer dataUri={state.dataUri} mine={mine} />;
  }

  return (
    <View style={styles.placeholder}>
      <MaterialIcons name="attach-file" size={rf(20)} color={tokens.textMuted} />
    </View>
  );
}

function AudioPlayer({
  dataUri,
  mine,
}: {
  dataUri: string;
  mine: boolean;
}): React.ReactElement {
  const { colors: C, tokens } = useAppTheme();
  const styles = useMemo(() => createStyles(C, tokens, mine), [C, tokens, mine]);
  const soundRef = useRef<Audio.Sound | null>(null);
  const [playing, setPlaying] = useState(false);
  const [durationMs, setDurationMs] = useState<number | null>(null);
  const [positionMs, setPositionMs] = useState(0);

  useEffect(() => {
    return () => {
      if (soundRef.current) {
        void soundRef.current.unloadAsync();
      }
    };
  }, []);

  const togglePlay = useCallback(async () => {
    if (!soundRef.current) {
      const { sound } = await Audio.Sound.createAsync(
        { uri: dataUri },
        { shouldPlay: true },
        (status) => {
          if (!status.isLoaded) return;
          setDurationMs(status.durationMillis ?? null);
          setPositionMs(status.positionMillis);
          if (status.didJustFinish) {
            setPlaying(false);
            setPositionMs(0);
          }
        },
      );
      soundRef.current = sound;
      setPlaying(true);
      return;
    }

    const status = await soundRef.current.getStatusAsync();
    if (!status.isLoaded) return;

    if (status.isPlaying) {
      await soundRef.current.pauseAsync();
      setPlaying(false);
    } else {
      await soundRef.current.playAsync();
      setPlaying(true);
    }
  }, [dataUri]);

  const formatMs = (ms: number): string => {
    const s = Math.floor(ms / 1000);
    const m = Math.floor(s / 60);
    return `${m}:${String(s % 60).padStart(2, "0")}`;
  };

  const progress =
    durationMs && durationMs > 0 ? Math.min(positionMs / durationMs, 1) : 0;

  return (
    <View style={styles.audioRow}>
      <Pressable
        onPress={() => { void togglePlay(); }}
        accessibilityRole="button"
        accessibilityLabel={playing ? "Pause voice message" : "Play voice message"}
        style={styles.audioPlayBtn}
      >
        <MaterialIcons
          name={playing ? "pause" : "play-arrow"}
          size={rf(22)}
          color={mine ? "#fff" : C.ember}
        />
      </Pressable>
      <View style={styles.audioTrack}>
        <View style={[styles.audioFill, { flex: progress }]} />
        <View style={{ flex: Math.max(0, 1 - progress) }} />
      </View>
      <Text style={styles.audioDuration}>
        {durationMs ? formatMs(playing ? positionMs : durationMs) : "—"}
      </Text>
    </View>
  );
}

function createStyles(C: MatrixColors, tokens: SemanticTokens, mine: boolean) {
  return StyleSheet.create({
    placeholder: {
      width: IMAGE_MAX_W,
      height: rs(80),
      borderRadius: R.md,
      backgroundColor: tokens.surface1,
      alignItems: "center",
      justifyContent: "center",
      gap: rs(6),
    },
    image: {
      width: IMAGE_MAX_W,
      height: IMAGE_MAX_H,
      borderRadius: R.md,
    },
    errorText: {
      ...T.caption,
      color: tokens.textMuted,
    },
    audioRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: rs(8),
      paddingVertical: rs(6),
      paddingHorizontal: rs(4),
      minWidth: rs(160),
    },
    audioPlayBtn: {
      width: rs(36),
      height: rs(36),
      borderRadius: R.pill,
      backgroundColor: mine ? "rgba(255,255,255,0.2)" : tokens.surfaceAccent,
      alignItems: "center",
      justifyContent: "center",
    },
    audioTrack: {
      flex: 1,
      height: rs(3),
      borderRadius: rs(2),
      backgroundColor: mine ? "rgba(255,255,255,0.3)" : tokens.dividerSubtle,
      flexDirection: "row",
      overflow: "hidden",
    },
    audioFill: {
      height: "100%",
      backgroundColor: mine ? "#fff" : C.ember,
    },
    audioDuration: {
      ...T.caption,
      color: mine ? "rgba(255,255,255,0.8)" : tokens.textMuted,
      minWidth: rs(30),
      textAlign: "right",
    },
  });
}
