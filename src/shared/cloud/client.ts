// SPDX-License-Identifier: MIT
// The one client of the app API (ADR-0004, decision 2), over its transport (decision 3):
// `SignInClient` for what needs no sign-in, and `CloudClient` for what a person signed in does,
// with the access token that their session gives. The session belongs to `account`.
import { randomUUID } from 'expo-crypto';

import { ProtocolError, type App, type AppDefinition } from '@/src/shared/protocols';

import { ABOUT_BLANK, Refused, SignedOut, Unavailable } from './errors';
import { exchange, type Answer, type Call } from './exchange';
import {
  API,
  ID_TOKEN_TYPE,
  REFRESH,
  REFRESH_TOKEN_HINT,
  REVOKE_PATH,
  TOKEN_EXCHANGE,
  TOKEN_PATH,
} from './http';
import type { CloudSettings } from './settings';
import { Unreachable, type Transport } from './transport';

/** A page of a list to ask for: the first, or the one a page's token names. */
export interface PageRequest {
  pageToken?: string;
  /** From 1 to 50; the configuration's `page_size` when absent. */
  pageSize?: number;
}

/** An invitation as the answer that makes it has it: with its code, and the link to share. */
export type NewInvitation = App.Invitation & { code: App.InvitationCode; join_url: string };

/**
 * The fields that a change of `T` brings: at least one of those its definition names, since a
 * change with its etag alone is refused (`400`), and never the etag, which the change brings
 * beside them (the app API, Requests, `etag`).
 */
export type Changes<T> = AtLeastOne<{
  [K in keyof T as string extends K ? never : K extends 'etag' ? never : K]: T[K];
}>;

type AtLeastOne<T> = { [K in keyof T]-?: Required<Pick<T, K>> & Partial<T> }[keyof T];

/** A device that a registration put in a home: `added` if it was not there already. */
export interface Registered {
  device: App.Device;
  added: boolean;
}

/** An ID token just signed in, with Apple's authorization code if it is Apple's. */
export interface FreshSignIn {
  idToken: string;
  authorizationCode?: string;
}

/** What the token exchange takes besides the ID token (the app API, The exchange). */
export interface ExchangeOptions {
  /** What the person sees in the list of their sessions, such as the phone's model. */
  sessionLabel?: string;
  /** Apple's, with Apple's ID token. */
  authorizationCode?: string;
}

/** What the client takes from its surroundings, which tests replace. */
export interface ClientOptions {
  /** A new Idempotency-Key: a random UUID. */
  newKey?: () => string;
  /** Waits `seconds`. */
  sleep?: (seconds: number) => Promise<void>;
  /** The time, in milliseconds since 1970. */
  clock?: () => number;
}

/** The app API's endpoints that need no sign-in: signing in, refreshing, signing out. */
export class SignInClient {
  private readonly clock: () => number;

  constructor(
    private readonly transport: Transport,
    private readonly settings: CloudSettings,
    options: ClientOptions = {},
  ) {
    this.clock = options.clock ?? Date.now;
  }

  /** A nonce, for the provider to put in its ID token (the app API, The nonce). */
  async nonce(): Promise<App.NonceResponse> {
    return this.body({
      operation: 'nonce',
      method: 'POST',
      path: `${API}/nonces`,
      success: [201],
      answer: 'nonce_response',
    });
  }

  /** A session's first tokens, for a provider's ID token (the app API, The exchange). */
  async exchange(idToken: string, options: ExchangeOptions = {}): Promise<App.TokenResponse> {
    return this.body({
      operation: 'exchange',
      method: 'POST',
      path: TOKEN_PATH,
      form: {
        grant_type: TOKEN_EXCHANGE,
        subject_token: idToken,
        subject_token_type: ID_TOKEN_TYPE,
        client_id: this.settings.client_id,
        session_label: options.sessionLabel,
        authorization_code: options.authorizationCode,
      },
      oauth: true,
      success: [200],
      answer: 'token_response',
    });
  }

