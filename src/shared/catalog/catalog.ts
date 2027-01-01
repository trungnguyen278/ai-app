// SPDX-License-Identifier: MIT
// Every text people see, from Unicode MessageFormat 2 messages, looked up along the owner's
// languages, then English (ai-platform's catalogs/README.md; its ADR-0002 and ADR-0007).
// First, the parts of Intl that messageformat needs and Hermes lacks (ADR-0008).
import './intl';

import { MessageFormat } from 'messageformat';
// The functions LDML 48.2 adds to the defaults, :date, :datetime and :time among them, by which
// dates are formatted (the catalogs' README). The working group's tests check them
// (tests/shared/mf2-suite.test.ts).
import { DraftFunctions } from 'messageformat/functions';

import { shown } from '@/src/shared/names';

/** One language's messages, by ID. */
export type Messages = Readonly<Record<string, string>>;
/** Each language's messages, by BCP 47 tag. */
export type Catalogs = Readonly<Record<string, Messages>>;
/** What a message's variables are given. */
export type Values = Readonly<Record<string, unknown>>;
/** Told of a message that would not format: its ID and language, never its values. */
export type OnFailure = (id: string, language: string) => void;
/**
 * The reader's time zone, by its IANA name, which Intl takes, as it is when a text is made:
 * `undefined` for the host's own.
 */
export type TimeZone = () => string | undefined;

/** Whether a message's values are isolated from the text around them (MF2's bidiIsolation). */
type Isolation = 'default' | 'none';

/** A message ready to format, in `locales`, with the functions that dates need. */
function newFormat(locales: string[], source: string, isolation: Isolation) {
  return new MessageFormat(locales, source, {
    bidiIsolation: isolation,
    functions: DraftFunctions,
  });
}
type Format = ReturnType<typeof newFormat>;

/** The source language: it has every message, and every look-up ends with it (ADR-0002). */
export const SOURCE = 'en';

/** Tags by their lower case, since BCP 47 tags match whatever their case. */
function byCase(tags: readonly string[]): ReadonlyMap<string, string> {
  return new Map(tags.map((tag) => [tag.toLowerCase(), tag]));
}

/** The tag of `tags` that RFC 4647's lookup finds for `wanted`: `pt-BR`, else `pt`. */
function lookUp(wanted: string, tags: ReadonlyMap<string, string>): string | undefined {
  const subtags = wanted.toLowerCase().split('-');
  for (let count = subtags.length; count > 0; count--) {
    const match = tags.get(subtags.slice(0, count).join('-'));
    if (match !== undefined) return match;
  }
  return undefined;
}

/** The language of `available` that `wanted` is of, by RFC 4647's lookup: `pt` for `pt-BR`. */
export function languageFor(wanted: string, available: readonly string[]): string | undefined {
  return lookUp(wanted, byCase(available));
}

/** Whether `tag` is one that Intl takes: a phone's tag that is not makes no format fail. */
function wellFormed(tag: string): boolean {
  try {
    return Intl.getCanonicalLocales(tag).length === 1;
  } catch {
    return false;
  }
}

/**
 * The languages to look messages up in: each of `preferred` that `available` has, in order,
 * matched by RFC 4647's lookup (`pt-BR`, then `pt`), and the source last.
 */
export function languageChain(
  preferred: readonly string[],
  available: readonly string[],
): string[] {
  const tags = byCase(available);
  const chain: string[] = [];
  for (const wanted of [...preferred, SOURCE]) {
    const match = lookUp(wanted, tags);
    if (match !== undefined && !chain.includes(match)) chain.push(match);
  }
  return chain;
}

export class Catalog {
  /** The languages messages are looked up in, in order: `languageChain` of the preferred. */
  readonly languages: readonly string[];
  /**
   * The locales each language formats its values in: the phone's own tags that chose it, then
   * the language itself, so that an `en` message has a British phone's dates (`en-GB`).
   */
  private readonly locales: ReadonlyMap<string, readonly string[]>;
  private readonly formats = new Map<string, Format>();

  /**
   * The catalogs, for a person who prefers `preferred`: BCP 47 tags, most preferred first, who
   * reads an instant in `timeZone`.
   */
  constructor(
    private readonly catalogs: Catalogs,
    preferred: readonly string[],
    private readonly onFailure: OnFailure,
    private readonly timeZone: TimeZone,
  ) {
    const tags = byCase(Object.keys(catalogs));
    this.languages = languageChain(preferred, Object.keys(catalogs));
    const regional = preferred.filter(wellFormed);
    this.locales = new Map(
      this.languages.map((language) => [
        language,
        [...new Set([...regional.filter((tag) => lookUp(tag, tags) === language), language])],
      ]),
    );
  }

  /**
   * Message `id` with `values`, in the first of the languages that formats it without error.
   * Each value is isolated, as MF2 does by default, so that one written right to left cannot
   * reorder the text around it.
   */
  text(id: string, values: Values = {}): string {
    return this.formatted(id, values, 'default');
  }

  /**
   * The same text without the isolating marks, for text that becomes data, such as a name
   * the person may keep or a message they send: the marks are invisible, and would go with it.
   */
  plainText(id: string, values: Values = {}): string {
    return this.formatted(id, values, 'none');
  }

  private formatted(id: string, given: Values, isolation: Isolation): string {
    const values = shownValues(given, this.timeZone);
    for (const language of this.languages) {
      const source = this.catalogs[language]?.[id];
      if (source === undefined) continue;
      let failed = false;
      try {
        const text = this.format(language, id, source, isolation).format(values, () => {
          failed = true;
        });
        if (!failed) return text;
      } catch {
        // A message that does not parse fails like one that does not format.
      }
      this.onFailure(id, language);
    }
    return id; // English lacks it too, which the catalogs' checks forbid
  }

  private format(language: string, id: string, source: string, isolation: Isolation): Format {
    const key = `${language}\n${id}\n${isolation}`;
    let format = this.formats.get(key);
    if (format === undefined) {
      format = newFormat([...(this.locales.get(language) ?? [language])], source, isolation);
      this.formats.set(key, format);
    }
    return format;
  }
}

/**
 * `values`, each string as every side shows one, isolated or not (ai-platform's ADR-0021, which
 * amends ADR-0020's decision 2): a line break as a space, and without the characters that could
 * end its isolation or turn the message around. A caller gives a value that shows something, its
 * kind's fallback if need be (the app API's Names): one that shows nothing is left out, as a
 * missing value is, and the message fails. Each `Date`, an instant, in `timeZone`.
 */
function shownValues(values: Values, timeZone: TimeZone): Record<string, unknown> {
  const shows: Record<string, unknown> = {};
  let zone: { name: string | undefined } | undefined;
  for (const [key, value] of Object.entries(values)) {
    let kept: unknown = value;
    if (typeof value === 'string') {
      kept = shown(value);
    } else if (value instanceof Date) {
      zone ??= { name: timeZone() };
      kept = inZone(value, zone.name);
    }
    if (kept !== null) shows[key] = kept;
  }
  return shows;
}

/**
 * `instant` as MF2 takes one in a zone: its date/time override option `timeZone`, from the
 * operand (LDML 49, Date and Time Override Options), which messageformat reads from `options`
 * and formats with in each expression, since it would otherwise format in the host's zone and a
 * message sets none (the catalogs' README, Messages).
 */
function inZone(instant: Date, timeZone: string | undefined) {
  return { valueOf: () => instant, options: { timeZone } };
}
