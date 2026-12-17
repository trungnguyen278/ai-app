// SPDX-License-Identifier: MIT
// The phone offline (ADR-0009): one strip across the app, from the phone's own "no network",
// and nothing pressed meanwhile that only asks the cloud.
import { onlineManager } from '@tanstack/react-query';
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { AppState } from 'react-native';

import { useText } from '@/src/shared/catalog';
import type { OfflineNoticeSettings } from '@/src/shared/config';
import { StripProvider } from '@/src/shared/design';

/** What the strip says of the phone: nothing, that it is offline, or that it is back online. */
export type PhoneNotice = 'none' | 'offline' | 'back';

/**
 * What the strip says of the phone (ADR-0009, decisions 1 and 4), from TanStack Query's
 * `onlineManager`, as `followTheApp` sets it, and from React Native's `AppState`:
 * - that it is offline, once the phone has said that it has no network for `delay` seconds
 *   without a break;
 * - then, once it has a network again, that it is back online, for `back_online` seconds; offline
 *   again meanwhile, nothing, until the delay has passed again;
 * - nothing while the app is in the background, where what the phone says does not count: Android
 *   15 and newer block the network of an app in the background, and expo-network says that the
 *   phone has no network then (its 58.0.6 change log). Back in front, that it is offline once the
 *   delay has passed again, counted from the return, and that it is back online if the strip had
 *   said that it was offline, as Mattermost's banner says "Connection restored"
 *   (`use_connection_banner.ts`, which keeps the state it had shown).
 *
 * Only the background hides it, not iOS's `inactive`, while Control Center, Notification Center
 * or a call covers the app: the strip stays as the phone comes back from Control Center, and a
 * screen reader does not hear it again as the cover goes (decision 5).
 */
export class OfflineNotice {
  private says: PhoneNotice = 'none';
  // Since when the phone has said that it has no network, while it still says so and the app is
  // in front.
  private offlineSince: number | undefined;
  // Whether the strip said that the phone is offline, and not since that it is back online,
  // through the background too.
  private saidOffline = false;
  private away = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly settings: OfflineNoticeSettings) {}

  /** Follows the phone and the app, until what it returns is called. */
  start(): () => void {
    this.away = AppState.currentState === 'background';
    const app = AppState.addEventListener('change', (status) => {
      this.away = status === 'background';
      this.update();
    });
    const stopOnline = onlineManager.subscribe(this.update);
    this.update();
    return () => {
      app.remove();
      stopOnline();
      clearTimeout(this.timer);
    };
  }

  /** What the strip says now. */
  readonly current = (): PhoneNotice => this.says;

  /** Calls `listener` each time what the strip says changes; returns what stops it. */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  private readonly update = (): void => {
    // What the phone says in the background does not count, nor the time spent there.
    if (this.away || onlineManager.isOnline()) this.offlineSince = undefined;
    else this.offlineSince ??= Date.now();
    if (this.away) {
      this.show('none');
    } else if (this.offlineSince === undefined) {
      // Online: "back online" after "offline", kept for its while; else nothing, and no delay.
      if (this.saidOffline) this.show('back', this.settings.back_online * 1000);
      else if (this.says === 'none') this.show('none');
    } else {
      // Offline: the strip once the delay is over, counted from when the phone went offline.
      const left = this.settings.delay * 1000 - (Date.now() - this.offlineSince);
      if (left > 0) this.show('none', left);
      else this.show('offline');
    }
  };

  // Says `says`, until `until` milliseconds have passed, if given: then the strip leaves after
  // "back online", or the delay is over after nothing.
  private show(says: PhoneNotice, until?: number): void {
    clearTimeout(this.timer);
    if (says !== 'none') this.saidOffline = says === 'offline';
    this.timer =
      until === undefined
        ? undefined
        : setTimeout(() => (says === 'back' ? this.show('none') : this.update()), until);
    if (says === this.says) return;
    this.says = says;
    for (const listener of this.listeners) listener();
  }
}

// What the strip says of the phone.
const OfflineContext = createContext<PhoneNotice>('none');

/**
 * Gives every page beneath it the strip that says that the phone is offline, and then that it
 * is back online, in the catalog's words, and whether the phone counts as offline for what it
 * may press (`useOffline`). One for the whole app, at its root, so that screen readers hear each
 * change once (`StripProvider`).
 */
export function OfflineStrip({
  settings,
  children,
}: {
  settings: OfflineNoticeSettings;
  children: ReactNode;
}) {
  const text = useText();
  const [notice] = useState(() => new OfflineNotice(settings));
  useEffect(() => notice.start(), [notice]);
  const says = useSyncExternalStore(notice.subscribe, notice.current, notice.current);
  const strip =
    says === 'none'
      ? undefined
      : text(says === 'offline' ? 'queries.offline' : 'queries.back_online');
  return (
    <OfflineContext value={says}>
      <StripProvider text={strip}>{children}</StripProvider>
    </OfflineContext>
  );
}

/**
 * Whether the strip says that the phone is offline: a button whose only effect is a request to
 * the cloud, such as a change, Refresh or Try again, is disabled meanwhile, and the strip says
 * why (ADR-0009, decision 6).
 */
export function useOffline(): boolean {
  return useContext(OfflineContext) === 'offline';
}

/** What the strip says of the phone, for what steps aside while it shows anything (`Outdated`). */
export function usePhoneNotice(): PhoneNotice {
  return useContext(OfflineContext);
}
