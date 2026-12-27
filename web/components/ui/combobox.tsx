"use client";

import * as React from "react";
import { Check, ChevronDown, Plus } from "lucide-react";

import { cn } from "@/lib/utils";
// By path, as in the fields that use this box: the tests that render them have no "@/".
import { isComposing } from "../../lib/ime";
import { isOption, MAX_SHOWN, searchKey, type Option } from "../../lib/options/match";
import { useOptions, type OptionSource } from "../../lib/options/use-options";

/** How a box that adds to a list works (`Combobox`'s `adds`). */
export interface Adds {
  /** What the list has already, which isn't offered again. */
  chosen: readonly string[];
  /** Adds an option, or the text as typed. The host clears the box when it has. */
  onAdd: (value: string) => void;
}

type InputProps = Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  "value" | "onChange" | "list" | "role"
>;

/** The space between the box and its list, and between the list and the edge of the screen. */
const GAP = 6;
const EDGE = 12;
/** The page's sticky header and tabs, which a list opening upwards must stay under. */
const HEADER = 112;
const LIST = { min: 168, max: 320, width: 288 };

/** Whether two texts are the same but for case, accents and punctuation. */
const isSame = (a: string, b: string) => searchKey(a) === searchKey(b);

/**
 * A text box with a dropdown: a click, a letter or an arrow key opens it, typing narrows it, and
 * a click or Enter picks. The box still takes any text; the list only helps.
 *
 * With `adds` it is the box under a list of chips: a pick is added and the box empties. Without, a
 * pick fills the box. `browse` is for a short list to look
 * through: opened on a filled box, it shows every option rather than those that match the text.
 * `only` is for a box that takes nothing but the options: what to say when none match.
 */
