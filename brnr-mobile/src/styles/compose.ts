import type { StyleProp } from "react-native";

// Filters out null/false/undefined style entries for cleaner style composition.
export function sx<T>(...styles: ReadonlyArray<StyleProp<T> | false | null | undefined>): StyleProp<T> {
  return styles.filter(Boolean) as StyleProp<T>;
}
