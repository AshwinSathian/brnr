/** True while an IME is composing: its Enter picks a candidate and must not send or save. */
export const isComposing = (e: { nativeEvent: KeyboardEvent }): boolean => e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229;