  /** A session's next tokens: the refresh token given works only once (the app API, Refreshing). */
  async refresh(refreshToken: string): Promise<App.TokenResponse> {
    return this.body({
      operation: 'refresh',
      method: 'POST',
      path: TOKEN_PATH,
      form: {
        grant_type: REFRESH,
        refresh_token: refreshToken,
        client_id: this.settings.client_id,
      },
      oauth: true,
      success: [200],
      answer: 'token_response',
    });
  }

  /** End the session of a refresh token (the app API, Signing out). */
  async revoke(refreshToken: string): Promise<void> {
    await this.body({
      operation: 'revoke',
      method: 'POST',
      path: REVOKE_PATH,
      form: {
        token: refreshToken,
        token_type_hint: REFRESH_TOKEN_HINT,
        client_id: this.settings.client_id,
      },
      oauth: true,
      success: [200],
      answer: null,
    });
  }

  /** An ID token of the development provider, which signs test people in without Google or
   *  Apple: in a development cloud only (the app API, Development). */
  async developmentIdToken(person: App.DevelopmentIdTokenRequest): Promise<string> {
    const { id_token: idToken } = await this.body({
      operation: 'developmentIdToken',
      method: 'POST',
      path: `${API}/development/id-tokens`,
      json: person,
      success: [201],
      answer: 'development_id_token_response',
    });
    return idToken;
  }

  private async body<K extends AppDefinition | null>(call: Call<K>) {
    return (await exchange(this.transport, call, this.clock)).body;
  }
}

/** Who the API's requests speak for: the session of the person signed in (`account`'s). */
export interface Credentials {
  /** The access token for the next request; null when nobody is signed in. */
  accessToken(): Promise<string | null>;
  /**
   * A new access token, after the cloud refused `refused` with 401; null if the session has
   * ended. Whoever asks, one refresh at a time (ADR-0004, decision 4).
   */
  renew(refused: string): Promise<string | null>;
}

/** The app API's endpoints for a person signed in: their account, sessions, homes and devices. */
export class CloudClient {
  /**
   * The Idempotency-Key of each change whose outcome is unknown, by its method, path and body:
   * the same change sent again, by the client or by the person, keeps it, and a change altered
   * meanwhile is a new one, with a new key (the app API 1.24, Errors).
   */
  private readonly unknown = new Map<string, string>();
  private readonly newKey: () => string;
  private readonly sleep: (seconds: number) => Promise<void>;
  private readonly clock: () => number;

  constructor(
    private readonly transport: Transport,
    private readonly settings: CloudSettings,
    private readonly credentials: Credentials,
    options: ClientOptions = {},
  ) {
    this.newKey = options.newKey ?? randomUUID;
    this.sleep = options.sleep ?? wait;
    this.clock = options.clock ?? Date.now;
  }

  // The account.

  async account(): Promise<App.Account> {
    return this.body({ ...read('account', '/account'), answer: 'account' });
  }

  /** Change the account, if nobody changed it since `etag`: `etag_mismatch` otherwise. */
  async updateAccount(changes: Changes<App.AccountUpdate>, etag: string): Promise<App.Account> {
    return this.body({
      operation: 'updateAccount',
      method: 'PATCH',
      path: `${API}/account`,
      json: { ...changes, etag },
      success: [200],
      answer: 'account',
    });
  }

  /** Delete the account, with everything that is the person's, after a fresh sign-in. */
  async deleteAccount(signIn: FreshSignIn): Promise<void> {
    await this.body({
      operation: 'deleteAccount',
      method: 'POST',
      path: `${API}/account:delete`,
      json: idTokenRequest(signIn),
      success: [204],
      answer: null,
    });
  }

