// SPDX-License-Identifier: MIT
// Values that people write: what the app shows of one, and what a field keeps of a name as a
// person types it (ai-platform's ADR-0021; the app API's Names, platform/protocols/app/README.md).
//
// The app API's schema writes a name's four rules as the four patterns of `$defs/name`, which the
// app's generated checks run. Their characters are written here once more, as code points, for
// what a check cannot do: show a value, and keep a name as it is typed. tests/shared/names.test.ts
// holds them to the patterns of the pinned schema, at every code point.

import { accepts } from '@/src/shared/protocols';

/** Code points, as ranges from the first to the last of each, both included. */
export type Ranges = readonly (readonly [number, number])[];

// Fixed by the app API (platform/protocols/app/schema.json): $defs/name, maxLength.
export const NAME_MAX = 100;

// Rule 1, $defs/name's first pattern: the characters that no name holds. The control characters;
// the line and paragraph separators; and those that set the direction of text: the marks U+061C,
// U+200E and U+200F, the embeddings and overrides, and the isolates.
export const REFUSED: Ranges = [
  [0x0000, 0x001f],
  [0x007f, 0x009f],
  [0x061c, 0x061c],
  [0x200e, 0x200f],
  [0x2028, 0x202e],
  [0x2066, 0x2069],
];

// Those of them that break or separate text, each of which shows as one space (the app API's
// Names): the bidi classes B and S of UAX #9, the form feed and the line separator.
export const BREAKS: Ranges = [
  [0x0009, 0x000d],
  [0x001c, 0x001f],
  [0x0085, 0x0085],
  [0x2028, 0x2029],
];

// A carriage return then a line feed: one line break, one newline function (the Unicode Standard,
// section 5.8.1, Table 5-2), which shows as one space.
const CR_LF = '\r\n';
const LF = '\n';

// Rule 2, $defs/name's second pattern: the characters that show nothing, of which a name is not
// made alone. Unicode 18.0's White_Space (PropList.txt) and Default_Ignorable_Code_Point
// (DerivedCoreProperties.txt), and U+2800, the blank Braille pattern.
export const BLANK: Ranges = [
  [0x0009, 0x000d],
  [0x0020, 0x0020],
  [0x0085, 0x0085],
  [0x00a0, 0x00a0],
  [0x00ad, 0x00ad],
  [0x034f, 0x034f],
  [0x061c, 0x061c],
  [0x115f, 0x1160],
  [0x1680, 0x1680],
  [0x17b4, 0x17b5],
  [0x180b, 0x180f],
  [0x2000, 0x200f],
  [0x2028, 0x202f],
  [0x205f, 0x206f],
  [0x2800, 0x2800],
  [0x3000, 0x3000],
  [0x3164, 0x3164],
  [0xfe00, 0xfe0f],
  [0xfeff, 0xfeff],
  [0xffa0, 0xffa0],
  [0xfff0, 0xfff8],
  [0x1bca0, 0x1bca3],
  [0x1d173, 0x1d17a],
  [0xe0000, 0xe0fff],
];

// White space, which the cloud trims from the ends of a name that it keeps: Unicode 18.0's
// White_Space (PropList.txt). All of it shows nothing (rule 2).
export const WHITE_SPACE: Ranges = [
  [0x0009, 0x000d],
  [0x0020, 0x0020],
  [0x0085, 0x0085],
  [0x00a0, 0x00a0],
  [0x1680, 0x1680],
  [0x2000, 0x200a],
  [0x2028, 0x2029],
  [0x202f, 0x202f],
  [0x205f, 0x205f],
  [0x3000, 0x3000],
];

// Rule 3, $defs/name's third pattern: the variation selectors (PropList.txt, Variation_Selector),
// one at most after a character, and none first.
export const SELECTORS: Ranges = [
  [0x180b, 0x180d],
  [0x180f, 0x180f],
  [0xfe00, 0xfe0f],
  [0xe0100, 0xe01ef],
];

// Rule 4, $defs/name's fourth pattern: the tag characters come only in a flag, U+1F3F4, then 3 to 7
// tags of digits and small letters, then U+E007F (UTS #51, Annex C.1).
export const TAGS: Ranges = [[0xe0000, 0xe007f]];
export const FLAG = 0x1f3f4;
export const FLAG_TAGS: Ranges = [
  [0xe0030, 0xe0039],
  [0xe0061, 0xe007a],
];
export const CANCEL_TAG = 0xe007f;
export const FLAG_TAGS_MIN = 3;
export const FLAG_TAGS_MAX = 7;

