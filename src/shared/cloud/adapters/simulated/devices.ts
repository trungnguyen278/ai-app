// SPDX-License-Identifier: MIT
// The simulated cloud's devices (the app API, Devices), as ai-cloud's devices service and routes
// do them: challenges, registrations, a home's devices, their names, removing one, confirming one
// that the cloud holds, and the update requests, Drop In settings and requests to open set-up
// relayed to one, within the rates of the requests relayed. The devices' own side, their control
// channels, is the simulation's: a device says when it connects, with the key it registered, the
// registration it signed last, what it is, its updates, its Drop In setting and its set-up, and
// answers the requests relayed to it.
import type { CloudResponse } from '../../transport';
import {
  authenticate,
  checkEtag,
  firstAnswer,
  idempotencyKey,
  keepFirstAnswer,
  limitRate,
  page,
  pageRequest,
  type Context,
} from './context';
import { deviceEnded, dropInAnswer, relayDropIn } from './dropins';
import { deviceIn, inHome, itemId } from './homes';
import {
  etag,
  instant,
  newToken,
  trimmed,
  trimmedIfGiven,
  type Device,
  type DeviceSession,
  type DropInReport,
  type Hello,
  type SetupReport,
  type UpdateReport,
  type UpdateRequest,
} from './model';
import {
  challengeOf,
  RegistrationInvalid,
  thumbprint,
  verifyRegistration,
  type PublicJwk,
} from './registration';
import { relaySetup, setupAnswer } from './setup';
import { isRequired, known, notice, relay, updateAnswer } from './updates';
import { Answered, empty, json, typed, type Incoming } from './wire';

// Adding a device.

/** A challenge to register one device into the home, for the owner or a member. */
export function issueChallenge(context: Context, request: Incoming, [id]: string[]): CloudResponse {
  const principal = authenticate(context, request);
  const homeId = itemId(id);
  limitRate(context, 'challenge', principal.accountId, context.settings.challenge_rate);
  inHome(context, homeId, principal);
  for (const [challenge, issued] of context.state.challenges) {
    if (issued.expireTime <= context.now) context.state.challenges.delete(challenge);
  }
  const lifetime = context.settings.challenge_lifetime;
  const challenge = newToken(context.random);
  context.state.challenges.set(challenge, {
    homeId,
    accountId: principal.accountId,
    expireTime: context.now + lifetime * 1000,
  });
  return json({ challenge, server: context.settings.server, expires_in: lifetime }, 201);
}

/**
 * Register the device that signed the registration into the home, with the name the app sent,
 * if any. Its challenge is used first of all, and the answer kept with it, whatever it is: so a
 * challenge works once, a retry gets the first answer, and nothing is tried twice on one
 * challenge.
 */
export function registerDevice(context: Context, request: Incoming, [id]: string[]): CloudResponse {
  const principal = authenticate(context, request);
  const body = request.json('device_registration');
  const key = idempotencyKey(request);
  const view = inHome(context, itemId(id), principal);
  const first = firstAnswer(context, principal, key);
  if (first !== undefined) return first;
  const challenge = challengeOf(body.registration);
  if (challenge === null) throw typed('registration_invalid', 'it names no challenge');
  const issued = context.state.challenges.get(challenge);
  if (
    issued === undefined ||
    issued.homeId !== view.home.id ||
    issued.accountId !== principal.accountId ||
    issued.expireTime <= context.now
  ) {
    throw typed('registration_invalid', "its challenge is unknown, expired, used, or another's");
  }
  context.state.challenges.delete(challenge);
  let answer: CloudResponse;
  let shown: string | undefined;
  try {
    const { device, added } = bind(
      context,
      view.home.id,
      body.registration,
      trimmedIfGiven(body.name),
    );
    answer = json(deviceAnswer(context, device), added ? 201 : 200);
    shown = device.id;
  } catch (error) {
    if (!(error instanceof Answered)) throw error;
    answer = error.response;
  }
  return keepFirstAnswer(context, principal, key, answer, view.member.id, shown);
}

/**
 * The device that signed the registration, in the home: as it was, if it is there with the same
 * key, or new there with `name`. A device that lost what it kept, but not its key, registers
 * again into its home, which keeps its name, and takes the registration's only if it has none.
 * Either way the cloud keeps the registration's `jti`, which the device's assertions then name,
 * and a registration into its home ends a hold on it (the cloud link 3.17, Held for its home).
 */
