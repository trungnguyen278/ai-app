// SPDX-License-Identifier: MIT
// A simulated device's side of its updates (the cloud link, Updates, Update notices, Update
// requests and Update required; the update channels): what it reports, the releases that it
// chooses from its channel's file, the update requests that it answers, and its installs, which
// take a step at a time; its Drop In setting, which the cloud relays alike, and the Drop Ins that
// it takes and ends (3.15, Drop In); and its set-up, which it reports, and which the cloud asks it
// to open (3.16, Opening set-up); and the registration that its assertion names, for which its
// home may hold it (3.17, Held for its home). The studio's simulated devices update so, and tests
// drive one.
import { choose, compareVersions, readVersion } from './updates';
import type { HelloAnswer } from './devices';
import type {
  ChannelFile,
  Description,
  DeviceSession,
  DropInAnswer,
  DropInJoin,
  DropInReport,
  DropInStart,
  Hello,
  InstallReport,
  SetupAnswer,
  SetupReport,
  UpdateAnswer,
  UpdateReport,
  UpdateRequest,
} from './model';
import type { PublicJwk } from './registration';

/** The cloud as a simulated device reaches it: its side of the cloud link, and the update
 *  channels' files, which their publisher serves. */
export interface DeviceCloud {
  connectDevice(
    key: PublicJwk,
    hello: Hello,
    session: DeviceSession,
    registration?: string,
  ): HelloAnswer;
  reportUpdate(key: PublicJwk, update: UpdateReport): void;
  reportDropIn(key: PublicJwk, dropIn: DropInReport): void;
  reportAllowedClasses(key: PublicJwk, classes: string[]): void;
  reportSetup(key: PublicJwk, setup: SetupReport): void;
  endConversation(key: PublicJwk, conversation: string, reason: string): void;
  channelFile(channel: string): ChannelFile | undefined;
}

export interface SimulatedUpdaterOptions {
  cloud: DeviceCloud;
  /** The key that the device registered. */
  key: PublicJwk;
  /** The `jti` of the registration that the device signed last, which its assertion names (the
   *  cloud link 3.17), if it keeps one. */
  registration?: string;
  /** What the device is, and the software that it runs at first. */
  device: Description;
  /** Seconds that each step of an install takes, and between the hellos of a device that the
   *  cloud refused. */
  step: number;
  /** Runs `act` in `seconds`, and gives what cancels it: `setTimeout` by default. */
  schedule?: Schedule;
  /** Its session ended for good: the cloud revoked it, or knows it no more. An install under way
   *  goes on, as the robot's does. */
  onGone?: () => void;
  /** Its home holds it (`authorization_pending`), and it opened no session: it says hello no
   *  more, and the device asks again when it chooses (the cloud link 3.17, Held for its home). An
   *  install under way goes on. */
  onHeld?: () => void;
  /** It restarted into the version that it installed, and connects again as it does at each
   *  start: as the robot's link asks its server for a token, and says hello (ai-robot
   *  `adapters/websocket/cloud.py`, `_turn`). It says hello itself by default. */
  onRestart?: () => void;
  /** Its set-up, if it opens set-up on request: its hello carries it, and the cloud's
   *  `setup.open` reaches it. */
  setup?: DeviceSetUp;
  /** What the device keeps whatever its server says, which its updates read and change: one of
   *  its own by default. */
  state?: DeviceState;
}

/**
 * What a device keeps whatever its server says, from one of its sessions' updates to the next: its
 * owner's switch for its `privacy` class, which the owner sets at the device alone (SEC-9), and
 * whether it is busy, on its charger and muted. A hold or a removal leaves them as they are, as
 * the robot keeps its settings while its binding changes (ai-robot `modules/cloud.py`, `_bind`,
 * which takes only its Drop In setting with the registration).
 */
export interface DeviceState {
  privacy: boolean;
  busy: boolean;
  charging: boolean;
  muted: boolean;
}

/** A device's state as it starts: its `privacy` class allowed, idle, on its charger, unmuted. */
export function deviceState(): DeviceState {
  return { privacy: true, busy: false, charging: true, muted: false };
}

