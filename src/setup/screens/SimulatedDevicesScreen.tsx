// SPDX-License-Identifier: MIT
import { useSyncExternalStore } from 'react';
import { Alert, StyleSheet, View } from 'react-native';

import { useText } from '@/src/shared/catalog';
import { runtimeSettings } from '@/src/shared/config';
import { Button, QrCode, RADIUS, Screen, SPACE, Switch, Text, useTheme } from '@/src/shared/design';

import type { SimulatedDevice } from '../adapters/simulated/device';
import type { SimulatedUpdater } from '@/src/shared/cloud';
import { SimulatedRadio } from '../adapters/simulated/radio';
import { groupCode, writeSetupString } from '../domain/code';
import { useRadio } from './RadioProvider';

/** The side of each device's QR code, in points. */
const QR_SIDE = 160;

/**
 * The simulated radio's devices, as their screens would show them: the code to scan or type, set-up
 * to open again, as the owner would on the device, and what it keeps to lose, so that its home
 * holds it once someone outside the home sets it up (the cloud link 3.17, Held for its home). In
 * the studio, which the development app alone has (ADR-0003).
 */
export function SimulatedDevicesScreen() {
  const text = useText();
  const radio = useRadio();
  if (!(radio instanceof SimulatedRadio) || radio.devices.length === 0) {
    return (
      <Screen style={styles.page}>
        <Text ink="textMuted">{text('setup.simulated.none')}</Text>
      </Screen>
    );
  }
  return (
    <Screen scroll style={styles.page}>
      <Text ink="textMuted">{text('setup.simulated.lead')}</Text>
      {radio.devices.map((device, index) => (
        <DeviceFace key={device.id} device={device} number={index + 1} />
      ))}
    </Screen>
  );
}

/** What one device's screen shows: its code while set-up is open, and whether it is bound,
 * connects, or is held by its home, which it says once set-up is over (ai-robot ADR-0037,
 * decision 7). */
function DeviceFace({ device, number }: { device: SimulatedDevice; number: number }) {
  const text = useText();
  const { color } = useTheme();
  // What its screen shows changes with each code drawn, as set-up opens and closes, as it says
  // that it connects, and as its home holds it.
  useSyncExternalStore(
    (watcher) => device.subscribe(watcher),
    () =>
      `${device.open}:${device.advertising}:${device.bound}:${device.connecting}:${device.held}:` +
      device.secret.code,
  );
  // Its updates, while it is bound and updates itself, change as its installs go.
  const { updater } = device;
  useSyncExternalStore(
    (watcher) => device.subscribe(watcher),
    () =>
      updater === null
        ? ''
        : `${updater.software}:${updater.busy}:${updater.charging}:${updater.failNext}:` +
          `${updater.dropIn}:${updater.privacy}:${updater.muted}:${updater.dropInFrom?.conversation}`,
  );
  const { code, discriminator } = device.secret;
  const state = device.open
    ? device.advertising
      ? 'open'
      : 'session'
    : device.bound
      ? 'bound'
      : device.connecting
        ? 'connecting'
        : device.held
          ? 'held'
          : 'closed';
  return (
    <View style={[styles.device, { borderColor: color.outline, backgroundColor: color.fill }]}>
      <Text variant="heading">{text('setup.simulated.device', { number })}</Text>
      <Text ink="textMuted">{text(`setup.simulated.state.${state}`)}</Text>
      {device.open && (
        <>
          <QrCode
            value={writeSetupString(discriminator, code)}
            size={QR_SIDE}
            accessibilityLabel={text('setup.simulated.qr', { discriminator })}
          />
          <Text variant="title" selectable>
            {groupCode(code)}
          </Text>
          <Text ink="textMuted">{text('setup.simulated.discriminator', { discriminator })}</Text>
        </>
      )}
      {device.open ? (
        <Button
          variant="secondary"
          label={text('setup.simulated.close')}
          onPress={() => device.closeSetUp()}
        />
      ) : (
        <Button
          variant="secondary"
          label={text('setup.simulated.open')}
          onPress={() => device.openSetUp()}
        />
      )}
      {updater !== null && <Updates device={device} updater={updater} />}
      {updater !== null && <DropIn updater={updater} />}
      <Text ink="textMuted">{text('setup.simulated.lose_data.detail')}</Text>
      <Button
        variant="danger"
        label={text('setup.simulated.lose_data')}
        onPress={() =>
          // It cannot be undone: the phone's own dialog says what goes (the review's checklist).
          Alert.alert(
            text('setup.simulated.lose_data.title', { number }),
            text('setup.simulated.lose_data.message'),
            [
              { text: text('setup.simulated.cancel'), style: 'cancel' },
              {
                text: text('setup.simulated.lose_data.confirm'),
                style: 'destructive',
                onPress: () => device.loseData(),
              },
            ],
          )
        }
      />
    </View>
  );
}

