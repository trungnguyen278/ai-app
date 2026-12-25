// SPDX-License-Identifier: MIT
import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { useWaits } from '@/src/account';
import { useText } from '@/src/shared/catalog';
import { secondsLeft, waitMessage, type Relayed, type RelayWait } from '@/src/shared/cloud';
import { Notice } from '@/src/shared/design';

/**
 * The wait for `request` on the device `deviceId` while it runs, after a request refused past a
 * rate (the app API 1.22, How often a device is asked), from the session's waits, which outlive
 * the page; undefined once it has passed, when the request is offered again, and the component
 * renders again then. Whether a wait has passed is decided as the component mounts, as Android's
 * lock screen reads its lockout's deadline as its view attaches (AOSP SystemUI,
 * KeyguardAbsKeyInputViewController's onViewAttached, branch main, read 2026-12-25): a page opened
 * after a wait shows none, not even for its first frame. A component shows one device: another
 * device is another component, by its key or its route.
 */
export function useWait(deviceId: string, request: Relayed): RelayWait | undefined {
  const waits = useWaits();
  const wait = useSyncExternalStore(waits.subscribe, () => waits.on(deviceId, request));
  const [passed, setPassed] = useState<RelayWait | undefined>(() =>
    wait !== undefined && wait.until <= Date.now() ? wait : undefined,
  );
  useEffect(() => {
    if (wait === undefined) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Never longer than the cloud asked for, as what the notice says (`secondsLeft`): `until` is
    // the phone's clock, which may be set back meanwhile. iOS fires a timer by that clock too
    // (React Native 0.88.2, RCTTiming's targets are NSDates), so one set before the clock went
    // back would wait as much longer: the timer is set again as the app comes back to the front,
    // as it does from the settings where the clock is set.
    const set = () => {
      clearTimeout(timer);
      const left = Math.min(wait.seconds * 1000, wait.until - Date.now());
      timer = setTimeout(() => setPassed(wait), Math.max(0, left));
    };
    set();
    const watching = AppState.addEventListener('change', (state) => {
      if (state === 'active') set();
    });
    return () => {
      watching.remove();
      clearTimeout(timer);
    };
  }, [wait]);
  return wait === passed ? undefined : wait;
}

/**
 * A request refused past a rate, while its wait runs: that too many requests came in a short time,
 * naming no one, since one refusal serves the person's rate and the device's alike, and when to try
 * again (the app API 1.22, How often a device is asked). It is an alert, which screen readers say
 * once, as it shows, with the wait left then, rounded up, as Android's lock screen says "Try again
 * in %2$d seconds." with the wait that it imposes (AOSP, SystemUI's
 * kg_too_many_failed_pin_attempts_dialog_message, branch main, read 2026-12-25): as the refusal
 * gave it, on the page that met it, and what is left of it on a page opened again meanwhile. It
 * does not count down, which a screen reader would say again each second; it goes once the wait
 * has passed, and the request is offered again. `silent` where another screen says the same
 * refusal as the notice shows, such as the call screen over the Drop In page: decided as the notice
 * shows, so that it says nothing either once that screen has gone, when its count would be stale.
 */
export function WaitNotice({ wait, silent = false }: { wait: RelayWait; silent?: boolean }) {
  return <Said key={wait.until} wait={wait} silent={silent} />;
}

function Said({ wait, silent }: { wait: RelayWait; silent: boolean }) {
  const text = useText();
  const [seconds] = useState(() => secondsLeft(wait, Date.now()));
  const [unsaid] = useState(silent);
  const { id, count } = waitMessage(seconds);
  return (
    <Notice role="alert" ink="danger" silent={unsaid}>
      {text(id, { count })}
    </Notice>
  );
}