/** A device's set-up, as its session on the cloud link carries it (3.16, Opening set-up):
 *  whether it is open, and the cloud's request to open it, which the device answers. */
export interface DeviceSetUp {
  readonly open: boolean;
  openSetup(): Promise<SetupAnswer>;
}

/** Runs `act` in `seconds`, and gives what cancels it. */
export type Schedule = (seconds: number, act: () => void) => () => void;

// The version of the cloud link that the simulated devices speak: 3.17, which carries the update
// requests and notices, since 3.9, Drop In, since 3.15, opening set-up, since 3.16, and the
// registration that each assertion names, since 3.17 (ai-platform, protocols/cloud).
export const LINK = '3.17';
// The safety classes that a device's owner may allow (the cloud link, Capabilities; SEC-8): it
// takes a Drop In only while `privacy` is allowed.
const INFORMATIONAL = 'informational';
const PRIVACY = 'privacy';
// How a device refuses a Drop In, and why it ends one (the cloud link 3.15, Drop In: Its end).
const NOT_ALLOWED = 'not_allowed';
const BUSY = 'busy';
const USER = 'user';
const MUTED = 'muted';
// The channels that they can follow, `stable` first, their default (the app API, Updating a
// device: `channel`).
const CHANNELS = ['stable', 'beta'];
// Automatic updates start on, as on the robot (the app API, Updating a device: `automatic`).
const AUTOMATIC = true;
// An install's steps once started, with its progress, and the step at which a failure set
// with `failNext` comes (the cloud link, `install`).
const STEPS: readonly (readonly [string, number | undefined])[] = [
  ['downloading', 0],
  ['downloading', 50],
  ['installing', 0],
  ['installing', 50],
  ['restarting', undefined],
];
const FAILING_STEP = 2;
// Why an install waits: until the device has finished what it does, or is on its charger
// (the cloud link, `waiting_for`).
const IDLE = 'idle';
const CHARGER = 'charger';

/** Its session after each answer to its hello: `authorization_pending` holds it, and opens none
 *  (the cloud link 3.17, Held for its home). */
const LINKS = {
  hello: 'open',
  update_required: 'refused',
  invalid_client: 'gone',
  authorization_pending: 'held',
} as const satisfies Record<HelloAnswer, string>;

/** Who chose an install: its owner, the device by itself, or the cloud, which requires it. */
type Origin = 'owner' | 'self' | 'required';

/** A simulated device's updates, as the device keeps and reports them. */
export class SimulatedUpdater implements DeviceSession {
  private cloud: DeviceCloud;
  private readonly key: PublicJwk;
  private registration: string | undefined;
  private readonly device: Description;
  private readonly step: number;
  private readonly schedule: Schedule;
  private readonly onGone: () => void;
  private readonly onHeld: () => void;
  private readonly onRestart: () => void;
  private readonly setup: DeviceSetUp | undefined;
  private readonly watchers = new Set<() => void>();
  /** Its session: open, refused with `update_required`, ended for good, held by its home, or not
   *  begun. */
  private link: 'open' | 'refused' | 'gone' | 'held' | 'none' = 'none';
  private stopTicking: (() => void) | undefined;
  private steps = 0;
  /** Who chose its install, if it has one. */
  private origin: Origin | undefined;
  /** The version whose install its owner cancelled: its own installs take only one above it. */
  private cancelled: string | undefined;

  private readonly state: DeviceState;

  /** Its owner's choices, which go with the registration that bound it (the cloud link, Update
   *  requests). */
  channel = CHANNELS[0];
  automatic = AUTOMATIC;
  available: string | undefined;
  install: InstallReport | undefined;
  /** The error that its next install fails with, at its install step, if any. */
  failNext: string | undefined;
  /** Its Drop In setting, off until a person of the home turns it on in the app, which goes with
   *  the registration too (the cloud link 3.15, Drop In: Its setting). */
  dropIn = false;
  /** The Drop In under way on it, with the name of the person who listens, which its sign
   *  shows. */
  dropInFrom: { conversation: string; name: string } | undefined;

