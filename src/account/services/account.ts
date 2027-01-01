// SPDX-License-Identifier: MIT
// The person's account and their sessions as screens read and change them, through the cloud's
// cache (ADR-0004, decision 5).
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { everyPage, failureMessage, Refused, type Changes } from '@/src/shared/cloud';
import type { App } from '@/src/shared/protocols';

import { useCloud } from '../AccountProvider';
import { ACCOUNT, SESSIONS } from '../domain/keys';

const CHANGE = ['account', 'change'] as const;

/** A change to the account, as the screen that asks shows it. */
export interface AccountChange {
  account: App.Account;
  changes: Changes<App.AccountUpdate>;
}

/**
 * Change the account as the screen shows it: a change made meanwhile, on another phone, is
 * refused (`etag_mismatch`). The account as changed goes into the cache at once, and it is read
 * again either way, since an answer lost may hide a change made.
 *
 * `changing` while any screen's change is under way: the next one waits for it, since both would
 * go with the same ETag, and the second would be refused.
 */
export function useChangeAccount() {
  const cloud = useCloud();
  const queries = useQueryClient();
  const change = useMutation({
    mutationKey: CHANGE,
    mutationFn: ({ account, changes }: AccountChange) => cloud.updateAccount(changes, account.etag),
    // Only where the cache still has this person's: one signed out meanwhile leaves nothing there.
    onSuccess: (account) =>
      queries.setQueryData<App.Account>(ACCOUNT, (was) => (was?.id === account.id ? account : was)),
    onSettled: () => queries.invalidateQueries({ queryKey: ACCOUNT }),
  });
  return { change, changing: useIsMutating({ mutationKey: CHANGE }) > 0 };
}

/** What a screen says of `error`, which refused a change to the account. */
export function changeFailure(error: Error): string {
  return error instanceof Refused && error.stale ? 'account.changed' : failureMessage(error);
}

/** Where the person is signed in, every page of it: the phone in hand may be on any of them. */
export function useSessions() {
  const cloud = useCloud();
  return useQuery({
    queryKey: SESSIONS,
    queryFn: () =>
      everyPage(
        (page) => cloud.sessions(page),
        (page) => page.sessions,
      ),
  });
}

/** One of the person's other sessions, or all of them. */
export type Ending = App.Session | 'others';

/**
 * Sign the person out elsewhere. A session the cloud no longer has is one ended already. What
 * ended leaves the cache at once, and the sessions are read again either way.
 */
export function useEndSessions() {
  const cloud = useCloud();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: async (ending: Ending) => {
      if (ending === 'others') {
        await cloud.endOtherSessions();
        return;
      }
      try {
        await cloud.endSession(ending.id);
      } catch (error) {
        if (!(error instanceof Refused && error.status === 404)) throw error;
      }
    },
    onSuccess: (_, ending) =>
      queries.setQueryData<App.Session[]>(SESSIONS, (sessions) =>
        sessions?.filter((each) => (ending === 'others' ? each.current : each.id !== ending.id)),
      ),
    onSettled: () => queries.invalidateQueries({ queryKey: SESSIONS }),
  });
}
