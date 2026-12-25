// SPDX-License-Identifier: MIT
import { useEffect, useReducer, useState, type Dispatch } from 'react';
import { Alert, StyleSheet, View } from 'react-native';

import { HOMES_READ, OneHome } from '@/src/homes';
import { useText } from '@/src/shared/catalog';
import { failureMessage, Refused } from '@/src/shared/cloud';
import { runtimeSettings } from '@/src/shared/config';
import {
  Button,
  haptic,
  Notice,
  Pulse,
  RADIUS,
  Screen,
  Skeleton,
  SPACE,
  Text,
  TextField,
  TYPE,
} from '@/src/shared/design';
import { refusedForStrays, shown } from '@/src/shared/names';
import { goBack } from '@/src/shared/navigation';
import { accepts, type App } from '@/src/shared/protocols';
import { Outdated, useOffline, useReadSinceOpened } from '@/src/shared/queries';

import { devicesOf } from '../domain/keys';
import { kindOf } from '../domain/kinds';
import {
  movedLate,
  nextLater,
  NOTHING_LATER,
  readsLater,
  runs,
  unknownOutcome,
  type Later,
  type LaterEvent,
  type Outcome,
  type While,
} from '../domain/later';
import { following } from '../domain/updates';
import {
  isRenamable,
  useConfirmDevice,
  useDevices,
  useRemoveDevice,
  useRenameDevice,
  type Renamable,
} from '../services/devices';
import { DropIn } from './DropIn';
import { useDeviceNames } from './names';
import { Network } from './Network';
import { RequiredUpdate, Updates } from './Updates';

/**
 * One device of a home, as Apple's Home and Google's Home show one: its name and whether it is
 * online, a hold of the cloud's or an update that the cloud requires, what it is, its Wi-Fi
 * network, its Drop In, its updates, and renaming it and removing it from the home, for everyone
 * in it (the app API 1.22). Two devices may share a name: their pages tell them apart. While the
 * device updates, or must, the page reads it again every `update_poll` seconds, to follow its
 * install, and so for a while after a request whose outcome may come later (the app API 1.13,
 * Updating a device), and after a confirmation, until the device is online (1.21).
 */
export function DeviceScreen({ homeId, deviceId }: { homeId: string; deviceId: string }) {
  return <OneHome homeId={homeId}>{(home) => <Device home={home} deviceId={deviceId} />}</OneHome>;
}

