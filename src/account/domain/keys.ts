// SPDX-License-Identifier: MIT
// The account's queries, by resource (ADR-0004, decision 5).

/** The account of the person signed in. */
export const ACCOUNT = ['account'] as const;

/** Where the person is signed in. Apart from the account's key, so that reading the one again
 *  leaves the other. */
export const SESSIONS = ['sessions'] as const;
