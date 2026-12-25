// SPDX-License-Identifier: MIT
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useWaits } from '@/src/account';
import { useText } from '@/src/shared/catalog';
import {
  asksToWait,
  failureMessage,
  Refused,
  relayWait,
  type ProblemCode,
} from '@/src/shared/cloud';
import { haptic, Notice, SPACE, Switch, Text } from '@/src/shared/design';
import { askLock } from '@/src/shared/lock';
import type { App } from '@/src/shared/protocols';
import { useOffline } from '@/src/shared/queries';

import { late, unknownOutcome, type Outcome } from '../domain/later';
import { useConfigureDropIn } from '../services/devices';
import { useWait, WaitNotice } from './wait';

type Translate = ReturnType<typeof useText>;

/**
 * The device's Drop In, among the device's settings, as Alexa's app keeps a device's Drop In in
 * its settings, which a device that takes none does not show (ai-app ADR-0010): its setting,
 * which the owner and the members turn on, right after the phone's own lock, and off (the app
 * API 1.18, Dropping in: Its setting), and whether the device allows its `privacy`
 * class, without which no one drops in, even with the setting on. The cloud relays a change to
 * the device at once: it is changed while the device is online. Turned on past a rate, it says
 * when to ask again, and is offered again only then, even on the page opened again meanwhile;
 * turning it off is never refused so, and stays offered (the app API 1.22, How often a device is
 * asked).
 */
export function DropIn({
  home,
  device,
  name,
  onLater,
}: {
  home: App.Home;
  device: App.Device;
  name: string;
  /** A change's outcome may come later, as the device reports it: the page reads it a while. */
  onLater?: (outcome: Outcome) => void;
}) {
  const text = useText();
  const offline = useOffline();
  const request = useConfigureDropIn(home.id, device.id);
  const [locking, setLocking] = useState(false);
  const waits = useWaits();
  const wait = useWait(device.id, 'dropInOn');
  const waiting = wait !== undefined;
  const { drop_in: dropIn } = device;
  // A refusal that took the setting away, such as the service's switch turned off, still says so.
  if (dropIn === undefined && !request.isError) return null;
  const pending = request.isPending ? request.variables : undefined;

  async function change(on: boolean) {
    if (on) {
      setLocking(true);
      const passed = await askLock({
        reason: text('devices.drop_in.lock', { name }),
        cancel: text('devices.device.cancel'),
      });
      setLocking(false);
      if (!passed) return;
    }
    request.mutate(on, {
      onSuccess: () => haptic('success'),
      onError: (error) => {
        haptic('error');
        const refused = relayWait(error, Date.now());
        if (refused !== undefined) waits.hold(device.id, 'dropInOn', refused);
        if (unknownOutcome(error)) onLater?.({ kind: 'unanswered' });
      },
    });
  }

  return (
    <View testID="drop-in" style={styles.section}>
      <Text variant="heading">{text('devices.drop_in.title')}</Text>
      {dropIn !== undefined && (
        <Switch
          testID="drop-in-setting"
          label={text('devices.drop_in.switch')}
          detail={text('devices.drop_in.detail', { name })}
          value={pending ?? dropIn.on}
          onChange={(on) => {
            void change(on);
          }}
          // Only turning it on waits: turning it off is never refused for a rate.
          disabled={offline || locking || !device.connected || (waiting && !dropIn.on)}
          busy={pending !== undefined}
        />
      )}
      {wait !== undefined && <WaitNotice wait={wait} />}
      {dropIn?.allowed === false && (
        <Text variant="caption" ink="textMuted">
          {text('devices.drop_in.not_allowed', { name })}
        </Text>
      )}
      {request.isError && !asksToWait(request.error) && (
        <Notice role="alert" ink="danger">
          {refusal(text, request.error, name)}
        </Notice>
      )}
      {dropIn !== undefined && !device.connected && (
        <Text variant="caption" ink="textMuted">
          {text('devices.drop_in.offline')}
        </Text>
      )}
    </View>
  );
}

/** The refusals of a change that the page names: the device's, and the cloud's for it. */
const REFUSALS: readonly ProblemCode[] = ['drop_in_unavailable', 'device_not_connected'];

/** What the page says of `error`, which a change of the setting met. */
function refusal(text: Translate, error: Error, name: string): string {
  if (error instanceof Refused) {
    const code = REFUSALS.find((each) => error.is(each));
    if (code !== undefined) return text(`devices.drop_in.refused.${code}`, { name });
    if (error.is('role_required')) return text('devices.device.not_allowed');
  }
  // Whatever came instead of the device's answer, the page follows the device, and says so.
  if (late(error)) return text('devices.drop_in.refused.timeout', { name });
  if (unknownOutcome(error)) return text('devices.drop_in.refused.unanswered', { name });
  return text(failureMessage(error));
}

const styles = StyleSheet.create({
  section: { gap: SPACE.md },
});