  constructor(options: SimulatedUpdaterOptions) {
    this.cloud = options.cloud;
    this.key = options.key;
    this.registration = options.registration;
    this.state = options.state ?? deviceState();
    this.device = { ...options.device };
    this.step = options.step;
    this.schedule = options.schedule ?? afterSeconds;
    this.onGone = options.onGone ?? (() => {});
    this.onHeld = options.onHeld ?? (() => {});
    this.onRestart = options.onRestart ?? (() => this.hello());
    const { setup } = options;
    this.setup = setup;
    // A device that does not open set-up on request has no answer to `setup.open`.
    if (setup !== undefined) this.openSetup = () => setup.openSetup();
  }

  /** The software that it runs. */
  get software(): string {
    return this.device.software;
  }

  /** Whether it is busy, as in a conversation: an install waits until it is idle. */
  get busy(): boolean {
    return this.state.busy;
  }

  /** Whether it is on its charger: an install waits until it is. */
  get charging(): boolean {
    return this.state.charging;
  }

  /** Whether its owner allows its `privacy` class, which a Drop In needs too. */
  get privacy(): boolean {
    return this.state.privacy;
  }

  /** Whether its microphone is muted: it refuses a Drop In then, and muting ends one. */
  get muted(): boolean {
    return this.state.muted;
  }

  /** Whether the cloud refused its software. */
  get required(): boolean {
    return this.link === 'refused';
  }

  /** Whether its session is open. */
  get connected(): boolean {
    return this.link === 'open';
  }

  /** Tells `watcher` each time what it reports may have changed. */
  subscribe(watcher: () => void): () => void {
    this.watchers.add(watcher);
    return () => {
      this.watchers.delete(watcher);
    };
  }

  /** It connects, and says hello: the cloud's answer. A device connects again so, keeping its
   *  installs, and its owner's choices and its Drop In setting while it is bound, as the robot's
   *  modules keep them while its link opens one session after another; `to`, its server and the
   *  registration that its requests name, if set-up has given it others since. */
  connect(to?: { cloud: DeviceCloud; registration: string | undefined }): HelloAnswer {
    if (to !== undefined) {
      this.cloud = to.cloud;
      this.registration = to.registration;
    }
    return this.hello();
  }

  /**
   * It is no longer bound: its home holds it, or the cloud knows it no more. Its owner's choices go
   * with their registration, and with them an install that they chose and that waits, as the
   * robot's updates forget them (ai-robot `modules/updates.py`, `_forget`; the cloud link,
   * Update requests), and its Drop In setting goes too (`modules/cloud.py`, `_bind`). An install
   * under way, one that waits but that its owner did not choose, and the last that failed stay.
   * Following its default channel again, it reads that channel's file; otherwise it chooses again
   * from what it read last, as the robot's `_moved` and `_review` do.
   */
  forget(): void {
    if (this.origin === 'owner' && this.install?.state === 'waiting') {
      this.install = undefined;
      this.origin = undefined;
    }
    this.automatic = AUTOMATIC;
    this.cancelled = undefined;
    this.dropIn = false;
    if (this.channel !== CHANNELS[0]) {
      this.channel = CHANNELS[0];
      this.available = undefined;
      this.schedule(0, () => this.reread());
    } else {
      this.consider();
    }
    this.publish();
    this.tick(false);
  }

  /** Its owner asks on the device to install `available`: after a failure, a retry. */
  installOnDevice(): void {
    const { available, install } = this;
    if (available === undefined || (install !== undefined && started(install))) return;
    this.queue(available, this.required ? 'required' : 'owner');
    this.publish();
    this.tick(false);
  }

  /** It stops, as when it is switched off: its timers with it. */
  stop(): void {
    this.stopTicking?.();
    this.stopTicking = undefined;
  }

  /** It is busy, or idle again: an install that waits for it starts once it is idle. */
  setBusy(busy: boolean): void {
    this.state.busy = busy;
    this.holdsChanged();
  }

