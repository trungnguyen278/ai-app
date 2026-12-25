// SPDX-License-Identifier: MIT
// The simulated cloud's side of devices' updates, as ai-cloud's: SemVer's order; the lowest
// software that the cloud allows (the cloud link, Update required); the channel files that it
// reads, to tell devices of releases (Update notices); what it gives the app of a device's
// updates (the app API, Reading a home's devices: `update`); and the update requests that it
// relays to a device (Updating a device).
import type * as App from '@/src/shared/protocols/generated/app';

import { takeRates, type Context } from './context';
import type {
  ChannelFile,
  Description,
  Device,
  InstallReport,
  Release,
  State,
  UpdateAnswer,
  UpdateReport,
  UpdateRequest,
} from './model';
import { problem, typed } from './wire';

// SemVer's order.

/** A version as SemVer 2.0.0 reads it: its three numbers, and its pre-release's identifiers. */
interface Version {
  numbers: readonly bigint[];
  preRelease: readonly string[];
}

// SemVer 2.0.0's grammar, as its own regular expression has it ("Is there a suggested regular
// expression (RegEx) to check a SemVer string?", https://semver.org/spec/v2.0.0.html, read
// 2026-12-03): in ASCII, with no leading zero in a number, and nothing after the version.
const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;
const NUMERIC = /^\d+$/;

/** `text` as SemVer reads it: undefined if it cannot. */
export function readVersion(text: string): Version | undefined {
  const match = SEMVER.exec(text);
  if (match === null) return undefined;
  return {
    numbers: [BigInt(match[1]), BigInt(match[2]), BigInt(match[3])],
    preRelease: match[4] === undefined ? [] : match[4].split('.'),
  };
}

/**
 * Whether `a` is below `b` (negative), of the same precedence (zero) or above it (positive), by
 * SemVer 2.0.0's precedence (§11): numbers as integers of any size, a pre-release below its
 * normal version, its identifiers one by one, and build metadata not at all. Undefined if
 * either is not SemVer.
 */
export function compareVersions(a: string, b: string): number | undefined {
  const [first, second] = [readVersion(a), readVersion(b)];
  if (first === undefined || second === undefined) return undefined;
  for (let index = 0; index < 3; index++) {
    const order = compareNumbers(first.numbers[index], second.numbers[index]);
    if (order !== 0) return order;
  }
  const [mine, theirs] = [first.preRelease, second.preRelease];
  // A pre-release is below its normal version (§11.3).
  if (mine.length === 0 || theirs.length === 0) return theirs.length - mine.length;
  for (let index = 0; index < Math.min(mine.length, theirs.length); index++) {
    const order = compareIdentifiers(mine[index], theirs[index]);
    if (order !== 0) return order;
  }
  // A larger set of identifiers is above a smaller one, all before being equal (§11.4.4).
  return mine.length - theirs.length;
}

/** Numeric identifiers as numbers, below every alphanumeric one, and those in ASCII's order
 *  (§11.4). */
