"use client";

import * as React from "react";
import { X } from "lucide-react";

import { cn } from "@/lib/utils";
import { countryName } from "../../src/lib/geo/countries";
// By path, not "@/": the tests that render these fields don't resolve it.
import { NOTE_MAX } from "../lib/location-note";
import { LOCATIONS_HINT } from "../lib/matching-hints";
import { placeError } from "../lib/matching-save";
import { countryList, workCountryList } from "../lib/options/built-in";
import {
  addCountryRow,
  type Answer,
  type AnswerRow,
  answerRows,
  answersText,
  placeLabel,
  removeCountries,
  setAnswer,
  tickCountries,
  tickTyped,
} from "../lib/right-to-work";
import { withTyped } from "../lib/typed-chips";
import { type WhereDraft, type WorkProblem } from "../lib/work-save";
import { Combobox } from "./ui/combobox";
import { ChipPicker } from "./work-rights-fields";
import { WorkSetupField } from "./work-setup-field";

const RIGHTS_HELP =
  "No hides only jobs that say they won't sponsor a visa or need you to have the right to work there already. No answer hides nothing.";
const REMOVE =
  "flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-destructive/10 hover:text-destructive";

/**
 * The five questions about where the user works, for the profile page and onboarding alike: how,
 * where they live, where they want to work, whether they need a visa sponsor there, and a note.
 */