function bind(
  context: Context,
  homeId: string,
  registration: string,
  name: string | undefined,
): { device: Device; added: boolean } {
  let verified;
  try {
    verified = verifyRegistration(registration, context.settings.server);
  } catch (error) {
    if (error instanceof RegistrationInvalid) throw typed('registration_invalid', error.message);
    throw error;
  }
  const holder = context.state.devices.get(verified.deviceId);
  const keyHolder = context.state.deviceWithKey(verified.key);
  if (holder !== undefined || keyHolder !== undefined) {
    if (holder === undefined || holder.homeId !== homeId || keyHolder !== holder) {
      throw typed('device_taken', 'the cloud holds its identifier or its key elsewhere');
    }
    if (holder.name === undefined && name !== undefined) {
      holder.name = name;
      holder.version += 1;
    }
    holder.registration = verified.jti;
    holder.held = undefined;
    return { device: holder, added: false };
  }
  // The limit counts new devices only: a full home takes back one that lost what it kept.
  const limit = context.settings.devices_per_home;
  if (context.state.devicesOf(homeId).length >= limit) {
    throw typed('device_limit_reached', `a home has ${limit} devices at most`);
  }
  const device: Device = {
    id: verified.deviceId,
    homeId,
    key: verified.key,
    ...(name === undefined ? {} : { name }),
    connected: false,
    ...(verified.jti === undefined ? {} : { registration: verified.jti }),
    createTime: context.now,
    version: 1,
  };
  context.state.devices.set(device.id, device);
  return { device, added: true };
}

// A home's devices.

/** A page of the home's devices, in the order of their identifiers, for anyone in it. */
export function listDevices(context: Context, request: Incoming, [id]: string[]): CloudResponse {
  const principal = authenticate(context, request);
  const { size, after } = pageRequest(request);
  const homeId = itemId(id);
  inHome(context, homeId, principal);
  const shown = page(context.state.devicesOf(homeId), size, after);
  return json({
    devices: shown.items.map((device) => deviceAnswer(context, device)),
    next_page_token: shown.next,
  });
}

export function readDevice(context: Context, request: Incoming, ids: string[]): CloudResponse {
  const principal = authenticate(context, request);
  const [homeId, deviceId] = ids.map(itemId);
  inHome(context, homeId, principal);
  return json(deviceAnswer(context, deviceIn(context, homeId, deviceId)));
}

/** Rename one of the home's devices, for the owner or a member, if the change is made on its
 *  etag, or on none (`checkEtag`). */
export function renameDevice(context: Context, request: Incoming, ids: string[]): CloudResponse {
  const principal = authenticate(context, request);
  const { name, etag: brought } = request.json('device_update');
  const [homeId, deviceId] = ids.map(itemId);
  inHome(context, homeId, principal);
  const device = deviceIn(context, homeId, deviceId);
  checkEtag(request, brought, etag(device.version), 'the device');
  device.name = trimmed(name);
  device.version += 1;
  return json(deviceAnswer(context, device));
}

/** Remove a device from the home, which revokes it, for the owner or a member: the cloud
 *  forgets its key, and its control channel ends. */
export function removeDevice(context: Context, request: Incoming, ids: string[]): CloudResponse {
  const principal = authenticate(context, request);
  const [homeId, deviceId] = ids.map(itemId);
  inHome(context, homeId, principal);
  deviceIn(context, homeId, deviceId);
  context.state.deleteDevice(deviceId);
  return empty(204);
}

/**
 * Confirm a device that the cloud holds, for the owner or a member (the app API 1.21, Confirming
 * a held device): the cloud keeps what its latest held assertion named as the registration that
 * binds it, so that its next request gets a token. One whose held assertion named none keeps the
 * registration that bound it, and is taken as a device that has never named one, so that one that
 * fell back to older software is held only once (the cloud link 3.17, Held for its home). One that
 * is not held is as it was: the request is idempotent, with no Idempotency-Key.
 */
export function confirmDevice(context: Context, request: Incoming, ids: string[]): CloudResponse {
  const principal = authenticate(context, request);
  const [homeId, deviceId] = ids.map(itemId);
  inHome(context, homeId, principal);
  const device = deviceIn(context, homeId, deviceId);
  const { held } = device;
  if (held !== undefined) {
    if (held.named === undefined) device.named = false;
    else device.registration = held.named;
    device.held = undefined;
  }
  return json(deviceAnswer(context, device));
}

// A device's updates (the app API, Updating a device), which the device decides.

