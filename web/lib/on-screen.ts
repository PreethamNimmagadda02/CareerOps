import * as React from "react";

/**
 * Whether the kept page around a part is the one on screen. The pipeline and the profile both stay
 * in the browser, one of them out of sight (`components/kept-pages.tsx`).
 */
export const OnScreenContext = React.createContext(true);

/** Whether the kept page this is part of is the one on screen. True outside a kept page. */
export function useOnScreen(): boolean {
  return React.useContext(OnScreenContext);
}
