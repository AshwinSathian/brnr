export type Screen = "onboarding" | "start" | "chat" | "settings";
export type BootstrapState = "idle" | "loading" | "ready" | "error";

export type BannerState = Readonly<{
  kind: "info" | "warn" | "error";
  text: string;
}>;
