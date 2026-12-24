// SPDX-License-Identifier: MIT
// The end of set-up: the device's name, then the device, once it is online; or a device that has
// another network now.
import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { devicesOf, isRenamable, useDeviceNames, useDevices, useRenameDevice } from '@/src/devices';
import { HOMES_READ } from '@/src/homes';
import { useText } from '@/src/shared/catalog';
import { failureMessage, Refused } from '@/src/shared/cloud';
import { runtimeSettings } from '@/src/shared/config';
import { Button, haptic, Notice, Pulse, Screen, SPACE, Text, TextField } from '@/src/shared/design';
import { refusedForStrays } from '@/src/shared/names';
import { accepts, type App } from '@/src/shared/protocols';
import { goBack } from '@/src/shared/navigation';
import { Outdated, readAnew, useLoadingError, useOffline } from '@/src/shared/queries';

import { shownSsid } from '../domain/wifi';
import type { NetworkStatus } from '../services/session';

/** The device is in the home: its name, then its arrival online. */
export function Added({
  home,
  device,
  added,
}: {
  home: App.Home;
  device: App.Device;
  added: boolean;
}) {
  const queries = useQueryClient();
  // What "Ready" says of the device, that it is online, late or gone, comes from a read of the
  // home's devices sent since set-up added it, the moment the cloud had registered it and this
  // page opened, so the name page's read counts: from Ready's opening, the page would wait for a
  // read of its own after the name page's had shown the device online. A list read before, such
  // as the one the home's page left, lacks a new device, and holds one set up again as it was
  // then. A read under way may have been sent before the registration: it is dropped, the list's
  // last read marked, and the devices read again (`readAnew`).
  const devices = useDevices(home.id);
  const [registered, mark] = useState<{ read: number }>();
  useEffect(() => {
    void readAnew(queries, devicesOf(home.id), (read) => mark({ read }));
  }, [queries, home.id]);
  const sinceAdded = registered !== undefined && devices.dataUpdatedAt !== registered.read;
  // The device as the name page left it: renamed, as the cloud answered the rename.
  const [named, setNamed] = useState<{ device: App.Device }>();
  if (named) {
    return <Ready home={home} device={named.device} sinceAdded={sinceAdded} />;
  }
  return (
    <Name
      home={home}
      device={device}
      added={added}
      onNamed={(renamed) => setNamed({ device: renamed ?? device })}
    />
  );
}

/**
 * The device's name in the home, the one its registration brought, ready to accept with one tap
 * or to change first (ADR-0013 of ai-platform, decision 6).
 */
function Name({
  home,
  device,
  added,
  onNamed,
}: {
  home: App.Home;
  device: App.Device;
  added: boolean;
  onNamed: (renamed?: App.Device) => void;
}) {
  const text = useText();
  const nameOf = useDeviceNames();
  const rename = useRenameDevice(home.id);
  // The device as last read, whose ETag a rename goes with: read again after a refusal.
  const current = useDevices(home.id).data?.find((each) => each.id === device.id) ?? device;
  const given = nameOf(device);
  const [typed, setTyped] = useState(given);
  const [fault, setFault] = useState<string>();

  function submit() {
    const chosen = typed.trim();
    if (!accepts('name', chosen)) {
      haptic('error');
      setFault(
        text(refusedForStrays(chosen) ? 'setup.name.hidden_characters' : 'setup.name.error'),
      );
      return;
    }
    setFault(undefined);
    if (chosen === given || !isRenamable(current)) {
      onNamed();
      return;
    }
    rename.mutate(
      { device: current, name: chosen },
      {
        onSuccess: (renamed) => {
          haptic('success');
          onNamed(renamed);
        },
        // Renamed meanwhile, by someone else: what the person typed stays, to send again.
        onError: () => haptic('error'),
      },
    );
  }

  return (
    <Screen scroll style={styles.page}>
      <Outdated reads={[HOMES_READ, { queryKey: devicesOf(home.id) }]} />
      <Text variant="title">{text('setup.name.title')}</Text>
      <Text>{text(added ? 'setup.name.added' : 'setup.name.known', { home: home.name })}</Text>
      <TextField
        testID="setup-name"
        label={text('setup.name')}
        hint={text('setup.name.hint')}
        kind="name"
        value={typed}
        onChangeText={setTyped}
        error={fault}
        returnKeyType="done"
        onSubmitEditing={submit}
        disabled={rename.isPending}
      />
      {rename.isError && (
        <Notice role="alert" ink="danger">
          {rename.error instanceof Refused && rename.error.stale
            ? text('setup.name.changed')
            : text(failureMessage(rename.error))}
        </Notice>
      )}
      <Button label={text('setup.continue')} onPress={submit} busy={rename.isPending} />
    </Screen>
  );
}

/**
 * Waiting for the device to reach the cloud, then "Ready", and its page (ADR-0013, decision 7).
 * The home's devices are read again until it is online. What the page says of the device comes
 * only from a read that ended since set-up added it (`sinceAdded`): that it is online, or no
 * longer in the home; and that it is late, with what to check, only once a read sent after the
 * setting `online_timeout` passed shows it offline. Until such a read, the device is not to
 * blame: a read that failed says why in place, with Try again, whether the cache held nothing or
 * a list read before, which the home's page leaves; and a read that waits, as for a phone
 * offline, or keeps failing, blames no one.
 */
