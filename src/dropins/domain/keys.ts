// SPDX-License-Identifier: MIT
// The Drop Ins' queries, by resource (ADR-0004, decision 5): under their home's, so that a person
// who leaves the home drops them with it.

/** The records of a home's Drop Ins, in pages. */
export function dropInsOf(homeId: string) {
  return ['homes', homeId, 'drop-ins'] as const;
}
