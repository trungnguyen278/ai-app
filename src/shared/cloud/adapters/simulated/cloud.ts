// SPDX-License-Identifier: MIT
// The simulated cloud (ADR-0004, decision 3): the app API 1.24 in memory, behind the transport
// port, as ai-cloud serves it. The development app runs on it with no cloud, and the tests run
// on it end to end; ai-platform's examples are replayed against it, as against ai-cloud, so
// that it keeps to the protocol. It is a development cloud: its provider signs anyone in, and it
// forgets everything when the app stops.
import { MAX_BODY } from '../../http';
import type { SimulatedSettings } from '../../settings';
import type { CloudRequest, CloudResponse, Method, Transport } from '../../transport';
import * as accounts from './accounts';
import type { Person, ProviderSignIn } from './accounts';
import type { Context } from './context';
import * as devices from './devices';
import * as dropIns from './dropins';
import * as homes from './homes';
import {
  cryptoRandom,
  NOT_ALLOWED,
  State,
  Uuids,
  type ChannelFile,
  type Clock,
  type DeviceSession,
  type DropInReport,
  type Hello,
  type Random,
  type SetupReport,
  type UpdateReport,
} from './model';
import type { PublicJwk } from './registration';
import type { Guest, Presence } from './rooms';
import * as updates from './updates';
import { Answered, Incoming, problem } from './wire';

type Handler = (
  context: Context,
  request: Incoming,
  parameters: string[],
) => CloudResponse | Promise<CloudResponse>;

// The app API's endpoints (its README), with the identifiers in their paths.
const ID = '([^/:]+)';
const ROUTES: readonly (readonly [Method, RegExp, Handler])[] = [
  ['POST', /^\/app\/v1\/nonces$/, accounts.issueNonce],
  ['POST', /^\/app\/token$/, accounts.token],
  ['POST', /^\/app\/revoke$/, accounts.revoke],
  ['GET', /^\/app\/v1\/account$/, accounts.readAccount],
  ['PATCH', /^\/app\/v1\/account$/, accounts.changeAccount],
  ['POST', /^\/app\/v1\/account:delete$/, accounts.deleteAccount],
  ['POST', /^\/app\/v1\/account\/identities$/, accounts.linkIdentity],
  ['POST', new RegExp(`^/app/v1/account/identities/${ID}:delete$`), accounts.removeIdentity],
  ['GET', /^\/app\/v1\/account\/sessions$/, accounts.listSessions],
  ['POST', /^\/app\/v1\/account\/sessions:deleteOthers$/, accounts.endOtherSessions],
  ['DELETE', new RegExp(`^/app/v1/account/sessions/${ID}$`), accounts.endSession],
  ['POST', /^\/app\/v1\/development\/id-tokens$/, accounts.developmentIdToken],
  ['GET', /^\/app\/v1\/homes$/, homes.listHomes],
  ['POST', /^\/app\/v1\/homes$/, homes.createHome],
  ['GET', new RegExp(`^/app/v1/homes/${ID}$`), homes.readHome],
  ['PATCH', new RegExp(`^/app/v1/homes/${ID}$`), homes.changeHome],
  ['POST', new RegExp(`^/app/v1/homes/${ID}:transfer$`), homes.transferHome],
  ['POST', new RegExp(`^/app/v1/homes/${ID}:delete$`), homes.deleteHome],
  ['GET', new RegExp(`^/app/v1/homes/${ID}/members$`), homes.listMembers],
  ['POST', new RegExp(`^/app/v1/homes/${ID}/members$`), homes.addProfile],
  ['PATCH', new RegExp(`^/app/v1/homes/${ID}/members/${ID}$`), homes.changeMember],
  ['DELETE', new RegExp(`^/app/v1/homes/${ID}/members/${ID}$`), homes.removeMember],
  ['POST', new RegExp(`^/app/v1/homes/${ID}/invitations$`), homes.createInvitation],
  ['GET', new RegExp(`^/app/v1/homes/${ID}/invitations$`), homes.listInvitations],
  ['DELETE', new RegExp(`^/app/v1/homes/${ID}/invitations/${ID}$`), homes.revokeInvitation],
  ['POST', /^\/app\/v1\/invitations:lookup$/, homes.lookUpInvitation],
  ['POST', /^\/app\/v1\/invitations:accept$/, homes.acceptInvitation],
  ['POST', new RegExp(`^/app/v1/homes/${ID}/device-challenges$`), devices.issueChallenge],
  ['GET', new RegExp(`^/app/v1/homes/${ID}/devices$`), devices.listDevices],
  ['POST', new RegExp(`^/app/v1/homes/${ID}/devices$`), devices.registerDevice],
  ['GET', new RegExp(`^/app/v1/homes/${ID}/devices/${ID}$`), devices.readDevice],
  ['PATCH', new RegExp(`^/app/v1/homes/${ID}/devices/${ID}$`), devices.renameDevice],
  ['DELETE', new RegExp(`^/app/v1/homes/${ID}/devices/${ID}$`), devices.removeDevice],
  ['POST', new RegExp(`^/app/v1/homes/${ID}/devices/${ID}:installUpdate$`), devices.installUpdate],
  ['POST', new RegExp(`^/app/v1/homes/${ID}/devices/${ID}:cancelUpdate$`), devices.cancelUpdate],
  [
    'POST',
    new RegExp(`^/app/v1/homes/${ID}/devices/${ID}:configureUpdates$`),
    devices.configureUpdates,
  ],
  [
    'POST',
    new RegExp(`^/app/v1/homes/${ID}/devices/${ID}:configureDropIn$`),
    devices.configureDropIn,
  ],
  ['POST', new RegExp(`^/app/v1/homes/${ID}/devices/${ID}:openSetup$`), devices.openSetup],
  ['POST', new RegExp(`^/app/v1/homes/${ID}/devices/${ID}:confirm$`), devices.confirmDevice],
  ['POST', new RegExp(`^/app/v1/homes/${ID}/drop-ins$`), dropIns.startDropIn],
  ['GET', new RegExp(`^/app/v1/homes/${ID}/drop-ins$`), dropIns.listDropIns],
  ['POST', new RegExp(`^/app/v1/homes/${ID}/drop-ins:deleteEnded$`), dropIns.deleteEndedDropIns],
  ['GET', new RegExp(`^/app/v1/homes/${ID}/drop-ins/${ID}$`), dropIns.readDropIn],
  ['DELETE', new RegExp(`^/app/v1/homes/${ID}/drop-ins/${ID}$`), dropIns.deleteDropIn],
  ['POST', new RegExp(`^/app/v1/homes/${ID}/drop-ins/${ID}:end$`), dropIns.endDropIn],
];