  /**
   * Link another provider's identity, from a fresh sign-in with it, `signIn`, and one just
   * before it with an identity that is the account's already, `accountIdToken`. That one needs
   * no authorization code: the cloud keeps Apple's refresh token for it (the app API,
   * Identities).
   */
  async linkIdentity(signIn: FreshSignIn, accountIdToken: string): Promise<App.Identity> {
    const body: App.IdentityLinkRequest = {
      ...idTokenRequest(signIn),
      account_id_token: accountIdToken,
    };
    return this.body({
      operation: 'linkIdentity',
      method: 'POST',
      path: `${API}/account/identities`,
      json: body,
      success: [201],
      answer: 'identity',
    });
  }

  /**
   * Remove one of the account's identities, after a fresh sign-in with one that stays,
   * `idToken`, which needs no authorization code, as `linkIdentity`'s `accountIdToken`
   * (the app API, Identities, and its example account.json).
   */
  async removeIdentity(identityId: string, idToken: string): Promise<void> {
    const body: App.IdTokenRequest = { id_token: idToken };
    await this.body({
      operation: 'removeIdentity',
      method: 'POST',
      path: `${API}/account/identities/${segment(identityId)}:delete`,
      json: body,
      success: [204],
      answer: null,
    });
  }

  async sessions(page: PageRequest = {}): Promise<App.SessionList> {
    return this.body({
      ...this.list('sessions', '/account/sessions', page),
      answer: 'session_list',
    });
  }

  async endSession(sessionId: string): Promise<void> {
    await this.body(remove('endSession', `/account/sessions/${segment(sessionId)}`));
  }

  /** End every session of the account but this one, also when there is none (the app API,
   *  Sessions). */
  async endOtherSessions(): Promise<void> {
    await this.body({
      operation: 'endOtherSessions',
      method: 'POST',
      path: `${API}/account/sessions:deleteOthers`,
      success: [204],
      answer: null,
    });
  }

  // Homes.

  async homes(page: PageRequest = {}): Promise<App.HomeList> {
    return this.body({ ...this.list('homes', '/homes', page), answer: 'home_list' });
  }

  /** Create a home, whose owner is the person signed in. */
  async createHome(home: App.HomeCreate): Promise<App.Home> {
    const answer = await this.change({
      operation: 'createHome',
      method: 'POST',
      path: `${API}/homes`,
      json: home,
      success: [201],
      answer: 'home',
    });
    return answer.body;
  }

  async home(homeId: string): Promise<App.Home> {
    return this.body({ ...read('home', `/homes/${segment(homeId)}`), answer: 'home' });
  }

  /** Change a home, if nobody changed it since `etag`: `etag_mismatch` otherwise. */
  async updateHome(
    homeId: string,
    changes: Changes<App.HomeUpdate>,
    etag: string,
  ): Promise<App.Home> {
    return this.body({
      operation: 'updateHome',
      method: 'PATCH',
      path: `${API}/homes/${segment(homeId)}`,
      json: { ...changes, etag },
      success: [200],
      answer: 'home',
    });
  }

  /** Hand a home over to another person in it with an account, after a fresh sign-in. */
  async transferHome(homeId: string, toMemberId: string, signIn: FreshSignIn): Promise<App.Home> {
    return this.body({
      operation: 'transferHome',
      method: 'POST',
      path: `${API}/homes/${segment(homeId)}:transfer`,
      json: { to_member_id: toMemberId, id_token: signIn.idToken },
      success: [200],
      answer: 'home',
    });
  }

  /** Delete a home, with all it holds, after a fresh sign-in. */
  async deleteHome(homeId: string, signIn: FreshSignIn): Promise<void> {
    await this.body({
      operation: 'deleteHome',
      method: 'POST',
      path: `${API}/homes/${segment(homeId)}:delete`,
      json: idTokenRequest(signIn),
      success: [204],
      answer: null,
    });
  }

  // The people in a home.

  async members(homeId: string, page: PageRequest = {}): Promise<App.MemberList> {
    const path = `/homes/${segment(homeId)}/members`;
    return this.body({ ...this.list('members', path, page), answer: 'member_list' });
  }

