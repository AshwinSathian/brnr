/** A touch-first screen: focusing a text field there pops the keyboard over the page. */
export const coarsePointer = (): boolean => typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches;
