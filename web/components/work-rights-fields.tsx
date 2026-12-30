"use client";

import * as React from "react";
import { Plus, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { languageList } from "../lib/options/built-in";
import type { OptionSource } from "../lib/options/use-options";
import { Combobox } from "./ui/combobox";
import { addLanguage, type WorkLanguage } from "@/lib/work-rights-options";

interface Chip {
  key: string;
  label: string;
  /** Shown after the label, quieter ("C1"). */
  detail?: string;
}

/** What the form that saves it gives a field. */
interface HostProps {
  /** What is typed in the box but not added. The form keeps it, since a save adds it. */
  text: string;
  onText: (text: string) => void;
  editing: boolean;
  /** What stopped the form's last save, shown here when it is about this box. */
  problem?: { box: string; error: string } | null;
}

/** A dashed button that suggests something to add. It grows with its text, which can wrap. */
const SUGGESTION =
  "inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-dashed border-input px-3 py-1.5 text-left text-[0.8125rem] font-medium text-muted-foreground transition-[border-color,background-color,color,transform] duration-150 ease-out hover:border-primary/60 hover:bg-accent/40 hover:text-foreground active:scale-[0.97] disabled:pointer-events-none disabled:opacity-40";

/**
 * A labelled list of chips with a box to add one more, typed or picked from its dropdown. Either
 * calls `onAdd`, which returns the error to show, if any. Read-only mode shows the chips,
 * or "Not set". The chips are the shared `.chip`, as in the profile page's `ChipsField`.
 */
export function ChipPicker({
  label,
  help,
  placeholder,
  source,
  chosen,
  only,
  chips,
  note,
  editing,
  text,
  onText,
  problem,
  onAdd,
  onRemove,
  shortcut,
  below,
}: {
  label: string;
  help?: string;
  placeholder: string;
  /** What the dropdown lists. */
  source: OptionSource;
  /** The options the list has already. */
  chosen: string[];
  /** What to say when no option matches, for a box that takes nothing else. */
  only?: string;
  chips: Chip[];
  /** Shown under the chips, editing or not. */
  note?: string | null;
  editing: boolean;
  text: string;
  onText: (text: string) => void;
  /** Why the form couldn't save what is typed here, until the text changes. */
  problem: string | null;
  onAdd: (input: string) => string | null;
  onRemove: (key: string) => void;
  /** A button beside "Add" that adds several at once, and goes when it has. */
  shortcut?: { label: string; onClick: () => void } | null;
  /** Shown under the input while editing; announced when it changes. */
  below?: React.ReactNode;
}) {
  const id = React.useId();
  const labelId = `${id}-label`;
  const inputId = `${id}-input`;
  const helpId = `${id}-help`;
  const noteId = `${id}-note`;
  const errorId = `${id}-error`;
  const inputRef = React.useRef<HTMLInputElement>(null);
  // Why "Add" refused the text.
  const [refused, setRefused] = React.useState<string | null>(null);
  const error = problem ?? refused;

  // The next edit starts clean.
  React.useEffect(() => {
    if (!editing) setRefused(null);
  }, [editing]);

  function add(input: string) {
    if (input.trim() === "") return;
    const refusal = onAdd(input);
    setRefused(refusal);
    if (refusal === null) onText("");
  }

  function remove(key: string) {
    onRemove(key);
    // The button goes with its chip, so keep focus in the field.
    inputRef.current?.focus();
  }

  const describedBy = [help ? helpId : null, note ? noteId : null, error ? errorId : null]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="min-w-0 space-y-2">
      {editing ? (
        <label id={labelId} htmlFor={inputId} className="label block">
          {label}
        </label>
      ) : (
        <p id={labelId} className="label">
          {label}
        </p>
      )}
      {editing && help && (
        <p id={helpId} className="max-w-prose text-xs leading-relaxed text-muted-foreground">
          {help}
        </p>
      )}
      {chips.length > 0 ? (
        <ul aria-labelledby={labelId} className="flex flex-wrap gap-1.5">
          {chips.map((chip) => (
            <li key={chip.key} className="chip">
              {chip.label}
              {chip.detail && (
                <span className="font-normal text-muted-foreground">· {chip.detail}</span>
              )}
              {editing && (
                <button
                  type="button"
                  onClick={() => remove(chip.key)}
                  className="-my-0.5 -mr-1.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-destructive/10 hover:text-destructive"
                  aria-label={`Remove ${chip.label}`}
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        !editing && <p className="text-sm leading-6 text-muted-foreground">Not set</p>
      )}
      {note && (
        <p id={noteId} className="break-words text-xs leading-relaxed text-muted-foreground">
          {note}
        </p>
      )}
      {editing && (
        <>
          <div className="flex flex-wrap gap-2">
            <Combobox
              inputRef={inputRef}
              id={inputId}
              source={source}
              only={only}
              value={text}
              onChange={(next) => {
                onText(next);
                setRefused(null);
              }}
              adds={{ chosen, onAdd: add }}
              placeholder={placeholder}
              aria-describedby={describedBy || undefined}
              aria-invalid={error ? true : undefined}
              boxClassName="min-w-[10rem]"
              className="field h-10 aria-[invalid=true]:border-destructive"
            />
            <Button
              type="button"
              variant="outline"
              onClick={() => add(text)}
              disabled={!text.trim()}
              className="h-10"
            >
              <Plus className="h-4 w-4" aria-hidden="true" /> Add
            </Button>
            {shortcut && (
              <button
                type="button"
                onClick={() => {
                  shortcut.onClick();
                  // As with a chip's button: this one goes too.
                  inputRef.current?.focus();
                }}
                className={SUGGESTION}
              >
                {shortcut.label}
              </button>
            )}
          </div>
          {error && (
            <p id={errorId} role="alert" className="text-xs font-medium text-destructive">
              {error}
            </p>
          )}
          {/* Always mounted when the field has one, so a screen reader hears what appears. */}
          {below !== undefined && <div aria-live="polite">{below}</div>}
        </>
      )}
    </div>
  );
}

/** The languages the user can work in, each kept as they wrote it, with any level. */
export function WorkLanguagesField({
  value,
  onChange,
  text,
  onText,
  editing,
  problem,
}: HostProps & {
  value: WorkLanguage[];
  onChange: (languages: WorkLanguage[]) => void;
}) {
  const chips = value.map((language) => ({
    key: language.name,
    label: language.name,
    detail: language.level,
  }));

  return (
    <ChipPicker
      label="Languages you can work in"
      help="Include English if you work in it."
      placeholder="Add a language"
      source={languageList}
      only="No language matches"
      chosen={value.map((language) => language.name)}
      chips={chips}
      editing={editing}
      text={text}
      onText={onText}
      problem={problem?.box === "languages" ? problem.error : null}
      onAdd={(input) => {
        const result = addLanguage(value, input);
        if (result.languages !== value) onChange(result.languages);
        return result.error;
      }}
      onRemove={(key) => onChange(value.filter((language) => language.name !== key))}
    />
  );
}
