"use client";

import * as React from "react";

import { findOptions, type Option } from "./match";

/**
 * A list the server searches (`/api/options`). `near` is the user's country, listed first, and
 * `group` the kinds of skill to list first (`skillGroupOf`), or `like`, when it doesn't know, the
 * skills to go by.
 */
export interface ServerList {
  list: string;
  near?: string;
  group?: string;
  like?: readonly string[];
}
/** Where a dropdown's options come from: a short list in the browser, or the server's. */
export type OptionSource = (() => readonly Option[]) | ServerList;

/** The answers this page has had, so going back a letter or reopening a list is instant. */
const answers = new Map<string, readonly Option[]>();
const MAX_ANSWERS = 300;
/** The ones being asked for now, so that two boxes with one list ask once. */
const asking = new Map<string, Promise<readonly Option[]>>();
/** Long enough to skip the letters of a quickly typed word. */
const TYPING_PAUSE_MS = 70;

function addressOf({ list, near, group, like }: ServerList, text: string): string {
  const query = new URLSearchParams({ list, q: text.trim() });
  if (near) query.set("near", near);
  if (group) query.set("group", group);
  for (const item of like ?? []) query.append("like", item);
  return `/api/options?${query}`;
}

function ask(url: string): Promise<readonly Option[]> {
  const known = answers.get(url);
  if (known) return Promise.resolve(known);
  let answer = asking.get(url);
  if (!answer) {
    answer = fetch(url)
      .then(async (res) => {
        if (!res.ok) throw new Error(`options: ${res.status}`);
        const options = (await res.json()) as Option[];
        if (answers.size >= MAX_ANSWERS) answers.clear();
        answers.set(url, options);
        return options;
      })
      .finally(() => asking.delete(url));
    asking.set(url, answer);
  }
  return answer;
}

export interface FoundOptions {
  options: readonly Option[];
  /** Whether they are for the text as it is now, rather than as it was a letter ago. */
  answered: boolean;
  failed: boolean;
}

/**
 * The options of `source` that `text` finds, while the list is open. Until the server has answered
 * the ones for the text before stay, so the list doesn't blink at every letter.
 */
export function useOptions(source: OptionSource, text: string, isOpen: boolean): FoundOptions {
  const url = typeof source === "function" ? null : addressOf(source, text);
  const [last, setLast] = React.useState<{
    url: string;
    options: readonly Option[];
    failed: boolean;
  } | null>(null);
  const hasList = last !== null;

  // The list as an empty box opens it is fetched when the box appears, so the first click on it
  // waits for nothing.
  const blank = typeof source === "function" ? null : addressOf(source, "");
  React.useEffect(() => {
    if (blank !== null) ask(blank).catch(() => {});
  }, [blank]);

  React.useEffect(() => {
    if (!isOpen) {
      setLast(null);
      return;
    }
    if (url === null) return;
    const known = answers.get(url);
    if (known) {
      setLast({ url, options: known, failed: false });
      return;
    }
    let isCurrent = true;
    const timer = setTimeout(
      () => {
        ask(url).then(
          (options) => isCurrent && setLast({ url, options, failed: false }),
          () => isCurrent && setLast({ url, options: [], failed: true }),
        );
      },
      hasList ? TYPING_PAUSE_MS : 0,
    );
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
    // `hasList` only sets the pause: an answer must not ask again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, isOpen]);

  const local = React.useMemo(
    () => (typeof source === "function" && isOpen ? findOptions(source(), text) : null),
    [source, text, isOpen],
  );
  if (local) return { options: local, answered: true, failed: false };
  const known = url === null ? undefined : answers.get(url);
  if (known) return { options: known, answered: true, failed: false };
  return {
    options: last?.options ?? [],
    answered: last?.url === url && last !== null,
    failed: last?.url === url && last !== null && last.failed,
  };
}
