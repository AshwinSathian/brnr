import { enableScreens } from "react-native-screens";

let didInit = false;

export function initNativeScreens() {
  if (didInit) return;
  didInit = true;
  enableScreens(true);
}
