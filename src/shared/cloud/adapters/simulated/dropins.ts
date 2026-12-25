// SPDX-License-Identifier: MIT
// The simulated cloud's side of Drop In, as ai-cloud's (the app API 1.17, Dropping in; the cloud
// link 3.15, Drop In): the service's switch, which devices take one, what the app reads of a
// device's setting, the change to it that the cloud relays as it relays an update request, and
// the Drop Ins themselves, with their rooms and their records, which the owner deletes one at a
// time or, from 1.20, all those of the Drop Ins that have ended at once.
import type * as App from '@/src/shared/protocols/generated/app';

import type { CloudResponse } from '../../transport';
import {
  authenticate,
  idempotencyKey,
  keepFirstAnswer,
  keptAnswer,
  page,
  pageRequest,
  type Context,
  type Principal,
} from './context';
import { checkOwner, deviceIn, inHome, itemId, type View } from './homes';
import {
  instant,
  newToken,
  NOT_ALLOWED,
  sorted,
  USER,
  type Device,
  type DropInAnswer,
  type DropInCall,
  type DropInJoin,
  type DropInRecord,
  type FirstAnswer,
  type Member,
  type State,
} from './model';
import { answerWithin, countRelay, NOT_SUPPORTED, speaksSince } from './updates';
import { Answered, empty, json, problem, typed, type Incoming } from './wire';

// The cloud link that carries Drop In (3.15, Drop In), and the safety class whose allowing lets
// a device take one (Capabilities; SEC-8).
const DROP_IN_SINCE = [3, 15] as const;
const PRIVACY = 'privacy';
// Fixed by the cloud link 3.15 (Drop In; Ending): a device's refusal while it is in another
// conversation, and why the cloud ends one that its device neither joined nor refused in time.
const BUSY = 'busy';
const ERROR = 'error';
// How the simulated cloud names the person in a Drop In's room, as the cloud link's
// drop-in.json does: their member's identifier after this.
const IDENTITY = 'person-';
// The detail of drop_in_not_allowed, which does not say which guard refused (ADR-0027, 5.2).
const NOT_NOW = 'The device does not take a Drop In now.';
// RFC 6585, 4: a request past a rate.
const TOO_MANY_REQUESTS = 429;

/** Whether `device` takes Drop Ins: its latest session is of the cloud link 3.15 or later, and
 *  its latest hello carries `drop_in`, which only a device that takes them sends (the app API
 *  1.23, Reading a home's devices: `drop_in`). */
export function takesDropIn(device: Device): boolean {
  return device.dropIn !== undefined && speaksSince(device.sessionLink, DROP_IN_SINCE);
}

/** The device's `drop_in` as the app reads it: only while the service allows Drop In, from a
 *  device that takes them (Reading a home's devices). */
export function dropInAnswer(state: State, device: Device): App.DeviceDropIn | undefined {
  const { dropIn } = device;
  if (!state.dropInService || dropIn === undefined || !takesDropIn(device)) return undefined;
  return { on: dropIn.on, allowed: (device.allowedClasses ?? []).includes(PRIVACY) };
}

/**
 * Relay the setting `on` to the device, for `accountId`, as the cloud relays an update request:
 * what it knows first, `drop_in_unavailable`, then `device_not_connected`, then `429` past the
 * rates of the requests relayed when it turns Drop In on, and never when it turns it off, so that
 * anyone of the home stops at once whoever hears the room (the app API 1.22, How often a device
 * is asked), and then the device's answer, within `device_answer_timeout`, `504` past it. Its
 * answer sets its `drop_in` whenever it comes, as every `device.changed` does (the app API 1.17,
 * Dropping in: Its setting).
 */
