// SPDX-License-Identifier: MIT
import { useEffect, useState } from 'react';

import { useText } from '@/src/shared/catalog';
import { waitMessage, type RelayWait } from '@/src/shared/cloud';
import { Notice } from '@/src/shared/design';

/**
 * Whether `wait`, after a request refused past a rate, still runs: the component renders again as
 * it ends, when the request is offered again (the app API 1.22, How often a device is asked). A
 * wait that has passed already, as one kept while its page was away, ends at once.
 */
export function useWaiting(wait: RelayWait | undefined): boolean {
  const [passed, setPassed] = useState<RelayWait>();
  useEffect(() => {
    if (wait === undefined) return;
    const timer = setTimeout(() => setPassed(wait), Math.max(0, wait.until - Date.now()));
    return () => clearTimeout(timer);
  }, [wait]);
  return wait !== undefined && passed !== wait;
}

/**
 * A request refused past a rate, while its wait runs: that too many requests came in a short time,
 * naming no one, since one refusal serves the person's rate and the device's alike, and when to try
 * again, as the cloud said it (the app API 1.22, How often a device is asked). It is an alert, which
 * screen readers say once, with the wait as the refusal gave it, as Android's lock screen dialog says
 * "Try again in %2$d seconds." with the wait that it imposes (AOSP, SystemUI's
 * kg_too_many_failed_pin_attempts_dialog_message, branch main, read 2026-12-25); it goes once the
 * wait has passed, and the request is offered again.
 */
export function WaitNotice({ wait }: { wait: RelayWait }) {
  const text = useText();
  const { id, count } = waitMessage(wait.seconds);
  return (
    <Notice role="alert" ink="danger">
      {text(id, { count })}
    </Notice>
  );
}
