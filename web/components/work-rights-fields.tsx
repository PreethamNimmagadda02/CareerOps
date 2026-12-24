"use client";

import * as React from "react";
import { Plus, X } from "lucide-react";

import { languageOptions } from "../../src/lib/geo/languages";
import {
  EEA_SHORTCUT_LABEL,
  addAllEea,
  addCountry,
  addLanguage,
  countryOptions,
  removeChip,
  workCountryChips,
  type WorkLanguage,
} from "@/lib/work-rights-options";

interface Chip {
  key: string;
  label: string;
  /** Shown after the label, quieter ("C1"). */
  detail?: string;
}

/**
 * A labelled list of chips with an input to add one more, typed or picked from `options`. Enter
 * or "Add" calls `onAdd`, which returns the error to show, if any. Read-only mode shows the chips,
 * or "Not set". Chip styling follows the profile page's `ChipsField`.
 */
function ChipPicker({
  label,
  help,
  placeholder,
  options,
  chips,
  editing,
  onAdd,
  onRemove,
  extra,
}: {
  label: string;
  help?: string;
  placeholder: string;
  options: string[];
  chips: Chip[];
  editing: boolean;
  onAdd: (input: string) => string | null;
  onRemove: (key: string) => void;
  /** More buttons beside "Add". */
  extra?: React.ReactNode;
}) {
  const id = React.useId();
  const labelId = `${id}-label`;
  const inputId = `${id}-input`;
  const listId = `${id}-options`;
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [draft, setDraft] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);

  // Leaving edit mode drops what was typed, so the next edit starts clean.
  React.useEffect(() => {
    if (editing) return;
    setDraft("");
    setError(null);
  }, [editing]);

  function add() {
    if (draft.trim() === "") return;
    const problem = onAdd(draft);
    setError(problem);
    if (problem === null) setDraft("");
  }

  function remove(key: string) {
    onRemove(key);
    // The button goes with its chip, so keep focus in the field.
    inputRef.current?.focus();
  }

  const describedBy = [help ? helpId : null, error ? errorId : null].filter(Boolean).join(" ");

  return (
    <div className="space-y-1.5">
      {editing ? (
        <label
          id={labelId}
          htmlFor={inputId}
          className="block text-xs font-medium text-muted-foreground"
        >
          {label}
        </label>
      ) : (
        <p id={labelId} className="text-xs font-medium text-muted-foreground">
          {label}
        </p>
      )}
      {editing && help && (
        <p id={helpId} className="text-xs text-muted-foreground/80">
          {help}
        </p>
      )}
      {chips.length > 0 ? (
        <ul aria-labelledby={labelId} className="flex flex-wrap gap-1.5">
          {chips.map((chip) => (
            <li
              key={chip.key}
              className="inline-flex items-center gap-1 rounded-full border border-border bg-muted px-2.5 py-0.5 text-xs font-medium transition-colors hover:bg-accent/50"
            >
              {chip.label}
              {chip.detail && (
                <span className="font-normal text-muted-foreground">· {chip.detail}</span>
              )}
              {editing && (
                <button
                  type="button"
                  onClick={() => remove(chip.key)}
                  className="rounded-full p-0.5 hover:bg-destructive/10 hover:text-destructive"
                  aria-label={`Remove ${chip.label}`}
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        !editing && <p className="text-sm italic text-muted-foreground">Not set</p>
      )}
      {editing && (
        <>
          <div className="flex flex-wrap gap-2">
            <input
              ref={inputRef}
              id={inputId}
              list={listId}
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                setError(null);
              }}
              onKeyDown={(e) => {
                // Enter adds; it never submits a surrounding form, nor ends an IME composition early.
                if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                e.preventDefault();
                add();
              }}
              placeholder={placeholder}
              autoComplete="off"
              aria-describedby={describedBy || undefined}
              aria-invalid={error ? true : undefined}
              className="h-8 min-w-[10rem] flex-1 rounded-md border border-border bg-background px-3 text-sm placeholder:text-muted-foreground/50 focus:outline-none focus:ring-2 focus:ring-ring"
            />
            <datalist id={listId}>
              {options.map((option) => (
                <option key={option} value={option} />
              ))}
            </datalist>
            <button
              type="button"
              onClick={add}
              disabled={!draft.trim()}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-sm font-medium transition-colors hover:bg-accent hover:text-foreground disabled:opacity-40"
            >
              <Plus className="h-4 w-4" aria-hidden="true" /> Add
            </button>
            {extra}
          </div>
          {error && (
            <p id={errorId} role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
        </>
      )}
    </div>
  );
}

/** Where the user can already work without a visa sponsor: ISO codes, with an EU/EEA shortcut. */
export function WorkCountriesField({
  value,
  onChange,
  editing,
}: {
  value: string[];
  onChange: (codes: string[]) => void;
  editing: boolean;
}) {
  const options = React.useMemo(() => countryOptions().map((country) => country.name), []);
  const chips = workCountryChips(value);
  const wholeEea = chips.some((chip) => chip.key === "EEA");

  return (
    <ChipPicker
      label="Where can you already work without a visa sponsor?"
      help="Countries where you're a citizen or permanent resident, or hold a work permit that isn't tied to one employer."
      placeholder="Add a country"
      options={options}
      chips={chips}
      editing={editing}
      onAdd={(input) => {
        const result = addCountry(value, input);
        if (result.codes !== value) onChange(result.codes);
        return result.error;
      }}
      onRemove={(key) => {
        const chip = chips.find((candidate) => candidate.key === key);
        if (chip) onChange(removeChip(value, chip));
      }}
      extra={
        <button
          type="button"
          onClick={() => onChange(addAllEea(value))}
          disabled={wholeEea}
          className="inline-flex h-8 items-center rounded-md border border-dashed border-border px-3 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/50 hover:bg-accent/30 hover:text-foreground disabled:opacity-40"
        >
          {EEA_SHORTCUT_LABEL}
        </button>
      }
    />
  );
}

/** The languages the user can work in, each kept as they wrote it, with any level. */
export function WorkLanguagesField({
  value,
  onChange,
  editing,
}: {
  value: WorkLanguage[];
  onChange: (languages: WorkLanguage[]) => void;
  editing: boolean;
}) {
  const options = React.useMemo(() => languageOptions().map((language) => language.name), []);
  const chips = value.map((language) => ({
    key: language.name,
    label: language.name,
    detail: language.level,
  }));

  return (
    <ChipPicker
      label="Languages you can work in"
      placeholder="Add a language"
      options={options}
      chips={chips}
      editing={editing}
      onAdd={(input) => {
        const result = addLanguage(value, input);
        if (result.languages !== value) onChange(result.languages);
        return result.error;
      }}
      onRemove={(key) => onChange(value.filter((language) => language.name !== key))}
    />
  );
}
