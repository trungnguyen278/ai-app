// SPDX-License-Identifier: MIT
// What the simulated cloud keeps, in memory, and what it makes up: the app API's accounts,
// sessions, homes, invitations, devices and Drop Ins (the app API, README), as ai-cloud keeps
// them.
import { base64url, cryptoRandom, fromBase64url, type Random } from '@/src/shared/bytes';
import {
  holds,
  NAME_MAX,
  selected,
  SELECTORS,
  shown,
  untagged,
  WHITE_SPACE,
} from '@/src/shared/names';

import type { CloudResponse } from '../../transport';
import { Rooms } from './rooms';

export { cryptoRandom, type Random };

/** Milliseconds since 1970, as `Date.now` counts them. */
export type Clock = () => number;

// Random bytes in a nonce, a refresh token, an invitation's code and a device's challenge (the
// app API's $defs/nonce, $defs/invitation_code and $defs/challenge), and, as ai-cloud's, in an
// access token.
export const TOKEN_BYTES = 32;
// Fixed by the app API's schema: $defs/account, identities' maxItems.
export const MAX_IDENTITIES = 16;

/** The providers that sign people in (the app API's $defs/provider). */
export type Provider = 'google' | 'apple' | 'development';

/** Roles in a home (the app API, What each role may do). */
export type Role = 'owner' | 'member';

export interface Identity {
  id: string;
  provider: Provider;
  /** The provider's identifier for the person: its ID tokens' `sub`. */
  subject: string;
  email?: string;
  createTime: number;
}

export interface Account {
  id: string;
  displayName: string;
  email?: string;
  languages: string[];
  identities: Identity[];
  createTime: number;
  /** Raised by every change, the identities' included: it makes the ETag. */
  version: number;
}

export interface Session {
  id: string;
  accountId: string;
  clientId: string;
  label?: string;
  createTime: number;
  lastUseTime: number;
}

/**
 * A refresh token: one session's, which works once, but for a retry after a lost answer
 * (the app API 1.3, ai-platform ADR-0011).
 */
export interface RefreshToken {
  sessionId: string;
  /** When it was exchanged for the next one; none while it is the session's current one. */
  useTime?: number;
  /** The token it replaced, which may refresh again for a while; none for a session's first. */
  replaces?: string;
}

export interface AccessToken {
  sessionId: string;
  accountId: string;
  clientId: string;
  expireTime: number;
}

/** What one of the simulated providers' ID tokens says. */
export interface IdTokenClaims {
  provider: Provider;
  subject: string;
  email?: string;
  name?: string;
  nonce: string;
  issueTime: number;
  expireTime: number;
  /** Sign in with Apple's authorization code, which comes with Apple's ID token only. */
  authorizationCode?: string;
}

export interface Home {
  id: string;
  name: string;
  timeZone: string;
  languages: string[];
  createTime: number;
  /** Raised by a change to the fields above, and by handing the home over. */
  version: number;
}

export interface Member {
  id: string;
  homeId: string;
  /** None for a profile, who never signs in. */
  accountId?: string;
  displayName: string;
  /** None for a profile. */
  role?: Role;
  createTime: number;
  version: number;
}

export interface Invitation {
  id: string;
  homeId: string;
  code: string;
  /** The member who made it. */
  invitedBy: string;
  invitedByName: string;
  createTime: number;
  expireTime: number;
  /** The member it brought in. */
  usedBy?: string;
}

/** What a device's latest hello said it is (the cloud link, Hello). */
export interface Description {
  kind: string;
  model: string;
  software: string;
}

/** A device's updates, as it reports them in its hello and its `device.changed` (the cloud link,
 *  Updates), with the fields that the cloud knows. */
export type UpdateReport = {
  channel?: string;
  channels?: string[];
  automatic?: boolean;
  available?: string;
  install?: InstallReport;
};

/** An install under way, or the last one, if it failed (the cloud link, `install`). */
export type InstallReport = {
  version: string;
  state: string;
  waiting_for?: string;
  progress?: number;
  error?: string;
};

/** A channel's file (the update channels, The channel file), with the fields that the simulation
 *  reads: it downloads no bundle. */
export interface ChannelFile {
  channel: string;
  releases: Release[];
}

/** One of a channel file's releases. */
export interface Release {
  kind: string;
  model: string;
  version: string;
  /** The lowest software that it installs over: any, when absent. */
  from?: string;
  /** Its release notes' address. */
  notes?: string;
}