  /** Add a profile: a person who never signs in. */
  async addProfile(homeId: string, displayName: string): Promise<App.Member> {
    const answer = await this.change({
      operation: 'addProfile',
      method: 'POST',
      path: `${API}/homes/${segment(homeId)}/members`,
      json: { display_name: displayName },
      success: [201],
      answer: 'member',
    });
    return answer.body;
  }

  /** Change a person, if nobody changed them since `etag`: `etag_mismatch` otherwise. */
  async updateMember(
    homeId: string,
    memberId: string,
    changes: Changes<App.MemberUpdate>,
    etag: string,
  ): Promise<App.Member> {
    return this.body({
      operation: 'updateMember',
      method: 'PATCH',
      path: `${API}/homes/${segment(homeId)}/members/${segment(memberId)}`,
      json: { ...changes, etag },
      success: [200],
      answer: 'member',
    });
  }

  /** Remove a person; the person signed in leaves, if it is them. */
  async removeMember(homeId: string, memberId: string): Promise<void> {
    const path = `/homes/${segment(homeId)}/members/${segment(memberId)}`;
    await this.body(remove('removeMember', path));
  }

  // Invitations.

  /** An invitation, whose code this answer is the only one to carry. */
  async createInvitation(homeId: string): Promise<NewInvitation> {
    const invitation = await this.body({
      operation: 'createInvitation',
      method: 'POST',
      path: `${API}/homes/${segment(homeId)}/invitations`,
      success: [201],
      answer: 'invitation',
    });
    // The schema leaves the code and the link out of a listed invitation; the one just made
    // must carry both, the link ending with the code (the app API 1.16, Invitations).
    const { code, join_url: link } = invitation;
    if (code === undefined) {
      throw new ProtocolError('createInvitation', '/code', 'is missing');
    }
    if (link === undefined) {
      throw new ProtocolError('createInvitation', '/join_url', 'is missing');
    }
    if (!link.endsWith(`#${code}`)) {
      throw new ProtocolError('createInvitation', '/join_url', 'does not end with the code');
    }
    return { ...invitation, code, join_url: link };
  }

  async invitations(homeId: string, page: PageRequest = {}): Promise<App.InvitationList> {
    const path = `/homes/${segment(homeId)}/invitations`;
    return this.body({ ...this.list('invitations', path, page), answer: 'invitation_list' });
  }

  async revokeInvitation(homeId: string, invitationId: string): Promise<void> {
    const path = `/homes/${segment(homeId)}/invitations/${segment(invitationId)}`;
    await this.body(remove('revokeInvitation', path));
  }

  /** What a person sees of an invitation before they agree. The code goes in the body, never
   *  in a URL, to stay out of logs. */
  async lookUpInvitation(code: string): Promise<App.InvitationPreview> {
    return this.body({
      operation: 'lookUpInvitation',
      method: 'POST',
      path: `${API}/invitations:lookup`,
      json: { code },
      success: [200],
      answer: 'invitation_preview',
    });
  }

  /** Join the home of an invitation; `joined` is false when the person was in it already. */
  async acceptInvitation(code: string): Promise<{ home: App.Home; joined: boolean }> {
    const { status, body } = await this.send({
      operation: 'acceptInvitation',
      method: 'POST',
      path: `${API}/invitations:accept`,
      json: { code },
      success: [200, 201],
      answer: 'home',
    });
    return { home: body, joined: status === 201 };
  }

  // Devices.

  async devices(homeId: string, page: PageRequest = {}): Promise<App.DeviceList> {
    const path = `/homes/${segment(homeId)}/devices`;
    return this.body({ ...this.list('devices', path, page), answer: 'device_list' });
  }

  async device(homeId: string, deviceId: string): Promise<App.Device> {
    const path = `/homes/${segment(homeId)}/devices/${segment(deviceId)}`;
    return this.body({ ...read('device', path), answer: 'device' });
  }

