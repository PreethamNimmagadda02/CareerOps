import { describe, expect, it } from "vitest";

import { foldText, unicodeWordPattern } from "../src/lib/geo/fold.js";
import { checkJdReadable } from "../src/lib/jd.js";
import { JOB_TEXT_WORDS, type JobTextSignal } from "../src/lib/world-words.js";

const signals = Object.keys(JOB_TEXT_WORDS) as JobTextSignal[];
const patterns = Object.fromEntries(
  signals.map((signal) => [signal, unicodeWordPattern(JOB_TEXT_WORDS[signal])]),
) as Record<JobTextSignal, RegExp>;

/** The things a job description says that this text says, in other languages. */
function signalsIn(text: string): JobTextSignal[] {
  const folded = foldText(text);
  return signals.filter((signal) => patterns[signal].test(folded));
}

describe("one heading is one signal", () => {
  it("counts every word of every signal for that signal alone", () => {
    const doubled = signals.flatMap((signal) =>
      JOB_TEXT_WORDS[signal]
        .filter((word) => signalsIn(word).join() !== signal)
        .map((word) => `${signal}: ${word} -> ${signalsIn(word).join(",")}`),
    );
    expect(doubled).toEqual([]);
  });

  it.each([
    ["Aranan Nitelikler", ["qualifications"]],
    ["ARANAN NİTELİKLER", ["qualifications"]],
    ["Genel Nitelikler", ["qualifications"]],
    ["Gereksinimler", ["requirements"]],
    ["İş Gereksinimleri", ["requirements"]],
    ["Eğitim Seviyesi", ["qualifications"]],
    ["İş Tanımı", ["aboutTheRole"]],
  ] as const)("reads the Turkish heading %s as %j", (heading, expected) => {
    expect(signalsIn(heading)).toEqual(expected);
  });
});

describe("a Turkish posting behind a sign-in link", () => {
  const filler =
    "Şirketimiz İstanbul'da hizmet veren bir teknoloji firmasıdır. Ekibimize katılacak arkadaşlar aranmaktadır. Çalışma ortamımız dinamiktir ve takım çalışmasına önem verir. ";

  it("is refused when its only heading is Aranan Nitelikler, which is one signal", () => {
    const text = `Sign in to apply\n\nAranan Nitelikler\n${filler.repeat(2)}`;
    expect(text.length).toBeGreaterThan(200);
    expect(checkJdReadable(text)).toEqual({
      ok: false,
      reason: "the site asked for a sign-in or a robot check",
    });
  });

  it("is read when it also says what the role is, which is a second signal", () => {
    const text = `Sign in to apply\n\nİş Tanımı\n${filler}\n\nAranan Nitelikler\n${filler}`;
    expect(checkJdReadable(text)).toEqual({ ok: true });
  });
});
