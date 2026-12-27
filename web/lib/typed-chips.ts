/**
 * A list with what is still typed in its box added, for a form that is saved before "Add" is
 * pressed. A blank text, or one the list has, adds nothing.
 */
export function withTyped(values: string[], text: string | undefined): string[] {
  const typed = (text ?? "").trim();
  const has = values.some((value) => value.toLowerCase() === typed.toLowerCase());
  return typed === "" || has ? values : [...values, typed];
}