function Ready({
  home,
  device,
  sinceAdded,
}: {
  home: App.Home;
  device: App.Device;
  sinceAdded: boolean;
}) {
  const text = useText();
  const offline = useOffline();
  const nameOf = useDeviceNames();
  const { online_poll, online_timeout } = runtimeSettings().setup;
  const devices = useDevices(home.id, {
    interval: online_poll,
    waits: (devices) => devices?.some((each) => each.id === device.id && each.connected) !== true,
  });
  // The device as the latest read since it was added shows it, and gone if that read lacks it;
  // until then, as the cloud last answered set-up: its registration, or the rename.
  const listed = sinceAdded ? devices.data?.find((each) => each.id === device.id) : undefined;
  const missing = sinceAdded && listed === undefined;
  const now = listed ?? device;
  const name = nameOf(now);
  const online = !missing && now.connected === true;
  // A read that fails before one since the device was added has nothing to show of it: why
  // stays in place while Try again reads it, since a query with data keeps its error until a
  // read succeeds.
  const unread =
    useLoadingError(devices) ?? (sinceAdded ? undefined : (devices.error ?? undefined));
  const queries = useQueryClient();
  // Late once a read sent after the deadline shows the device offline: a read paused, or failing,
  // since then tells nothing of it. At the deadline, a read under way was sent before it, as the
  // device was then: it is dropped, the list's last read marked, and the devices read again, as
  // for the device added (`readAnew`).
  const [deadline, setDeadline] = useState<{ read: number }>();
  useEffect(() => {
    if (online) return;
    const timer = setTimeout(() => {
      void readAnew(queries, devicesOf(home.id), (read) => setDeadline({ read }));
    }, online_timeout * 1000);
    return () => clearTimeout(timer);
  }, [online, online_timeout, queries, home.id]);
  const readAfter = deadline !== undefined && devices.dataUpdatedAt !== deadline.read;
  const late = readAfter && listed !== undefined && !online;
  useEffect(() => {
    if (online) haptic('success');
  }, [online]);
  const open = () => router.replace(`/homes/${home.id}/devices/${device.id}`);

  return (
    <Screen scroll style={styles.page}>
      {/* Each failure is said once: while why the devices could not be read is said in place,
          the notice would say it again, or the homes' in the same words. */}
      <Outdated
        reads={unread === undefined ? [HOMES_READ, { queryKey: devicesOf(home.id) }] : []}
      />
      {online ? (
        <Text variant="title">{text('setup.ready.title', { name })}</Text>
      ) : (
        !missing && (
          <View style={styles.waiting}>
            <Pulse />
          </View>
        )
      )}
      {missing ? (
        <Notice role="alert" ink="danger">
          {text('devices.device.missing')}
        </Notice>
      ) : (
        <Notice role="status">
          {text(online ? 'setup.ready.online' : 'setup.ready.waiting', { name })}
        </Notice>
      )}
      {unread !== undefined ? (
        <View style={styles.part}>
          <Notice role="alert" ink="danger">
            {text(failureMessage(unread))}
          </Notice>
          <Button
            variant="secondary"
            label={text('devices.retry')}
            busy={devices.isFetching}
            onPress={() => void devices.refetch()}
            disabled={offline}
          />
        </View>
      ) : (
        late && (
          <Notice role="alert" ink="danger">
            {text('setup.ready.late', { name })}
          </Notice>
        )
      )}
      {missing ? (
        <Button
          variant="secondary"
          label={text('setup.close')}
          onPress={() => goBack(`/homes/${home.id}`)}
        />
      ) : (
        <Button
          variant={online ? 'primary' : 'secondary'}
          label={text(online ? 'setup.done' : 'setup.ready.open')}
          onPress={open}
        />
      )}
    </Screen>
  );
}

/** A device of the person's homes on another network now: it is in its home already, and its
 * registration does not change (set-up 2.2, How the app runs it). Done opens its page, or goes
 * back to it, for a device chosen there. As the person leaves, by Done or back, the home's devices
 * are read again: the device has closed set-up, and its page, which may have stayed under this
 * one, showed it open (the app API's setup-open.json reads the device then). */
export function Moved({
  homeId,
  deviceId,
  network,
  fromPage,
}: {
  homeId: string;
  deviceId: string;
  network: NetworkStatus;
  fromPage: boolean;
}) {
  const text = useText();
  const queries = useQueryClient();
  const name = shownSsid(network);
  const page = `/homes/${homeId}/devices/${deviceId}`;
  useEffect(
    () => () => void queries.invalidateQueries({ queryKey: devicesOf(homeId) }),
    [queries, homeId],
  );
  return (
    <Screen scroll style={styles.page}>
      <Text variant="title">{text('setup.moved.title')}</Text>
      <Notice role="status">
        {name !== null ? text('setup.moved.network', { network: name }) : text('setup.moved.lead')}
      </Notice>
      <Button
        label={text('setup.done')}
        onPress={() => (fromPage ? goBack(page) : router.replace(page))}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  page: { gap: SPACE.md },
  waiting: { alignItems: 'center', paddingVertical: SPACE.lg },
  part: { gap: SPACE.md },
});
