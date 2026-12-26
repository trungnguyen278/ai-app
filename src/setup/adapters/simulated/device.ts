// SPDX-License-Identifier: MIT
// A device in set-up, simulated in memory, as the robot runs set-up
// (platform/protocols/setup/README.md; ai-robot, core/setup_session.py and modules/setup.py):
// its code, its networks, its settings and its key, and set-up opened again on a device bound,
// when the owner asks on it, and, since 2.3, when the cloud relays the request of someone in its
// home; not by itself on a network lost, which the simulated networks never are. It closes set-up
// after its failed attempts, as the robot does, within set-up 2.5's limit. It reaches its server
// as the robot's link does, at its next attempt after it signs a registration, and again after
// each wait; since the cloud link 3.17, each of its requests for a token names the registration
// that it signed last, so that its home holds it once it has lost what it kept and someone outside
// the home has set it up (Held for its home; ai-robot ADR-0037 and ADR-0038); the studio has it
// lose what it keeps. It reads every message of the app's as JSON that every side can hold, checks
// it against the schema, and answers as a device would, errors included. Each `connect` gives a
// link to it.
import { p256 } from '@noble/curves/nist.js';

import { base64url, checkedBase64url, cryptoRandom, type Random } from '@/src/shared/bytes';
import {
  afterSeconds,
  deviceState,
  nextVersion,
  SIMULATED_LINK,
  SimulatedUpdater,
  type ChannelFile,
  type DeviceCloud,
  type DeviceSetUp,
  type DeviceState,
  type PublicJwk,
  type Schedule,
  type SetupAnswer,
  type SimulatedUpdaterOptions,
} from '@/src/shared/cloud';
import { ProtocolError, setupChecked, type Setup } from '@/src/shared/protocols';

import { Channel, context, SealError, sessionKeys } from '../../domain/channel';
import { FragmentError, Joiner, split } from '../../domain/fragments';
import { encodeMessage, readMessage, seqOf } from '../../domain/messages';
import {
  CODE_DIGITS,
  major,
  JTI_BYTES,
  MAX_NETWORKS,
  MIN_FRAGMENT,
  PROTOCOL,
  SALT_BYTES,
  SSID_BYTES,
} from '../../domain/protocol';
import { ExchangeError, randomScalar, record, stretch, Verifier } from '../../domain/spake2plus';
import type { Link, LinkListener } from '../../ports/link';

/** A network that the simulated device can reach. */
export interface SimulatedNetwork {
  /** Its name, or its name's bytes in hexadecimal: the device reads both as bytes, and gives them
   * back as set-up does, in `ssid_hex` if they are not UTF-8 or hold a NUL byte. A scan's name of
   * no bytes, of NUL bytes alone or of one space is a hidden network's, as NetworkManager reads it:
   * the device leaves it out of `networks`. */
  ssid?: string;
  ssid_hex?: string;
  security: Setup.Network['security'];
  signal: number;
  /** The password it takes, unless it is open. */
  password?: string;
  /** Whether it does not announce itself: it is joined only with `hidden`. */
  hidden?: boolean;
}

/** The server that a device reaches once set-up is over: the simulated cloud, which plays the
 * cloud link's side, sees the device's session close, serves the update channels' files, which
 * the studio publishes, and allows the lowest software that the studio sets. */
export interface DeviceServer extends DeviceCloud {
  disconnectDevice(key: PublicJwk): void;
  publishChannel(file: ChannelFile): void;
  setLowest(kind: string, model: string, software: string | undefined): void;
}

/** How a simulated device updates itself: none of its updater's options but those that it
 *  gives itself. */
export type DeviceUpdates = Pick<SimulatedUpdaterOptions, 'step' | 'schedule'>;

/** The code, the discriminator and the salt that a device draws for each attempt. */
export interface SetupSecret {
  code: string;
  discriminator: string;
  salt: Uint8Array;
}

/** What `info` says of a device, but its settings. */
type Identity = Pick<Setup.Info['device'], 'id' | 'name' | 'kind' | 'model' | 'software'>;