/** Ask the device to install the version that it reports as `available`. */
export async function installUpdate(context: Context, request: Incoming, ids: string[]) {
  return askDevice(context, request, ids, () => {
    const { version } = request.json('update_version_request');
    return { type: 'update.install', version };
  });
}

/** Ask the device to cancel the install of a version while it waits. */
export async function cancelUpdate(context: Context, request: Incoming, ids: string[]) {
  return askDevice(context, request, ids, () => {
    const { version } = request.json('update_version_request');
    return { type: 'update.cancel', version };
  });
}

/** Ask the device to turn its automatic updates on or off, or to follow another channel. */
export async function configureUpdates(context: Context, request: Incoming, ids: string[]) {
  return askDevice(context, request, ids, () => {
    const { automatic, channel } = request.json('update_configure_request');
    return {
      type: 'update.configure',
      ...(automatic === undefined ? {} : { automatic }),
      ...(channel === undefined ? {} : { channel }),
    };
  });
}

/**
 * Turn the device's Drop In on or off, for the owner and the members (the app API 1.18, Dropping
 * in: Its setting): the device as its answer leaves it. It is idempotent,
 * with no Idempotency-Key.
 */
export async function configureDropIn(context: Context, request: Incoming, ids: string[]) {
  const principal = authenticate(context, request);
  const { on } = request.json('drop_in_configure_request');
  const [homeId, deviceId] = ids.map(itemId);
  inHome(context, homeId, principal);
  await relayDropIn(context, principal.accountId, deviceIn(context, homeId, deviceId), on);
  // Read back, as after an update request: a device that left the home meanwhile is `404`.
  return json(deviceAnswer(context, deviceIn(context, homeId, deviceId)));
}

/**
 * Ask a device to open set-up, for the owner or a member (the app API 1.19, Opening set-up),
 * relayed as an update request: the device as its answer leaves it, whose `setup` says that set-up
 * is open. Set-up already open, the device answers the same, so the request is idempotent, with
 * no Idempotency-Key.
 */
export async function openSetup(context: Context, request: Incoming, ids: string[]) {
  const principal = authenticate(context, request);
  const [homeId, deviceId] = ids.map(itemId);
  inHome(context, homeId, principal);
  await relaySetup(context, principal.accountId, deviceIn(context, homeId, deviceId));
  // Read back, as after an update request: a device that left the home meanwhile is `404`.
  return json(deviceAnswer(context, deviceIn(context, homeId, deviceId)));
}

/** One of the update requests, which `read` reads from the body, for the owner or a member: the
 *  device as its answer leaves it. */
async function askDevice(
  context: Context,
  request: Incoming,
  ids: string[],
  read: () => UpdateRequest,
): Promise<CloudResponse> {
  const principal = authenticate(context, request);
  const asked = read();
  const [homeId, deviceId] = ids.map(itemId);
  inHome(context, homeId, principal);
  const device = deviceIn(context, homeId, deviceId);
  await relay(context, principal.accountId, device, asked);
  // Read back: a device that left the home while the cloud waited for it is `404` (the app API
  // 1.13, Updating a device).
  return json(deviceAnswer(context, deviceIn(context, homeId, deviceId)));
}

// The devices' side.

/** How the cloud answers a device that connects (the cloud link, Tokens from the server, Hello
 *  and Update required): it opens a session (`hello`), refuses one whose software it no longer
 *  allows, knows no such device, as its token endpoint refuses one that was removed
 *  (`invalid_client`), or holds it, as its token endpoint does from 3.17
 *  (`authorization_pending`). */
export type HelloAnswer = 'hello' | 'update_required' | 'invalid_client' | 'authorization_pending';

/**
 * The device whose key this is asks for a token, naming in `registration` the registration that
 * it signed last, from the cloud link 3.17, then says what it is in its hello. The cloud holds a
 * device that does not keep what the set-up that bound it gave it (`held`). Otherwise it keeps
 * what the hello says, and opens its session, with `session` as the device's side of it, unless
 * it would refuse its software, which it keeps all the same, so that the app sees how its update
 * goes.
 */
export function connect(
  context: Context,
  key: PublicJwk,
  hello: Hello,
  session: DeviceSession,
  registration?: string,
): HelloAnswer {
  const device = context.state.deviceWithKey(thumbprint(key));
  if (device === undefined) return 'invalid_client';
  if (held(device, registration)) return 'authorization_pending';
  device.description = { kind: hello.kind, model: hello.model, software: hello.software };
  device.link = hello.link;
  device.update = hello.update === undefined ? undefined : known(hello.update);
  device.dropIn = hello.drop_in === undefined ? undefined : { on: hello.drop_in.on };
  device.allowedClasses = [...(hello.allowed_classes ?? [])];
  // A hello without `setup` clears it: the device no longer opens set-up on request.
  device.setup = hello.setup?.open;
  if (isRequired(context.state, device.description)) {
    device.connected = false;
    device.session = undefined;
    return 'update_required';
  }
  device.connected = true;
  device.session = session;
  device.sessionLink = hello.link;
  device.noticed = new Set();
  notice(context.state, device);
  return 'hello';
}