function compareIdentifiers(a: string, b: string): number {
  const [numeric, other] = [NUMERIC.test(a), NUMERIC.test(b)];
  if (numeric && other) return compareNumbers(BigInt(a), BigInt(b));
  if (numeric !== other) return numeric ? -1 : 1;
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function compareNumbers(a: bigint, b: bigint): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** Whether `software` is below `version`: a software that SemVer cannot read is below every
 *  version (the cloud link, Update required). */
function below(software: string, version: string): boolean {
  if (readVersion(software) === undefined) return true;
  return (compareVersions(software, version) ?? 0) < 0;
}

// Releases.

/**
 * The release that `file` offers a device on `channel` (the update channels, Choosing a
 * release): for its kind and model, compared as written; above its software, whose `from` its
 * software meets; the highest, and of those of the same precedence, the first listed. A file
 * of another channel offers none. Every release is in the simulated devices' phase.
 */
export function choose(
  file: ChannelFile | undefined,
  channel: string,
  device: Description,
): Release | undefined {
  if (file === undefined || file.channel !== channel) return undefined;
  let chosen: Release | undefined;
  for (const release of file.releases) {
    if (release.kind !== device.kind || release.model !== device.model) continue;
    if (readVersion(release.version) === undefined) continue;
    if (!below(device.software, release.version)) continue;
    if (release.from !== undefined && below(device.software, release.from)) continue;
    if (chosen === undefined || compareVersions(release.version, chosen.version)! > 0) {
      chosen = release;
    }
  }
  return chosen;
}

/**
 * Tell the device of the release that its channel's file offers it, as the cloud does after
 * each hello and once it reads a file: in a session of the cloud link 3.9 or later, when the
 * version is above the device's `available`, or it reports none, at most once a session (the
 * cloud link, Update notices).
 */
export function notice(state: State, device: Device): void {
  const channel = device.update?.channel;
  const { session, description } = device;
  if (session === undefined || description === undefined || channel === undefined) return;
  if (!speaksSince(device.sessionLink, REQUESTS_SINCE)) return;
  const offered = choose(state.channels.get(channel), channel, description);
  if (offered === undefined || device.noticed?.has(offered.version)) return;
  const available = device.update?.available;
  if (available !== undefined && !(compareVersions(offered.version, available)! > 0)) return;
  device.noticed?.add(offered.version);
  session.notice?.(channel, offered.version);
}

// What the app reads.

// The requests that a device takes, as the app API names them in `actions` (Reading a home's
// devices), and the cloud link that brings them (Update requests): 3.9.
const ACTIONS = ['install', 'cancel', 'configure'];
const REQUESTS_SINCE = [3, 9] as const;
// The cloud link that brings a device's update fields, `device.changed`'s `update` (Updates):
// 3.8; and the one that adds `channels` and an install's `waiting_for` to them: 3.9.
const UPDATE_SINCE = [3, 8] as const;
const CHANNELS_SINCE = [3, 9] as const;

/** Whether `link`, a version of the cloud link, is `since`, a major and a minor, or later. */
export function speaksSince(link: string | undefined, since: readonly [number, number]): boolean {
  const match = /^([0-9]+)\.([0-9]+)$/.exec(link ?? '');
  if (match === null) return false;
  const [major, minor] = [Number(match[1]), Number(match[2])];
  return major > since[0] || (major === since[0] && minor >= since[1]);
}

/** Whether the cloud would refuse `device`'s hello now: its software is below the lowest that
 *  the cloud allows for its kind and model, if it allows one (the cloud link, Update required). */
export function isRequired(state: State, device: Description): boolean {
  const lowest = state.lowests.get(lowestKey(device.kind, device.model));
  return lowest !== undefined && below(device.software, lowest);
}

export function lowestKey(kind: string, model: string): string {
  return `${kind}\n${model}`;
}

/**
 * The version of the cloud link by which the app API gives `device`'s update fields and
 * `actions`: that of its latest session, or, while it is `required`, and so has no session, that
 * of its latest hello, which the cloud keeps as it refuses it (the app API 1.23, Reading a home's
 * devices; ai-platform ADR-0035, decision 4).
 */
function givenBy(state: State, device: Device): string | undefined {
  const { description } = device;
  const required = description !== undefined && isRequired(state, description);
  return required ? device.link : device.sessionLink;
}

/**
 * Whether `device` takes update requests: `givenBy`'s version is the cloud link 3.9 or later,
 * and its latest hello carries `update`, which only a device that updates itself sends (the app
 * API 1.23, Reading a home's devices: `actions`).
 */
export function takesRequests(state: State, device: Device): boolean {
  return device.update !== undefined && speaksSince(givenBy(state, device), REQUESTS_SINCE);
}

/**
 * What the app API gives of `report`, a device's update fields as the cloud keeps them, by
 * `link`, `givenBy`'s version: none before the cloud link 3.8, and neither `channels` nor an
 * install's `waiting_for` before 3.9 (the app API 1.23, Reading a home's devices: `update`).
 * The fields that the cloud keeps may come from a hello that it refused, of a later version than
 * the session that the device had.
 */
function givenOf(report: UpdateReport, link: string | undefined): UpdateReport {
  if (!speaksSince(link, UPDATE_SINCE)) return {};
  if (speaksSince(link, CHANNELS_SINCE)) return report;
  const { channel, automatic, available, install } = report;
  return {
    ...(channel === undefined ? {} : { channel }),
    ...(automatic === undefined ? {} : { automatic }),
    ...(available === undefined ? {} : { available }),
    ...(install === undefined ? {} : { install: withoutWaitingFor(install) }),
  };
}

function withoutWaitingFor(install: InstallReport): InstallReport {
  const { version, state, progress, error } = install;
  return {
    version,
    state,
    ...(progress === undefined ? {} : { progress }),
    ...(error === undefined ? {} : { error }),
  };
}

/** The device's `update` as the app reads it: absent until its first hello, and its fields by
 *  `givenBy`'s version. */
export function updateAnswer(state: State, device: Device): App.UpdateState | undefined {
  const { description } = device;
  if (description === undefined) return undefined;
  const report = givenOf(device.update ?? {}, givenBy(state, device));
  const notes =
    report.available === undefined || report.channel === undefined
      ? undefined
      : state.channels
          .get(report.channel)
          ?.releases.find(
            (release) =>
              release.kind === description.kind &&
              release.model === description.model &&
              release.version === report.available,
          )?.notes;
  return {
    required: isRequired(state, description),
    ...report,
    ...(notes === undefined ? {} : { notes }),
    ...(takesRequests(state, device) ? { actions: [...ACTIONS] } : {}),
  };
}

/** The fields of a device's `update` that the cloud knows: it drops any other (the app API,
 *  Reading a home's devices). */
export function known(update: UpdateReport): UpdateReport {
  const { channel, channels, automatic, available, install } = update;
  return {
    ...(channel === undefined ? {} : { channel }),
    ...(channels === undefined ? {} : { channels: [...channels] }),
    ...(automatic === undefined ? {} : { automatic }),
    ...(available === undefined ? {} : { available }),
    ...(install === undefined ? {} : { install: knownInstall(install) }),
  };
}

function knownInstall(install: InstallReport): InstallReport {
  const { version, state, waiting_for, progress, error } = install;
  return {
    version,
    state,
    ...(waiting_for === undefined ? {} : { waiting_for }),
    ...(progress === undefined ? {} : { progress }),
    ...(error === undefined ? {} : { error }),
  };
}

// The update requests.

// What a device answers to a request it does not take (the cloud link, Update requests; Drop
// In, since 3.15), and the device's refusals that the app API passes on as they are (Updating a
// device).
export const NOT_SUPPORTED = 'not_supported';
const REFUSALS = ['update_unavailable', 'update_in_progress', 'unknown_channel'] as const;

/**
 * Count a request that the cloud is about to relay to `device` for `accountId` against the rates
 * of the requests relayed, `relay_rate` for the account and `device_relay_rate` for the device,
 * which take it both or neither: past either, `429`, and the device is not asked (the app API
 * 1.22, How often a device is asked). It comes after the request's other problems, and before
 * the device is asked.
 */
export function countRelay(context: Context, accountId: string, device: Device): void {
  takeRates(context, [
    ['relay', accountId, context.settings.relay_rate],
    ['device relay', device.id, context.settings.device_relay_rate],
  ]);
}

/**
 * Relay `request` to the device, for `accountId`, which `device_not_connected` refuses if its
 * control channel is closed, and the rates of the requests relayed past them, and wait for its
 * answer, `device_answer_timeout` at most: `504` past it, also when the device's connection is
 * lost meanwhile (the app API 1.13, Updating a device: The cloud's wait). Its answer sets its
 * `update` whenever it comes, as every `device.changed` does; a refusal is the app's problem of
 * that code, and `not_supported` is `device_unsupported`.
 */
export async function relay(
  context: Context,
  accountId: string,
  device: Device,
  request: UpdateRequest,
) {
  if (!takesRequests(context.state, device)) {
    throw typed('device_unsupported', 'the device takes no update request');
  }
  const { session } = device;
  if (session === undefined) throw typed('device_not_connected', 'the device is not connected');
  countRelay(context, accountId, device);
  const asked: Promise<UpdateAnswer> = session.answer?.(request) ?? notSupported();
  const answered = asked.then((answer) => {
    if ('update' in answer) device.update = known(answer.update);
    return answer;
  });
  const answer = await answerWithin(context, answered);
  if (answer === undefined) throw problem(504, 'the device did not answer in time');
  if ('update' in answer) return;
  if (answer.error === NOT_SUPPORTED) {
    throw typed('device_unsupported', 'the device takes no update request');
  }
  const refusal = REFUSALS.find((code) => code === answer.error);
  if (refusal === undefined) {
    throw new Error('a simulated device answered an error that the cloud link does not have');
  }
  throw typed(refusal, 'the device refused the request');
}

async function notSupported(): Promise<UpdateAnswer> {
  return { error: NOT_SUPPORTED };
}

/** What `answered` gives within `device_answer_timeout`, or undefined past it, or once `gone`
 *  aborts: the wait for a device's answer to a request that the cloud relays (the app API 1.13,
 *  The cloud's wait). */
export async function answerWithin<T>(context: Context, answered: Promise<T>, gone?: AbortSignal) {
  const stop = new AbortController();
  gone?.addEventListener('abort', () => stop.abort());
  const timedOut = context
    .sleep(context.settings.device_answer_timeout, stop.signal)
    .then(() => undefined);
  const answer = await Promise.race([answered, timedOut]);
  stop.abort();
  return answer;
}

// What the cloud's operator and its update channels change.

/**
 * Allow no software below `software` for devices of `kind` and `model`, or allow any, if it is
 * undefined: the cloud ends with `bye` `update_required` every session that it would no longer
 * open (the cloud link, Update required).
 */
export function setLowest(
  state: State,
  kind: string,
  model: string,
  software: string | undefined,
): void {
  const key = lowestKey(kind, model);
  if (software === undefined) state.lowests.delete(key);
  else state.lowests.set(key, software);
  for (const device of state.devices.values()) {
    const { session, description } = device;
    if (session === undefined || description === undefined) continue;
    if (!isRequired(state, description)) continue;
    device.session = undefined;
    device.connected = false;
    session.bye?.('update_required');
  }
}

/** The cloud reads a channel's file, and tells each device in a session of the release that it
 *  offers it (the cloud link, Update notices). */
export function readChannel(state: State, file: ChannelFile): void {
  state.channels.set(file.channel, file);
  for (const device of state.devices.values()) notice(state, device);
}
