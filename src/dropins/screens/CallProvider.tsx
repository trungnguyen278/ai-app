// SPDX-License-Identifier: MIT
import { useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useState, useSyncExternalStore, type ReactNode } from 'react';

import { useWaits } from '@/src/account';
import { devicesOf } from '@/src/devices';

import { dropInsOf } from '../domain/keys';
import type { Media } from '../ports/media';
import { Calls, type Call } from '../services/call';

interface Held {
  media: Media;
  calls: Calls;
}

const CallContext = createContext<Held | null>(null);

/**
 * The person's Drop In, for every screen under it, through `media`: the app's root gives the one
 * that its cloud's rooms need (`mediaFor`), and a test its own. A Drop In's start and end change
 * the home's records, which are read again then; and a start that the cloud refused has the home's
 * devices read once, as after a refusal of any request relayed to a device, since another person
 * or another phone may have changed what the page shows of it (the app API 1.22). The wait after
 * a start refused past a rate goes among the session's (`useWaits`), which the Drop In page reads.
 */
export function CallProvider({ media, children }: { media: Media; children: ReactNode }) {
  const queries = useQueryClient();
  const waits = useWaits();
  const [held] = useState<Held>(() => ({
    media,
    calls: new Calls(media, waits, {
      recorded: ({ homeId }) => void queries.invalidateQueries({ queryKey: dropInsOf(homeId) }),
      refused: ({ homeId }) => void queries.invalidateQueries({ queryKey: devicesOf(homeId) }),
    }),
  }));
  return <CallContext value={held}>{children}</CallContext>;
}

function useHeld(): Held {
  const held = useContext(CallContext);
  if (held === null) {
    throw new Error('a Drop In needs a CallProvider above it');
  }
  return held;
}

/** The media of the `CallProvider` above. */
export function useMedia(): Media {
  return useHeld().media;
}

/** The Drop Ins of the `CallProvider` above. */
export function useCalls(): Calls {
  return useHeld().calls;
}

/** The person's Drop In, as it is now. */
export function useCall(): Call | null {
  const calls = useCalls();
  return useSyncExternalStore(
    (watcher) => calls.subscribe(watcher),
    () => calls.call,
  );
}
