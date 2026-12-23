// SPDX-License-Identifier: MIT
// The rules of a name (ai-platform's ADR-0021): the code points that src/shared/names writes once
// more, held to the four patterns of the pinned schema's $defs/name at every code point; what a
// field keeps of a name as a person types it, and the strays that its fault names; how the
// simulated cloud trims a name that it keeps; and the name that it starts an account with, which
// meets the rules whatever a provider gives. showing.json, what every side
// shows of a value, runs in tests/shared/vectors.test.ts.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { cleaned, trimmed } from '@/src/shared/cloud/adapters/simulated/model';
import {
  BLANK,
  BREAKS,
  CANCEL_TAG,
  FLAG,
  FLAG_TAGS,
  FLAG_TAGS_MAX,
  FLAG_TAGS_MIN,
  holds,
  holdsStrays,
  NAME_MAX,
  REFUSED,
  refusedForStrays,
  SELECTORS,
  TAGS,
  typed,
  WHITE_SPACE,
} from '@/src/shared/names';
import { accepts } from '@/src/shared/protocols';

interface NameSchema {
  maxLength: number;
  allOf: { pattern: string }[];
}

const SCHEMA = join(__dirname, '..', '..', 'platform', 'protocols', 'app', 'schema.json');
const NAME = (JSON.parse(readFileSync(SCHEMA, 'utf8')) as { $defs: { name: NameSchema } }).$defs
  .name;
// The rules in the order that the README's Names gives them, as each side's engine reads them.
const [NO_CONTROL, SHOWS, SELECTED, TAGGED] = NAME.allOf.map(
  (rule) => new RegExp(rule.pattern, 'u'),
);

const SURROGATES: readonly [number, number] = [0xd800, 0xdfff];
const LAST = 0x10ffff;

/** Each code point but the surrogates, which no string of code points holds alone. */
function* codePoints(): Generator<number> {
  for (let code = 0; code <= LAST; code += 1) {
    if (code < SURROGATES[0] || code > SURROGATES[1]) yield code;
  }
}

/** The code points at which `held` and `refused` disagree: none, when a set is the rule's. */
function mismatches(held: (code: number) => boolean, refused: (code: number) => boolean) {
  const found: string[] = [];
  for (const code of codePoints()) {
    if (held(code) !== refused(code)) found.push(`U+${code.toString(16).toUpperCase()}`);
  }
  return found;
}

const at = (code: number) => String.fromCodePoint(code);
const SMALL_A_TAG = 0xe0061;
const flag = (tags: number, tag = SMALL_A_TAG) => at(FLAG) + at(tag).repeat(tags) + at(CANCEL_TAG);

/** Names of the characters at the edges of each rule, mixed at random, from a fixed seed. */
function* mixed(): Generator<string> {
  const parts = [
    'a',
    ' ',
    '\r',
    '\n',
    '\u0007',
    '\u2069',
    '\u200b',
    '\u2800',
    at(0xfe0f),
    at(0xe0100),
    at(FLAG),
    at(SMALL_A_TAG),
    at(0xe0030),
    at(0xe0041),
    at(CANCEL_TAG),
  ];
  let seed = 2021;
  const next = () => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return seed >>> 16;
  };
  for (let round = 0; round < 3000; round += 1) {
    const length = 1 + (next() % 12);
    yield Array.from({ length }, () => parts[next() % parts.length]).join('');
  }
}

