export type Screen = "start" | "chat";
export type BootstrapState = "idle" | "loading" | "ready" | "error";

export type BannerState = Readonly<{
  kind: "info" | "warn" | "error";
  text: string;
}>;
