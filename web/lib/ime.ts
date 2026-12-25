/**
 * True for a key pressed while an input method is still choosing a word (Japanese, Chinese,
 * Korean): Enter then confirms that word, and must not add or submit anything. Safari ends the
 * composition just before that Enter, and marks the key with code 229 instead.
 */
export function isComposing(event: {
  nativeEvent: { isComposing: boolean };
  keyCode: number;
}): boolean {
  return event.nativeEvent.isComposing || event.keyCode === 229;
}