export interface SimulatedDeviceOptions {
  random?: Random;
  /** What `info` says of the device. */
  device?: Partial<Identity>;
  /** The languages the device supports, its own first. */
  languages?: string[];
  time_zone?: string;
  /** Whether a time zone is one the device knows: by default, one that `Intl` knows. */
  knowsTimeZone?: (zone: string) => boolean;
  networks?: SimulatedNetwork[];
  /** The name of the network it is on from the start, one of `networks`: none by default. */
  joined?: string;
  /** Whether it reaches the Internet over its network, `null` while it does not know: `true` by
   * default. */
  internet?: boolean | null;
  /** The address the device gets on a network. */
  address?: string;
  /** Whether the device is bound already. */
  bound?: boolean;
  /** The bytes in each fragment its links take: the ATT MTU minus 3. */
  fragmentSize?: number;
  /** The set-up version it speaks: this app's by default. */
  protocol?: string;
  /** The first attempt's secret, to replay an example; drawn otherwise. */
  secret?: SetupSecret;
  /** The server at an address, as the device's network reaches it: none by default. */
  reach?: (server: string) => DeviceServer | undefined;
  /** How it updates itself, once bound: absent, it does not, and its hello says nothing of
   *  updates (the cloud link, Updates). */
  updates?: DeviceUpdates;
  /** The failed attempts with a code after which it closes set-up, counted in each opening, as
   *  the robot's `attempts` (When set-up is open): absent, it never closes set-up for them. */
  attempts?: number;
  /** The cloud link's `reconnect_max`, in seconds, the longest wait between the device's attempts
   *  to reach its server (the cloud link, Settings). After it signs a registration, and after an
   *  attempt that its server refused or that did not reach it, it tries again after a wait drawn
   *  up to it, as the robot's backoff once it has failed often, as it has before its server knows
   *  it; held by its home, after one drawn between half of it and it (ai-robot
   *  `adapters/websocket/cloud.py`, `_turn`, `_backoff` and `_long_wait`; the cloud link 3.17,
   *  Held for its home). Absent, it does not wait: it asks once, as set-up finishes, the app having
   *  relayed its registration, and not again. */
  reconnect_max?: number;
  /** Seconds that its screen says that it connects, once set-up closes after a registration
   *  signed in it, until its server accepts it: the robot's `bind_timeout`, longer than
   *  `reconnect_max`, so that the screen does not say "held" to a person of its home before their
   *  set-up has reached the server (ai-robot `modules/setup.py`, `_close` and `_show`, and
   *  ADR-0037, decision 7). Absent, it never says so. */
  bind_timeout?: number;
  /** Runs `act` in `seconds`, and gives what cancels it, for its waits to ask again:
   *  `setTimeout` by default. */
  schedule?: Schedule;
}

/** The device's message for people, with each error code it answers. */
const ERRORS = {
  version: 'no common major version',
  busy: 'another session runs',
  code: 'the confirmation is wrong',
  protocol: 'a message out of place, or one that breaks the schema',
  unknown: 'an unknown request',
  wrong_password: 'the network refused the password',
  not_found: 'the network is out of reach',
  network: 'joining failed',
  time_zone: 'an unknown time zone',
  bound: 'the device is bound already',
  server: 'the server is not an address the device accepts',
} as const;
type DeviceError = keyof typeof ERRORS;

/** `server`, as set-up lets it: `https://`, or `http://` to the device itself (Limits). */
const SECURE_SERVER = /^https:\/\/\S+$/;
const LOCAL_SERVER = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:[0-9]{1,5})?(\/\S*)?$/;
const REGISTRATION_TYPE = 'device-registration+jwt';
/** How many codes there are. */
const CODES = 10 ** CODE_DIGITS;

function knownToIntl(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** A version 4 UUID (RFC 9562, 5.4). */
function randomUuid(random: Random): string {
  const bytes = random(16);
  bytes[6] = 0x40 | (bytes[6] & 0x0f);
  bytes[8] = 0x80 | (bytes[8] & 0x3f);
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** A code of 8 digits, uniform: 32 random bits, drawn again when they fall past the last whole
 * run of codes. */
function randomCode(random: Random): string {
  const limit = 2 ** 32 - (2 ** 32 % CODES);
  for (;;) {
    const value = new DataView(random(4).buffer).getUint32(0);
    if (value < limit) {
      return String(value % CODES).padStart(CODE_DIGITS, '0');
    }
  }
}

function drawSecret(random: Random): SetupSecret {
  const discriminator = new DataView(random(2).buffer).getUint16(0);
  return {
    code: randomCode(random),
    discriminator: discriminator.toString(16).toUpperCase().padStart(4, '0'),
    salt: random(SALT_BYTES),
  };
}

/** A network's name, as bytes: from `ssid` in UTF-8, or from `ssid_hex` (ai-robot's
 * `ssid_bytes`). */
function nameBytes(named: { ssid?: string; ssid_hex?: string }): Uint8Array {
  if (named.ssid !== undefined) {
    return new TextEncoder().encode(named.ssid);
  }
  const hex = named.ssid_hex ?? '';
  return Uint8Array.from({ length: hex.length / 2 }, (_, index) =>
    parseInt(hex.slice(index * 2, index * 2 + 2), 16),
  );
}

/** How set-up gives the name `name`: `ssid` if it is UTF-8 without a NUL byte, which no text may
 * hold (ADR-0014), and otherwise `ssid_hex` (ai-robot's `ssid_fields`). */
function nameFields(name: Uint8Array): { ssid: string } | { ssid_hex: string } {
  let text: string | null;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(name);
  } catch {
    text = null;
  }
  if (text === null || name.includes(0)) {
    return { ssid_hex: Array.from(name, (byte) => byte.toString(16).padStart(2, '0')).join('') };
  }
  return { ssid: text };
}

/** Whether a scan's `name` is a hidden network's: no bytes, NUL bytes alone (hostapd's
 * `ignore_broadcast_ssid` 1 and 2), or one space, all of which NetworkManager reads as hidden
 * (`_nm_utils_is_empty_ssid_arr`; ai-robot's `_hidden`). */
function hiddenName(name: Uint8Array): boolean {
  return name.every((byte) => byte === 0) || (name.length === 1 && name[0] === 0x20);
}

/** A number from 0 up to 1, from four of `random`'s bytes. */
function fraction(random: Random): number {
  const bytes = random(4);
  return new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0) / 2 ** 32;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
}

/** What a request was answered with: an answer's type and fields, or an error's code. */
type Reply = { type: string; fields?: Record<string, unknown> } | { error: DeviceError };