describe('the sets of src/shared/names are the patterns of $defs/name, at every code point', () => {
  test('the schema has the four rules, and the length', () => {
    expect(NAME.allOf).toHaveLength(4);
    expect(NAME.maxLength).toBe(NAME_MAX);
  });

  test('rule 1: the characters that no name holds', () => {
    expect(
      mismatches(
        (code) => holds(REFUSED, code),
        (code) => !NO_CONTROL.test(at(code)),
      ),
    ).toEqual([]);
  });

  test('rule 2: the characters that show nothing', () => {
    expect(
      mismatches(
        (code) => holds(BLANK, code),
        (code) => !SHOWS.test(at(code)),
      ),
    ).toEqual([]);
  });

  test('rule 3: the variation selectors, none first', () => {
    expect(
      mismatches(
        (code) => holds(SELECTORS, code),
        (code) => !SELECTED.test(at(code)),
      ),
    ).toEqual([]);
  });

  test('rule 4: the tags, and those that a flag holds', () => {
    expect(
      mismatches(
        (code) => holds(TAGS, code),
        (code) => !TAGGED.test(at(code)),
      ),
    ).toEqual([]);
    const [first, last] = TAGS[0];
    const inFlag: string[] = [];
    for (let code = first; code <= last; code += 1) {
      if (holds(FLAG_TAGS, code) !== TAGGED.test(flag(FLAG_TAGS_MIN, code))) {
        inFlag.push(`U+${code.toString(16).toUpperCase()}`);
      }
    }
    expect(inFlag).toEqual([]);
  });

  test('rule 4: a flag holds from FLAG_TAGS_MIN to FLAG_TAGS_MAX tags', () => {
    for (let tags = 0; tags <= FLAG_TAGS_MAX + 2; tags += 1) {
      expect([tags, TAGGED.test(flag(tags))]).toEqual([
        tags,
        tags >= FLAG_TAGS_MIN && tags <= FLAG_TAGS_MAX,
      ]);
    }
  });

  test('the white space that the cloud trims is White_Space, and all of it shows nothing', () => {
    expect(
      mismatches(
        (code) => holds(WHITE_SPACE, code),
        (code) => /\p{White_Space}/u.test(at(code)),
      ),
    ).toEqual([]);
    expect(
      mismatches(
        (code) => holds(WHITE_SPACE, code) && !holds(BLANK, code),
        () => false,
      ),
    ).toEqual([]);
  });

  test('each line break and separator is one of the characters that no name holds', () => {
    expect(
      mismatches(
        (code) => holds(BREAKS, code) && !holds(REFUSED, code),
        () => false,
      ),
    ).toEqual([]);
  });
});

describe('typed: a name as a field keeps it', () => {
  test('drops each character that no name holds, and keeps every other', () => {
    expect(
      mismatches(
        (code) => typed(`a${at(code)}b`) === 'ab',
        (code) => holds(REFUSED, code),
      ),
    ).toEqual([]);
  });

  test('drops a line break rather than showing it as a space, as a browser’s text field does', () => {
    expect(typed('Linh\r\nAn')).toBe('LinhAn');
    expect(typed('Nh\u00e0\u2069\u202e x')).toBe('Nh\u00e0 x');
  });

  test('keeps what the other rules refuse, for the field’s check to explain', () => {
    const stray = `Bi${at(0xfe0f)}${at(0xfe0f)}${at(0xe0041)}`;
    expect(typed(stray)).toBe(stray);
    expect(typed('\u200b')).toBe('\u200b');
  });
});

describe('typed: a lone surrogate', () => {
  test('becomes U+FFFD, as Web IDL makes a string one that UTF-8 can encode', () => {
    const lone = (code: number) => String.fromCharCode(code);
    expect(typed(`a${lone(0xd800)}b${lone(0xdfff)}`)).toBe('a\ufffdb\ufffd');
    expect(typed(`${lone(0xdbff)}${lone(0xdbff)}`)).toBe('\ufffd\ufffd');
    // A pair is one character, and stays.
    expect(typed('a🏠b')).toBe('a🏠b');
  });
});

describe('holdsStrays: a name with what only a paste brings', () => {
  test.each([
    ['Linh', false],
    ['', false],
    ['\u200b', false],
    [`${at(0xfe0f)}Bi`, true],
    [`Bi${at(0xfe0f)}`, false],
    [`Bi${at(0xfe0f)}${at(0xfe0e)}`, true],
    [`Bi${at(0xe0041)}`, true],
    [`Bi${flag(5)}`, false],
    [`Bi${flag(5)}${at(0xfe0f)}`, false],
    [`Bi${flag(2)}`, true],
  ])('%j: %p', (name, strays) => {
    expect(holdsStrays(name)).toBe(strays);
  });

  test('is a name that rule 3 or rule 4 refuses, whatever it holds', () => {
    for (const name of mixed()) {
      const refused = !SELECTED.test(name) || !TAGGED.test(name);
      if (holdsStrays(name) !== refused) throw new Error(`differs: ${JSON.stringify(name)}`);
    }
  });
});

