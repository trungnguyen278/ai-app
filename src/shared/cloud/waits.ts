// SPDX-License-Identifier: MIT
// The waits that the cloud asked for, after requests that it relays to a device refused past a
// rate (the app API 1.22, How often a device is asked), kept in memory while the app runs and the
// session lasts: a page left and opened again within one still waits, as Android keeps a person's
// lockout deadline outside the lock screen, by user, and reads it as the screen's view attaches
// (AOSP frameworks/base, branch main, read 2026-12-25: LockPatternUtils' setLockoutAttemptDeadline
// and getLockoutAttemptDeadline, KeyguardAbsKeyInputViewController's onViewAttached). Android
// keeps that deadline in memory too (`mLockoutDeadlines`, on `SystemClock.elapsedRealtime()`).
// Across a restart here, the cloud's rate holds a wait: the app stopped and opened again within
// one offers the request, and the cloud refuses it again with what is left, reaching no device.
import type { RelayWait } from './failures';

/**
 * What a wait holds back on a device, each as one part of the app makes it: set-up's opening
 * (`:openSetup`); its updates, whose requests (`:installUpdate`, `:cancelUpdate` and
 * `:configureUpdates`) one section makes together; turning its Drop In on (`:configureDropIn`,
 * which turning it off never meets); and a Drop In's start.
 */
export type Relayed = 'openSetup' | 'updates' | 'dropInOn' | 'startDropIn';

/**
 * The latest wait for each request on each device, whether or not it has passed, in memory, for as
 * long as the app runs and the session lasts: the session's end clears them all, with what else
 * the cloud gave for it, so that another person signed in on the phone meets none, and the app's
 * end forgets them, though the session comes back as it starts again. `useSyncExternalStore`
 * reads it.
 */
export class Waits {
  private readonly held = new Map<string, RelayWait>();
  private readonly watchers = new Set<() => void>();

  readonly subscribe = (watcher: () => void): (() => void) => {
    this.watchers.add(watcher);
    return () => {
      this.watchers.delete(watcher);
    };
  };

  /** The latest wait for `request` on `deviceId`; undefined if none was asked for. */
  on(deviceId: string, request: Relayed): RelayWait | undefined {
    return this.held.get(key(deviceId, request));
  }

  /** Keep `wait`, the latest for `request` on `deviceId`, in place of any before it. */
  hold(deviceId: string, request: Relayed, wait: RelayWait): void {
    this.held.set(key(deviceId, request), wait);
    this.tell();
  }

  /** Forget every wait, as the session ends. */
  clear(): void {
    if (this.held.size === 0) return;
    this.held.clear();
    this.tell();
  }

  private tell(): void {
    for (const watcher of [...this.watchers]) watcher();
  }
}

function key(deviceId: string, request: Relayed): string {
  return `${request} ${deviceId}`;
}

/**
 * The seconds left of `wait` at `now`, in milliseconds since 1970, rounded up, as Android's lock
 * screen counts what is left of its lockout (KeyguardAbsKeyInputViewController's
 * handleAttemptLockout, read 2026-12-25): at least 1 while it runs, and never more than the cloud
 * asked for.
 */
export function secondsLeft(wait: RelayWait, now: number): number {
  return Math.min(wait.seconds, Math.max(1, Math.ceil((wait.until - now) / 1000)));
}