/** What a device says in its hello (the cloud link, Hello): what it is, the version of the cloud
 *  link that it speaks, its updates, which only a device that updates itself reports, its Drop
 *  In setting, which only a device that takes Drop Ins reports, the safety classes that its
 *  owner allows, and its set-up, which only a device that opens set-up on request reports. */
export interface Hello extends Description {
  link: string;
  update?: UpdateReport;
  drop_in?: DropInReport;
  /** None, when absent (SEC-8, SEC-9). */
  allowed_classes?: string[];
  setup?: SetupReport;
}

/** Whether set-up is open on a device, as it reports it (the cloud link 3.16, Opening set-up). */
export interface SetupReport {
  open: boolean;
}

/** A device's answer to `setup.open`: its set-up as the request leaves it, open, in a
 *  `device.changed`, or an `error` with its code (the cloud link 3.16, Opening set-up). */
export type SetupAnswer = { setup: SetupReport } | { error: string };

/** A device's Drop In setting, as it reports it (the cloud link 3.15, Drop In). The simulated
 *  cloud gives no choice back to a device that lost its data, so it reads no `default`. */
export interface DropInReport {
  on: boolean;
}

/** A device's answer to `drop_in.configure`: its setting as the request leaves it, in a
 *  `device.changed`, or an `error` with its code (the cloud link 3.15, Drop In). */
export type DropInAnswer = { drop_in: DropInReport } | { error: string };

/** A Drop In that the cloud opens on a device, with a `conversation.start` that carries
 *  `drop_in` (the cloud link 3.15, Drop In): its conversation, and the person, by their
 *  identity in its room and their name in the home. */
export interface DropInStart {
  conversation: string;
  identity: string;
  name: string;
}

/** A device's answer to a Drop In: it joined the room, or it refused, with its `error`'s code. */
export type DropInJoin = { joined: true } | { error: string };

/** Fixed by the cloud link 3.15 (Ending): why the cloud ends a Drop In once what allowed it
 *  went, and why a person's hanging up ends one. */
export const NOT_ALLOWED = 'not_allowed';
export const USER = 'user';

/** A Drop In that a device took: the home's record of it, which holds nothing heard or said, with
 *  the device's name and the person's as they were (the app API 1.17, Dropping in: The records). */
export interface DropInRecord {
  id: string;
  homeId: string;
  deviceId: string;
  /** Absent for a device that nobody has named. */
  deviceName?: string;
  memberId: string;
  displayName: string;
  startTime: number;
  /** Absent, with `endReason`, while it is under way. */
  endTime?: number;
  /** A reason of the cloud link's `conversation.end`. */
  endReason?: string;
}

/** A Drop In under way, or one whose device has not joined yet: what allowed it, and how it
 *  ends. */
export interface DropInCall {
  id: string;
  homeId: string;
  deviceId: string;
  memberId: string;
  /** The session of the app that dropped in, whose end ends the Drop In. */
  sessionId: string;
  /** The cloud ends it, `reason` its `conversation.end`'s, which the device is sent. */
  end(reason: string): void;
  /** The device ended it, with its own `conversation.end`. */
  ended(reason: string): void;
}

/** One of the update requests that the cloud relays to a device (the cloud link, Update
 *  requests). */
export type UpdateRequest =
  | { type: 'update.install' | 'update.cancel'; version: string }
  | { type: 'update.configure'; automatic?: boolean; channel?: string };

/** A device's answer to an update request: its whole `update` as the request leaves it, in a
 *  `device.changed`, or an `error` with its code. */
export type UpdateAnswer = { update: UpdateReport } | { error: string };

/**
 * A device's side of its session on the cloud link, as far as the simulated cloud asks it
 * anything: an update request, which a device that does not update itself answers
 * `not_supported`, as one that lacks `answer` does; `drop_in.configure`, which one that takes
 * no Drop In answers so, as one that lacks `configureDropIn` does; a Drop In, which such a
 * device refuses so, as one that lacks `startDropIn` does, and its `conversation.end`;
 * `setup.open`, which one that does not open set-up on request answers `not_supported`, as one
 * that lacks `openSetup` does; an update notice; and the `bye` that ends the session.
 */
export interface DeviceSession {
  answer?(request: UpdateRequest): Promise<UpdateAnswer>;
  configureDropIn?(on: boolean): Promise<DropInAnswer>;
  startDropIn?(start: DropInStart): Promise<DropInJoin>;
  openSetup?(): Promise<SetupAnswer>;
  endConversation?(conversation: string, reason: string): void;
  notice?(channel: string, version: string): void;
  bye?(reason: string): void;
}

