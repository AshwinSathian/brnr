// "settings" is no longer a screen — it's a BottomSheet that layers over the active screen.
export type Screen = "onboarding" | "start" | "chat";
export type BootstrapState = "idle" | "loading" | "ready" | "error";

export type BannerState = Readonly<{
  kind: "info" | "warn" | "error";
  text: string;
}>;
