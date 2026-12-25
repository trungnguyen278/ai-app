// SPDX-License-Identifier: MIT
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { AppState, Linking, StyleSheet, View } from 'react-native';

import { useCloud } from '@/src/account';
import { devicesOf, useDevices, useDeviceNames, useWait, WaitNotice } from '@/src/devices';
import { HOMES_READ, OneHome } from '@/src/homes';
import { useText } from '@/src/shared/catalog';
import { failureMessage } from '@/src/shared/cloud';
import {
  Button,
  haptic,
  Notice,
  RADIUS,
  Screen,
  Skeleton,
  SPACE,
  Text,
  TYPE,
} from '@/src/shared/design';
import type { App } from '@/src/shared/protocols';
import { Outdated, useOffline } from '@/src/shared/queries';

import { offerOf } from '../domain/offers';
import type { Microphone } from '../ports/media';
import { useCall, useCalls, useMedia } from './CallProvider';

/**
 * Dropping in on a home's devices, as Alexa's Drop In lists the devices to drop in on (Amazon's
 * help, "Use Drop In", read 2026-12-24): each device that takes one, with why not when it cannot
 * now. The records are a page of their own, as Alexa's Recents are (`DropInHistoryScreen`). The
 * microphone is asked for before the device is, which chimes as the Drop In starts. A device whose
 * last start was refused past a rate is offered again once its wait has passed, which the page
 * says meanwhile, opened again or not (the app API 1.22, How often a device is asked).
 */
export function DropInScreen({ homeId }: { homeId: string }) {
  return <OneHome homeId={homeId}>{(home) => <DropInPage home={home} />}</OneHome>;
}

function DropInPage({ home }: { home: App.Home }) {
  const text = useText();
  const media = useMedia();
  const calls = useCalls();
  const call = useCall();
  const cloud = useCloud();
  const [asking, setAsking] = useState(false);
  const [microphone, setMicrophone] = useState<Microphone>();

  // The person may allow the microphone in the phone's settings, which the page offers to open,
  // and come back: the page reads it again as the app comes to the front, and its notice goes, as
  // Android has an app check a permission each time it needs one (Android's "Request runtime
  // permissions", read 2026-12-24). A read that fails leaves the notice.
  useEffect(() => {
    if (microphone === undefined || microphone === 'granted') return;
    const watching = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      media.hasMicrophone().then(
        (has) => {
          if (has) setMicrophone('granted');
        },
        () => {},
      );
    });
    return () => watching.remove();
  }, [media, microphone]);

  async function dropIn(device: App.Device, name: string) {
    setAsking(true);
    // A question that fails, as Android's does with no activity in front (React Native's
    // PermissionsModule, `E_INVALID_ACTIVITY`), leaves the microphone not the app's, and the page
    // usable.
    const answer = await media.askMicrophone().catch((): Microphone => 'denied');
    setAsking(false);
    setMicrophone(answer);
    if (answer !== 'granted') {
      haptic('error');
      return;
    }
    void calls.start(cloud, { homeId: home.id, deviceId: device.id, name });
    router.push(`/homes/${home.id}/drop-in/call`);
  }

  return (
    <Screen scroll style={styles.page}>
      <Outdated reads={[HOMES_READ, { queryKey: devicesOf(home.id) }]} />
      <Text ink="textMuted">{text('dropins.lead')}</Text>
      {!media.supported && (
        <Notice role="status" ink="textMuted">
          {text('dropins.unsupported')}
        </Notice>
      )}
      {microphone === 'denied' && (
        <Notice role="alert" ink="danger">
          {text('dropins.microphone.denied')}
        </Notice>
      )}
      {microphone === 'blocked' && (
        <View style={styles.section}>
          <Notice role="alert" ink="danger">
            {text('dropins.microphone.blocked')}
          </Notice>
          <Button
            variant="secondary"
            label={text('dropins.microphone.settings')}
            onPress={() => void Linking.openSettings()}
          />
        </View>
      )}
      <Devices
        home={home}
        // One Drop In at a time: the last may still be ending.
        disabled={!media.supported || asking || (call !== null && call.phase !== 'ended')}
        onDropIn={(device, name) => void dropIn(device, name)}
      />
    </Screen>
  );
}

/** The home's devices that take a Drop In: a button for each that can take one now, and, for
 *  the others, why not. */
function Devices({
  home,
  disabled,
  onDropIn,
}: {
  home: App.Home;
  disabled: boolean;
  onDropIn: (device: App.Device, name: string) => void;
}) {
  const text = useText();
  const devices = useDevices(home.id);
  const nameOf = useDeviceNames();
  const offline = useOffline();
  const offered = devices.data?.filter((device) => offerOf(device) !== undefined) ?? [];
  return (
    <View style={styles.section}>
      <Text variant="heading">{text('dropins.devices')}</Text>
      {devices.isPending ? (
        <Skeleton width="50%" height={TYPE.body.lineHeight} radius={RADIUS.sm} />
      ) : devices.isLoadingError ? (
        <View style={styles.section}>
          <Notice role="alert" ink="danger">
            {text(failureMessage(devices.error))}
          </Notice>
          <Button
            variant="secondary"
            label={text('dropins.retry')}
            onPress={() => void devices.refetch()}
            disabled={offline}
          />
        </View>
      ) : offered.length === 0 ? (
        <Text ink="textMuted">{text('dropins.devices.none')}</Text>
      ) : (
        offered.map((device) => (
          <Offered
            key={device.id}
            device={device}
            name={nameOf(device)}
            disabled={disabled || offline}
            onDropIn={onDropIn}
          />
        ))
      )}
    </View>
  );
}

/** A device that takes a Drop In: its button, while it takes one now and no wait after a start
 *  refused past a rate runs, or why not. */
function Offered({
  device,
  name,
  disabled,
  onDropIn,
}: {
  device: App.Device;
  name: string;
  disabled: boolean;
  onDropIn: (device: App.Device, name: string) => void;
}) {
  const text = useText();
  // The call's store holds it among the session's waits, after a start that the call screen
  // showed refused.
  const wait = useWait(device.id, 'startDropIn');
  const waiting = wait !== undefined;
  // The call screen covers the page from a start until it is left, which is as long as the Drop In
  // is kept (`Calls.dismiss`), and says a refusal itself: the page shows the wait that comes
  // meanwhile unsaid, so that one refusal has one voice, and says one that comes after.
  const covered = useCall() !== null;
  const offer = offerOf(device);
  return (
    <View style={styles.item}>
      <Text>{name}</Text>
      {offer === 'ready' ? (
        <Button
          label={text('dropins.start')}
          accessibilityLabel={text('dropins.start.on', { name })}
          onPress={() => onDropIn(device, name)}
          disabled={disabled || waiting}
        />
      ) : (
        <Text variant="caption" ink="textMuted">
          {text(`dropins.offer.${offer}`)}
        </Text>
      )}
      {offer === 'ready' && wait !== undefined && <WaitNotice wait={wait} silent={covered} />}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { gap: SPACE.xl },
  section: { gap: SPACE.md },
  item: { gap: SPACE.xs, paddingVertical: SPACE.sm },
});