  /** It leaves its charger, or goes back to it. */
  setCharging(charging: boolean): void {
    this.state.charging = charging;
    this.holdsChanged();
  }

  /** Its own settings turn its Drop In off, and never on, since anyone at the device can open
   *  them (the cloud link 3.15, Drop In): it tells the cloud in its session. */
  turnOffDropIn(): void {
    this.dropIn = false;
    this.endDropIn(NOT_ALLOWED);
    if (this.link === 'open') this.cloud.reportDropIn(this.key, { on: false });
    this.changed();
  }

  /** Its owner allows its `privacy` class, or no longer, which ends a Drop In under way: it tells
   *  the cloud in its session. */
  setPrivacy(allowed: boolean): void {
    this.state.privacy = allowed;
    if (!allowed) this.endDropIn(NOT_ALLOWED);
    if (this.link === 'open') this.cloud.reportAllowedClasses(this.key, this.classes());
    this.changed();
  }

  /** Someone at the device mutes its microphone, which ends a Drop In under way, or unmutes it. */
  setMuted(muted: boolean): void {
    this.state.muted = muted;
    if (muted) this.endDropIn(MUTED);
    this.changed();
  }

  /** Someone at the device touches it to end the Drop In under way. */
  hangUp(): void {
    this.endDropIn(USER);
    this.changed();
  }

  /** Its next install fails with `error`, at its install step; or none does. */
  setFailing(error: string | undefined): void {
    this.failNext = error;
    this.changed();
  }

  // Its session (DeviceSession).

  openSetup?: () => Promise<SetupAnswer>;

  async answer(request: UpdateRequest): Promise<UpdateAnswer> {
    const answer = this.decide(request);
    this.tick(false);
    this.changed();
    return answer;
  }

  async configureDropIn(on: boolean): Promise<DropInAnswer> {
    this.dropIn = on;
    if (!on) this.endDropIn(NOT_ALLOWED);
    this.changed();
    return { drop_in: { on } };
  }

  /** It decides, whatever the cloud says: it refuses while its setting or its `privacy` class is
   *  off, or it is muted, without telling them apart, and while it is in a conversation. It joins
   *  the room at once, chimes and shows who listens. */
  async startDropIn(start: DropInStart): Promise<DropInJoin> {
    if (!this.dropIn || !this.privacy || this.muted) return { error: NOT_ALLOWED };
    if (this.busy || this.dropInFrom !== undefined) return { error: BUSY };
    this.dropInFrom = { conversation: start.conversation, name: start.name };
    this.changed();
    return { joined: true };
  }

  endConversation(conversation: string): void {
    if (this.dropInFrom?.conversation !== conversation) return;
    this.dropInFrom = undefined;
    this.changed();
  }

  notice(channel: string, version: string): void {
    // It acts on its channel's file, never on the notice (SEC-11), and ignores a notice of
    // another channel, or of a version that it knows.
    if (channel !== this.channel || version === this.available) return;
    // It reads the file once the hello that brought the notice is over.
    this.schedule(0, () => this.reread());
  }

  bye(reason: string): void {
    this.link = reason === 'update_required' ? 'refused' : 'gone';
    if (this.link === 'gone') {
      this.onGone();
      return;
    }
    // Refused, it looks for an update at once, and installs it by itself (Update required).
    this.read();
    this.tick(false);
    this.changed();
  }

  // What it reports.

  /** Its `update`, as its hello and its `device.changed` carry it. */
  report(): UpdateReport {
    return {
      channel: this.channel,
      channels: [...CHANNELS],
      automatic: this.automatic,
      ...(this.available === undefined ? {} : { available: this.available }),
      ...(this.install === undefined ? {} : { install: { ...this.install } }),
    };
  }

  /** The safety classes that its owner allows, as its hello and its `device.changed` carry them. */
  classes(): string[] {
    return this.privacy ? [INFORMATIONAL, PRIVACY] : [INFORMATIONAL];
  }