/** What the simulated cloud takes from its surroundings, which tests replace. */
export interface SimulatedOptions {
  /** The time, in milliseconds since 1970. */
  clock?: Clock;
  random?: Random;
  /** Waits `seconds`, or until `signal` aborts. */
  sleep?: (seconds: number, signal?: AbortSignal) => Promise<void>;
}

export class SimulatedCloud implements Transport {
  private readonly state = new State();
  private readonly ids: Uuids;
  private readonly clock: Clock;
  private readonly random: Random;
  private readonly sleep: (seconds: number, signal?: AbortSignal) => Promise<void>;

  constructor(
    private readonly settings: SimulatedSettings,
    /** The OAuth client IDs of the apps that may sign in. */
    private readonly clientIds: readonly string[],
    options: SimulatedOptions = {},
  ) {
    this.clock = options.clock ?? Date.now;
    this.random = options.random ?? cryptoRandom;
    this.sleep = options.sleep ?? wait;
    this.ids = new Uuids(this.random, this.clock);
    this.state.dropInService = settings.drop_in_service;
  }

  async send(request: CloudRequest): Promise<CloudResponse> {
    // A body over the limit is refused before anything else reads the request, at every
    // endpoint, as ai-cloud's middleware does, around its routes (the app API, The cloud's
    // address).
    if (new TextEncoder().encode(request.body ?? '').length > MAX_BODY) {
      return problem(413, `a request's body has ${MAX_BODY} bytes at most`).response;
    }
    const incoming = new Incoming(request);
    // A request with an Idempotency-Key holds it while it runs: a copy of it then is refused
    // with 409, which the app tries again (the app API, Requests).
    const held = this.hold(incoming);
    if (held === null) {
      return problem(409, 'the first request with this key still runs').response;
    }
    try {
      if (this.settings.latency > 0) {
        await this.sleep(this.settings.latency);
      }
      return await this.serve(incoming);
    } finally {
      if (held !== undefined) this.state.running.delete(held);
    }
  }

  /**
   * An ID token for `person` from one of the simulated providers, carrying `nonce`, as
   * Android's Credential Manager or Sign in with Apple gives one to the app.
   */
  signInWith(provider: 'google' | 'apple', person: Person, nonce: string): ProviderSignIn {
    return accounts.issueIdToken(this.context(), provider, person, nonce);
  }

  /**
   * A simulated device connects, with the key it registered and, from the cloud link 3.17, the
   * `jti` of the registration that it signed last, as its assertion names it, and says in its
   * hello what it is, and how its updates go (the cloud link, Tokens from the server and Hello):
   * the cloud opens its session, with `session` as the device's side of it, refuses it with
   * `update_required`, knows no device with that key, as when it was removed (`invalid_client`),
   * or holds it until a person of its home sets it up again or confirms it
   * (`authorization_pending`).
   */
  connectDevice(
    key: PublicJwk,
    hello: Hello,
    session: DeviceSession = {},
    registration?: string,
  ): devices.HelloAnswer {
    return devices.connect(this.context(), key, hello, session, registration);
  }