function Device({ home, deviceId }: { home: App.Home; deviceId: string }) {
  const text = useText();
  const offline = useOffline();
  const { update_poll, follow_after_request, follow_after_confirm } = runtimeSettings().devices;
  const [later, tell] = useLater(follow_after_request, follow_after_confirm);
  const devices = useDevices(home.id, {
    interval: update_poll,
    waits: (devices) => {
      const found = devices?.find((each) => each.id === deviceId);
      // After a confirmation, until the device is online; and not once a read shows it still
      // held, as after one that never reached the cloud: nothing then comes later.
      const joins = runs(later.joins) && found?.connected !== true && found?.held !== true;
      return readsLater(later) || following(found) || joins;
    },
  });
  const device = devices.data?.find((each) => each.id === deviceId);
  const readSince = useReadSinceOpened(
    devices,
    `${home.id} ${deviceId}`,
    devices.data !== undefined && device === undefined,
    devicesOf(home.id),
  );
  // A read that shows a channel change come late starts the device's check from that read. The
  // state follows the read as the page renders, as React adjusts state that follows a prop
  // (react.dev, You Might Not Need an Effect, "Adjusting some state when a prop changes").
  const channel = device?.update?.channel;
  if (movedLate(later, channel)) tell({ type: 'read', channel });
  // A list without the device says that it is gone only once read since the page opened: until
  // then, the page's shape, as while the first read is under way.
  if (devices.isPending || (device === undefined && !readSince && !devices.isError)) {
    return (
      <Screen style={styles.page}>
        <View accessibilityLabel={text('devices.device.loading')} style={styles.page}>
          <Skeleton width="60%" height={TYPE.title.lineHeight} radius={RADIUS.sm} />
          <Skeleton width="30%" height={TYPE.body.lineHeight} radius={RADIUS.sm} />
        </View>
      </Screen>
    );
  }
  // The error page is for a page that has nothing to show: no read yet, or a list read before
  // the device was in it, which a failed read cannot tell from a device gone. A read that fails
  // once the device is known keeps the page, and says in place that it may be out of date
  // (TanStack Query's `isLoadingError` and `isRefetchError`; TkDodo, "Status Checks in React
  // Query"), and so does one that fails once a list read since the page opened said that the
  // device is gone.
  if (devices.isLoadingError || (device === undefined && devices.isRefetchError && !readSince)) {
    return (
      <Screen style={styles.page}>
        <Notice role="alert" ink="danger">
          {text(failureMessage(devices.error))}
        </Notice>
        <Button
          variant="secondary"
          label={text('devices.retry')}
          busy={devices.isFetching}
          onPress={() => void devices.refetch()}
          disabled={offline}
        />
      </Screen>
    );
  }
  if (device === undefined) {
    return (
      <Screen style={styles.page}>
        <Outdated reads={[HOMES_READ, { queryKey: devicesOf(home.id) }]} />
        <Text ink="textMuted">{text('devices.device.missing')}</Text>
      </Screen>
    );
  }
  return (
    <DeviceView
      home={home}
      device={device}
      checking={runs(later.checks)}
      joining={runs(later.joins)}
      onLater={(outcome) => tell({ type: 'answered', outcome })}
      onConfirmed={() => tell({ type: 'confirmed' })}
    />
  );
}

/**
 * What the page knows of requests whose outcome may come later (`nextLater`), each while lasting
 * `afterRequest` seconds after its latest start, as the app API asks: at least as long as the
 * cloud waits for a device's answer; and of a confirmation, `afterConfirm` seconds, longer than a
 * held device waits before it asks for a token again.
 */
function useLater(afterRequest: number, afterConfirm: number): [Later, Dispatch<LaterEvent>] {
  const [later, tell] = useReducer(nextLater, NOTHING_LATER);
  useTimeUp(later.checks, 'checks', afterRequest, tell);
  useTimeUp(later.waits, 'waits', afterRequest, tell);
  useTimeUp(later.joins, 'joins', afterConfirm, tell);
  return [later, tell];
}

/** Tells the page when the time of `span`'s latest start is up, `seconds` after it. */
function useTimeUp(
  span: While,
  which: 'checks' | 'waits' | 'joins',
  seconds: number,
  dispatch: Dispatch<LaterEvent>,
) {
  useEffect(() => {
    if (!runs(span)) return;
    const count = span.started;
    const timer = setTimeout(() => dispatch({ type: 'ended', which, count }), seconds * 1000);
    return () => clearTimeout(timer);
  }, [span, which, seconds, dispatch]);
}

function DeviceView({
  home,
  device,
  checking,
  joining,
  onLater,
  onConfirmed,
}: {
  home: App.Home;
  device: App.Device;
  checking: boolean;
  /** The page reads the device after a confirmation, until it is online. */
  joining: boolean;
  onLater: (outcome: Outcome) => void;
  onConfirmed: () => void;
}) {
  const text = useText();
  const nameOf = useDeviceNames();
  const name = nameOf(device);
  const held = device.held === true;
  return (
    <Screen scroll style={styles.page}>
      <Outdated reads={[HOMES_READ, { queryKey: devicesOf(home.id) }]} />
      <View style={styles.heading}>
        {isRenamable(device) ? (
          <NameField homeId={home.id} device={device} name={name} />
        ) : (
          <Text variant="title">{name}</Text>
        )}
        <Text ink="textMuted">{text(device.connected ? 'devices.online' : 'devices.offline')}</Text>
      </View>
      <Held home={home} device={device} name={name} joining={joining} onConfirmed={onConfirmed} />
      {device.update?.required === true && <RequiredUpdate device={device} name={name} />}
      <About device={device} />
      <Network home={home} device={device} name={name} onLater={onLater} />
      <DropIn home={home} device={device} name={name} onLater={onLater} />
      <Updates home={home} device={device} name={name} checking={checking} onLater={onLater} />
      {/* A held device's removal is beside its confirmation, at the top. */}
      {!held && <Remove home={home} device={device} name={name} />}
    </Screen>
  );
}

