/**
 * Claims about the person, not their work: willing to relocate, allowed to work somewhere, a
 * citizen, available now. A model tailoring a résumé likes to add the ones a job asks for ("Open to
 * relocating to Chennai", because the CV names a school there), and no number or unknown name gives
 * them away. So a line may make such a claim only when the CV line it cites makes it too.
 *
 * A claim is recognised in the languages below. One written any other way isn't seen, as before. A
 * claim the source makes in words this file doesn't know puts the user's own line back, which is
 * always true.
 *
 * Pure, and light: the browser loads it through tailor.ts, so it looks no place up.
 */

/** A pattern for whole words, in any case and any script that puts spaces between words. */
const words = (pattern: string): string =>
  String.raw`(?<![\p{L}\p{N}])(?:${pattern})(?![\p{L}\p{N}])`;

/** "open to", "willing to", and up to five words more: "open to remote work and relocation". */
const WILLING = String.raw`(?:open|willing|able|ready|happy|prepared|keen|eager|available)\s+(?:to|for)\s+(?:[\p{L}\p{N}/,-]+\s+){0,5}?`;

/** One kind of claim: the words that make it, spaced scripts first, then those without spaces. */
const CLAIMS: readonly RegExp[] = [
  // Willing to relocate
  [
    words(
      [
        String.raw`${WILLING}(?:relocat(?:e|ing|ion)|move)`,
        String.raw`(?:can|could|will|would|may|seeking|planning\s+to|looking\s+(?:for|to))\s+relocat(?:e|ion)`,
        String.raw`relocation(?:\s*:|\s+is)?\s*(?:yes|ok|okay|possible|welcome|fine)`,
        String.raw`mobilité|prête?\s+à\s+déménager`,
        String.raw`(?:dispuest|dispost)[oa]s?\s+a\s+(?:me\s+|mi\s+)?(?:traslad|mud|reubic|reloc|trasfer)\p{L}*`,
        String.raw`(?:disponibilidad|disponibilidade)\s+(?:para|de)\s+(?:traslad|mud|reubic|reloc)\p{L}*`,
        String.raw`umzugsbereit\p{L}*|bereit(?:schaft)?\s+(?:zum|zu\s+einem)\s+umzug`,
        String.raw`bereid\s+(?:om\s+)?te\s+verhuizen|verhuisbereid`,
        String.raw`(?:gotow|otwart)\p{L}*\s+(?:na|do)\s+(?:relokacj|przeprowadzk)\p{L}*`,
        String.raw`taşınma\p{L}*|taşınabilir\p{L}*`,
        String.raw`(?:готов|открыт|відкрит)\p{L}*\s+(?:к|до|на)\s+(?:переезд|переїзд|релокац)\p{L}*`,
        String.raw`مستعدة?\s+للانتقال`,
      ].join("|"),
    ),
    "(?:願意|愿意|可以?|能)(?:搬|遷|迁|調|调)",
    "転居可|転勤可|引っ?越し可|이주\\s*가능|이사\\s*가능|전근\\s*가능",
  ],
  // Willing to work remotely
  [
    words(
      [
        String.raw`${WILLING}(?:remote(?:ly)?|working\s+from\s+home)`,
        String.raw`(?:seeking|prefers?|looking\s+for)\s+(?:a\s+)?remote`,
        String.raw`télétravail|teletrabajo|teletrabalho|home\s*office|uzaktan`,
      ].join("|"),
    ),
    "(?:可|願意|愿意|接受)(?:遠端|远程)|在宅勤務可|リモート可|재택\\s*가능",
  ],
  // Willing to travel
  [words(String.raw`${WILLING}travel`)],
  // Allowed to work somewhere
  [
    words(
      [
        String.raw`(?:authori[sz]ed|eligible|entitled|permitted|allowed)\s+to\s+work`,
        String.raw`(?:right|freedom)\s+to\s+work|work\s+(?:authori[sz]ation|rights)`,
        String.raw`arbeitserlaubnis|(?:autorisation|permis)\s+de\s+travail`,
        String.raw`permiso\s+de\s+trabajo|permissão\s+de\s+trabalho|çalışma\s+izni\p{L}*`,
      ].join("|"),
    ),
    "工作許可|工作许可|就労可|취업\\s*가능",
  ],
  // Needs no sponsor or permit
  [
    words(
      [
        String.raw`(?:no|without|(?:not|\p{L}+n['’]t)\s+(?:need|requir)\p{L}*)\s+(?:any\s+|a\s+)?(?:(?:visa\s+|work\s+|employer\s+)?sponsorship|sponsors?|work\s+permits?|visas?)`,
        String.raw`sponsorship\s+(?:(?:is\s+)?not|isn['’]t)\s+(?:need|requir)\p{L}*`,
      ].join("|"),
    ),
  ],
  // Sponsorship, needed or had
  [words(String.raw`(?:visa\s+)?sponsorship`)],
  // Permanent residence
  [
    words(
      String.raw`permanent\s+residen(?:t|ts|ce|cy)|green\s+card|settled\s+status|indefinite\s+leave\s+to\s+remain|niederlassungserlaubnis`,
    ),
    "永久居民|永住権|영주권",
  ],
  // Citizenship
  [
    words(
      [
        String.raw`citizens?|citizenship|nationality|passport`,
        String.raw`nationalité|citoyen\p{L}*|nacionalidad|ciudadan\p{L}*|nacionalidade|cidad(?:ão|ã)`,
        String.raw`staatsangehörig\p{L}*|staatsbürger\p{L}*|cittadin\p{L}*|obywatel\p{L}*|vatandaş\p{L}*`,
        String.raw`граждан\p{L}*|громадян\p{L}*|الجنسية`,
      ].join("|"),
    ),
    "國籍|国籍|公民|국적|시민권",
  ],
  // Security clearance
  [words(String.raw`(?:security|secret|sc|dv|ts/sci)\s+clearance`)],
  // When they can start
  [
    words(
      String.raw`available\s+(?:immediately|now|at\s+once|to\s+start)|immediately\s+available|immediate\s+joiner|notice\s+period|(?:can|could)\s+(?:start|join)\s+(?:immediately|now|at\s+once)`,
    ),
  ],
].map((patterns) => new RegExp(patterns.join("|"), "iu"));