export async function relayDropIn(
  context: Context,
  accountId: string,
  device: Device,
  on: boolean,
): Promise<void> {
  if (!context.state.dropInService || !takesDropIn(device)) {
    throw typed('drop_in_unavailable', 'the service or the device takes no Drop In');
  }
  const { session } = device;
  if (session === undefined) throw typed('device_not_connected', 'the device is not connected');
  if (on) countRelay(context, accountId, device);
  const asked: Promise<DropInAnswer> = session.configureDropIn?.(on) ?? notSupported();
  const answered = asked.then((answer) => {
    if ('drop_in' in answer && device.dropIn !== undefined) {
      device.dropIn = { on: answer.drop_in.on };
    }
    return answer;
  });
  const answer = await answerWithin(context, answered);
  if (answer === undefined) throw problem(504, 'the device did not answer in time');
  if ('drop_in' in answer) return;
  if (answer.error === NOT_SUPPORTED) {
    throw typed('drop_in_unavailable', 'the device takes no Drop In');
  }
  throw problem(502, 'the device answered with an error that the app API does not name');
}

async function notSupported(): Promise<DropInAnswer> {
  return { error: NOT_SUPPORTED };
}

// Dropping in (the app API 1.17, Dropping in: Starting one, Ending one, The records).

/**
 * Drop in on a device, for anyone in the home, with an Idempotency-Key: the cloud opens it on the
 * device, and answers `201` once the device has joined the room, with the person's own token for
 * it, which the cloud keeps none of. A retry gets the same Drop In, with a token made again while
 * it lasts, and without `media` once it has ended. A problem leaves no record.
 */
export async function startDropIn(
  context: Context,
  request: Incoming,
  [id]: string[],
): Promise<CloudResponse> {
  const principal = authenticate(context, request);
  const body = request.json('drop_in_start_request');
  const key = idempotencyKey(request);
  const view = inHome(context, itemId(id), principal);
  const kept = keptAnswer(context, principal, key);
  if (kept !== undefined) return answeredAgain(context, kept);
  const deviceId = itemId(body.device_id);
  let record: DropInRecord;
  try {
    record = await open(context, request, principal, view, deviceId);
  } catch (error) {
    if (!(error instanceof Answered)) throw error;
    // A request past a rate is kept for no key, as Stripe keeps no result of a request that its
    // endpoint did not begin: the same key, once `Retry-After` has passed, makes a new request
    // (the app API 1.22, How often a device is asked).
    if (error.response.status === TOO_MANY_REQUESTS) return error.response;
    return keepFirstAnswer(context, principal, key, error.response, view.member.id);
  }
  const answer = json(dropInBody(context, record), 201);
  keepFirstAnswer(context, principal, key, answer, view.member.id, deviceId, record.id);
  return json(dropInBody(context, record, issueToken(context, record.id)), 201);
}

/** End a Drop In, for the person who dropped in and the owner, `user`: as it is
 *  once it has ended. */
export function endDropIn(context: Context, request: Incoming, ids: string[]): CloudResponse {
  const principal = authenticate(context, request);
  const [homeId, dropInId] = ids.map(itemId);
  const record = recordFor(context, inHome(context, homeId, principal).member, dropInId);
  if (!context.state.dropInService) {
    throw typed('drop_in_unavailable', 'the service takes no Drop In');
  }
  context.state.calls.get(record.id)?.end(USER);
  return json(dropInBody(context, record));
}

/** A page of the home's Drop Ins, the newest first: all of them for the owner, and a member's
 *  own for a member. */
export function listDropIns(context: Context, request: Incoming, [id]: string[]): CloudResponse {
  const principal = authenticate(context, request);
  const { size, after } = pageRequest(request);
  const { member } = inHome(context, itemId(id), principal);
  const records = keptRecords(context)
    .filter((record) => record.homeId === member.homeId && mayRead(member, record))
    .reverse();
  const shown = page(records, size, after, true);
  return json({
    drop_ins: shown.items.map((record) => dropInBody(context, record)),
    next_page_token: shown.next,
  });
}

export function readDropIn(context: Context, request: Incoming, ids: string[]): CloudResponse {
  const principal = authenticate(context, request);
  const [homeId, dropInId] = ids.map(itemId);
  return json(
    dropInBody(context, recordFor(context, inHome(context, homeId, principal).member, dropInId)),
  );
}

