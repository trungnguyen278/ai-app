// SPDX-License-Identifier: MIT
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { mayAllowDropIn, mayManage } from '@/src/homes';
import { useText } from '@/src/shared/catalog';
import { failureMessage, Refused, type ProblemCode } from '@/src/shared/cloud';
import { haptic, Notice, SPACE, Switch, Text } from '@/src/shared/design';
import { askLock } from '@/src/shared/lock';
import type { App } from '@/src/shared/protocols';
import { useOffline } from '@/src/shared/queries';

import { late, unknownOutcome, type Outcome } from '../domain/later';
import { useConfigureDropIn } from '../services/devices';

type Translate = ReturnType<typeof useText>;

/**
 * The device's Drop In, among the device's settings, as Alexa's app keeps a device's Drop In in
 * its settings, which a device that takes none does not show (ai-app ADR-0010): its setting,
 * which the owner turns on, right after the phone's own lock, and the owner or an admin turns
 * off (the app API 1.17, Dropping in: Its setting), and whether the device allows its `privacy`
 * class, without which no one drops in, even with the setting on. Others see the same, with no
 * control. The cloud relays a change to the device at once: it is changed while the device is
 * online.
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
  const { drop_in: dropIn } = device;
  // A refusal that took the setting away, such as the service's switch turned off, still says so.
  if (dropIn === undefined && !request.isError) return null;
  const manages = mayManage(home.role);
  const allows = mayAllowDropIn(home.role);
  const changes = dropIn?.on === true ? manages : allows;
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
          disabled={offline || locking || !device.connected || !changes}
          busy={pending !== undefined}
        />
      )}
      {dropIn?.allowed === false && (
        <Text variant="caption" ink="textMuted">
          {text('devices.drop_in.not_allowed', { name })}
        </Text>
      )}
      {request.isError && (
        <Notice role="alert" ink="danger">
          {refusal(text, request.error, name)}
        </Notice>
      )}
      {dropIn?.on === false && manages && !allows ? (
        <Text variant="caption" ink="textMuted">
          {text('devices.drop_in.owner_only')}
        </Text>
      ) : (
        dropIn !== undefined &&
        changes &&
        !device.connected && (
          <Text variant="caption" ink="textMuted">
            {text('devices.drop_in.offline')}
          </Text>
        )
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