  /** A simulated device reports its updates in its session (the cloud link, `device.changed`). */
  reportUpdate(key: PublicJwk, update: UpdateReport): void {
    devices.reportUpdate(this.context(), key, update);
  }

  /** A simulated device reports its Drop In setting in its session, turned off among its own
   *  settings (the cloud link 3.15, `device.changed`). */
  reportDropIn(key: PublicJwk, dropIn: DropInReport): void {
    devices.reportDropIn(this.context(), key, dropIn);
  }

  /** A simulated device reports whether set-up is open on it, in its session, whenever set-up
   *  opens or closes (the cloud link 3.16, Opening set-up). */
  reportSetup(key: PublicJwk, setup: SetupReport): void {
    devices.reportSetup(this.context(), key, setup);
  }

  /** A simulated device reports the safety classes that its owner allows, in its session. */
  reportAllowedClasses(key: PublicJwk, classes: string[]): void {
    devices.reportAllowedClasses(this.context(), key, classes);
  }

  /** A simulated device ends a Drop In under way on it, with its own `conversation.end` (the
   *  cloud link 3.15, Drop In: Its end). */
  endConversation(key: PublicJwk, conversation: string, reason: string): void {
    devices.endConversation(this.context(), key, conversation, reason);
  }

  /** The app joins a Drop In's room on the simulated media server at `url`, with the token that
   *  the cloud gave it, as it joins a LiveKit room: undefined when the server or the token lets
   *  it into none (the app API 1.17, Dropping in). */
  joinRoom(url: string, token: string, guest: Guest): Presence | undefined {
    return url === this.settings.media ? this.state.rooms.join(token, guest) : undefined;
  }

  /** How many are in a Drop In's room, as the media server counts them. */
  guestsOf(dropInId: string): number {
    return this.state.rooms.guestsOf(dropInId);
  }

  /** A simulated device's control channel closes, as when the device stops. */
  disconnectDevice(key: PublicJwk): void {
    devices.disconnect(this.context(), key);
  }

  /** The cloud's operator allows no software below `software` for devices of `kind` and
   *  `model`, or any, if it is undefined (the cloud link, Update required). */
  setLowest(kind: string, model: string, software: string | undefined): void {
    updates.setLowest(this.state, kind, model, software);
  }

  /** The cloud's operator turns the service's Drop In switch on or off, on its admin page, where
   *  it starts off (the app API 1.17, Dropping in). */
  allowDropIn(on: boolean): void {
    this.state.dropInService = on;
    // Turning it off ends each Drop In under way.
    if (!on) this.state.endDropIns(() => true, NOT_ALLOWED);
  }

  /** A channel's publisher serves `file`, which the cloud reads (the update channels). */
  publishChannel(file: ChannelFile): void {
    updates.readChannel(this.state, JSON.parse(JSON.stringify(file)) as ChannelFile);
  }

  /** A channel's file as its publisher serves it, which the simulated devices read. */
  channelFile(channel: string): ChannelFile | undefined {
    const file = this.state.channels.get(channel);
    return file === undefined ? undefined : (JSON.parse(JSON.stringify(file)) as ChannelFile);
  }

  private async serve(request: Incoming): Promise<CloudResponse> {
    const allowed: Method[] = [];
    for (const [method, pattern, handler] of ROUTES) {
      const match = pattern.exec(request.path);
      if (match === null) continue;
      if (method !== request.method) {
        allowed.push(method);
        continue;
      }
      try {
        return await handler(this.context(), request, match.slice(1).map(decodeURIComponent));
      } catch (error) {
        if (error instanceof Answered) return error.response;
        if (error instanceof URIError) return problem(404, 'no such item').response;
        throw error;
      }
    }
    if (allowed.length > 0) {
      return problem(405, 'method not allowed', { allow: allowed.join(', ') }).response;
    }
    return problem(404, 'not found').response;
  }

  /** The key a request holds, undefined if it holds none, or null if another holds it. */
  private hold(request: Incoming): string | null | undefined {
    const key = request.header('idempotency-key');
    const bearer = /^bearer +([^ ]+)$/i.exec(request.header('authorization') ?? '');
    const access = bearer === null ? undefined : this.state.accessTokens.get(bearer[1]);
    if (request.method !== 'POST' || key === undefined || access === undefined) {
      return undefined;
    }
    const held = `${access.accountId}\n${key.trim().toLowerCase()}`;
    if (this.state.running.has(held)) return null;
    this.state.running.add(held);
    return held;
  }

  private context(): Context {
    return {
      state: this.state,
      settings: this.settings,
      clientIds: this.clientIds,
      random: this.random,
      ids: this.ids,
      sleep: this.sleep,
      now: this.clock(),
      clock: this.clock,
    };
  }
}

function wait(seconds: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, seconds * 1000);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}
