import { matrixDarkTheme, matrixLightTheme } from "./theme";
import { contrastRatio, keyContrastPairs } from "./contrast";

describe("color token contrast sanity", () => {
  const themes = [
    { name: "dark",  colors: matrixDarkTheme.colors  },
    { name: "light", colors: matrixLightTheme.colors },
  ] as const;

  it.each(themes)("$name theme key pairs meet minimum contrast", ({ colors }) => {
    for (const pair of keyContrastPairs(colors)) {
      const ratio = contrastRatio(pair.fg, pair.bg);
      expect(ratio).toBeGreaterThanOrEqual(pair.minRatio);
    }
  });
});