/**
 * A device that the cloud holds, at the top of its page (the app API 1.21, Confirming a held
 * device; ai-platform ADR-0032): it lost what it kept, and someone outside the home set it up
 * again, so it serves no one until a person of the home confirms it, or removes it, which the
 * section offers side by side, as Ring has a device's owner approve or reject a transfer that
 * someone else asked for (Ring, "Transfer ownership of a Ring device", read 2026-12-25). Before
 * it confirms, the phone's own dialog asks whether the device is with the person: confirming one
 * that someone else holds lets them in. Once confirmed, or perhaps confirmed, the page reads the
 * device until it is online, and says that it waits for it meanwhile.
 */
function Held({
  home,
  device,
  name,
  joining,
  onConfirmed,
}: {
  home: App.Home;
  device: App.Device;
  name: string;
  joining: boolean;
  onConfirmed: () => void;
}) {
  const text = useText();
  const offline = useOffline();
  const confirm = useConfirmDevice(home.id, device.id);
  if (device.held !== true) {
    if (!joining || device.connected) return null;
    return (
      <View style={styles.row}>
        <Notice role="status" style={styles.grow}>
          {text('devices.held.joining', { name })}
        </Notice>
        <View aria-hidden>
          <Pulse />
        </View>
      </View>
    );
  }

  function ask() {
    Alert.alert(
      text('devices.held.ask.title', { name }),
      text('devices.held.ask.message', { name, home: home.name }),
      [
        { text: text('devices.device.cancel'), style: 'cancel' },
        {
          text: text('devices.held.ask.confirm'),
          onPress: () =>
            confirm.mutate(undefined, {
              onSuccess: () => {
                haptic('success');
                onConfirmed();
              },
              onError: (error) => {
                haptic('error');
                // The confirmation may have reached the cloud, whose answer was lost.
                if (unknownOutcome(error)) onConfirmed();
              },
            }),
        },
      ],
    );
  }

  return (
    <View testID="held" style={styles.section}>
      <Notice role="status" ink="danger">
        {text('devices.held.title', { name })}
      </Notice>
      <Text>{text('devices.held.detail', { name })}</Text>
      <Button
        label={text('devices.held.confirm')}
        accessibilityLabel={text('devices.held.confirm.which', { name })}
        onPress={ask}
        busy={confirm.isPending}
        disabled={offline}
      />
      {confirm.isError && (
        <Notice role="alert" ink="danger">
          {refusal(text, confirm.error)}
        </Notice>
      )}
      <Remove home={home} device={device} name={name} />
    </View>
  );
}

/**
 * The device's name, which the owner and the members change: sent with the ETag the page read, so
 * that a name changed meanwhile, by someone else, is refused, and the field keeps what the
 * person typed, to save again over the name now read, if they still want it.
 */
function NameField({ homeId, device, name }: { homeId: string; device: Renamable; name: string }) {
  const text = useText();
  const rename = useRenameDevice(homeId);
  const offline = useOffline();
  const [typed, setTyped] = useState<string>();
  const [fault, setFault] = useState<string>();
  const changed = typed !== undefined && typed.trim() !== name;

  function save() {
    // The keyboard's key too, as the button: a change only asks the cloud.
    if (offline) return;
    const chosen = (typed ?? name).trim();
    if (!accepts('name', chosen)) {
      haptic('error');
      setFault(
        text(
          refusedForStrays(chosen)
            ? 'devices.device.name.hidden_characters'
            : 'devices.device.name.error',
        ),
      );
      return;
    }
    setFault(undefined);
    rename.mutate(
      { device, name: chosen },
      {
        onSuccess: () => {
          haptic('success');
          setTyped(undefined);
        },
        onError: () => haptic('error'),
      },
    );
  }

  return (
    <>
      <TextField
        testID="device-name"
        label={text('devices.device.name')}
        hint={text('devices.device.name.hint')}
        kind="name"
        value={typed ?? name}
        onChangeText={setTyped}
        error={fault}
        returnKeyType="done"
        onSubmitEditing={save}
        disabled={rename.isPending}
      />
      {changed && (
        <Button
          label={text('devices.device.save')}
          onPress={save}
          busy={rename.isPending}
          disabled={offline}
        />
      )}
      {rename.isError && (
        <Notice role="alert" ink="danger">
          {refusal(text, rename.error, 'devices.device.changed')}
        </Notice>
      )}
    </>
  );
}

