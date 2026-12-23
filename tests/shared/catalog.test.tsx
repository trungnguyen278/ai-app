// SPDX-License-Identifier: MIT
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import {
  Catalog,
  CatalogProvider,
  type Catalogs,
  languageChain,
  type OnFailure,
  type TimeZone,
  useText,
} from '@/src/shared/catalog';

// ai-platform's example catalogs: plurals, numbers, and Vietnamese forms of address.
const EXAMPLES = join(__dirname, '..', '..', 'platform', 'catalogs', 'examples');
const example = (tag: string) => JSON.parse(readFileSync(join(EXAMPLES, `${tag}.json`), 'utf8'));

// What the default bidi isolation puts around placeholders.
const plain = (text: string) => text.replace(/[\u2066-\u2069]/g, '');

// A reader in UTC, as the tests' host is (jest.config.js).
const utc: TimeZone = () => 'UTC';

// The strings that ai-platform's example messages give, in the working group's test format,
// whose `params` a message without values leaves out.
interface ExampleTest {
  description: string;
  locale: string;
  src: string;
  params?: { name: string; type?: 'datetime'; value: unknown }[];
  bidiIsolation: 'default' | 'none';
  exp: string;
}
const EXAMPLE_TESTS: ExampleTest[] = JSON.parse(
  readFileSync(join(EXAMPLES, '..', 'example-tests.json'), 'utf8'),
).tests;
// RFC 9557's form of an instant in a zone, as the examples give a date or a time (section 3.4).
const IN_ZONE = /^(.+(?:Z|[+-]\d{2}:\d{2}))\[([^\]]+)\]$/;

describe('languageChain', () => {
  test.each([
    [
      ['vi-VN', 'en-US'],
      ['en', 'vi'],
      ['vi', 'en'],
    ],
    [['pt-BR'], ['en', 'pt'], ['pt', 'en']],
    [['pt-BR'], ['en', 'pt-BR', 'pt'], ['pt-BR', 'en']],
    [['zh-Hant-TW'], ['en', 'zh-Hant'], ['zh-Hant', 'en']],
    [
      ['fr-FR', 'VI'],
      ['en', 'vi'],
      ['vi', 'en'],
    ],
    [
      ['en-GB', 'vi'],
      ['en', 'vi'],
      ['en', 'vi'],
    ],
    [[], ['en', 'vi'], ['en']],
  ])('%j among %j gives %j', (preferred, available, chain) => {
    expect(languageChain(preferred, available)).toEqual(chain);
  });
});