/** A device in a home. */
export interface Device {
  /** The identifier the device made itself, in lower case. */
  id: string;
  homeId: string;
  /** Its key's thumbprint (RFC 7638): the cloud knows the device by it. */
  key: string;
  /** Absent for one that an app of the app API 1.4 registered, until someone names it. */
  name?: string;
  /** Absent until its first hello. */
  description?: Description;
  /** The version of the cloud link that its latest hello spoke, absent until its first. */
  link?: string;
  /**
   * The version of the cloud link of its latest session, absent until a hello opens one: that of
   * the hello, since the simulated cloud begins each session itself, and resumes none that a cloud
   * of before began at an older version. A hello that the cloud refuses opens none, and leaves it
   * as it was. The cloud gives `drop_in`, `setup`, the update fields and `actions` by it, the last
   * two by `link` while the device is `required` (the app API 1.23).
   */
  sessionLink?: string;
  /** Its updates, as its latest hello or `device.changed` reported them. */
  update?: UpdateReport;
  /** Its Drop In setting, as its latest hello or `device.changed` reported it: absent when its
   *  latest hello carried none. */
  dropIn?: DropInReport;
  /** The safety classes that its owner allows, as its latest hello said. */
  allowedClasses?: readonly string[];
  /** Whether set-up is open on it, as its latest hello or `device.changed` reported it: absent
   *  when its latest hello carried no `setup`. */
  setup?: boolean;
  /** Whether its control channel is open now. */
  connected: boolean;
  /** Its side of the session open now, if one is. */
  session?: DeviceSession;
  /** The versions that the cloud has noticed to it in that session (the cloud link, Update
   *  notices: each at most once a session). */
  noticed?: Set<string>;
  /** The `jti` of the registration that bound it into its home, by a person of that home, or
   *  that the home confirmed since: absent for a registration that named none (the cloud link
   *  3.17, Held for its home). */
  registration?: string;
  /** Whether it has named its registration in an assertion that the cloud accepted. */
  named?: boolean;
  /** While the cloud holds it: what its latest held assertion named, a `jti`, or none. */
  held?: { named: string | undefined };
  /** When it was registered into the home. */
  createTime: number;
  /** Its name alone changes it: its connections, its hello and its hold do not. */
  version: number;
}

/** A challenge to register one device into a home, for the person who asked for it. */
export interface Challenge {
  homeId: string;
  accountId: string;
  expireTime: number;
}

/** The first answer to a request with an Idempotency-Key, for its retries. */
export interface FirstAnswer {
  fingerprint: string;
  /** As it was answered, whatever changes after. */
  response: CloudResponse;
  /** The member it goes with: the one it made, or the one who registered a device. */
  memberId: string;
  /** The device it shows, if any: it goes with it. */
  deviceId?: string;
  /** The Drop In it started, if any, which a retry answers as it now is (the app API 1.17,
   *  Dropping in: Starting one). */
  dropInId?: string;
  createTime: number;
}

/** Everything the simulated cloud keeps. */
export class State {
  readonly accounts = new Map<string, Account>();
  readonly sessions = new Map<string, Session>();
  readonly refreshTokens = new Map<string, RefreshToken>();
  readonly accessTokens = new Map<string, AccessToken>();
  /** Nonces, and when they expire. */
  readonly nonces = new Map<string, number>();
  readonly idTokens = new Map<string, IdTokenClaims>();
  readonly homes = new Map<string, Home>();
  readonly members = new Map<string, Member>();
  readonly invitations = new Map<string, Invitation>();
  readonly devices = new Map<string, Device>();
  /** By challenge. */
  readonly challenges = new Map<string, Challenge>();
  /** By account, then key. */
  readonly firstAnswers = new Map<string, FirstAnswer>();
  /** The keys of the requests that still run, by account, then key. */
  readonly running = new Set<string>();
  /** When the next action of each subject of each rate is due at its steady rate, by rate, then
   *  subject (`takeRates`). */
  readonly due = new Map<string, number>();
  /** The lowest software that the cloud allows, by kind, then model (the cloud link, Update
   *  required). */
  readonly lowests = new Map<string, string>();
  /** The channel files, by channel, as the cloud last read them (the update channels). */
  readonly channels = new Map<string, ChannelFile>();
  /** The service's Drop In switch, on the cloud's admin page (the app API 1.17, Dropping in):
   *  as the settings start it. */
  dropInService = false;
  /** The records of the Drop Ins that devices took, by identifier. */
  readonly dropIns = new Map<string, DropInRecord>();
  /** The Drop Ins under way, and those whose devices have not joined yet, by identifier. */
  readonly calls = new Map<string, DropInCall>();
  /** The simulated media server, with the Drop Ins' rooms. */
  readonly rooms = new Rooms();

