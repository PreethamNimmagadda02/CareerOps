"use client";

import * as React from "react";
import { X } from "lucide-react";

import { cn } from "@/lib/utils";
import { countryName } from "../../src/lib/geo/countries";
// By path, not "@/": the tests that render these fields don't resolve it.
import { NOTE_MAX } from "../lib/location-note";
import { WHERE_HINT } from "../lib/matching-hints";
import { placeError } from "../lib/matching-save";
import { countryList } from "../lib/options/built-in";
import {
  type Answer,
  type AnswerRow,
  answerRows,
  type PlaceChip,
  removeAnswers,
  removePlaces,
  rowAnswer,
  setAnswer,
  tickCountries,
  tickTyped,
} from "../lib/right-to-work";
import { andList } from "../lib/work-rights-options";
import { withTyped } from "../lib/typed-chips";
import { type WhereDraft, type WorkProblem } from "../lib/work-save";
import { ChipPicker } from "./work-rights-fields";
import { WorkSetupField } from "./work-setup-field";

const RIGHTS_HELP =
  "No hides only jobs that say they won't sponsor a visa or need you to have the right to work there already. No answer hides nothing.";
const REMOVE =
  "flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-destructive/10 hover:text-destructive";

/**
 * The three questions about where the user works, for the profile page and onboarding alike: how;
 * where, and whether they need a visa sponsor there; and a note. Where they live isn't asked: it is
 * the Location in their personal details.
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
  /** Where to look for places first: where they live. */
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

  const groupRef = React.useRef<HTMLDivElement>(null);
  const { places, answers, unplaced, note } = value;
  const rows = answerRows(answers, places.value);
  /** A button that removes something goes with it, so the focus moves to the question. */
  const removed = (box: WorkProblem["box"], next: Partial<WhereDraft>) => {
    edit(box, next);
    groupRef.current?.focus();
  };
  const removePlace = (gone: string[]) => {
    const left = removePlaces(answers, places.value, gone, unplaced);
    removed("locations", { places: { ...places, value: left.places }, answers: left.answers });
  };
  const removeAnswer = (codes: string[]) =>
    removed("countries", {
      answers: removeAnswers(answers, codes),
      unplaced: unplaced.filter((code) => !codes.includes(code)),
    });

  if (!editing) {
    return (
      <>
        <WorkSetupField value={value.setups} onChange={() => {}} editing={false} />
        <Shown label="Where you want to work" value={rows.length > 0 && <Summary rows={rows} />} />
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
      <div
        ref={groupRef}
        tabIndex={-1}
        role="group"
        aria-label="Where do you want to work?"
        className="min-w-0 space-y-3 focus:outline-none"
      >
        <ChipPicker
          label="Where do you want to work?"
          help={WHERE_HINT}
          placeholder="Search cities, regions and countries…"
          source={{ list: "places", near }}
          chosen={places.value}
          chips={[]}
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
          onRemove={() => {}}
        />
        {rows.length > 0 && (
          <>
            <ul className="divide-y divide-border/70 rounded-lg border border-border/70">
              {rows.map((row) => (
                <li key={rowKey(row)} className="px-3 py-3">
                  {row.kind === "country" ? (
                    <CountryRow
                      row={row}
                      besideRemovable={rows.some(isRemovable)}
                      onAnswer={(answer) =>
                        edit("countries", { answers: setAnswer(answers, row.code, answer) })
                      }
                      onRemovePlace={(place) => removePlace([place])}
                      onRemoveAnswer={() => removeAnswer([row.code])}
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
                      onRemove={() => removePlace(row.places.map(({ key }) => key))}
                    />
                  ) : row.kind === "places" ? (
                    <PlaceChips places={row.places} onRemove={(place) => removePlace([place])} />
                  ) : (
                    <div className="flex items-center justify-between gap-3">
                      <span className="min-w-0 text-sm font-medium">{row.label}</span>
                      <span className="flex shrink-0 items-center gap-1 text-sm">
                        {rowAnswer(row)}
                        <RemoveButton label={row.label} onClick={() => removeAnswer(row.codes)} />
                      </span>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            <p className="max-w-prose text-xs leading-relaxed text-muted-foreground">
              {RIGHTS_HELP}
            </p>
          </>
        )}
      </div>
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
  row.kind === "country" ? row.code : row.kind === "region" ? `region ${row.name}` : row.kind;

/** What a country's row says in place of its places when none is picked. */
const noPlace = (within: string | null): string =>
  within ? `In ${within}` : "No place picked here";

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

/** Each row in words: the country or region, its places, and the answer. */
function Summary({ rows }: { rows: AnswerRow[] }) {
  return (
    <ul className="space-y-2 sm:max-w-xl">
      {rows.map((row) => {
        const names = row.kind === "eea" ? [] : row.places.map(({ label }) => label);
        const country = row.kind === "country";
        return (
          <li key={rowKey(row)} className="sm:flex sm:justify-between sm:gap-6">
            <span className="min-w-0">
              <span className="font-medium">
                {country || row.kind === "eea" ? row.label : andList(names)}
              </span>{" "}
              {country && (
                <span className="text-muted-foreground">
                  {names.length > 0 ? names.join(", ") : noPlace(row.within)}
                </span>
              )}
            </span>{" "}
            <span className="block shrink-0 text-muted-foreground sm:text-right">
              {rowAnswer(row)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function PlaceChips({
  places,
  country,
  onRemove,
}: {
  places: PlaceChip[];
  /** The country's name, for the place that is the country itself ("Anywhere"). */
  country?: string;
  onRemove: (place: string) => void;
}) {
  return (
    <ul className="flex flex-wrap gap-1.5">
      {places.map(({ key, label }) => (
        <li key={key} className="chip max-w-full">
          <span className="min-w-0 break-words">{label}</span>
          <button
            type="button"
            onClick={() => onRemove(key)}
            className="-my-0.5 -mr-1.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-destructive/10 hover:text-destructive"
            aria-label={`Remove ${label === "Anywhere" && country ? country : label}`}
          >
            <X className="h-3 w-3" aria-hidden="true" />
          </button>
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

/** A country with an answer and no place: nothing else would remove it, so its row has a ×. */
const isRemovable = (row: AnswerRow) => row.kind === "country" && row.places.length === 0;

/** One country, its places and its yes or no: real radio buttons, neither chosen while blank. */
function CountryRow({
  row,
  besideRemovable,
  onAnswer,
  onRemovePlace,
  onRemoveAnswer,
}: {
  row: Extract<AnswerRow, { kind: "country" }>;
  /** Some country in the list has a ×: a row without one keeps its place, so every Yes lines up. */
  besideRemovable: boolean;
  onAnswer: (answer: Answer) => void;
  onRemovePlace: (place: string) => void;
  onRemoveAnswer: () => void;
}) {
  const id = React.useId();
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <div className="min-w-0 space-y-1.5">
        <p className="text-sm font-medium">{row.label}</p>
        {row.places.length > 0 ? (
          <PlaceChips places={row.places} country={row.label} onRemove={onRemovePlace} />
        ) : (
          <p className="text-xs text-muted-foreground">{noPlace(row.within)}</p>
        )}
      </div>
      <fieldset
        aria-label={`${row.label}: can you work there without a visa sponsor?`}
        className="flex shrink-0 items-center gap-1.5"
      >
        <span aria-hidden="true" className="mr-auto pr-1.5 text-xs text-muted-foreground">
          Without a visa sponsor?
        </span>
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
        {isRemovable(row) ? (
          <RemoveButton label={row.label} onClick={onRemoveAnswer} />
        ) : (
          besideRemovable && <span aria-hidden="true" className="w-8 shrink-0" />
        )}
      </fieldset>
    </div>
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
  onRemove,
}: {
  row: Extract<AnswerRow, { kind: "region" }>;
  /** Any country has an answer: only then do the ones left out count as a no. */
  answered: boolean;
  text: string;
  onText: (text: string) => void;
  problem: string | null;
  onTick: (codes: string[], on: boolean) => void;
  onAdd: (input: string) => string | null;
  onRemove: () => void;
}) {
  const { members, ticked, shortcut } = row;
  const label = andList(row.places.map((place) => place.label));
  const isWhole = shortcut?.codes.every((code) => ticked.includes(code)) ?? false;
  const single = isWhole ? ticked.filter((code) => !shortcut?.codes.includes(code)) : ticked;
  const names = members.map((code) => countryName(code));
  return (
    <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1">
        <ChipPicker
          label={label}
          labelClass="text-sm font-medium"
          help="Tick the countries where you can work without a visa sponsor."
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
      </div>
      <RemoveButton label={label} onClick={onRemove} />
    </div>
  );
}