  /** A challenge for one device to sign at set-up, with the server it is to use. A retry makes
   *  another, and the first expires unused. */
  async createDeviceChallenge(homeId: string): Promise<App.DeviceChallenge> {
    return this.body({
      operation: 'createDeviceChallenge',
      method: 'POST',
      path: `${API}/homes/${segment(homeId)}/device-challenges`,
      success: [201],
      answer: 'device_challenge',
    });
  }

  /** Relay the registration that a device signed at set-up; `added` is false when the device
   *  was in the home already, as one that lost what it kept. */
  async registerDevice(homeId: string, registration: App.DeviceRegistration): Promise<Registered> {
    const { status, body } = await this.change({
      operation: 'registerDevice',
      method: 'POST',
      path: `${API}/homes/${segment(homeId)}/devices`,
      json: registration,
      success: [200, 201],
      answer: 'device',
    });
    return { device: body, added: status === 201 };
  }

  /** Change a device, if nobody changed it since `etag`: `etag_mismatch` otherwise. */
  async updateDevice(
    homeId: string,
    deviceId: string,
    changes: Changes<App.DeviceUpdate>,
    etag: string,
  ): Promise<App.Device> {
    return this.body({
      operation: 'updateDevice',
      method: 'PATCH',
      path: `${API}/homes/${segment(homeId)}/devices/${segment(deviceId)}`,
      json: { ...changes, etag },
      success: [200],
      answer: 'device',
    });
  }

  /** Remove a device from the home, which unlinks it: the cloud forgets its key. */
  async removeDevice(homeId: string, deviceId: string): Promise<void> {
    const path = `/homes/${segment(homeId)}/devices/${segment(deviceId)}`;
    await this.body(remove('removeDevice', path));
  }

  /**
   * Ask a device to install `version`, the one it reports as `available` (the app API, Updating
   * a device). The cloud relays the request, and answers with the device once the device has
   * answered: its install waits for a state that it judges safe, or is under way. Asked again,
   * it answers as it did, so the request needs no Idempotency-Key.
   */
  async installUpdate(homeId: string, deviceId: string, version: string): Promise<App.Device> {
    return this.updateRequest('installUpdate', homeId, deviceId, { version });
  }

  /** Cancel the install of `version` while it waits; once started, it can no longer be
   *  cancelled (`update_in_progress`). */
  async cancelUpdate(homeId: string, deviceId: string, version: string): Promise<App.Device> {
    return this.updateRequest('cancelUpdate', homeId, deviceId, { version });
  }

  /** Turn a device's automatic updates on or off, move it to another of its channels, or both. */
  async configureUpdates(
    homeId: string,
    deviceId: string,
    changes: Changes<App.UpdateConfigureRequest>,
  ): Promise<App.Device> {
    return this.updateRequest('configureUpdates', homeId, deviceId, changes);
  }

  /**
   * Turn a device's Drop In on or off, for the owner and the members (the app
   * API 1.18, Dropping in: Its setting). The cloud relays it as an update request, and answers
   * with the device as the device's answer leaves it; asked again, it answers as it did.
   */
  async configureDropIn(homeId: string, deviceId: string, on: boolean): Promise<App.Device> {
    return this.updateRequest('configureDropIn', homeId, deviceId, { on });
  }

  /**
   * Ask a device to open set-up, for the owner and the members, so that it can be given another
   * network (the app API 1.19, Opening set-up). The cloud relays it as an update request, and
   * answers with the device, whose `setup` says that set-up is open; asked again, it answers the
   * same. The person then reads the code on the device's screen.
   */
  async openSetup(homeId: string, deviceId: string): Promise<App.Device> {
    return this.body({
      operation: 'openSetup',
      method: 'POST',
      path: `${API}/homes/${segment(homeId)}/devices/${segment(deviceId)}:openSetup`,
      success: [200],
      answer: 'device',
    });
  }