export class SimulatedDevice {
  private readonly random: Random;
  private readonly identity: Identity;
  private readonly supported: string[];
  private readonly knowsTimeZone: (zone: string) => boolean;
  private readonly fragmentSize: number;
  /** The set-up version it speaks. */
  readonly protocol: string;
  private readonly address: string;
  private readonly key: Uint8Array;
  private readonly nearby: SimulatedNetwork[];
  private readonly saved = new Set<SimulatedNetwork>();
  private current: SimulatedNetwork | null = null;
  private secretNow: SetupSecret;
  private readonly reach: (server: string) => DeviceServer | undefined;
  private readonly updatesWith: DeviceUpdates | undefined;
  /** Its updates, from its first hello, if it updates itself, until it loses what it keeps. */
  updater: SimulatedUpdater | null = null;
  /** Whether set-up is open: from the start while the device is not bound, and when the owner
   * asks on it (When set-up is open). */
  private setUp: boolean;
  /** The failed attempts after which it closes set-up, if any, and those since it opened. */
  private readonly attempts: number | undefined;
  private readonly reconnectMax: number | undefined;
  private readonly bindTimeout: number | undefined;
  private readonly schedule: Schedule;
  /** What cancels its wait before its next attempt to reach its server, while it waits. */
  private cancelAsk: (() => void) | undefined;
  /** Whether set-up opened by itself, as the device was not bound, with no one asking for it
   * since: such set-up closes once the device learns that its home holds it, unless a session
   * runs (ai-robot `modules/setup.py`, `Opened.UNBOUND`, and ADR-0038, decision 2). */
  private byItself: boolean;
  /** Whether it signed a registration since set-up opened. */
  private registered = false;
  /** What ends its screen's word that it connects, while it says so. */
  private cancelConnecting: (() => void) | undefined;
  /** What it keeps whatever its server says, which the updates of each of its sessions read and
   * change: its owner's switch for its `privacy` class among its settings, and its state. */
  private own: DeviceState = deviceState();
  /** The `jti` of the registration that it signed last, which each of its requests for a token
   * names (the cloud link 3.17), until it loses what it keeps. */
  private registration: string | null = null;
  private failures = 0;
  /** The session that has said hello, until it ends. */
  private running: DeviceSession | null = null;
  private readonly watchers = new Set<() => void>();
  /** The time zone that it has before set-up. */
  private readonly zone: string;
  /** The device's settings. */
  languages: string[];
  timeZone: string;
  /** Whether it is bound: the test or the simulated cloud says so. */
  bound: boolean;
  /** Whether its home holds it, as the simulated cloud last answered: not bound then (the cloud
   * link 3.17, Held for its home). */
  held = false;
  /** Whether it reaches the Internet over its network: a test changes it. */
  internet: boolean | null;
  /** The server of its last registration. */
  server: string | null = null;
  /** Whether a session has finished set-up. */
  finished = false;

  constructor(options: SimulatedDeviceOptions = {}) {
    this.random = options.random ?? cryptoRandom;
    this.identity = {
      id: options.device?.id ?? randomUuid(this.random),
      name: options.device?.name ?? 'Robot',
      kind: options.device?.kind ?? 'robot',
      model: options.device?.model ?? 'simulated',
      software: options.device?.software ?? '0.0.0',
    };
    this.supported = options.languages ?? ['en', 'vi'];
    this.languages = [this.supported[0]];
    this.zone = options.time_zone ?? 'UTC';
    this.timeZone = this.zone;
    this.knowsTimeZone = options.knowsTimeZone ?? knownToIntl;
    this.nearby = options.networks ?? [];
    if (options.joined !== undefined) {
      const network = this.nearby.find((candidate) => candidate.ssid === options.joined);
      if (network === undefined) {
        throw new Error('joined names none of the networks');
      }
      this.saved.add(network);
      this.current = network;
    }
    this.internet = options.internet === undefined ? true : options.internet;
    this.address = options.address ?? '192.168.1.23';
    this.bound = options.bound ?? false;
    this.fragmentSize = options.fragmentSize ?? MIN_FRAGMENT;
    this.protocol = options.protocol ?? PROTOCOL;
    this.key = p256.Point.Fn.toBytes(randomScalar(this.random));
    this.secretNow = options.secret ?? drawSecret(this.random);
    this.reach = options.reach ?? (() => undefined);
    this.updatesWith = options.updates;
    this.attempts = options.attempts;
    this.reconnectMax = options.reconnect_max;
    this.bindTimeout = options.bind_timeout;
    this.schedule = options.schedule ?? afterSeconds;
    this.setUp = !this.bound;
    this.byItself = !this.bound;
  }

  /** The identifier it made itself. */
  get id(): string {
    return this.identity.id;
  }

  /** The name it shows. */
  get name(): string {
    return this.identity.name;
  }

  /** Whether set-up is open. */
  get open(): boolean {
    return this.setUp;
  }

  /** Whether it advertises the set-up service: only while set-up is open and no session runs. */
  get advertising(): boolean {
    return this.setUp && this.running === null;
  }

  /** Whether its screen says that it connects: set-up closed after a registration signed in it,
   * and its server has not accepted it, for `bind_timeout` at most (ai-robot `modules/setup.py`,
   * `_close` and `_show`). */
  get connecting(): boolean {
    return this.cancelConnecting !== undefined;
  }

