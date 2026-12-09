// SPDX-License-Identifier: MIT
import { useState } from 'react';

/**
 * Why a read that has nothing to show failed, kept while Try again reads it again, so that the
 * part that says why stays, with its button busy, until the read ends. TanStack Query forgets
 * the error as such a read starts: with no data, `fetchState` makes the query `pending` again,
 * its error `null` (@tanstack/query-core 5.105.3, `query.ts`), and the part would vanish for as
 * long as the read and its retries last, a screen reader's focus with its button. Nothing once
 * the read has data: a later failure is `Outdated`'s.
 *
 * The error kept is of the read that the component holds: a component that reads another for
 * other props, such as another home's, is given a `key`, so that it starts again with none.
 */
export function useLoadingError(read: { data: unknown; error: Error | null }): Error | undefined {
  const [kept, keep] = useState<Error | undefined>(undefined);
  const error = read.data !== undefined ? undefined : (read.error ?? kept);
  // Kept as React keeps what a render needs of the last one (react.dev, "useState: Storing
  // information from previous renders").
  if (error !== kept) keep(error);
  return error;
}
