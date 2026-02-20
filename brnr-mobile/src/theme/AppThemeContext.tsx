import React, { createContext, useContext, useMemo } from "react";
import { useColorScheme } from "react-native";
import {
    THEME_MODE_DARK,
    THEME_MODE_SYSTEM,
    type ThemeMode
} from "../state/preferences";
import {
    matrixDarkTheme,
    matrixLightTheme,
    type MatrixColors
} from "../styles/theme";
import { createSemanticTokens, type SemanticTokens } from "../styles/tokens";

export type ResolvedTheme = "light" | "dark";

type AppThemeContextValue = Readonly<{
  mode: ThemeMode;
  resolved: ResolvedTheme;
  colors: MatrixColors;
  tokens: SemanticTokens;
  setMode: (mode: ThemeMode) => void;
}>;

const AppThemeContext = createContext<AppThemeContextValue | null>(null);

type ProviderProps = Readonly<{
  mode: ThemeMode;
  setMode: (mode: ThemeMode) => void;
  children: React.ReactNode;
}>;

function resolveThemeMode(
  mode: ThemeMode,
  systemScheme: "light" | "dark" | null | undefined,
): ResolvedTheme {
  if (mode === THEME_MODE_SYSTEM) {
    return systemScheme === "light" ? "light" : "dark";
  }
  return mode === THEME_MODE_DARK ? "dark" : "light";
}

export function AppThemeProvider(props: ProviderProps): React.ReactElement {
  const systemScheme = useColorScheme();
  const resolved = resolveThemeMode(props.mode, systemScheme);

  const value = useMemo<AppThemeContextValue>(() => {
    const colors = resolved === "dark" ? matrixDarkTheme.colors : matrixLightTheme.colors;

    return {
      mode: props.mode,
      resolved,
      colors,
      tokens: createSemanticTokens(colors),
      setMode: props.setMode,
    };
  }, [props.mode, resolved, props.setMode]);

  return (
    <AppThemeContext.Provider value={value}>
      {props.children}
    </AppThemeContext.Provider>
  );
}

export function useAppTheme(): AppThemeContextValue {
  const ctx = useContext(AppThemeContext);
  if (!ctx) {
    throw new Error("useAppTheme must be used within AppThemeProvider");
  }
  return ctx;
}
