// SPDX-License-Identifier: MIT
import { Alert, Linking, StyleSheet, View } from 'react-native';

import { useWaits } from '@/src/account';
import { useText } from '@/src/shared/catalog';
import {
  asksToWait,
  failureMessage,
  Refused,
  relayWait,
  type ProblemCode,
} from '@/src/shared/cloud';
import {
  Button,
  ChoiceList,
  haptic,
  Notice,
  Progress,
  Pulse,
  SPACE,
  Switch,
  Text,
} from '@/src/shared/design';
import type { App } from '@/src/shared/protocols';
import { useOffline } from '@/src/shared/queries';

import { kindOf } from '../domain/kinds';
import { late, unknownOutcome, type Outcome } from '../domain/later';
import {
  channelName,
  channelsOf,
  failureOf,
  installsRequired,
  offers,
  requiredInstall,
  stageOf,
  STABLE,
  takesRequests,
  updatesItself,
  waitOf,
  type Offers,
} from '../domain/updates';
import { useUpdateRequest, type UpdateRequest } from '../services/devices';
import { useWait, WaitNotice } from './wait';

type Translate = ReturnType<typeof useText>;

/** What the page tells of a required update: by kind, for a device that installs it by itself. */
function requiredBy(device: App.Device): string {
  const how = requiredInstall(device.update);
  return how === 'itself' ? kindOf(device.kind) : how;
}

/**
 * An update that the cloud requires, at the top of the device's page: the device does not work
 * with the cloud until it has installed it, as Android shows an update "critical to the core
 * functionality" of an app before anything else (the app API, Reading a home's devices). The page
 * says what to do on the device, and how the install goes, and offers nothing, since the cloud
 * has closed the device's session: a device of the cloud link 3.9 or later installs it by itself,
 * whatever its automatic updates; one of 3.8 only with them on, or else once someone asks on it;
 * one that does not update itself, some other way (the cloud link 3.9, Update required).
 */
export function RequiredUpdate({ device, name }: { device: App.Device; name: string }) {
  const text = useText();
  const install = device.update?.install;
  return (
    <View testID="update-required" style={styles.section}>
      <Notice role="status" ink="danger">
        {text('devices.update.required', { name })}
      </Notice>
      <Text>{text(`devices.update.required.message.${requiredBy(device)}`)}</Text>
      {install !== undefined && <InstallState install={install} name={name} />}
    </View>
  );
}

/**
 * The device's updates, for a device that updates itself, which reports them (ADR-0016, decision
 * 9, and ADR-0017 of ai-platform): whether it is up to date, the version that its channel offers,
 * with its release notes, which open in the system's browser, and its install, as it waits, goes
 * or failed; then its automatic updates and its channel. The owner and the members install, cancel
 * and change only what the device takes now (`offers`). A request refused past a rate says when to
 * ask again, and none of the section's is offered until then, even on the page opened again
 * meanwhile, since each would be refused alike (the app API 1.22, How often a device is asked).
 */