  /** Tells `watcher` each time what the device's screen shows may have changed: its code, set-up
   * opened or closed, a session begun or ended, its binding, and its word that it connects. */
  subscribe(watcher: () => void): () => void {
    this.watchers.add(watcher);
    return () => {
      this.watchers.delete(watcher);
    };
  }

  private changed(): void {
    for (const watcher of this.watchers) watcher();
  }

  /** The owner asks on the device to set it up: set-up opens, with a new code, which a device
   * bound reports in its session (the cloud link 3.16, Opening set-up). */
  openSetUp(): void {
    if (this.opened(false)) this.reportSetUp();
  }

  /** The owner cancels set-up on the device, or its window ends: a device bound reports it. */
  closeSetUp(): void {
    const was = this.setUp;
    this.close();
    if (was) this.reportSetUp();
    this.changed();
  }

  /** Set-up opens, with a new code, unless it is open already: whether it opened. `byItself`, it
   * opens as the device is not bound; otherwise someone asks for it, which stands for set-up
   * open already too, as the robot's `_open` keeps the reason that someone asked. Its failed
   * attempts count from zero again, its registrations too, and its screen no longer says that it
   * connects. */
  private opened(byItself: boolean): boolean {
    if (this.setUp) {
      if (!byItself) this.byItself = false;
      return false;
    }
    this.setUp = true;
    this.byItself = byItself;
    this.failures = 0;
    this.registered = false;
    this.stopConnecting();
    this.redraw();
    return true;
  }

  /** Set-up closes, if it is open. After a registration signed in it, the device's screen says
   * that it connects until its server accepts it, or `bind_timeout` passes (ai-robot
   * `modules/setup.py`, `_close`). */
  private close(): void {
    if (!this.setUp) return;
    this.setUp = false;
    if (!this.registered || this.bound || this.bindTimeout === undefined) return;
    this.cancelConnecting = this.schedule(this.bindTimeout, () => {
      this.cancelConnecting = undefined;
      this.changed();
    });
  }

  private stopConnecting(): void {
    this.cancelConnecting?.();
    this.cancelConnecting = undefined;
  }

  /** The cloud's `setup.open`, which the owner or a member asked from the app: set-up opens as
   * when the owner asks on the device, and stays as it is if it is open already, with its code;
   * the answer, a `device.changed`, carries it (the cloud link 3.16, Opening set-up). */
  private async openAsked(): Promise<SetupAnswer> {
    this.opened(false);
    return { setup: { open: this.setUp } };
  }

  /** Set-up opened or closed, which the device tells its server in a `device.changed`: the
   * server hears it in the device's session alone. */
  private reportSetUp(): void {
    if (this.server === null) return;
    this.reach(this.server)?.reportSetup(this.jwk(), { open: this.setUp });
  }

  /** The code it shows now, and its discriminator: a new one after each attempt. */
  get secret(): SetupSecret {
    return this.secretNow;
  }

  /** The device's public key, as its registration's `jwk`. */
  get publicKey(): Uint8Array {
    return p256.getPublicKey(this.key, false);
  }

  /** A new connection to its set-up service, its indications enabled. Once set-up has closed,
   * the device ends it, without a message. */
  connect(): Link {
    const link = new SimulatedLink(this.fragmentSize);
    if (!this.setUp) {
      link.end();
      return link;
    }
    const session = new DeviceSession(this, link);
    link.onWrite = (fragment) => session.receive(fragment);
    link.onClose = () => session.ended();
    return link;
  }

  /** Whether `session` may run: no other one does. */
  begin(session: DeviceSession): boolean {
    if (this.running !== null && this.running !== session) {
      return false;
    }
    this.running = session;
    this.changed();
    return true;
  }

  end(session: DeviceSession): void {
    if (this.running === session) {
      this.running = null;
      this.changed();
    }
  }

  /** An attempt is over: the device shows a new code. */
  redraw(): void {
    this.secretNow = drawSecret(this.random);
    this.changed();
  }

  /** An attempt with the code failed, which set-up closes after `attempts` of them in one
   * opening, as on the robot (ai-robot `modules/setup.py`, `_after`; When set-up is open). */
  failed(): void {
    this.failures += 1;
    if (this.attempts !== undefined && this.failures >= this.attempts) this.closeSetUp();
  }

  scalar(): bigint {
    return randomScalar(this.random);
  }

  info(): Record<string, unknown> {
    return {
      device: {
        ...this.identity,
        // The software that it runs now, which an update changes.
        software: this.updater?.software ?? this.identity.software,
        languages: this.languages,
        time_zone: this.timeZone,
      },
      bound: this.bound,
      network: this.status(),
    };
  }

  private status(): Setup.NetworkStatus {
    if (this.current === null) {
      return { state: 'disconnected' };
    }
    return {
      state: 'connected',
      ...nameFields(nameBytes(this.current)),
      address: this.address,
      internet: this.internet,
    };
  }