  /** The cloud ends, with `reason`, each Drop In under way or waiting for which `ends` holds. */
  endDropIns(ends: (call: DropInCall) => boolean, reason: string): void {
    for (const call of [...this.calls.values()]) {
      if (ends(call)) call.end(reason);
    }
  }

  /** The account whose identity this is, if any. */
  accountOf(provider: Provider, subject: string): Account | undefined {
    for (const account of this.accounts.values()) {
      if (
        account.identities.some((each) => each.provider === provider && each.subject === subject)
      ) {
        return account;
      }
    }
    return undefined;
  }

  /** End a session: its refresh tokens stop working, and its access tokens at once. A Drop In
   *  that its app made ends, `not_allowed`. */
  endSession(sessionId: string): boolean {
    this.endDropIns((call) => call.sessionId === sessionId, NOT_ALLOWED);
    for (const [token, refresh] of this.refreshTokens) {
      if (refresh.sessionId === sessionId) this.refreshTokens.delete(token);
    }
    for (const [token, access] of this.accessTokens) {
      if (access.sessionId === sessionId) this.accessTokens.delete(token);
    }
    return this.sessions.delete(sessionId);
  }

  /** The member who is `accountId` in the home, if they are in it. */
  memberOf(homeId: string, accountId: string): Member | undefined {
    for (const member of this.members.values()) {
      if (member.homeId === homeId && member.accountId === accountId) return member;
    }
    return undefined;
  }

  /** The home's people, oldest first. */
  membersOf(homeId: string): Member[] {
    return sorted([...this.members.values()].filter((member) => member.homeId === homeId));
  }

  /** Remove a person from their home, with the invitations they made or used, and what was
   *  theirs there: the first answers they were given, and their challenges. Their Drop In under
   *  way ends, `not_allowed`. The devices they added, and the records of their Drop Ins, are the
   *  home's, and stay. */
  deleteMember(memberId: string): void {
    this.endDropIns((call) => call.memberId === memberId, NOT_ALLOWED);
    const member = this.members.get(memberId);
    this.members.delete(memberId);
    for (const [challenge, issued] of this.challenges) {
      if (issued.homeId === member?.homeId && issued.accountId === member?.accountId) {
        this.challenges.delete(challenge);
      }
    }
    for (const [id, invitation] of this.invitations) {
      if (invitation.invitedBy === memberId || invitation.usedBy === memberId) {
        this.invitations.delete(id);
      }
    }
    for (const [key, answer] of this.firstAnswers) {
      if (answer.memberId === memberId) this.firstAnswers.delete(key);
    }
  }

  /** Delete a home, with its people, its invitations, its devices, which are revoked, and the
   *  records of its Drop Ins. */
  deleteHome(homeId: string): void {
    for (const member of this.membersOf(homeId)) {
      this.deleteMember(member.id);
    }
    for (const device of this.devicesOf(homeId)) {
      this.deleteDevice(device.id);
    }
    for (const record of [...this.dropIns.values()]) {
      if (record.homeId === homeId) this.dropIns.delete(record.id);
    }
    this.homes.delete(homeId);
  }

  /** The home's devices, in the order of their identifiers. */
  devicesOf(homeId: string): Device[] {
    return sorted([...this.devices.values()].filter((device) => device.homeId === homeId));
  }

  /** The device that holds the key with this thumbprint, if any. */
  deviceWithKey(key: string): Device | undefined {
    for (const device of this.devices.values()) {
      if (device.key === key) return device;
    }
    return undefined;
  }

  /** Remove a device, which revokes it: the cloud forgets its key, and the first answers that
   *  show it. A Drop In under way on it ends, `not_allowed`, and then its control channel. */
  deleteDevice(deviceId: string): void {
    this.endDropIns((call) => call.deviceId === deviceId, NOT_ALLOWED);
    for (const [key, answer] of this.firstAnswers) {
      if (answer.deviceId === deviceId) this.firstAnswers.delete(key);
    }
    this.devices.get(deviceId)?.session?.bye?.('revoked');
    this.devices.delete(deviceId);
  }
}