export function WhereYouWorkFields({
  value,
  onChange,
  editing,
  near,
  problem = null,
}: {
  value: WhereDraft;
  /**
   * Changes the draft as it is by then, not as it was drawn: adding from a box changes it twice at
   * once. `box` is the question that changed, so the form can drop its error.
   */
  onChange: (update: (before: WhereDraft) => WhereDraft, box: WorkProblem["box"]) => void;
  editing: boolean;
  /** Where to look for places first, while no country is given. */
  near?: string;
  /** What stopped the form's last save. */
  problem?: Pick<WorkProblem, "box" | "error" | "region"> | null;
}) {
  const id = React.useId();
  const errorAt = (box: WorkProblem["box"], region?: string) =>
    problem?.box === box && problem.region === region ? problem.error : null;
  /** Text in a box isn't an edit until it is added; a save adds it. */
  const type = (
    box: WorkProblem["box"],
    next: Partial<WhereDraft> | ((before: WhereDraft) => Partial<WhereDraft>),
  ) =>
    onChange(
      (before) => ({ ...before, ...(typeof next === "function" ? next(before) : next) }),
      box,
    );
  const edit = (box: WorkProblem["box"], next: Partial<WhereDraft>) =>
    type(box, { ...next, changed: true });

  const rightsRef = React.useRef<HTMLFieldSetElement>(null);
  /** A row goes with the button that removed it, so the focus moves to the question. */
  const remove = (codes: string[]) => {
    edit("countries", { answers: removeCountries(value.answers, codes) });
    rightsRef.current?.focus();
  };

  const { country, places, answers, note } = value;
  const rows = answerRows(answers, { country, places: places.value });

  if (!editing) {
    return (
      <>
        <WorkSetupField value={value.setups} onChange={() => {}} editing={false} />
        <Shown label="Where you live" value={country} />
        <Shown
          label="Where you want to work"
          value={places.value.length > 0 && <PlaceChips places={places.value} />}
        />
        <Shown label="Right to work without a visa sponsor" value={answersText(rows)} />
        <Shown label="Anything else" value={note} />
      </>
    );
  }

  const noteError = errorAt("note");
  return (
    <>
      <WorkSetupField
        value={value.setups}
        onChange={(setups) => type("setups", { setups })}
        error={errorAt("setups")}
      />
      <div className="min-w-0 space-y-1.5 sm:max-w-sm">
        <label htmlFor={`${id}-home`} className="label block">
          Where do you live?
        </label>
        <Combobox
          id={`${id}-home`}
          source={countryList}
          browse
          only="No country matches"
          value={country}
          onChange={(next) => edit("countries", { country: next })}
          placeholder="e.g. Canada"
          className="field h-10"
        />
      </div>
      <ChipPicker
        label="Where do you want to work?"
        help={LOCATIONS_HINT}
        placeholder="Search cities, regions and countries…"
        source={{ list: "places", near: country || near }}
        chosen={places.value}
        chips={places.value.map((place) => ({ key: place, label: placeLabel(place) }))}
        editing
        text={places.text}
        onText={(text) => type("locations", (before) => ({ places: { ...before.places, text } }))}
        problem={errorAt("locations")}
        onAdd={(input) => {
          const refusal = placeError(input);
          const next = { value: withTyped(places.value, input), text: "" };
          if (refusal === null) edit("locations", { places: next });
          return refusal;
        }}
        onRemove={(key) => {
          const left = places.value.filter((place) => place !== key);
          edit("locations", { places: { ...places, value: left } });
        }}
      />
      <fieldset
        ref={rightsRef}
        tabIndex={-1}
        className="min-w-0 space-y-3 focus:outline-none"
        aria-describedby={`${id}-rights`}
      >
        <legend className="label">Can you work there without a visa sponsor?</legend>
        <p
          id={`${id}-rights`}
          className="max-w-prose text-xs leading-relaxed text-muted-foreground"
        >
          {RIGHTS_HELP}
        </p>
        {rows.length > 0 && (
          <ul className="divide-y divide-border/70 rounded-lg border border-border/70">
            {rows.map((row) => (
              <li key={rowKey(row)} className="px-3 py-2.5">
                {row.kind === "country" ? (
                  <CountryRow
                    row={row}
                    onAnswer={(answer) =>
                      edit("countries", { answers: setAnswer(answers, row.code, answer) })
                    }
                    onRemove={() => remove([row.code])}
                  />
                ) : row.kind === "region" ? (
                  <RegionRow
                    row={row}
                    answered={answers.yes.length + answers.no.length > 0}
                    text={value.regionText[row.name] ?? ""}
                    onText={(text) =>
                      type("countries", (before) => ({
                        regionText: { ...before.regionText, [row.name]: text },
                      }))
                    }
                    problem={errorAt("countries", row.name)}
                    onTick={(codes, on) =>
                      edit("countries", { answers: tickCountries(answers, codes, on) })
                    }
                    onAdd={(input) => {
                      const ticked = tickTyped(answers, row.members, input);
                      if (ticked.error === null) {
                        edit("countries", {
                          answers: ticked.answers,
                          regionText: { ...value.regionText, [row.name]: "" },
                        });
                      }
                      return ticked.error;
                    }}
                  />
                ) : (
                  <div className="flex items-center justify-between gap-3">
                    <span className="min-w-0 text-sm font-medium">{row.label}</span>
                    <span className="flex shrink-0 items-center gap-1 text-sm">
                      Yes
                      <RemoveButton label={row.label} onClick={() => remove(row.codes)} />
                    </span>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        <OtherCountry
          rows={rows}
          text={value.answerText}
          onText={(answerText) => type("countries", { answerText })}
          problem={errorAt("countries")}
          onAdd={(input) => {
            const added = addCountryRow(answers, input);
            if (added.error === null) {
              edit("countries", { answers: added.answers, answerText: "" });
            }
            return added.error;
          }}
        />
      </fieldset>
      <div className="min-w-0 space-y-1.5">
        <label htmlFor={`${id}-note`} className="label block">
          Anything else? <span className="font-normal">(optional)</span>
        </label>
        <textarea
          id={`${id}-note`}
          rows={2}
          value={note}
          onChange={(e) => edit("note", { note: e.target.value })}
          placeholder={'e.g. "H-1B until 2028"'}
          aria-describedby={`${id}-note-help`}
          aria-invalid={noteError ? true : undefined}
          className="field min-h-[4.5rem] resize-y leading-relaxed aria-[invalid=true]:border-destructive"
        />
        {noteError ? (
          <p id={`${id}-note-help`} role="alert" className="text-xs font-medium text-destructive">
            {noteError}
          </p>
        ) : (
          <p id={`${id}-note-help`} className="text-xs leading-relaxed text-muted-foreground">
            Used to score a job, never to hide one.
            {note.length > NOTE_MAX * 0.9 && ` ${note.length} of ${NOTE_MAX} characters.`}
          </p>
        )}
      </div>
    </>
  );
}

const rowKey = (row: AnswerRow): string =>
  row.kind === "country" ? row.code : row.kind === "region" ? `region ${row.name}` : "eea";

/** A question's answer while the form isn't being edited. */
function Shown({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <p className="label">{label}</p>
      <div className="whitespace-pre-line break-words text-sm leading-6">
        {value || <span className="text-muted-foreground">Not set</span>}
      </div>
    </div>
  );
}

function PlaceChips({ places }: { places: string[] }) {
  return (
    <ul className="flex flex-wrap gap-1.5">
      {places.map((place) => (
        <li key={place} className="chip max-w-full">
          <span className="min-w-0 break-words">{placeLabel(place)}</span>
        </li>
      ))}
    </ul>
  );
}

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={REMOVE} aria-label={`Remove ${label}`}>
      <X className="h-3.5 w-3.5" aria-hidden="true" />
    </button>
  );
}

const ANSWERS: ReadonlyArray<{ answer: Answer; label: string }> = [
  { answer: "yes", label: "Yes" },
  { answer: "no", label: "No" },
];

/** One country and its yes or no: real radio buttons, neither chosen while it isn't answered. */
function CountryRow({
  row,
  onAnswer,
  onRemove,
}: {
  row: Extract<AnswerRow, { kind: "country" }>;
  onAnswer: (answer: Answer) => void;
  onRemove: () => void;
}) {
  const id = React.useId();
  return (
    <fieldset aria-labelledby={`${id}-country`} className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <p className="min-w-0 text-sm">
          <span id={`${id}-country`} className="font-medium">
            {row.label}
          </span>
          {row.because && <span className="text-muted-foreground"> ({row.because})</span>}
        </p>
        <div className="flex shrink-0 items-center gap-1.5">
          {ANSWERS.map(({ answer, label }) => {
            const on = row.answer === answer;
            return (
              <label
                key={answer}
                className={cn(
                  "relative flex h-9 min-w-14 cursor-pointer items-center justify-center rounded-lg border px-3 text-sm font-medium transition-[border-color,background-color,color,transform] duration-150 ease-out active:scale-[0.97] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                  on
                    ? "border-primary bg-primary/5 text-foreground"
                    : "border-input text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                )}
              >
                <input
                  type="radio"
                  name={id}
                  checked={on}
                  onChange={() => onAnswer(answer)}
                  className="sr-only"
                />
                {label}
              </label>
            );
          })}
          {row.removable && <RemoveButton label={row.label} onClick={onRemove} />}
        </div>
      </div>
    </fieldset>
  );
}

/** A region picked whole: the countries in it where the user can work, ticked one by one. */
function RegionRow({
  row,
  answered,
  text,
  onText,
  problem,
  onTick,
  onAdd,
}: {
  row: Extract<AnswerRow, { kind: "region" }>;
  /** Any country has an answer: only then do the ones left out count as a no. */
  answered: boolean;
  text: string;
  onText: (text: string) => void;
  problem: string | null;
  onTick: (codes: string[], on: boolean) => void;
  onAdd: (input: string) => string | null;
}) {
  const { members, ticked, shortcut } = row;
  const isWhole = shortcut?.codes.every((code) => ticked.includes(code)) ?? false;
  const single = isWhole ? ticked.filter((code) => !shortcut?.codes.includes(code)) : ticked;
  const names = members.map((code) => countryName(code));
  return (
    <ChipPicker
      label={placeLabel(row.name)}
      help="Tick the countries where you can."
      placeholder="Add a country"
      source={() => countryList().filter(({ value }) => names.includes(value))}
      only="No country here matches"
      chosen={ticked.map((code) => countryName(code))}
      chips={[
        ...(isWhole && shortcut ? [{ key: "all", label: shortcut.label }] : []),
        ...single.map((code) => ({ key: code, label: countryName(code) })),
      ]}
      note={
        answered
          ? "Countries you don't tick count as No."
          : "Once you answer for a country, the ones you don't tick count as No."
      }
      editing
      text={text}
      onText={onText}
      problem={problem}
      onAdd={onAdd}
      onRemove={(key) => onTick(key === "all" ? (shortcut?.codes ?? []) : [key], false)}
      shortcut={
        shortcut && !isWhole
          ? { label: shortcut.label, onClick: () => onTick(shortcut.codes, true) }
          : null
      }
    />
  );
}

/** The box for a country that no picked place asks about. */
function OtherCountry({
  rows,
  ...box
}: {
  rows: readonly AnswerRow[];
  text: string;
  onText: (text: string) => void;
  problem: string | null;
  onAdd: (input: string) => string | null;
}) {
  const open = rows.flatMap((row) =>
    row.kind === "country" && row.removable && row.answer === null ? [row.label] : [],
  );
  return (
    <ChipPicker
      label="Another country"
      placeholder="Add a country"
      source={workCountryList}
      only="No country matches"
      chosen={rows.flatMap((row) => (row.kind === "country" ? [row.label] : []))}
      chips={[]}
      editing
      {...box}
      onRemove={() => {}}
      below={
        open.length > 0 && (
          <p className="text-xs leading-relaxed text-muted-foreground">
            Now answer Yes or No for {open.join(", ")}, above.
          </p>
        )
      }
    />
  );
}