/**
 * What the studio does to a bound device's updates, as its release workflow and its owner would:
 * publish a release on its channel, have the cloud require it, keep the device busy or off its
 * charger, which holds its installs, fail its next install, or install from the device itself.
 */
function Updates({ device, updater }: { device: SimulatedDevice; updater: SimulatedUpdater }) {
  const text = useText();
  const notes = runtimeSettings().setup.simulated.release_notes;
  return (
    <>
      <Text ink="textMuted">
        {text('setup.simulated.software', { software: updater.software })}
      </Text>
      <Button
        variant="secondary"
        label={text('setup.simulated.publish')}
        onPress={() => device.publishUpdate(notes)}
      />
      <Button
        variant="secondary"
        label={text('setup.simulated.require')}
        onPress={() => device.requireUpdate(notes)}
      />
      <Switch
        label={text('setup.simulated.busy')}
        detail={text('setup.simulated.busy.detail')}
        value={updater.busy}
        onChange={(busy) => updater.setBusy(busy)}
      />
      <Switch
        label={text('setup.simulated.charging')}
        detail={text('setup.simulated.charging.detail')}
        value={updater.charging}
        onChange={(charging) => updater.setCharging(charging)}
      />
      <Switch
        label={text('setup.simulated.fail')}
        value={updater.failNext !== undefined}
        onChange={(fail) => updater.setFailing(fail ? FAILURE : undefined)}
      />
      <Button
        variant="plain"
        label={text('setup.simulated.install')}
        onPress={() => updater.installOnDevice()}
      />
    </>
  );
}

/**
 * What the device's own settings and its owner do to its Drop In (the cloud link 3.15, Drop In):
 * the setting, which they turn off and never on, and the `privacy` class, which its owner allows;
 * its microphone, muted; and, while someone drops in, who, as its screen shows them, and the touch
 * that ends it.
 */
function DropIn({ updater }: { updater: SimulatedUpdater }) {
  const text = useText();
  return (
    <>
      <Switch
        label={text('setup.simulated.drop_in')}
        detail={text('setup.simulated.drop_in.detail')}
        value={updater.dropIn}
        onChange={() => updater.turnOffDropIn()}
        disabled={!updater.dropIn}
      />
      <Switch
        label={text('setup.simulated.privacy')}
        detail={text('setup.simulated.privacy.detail')}
        value={updater.privacy}
        onChange={(allowed) => updater.setPrivacy(allowed)}
      />
      <Switch
        label={text('setup.simulated.muted')}
        detail={text('setup.simulated.muted.detail')}
        value={updater.muted}
        onChange={(muted) => updater.setMuted(muted)}
      />
      {updater.dropInFrom !== undefined && (
        <>
          <Text>{text('setup.simulated.dropping_in', { name: updater.dropInFrom.name })}</Text>
          <Button
            variant="secondary"
            label={text('setup.simulated.hang_up')}
            onPress={() => updater.hangUp()}
          />
        </>
      )}
    </>
  );
}

// The error that a failed install reports: its install failed (the cloud link, `install`).
const FAILURE = 'install_failed';

const styles = StyleSheet.create({
  page: { gap: SPACE.lg },
  device: { gap: SPACE.sm, padding: SPACE.md, borderRadius: RADIUS.lg, borderWidth: 1 },
});