/**
 * Whether the token endpoint holds `device`, whose assertion names `registration` (the cloud link
 * 3.17, Held for its home). A device whose binding has a registration recorded passes with an
 * assertion that names it, or with one that names none while it has never named one, as a device
 * of 3.16 does; any other assertion holds it, keeping what it named, and the device opens no
 * session. A binding with none recorded is never held.
 */
function held(device: Device, registration: string | undefined): boolean {
  const bound = device.registration;
  if (bound === undefined) return false;
  if (registration === bound || (registration === undefined && device.named !== true)) {
    if (registration !== undefined) device.named = true;
    return false;
  }
  device.held = { named: registration };
  device.connected = false;
  device.session = undefined;
  return true;
}

/** The device reports its updates in a `device.changed`, in its session. */
export function reportUpdate(context: Context, key: PublicJwk, update: UpdateReport): void {
  const device = context.state.deviceWithKey(thumbprint(key));
  if (device?.session !== undefined) device.update = known(update);
}

/** The device reports its Drop In setting in a `device.changed`, in its session: turned off
 *  among its own settings (the cloud link 3.15, Drop In). */
export function reportDropIn(context: Context, key: PublicJwk, dropIn: DropInReport): void {
  const device = context.state.deviceWithKey(thumbprint(key));
  if (device?.session !== undefined && device.dropIn !== undefined) {
    device.dropIn = { on: dropIn.on };
  }
}

/** The device reports whether set-up is open on it in a `device.changed`, whenever set-up opens
 *  or closes (the cloud link 3.16, Opening set-up), kept while its session lasts. What a session
 *  of 3.15 or earlier would report stays unread, as its hello's `setup` does (`setupAnswer`). */
export function reportSetup(context: Context, key: PublicJwk, setup: SetupReport): void {
  const device = context.state.deviceWithKey(thumbprint(key));
  if (device?.session !== undefined) device.setup = setup.open;
}

/** The device reports the safety classes that its owner allows in a `device.changed`, in its
 *  session (the cloud link, `device.changed`; SEC-8). */
export function reportAllowedClasses(context: Context, key: PublicJwk, classes: string[]): void {
  const device = context.state.deviceWithKey(thumbprint(key));
  if (device?.session !== undefined) device.allowedClasses = [...classes];
}

/** The device ends a Drop In under way on it (the cloud link 3.15, Drop In: Its end). */
export function endConversation(
  context: Context,
  key: PublicJwk,
  conversation: string,
  reason: string,
): void {
  const device = context.state.deviceWithKey(thumbprint(key));
  if (device?.session !== undefined) deviceEnded(context.state, device.id, conversation, reason);
}

/** The device's control channel closes, as when it stops. */
export function disconnect(context: Context, key: PublicJwk): void {
  const device = context.state.deviceWithKey(thumbprint(key));
  if (device === undefined) return;
  device.connected = false;
  device.session = undefined;
}

// Helpers.

function deviceAnswer(context: Context, device: Device) {
  const { description } = device;
  const update = updateAnswer(context.state, device);
  const dropIn = dropInAnswer(context.state, device);
  const setup = setupAnswer(device);
  return {
    id: device.id,
    // Absent for a device that an app of 1.4 registered, until someone names it.
    ...(device.name === undefined ? {} : { name: device.name }),
    // Absent until its first hello.
    ...(description === undefined
      ? {}
      : { kind: description.kind, model: description.model, software: description.software }),
    connected: device.connected,
    // Absent until its first hello, as its description.
    ...(update === undefined ? {} : { update }),
    // Only while the service allows Drop In, from a device that takes them (1.17).
    ...(dropIn === undefined ? {} : { drop_in: dropIn }),
    // Only from a device that opens set-up on request (1.19), connected or not.
    ...(setup === undefined ? {} : { setup }),
    // Only while the cloud holds it (1.21).
    ...(device.held === undefined ? {} : { held: true }),
    create_time: instant(device.createTime),
    etag: etag(device.version),
  };
}