describe('refusedForStrays: the strays are the fault that a field names', () => {
  test.each([
    ['Linh', false],
    ['', false],
    [`${at(0xfe0f)}Bi`, true],
    [`Bi${at(0xe0041)}`, true],
    // Accepted without the strays, at the most that a name holds.
    [`${'B'.repeat(NAME_MAX)}${at(0xe0041)}`, true],
    [`${at(0xfe0f)}${'B'.repeat(NAME_MAX)}`, true],
    // Too long without them too, or blank: that fault is the one to mend.
    [`${'B'.repeat(NAME_MAX + 1)}${at(0xe0041)}`, false],
    [`${at(0xfe0f)}${'B'.repeat(NAME_MAX + 1)}`, false],
    [`${at(0xfe0f)}`, false],
    [`${at(0xe0041)}\u200b`, false],
  ])('%j: %p', (name, refused) => {
    expect(refusedForStrays(name)).toBe(refused);
  });
});

describe('trimmed: a name as the cloud keeps it', () => {
  test.each([
    ['Linh', 'Linh'],
    [' Linh An\u3000', 'Linh An'],
    [`\u00a0${at(0xfe0f)} Bi`, 'Bi'],
    [`Bi ${at(0xfe0f)}`, `Bi ${at(0xfe0f)}`],
    ['\u200bBi', '\u200bBi'],
    ['   ', ''],
  ])('%j is kept as %j', (given, kept) => {
    expect(trimmed(given)).toBe(kept);
  });

  test('drops white space at each end, and selectors at its start only', () => {
    expect(
      mismatches(
        (code) => trimmed(`${at(code)}a${at(code)}`) === 'a',
        (code) => holds(WHITE_SPACE, code),
      ),
    ).toEqual([]);
    expect(
      mismatches(
        (code) => trimmed(`${at(code)}a`) === 'a',
        (code) => holds(WHITE_SPACE, code) || holds(SELECTORS, code),
      ),
    ).toEqual([]);
  });
});

describe('cleaned: the name that the simulated cloud starts an account with', () => {
  test.each([
    ['Linh', 'Linh'],
    ['Linh\r\nAn', 'Linh An'],
    ['Nh\u00e0\u2069\u202e x', 'Nh\u00e0 x'],
    [`${at(0xfe0f)}Bi`, 'Bi'],
    [`Bi${at(0xfe0f)}${at(0xfe0e)}`, `Bi${at(0xfe0f)}`],
    [`Bi${at(0xe0041)}`, 'Bi'],
    [`Bi${flag(5)}`, `Bi${flag(5)}`],
    [`Bi${flag(2)}`, `Bi${at(FLAG)}`],
    [`Bi${flag(8)}`, `Bi${at(FLAG)}`],
    [' Linh ', 'Linh'],
    [` ${at(0xfe0f)}Bi\u3000`, 'Bi'],
    [' \u200b', null],
    ['\u0007', null],
  ])('%j is kept as %j', (given, kept) => {
    expect(cleaned(given)).toBe(kept);
  });

  test('cuts a name to NAME_MAX characters before it shows it, as the cloud does', () => {
    const long = 'a'.repeat(NAME_MAX - 1) + '😀😀';
    expect(cleaned(long)).toBe('a'.repeat(NAME_MAX - 1) + '😀');
    expect(cleaned(`${'\u0007'.repeat(NAME_MAX)}Linh`)).toBeNull();
  });

  test('what it keeps meets $defs/name, whatever it is given', () => {
    for (const given of mixed()) {
      const kept = cleaned(given);
      if (kept !== null && !accepts('name', kept))
        throw new Error(`refused: ${JSON.stringify(kept)}`);
    }
  });
});
