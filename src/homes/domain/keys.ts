// SPDX-License-Identifier: MIT
// The homes' queries, by resource (ADR-0004, decision 5): a change invalidates what it touched.
import type { QueryFilters } from '@tanstack/react-query';

/** The homes the person is in. */
export const HOMES = ['homes'] as const;

/** The read of the homes alone, without what is read under each home's. */
export const HOMES_READ: QueryFilters = { queryKey: HOMES, exact: true };

/**
 * What a home's own screen reads: the homes, and all that is read under the home's, whichever
 * module reads it (a home's devices are under it too).
 */
export function homeReads(homeId: string): QueryFilters[] {
  return [HOMES_READ, { queryKey: ['homes', homeId] }];
}

/** The people in a home. */
export function membersOf(homeId: string) {
  return ['homes', homeId, 'members'] as const;
}

/** A home's open invitations. */
export function invitationsOf(homeId: string) {
  return ['homes', homeId, 'invitations'] as const;
}

/** What the invitation whose code a person holds shows them before they agree. */
export function previewOf(code: string | null) {
  return ['invitations', code, 'preview'] as const;
}
