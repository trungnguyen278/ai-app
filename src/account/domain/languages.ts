// SPDX-License-Identifier: MIT
// The person's languages, most preferred first (the app API, The account; ai-platform's ADR-0002).
import { CATALOGS, knownLanguage } from '@/src/shared/catalog';
import { accepts } from '@/src/shared/protocols';

/** What the person may add to `chosen`: the catalogs' languages that no tag there is of, while
 *  the list takes one more. */
export function addable(chosen: readonly string[]): string[] {
  const had = new Set(chosen.map(knownLanguage));
  return Object.keys(CATALOGS).filter(
    (tag) => !had.has(tag) && accepts('languages', [...chosen, tag]),
  );
}

/** `chosen` with its language at `index` one place nearer the most preferred. */
export function movedUp(chosen: readonly string[], index: number): string[] {
  const moved = [...chosen];
  moved.splice(index - 1, 0, ...moved.splice(index, 1));
  return moved;
}