export function Updates({
  home,
  device,
  name,
  checking = false,
  onLater,
}: {
  home: App.Home;
  device: App.Device;
  name: string;
  /** The device reads its new channel, and the page reads the device again until it has. */
  checking?: boolean;
  /** A request's outcome may come later, as the device reports it: the page reads it a while. */
  onLater?: (outcome: Outcome) => void;
}) {
  const text = useText();
  const offline = useOffline();
  const request = useUpdateRequest(home.id, device.id);
  const waits = useWaits();
  const wait = useWait(device.id, 'updates');
  const waiting = wait !== undefined;
  const { update } = device;
  if (!updatesItself(update)) return null;
  const offer = offers(device);
  const pending = request.isPending ? request.variables : undefined;
  // The automatic updates asked for, while the device is asked: no other request meanwhile.
  const switching = pending?.action === 'configure' ? pending.changes.automatic : undefined;

  function ask(asked: UpdateRequest) {
    request.mutate(asked, {
      onSuccess: () => {
        haptic('success');
        if (asked.action === 'configure' && asked.changes.channel !== undefined) {
          onLater?.({ kind: 'channel' });
        }
      },
      onError: (error) => {
        haptic('error');
        const refused = relayWait(error, Date.now());
        if (refused !== undefined) waits.hold(device.id, 'updates', refused);
        if (!unknownOutcome(error)) return;
        const channel = asked.action === 'configure' ? asked.changes.channel : undefined;
        onLater?.({ kind: 'unanswered', channel });
      },
    });
  }

  return (
    <View testID="updates" style={styles.section}>
      <Text variant="heading">{text('devices.update.title')}</Text>
      {!update.required && (
        <Status
          update={update}
          offer={offer}
          name={name}
          pending={pending}
          waiting={waiting}
          ask={ask}
          checking={checking}
        />
      )}
      {wait !== undefined && <WaitNotice wait={wait} />}
      {request.isError && !asksToWait(request.error) && (
        <Notice role="alert" ink="danger">
          {refusal(text, request.error, name)}
        </Notice>
      )}
      {update.automatic !== undefined && (
        <Switch
          testID="update-automatic"
          label={text('devices.update.automatic')}
          // `actions`, whatever `required`: the refused hello's while the device is required, its
          // session's otherwise, which an older session may lack (the app API 1.23).
          detail={text(
            installsRequired(update)
              ? 'devices.update.automatic.detail.required'
              : 'devices.update.automatic.detail',
          )}
          value={switching ?? update.automatic}
          onChange={(automatic) => ask({ action: 'configure', changes: { automatic } })}
          disabled={
            offline ||
            waiting ||
            !offer.configure ||
            (pending !== undefined && switching === undefined)
          }
          busy={switching !== undefined}
        />
      )}
      {update.channel !== undefined && (
        <Channel
          update={update}
          channel={update.channel}
          offer={offer}
          name={name}
          pending={pending}
          waiting={waiting}
          ask={ask}
        />
      )}
      {!device.connected && takesRequests(device) && (
        <Text variant="caption" ink="textMuted">
          {text('devices.update.offline')}
        </Text>
      )}
    </View>
  );
}

interface Asking {
  offer: Offers;
  name: string;
  /** The request on its way, if any: the others wait for it. */
  pending: UpdateRequest | undefined;
  /** Whether a request refused past a rate waits, which none is offered during. */
  waiting: boolean;
  ask: (request: UpdateRequest) => void;
}

/**
 * Where the device's update is: its install, if one waits, goes or failed, with Cancel while it
 * waits; the version that its channel offers, if another, with its release notes and Install; or
 * that it is up to date.
 */
function Status({
  update,
  offer,
  name,
  pending,
  waiting,
  ask,
  checking,
}: Asking & { update: App.UpdateState; checking: boolean }) {
  const text = useText();
  const offline = useOffline();
  const { install, available, notes } = update;
  const { install: offered, cancel } = offer;
  const other = available !== undefined && install?.version !== available;
  // Installing again the version whose install failed retries it.
  const retry = install !== undefined && install.version === offered;
  return (
    <>
      {install !== undefined && <InstallState install={install} name={name} />}
      {other && <Text>{text('devices.update.available', { version: available })}</Text>}
      {install === undefined && available === undefined && (
        // Up to date, or still reading its new channel, which may offer a version.
        <View style={styles.row}>
          <Notice role="status" style={styles.grow}>
            {text(checking ? 'devices.update.checking' : 'devices.update.current', { name })}
          </Notice>
          {checking && (
            <View aria-hidden>
              <Pulse />
            </View>
          )}
        </View>
      )}
      {cancel !== undefined && (
        <Button
          variant="secondary"
          label={text('devices.update.cancel')}
          onPress={() => ask({ action: 'cancel', version: cancel })}
          busy={pending?.action === 'cancel'}
          disabled={offline || waiting || (pending !== undefined && pending.action !== 'cancel')}
        />
      )}
      {notes !== undefined && available !== undefined && (
        <Button
          variant="plain"
          label={text('devices.update.notes')}
          onPress={() => void Linking.openURL(notes).catch(() => undefined)}
        />
      )}
      {offered !== undefined && (
        <>
          <Button
            label={
              retry
                ? text('devices.update.retry')
                : install === undefined
                  ? text('devices.update.install')
                  : text('devices.update.install.version', { version: offered })
            }
            onPress={() => ask({ action: 'install', version: offered })}
            busy={pending?.action === 'install'}
            disabled={offline || waiting || (pending !== undefined && pending.action !== 'install')}
          />
          <Text variant="caption" ink="textMuted">
            {text('devices.update.install.hint', { name })}
          </Text>
        </>
      )}
    </>
  );
}

/**
 * An install: why it waits; how far it is, under way, as a bar when the device says how far, and
 * that it cannot be stopped, with no button; or why it failed. Its first line is a notice, which
 * screen readers say as the install moves from one step to the next.
 */