  private hello(): HelloAnswer {
    const answer = this.cloud.connectDevice(
      this.key,
      {
        ...this.device,
        link: LINK,
        update: this.report(),
        drop_in: { on: this.dropIn },
        allowed_classes: this.classes(),
        ...(this.setup === undefined ? {} : { setup: { open: this.setup.open } }),
      },
      this,
      this.registration,
    );
    this.link = LINKS[answer];
    if (this.link === 'gone') {
      this.onGone();
    } else if (this.link === 'held') {
      this.onHeld();
    } else {
      // Refused, it looks for an update at once, and installs it by itself (Update required).
      if (this.link === 'refused') this.read();
      this.tick(false);
    }
    this.changed();
    return answer;
  }

  /** What it reports goes to the cloud: in a `device.changed` in its session, or in its next
   *  hello, if the cloud refused it. */
  private publish(): void {
    if (this.link === 'open') this.cloud.reportUpdate(this.key, this.report());
    if (this.link === 'refused') this.hello();
    this.changed();
  }

  private changed(): void {
    for (const watcher of this.watchers) watcher();
  }

  /** It ends its Drop In under way, if any, with `reason`: in its session, if it is open. */
  private endDropIn(reason: string): void {
    const { dropInFrom } = this;
    if (dropInFrom === undefined) return;
    this.dropInFrom = undefined;
    if (this.link === 'open') this.cloud.endConversation(this.key, dropInFrom.conversation, reason);
  }

  // The update requests (the cloud link, Update requests).

  private decide(request: UpdateRequest): UpdateAnswer {
    if (request.type === 'update.configure') {
      return this.askConfigure(request.automatic, request.channel);
    }
    return request.type === 'update.install'
      ? this.askInstall(request.version)
      : this.askCancel(request.version);
  }

  private askInstall(version: string): UpdateAnswer {
    const { install } = this;
    if (install?.version === version && install.state !== 'failed') {
      // An install that it chose by itself becomes one that its owner asked for.
      if (this.origin === 'self') this.origin = 'owner';
      return this.reply();
    }
    if (version !== this.available) return { error: 'update_unavailable' };
    if (install !== undefined && started(install)) return { error: 'update_in_progress' };
    this.cancelled = undefined;
    this.queue(version, 'owner');
    return this.reply();
  }

  private askCancel(version: string): UpdateAnswer {
    const { install } = this;
    if (install?.version !== version || install.state === 'failed') return this.reply();
    if (started(install)) return { error: 'update_in_progress' };
    if (this.origin !== 'required') {
      this.install = undefined;
      this.origin = undefined;
      this.cancelled = version;
    }
    return this.reply();
  }

  private askConfigure(automatic?: boolean, channel?: string): UpdateAnswer {
    if (channel !== undefined && !CHANNELS.includes(channel)) return { error: 'unknown_channel' };
    if (automatic !== undefined) {
      this.automatic = automatic;
      // Turned off, it drops an install that it chose by itself and that waits.
      if (!automatic && this.install?.state === 'waiting' && this.origin === 'self') {
        this.install = undefined;
        this.origin = undefined;
      }
    }
    if (channel !== undefined && channel !== this.channel) {
      // It answers at once, then reads the new channel's file (Changing channel).
      this.channel = channel;
      this.available = undefined;
      this.schedule(0, () => this.reread());
    } else {
      this.consider();
    }
    return this.reply();
  }

  private reply(): UpdateAnswer {
    return { update: this.report() };
  }

  // Its releases and its installs.

  /** It reads its channel's file, and chooses from it (the update channels, Reading the file). */
  private read(): void {
    const file = this.cloud.channelFile(this.channel);
    this.available = choose(file, this.channel, this.device)?.version;
    // An install that waits is dropped once the file no longer passes its release, unless the
    // cloud requires it.
    const { install } = this;
    if (install?.state === 'waiting' && this.origin !== 'required' && !this.passes(file, install)) {
      this.install = undefined;
      this.origin = undefined;
    }
    this.consider();
  }

  /** It reads its channel's file, reports what it chose, and installs it if it does. */
  private reread(): void {
    this.read();
    this.publish();
    this.tick(false);
  }