/** Delete a Drop In's record, for the owner alone (PRIV-4): one under way ends first, `user`. */
export function deleteDropIn(context: Context, request: Incoming, ids: string[]): CloudResponse {
  const principal = authenticate(context, request);
  const [homeId, dropInId] = ids.map(itemId);
  const { member } = inHome(context, homeId, principal);
  const record = recordFor(context, member, dropInId);
  checkOwner(member);
  context.state.calls.get(record.id)?.end(USER);
  context.state.dropIns.delete(record.id);
  return empty(204);
}

/**
 * Delete the records of all the home's Drop Ins that have ended, for the owner alone, also when
 * there is none (the app API 1.20, The records: Deleting all at once): a Drop In under way goes
 * on, and keeps its record, and one that waits for its device has none. The cloud answers once
 * they are deleted. It is idempotent, with no Idempotency-Key, and the service's switch does not
 * stop it.
 */
export function deleteEndedDropIns(
  context: Context,
  request: Incoming,
  [id]: string[],
): CloudResponse {
  const principal = authenticate(context, request);
  const { member } = inHome(context, itemId(id), principal);
  checkOwner(member);
  for (const record of keptRecords(context)) {
    if (record.homeId === member.homeId && record.endTime !== undefined) {
      context.state.dropIns.delete(record.id);
    }
  }
  return empty(204);
}

/** The device ended a Drop In under way on it, with its own `conversation.end`. One that it has
 *  not joined, it refuses instead. */
export function deviceEnded(state: State, deviceId: string, conversation: string, reason: string) {
  const call = state.calls.get(conversation);
  if (call?.deviceId === deviceId) call.ended(reason);
}

/**
 * Open a Drop In on the device: the first problem that holds, in the API's order, `429` past the
 * rates of the requests relayed the last of them (the app API 1.22), and then the device's answer,
 * within `device_answer_timeout`. While the cloud waits, what allowed the Drop In can go: the cloud
 * then ends it on the device, and answers as it would answer now.
 */
async function open(
  context: Context,
  request: Incoming,
  principal: Principal,
  { home, member }: View,
  deviceId: string,
): Promise<DropInRecord> {
  const { state } = context;
  const device = deviceIn(context, home.id, deviceId);
  if (!state.dropInService || !takesDropIn(device)) {
    throw typed('drop_in_unavailable', 'the service or the device takes no Drop In');
  }
  if (device.dropIn?.on !== true || !(device.allowedClasses ?? []).includes(PRIVACY)) {
    throw typed('drop_in_not_allowed', NOT_NOW);
  }
  if ([...state.calls.values()].some((call) => call.deviceId === device.id)) {
    throw typed('device_busy', 'the device is in another conversation');
  }
  const { session } = device;
  if (session === undefined) throw typed('device_not_connected', 'the device is not connected');
  countRelay(context, principal.accountId, device);
  const id = context.ids.next();
  const gone = new AbortController();
  const call: DropInCall = {
    id,
    homeId: home.id,
    deviceId: device.id,
    memberId: member.id,
    sessionId: principal.sessionId,
    end: (reason) => {
      if (!state.calls.delete(id)) return;
      session.endConversation?.(id, reason);
      gone.abort();
    },
    ended: () => undefined,
  };
  state.calls.set(id, call);
  state.rooms.open(id);
  const start = { conversation: id, identity: `${IDENTITY}${member.id}`, name: member.displayName };
  const joined = session.startDropIn?.(start) ?? refusesDropIns();
  const answer = await answerWithin(context, joined, gone.signal);
  // What the cloud sees first decides: a device that joined after the Drop In ended has not.
  if (!state.calls.has(id)) {
    state.rooms.close(id);
    throw refusedNow(context, request, home.id, deviceId);
  }
  if (answer !== undefined && 'joined' in answer) {
    return took(context, call, device.name, member.displayName);
  }
  state.calls.delete(id);
  state.rooms.close(id);
  if (answer === undefined) {
    session.endConversation?.(id, ERROR);
    throw problem(504, 'the device neither joined nor refused in time, and the cloud ended it');
  }
  switch (answer.error) {
    case NOT_ALLOWED:
      throw typed('drop_in_not_allowed', NOT_NOW);
    case BUSY:
      throw typed('device_busy', 'the device is in another conversation');
    case NOT_SUPPORTED:
      throw typed('drop_in_unavailable', 'the device takes no Drop In');
    default:
      throw problem(502, 'the device answered with an error that the app API does not name');
  }
}