  /** The answer to the request `message`. */
  request(message: Setup.Message): Reply {
    switch (message.type) {
      case 'info':
        return { type: 'info', fields: this.info() };
      case 'networks':
        return {
          type: 'networks',
          fields: {
            // A network that hides its name, and one whose name is too long, are left out, as
            // the robot does: the app could not name them back (Networks).
            networks: this.nearby
              .map((network) => ({ network, name: nameBytes(network) }))
              .filter(
                ({ network, name }) =>
                  !network.hidden && !hiddenName(name) && name.length <= SSID_BYTES,
              )
              .sort((a, b) => b.network.signal - a.network.signal)
              .slice(0, MAX_NETWORKS)
              .map(({ network, name }) => ({
                ...nameFields(name),
                security: network.security,
                signal: network.signal,
                saved: this.saved.has(network),
              })),
          },
        };
      case 'join':
        return this.join(message as Setup.Message & Setup.Join);
      case 'configure':
        return this.configure(message as Setup.Message & Setup.Configure);
      case 'register':
        return this.register(message as Setup.Message & Setup.Register);
      case 'finish':
        this.finish();
        return { type: 'finished' };
      default:
        return { error: 'unknown' };
    }
  }

  /** Set-up is over. A device registered, or bound already, closes it, as the robot does, which
   * asks nothing of its server then (ai-robot `modules/setup.py`, `_after`): one registered asks
   * at its next attempt, and is bound once the server accepts it, or held, if its home holds it.
   * One bound already connects again at once, on the network that set-up may have given it, as
   * the robot's link does within its first wait, a second at most. One that is neither offers
   * set-up again (Requests and answers, `finish`). */
  private finish(): void {
    this.finished = true;
    if (this.server === null && !this.bound) {
      return;
    }
    this.close();
    if (this.bound || this.reconnectMax === undefined) this.ask();
    this.changed();
  }

  /** It asks its server for a token, naming its registration, and says hello, if its network
   * reaches the server; it tries again after its wait if not (the cloud link, Tokens from the
   * server; 3.17, Held for its home). */
  private ask(): void {
    this.stopAsking();
    if (this.server === null) return;
    const server = this.reach(this.server);
    if (server !== undefined && this.current !== null) this.hello(server);
    else this.askLater();
  }

  /** It connects to `server`, and says hello: with its updates, if it updates itself, and its
   * set-up, which it opens on request (the cloud link 3.16, Opening set-up). It follows the
   * answer. */
  private hello(server: DeviceServer): void {
    const registration = this.registration ?? undefined;
    if (this.updater !== null) {
      // It connects again with its updates as they are: its installs, and its owner's choices and
      // its Drop In setting while it is bound, as the robot's modules keep them from one session
      // to the next, and across a hold or a removal.
      const answer = this.updater.connect({ cloud: server, registration });
      if (answer === 'hello' || answer === 'update_required') this.accepted();
      return;
    }
    const { kind, model, software } = this.identity;
    const isOpen = () => this.setUp;
    const setup: DeviceSetUp = {
      get open() {
        return isOpen();
      },
      openSetup: () => this.openAsked(),
    };
    if (this.updatesWith === undefined) {
      const hello = { kind, model, software, link: SIMULATED_LINK, setup: { open: this.setUp } };
      const session = { openSetup: setup.openSetup };
      const answer = server.connectDevice(this.jwk(), hello, session, registration);
      if (answer === 'invalid_client') this.removed();
      else if (answer === 'authorization_pending') this.hold();
      else this.accepted();
      return;
    }
    const updater = new SimulatedUpdater({
      ...this.updatesWith,
      cloud: server,
      key: this.jwk(),
      registration,
      device: { kind, model, software },
      state: this.own,
      onGone: () => {
        if (this.updater === updater) this.removed();
      },
      onHeld: () => {
        if (this.updater === updater) this.hold();
      },
      onRestart: () => {
        if (this.updater === updater) this.ask();
      },
      setup,
    });
    this.updater = updater;
    updater.subscribe(() => this.changed());
    // A refusal reaches it through its updater, as one later in the session does.
    const answer = updater.connect();
    if (answer === 'hello' || answer === 'update_required') this.accepted();
  }

  /** Its server accepts it: bound, and no longer held, and its screen no longer says that it
   * connects. Set-up open closes, unless a session runs, as on the robot once it is bound
   * (ai-robot `modules/setup.py`, `_watch_binding`). */
  private accepted(): void {
    this.bound = true;
    this.held = false;
    this.stopAsking();
    this.stopConnecting();
    if (this.running === null) this.closeSetUp();
    this.changed();
  }

  /**
   * Its home holds it (`authorization_pending`): not bound, it serves no one. As it learns of the
   * hold, its updates forget its owner's choices and its Drop In setting, which go with the
   * registration, and keep its installs (ai-robot ADR-0037, decision 3; `modules/updates.py`,
   * `_forget`); what it keeps whatever its server says stays. Set-up that it opened by itself, as
   * it was not bound, closes, unless a session runs or someone has asked for set-up since (ai-robot
   * `modules/setup.py`, `_watch_binding`, and ADR-0038, decision 2). The robot's modules hear of
   * a change of its binding alone (`modules/cloud.py`, `_follow_status`), so a hold that a later
   * request finds again changes nothing of them. It asks again in its band.
   */
  private hold(): void {
    const learnt = !this.held;
    if (learnt) this.updater?.forget();
    this.held = true;
    if (learnt && this.byItself && this.running === null) this.closeSetUp();
    this.askLater();
    this.changed();
  }