export function Combobox({
  value,
  onChange,
  source,
  onPick,
  adds,
  browse = false,
  only,
  inputRef,
  boxClassName,
  className,
  ...input
}: InputProps & {
  value: string;
  onChange: (text: string) => void;
  source: OptionSource;
  /** Told which option was picked, after the box has its text. */
  onPick?: (option: Option) => void;
  adds?: Adds;
  browse?: boolean;
  /** "No country matches". */
  only?: string;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  /** The box's place in the form; `className` is the look of the input itself. */
  boxClassName?: string;
}) {
  const id = React.useId();
  const ownRef = React.useRef<HTMLInputElement>(null);
  const boxRef = inputRef ?? ownRef;
  const listRef = React.useRef<HTMLDivElement>(null);
  /** How it was opened: a pointer gets the opening motion, a key an instant list. */
  const [open, setOpen] = React.useState<false | "pointer" | "key">(false);
  /** Whether the text was typed since the list opened, so that it narrows a `browse` list. */
  const [typed, setTyped] = React.useState(false);
  /** The row the user moved to; null leaves it to `suggested`. */
  const [moved, setMoved] = React.useState<number | null>(null);
  /** Enter was pressed before the options for the text arrived. */
  const [entered, setEntered] = React.useState(false);

  const query = browse && !typed ? "" : value;
  const { options: found, answered, failed } = useOptions(source, query, open !== false);
  const options = adds
    ? found.filter((option) => !adds.chosen.some((one) => isSame(one, option.value)))
    : found;
  const text = value.trim();
  const isChosen = adds?.chosen.some((one) => isSame(one, text)) ?? false;
  const isExact = options.some((option) => isOption(option, text));
  // Offered last, so that a name the list lacks is one click away too.
  const canAddText =
    adds !== undefined && only === undefined && answered && text !== "" && !isExact && !isChosen;
  const rows = options.length + (canAddText ? 1 : 0);
  const suggested = suggestedRow();
  const active = moved !== null ? Math.min(moved, rows - 1) : suggested;
  const place = usePlacement(open !== false, boxRef);
  const isSlow = useSlow(open !== false && !answered);

  /** The row Enter takes before the user has moved: the one they are plainly typing. */
  function suggestedRow(): number {
    const [first] = options;
    if (!answered || !first) return -1;
    const exact = options.findIndex((option) => isOption(option, text));
    // A box of free text is left as typed, unless it names an option.
    if (!adds && only === undefined) return exact;
    if (text === "" || exact >= 0) return exact;
    // Nothing but an option will do, so the best one it is.
    if (only !== undefined) return adds || typed ? 0 : -1;
    const starts = searchKey(first.label ?? first.value).startsWith(searchKey(text));
    return starts || first.starts ? 0 : -1;
  }

  function show(how: "pointer" | "key") {
    if (open !== false) return;
    setTyped(false);
    setMoved(null);
    setOpen(how);
    // Typing then replaces the choice instead of adding to it.
    if (browse && how === "pointer") boxRef.current?.select();
  }

  function close() {
    setOpen(false);
    setMoved(null);
    setEntered(false);
  }

  function pick(row: number, byKey: boolean) {
    const option = options[row];
    if (adds) {
      adds.onAdd(option ? option.value : text);
      if (option) onPick?.(option);
      // What was searched for is found. Picked from the whole list, the list stays for more, and
      // the next one moves up into its place, ready for another Enter.
      if (text !== "") close();
      else setMoved(byKey ? row : null);
      return;
    }
    if (!option) return;
    onChange(option.value);
    onPick?.(option);
    close();
  }

  function enter() {
    if (active >= 0) return pick(active, true);
    if (adds && text !== "") adds.onAdd(text);
    close();
  }

  // Enter, once the options it waited for are here.
  const enterRef = React.useRef(enter);
  React.useEffect(() => {
    enterRef.current = enter;
  });
  React.useEffect(() => {
    if (!entered || !answered) return;
    setEntered(false);
    enterRef.current();
  }, [entered, answered]);

  function move(to: number) {
    setMoved(to);
    // Within the list only: `scrollIntoView` would move the page too.
    const list = listRef.current;
    const row = list?.querySelectorAll<HTMLElement>("[role=option]")[to];
    if (!list || !row) return;
    const top = row.offsetTop;
    const bottom = top + row.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top - 4;
    else if (bottom > list.scrollTop + list.clientHeight) {
      list.scrollTop = bottom - list.clientHeight + 4;
    }
  }

  // Opened on a filled box, the list starts at the choice.
  const isPlaced = open !== false && place !== null && rows > 0;
  React.useEffect(() => {
    if (!isPlaced || typed || suggested < 0) return;
    const list = listRef.current;
    const row = list?.querySelectorAll<HTMLElement>("[role=option]")[suggested];
    if (list && row) list.scrollTop = row.offsetTop - list.clientHeight / 2 + row.offsetHeight / 2;
  }, [isPlaced, typed, suggested]);

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    // While an input method is choosing a word, every key belongs to it.
    if (isComposing(e)) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (open === false) return show("key");
      if (rows === 0) return;
      const step = e.key === "ArrowDown" ? 1 : -1;
      move(active < 0 ? (step > 0 ? 0 : rows - 1) : (active + step + rows) % rows);
    } else if (e.key === "Enter") {
      // Never submits a form around the box.
      e.preventDefault();
      if (open === false) {
        if (adds && text !== "") adds.onAdd(text);
      } else if (answered) enter();
      else if (text !== "") setEntered(true);
    } else if (e.key === "Escape" && open !== false) {
      // Closes the list and keeps the text; a dialog around the box stays open.
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  }

  function onBlur() {
    close();
    if (only === undefined || adds || !typed || text === "") return;
    // "holland" is the Netherlands, and "indian rupee" INR; a name two options share is neither.
    const named = options.filter((option) =>
      [option.value, option.label, option.detail, ...(option.also ?? "").split("|")].some(
        (name) => name && isSame(name, text),
      ),
    );
    if (named.length === 1 && named[0]) onChange(named[0].value);
  }

  /** What to say under the rows, or in place of them; null for nothing. */
  function noteText(): string | null {
    if (failed) return "We couldn't load the list. You can still type it.";
    if (!answered) return rows === 0 && isSlow ? "Loading…" : null;
    if (found.length >= MAX_SHOWN && typeof source !== "function") return "Type to find more.";
    if (rows > 0) return null;
    if (adds && text === "") return "You have added them all.";
    // Everything it finds is in the list above the box.
    if (isChosen || found.length > 0) return "Already added.";
    // Any other box takes the text as it is, so there is nothing to say.
    return only !== undefined && text !== "" ? `${only} “${text}”.` : null;
  }

  const listId = `${id}-list`;
  const rowId = (row: number) => `${id}-row-${row}`;
  const note = noteText();
  const isShown = open !== false && place !== null && (rows > 0 || note !== null);
  const hasRows = isShown && rows > 0;

  return (
    <div className={cn("relative min-w-0 flex-1", boxClassName)}>
      <input
        {...input}
        ref={boxRef}
        value={value}
        onChange={(e) => {
          if (open === false) setOpen("key");
          setTyped(true);
          setMoved(null);
          setEntered(false);
          listRef.current?.scrollTo({ top: 0 });
          onChange(e.target.value);
        }}
        onClick={() => show("pointer")}
        onKeyDown={onKeyDown}
        onBlur={onBlur}
        autoComplete="off"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={hasRows}
        aria-controls={hasRows ? listId : undefined}
        aria-activedescendant={hasRows && active >= 0 ? rowId(active) : undefined}
        className={cn(className, "truncate pr-9")}
      />
      <ChevronDown
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute right-3 top-1/2 -mt-2 h-4 w-4 text-muted-foreground transition-transform duration-150 ease-out",
          isShown && "rotate-180",
        )}
      />
      {/* Always there, so a screen reader hears it change. */}
      <span aria-live="polite" className="sr-only">
        {isShown && answered && (rows > 0 ? `${rows} option${rows === 1 ? "" : "s"}` : note)}
      </span>
      {isShown && (
        <div
          ref={listRef}
          // A press on the list must not take the focus from the box, which would close it, nor
          // count as a click on a label around them.
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => e.preventDefault()}
          style={{ maxHeight: place.height, minWidth: `min(${LIST.width}px, calc(100vw - 2rem))` }}
          className={cn(
            "absolute z-10 w-full overflow-y-auto overscroll-contain rounded-xl border border-border/70 bg-card p-1 shadow-pop",
            place.up ? "bottom-full mb-1.5 origin-bottom" : "top-full mt-1.5 origin-top",
            place.right ? "right-0" : "left-0",
            open === "pointer" && "animate-scale-in",
          )}
        >
          {rows > 0 && (
            <ul id={listId} role="listbox" aria-label={input["aria-label"] ?? "Suggestions"}>
              {options.map((option, row) => (
                <Row
                  key={`${option.value}|${option.detail ?? ""}`}
                  id={rowId(row)}
                  active={row === active}
                  onHover={() => setMoved(row)}
                  onPick={() => pick(row, false)}
                >
                  <span className="min-w-0 flex-1 break-words">
                    <Marked text={option.label ?? option.value} typed={query.trim()} />
                  </span>
                  {option.detail && (
                    <span className="max-w-[55%] shrink-0 truncate text-xs text-muted-foreground">
                      {option.detail}
                    </span>
                  )}
                  {!adds && isSame(option.value, text) && (
                    <Check aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-primary" />
                  )}
                </Row>
              ))}
              {canAddText && (
                <Row
                  id={rowId(options.length)}
                  active={active === options.length}
                  onHover={() => setMoved(options.length)}
                  onPick={() => pick(options.length, false)}
                >
                  <Plus aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 break-words">Add “{text}”</span>
                </Row>
              )}
            </ul>
          )}
          {note && <p className="px-3 py-2 text-xs leading-5 text-muted-foreground">{note}</p>}
        </div>
      )}
    </div>
  );
}