describe('Catalog', () => {
  const catalogs: Catalogs = { en: example('en'), vi: example('vi') };
  let failures: Parameters<OnFailure>[];
  const onFailure: OnFailure = (...report) => failures.push(report);

  beforeEach(() => {
    failures = [];
  });

  test('gives the first language that has the message', () => {
    expect(new Catalog(catalogs, ['vi', 'en'], onFailure, utc).text('devices.empty')).toBe(
      'Chưa có thiết bị nào.',
    );
    expect(new Catalog(catalogs, ['en'], onFailure, utc).text('devices.empty')).toBe(
      'No device yet.',
    );
  });

  test('isolates the values it shows, and not those that become data', () => {
    const catalog = new Catalog({ en: { home: "{$name}'s home" } }, ['en'], onFailure, utc);
    const shown = catalog.text('home', { name: 'Linh' });
    expect(shown).not.toBe("Linh's home");
    expect(plain(shown)).toBe("Linh's home");
    expect(catalog.plainText('home', { name: 'Linh' })).toBe("Linh's home");
  });

  test("selects a language's own variants, which English does not need", () => {
    const vi = new Catalog(catalogs, ['vi', 'en'], onFailure, utc);
    expect(vi.text('greeting.hello', { relation: 'elder_male' })).toBe('Chào anh!');
    expect(vi.text('greeting.hello', { relation: 'younger' })).toBe('Chào em!');
    expect(vi.text('greeting.hello', { relation: 'stranger' })).toBe('Chào bạn!');
    expect(
      new Catalog(catalogs, ['en'], onFailure, utc).text('greeting.hello', { relation: 'younger' }),
    ).toBe('Hello!');
  });

  test("formats plurals and numbers by each language's rules", () => {
    const en = new Catalog(catalogs, ['en'], onFailure, utc);
    expect(plain(en.text('devices.count', { count: 1 }))).toBe('1 device');
    expect(plain(en.text('devices.count', { count: 1000 }))).toBe('1,000 devices');
    const vi = new Catalog(catalogs, ['vi', 'en'], onFailure, utc);
    expect(plain(vi.text('devices.count', { count: 1000 }))).toBe('1.000 thiết bị');
    expect(failures).toEqual([]);
  });

  describe("formats dates by the phone's own conventions for the language", () => {
    const until: Catalogs = {
      en: { until: 'Until {$time :date fields=month-day length=long} at {$time :time}' },
    };
    const time = new Date('2026-11-06T08:10:00Z');

    test.each([
      [['en-GB'], /^Until 6 November at 08:10$/],
      [['en-US'], /^Until November 6 at 8:10\sAM$/],
      [['vi-VN', 'en-GB'], /^Until 6 November at 08:10$/],
      // A tag that Intl refuses would fail every format: the language's own conventions stand in.
      [['en-GB-x'], /^Until November 6 at 8:10\sAM$/],
    ])('%j', (preferred, expected) => {
      expect(new Catalog(until, preferred, onFailure, utc).plainText('until', { time })).toMatch(
        expected,
      );
      expect(failures).toEqual([]);
    });
  });

  test("shows an instant in the reader's zone, as it is when the text is made", () => {
    const expires: Catalogs = {
      en: { expires: 'Expires {$time :date length=long} at {$time :time}' },
    };
    let zone: string | undefined = 'Asia/Ho_Chi_Minh';
    const catalog = new Catalog(expires, ['en-US'], onFailure, () => zone);
    const time = new Date('2026-12-17T20:35:00Z');
    expect(catalog.plainText('expires', { time })).toMatch(
      /^Expires December 18, 2026 at 3:35\sAM$/,
    );
    zone = 'America/Los_Angeles';
    expect(catalog.plainText('expires', { time })).toMatch(
      /^Expires December 17, 2026 at 12:35\sPM$/,
    );
    // None is the host's own, UTC here.
    zone = undefined;
    expect(catalog.plainText('expires', { time })).toMatch(
      /^Expires December 17, 2026 at 8:35\sPM$/,
    );
    expect(failures).toEqual([]);
  });

  test('falls back along the languages to English when a message is missing', () => {
    const partial: Catalogs = { en: catalogs.en, vi: {} };
    expect(new Catalog(partial, ['vi', 'en'], onFailure, utc).text('devices.empty')).toBe(
      'No device yet.',
    );
    expect(failures).toEqual([]);
  });

  test('falls back, and reports only the ID and language, when a message fails', () => {
    const broken: Catalogs = {
      en: catalogs.en,
      vi: { 'devices.empty': '{$missing :number}', 'greeting.hello': '{{unclosed' },
    };
    const catalog = new Catalog(broken, ['vi', 'en'], onFailure, utc);
    expect(catalog.text('devices.empty', { secret: 'p4ss' })).toBe('No device yet.');
    expect(catalog.text('greeting.hello', { relation: 'younger' })).toBe('Hello!');
    expect(failures).toEqual([
      ['devices.empty', 'vi'],
      ['greeting.hello', 'vi'],
    ]);
  });

  test('gives the ID when no language has the message', () => {
    expect(new Catalog(catalogs, ['vi', 'en'], onFailure, utc).text('no.such')).toBe('no.such');
  });
});

describe("the strings of ai-platform's example messages", () => {
  /** A test's values, each date or time an instant in its zone, as the app gives one. */
  function given(params: ExampleTest['params'] = []): {
    values: Record<string, unknown>;
    zone?: string;
  } {
    const values: Record<string, unknown> = {};
    let zone: string | undefined;
    for (const { name, type, value } of params) {
      if (type !== 'datetime') {
        values[name] = value;
        continue;
      }
      const parts = IN_ZONE.exec(String(value));
      // A floating value, with neither an offset nor a zone, is one the app has none of yet.
      if (parts === null) throw new Error(`${name}: not an instant in a zone`);
      values[name] = new Date(parts[1]);
      zone = parts[2];
    }
    return { values, zone };
  }

  test('are there, with dates among them', () => {
    expect(EXAMPLE_TESTS.length).toBeGreaterThan(0);
    const dated = (each: ExampleTest) => each.params?.some(({ type }) => type === 'datetime');
    expect(EXAMPLE_TESTS.some(dated)).toBe(true);
    expect(EXAMPLE_TESTS.every(dated)).toBe(false);
  });

  test.each(EXAMPLE_TESTS.map((each) => [each.description, each.locale, each.bidiIsolation, each]))(
    '%s in %s, isolation %s',
    (_id, _locale, _isolation, { description, locale, src, params, bidiIsolation, exp }) => {
      const failures: string[] = [];
      const { values, zone } = given(params);
      const catalog = new Catalog(
        { [locale]: { [description]: src } },
        [locale],
        (id) => failures.push(id),
        () => zone,
      );
      const text =
        bidiIsolation === 'default'
          ? catalog.text(description, values)
          : catalog.plainText(description, values);
      expect(text).toBe(exp);
      expect(failures).toEqual([]);
    },
  );
});

describe('useText', () => {
  function Greeting() {
    const text = useText();
    return <Text>{text('greeting.hello', { relation: 'elder_female' })}</Text>;
  }

  test("gives the provider's texts", async () => {
    const catalog = new Catalog(
      { en: example('en'), vi: example('vi') },
      ['vi', 'en'],
      () => {},
      utc,
    );
    await render(
      <CatalogProvider catalog={catalog}>
        <Greeting />
      </CatalogProvider>,
    );
    expect(screen.getByText('Chào chị!')).toBeOnTheScreen();
  });

  test('needs a provider', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await expect(render(<Greeting />)).rejects.toThrow('useText needs a CatalogProvider');
  });
});
