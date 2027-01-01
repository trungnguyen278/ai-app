// SPDX-License-Identifier: MIT
import { languageFor } from './catalog';
import { useText } from './CatalogProvider';
import { CATALOGS } from './locales';

/** The language of the catalogs that `tag` is of, such as `vi` for `vi-VN`. */
export function knownLanguage(tag: string): string | undefined {
  return languageFor(tag, Object.keys(CATALOGS));
}

/**
 * How the app names a language, in the reader's: as the catalogs do, since Hermes has no
 * `Intl.DisplayNames` (ADR-0008), with the tag beside it when the tag says more, such as a
 * region; a language that they do not have, by its tag alone.
 */
export function useLanguageName(): (tag: string) => string {
  const text = useText();
  return (tag) => {
    const known = knownLanguage(tag);
    if (known === undefined) return tag;
    const language = text(`languages.${known}`);
    return known === tag ? language : text('languages.tagged', { language, tag });
  };
}
