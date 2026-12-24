// SPDX-License-Identifier: MIT
// The people in a home, as the app reads them (the app API, What each role may do): a role it
// does not know counts as a member, a kind it does not know as a profile.

export type KnownRole = 'owner' | 'member';

/** The roles of the app API 1.18: 1.17 also had admin, whom the cloud has made members
 *  (ai-platform ADR-0028), and whom the app reads as one of a later version. */
const ROLES: readonly KnownRole[] = ['owner', 'member'];

/** `role`, or `member` for one of a later version. */
export function roleOf(role: string | undefined): KnownRole {
  return ROLES.find((known) => known === role) ?? 'member';
}

/** Whether `kind` is a person with an account; any other counts as a profile. */
export function hasAccount(kind: string): boolean {
  return kind === 'account';
}