// The UTF-16 code units of the surrogates, which a string holds alone only if it is broken, and
// which UTF-8 cannot encode (ADR-0014).
const SURROGATES: readonly [number, number] = [0xd800, 0xdfff];
// What stands in for one: U+FFFD, the replacement character.
const REPLACEMENT = '\ufffd';

/** Whether `ranges` hold the code point `code`. */
export function holds(ranges: Ranges, code: number): boolean {
  return ranges.some(([first, last]) => code >= first && code <= last);
}

/** The code point of `character`, one that a string's iterator gives. */
function codeOf(character: string): number {
  return character.codePointAt(0) ?? 0;
}

/**
 * `value` as every side shows a string from outside its catalogs, isolated or not, and alone:
 * each line break and separator as one space, a carriage return then a line feed as one, and
 * without the other characters of rule 1, so that it cannot end the isolate around it or turn
 * the text around it. `null` when what is left shows nothing, of spaces or characters that show
 * nothing, for which the app shows what it shows for a missing value: for a device, its name for
 * the device's kind. The rest stays as written (ADR-0021, decision 3; vectors/showing.json).
 */
export function shown(value: string): string | null {
  let shows = '';
  let visible = false;
  for (const character of value.split(CR_LF).join(LF)) {
    const code = codeOf(character);
    if (holds(REFUSED, code)) {
      if (holds(BREAKS, code)) shows += ' ';
    } else {
      shows += character;
      visible ||= !holds(BLANK, code);
    }
  }
  return visible ? shows : null;
}

/**
 * What a field keeps of a name as a person types or pastes it: `text` without the characters of
 * rule 1, as a browser's text field strips line breaks from its value (HTML, the value
 * sanitization algorithm). The app's checks refuse the rest before it sends (ADR-0021,
 * decision 4). A lone surrogate, which only a broken paste holds and no JSON that the app sends
 * may (ADR-0014), becomes U+FFFD, as Web IDL makes a string one that UTF-8 can encode
 * (`USVString`) and `String.prototype.toWellFormed` does.
 */
export function typed(text: string): string {
  let kept = '';
  for (const character of text) {
    const code = codeOf(character);
    if (holds([SURROGATES], code)) {
      kept += REPLACEMENT;
    } else if (!holds(REFUSED, code)) {
      kept += character;
    }
  }
  return kept;
}

/**
 * Whether `name` holds a variation selector or a tag where rules 3 and 4 allow none: a selector
 * first or after another selector, or a tag outside a flag. They show nothing, and a person
 * meets them only in a paste, so a field's fault says so.
 */
export function holdsStrays(name: string): boolean {
  return selected(untagged(name)) !== name;
}

/**
 * Whether the strays are what the app API refuses in `name`: it holds some, and is accepted
 * without them. A field's fault then names them; a name that breaks another rule too, such as
 * its length, keeps that rule's fault, which the person can see and mend.
 */
export function refusedForStrays(name: string): boolean {
  return holdsStrays(name) && accepts('name', selected(untagged(name)));
}

/** `text` without the tags outside a flag (rule 4): a flag keeps its own. */
export function untagged(text: string): string {
  const characters = [...text];
  let kept = '';
  let at = 0;
  while (at < characters.length) {
    const flag = flagAt(characters, at);
    if (flag > 0) {
      kept += characters.slice(at, at + flag).join('');
      at += flag;
    } else {
      if (!holds(TAGS, codeOf(characters[at]))) kept += characters[at];
      at += 1;
    }
  }
  return kept;
}

/** `text` without each variation selector that starts it or follows another selector (rule 3). */
export function selected(text: string): string {
  let kept = '';
  let last: number | undefined;
  for (const character of text) {
    const code = codeOf(character);
    if (holds(SELECTORS, code) && (last === undefined || holds(SELECTORS, last))) continue;
    kept += character;
    last = code;
  }
  return kept;
}

/** How many characters of `characters` a flag takes from `at`, which keeps its tags: U+1F3F4,
 *  3 to 7 tags of digits and small letters, then U+E007F (UTS #51, Annex C.1); 0 if none starts
 *  there. */
function flagAt(characters: readonly string[], at: number): number {
  if (codeOf(characters[at]) !== FLAG) return 0;
  let tags = 0;
  while (at + 1 + tags < characters.length && holds(FLAG_TAGS, codeOf(characters[at + 1 + tags]))) {
    tags += 1;
  }
  const end = at + 1 + tags;
  return tags >= FLAG_TAGS_MIN &&
    tags <= FLAG_TAGS_MAX &&
    end < characters.length &&
    codeOf(characters[end]) === CANCEL_TAG
    ? tags + 2
    : 0;
}
