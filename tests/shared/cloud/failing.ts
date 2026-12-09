// SPDX-License-Identifier: MIT
// A way to the cloud that cannot serve some reads while told so, and counts them: for a screen
// whose reads fail once it has shown what an earlier read gave.
import type { QueryClient } from '@tanstack/react-query';
import { act } from '@testing-library/react-native';

import type { CloudRequest, CloudResponse, Transport } from '@/src/shared/cloud';
import { newQueryClient } from '@/src/shared/queries';

/** The cloud's answer when it cannot serve. */
export const UNSERVED: CloudResponse = { status: 503, headers: {}, body: new Uint8Array() };

/** What a screen says of a read that failed with `UNSERVED`. */
export const CANNOT_SERVE = 'The cloud cannot serve just now. Try again later.';

/** What a screen says above what it shows when a read in the background failed. */
export const OUTDATED = 'This page may be out of date.';

/** The reads a test fails, by the path they read. */
export const READS = {
  account: /\/account$/,
  homes: /\/homes$/,
  members: /\/members$/,
  invitations: /\/invitations$/,
  devices: /\/devices$/,
};

export type Read = keyof typeof READS;

/**
 * `cloud`, which cannot serve the reads named in `down` while they are there, and counts every
 * read by what it reads. The reads named in `held` wait for `release`, so that a test sees the
 * screen while they are under way.
 */
export function failing(cloud: Transport) {
  const down = new Set<Read>();
  const held = new Set<Read>();
  const waiting: (() => void)[] = [];
  const sent: CloudRequest[] = [];
  const answer = (request: CloudRequest, path: string): Promise<CloudResponse> => {
    for (const read of down) {
      if (READS[read].test(path)) return Promise.resolve(UNSERVED);
    }
    return cloud.send(request);
  };
  const transport: Transport = {
    send: (request) => {
      if (request.method !== 'GET') return cloud.send(request);
      sent.push(request);
      const path = request.target.split('?')[0];
      if ([...held].some((read) => READS[read].test(path))) {
        return new Promise((resolve) => waiting.push(() => resolve(answer(request, path))));
      }
      return answer(request, path);
    },
  };
  /** How many times `read` was sent. */
  const reads = (read: Read) =>
    sent.filter((request) => READS[read].test(request.target.split('?')[0])).length;
  /** Holds no read any more, and answers those held as `down` says now; the screen hears how. */
  const release = async () => {
    held.clear();
    await act(async () => {
      for (const go of waiting.splice(0)) go();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  };
  /** How many reads are held. */
  const holding = () => waiting.length;
  return { down, held, holding, reads, release, transport };
}

/** A cache that tries no read again and holds nothing fresh: each read that fails shows at once. */
export function untried(): QueryClient {
  return newQueryClient({ retries: 0, stale_time: 0 });
}

/**
 * The screen's reads are read again in the background, as when the app comes to the front, and
 * the screen hears how they went: TanStack Query tells it in a timer of its own.
 */
export async function readAgain(queries: QueryClient) {
  await act(async () => {
    await queries.invalidateQueries();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/** The screen hears what the cache last did, which TanStack Query tells it in a timer of its own. */
export async function heard() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}
