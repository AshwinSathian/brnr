import { contrastRatio, keyContrastPairs } from "./contrast";

describe("color token contrast sanity", () => {
  const themes = [
    {
      name: "dark",
      colors: {
        bg: "#000000",
        fg: "#B6FF00",
        muted: "#6F8F3C",
        border: "#1A3D16",
        panel: "#080E08",
        panel2: "#060A06",
        danger: "#FF3B30",
        success: "#6BE675",
        olive: "#3E4F22",
      },
    },
    {
      name: "light",
      colors: {
        bg: "#F2F6ED",
        fg: "#183210",
        muted: "#4D6641",
        border: "#A8C39A",
        panel: "#E8F0E2",
        panel2: "#DEE9D8",
        danger: "#B42318",
        success: "#257A2D",
        olive: "#7B956D",
      },
    },
  ] as const;

  it.each(themes)("$name theme key pairs meet minimum contrast", ({ colors }) => {
    for (const pair of keyContrastPairs(colors)) {
      const ratio = contrastRatio(pair.fg, pair.bg);
      expect(ratio).toBeGreaterThanOrEqual(pair.minRatio);
    }
  });
});