  /** The cloud revoked it, knows it no more, or knows it not yet: not bound, nor held. One that
   * was in a home, bound or held, opens set-up by itself (PROV-3; ai-robot ADR-0037, decision 8,
   * and `modules/setup.py`, `_watch_binding`); its updates forget its owner's choices then, as on
   * a hold. It keeps its server and its registration, and asks again after its wait, as the
   * robot's link goes on (ai-robot `modules/cloud.py`, `_bind`). */
  private removed(): void {
    const inHome = this.bound || this.held;
    if (inHome) this.updater?.forget();
    this.bound = false;
    this.held = false;
    if (inHome && this.opened(true)) this.reportSetUp();
    this.askLater();
    this.changed();
  }

  /** Its updates end, as it loses what it keeps: it keeps the software that it installed, which
   * its own slots hold. */
  private retire(): void {
    const { updater } = this;
    if (updater === null) return;
    updater.stop();
    this.identity.software = updater.software;
    this.updater = null;
  }

  /** It asks again after a wait drawn anew each time, as the robot's link does (ai-robot
   * `adapters/websocket/cloud.py`, `_turn`): held by its home, between half of `reconnect_max` and
   * `reconnect_max` (`_long_wait`; the cloud link 3.17, Held for its home); otherwise up to
   * `reconnect_max` (`_backoff`). */
  private askLater(): void {
    this.stopAsking();
    const longest = this.reconnectMax;
    if (longest === undefined) return;
    const drawn = fraction(this.random);
    const wait = this.held ? (longest / 2) * (1 + drawn) : longest * drawn;
    this.cancelAsk = this.schedule(wait, () => this.ask());
  }

  private stopAsking(): void {
    this.cancelAsk?.();
    this.cancelAsk = undefined;
  }

  /**
   * It loses what it keeps, as when its data partition is made again or its card is replaced: its
   * Wi-Fi networks, its binding, with its server and its registration, and its settings. Its
   * identifier, its key and its software stay (ai-platform ADR-0032, Context; ai-robot ADR-0025).
   * It starts again: a session under way ends, its server sees its own close, and set-up opens by
   * itself. Set up again from outside its home, it is held. Of what it keeps whatever its server
   * says, its settings go too, and it is idle as it starts again; it stays on its charger, or off
   * it. Its `privacy` class is allowed again, as each of the studio's devices starts (ADR-0010,
   * decision 7), where the robot starts with it forbidden (ai-robot `config/base.toml`,
   * `allowed_classes`; `modules/cloud.py`, its class settings).
   */
  loseData(): void {
    this.running?.close();
    const server = this.server === null ? undefined : this.reach(this.server);
    server?.disconnectDevice(this.jwk());
    this.retire();
    this.stopAsking();
    this.server = null;
    this.registration = null;
    this.bound = false;
    this.held = false;
    this.saved.clear();
    this.current = null;
    this.languages = [this.supported[0]];
    this.timeZone = this.zone;
    this.own = { ...deviceState(), charging: this.own.charging };
    this.finished = false;
    // It starts again with set-up open by itself, a new code, no failed attempts and no
    // registration, as when it is new.
    this.setUp = false;
    this.opened(true);
  }

  /** The studio publishes a release above every one that the device's channel offers, and the
   *  software that it runs: its version, if the device is bound and updates itself. */
  publishUpdate(notes: string): string | undefined {
    const server = this.server === null ? undefined : this.reach(this.server);
    const { updater } = this;
    if (server === undefined || updater === null) return undefined;
    const { kind, model } = this.identity;
    const { channel } = updater;
    const file = server.channelFile(channel) ?? { channel, releases: [] };
    const versions = file.releases
      .filter((release) => release.kind === kind && release.model === model)
      .map((release) => release.version);
    const version = nextVersion([updater.software, ...versions], channel);
    server.publishChannel({
      channel,
      releases: [{ kind, model, version, notes }, ...file.releases],
    });
    return version;
  }

  /** The studio publishes a release, and has the cloud allow no software below it. */
  requireUpdate(notes: string): void {
    const version = this.publishUpdate(notes);
    if (version === undefined) return;
    const { kind, model } = this.identity;
    this.reach(this.server!)?.setLowest(kind, model, version);
  }

  /** Its public key, as a JWK (RFC 7517): its registration's `jwk`. */
  private jwk(): PublicJwk {
    const point = this.publicKey;
    const half = (point.length - 1) / 2;
    return {
      crv: 'P-256',
      kty: 'EC',
      x: base64url(point.subarray(1, 1 + half)),
      y: base64url(point.subarray(1 + half)),
    };
  }

  /** Joins the network that `request` names, listed or not: a hidden one only with `hidden`, which
   * makes the device probe for it by its name (Networks). */
  private join(request: Setup.Message & Setup.Join): Reply {
    const name = nameBytes(request);
    if (name.length > SSID_BYTES) {
      return { error: 'protocol' };
    }
    const network = this.nearby.find(
      (candidate) =>
        sameBytes(nameBytes(candidate), name) && (!candidate.hidden || request.hidden === true),
    );
    if (network === undefined) {
      return { error: 'not_found' };
    }
    if (network.security === 'other') {
      return { error: 'network' };
    }
    const known = this.saved.has(network) && request.password === undefined;
    if (network.security !== 'open' && !known && request.password !== network.password) {
      return { error: 'wrong_password' };
    }
    this.saved.add(network);
    this.current = network;
    return { type: 'joined', fields: { network: this.status() } };
  }