/** `items`, oldest first: their identifiers are UUIDv7s, which sort as they were made. */
export function sorted<T extends { id: string }>(items: T[]): T[] {
  return items.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** A token of random bytes, as ai-cloud makes its nonces, tokens and codes. */
export function newToken(random: Random): string {
  return base64url(random(TOKEN_BYTES));
}

/**
 * UUIDv7s (RFC 9562, 5.7) with a counter after the time (6.2, method 1), so that those made
 * in one millisecond keep their order, as ai-cloud's do.
 */
export class Uuids {
  private time = -1;
  private counter = 0;

  constructor(
    private readonly random: Random,
    private readonly clock: Clock,
  ) {}

  next(): string {
    const now = this.clock();
    if (now > this.time) {
      this.time = now;
      this.counter = 0;
    } else if (++this.counter > 0xfff) {
      this.time += 1;
      this.counter = 0;
    }
    const bytes = this.random(16);
    for (let index = 0; index < 6; index++) {
      bytes[index] = Math.floor(this.time / 2 ** (8 * (5 - index))) & 255;
    }
    bytes[6] = 0x70 | (this.counter >> 8);
    bytes[7] = this.counter & 255;
    bytes[8] = 0x80 | (bytes[8] & 0x3f);
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** `text` as a UUID in lower case, as the cloud writes them; `null` if it is none. */
export function uuid(text: string): string | null {
  const lower = text.toLowerCase();
  return UUID.test(lower) ? lower : null;
}

/** A page token: the last item's identifier, as ai-cloud writes it (base64url of its bytes). */
export function pageToken(id: string): string {
  const hex = id.replace(/-/g, '');
  return base64url(
    Uint8Array.from({ length: 16 }, (_, index) =>
      parseInt(hex.slice(2 * index, 2 * index + 2), 16),
    ),
  );
}

/** The identifier a page token names; `null` if no list gave it. */
export function pageAfter(token: string): string | null {
  const bytes = fromBase64url(token);
  if (bytes === null || bytes.length !== 16) return null;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** RFC 3339, in UTC, to the second, as ai-cloud writes an instant. */
export function instant(time: number): string {
  return new Date(time).toISOString().replace(/\.[0-9]{3}Z$/, 'Z');
}

/** A weak ETag of a version, as ai-cloud makes them. */
export function etag(version: number): string {
  return `W/"${version}"`;
}

/** Whether `ifMatch`, as apps of 1.6 send it, names `tag`, or any (`*`): ETags are compared as
 *  the cloud gives them. */
export function etagMatches(ifMatch: string, tag: string): boolean {
  return ifMatch.split(',').some((candidate) => ['*', tag].includes(candidate.trim()));
}

/**
 * `name` as the cloud keeps every name and label: without the white space and the variation
 * selectors that start it, before its first other character, and without the white space that
 * ends it (the app API's Names; ai-cloud's `shared/names.py`). A name that meets `$defs/name`
 * still does: the trim removes only characters that show nothing, leaves no selector first, and
 * moves none of the others.
 */
export function trimmed(name: string): string {
  const characters = [...name];
  let first = 0;
  while (first < characters.length && (white(characters[first]) || selector(characters[first]))) {
    first += 1;
  }
  let end = characters.length;
  while (end > first && white(characters[end - 1])) end -= 1;
  return characters.slice(first, end).join('');
}

/** `trimmed(name)`, or `undefined` for a name that a request leaves out. */
export function trimmedIfGiven(name: string | undefined): string | undefined {
  return name === undefined ? undefined : trimmed(name);
}

/**
 * `name` as the cloud keeps a name that it did not check: cut to `NAME_MAX` characters, shown,
 * then without the tags outside a flag, trimmed, and then without each selector that follows
 * another selector, so that it meets `$defs/name`. `null` when it shows nothing, for which the
 * caller takes what a missing name of its kind takes (the app API's Names; ai-cloud's
 * `shared/names.py`).
 */
export function cleaned(name: string): string | null {
  const shows = shown([...name].slice(0, NAME_MAX).join(''));
  if (shows === null) return null;
  // Tags, white space and selectors show nothing, so what showed something still does.
  return selected(trimmed(untagged(shows)));
}

function white(character: string): boolean {
  return holds(WHITE_SPACE, character.codePointAt(0) ?? 0);
}

function selector(character: string): boolean {
  return holds(SELECTORS, character.codePointAt(0) ?? 0);
}