  /**
   * Confirm a device that the cloud holds, for the owner and the members (the app API 1.21,
   * Confirming a held device): the cloud answers with the device, no longer held, whose next
   * request for a token gets one. One that is not held is as it was, so the request is idempotent,
   * with no Idempotency-Key.
   */
  async confirmDevice(homeId: string, deviceId: string): Promise<App.Device> {
    return this.body({
      operation: 'confirmDevice',
      method: 'POST',
      path: `${API}/homes/${segment(homeId)}/devices/${segment(deviceId)}:confirm`,
      success: [200],
      answer: 'device',
    });
  }

  /**
   * Drop in on a device, for anyone in the home (the app API 1.17, Dropping in: Starting one).
   * The cloud opens it on the device, and answers once the device has joined the room, with the
   * person's own way into it in `media`. A retry with the same key gets the same Drop In.
   */
  async startDropIn(homeId: string, deviceId: string): Promise<App.DropIn> {
    const json: App.DropInStartRequest = { device_id: deviceId };
    const answer = await this.change({
      operation: 'startDropIn',
      method: 'POST',
      path: `${API}/homes/${segment(homeId)}/drop-ins`,
      json,
      success: [201],
      answer: 'drop_in',
    });
    return answer.body;
  }

  /** End a Drop In, for the person who dropped in and the owner: the cloud answers
   *  with it as it ended, and as it is when it had ended already (Ending one). */
  async endDropIn(homeId: string, dropInId: string): Promise<App.DropIn> {
    return this.body({
      operation: 'endDropIn',
      method: 'POST',
      path: `${API}/homes/${segment(homeId)}/drop-ins/${segment(dropInId)}:end`,
      success: [200],
      answer: 'drop_in',
    });
  }

  /** A page of the home's Drop Ins, the newest first: all of them for the owner, and
   *  a member's own for a member (The records). */
  async dropIns(homeId: string, page: PageRequest = {}): Promise<App.DropInList> {
    const path = `/homes/${segment(homeId)}/drop-ins`;
    return this.body({ ...this.list('dropIns', path, page), answer: 'drop_in_list' });
  }

  async dropIn(homeId: string, dropInId: string): Promise<App.DropIn> {
    const path = `/homes/${segment(homeId)}/drop-ins/${segment(dropInId)}`;
    return this.body({ ...read('dropIn', path), answer: 'drop_in' });
  }

  /** Delete a Drop In's record, for the owner alone; one under way ends first (The records). */
  async deleteDropIn(homeId: string, dropInId: string): Promise<void> {
    const path = `/homes/${segment(homeId)}/drop-ins/${segment(dropInId)}`;
    await this.body(remove('deleteDropIn', path));
  }

  /**
   * Delete the records of all the home's Drop Ins that have ended, for the owner alone, also when
   * there is none (the app API 1.20, The records: Deleting all at once): a Drop In under way goes
   * on, with its record. It is idempotent: a retry deletes only what has ended since.
   */
  async deleteEndedDropIns(homeId: string): Promise<void> {
    await this.body({
      operation: 'deleteEndedDropIns',
      method: 'POST',
      path: `${API}/homes/${segment(homeId)}/drop-ins:deleteEnded`,
      success: [204],
      answer: null,
    });
  }

  // How every request goes.

  /** One of the requests that the cloud relays to a device, the custom method `method`
   *  (AIP-136). */
  private updateRequest(
    method: 'installUpdate' | 'cancelUpdate' | 'configureUpdates' | 'configureDropIn',
    homeId: string,
    deviceId: string,
    json:
      App.UpdateVersionRequest | Changes<App.UpdateConfigureRequest> | App.DropInConfigureRequest,
  ): Promise<App.Device> {
    return this.body({
      operation: method,
      method: 'POST',
      path: `${API}/homes/${segment(homeId)}/devices/${segment(deviceId)}:${method}`,
      json,
      success: [200],
      answer: 'device',
    });
  }