  private configure(request: Setup.Message & Setup.Configure): Reply {
    if (request.time_zone !== undefined && !this.knowsTimeZone(request.time_zone)) {
      return { error: 'time_zone' };
    }
    if (request.languages !== undefined) {
      const kept = request.languages.filter((language) => this.supported.includes(language));
      this.languages = kept.length > 0 ? kept : this.languages;
    }
    this.timeZone = request.time_zone ?? this.timeZone;
    return { type: 'configured', fields: { languages: this.languages, time_zone: this.timeZone } };
  }

  private register(request: Setup.Message & Setup.Register): Reply {
    if (this.bound) {
      return { error: 'bound' };
    }
    if (!SECURE_SERVER.test(request.server) && !LOCAL_SERVER.test(request.server)) {
      return { error: 'server' };
    }
    const jti = base64url(this.random(JTI_BYTES));
    const registration = this.sign(request, jti);
    // Kept with its server, so that each of its requests for a token names it, until it signs
    // another or loses what it keeps (the cloud link 3.17, Held for its home). As the robot's link
    // takes them, it asks nothing at once: its next attempt comes after the wait under way, held
    // by its home, or after one drawn now (ai-robot `modules/cloud.py`, `_register`, and
    // `adapters/websocket/cloud.py`, `serve` and `_turn`). An attempt before the app relays the
    // registration finds the server without it.
    this.server = request.server;
    this.registration = jti;
    this.registered = true;
    if (this.cancelAsk === undefined) this.askLater();
    return { type: 'registration', fields: { registration } };
  }

  /** The registration (The registration): a JWT that the device's key signs with ES256. */
  private sign(request: Setup.Register, jti: string): string {
    const header = { alg: 'ES256', jwk: this.jwk(), typ: REGISTRATION_TYPE };
    const claims = {
      iss: this.identity.id,
      sub: this.identity.id,
      aud: request.server,
      nonce: request.challenge,
      jti,
    };
    const encoder = new TextEncoder();
    const signed = `${base64url(encoder.encode(JSON.stringify(header)))}.${base64url(encoder.encode(JSON.stringify(claims)))}`;
    // ES256 signs SHA-256 of the input, as r and s, 32 bytes each (RFC 7518, 3.4).
    return `${signed}.${base64url(p256.sign(encoder.encode(signed), this.key))}`;
  }
}

/** A message of the device's, before its number. */
type Unnumbered = { type: string; reply_to?: number; [field: string]: unknown };

type Stage = 'hello' | 'share' | 'confirm' | 'requests' | 'over';

/** One connection's session, on the device's side. */
class DeviceSession {
  private readonly joiner = new Joiner();
  private stage: Stage = 'hello';
  /** Whether the app sent its share: an attempt with the code. */
  private attempted = false;
  private sent = 0;
  private received = 0;
  private context: Uint8Array | null = null;
  private verifier: Verifier | null = null;
  private channel: Channel | null = null;
  private work: Promise<void> = Promise.resolve();

  constructor(
    private readonly device: SimulatedDevice,
    private readonly link: SimulatedLink,
  ) {}

  /** One of the app's fragments, handled after those before it. */
  receive(fragment: Uint8Array): void {
    this.work = this.work.then(() => this.take(fragment));
  }

  ended(): void {
    // Each code serves one attempt, as on the robot (ai-robot `modules/setup.py`, `_after`):
    // once the app has sent its share, the device draws a new code when the session ends (A
    // failed attempt). After `finish`, set-up is over and shows no code. An attempt that never
    // confirmed failed, and set-up closes after enough of them.
    if (this.attempted) {
      this.device.redraw();
      if (this.stage !== 'requests' && this.stage !== 'over') this.device.failed();
    }
    this.stage = 'over';
    this.device.end(this);
  }

  private async take(fragment: Uint8Array): Promise<void> {
    if (this.stage === 'over') {
      return;
    }
    let bytes: Uint8Array | null;
    try {
      bytes = this.joiner.add(fragment);
    } catch (error) {
      if (!(error instanceof FragmentError)) throw error;
      return this.close();
    }
    if (bytes === null) {
      return;
    }
    // An error replies to the message it is about whenever its `seq` can be read: only one that
    // cannot be decrypted, or read, gets none (Errors).
    let value: unknown;
    try {
      value = readMessage(this.channel === null ? bytes : this.channel.open(bytes), 'from_app');
    } catch (error) {
      if (!(error instanceof SealError || error instanceof ProtocolError)) throw error;
      return this.fail('protocol');
    }
    let message: Setup.Message;
    try {
      message = setupChecked('from_app', value);
    } catch (error) {
      if (!(error instanceof ProtocolError)) throw error;
      return this.fail('protocol', seqOf(value));
    }
    if (message.seq !== this.received + 1) {
      return this.fail('protocol', message.seq);
    }
    this.received = message.seq;
    await this.handle(message, bytes);
  }