/** What the device is: its kind, model and software, once it has said, and when it was added. Its
 * software, which a device names as it will, shows as ADR-0021's decision 3 has it: left out when
 * nothing of it shows. */
function About({ device }: { device: App.Device }) {
  const text = useText();
  const facts: [string, string][] = [
    [text('devices.device.kind'), text(`devices.kind.${kindOf(device.kind)}`)],
  ];
  if (device.model !== undefined) facts.push([text('devices.device.model'), device.model]);
  const software = device.software === undefined ? null : shown(device.software);
  if (software !== null) facts.push([text('devices.device.software'), software]);
  facts.push([
    text('devices.device.added'),
    text('devices.device.added.time', { time: new Date(device.create_time) }),
  ]);
  return (
    <View style={styles.section}>
      <Text variant="heading">{text('devices.device.about')}</Text>
      {facts.map(([label, value]) => (
        <View key={label} style={styles.fact}>
          <Text variant="caption" ink="textMuted">
            {label}
          </Text>
          <Text>{value}</Text>
        </View>
      ))}
    </View>
  );
}

/**
 * Removing the device from the home, confirmed first in the phone's own dialog, which says what
 * removing leaves on the device (PROV-4): it only unlinks it, so the device keeps its network,
 * its name and its settings, and its owner resets it before giving it away. For a kind the app
 * knows, the dialog names where the reset is, as the device's own screen shows it; a reset done
 * online also takes the device out of its home (ai-platform ADR-0015).
 */
function Remove({ home, device, name }: { home: App.Home; device: App.Device; name: string }) {
  const text = useText();
  const remove = useRemoveDevice(home.id);
  const offline = useOffline();

  function confirm() {
    Alert.alert(
      text('devices.device.remove.title', { name }),
      text(`devices.device.remove.message.${kindOf(device.kind)}`, { home: home.name }),
      [
        { text: text('devices.device.cancel'), style: 'cancel' },
        {
          text: text('devices.device.remove.confirm'),
          style: 'destructive',
          onPress: () =>
            remove.mutate(device, {
              onSuccess: () => {
                haptic('success');
                goBack(`/homes/${home.id}`);
              },
              onError: () => haptic('error'),
            }),
        },
      ],
    );
  }

  return (
    <View style={styles.section}>
      {remove.isError && (
        <Notice role="alert" ink="danger">
          {refusal(text, remove.error)}
        </Notice>
      )}
      <Button
        variant="danger"
        label={text('devices.device.remove')}
        onPress={confirm}
        busy={remove.isPending}
        disabled={offline}
      />
    </View>
  );
}

/**
 * What the page says of `error`, which refused a change: `stale`, when the change went with an
 * ETag and someone changed the device meanwhile.
 */
function refusal(text: ReturnType<typeof useText>, error: Error, stale?: string): string {
  if (stale !== undefined && error instanceof Refused && error.stale) return text(stale);
  if (error instanceof Refused && error.is('role_required')) {
    return text('devices.device.not_allowed');
  }
  return text(failureMessage(error));
}

const styles = StyleSheet.create({
  page: { gap: SPACE.xl },
  heading: { gap: SPACE.sm },
  section: { gap: SPACE.md },
  fact: { gap: SPACE.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  grow: { flex: 1 },
});