/** Where a claim ends and the next begins: a sentence end, a semicolon or a line break. */
const SENTENCE_END = /(?<=[.!?])\s+|(?<=[。！？])|[;\r\n]+/u;

/** Words right before a claim that turn it round: "not open to relocation", "can't relocate". */
const DENIED = /(?:(?<![\p{L}\p{N}])(?:not|never|no longer)|n['’]t)(?: (?:currently|yet))? $/iu;

/** Whether the words before a claim deny it. */
const isDenied = (text: string, at: number): boolean =>
  DENIED.test(text.slice(Math.max(0, at - 40), at).replace(/\s+/g, " "));

/**
 * The first claim about the person in `text` that `sourceText` doesn't make, or makes the other way
 * round, as `text` writes it, or null.
 */
export function findNewClaim(text: string, sourceText: string): string | null {
  const written = text.normalize("NFC");
  const source = sourceText.normalize("NFC");
  for (const claim of CLAIMS) {
    const made = claim.exec(written);
    if (made === null) continue;
    const cited = claim.exec(source);
    if (cited === null || isDenied(source, cited.index) !== isDenied(written, made.index)) {
      return made[0].trim();
    }
  }
  return null;
}

/** The sentences of `text` that make a claim about the person. */
export function claimSentences(text: string): string[] {
  return text
    .normalize("NFC")
    .split(SENTENCE_END)
    .filter((sentence) => CLAIMS.some((claim) => claim.test(sentence)));
}