  private passes(file: ChannelFile | undefined, install: InstallReport): boolean {
    if (file === undefined || file.channel !== this.channel) return false;
    const listed = file.releases.filter((release) => release.version === install.version);
    return listed.some(
      (release) =>
        choose({ channel: file.channel, releases: [release] }, this.channel, this.device) !==
        undefined,
    );
  }

  /** It installs `available` by itself: always while the cloud refuses it; otherwise if its
   *  automatic updates are on, and the version is above one whose install its owner cancelled. */
  private consider(): void {
    const { available } = this;
    if (available === undefined || this.install !== undefined) return;
    if (this.required) {
      this.queue(available, 'required');
    } else if (
      this.automatic &&
      (this.cancelled === undefined || compareVersions(available, this.cancelled)! > 0)
    ) {
      this.queue(available, 'self');
    }
  }

  /** It queues an install of `version`, which starts at once if it is in a safe state. */
  private queue(version: string, origin: Origin): void {
    this.origin = origin;
    this.install = { version, state: 'waiting' };
    this.steps = 0;
    this.holdsChanged(false);
  }

  /** An install that waits starts, or says why it still waits. */
  private holdsChanged(publish = true): void {
    const { install } = this;
    if (install?.state === 'waiting') {
      const reason = this.busy ? IDLE : !this.charging ? CHARGER : undefined;
      if (reason === undefined) this.advance();
      else this.install = { version: install.version, state: 'waiting', waiting_for: reason };
    }
    if (publish) {
      this.publish();
      this.tick(false);
    }
  }

  /** Its install takes its next step: once restarted, it runs the new version, and says hello. */
  private advance(): void {
    const { install } = this;
    if (install === undefined) return;
    if (this.steps === FAILING_STEP && this.failNext !== undefined) {
      this.install = { version: install.version, state: 'failed', error: this.failNext };
      this.failNext = undefined;
      this.origin = undefined;
      return;
    }
    if (this.steps < STEPS.length) {
      const [state, progress] = STEPS[this.steps++];
      this.install = {
        version: install.version,
        state,
        ...(progress === undefined ? {} : { progress }),
      };
      return;
    }
    this.device.software = install.version;
    this.install = undefined;
    this.origin = undefined;
    this.available = choose(
      this.cloud.channelFile(this.channel),
      this.channel,
      this.device,
    )?.version;
    this.link = 'none';
  }

  /** Its clock: each step, its install advances, and a device that the cloud refused says
   *  hello again; one that has restarted connects again. */
  private tick(act = true): void {
    if (act) {
      this.stopTicking = undefined;
      if (this.install !== undefined && started(this.install)) this.advance();
      if (this.link === 'none') this.onRestart();
      else this.publish();
    }
    const busy = (this.install !== undefined && started(this.install)) || this.link === 'refused';
    if (busy && this.stopTicking === undefined) {
      this.stopTicking = this.schedule(this.step, () => this.tick());
    }
  }
}

/** Whether an install has started: in any state but waiting and failed. */
function started(install: InstallReport): boolean {
  return install.state !== 'waiting' && install.state !== 'failed';
}

/**
 * A version above each of `versions` that SemVer reads, for the studio to publish: the next
 * minor version, as a pre-release named after the channel on any channel but the default, as
 * `0.9.0-beta.1` on `beta`.
 */
export function nextVersion(versions: readonly string[], channel: string): string {
  let highest = '0.0.0';
  for (const version of versions) {
    if (readVersion(version) !== undefined && compareVersions(version, highest)! > 0) {
      highest = version;
    }
  }
  const [major, minor] = readVersion(highest)!.numbers;
  const next = `${major}.${minor + 1n}.0`;
  return channel === CHANNELS[0] ? next : `${next}-${channel}.1`;
}

/** Runs `act` in `seconds`, on `setTimeout`, and gives what cancels it. */
export function afterSeconds(seconds: number, act: () => void): () => void {
  const timer = setTimeout(act, seconds * 1000);
  return () => clearTimeout(timer);
}
