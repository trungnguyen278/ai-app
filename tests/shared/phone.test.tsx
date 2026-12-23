// SPDX-License-Identifier: MIT
import { phoneCatalog } from '@/src/shared/catalog';

// Jest lets a mock's factory reach only variables named mock….
const mockLocales = jest.fn();
const mockCalendars = jest.fn();
jest.mock('expo-localization', () => ({
  getLocales: () => mockLocales(),
  getCalendars: () => mockCalendars(),
}));

beforeEach(() => {
  mockLocales.mockReturnValue([{ languageTag: 'en-US' }]);
  mockCalendars.mockReturnValue([{ timeZone: 'UTC' }]);
});

test.each([
  [['vi-VN', 'en-US'], ['vi', 'en'], 'Nhà của bạn'],
  [['fr-FR'], ['en'], 'Your homes'],
])("follows the phone's languages %j", (tags, languages, text) => {
  mockLocales.mockReturnValue(tags.map((languageTag) => ({ languageTag })));
  const catalog = phoneCatalog();
  expect(catalog.languages).toEqual(languages);
  expect(catalog.text('homes.title')).toBe(text);
});

describe("shows an instant in the phone's time zone", () => {
  const time = new Date('2026-12-17T20:35:00Z');
  const expires = () => phoneCatalog().plainText('homes.invitation.expires', { time });

  test('as it is when the text is made', () => {
    const catalog = phoneCatalog();
    mockCalendars.mockReturnValue([{ timeZone: 'Asia/Ho_Chi_Minh' }]);
    expect(catalog.plainText('homes.invitation.expires', { time })).toMatch(
      /^Expires December 18 at 3:35\sAM$/,
    );
    mockCalendars.mockReturnValue([{ timeZone: 'America/Los_Angeles' }]);
    expect(catalog.plainText('homes.invitation.expires', { time })).toMatch(
      /^Expires December 17 at 12:35\sPM$/,
    );
  });

  // expo-localization's own example of a zone is 'GMT+1', which Intl refuses: the host's stands
  // in, UTC in the tests (jest.config.js), as it does for a phone that gives none.
  test.each([[[{ timeZone: 'GMT+1' }]], [[{ timeZone: null }]], [[]]])(
    "in the host's when the phone gives none that Intl takes: %j",
    (calendars) => {
      mockCalendars.mockReturnValue(calendars);
      expect(expires()).toMatch(/^Expires December 17 at 8:35\sPM$/);
    },
  );
});