function InstallState({ install, name }: { install: App.Install; name: string }) {
  const text = useText();
  const { version } = install;
  const stage = stageOf(install);
  if (stage === 'waiting') {
    return (
      <Notice role="status">
        {text(`devices.update.waiting.${waitOf(install)}`, { version, name })}
      </Notice>
    );
  }
  if (stage === 'failed') {
    return (
      <View style={styles.lines}>
        <Notice role="status" ink="danger">
          {text('devices.update.failed', { version })}
        </Notice>
        <Text variant="caption" ink="textMuted">
          {text(`devices.update.failed.${failureOf(install)}`, { name })}
        </Text>
      </View>
    );
  }
  const doing = text(`devices.update.stage.${stage}`, { version });
  return (
    <View testID="update-install" style={styles.lines}>
      <View style={styles.row}>
        <Notice role="status" style={styles.grow}>
          {doing}
        </Notice>
        {install.progress === undefined && (
          // The line says what is under way: the dots are for the eyes.
          <View aria-hidden>
            <Pulse />
          </View>
        )}
      </View>
      {install.progress !== undefined && <Progress percent={install.progress} label={doing} />}
      <Text variant="caption" ink="textMuted">
        {text('devices.update.unstoppable')}
      </Text>
    </View>
  );
}

/**
 * The channel that the device follows. The owner and the members choose among the device's channels,
 * with a warning before any but `stable`, whose software is tested less; leaving one never
 * downgrades the device, which the page says (ADR-0016, decision 9). A channel that the app does
 * not know shows by its code.
 */
function Channel({
  update,
  channel,
  offer,
  name,
  pending,
  waiting,
  ask,
}: Asking & { update: App.UpdateState; channel: string }) {
  const text = useText();
  const offline = useOffline();
  const label = (code: string) => {
    const known = channelName(code);
    return known === undefined ? code : text(`devices.update.channel.${known}`);
  };
  const channels = channelsOf(update);
  if (!offer.configure || channels.length < 2) {
    return (
      <View style={styles.lines}>
        <Text variant="caption" ink="textMuted">
          {text('devices.update.channel')}
        </Text>
        <Text>{label(channel)}</Text>
      </View>
    );
  }
  const choosing = pending?.action === 'configure' ? pending.changes.channel : undefined;

  function choose(chosen: string) {
    const change = () => ask({ action: 'configure', changes: { channel: chosen } });
    if (chosen === STABLE) {
      change();
      return;
    }
    Alert.alert(
      text('devices.update.channel.join.title', { channel: label(chosen) }),
      text('devices.update.channel.join.message'),
      [
        { text: text('devices.device.cancel'), style: 'cancel' },
        { text: text('devices.update.channel.join.confirm'), onPress: change },
      ],
    );
  }

  return (
    <View style={styles.lines}>
      <ChoiceList
        testID="update-channel"
        label={text('devices.update.channel')}
        options={channels.map((code) => {
          const known = channelName(code);
          return {
            value: code,
            label: label(code),
            ...(known === undefined
              ? {}
              : { detail: text(`devices.update.channel.${known}.detail`) }),
          };
        })}
        value={choosing ?? channel}
        onChange={choose}
        busy={choosing !== undefined}
        disabled={offline || waiting || (pending !== undefined && choosing === undefined)}
      />
      <Text variant="caption" ink="textMuted">
        {text('devices.update.channel.leave', { name })}
      </Text>
    </View>
  );
}

/** The device's refusals of a request, which the page now shows as the device reports itself. */
const REFUSALS: readonly ProblemCode[] = [
  'device_not_connected',
  'device_unsupported',
  'update_unavailable',
  'update_in_progress',
  'unknown_channel',
];

/** What the page says of `error`, which an update request met. */
function refusal(text: Translate, error: Error, name: string): string {
  if (error instanceof Refused) {
    const code = REFUSALS.find((each) => error.is(each));
    if (code !== undefined) return text(`devices.update.refused.${code}`, { name });
    if (error.is('role_required')) return text('devices.device.not_allowed');
  }
  // Whatever came instead of the device's answer, the page follows the device, and says so: not
  // to try again, as after a request that changed nothing.
  if (late(error)) return text('devices.update.refused.timeout', { name });
  if (unknownOutcome(error)) return text('devices.update.refused.unanswered', { name });
  return text(failureMessage(error));
}

const styles = StyleSheet.create({
  section: { gap: SPACE.md },
  lines: { gap: SPACE.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  grow: { flex: 1 },
});