  private list(operation: string, path: string, page: PageRequest) {
    return {
      ...read(operation, path),
      query: {
        page_size: page.pageSize ?? this.settings.page_size,
        page_token: page.pageToken || undefined,
      },
    };
  }

  private async body<K extends AppDefinition | null>(call: Omit<Call<K>, 'bearer'>) {
    return (await this.send(call)).body;
  }

  /** Forget the keys of the changes whose outcome is unknown: their session has ended. */
  forget(): void {
    this.unknown.clear();
  }

  /**
   * Send a change that the app API gives an Idempotency-Key, with the key it was first sent
   * with while its outcome is unknown: after no answer, a busy `409` or a `5xx`, which may
   * have made it ("Don't retry with a new idempotency key until you've resolved the original
   * outcome", Stripe, Server errors, read 2026-12-26). Any other answer settles it, and the
   * next such change has a new key.
   */
  private async change<K extends AppDefinition | null>(
    call: Omit<Call<K>, 'bearer' | 'key'>,
  ): Promise<Answer<K>> {
    const change = JSON.stringify([call.method, call.path, call.json]);
    const key = this.unknown.get(change) ?? this.newKey();
    this.unknown.set(change, key);
    try {
      const answer = await this.send({ ...call, key });
      this.unknown.delete(change);
      return answer;
    } catch (error) {
      if (!(error instanceof Unreachable || error instanceof Unavailable || busy(error))) {
        this.unknown.delete(change);
      }
      throw error;
    }
  }

  /**
   * Send `call` with the session's access token. A 401 renews the token once, and sends the
   * call again with it; a session that has ended is `SignedOut`.
   */
  private async send<K extends AppDefinition | null>(
    call: Omit<Call<K>, 'bearer'>,
  ): Promise<Answer<K>> {
    const token = await this.credentials.accessToken();
    if (token === null) {
      throw new SignedOut(call.operation);
    }
    try {
      return await this.sent({ ...call, bearer: token });
    } catch (error) {
      if (!(error instanceof Refused) || error.status !== 401) throw error;
    }
    const renewed = await this.credentials.renew(token);
    if (renewed === null) {
      throw new SignedOut(call.operation);
    }
    return this.sent({ ...call, bearer: renewed });
  }

  /**
   * Send `call`. One with an Idempotency-Key, which the protocol makes safe to repeat, is sent
   * again with the same key when no answer came, or when its first copy still runs (409
   * about:blank), up to `retries` times, waiting twice as long each time.
   */
  private async sent<K extends AppDefinition | null>(call: Call<K>): Promise<Answer<K>> {
    let delay = this.settings.retry_delay;
    for (let attempt = 0; ; attempt++) {
      try {
        return await exchange(this.transport, call, this.clock);
      } catch (error) {
        const repeatable = call.key !== undefined && (busy(error) || error instanceof Unreachable);
        if (!repeatable || attempt >= this.settings.retries) throw error;
      }
      await this.sleep(delay);
      delay *= 2;
    }
  }
}

/** A change's first copy still runs at the cloud: `409` `about:blank`, with its key. */
function busy(error: unknown): boolean {
  return error instanceof Refused && error.status === 409 && error.type === ABOUT_BLANK;
}

function read(operation: string, path: string) {
  return { operation, method: 'GET' as const, path: `${API}${path}`, success: [200] };
}

function remove(operation: string, path: string): Omit<Call<null>, 'bearer'> {
  return { operation, method: 'DELETE', path: `${API}${path}`, success: [204], answer: null };
}

function idTokenRequest(signIn: FreshSignIn): App.IdTokenRequest {
  return signIn.authorizationCode === undefined
    ? { id_token: signIn.idToken }
    : { id_token: signIn.idToken, authorization_code: signIn.authorizationCode };
}

/** An identifier, as one segment of a path. */
function segment(id: string): string {
  return encodeURIComponent(id);
}

function wait(seconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, seconds * 1000));
}
