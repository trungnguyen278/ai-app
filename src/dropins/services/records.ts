// SPDX-License-Identifier: MIT
// The records of a home's Drop Ins, as screens read and delete them, through the cloud's cache
// (ADR-0004, decision 5; the app API 1.17, Dropping in: The records).
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';

import { useCloud } from '@/src/account';
import { Refused } from '@/src/shared/cloud';

import { dropInsOf } from '../domain/keys';

/**
 * The home's records, the newest first, a page at a time, as Alexa lists its recent calls: all
 * of them for the owner and the admins, and their own for a member, as the cloud answers. The
 * next page is read when the person asks for more.
 */
export function useDropIns(homeId: string) {
  const cloud = useCloud();
  return useInfiniteQuery({
    queryKey: dropInsOf(homeId),
    queryFn: ({ pageParam }) => cloud.dropIns(homeId, { pageToken: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.next_page_token || undefined,
  });
}

/**
 * Delete a record, for the owner alone (PRIV-4): one under way ends first. One deleted meanwhile
 * is gone, which is what deleting wants, though the cloud answers 404. The records are read again
 * either way.
 */
export function useDeleteDropIn(homeId: string) {
  const cloud = useCloud();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: async (dropInId: string) => {
      try {
        await cloud.deleteDropIn(homeId, dropInId);
      } catch (error) {
        if (!(error instanceof Refused && error.status === 404)) throw error;
      }
    },
    onSettled: () => queries.invalidateQueries({ queryKey: dropInsOf(homeId) }),
  });
}
