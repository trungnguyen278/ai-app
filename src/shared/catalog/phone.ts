// SPDX-License-Identifier: MIT
import { getCalendars, getLocales } from 'expo-localization';

import { Catalog } from './catalog';
import { CATALOGS } from './locales';

/**
 * The app's catalog, in the languages the phone prefers (ADR-0002), then English, with the
 * phone's own conventions for dates and numbers, and its time zone, as it is when each text is
 * made: the reader's, who holds the phone (the catalogs' README, Messages).
 */
export function phoneCatalog(): Catalog {
  const preferred = getLocales().map((locale) => locale.languageTag);
  return new Catalog(
    CATALOGS,
    preferred,
    (id, language) => {
      console.warn(`catalog: message ${id} did not format in ${language}`);
    },
    phoneZone,
  );
}

/** The last zone the phone gave, and whether Intl takes it. */
let checked: { zone: string; taken: boolean } | undefined;

/**
 * The phone's time zone, as expo-localization gives it, if Intl takes it: its documentation's
 * own example gives `GMT+1`, which is no IANA name. Otherwise, or if the phone gives none, the
 * host's, which Intl takes when given none.
 */
export function phoneZone(): string | undefined {
  const zone = getCalendars()[0]?.timeZone ?? undefined;
  if (zone === undefined) return undefined;
  if (checked?.zone !== zone) checked = { zone, taken: takes(zone) };
  return checked.taken ? zone : undefined;
}

function takes(zone: string): boolean {
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}
