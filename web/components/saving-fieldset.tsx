import * as React from "react";

/**
 * A form's fields, turned off while a save runs. When it ends the form shows what was stored, so
 * an edit made meanwhile would be lost though the form says "Saved".
 */
export function SavingFieldset({
  saving,
  className = "",
  children,
}: {
  saving: boolean;
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <fieldset
      disabled={saving}
      // `disabled` only covers form controls; a suggestion in a list is clickable without this.
      className={`min-w-0 transition-opacity duration-200 ease-out disabled:pointer-events-none disabled:opacity-60 ${className}`}
    >
      {children}
    </fieldset>
  );
}
