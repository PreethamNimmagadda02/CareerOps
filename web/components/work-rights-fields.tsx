"use client";

import * as React from "react";
import { Plus, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { isComposing } from "@/lib/ime";
import { languageOptions } from "../../src/lib/geo/languages";
import {
  EEA_SHORTCUT_LABEL,
  addAllEea,
  addCountry,
  addLanguage,
  areaOffers,
  countryOptions,
  homeOffer,
  keptAreas,
  onlyFromVisa,
  removeChip,
  visaNote,
  withCodes,
  workCountryChips,
  type WorkCountrySources,
  type WorkLanguage,
} from "@/lib/work-rights-options";

interface Chip {
  key: string;
  label: string;
  /** Shown after the label, quieter ("C1"). */
  detail?: string;
  /** Only something else puts it here, so it has no remove button. */
  fixed?: boolean;
}

/** What both fields take from the form that saves them. */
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
 * A labelled list of chips with an input to add one more, typed or picked from `options`. Enter
 * or "Add" calls `onAdd`, which returns the error to show, if any. Read-only mode shows the chips,
 * or "Not set". The chips are the shared `.chip`, as in the profile page's `ChipsField`.
 */
function ChipPicker({
  label,
  help,
  placeholder,
  options,
  chips,
  note,
  editing,
  text,
  onText,
  problem,
  onAdd,
  onRemove,
  extra,
  below,
}: {
  label: string;
  help?: string;
  placeholder: string;
  options: string[];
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
  /** More buttons beside "Add". */
  extra?: React.ReactNode;
  /**
   * Shown under the input while editing; announced when it changes. A button in it that goes away
   * once used calls `keepFocus`.
   */
  below?: (keepFocus: (e: React.MouseEvent) => void) => React.ReactNode;
}) {
  const id = React.useId();
  const labelId = `${id}-label`;
  const inputId = `${id}-input`;
  const listId = `${id}-options`;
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

  function add() {
    if (text.trim() === "") return;
    const refusal = onAdd(text);
    setRefused(refusal);
    if (refusal === null) onText("");
  }

  function remove(key: string) {
    onRemove(key);
    // The button goes with its chip, so keep focus in the field.
    inputRef.current?.focus();
  }

  // A key press on a button is a click with no `detail`. A tap leaves the focus alone: moving it to
  // the input would open the on-screen keyboard.
  function keepFocus(e: React.MouseEvent) {
    if (e.detail === 0) inputRef.current?.focus();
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
              {editing && !chip.fixed && (
                <button
                  type="button"
                  onClick={() => remove(chip.key)}
                  className="-mr-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-destructive/10 hover:text-destructive"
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
            <input
              ref={inputRef}
              id={inputId}
              list={listId}
              value={text}
              onChange={(e) => {
                onText(e.target.value);
                setRefused(null);
              }}
              onKeyDown={(e) => {
                // Enter adds; it never submits a surrounding form, nor ends an IME composition early.
                if (e.key !== "Enter" || isComposing(e)) return;
                e.preventDefault();
                add();
              }}
              placeholder={placeholder}
              autoComplete="off"
              aria-describedby={describedBy || undefined}
              aria-invalid={error ? true : undefined}
              className="field h-10 min-w-[10rem] flex-1 aria-[invalid=true]:border-destructive"
            />
            <datalist id={listId}>
              {options.map((option) => (
                <option key={option} value={option} />
              ))}
            </datalist>
            <Button
              type="button"
              variant="outline"
              onClick={add}
              disabled={!text.trim()}
              className="h-10"
            >
              <Plus className="h-4 w-4" aria-hidden="true" /> Add
            </Button>
            {extra}
          </div>
          {error && (
            <p id={errorId} role="alert" className="text-xs font-medium text-destructive">
              {error}
            </p>
          )}
          {/* Always mounted when the field has one, so a screen reader hears what appears. */}
          {below && <div aria-live="polite">{below(keepFocus)}</div>}
        </>
      )}
    </div>
  );
}

/**
 * Where the user can already work without a visa sponsor: ISO codes, with an EU/EEA shortcut. The
 * chips are the user's own list (`value`) and what the visa status gives: together, what the fit
 * check goes by. A country only the visa status gives can't be removed here, and a note says where
 * it comes from. The rest is only offered: the home country
 * while nothing says whether they can work there (`homeOffer`), and the other members of a listed
 * country's free-movement area, which only its citizens get (`areaOffers`).
 */
export function WorkCountriesField({
  value,
  sources,
  onChange,
  text,
  onText,
  editing,
  problem,
}: HostProps & {
  value: string[];
  sources: WorkCountrySources;
  onChange: (codes: string[]) => void;
}) {
  const options = React.useMemo(() => countryOptions().map((country) => country.name), []);
  const shown = withCodes(value, sources.visa);
  const chips = workCountryChips(shown);
  const visaOnly = onlyFromVisa(value, sources);
  const wholeEea = chips.some((chip) => chip.key === "EEA");
  // The areas offered while editing: taking one of Ireland's two offers keeps the other.
  const [kept, setKept] = React.useState<string[]>([]);
  const offers = areaOffers(shown, kept);
  const nextKept = keptAreas(shown, kept).join("\n");
  const home = homeOffer(shown, sources.home);

  React.useEffect(() => {
    const next = editing && nextKept !== "" ? nextKept.split("\n") : [];
    setKept((before) => (before.join("\n") === next.join("\n") ? before : next));
  }, [editing, nextKept]);

  return (
    <ChipPicker
      label="Where can you already work without a visa sponsor?"
      help="Every country you can work in without a sponsor: where you're a citizen or permanent resident, the countries your citizenship also covers (an EU passport covers the EU/EEA and Switzerland), and any work permit not tied to one employer."
      placeholder="Add a country"
      options={options}
      chips={chips.map((chip) => ({
        key: chip.key,
        label: chip.label,
        fixed: chip.codes.every((code) => visaOnly.includes(code)),
      }))}
      note={visaNote(value, sources)}
      editing={editing}
      text={text}
      onText={onText}
      problem={problem?.box === "countries" ? problem.error : null}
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
          className={SUGGESTION}
        >
          {EEA_SHORTCUT_LABEL}
        </button>
      }
      below={(keepFocus) => {
        const add = (codes: string[]) => (e: React.MouseEvent) => {
          onChange(withCodes(value, codes));
          keepFocus(e);
        };
        return (
          <>
            {home && (
              <SuggestedCountries
                text={home.question}
                buttons={home.countries.map(({ code, label }) => ({
                  key: code,
                  label,
                  onClick: add([code]),
                }))}
              />
            )}
            {offers.length > 0 && (
              <SuggestedCountries
                text="Citizens can also work in these countries."
                buttons={offers.map(({ key, label, codes }) => ({
                  key,
                  label,
                  onClick: add(codes),
                }))}
              />
            )}
          </>
        );
      }}
    />
  );
}

/** A line of text and a button for each thing it suggests adding. */
function SuggestedCountries({
  text,
  buttons,
}: {
  text: string;
  buttons: Array<{ key: string; label: string; onClick: (e: React.MouseEvent) => void }>;
}) {
  return (
    <div className="space-y-2 [&+&]:mt-3">
      <p className="text-xs leading-relaxed text-muted-foreground">{text}</p>
      <div className="flex flex-wrap gap-2">
        {buttons.map((button) => (
          <button key={button.key} type="button" onClick={button.onClick} className={SUGGESTION}>
            <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> {button.label}
          </button>
        ))}
      </div>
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
  const options = React.useMemo(() => languageOptions().map((language) => language.name), []);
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
      options={options}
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