/** The device joined: the record, and the call under way, which ends as the cloud or the device
 *  ends it. */
function took(
  context: Context,
  call: DropInCall,
  deviceName: string | undefined,
  displayName: string,
): DropInRecord {
  const { state } = context;
  const record: DropInRecord = {
    id: call.id,
    homeId: call.homeId,
    deviceId: call.deviceId,
    deviceName,
    memberId: call.memberId,
    displayName,
    startTime: context.clock(),
  };
  state.dropIns.set(record.id, record);
  const finish = (reason: string) => {
    if (!state.calls.delete(record.id)) return false;
    record.endTime = context.clock();
    record.endReason = reason;
    state.rooms.close(record.id);
    return true;
  };
  call.end = (reason) => {
    const session = state.devices.get(record.deviceId)?.session;
    if (finish(reason)) session?.endConversation?.(record.id, reason);
  };
  call.ended = (reason) => void finish(reason);
  return record;
}

/** What the cloud answers once what allowed a Drop In went while it waited: the first problem
 *  that holds now. */
function refusedNow(context: Context, request: Incoming, homeId: string, deviceId: string) {
  try {
    const principal = authenticate(context, request);
    const { home } = inHome(context, homeId, principal);
    deviceIn(context, home.id, deviceId);
  } catch (error) {
    if (error instanceof Answered) return error;
    throw error;
  }
  return typed('drop_in_unavailable', 'the service takes no Drop In now');
}

/** A retry's answer: the Drop In as it now is, with a token made again while it lasts. */
function answeredAgain(context: Context, kept: FirstAnswer): CloudResponse {
  const record = kept.dropInId === undefined ? undefined : context.state.dropIns.get(kept.dropInId);
  if (record === undefined) return { ...kept.response, headers: { ...kept.response.headers } };
  const live = context.state.calls.has(record.id);
  return json(dropInBody(context, record, live ? issueToken(context, record.id) : undefined), 201);
}

/** A token of the Drop In's room for the person: the media server knows it, and the cloud's API
 *  keeps none. */
function issueToken(context: Context, room: string): string {
  const token = newToken(context.random);
  context.state.rooms.admit(room, token);
  return token;
}

/** The record, if the member may read it: another's is `404` to a member (SEC-6). */
function recordFor(context: Context, member: Member, dropInId: string): DropInRecord {
  const record = keptRecords(context).find((each) => each.id === dropInId);
  if (record === undefined || record.homeId !== member.homeId || !mayRead(member, record)) {
    throw problem(404, 'no such Drop In in the home');
  }
  return record;
}

function mayRead(member: Member, record: DropInRecord): boolean {
  return member.role === 'owner' || record.memberId === member.id;
}

/** The records, oldest first, once those older than `drop_in_retention` have gone. */
function keptRecords(context: Context): DropInRecord[] {
  const { state } = context;
  const since = context.now - context.settings.drop_in_retention * 1000;
  for (const record of [...state.dropIns.values()]) {
    if (record.startTime < since && !state.calls.has(record.id)) state.dropIns.delete(record.id);
  }
  return sorted([...state.dropIns.values()]);
}

function dropInBody(context: Context, record: DropInRecord, token?: string): App.DropIn {
  return {
    id: record.id,
    device_id: record.deviceId,
    ...(record.deviceName === undefined ? {} : { device_name: record.deviceName }),
    member_id: record.memberId,
    display_name: record.displayName,
    start_time: instant(record.startTime),
    ...(record.endTime === undefined
      ? {}
      : { end_time: instant(record.endTime), end_reason: record.endReason }),
    ...(token === undefined ? {} : { media: { livekit: { url: context.settings.media, token } } }),
  };
}

async function refusesDropIns(): Promise<DropInJoin> {
  return { error: NOT_SUPPORTED };
}
