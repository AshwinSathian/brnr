import * as ScreenCapture from "expo-screen-capture";
import { useEffect, useRef } from "react";

type Params = Readonly<{
  enabled: boolean;
  onScreenshot?: () => void;
}>;

export function useCaptureProtection(params: Params): void {
  const { enabled, onScreenshot } = params;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  useEffect(() => {
    let sub: ScreenCapture.Subscription | null = null;
    let didCancel = false;

    async function run(): Promise<void> {
      if (!enabled) return;

      await ScreenCapture.preventScreenCaptureAsync();

      sub = ScreenCapture.addScreenshotListener(() => {
        if (didCancel) return;
        if (!enabledRef.current) return;
        onScreenshot?.();
      });
    }

    void run();

    return () => {
      didCancel = true;
      if (sub) sub.remove();
      void ScreenCapture.allowScreenCaptureAsync();
    };
  }, [enabled, onScreenshot]);
}
