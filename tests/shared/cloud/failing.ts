// SPDX-License-Identifier: MIT
// A way to the cloud that cannot serve some reads while told so, and counts them: for a screen
// whose reads fail once it has shown what an earlier read gave. And one that refuses some
// requests for the person's role.
import type { QueryClient } from '@tanstack/react-query';
import { act } from '@testing-library/react-native';

import type { CloudRequest, CloudResponse, Transport } from '@/src/shared/cloud';
import { typed } from '@/src/shared/cloud/adapters/simulated/wire';
import { newQueryClient } from '@/src/shared/queries';

/** The cloud's answer when it cannot serve. */
export const UNSERVED: CloudResponse = { status: 503, headers: {}, body: new Uint8Array() };

/** What a screen says of a read that failed with `UNSERVED`. */
export const CANNOT_SERVE = 'The cloud cannot serve just now. Try again later.';

/** What a screen says above what it shows when a read in the background failed. */
export const OUTDATED = 'This page may be out of date.';

/** What a screen says of a request that the person's role does not allow. */
export const ROLE_REFUSED = 'Your role in this home does not allow this.';

/**
 * `cloud`, which refuses the requests that `refused` picks with `403` `role_required`, as a cloud
 * of the app API 1.17 refused a member's requests of a device, which 1.18 allows: the app keeps
 * what it says of one.
 */
export function roleRequired(
  cloud: Transport,
  refused: (request: CloudRequest) => boolean,
): Transport {
  return {
    send: async (request) =>
      refused(request)
        ? typed('role_required', 'this role may not do this').response
        : cloud.send(request),
  };
}

/** The reads a test fails, by the path they read. */
export const READS = {
  account: /\/account$/,
  sessions: /\/sessions$/,
  homes: /\/homes$/,
  members: /\/members$/,
  invitations: /\/invitations$/,
  devices: /\/devices$/,
  dropIns: /\/drop-ins$/,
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
  return { down, held, reads, release, transport };
}

/**
 * `cloud`, whose reads named `read`, a home's devices unless told, are answered as the cloud was
 * when each was sent, and heard only on `deliver` while `keeping`: a read under way that began
 * before a change, such as a device added, a person joined or a device coming online. `kept`
 * counts those not heard yet.
 */
export function sentBefore(
  cloud: Transport,
  { read = 'devices', keeping = true }: { read?: Read; keeping?: boolean } = {},
) {
  const waiting: (() => void)[] = [];
  const state = { keeping, sent: 0 };
  const transport: Transport = {
    send: (request) => {
      if (request.method !== 'GET' || !READS[read].test(request.target.split('?')[0])) {
        return cloud.send(request);
      }
      state.sent += 1;
      const answer = cloud.send(request);
      if (!state.keeping) return answer;
      return new Promise((resolve) => waiting.push(() => resolve(answer)));
    },
  };
  /** Keeps no read any more, and lets those kept be heard. Real timers only. */
  const deliver = async () => {
    state.keeping = false;
    await act(async () => {
      for (const go of waiting.splice(0)) go();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  };
  /** Lets the oldest read kept be heard, as it comes, outside `act`. */
  const hearFirst = () => waiting.shift()?.();
  return { deliver, hearFirst, kept: () => waiting.length, state, transport };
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
