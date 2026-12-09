// SPDX-License-Identifier: MIT
import { useState } from 'react';

/**
 * Whether `read` has succeeded since the screen began to show `subject`, such as a home, or a
 * person of one. A list read since then says what is there now: where it lacks the subject, the
 * page that it made the screen show instead, that the person left the home or the person is gone,
 * stays when a later read fails. Before such a read, a failure cannot tell a subject gone from one
 * that a list read before it lacked, such as a home just joined, and the screen says why.
 *
 * A read that succeeds, or a change written to the cache, changes TanStack Query's
 * `dataUpdatedAt`, which a failed read leaves (@tanstack/query-core 5.105.3, `successState`);
 * `isFetchedAfterMount` counts failed reads too. Any change counts, not only a later time, so
 * that a phone's clock set back between the two reads still tells. The state follows `subject`
 * as the screen renders, as React adjusts state that follows a prop (react.dev, You Might Not
 * Need an Effect, "Adjusting some state when a prop changes").
 */
export function useReadSinceShown(
  read: { dataUpdatedAt: number },
  subject: string | undefined,
): boolean {
  const [shown, setShown] = useState({ subject, at: read.dataUpdatedAt });
  if (shown.subject !== subject) {
    setShown({ subject, at: read.dataUpdatedAt });
    return false;
  }
  return read.dataUpdatedAt !== shown.at;
}