function Row({
  id,
  active,
  onHover,
  onPick,
  children,
}: {
  id: string;
  active: boolean;
  onHover: () => void;
  onPick: () => void;
  children: React.ReactNode;
}) {
  return (
    <li
      id={id}
      role="option"
      aria-selected={active}
      onClick={onPick}
      // Not `onMouseEnter`: a list that scrolls under a still pointer must not change the row.
      onPointerMove={(e) => {
        if (!active && e.pointerType !== "touch") onHover();
      }}
      className={cn(
        "flex min-h-10 cursor-pointer items-center gap-3 rounded-lg px-3 py-1.5 text-sm text-foreground sm:min-h-9",
        active && "bg-accent",
      )}
    >
      {children}
    </li>
  );
}

/** `text` with the part that was typed in bold: at the start of a word, or else anywhere. */
function Marked({ text, typed }: { text: string; typed: string }) {
  if (typed === "") return text;
  const [where, what] = [text.toLowerCase(), typed.toLowerCase()];
  const word = ` ${where}`.indexOf(` ${what}`);
  const start = word >= 0 ? word : where.indexOf(what);
  // Lower case can be longer ("İ"), and then the places don't line up.
  if (start < 0 || where.length !== text.length) return text;
  const end = start + typed.length;
  return (
    <>
      {text.slice(0, start)}
      <b className="font-semibold">{text.slice(start, end)}</b>
      {text.slice(end)}
    </>
  );
}

/** Whether `waiting` has lasted long enough to say so. */
function useSlow(waiting: boolean): boolean {
  const [isSlow, setSlow] = React.useState(false);
  React.useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setSlow(true), 250);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [waiting]);
  return isSlow;
}

interface Placement {
  up: boolean;
  right: boolean;
  height: number;
}

/**
 * Where the list goes while it is open: under the box, or over it when there is more room there,
 * no taller than fits, and lined up with the box's right side when it would pass the screen's
 * edge. Follows the on-screen keyboard as it comes and goes.
 */
function usePlacement(
  open: boolean,
  boxRef: React.RefObject<HTMLInputElement | null>,
): Placement | null {
  const [place, setPlace] = React.useState<Placement | null>(null);
  React.useLayoutEffect(() => {
    if (!open) {
      setPlace(null);
      return;
    }
    const screen = window.visualViewport;
    function measure() {
      const box = boxRef.current?.getBoundingClientRect();
      if (!box) return;
      const top = screen?.offsetTop ?? 0;
      const bottom = top + (screen?.height ?? window.innerHeight);
      const under = bottom - box.bottom - GAP - EDGE;
      const over = box.top - top - HEADER - GAP;
      const up = under < LIST.min + 40 && over > under;
      setPlace({
        up,
        right: box.left + LIST.width > window.innerWidth - EDGE && box.width < LIST.width,
        height: Math.max(LIST.min, Math.min(LIST.max, up ? over : under)),
      });
    }
    measure();
    screen?.addEventListener("resize", measure);
    return () => screen?.removeEventListener("resize", measure);
  }, [open, boxRef]);
  return place;
}
