// SPDX-License-Identifier: MIT
// A device's updates as the app shows them, and what its owner may ask of it (the app API,
// Reading a home's devices and Updating a device; ai-platform ADR-0016, decision 9, and
// ADR-0017).
import type { App } from '@/src/shared/protocols';

/** An install's states that the app tells apart: it shows one that it does not know as under
 *  way (`moving`), as the app API asks. */
export type Stage = 'waiting' | 'downloading' | 'installing' | 'restarting' | 'moving' | 'failed';

const STAGES: readonly Stage[] = ['waiting', 'downloading', 'installing', 'restarting', 'failed'];

/** Why an install waits: one that the app does not know is a wait all the same (`other`). */
export type Wait = 'idle' | 'charger' | 'other';

const WAITS: readonly Wait[] = ['idle', 'charger'];

/** Why an install failed: one that the app does not know is a failure all the same (`other`). */
export type Failure =
  'download_failed' | 'invalid_update' | 'install_failed' | 'rolled_back' | 'other';

const FAILURES: readonly Failure[] = [
  'download_failed',
  'invalid_update',
  'install_failed',
  'rolled_back',
];

/** The channels whose names the app knows: it shows any other by its code. */
export type KnownChannel = 'stable' | 'beta';

const CHANNELS: readonly KnownChannel[] = ['stable', 'beta'];

/** The channel that a device follows unless someone chose another (ADR-0016, decision 9). */
export const STABLE: KnownChannel = 'stable';

function known<T extends string>(code: string | undefined, codes: readonly T[]): T | undefined {
  return codes.find((each) => each === code);
}

export function stageOf(install: App.Install): Stage {
  return known(install.state, STAGES) ?? 'moving';
}

export function waitOf(install: App.Install): Wait {
  return known(install.waiting_for, WAITS) ?? 'other';
}

export function failureOf(install: App.Install): Failure {
  return known(install.error, FAILURES) ?? 'other';
}

/** The name of `channel` in the catalogs, if the app knows it. */
export function channelName(channel: string): KnownChannel | undefined {
  return known(channel, CHANNELS);
}

/** Whether the install has started, and can no longer be cancelled: in any state but waiting
 *  and failed (the cloud link, Update requests). */
export function started(install: App.Install): boolean {
  const stage = stageOf(install);
  return stage !== 'waiting' && stage !== 'failed';
}

/**
 * Whether the device reports its updates, as only a device that updates itself does: a device
 * whose `update` is the cloud's alone shows none, though the cloud may require one.
 */
export function updatesItself(update: App.UpdateState | undefined): update is App.UpdateState {
  return (
    update !== undefined &&
    (update.channel !== undefined ||
      update.automatic !== undefined ||
      update.available !== undefined ||
      update.install !== undefined)
  );
}

/**
 * Whether a page that shows the device follows its update by reading it again: while the cloud
 * requires one, and while an install waits or is under way, whose end the device reports.
 */
export function following(device: App.Device | undefined): boolean {
  const update = device?.update;
  if (update === undefined) return false;
  return update.required || (update.install !== undefined && stageOf(update.install) !== 'failed');
}

/** What a person of the home may ask of a device now (the app API, Updating a device). */
export interface Offers {
  /** The version to install: the device's `available`. */
  install?: string;
  /** The version whose install waits, to cancel. */
  cancel?: string;
  /** Its automatic updates and its channel. */
  configure: boolean;
}

const NONE: Offers = { configure: false };

/**
 * What `device` takes now, for someone who may manage it: only the requests that its `actions`
 * name, which the cloud gives only for a device that updates itself and speaks them, and only
 * while it is connected, for the cloud relays each request at once. None while the cloud requires
 * an update, which the device installs by itself and which cannot be cancelled: its session is
 * closed then. Installing is offered while the device reports a version, unless its install has
 * started, or waits already; it replaces an install of another version that waits, and retries
 * one that failed. Cancelling is offered while an install waits.
 */
export function offers(device: App.Device): Offers {
  const { update } = device;
  if (!device.connected || update === undefined || update.required) return NONE;
  const actions = update.actions ?? [];
  const { available, install } = update;
  const waiting = install !== undefined && stageOf(install) === 'waiting';
  const asked =
    install !== undefined && (started(install) || (waiting && install.version === available));
  return {
    ...(actions.includes('install') && available !== undefined && !asked
      ? { install: available }
      : {}),
    ...(actions.includes('cancel') && waiting ? { cancel: install.version } : {}),
    configure: actions.includes('configure'),
  };
}

/**
 * Whether the device installs an update that the cloud requires whatever its automatic updates:
 * a device of the cloud link 3.9 or later that updates itself, which the cloud marks with the
 * requests that it takes, `actions` (the app API 1.11, Reading a home's devices). Since 1.23, the
 * cloud gives them by the version of the device's latest session, or, while the device is
 * `required`, and so has no session, by its latest `hello`, which the cloud refused and keeps
 * (ai-platform ADR-0035). The app reads it twice:
 * - for how a required update installs (`requiredInstall`), which counts only while the device
 *   is `required`, when `actions` follows that `hello`, and says what the device runs;
 * - for the words of the automatic switch, whatever `required` (`Updates`): a device of 3.9 or
 *   later in a session that a cloud of before began at an older version has no `actions` until
 *   its next one, and the words then leave out that an update that it needs installs either way,
 *   which says nothing untrue.
 */
export function installsRequired(update: App.UpdateState): boolean {
  return (update.actions ?? []).length > 0;
}

/** How a device installs an update that the cloud requires. */
export type RequiredInstall = 'itself' | 'asked' | 'elsewhere';

/**
 * How the device installs an update that the cloud requires (the cloud link 3.9, Update required),
 * by its update fields and `actions`, which follow the hello that the cloud refused (the app API
 * 1.23): by itself if it is of the cloud link 3.9 or later, or of 3.8 with its automatic updates on;
 * once someone asks on the device, if they are off; and some other way, as its maker explains,
 * if it does not update itself.
 */
export function requiredInstall(update: App.UpdateState | undefined): RequiredInstall {
  if (update === undefined) return 'elsewhere';
  if (installsRequired(update) || update.automatic === true) return 'itself';
  return update.automatic === false ? 'asked' : 'elsewhere';
}

/**
 * Whether the device would take requests, if it were connected: what a page says of a device
 * that is not, whose controls come back once it is.
 */
export function takesRequests(device: App.Device): boolean {
  const update = device.update;
  return update !== undefined && !update.required && (update.actions ?? []).length > 0;
}

/** The channels to choose among: the device's, with the one it follows, if it left that out. */
export function channelsOf(update: App.UpdateState): string[] {
  const channels = update.channels ?? [];
  if (update.channel === undefined || channels.includes(update.channel)) return channels;
  return [update.channel, ...channels];
}