  private async handle(message: Setup.Message, bytes: Uint8Array): Promise<void> {
    const expected = { hello: 'hello', share: 'share', confirm: 'confirm' } as const;
    if (
      this.stage !== 'requests' &&
      message.type !== expected[this.stage as keyof typeof expected]
    ) {
      return this.fail('protocol', message.seq);
    }
    switch (this.stage) {
      case 'hello':
        return this.hello(message as Setup.Message & Setup.AppHello, bytes);
      case 'share':
        return this.share(message as Setup.Message & Setup.AppShare);
      case 'confirm':
        return this.confirm(message as Setup.Message & Setup.Confirm);
      default:
        return this.request(message);
    }
  }

  private hello(message: Setup.Message & Setup.AppHello, bytes: Uint8Array): void {
    // A second app gets `busy`, whatever version it speaks, as from the robot.
    if (!this.device.begin(this)) {
      return this.fail('busy', message.seq);
    }
    if (major(message.protocol) !== major(this.device.protocol)) {
      return this.fail('version', message.seq);
    }
    const { discriminator, salt } = this.device.secret;
    const sent = this.send({
      type: 'hello',
      reply_to: message.seq,
      protocol: this.device.protocol,
      discriminator,
      salt: base64url(salt),
    });
    this.context = context(bytes, sent);
    this.stage = 'share';
  }

  private async share(message: Setup.Message & Setup.AppShare): Promise<void> {
    this.attempted = true;
    const { code, salt } = this.device.secret;
    const secret = await stretch(new TextEncoder().encode(code), salt);
    // The app may have left while the code was stretched.
    if (this.stage === 'over') {
      return;
    }
    this.verifier = new Verifier(
      this.context ?? new Uint8Array(0),
      secret.w0,
      record(secret.w1),
      this.device.scalar(),
    );
    let answer: { share: Uint8Array; confirmation: Uint8Array };
    try {
      answer = this.verifier.respond(checkedBase64url(message.share));
    } catch (error) {
      if (!(error instanceof ExchangeError)) throw error;
      return this.fail('protocol', message.seq);
    }
    this.send({
      type: 'share',
      reply_to: message.seq,
      share: base64url(answer.share),
      confirm: base64url(answer.confirmation),
    });
    this.stage = 'confirm';
  }

  private confirm(message: Setup.Message & Setup.Confirm): void {
    let shared: Uint8Array;
    try {
      shared = (this.verifier as Verifier).finish(checkedBase64url(message.confirm));
    } catch (error) {
      if (!(error instanceof ExchangeError)) throw error;
      return this.fail('code', message.seq);
    }
    const keys = sessionKeys(shared);
    this.channel = new Channel(keys.device, keys.app);
    this.stage = 'requests';
  }

  private request(message: Setup.Message): void {
    if (message.type === 'hello' || message.type === 'share' || message.type === 'confirm') {
      return this.fail('protocol', message.seq);
    }
    const reply = this.device.request(message);
    if ('error' in reply) {
      this.error(reply.error, message.seq);
      return;
    }
    this.send({ type: reply.type, reply_to: message.seq, ...reply.fields });
    if (reply.type === 'finished') {
      this.close();
    }
  }

  /** Sends `message`, numbered, sealed once the exchange is done: its bytes before sealing. */
  private send({ type, ...fields }: Unnumbered): Uint8Array {
    this.sent += 1;
    const bytes = encodeMessage({ type, seq: this.sent, ...fields });
    const sealed = this.channel === null ? bytes : this.channel.seal(bytes);
    for (const fragment of split(sealed, this.link.fragmentSize)) {
      this.link.indicate(fragment);
    }
    return bytes;
  }

  private error(code: DeviceError, replyTo?: number): void {
    this.send({ type: 'error', reply_to: replyTo, code, message: ERRORS[code] });
  }

  /** Answers the error `code`, then ends the session. */
  private fail(code: DeviceError, replyTo?: number): void {
    this.error(code, replyTo);
    this.close();
  }

  /** The device ends the session, and its link: after a failure, or as it starts again. */
  close(): void {
    this.ended();
    this.link.end();
  }
}

/** The link that a simulated device gives: each indication comes after the write that caused it
 * has settled, as over the radio. */
class SimulatedLink implements Link {
  onWrite: (fragment: Uint8Array) => void = () => undefined;
  onClose: () => void = () => undefined;
  private listener: LinkListener | null = null;
  private over = false;
  private delivery: Promise<void> = Promise.resolve();

  constructor(readonly fragmentSize: number) {}

  async write(fragment: Uint8Array): Promise<void> {
    if (this.over) {
      throw new Error('the link has ended');
    }
    this.onWrite(Uint8Array.from(fragment));
  }

  listen(listener: LinkListener): () => void {
    if (this.over) {
      listener.closed();
      return () => undefined;
    }
    this.listener = listener;
    return () => {
      if (this.listener === listener) this.listener = null;
    };
  }

  async close(): Promise<void> {
    if (!this.over) {
      this.onClose();
      this.end();
    }
  }

  /** The device indicates `fragment`. */
  indicate(fragment: Uint8Array): void {
    this.later(() => this.listener?.fragment(fragment));
  }

  /** The device ends the link, after what it indicated. */
  end(): void {
    if (this.over) return;
    this.over = true;
    this.later(() => this.listener?.closed());
  }

  private later(deliver: () => void): void {
    this.delivery = this.delivery.then(deliver);
  }
}
