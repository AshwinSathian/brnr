import * as ScreenCapture from "expo-screen-capture";
import { useEffect, useRef } from "react";

type Params = Readonly<{
  enabled: boolean;
  onScreenshot?: () => void;
}>;

export function useCaptureProtection(params: Params): void {
  const enabledRef = useRef(params.enabled);
  enabledRef.current = params.enabled;

  useEffect(() => {
    let sub: ScreenCapture.Subscription | null = null;
    let didCancel = false;

    async function run(): Promise<void> {
      if (!params.enabled) return;

      await ScreenCapture.preventScreenCaptureAsync();

      sub = ScreenCapture.addScreenshotListener(() => {
        if (didCancel) return;
        if (!enabledRef.current) return;
        params.onScreenshot?.();
      });
    }

    void run();

    return () => {
      didCancel = true;
      if (sub) sub.remove();
      void ScreenCapture.allowScreenCaptureAsync();
    };
  }, [params.enabled, params.onScreenshot]);
}
