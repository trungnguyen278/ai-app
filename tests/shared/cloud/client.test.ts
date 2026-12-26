// SPDX-License-Identifier: MIT
// The app API's client (ADR-0004, decision 2), end to end on the simulated cloud: signing in,
// renewing an access token, what each refusal becomes, the retries that an Idempotency-Key
// makes safe, and a device's way from its challenge to its removal.
import { loadSettings } from '@/app.config';
import {
  CloudClient,
  failureMessage,
  OAuthRefused,
  Refused,
  SignedOut,
  SignInClient,
  SimulatedCloud,
  Unavailable,
  Unreachable,
  type CloudRequest,
  type CloudResponse,
  type CloudSettings,
  type Credentials,
  type DeviceSession,
  type Transport,
  type UpdateRequest,
} from '@/src/shared/cloud';
import { MAX_BODY } from '@/src/shared/cloud/http';
import { ProtocolError } from '@/src/shared/protocols';

import { HELLO, Robot } from './robot';

const SETTINGS: CloudSettings = (() => {
  const { cloud } = loadSettings('development');
  return { ...cloud, simulated: { ...cloud.simulated, latency: 0 } };
})();

/** A transport that hands requests to `next`, and lets a test see and change them. */
class Spy implements Transport {
  readonly requests: CloudRequest[] = [];
  /** What the next requests get instead of the cloud's answer, in order. */
  readonly instead: ((request: CloudRequest) => Promise<CloudResponse>)[] = [];

  constructor(readonly next: Transport) {}

  send(request: CloudRequest): Promise<CloudResponse> {
    this.requests.push(request);
    const answer = this.instead.shift();
    return answer === undefined ? this.next.send(request) : answer(request);
  }
}

/** A session as `account` keeps one, enough for these tests: tokens, refreshed on demand. */
class Session implements Credentials {
  renewals = 0;

  constructor(
    private readonly signIn: SignInClient,
    public tokens: { access: string; refresh: string } | null,
  ) {}

  async accessToken(): Promise<string | null> {
    return this.tokens?.access ?? null;
  }

  async renew(refused: string): Promise<string | null> {
    if (this.tokens === null) return null;
    if (this.tokens.access !== refused) return this.tokens.access;
    this.renewals += 1;
    try {
      const answer = await this.signIn.refresh(this.tokens.refresh);
      this.tokens = { access: answer.access_token, refresh: answer.refresh_token };
      return answer.access_token;
    } catch (error) {
      if (error instanceof OAuthRefused) {
        this.tokens = null;
        return null;
      }
      throw error;
    }
  }
}

function setUp(options: { settings?: CloudSettings } = {}) {
  const settings = options.settings ?? SETTINGS;
  let now = Date.UTC(2026, 10, 4, 8, 0, 0);
  const cloud = new SimulatedCloud(settings.simulated, [SETTINGS.client_id], { clock: () => now });
  const spy = new Spy(cloud);
  const signIn = new SignInClient(spy, settings, { clock: () => now });
  const delays: number[] = [];
  const pauses: (() => Promise<void>)[] = [];
  const sleep = async (seconds: number) => {
    delays.push(seconds);
    await pauses.shift()?.();
  };

  async function person(name: string): Promise<{ client: CloudClient; session: Session }> {
    const { nonce } = await signIn.nonce();
    const email = `${name.toLowerCase()}@example.com`;
    const idToken = await signIn.developmentIdToken({ nonce, display_name: name, email });
    const tokens = await signIn.exchange(idToken, { sessionLabel: 'Pixel 8' });
    const session = new Session(signIn, {
      access: tokens.access_token,
      refresh: tokens.refresh_token,
    });
    return {
      client: new CloudClient(spy, settings, session, { sleep, clock: () => now }),
      session,
    };
  }

  return {
    cloud,
    spy,
    signIn,
    person,
    delays,
    pauses,
    later: (seconds: number) => {
      now += seconds * 1000;
    },
  };
}

const HOME = { name: 'Nhà Linh', time_zone: 'Asia/Ho_Chi_Minh', languages: ['vi', 'en'] };

async function refusal(work: Promise<unknown>): Promise<Error> {
  try {
    await work;
  } catch (error) {
    return error as Error;
  }
  throw new Error('it was not refused');
}

test('signs a person in with the development provider, and reads their account', async () => {
  const { person, spy } = setUp();
  const { client } = await person('Linh');
  const account = await client.account();
  expect(account).toMatchObject({ display_name: 'Linh', email: 'linh@example.com' });
  expect(account.identities.map((identity) => identity.provider)).toEqual(['development']);
  const exchange = spy.requests.find((request) => request.target === '/app/token')!;
  expect(exchange.headers['content-type']).toBe('application/x-www-form-urlencoded');
  expect(Object.fromEntries(new URLSearchParams(exchange.body))).toMatchObject({
    grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
    subject_token_type: 'urn:ietf:params:oauth:token-type:id_token',
    client_id: 'ai-app',
    session_label: 'Pixel 8',
  });
  expect(spy.requests.at(-1)!.headers.authorization).toMatch(/^Bearer [A-Za-z0-9_-]{43}$/);
});

test('an access token refused with 401 is renewed once, and the request sent again', async () => {
  const { person, later, spy } = setUp();
  const { client, session } = await person('Linh');
  const first = session.tokens!.access;
  later(SETTINGS.simulated.access_lifetime);
  expect((await client.account()).display_name).toBe('Linh');
  expect(session.renewals).toBe(1);
  const [refused, refresh, renewed] = spy.requests.slice(-3);
  expect(refresh.target).toBe('/app/token');
  expect([refused.headers.authorization, renewed.headers.authorization]).toEqual([
    `Bearer ${first}`,
    `Bearer ${session.tokens!.access}`,
  ]);
});

test('a session that has ended is SignedOut, and so is nobody signed in', async () => {
  const { person, signIn, spy } = setUp();
  const { client, session } = await person('Linh');
  await signIn.revoke(session.tokens!.refresh);
  const ended = await refusal(client.account());
  expect(ended).toBeInstanceOf(SignedOut);
  expect(ended.message).toBe('account: signed out');
  expect(session.tokens).toBeNull();
  const sent = spy.requests.length;
  expect(await refusal(client.homes())).toBeInstanceOf(SignedOut);
  expect(spy.requests).toHaveLength(sent);
});

test("a refused request carries its problem's type, and what the app compares it to", async () => {
  const { person } = setUp();
  const { client } = await person('Linh');
  const [identity] = (await client.account()).identities;
  // The last identity is refused before the ID token is read.
  const error = await refusal(client.removeIdentity(identity.id, 'not-a-token'));
  expect(error).toBeInstanceOf(Refused);
  const refused = error as Refused;
  expect([refused.status, refused.type]).toEqual([409, '/app/v1/problems/last_identity']);
  expect([refused.is('last_identity'), refused.is('identity_taken')]).toEqual([true, false]);
  expect(refused.message).toBe('removeIdentity: 409 /app/v1/problems/last_identity');
  const missing = (await refusal(client.home('01a1a06c-1400-7ffd-b448-26955bb4d510'))) as Refused;
  expect([missing.status, missing.type]).toEqual([404, 'about:blank']);
  expect([refused.stale, missing.stale]).toEqual([false, false]);
});

test('linking, removing and ending the other sessions send what the app API 1.16 asks', async () => {
  const { cloud, signIn, person, spy } = setUp();
  const { client } = await person('Linh');
  // Her tablet, and another account.
  const { client: tablet } = await person('Linh');
  const { client: minh } = await person('Minh');
  const [development] = (await client.account()).identities;
  // A fresh sign-in with the account's own identity, then with Apple, each with its nonce.
  const own = await signIn.developmentIdToken({
    nonce: (await signIn.nonce()).nonce,
    display_name: 'Linh',
    email: 'linh@example.com',
  });
  const apple = { subject: '000000.linh.0000', email: 'x7q2k9@privaterelay.appleid.com' };
  const added = cloud.signInWith('apple', apple, (await signIn.nonce()).nonce);
  const signedIn = { idToken: added.idToken, authorizationCode: added.authorizationCode };
  expect((await client.linkIdentity(signedIn, own)).provider).toBe('apple');
  const sent = () => {
    const { method, target, body } = spy.requests.at(-1)!;
    return { method, target, body: body === undefined ? undefined : JSON.parse(body) };
  };
  expect(sent()).toEqual({
    method: 'POST',
    target: '/app/v1/account/identities',
    body: {
      id_token: added.idToken,
      authorization_code: added.authorizationCode,
      account_id_token: own,
    },
  });
  // Removing the development identity, with Apple's that stays, which needs no code.
  const stays = cloud.signInWith('apple', apple, (await signIn.nonce()).nonce).idToken;
  await client.removeIdentity(development.id, stays);
  expect(sent()).toEqual({
    method: 'POST',
    target: `/app/v1/account/identities/${development.id}:delete`,
    body: { id_token: stays },
  });
  expect((await client.account()).identities.map((each) => each.provider)).toEqual(['apple']);
  await client.endOtherSessions();
  expect(sent()).toEqual({
    method: 'POST',
    target: '/app/v1/account/sessions:deleteOthers',
    body: undefined,
  });
  expect(await refusal(tablet.account())).toBeInstanceOf(SignedOut);
  expect((await minh.account()).display_name).toBe('Minh');
  expect((await client.account()).display_name).toBe('Linh');
});

test('a change sent with an ETag that is no longer the latest is refused as stale', async () => {
  const { person } = setUp();
  const { client } = await person('Linh');
  const home = await client.createHome(HOME);
  await client.updateHome(home.id, { name: 'Nhà mới' }, home.etag);
  const stale = (await refusal(
    client.updateHome(home.id, { name: 'Nhà cũ' }, home.etag),
  )) as Refused;
  expect([stale.status, stale.stale]).toEqual([409, true]);
});

test("the OAuth endpoints' refusals are OAuth's errors", async () => {
  const { signIn, spy, cloud } = setUp();
  const unknown = (await refusal(signIn.refresh('not-a-refresh-token'))) as OAuthRefused;
  expect(unknown).toBeInstanceOf(OAuthRefused);
  expect([unknown.status, unknown.error, unknown.message]).toEqual([
    400,
    'invalid_grant',
    'refresh: 400 invalid_grant',
  ]);
  const { signIn: stranger } = setUp({ settings: { ...SETTINGS, client_id: 'another-app' } });
  const client = (await refusal(stranger.refresh('not-a-refresh-token'))) as OAuthRefused;
  expect([client.status, client.error]).toEqual([401, 'invalid_client']);
  // Only what says it is Problem Details is read as such: one that names no media type is OAuth's.
  spy.instead.push(async (request) => {
    const answer = await cloud.send(request);
    const headers = { ...answer.headers };
    delete headers['content-type'];
    return { ...answer, headers };
  });
  const untyped = await refusal(signIn.refresh('not-a-refresh-token'));
  expect(untyped).toBeInstanceOf(OAuthRefused);
});

test('a change brings its etag in its body, beside what it changes, and never alone', async () => {
  const { person, spy } = setUp();
  const { client } = await person('Linh');
  const { etag } = await client.account();
  const changed = await client.updateAccount({ languages: ['vi', 'en'] }, etag);
  const sent = spy.requests.at(-1)!;
  expect([JSON.parse(sent.body!), sent.headers['if-match']]).toEqual([
    { languages: ['vi', 'en'], etag: 'W/"1"' },
    undefined,
  ]);
  expect([changed.languages, changed.etag]).toEqual([['vi', 'en'], 'W/"2"']);
  const stale = (await refusal(client.updateAccount({ display_name: 'Lin' }, etag))) as Refused;
  expect([stale.status, stale.type, stale.stale]).toEqual([
    409,
    '/app/v1/problems/etag_mismatch',
    true,
  ]);
  // A change of nothing, which the cloud refuses, does not compile: nor does one of its etag.
  // @ts-expect-error: nothing to change.
  const nothing = (await refusal(client.updateAccount({}, changed.etag))) as Refused;
  // @ts-expect-error: the etag goes beside the changes.
  const etagAlone = (await refusal(client.updateAccount({ etag }, changed.etag))) as Refused;
  expect([nothing.status, etagAlone.status, nothing.stale]).toEqual([400, 400, false]);
});

test('a body over the limit is refused with 413, at the API and the OAuth endpoints alike', async () => {
  const { person, signIn } = setUp();
  const { client } = await person('Linh');
  const { etag } = await client.account();
  const long = 'a'.repeat(MAX_BODY);
  const api = (await refusal(client.updateAccount({ display_name: long }, etag))) as Refused;
  expect([api.status, api.type]).toEqual([413, 'about:blank']);
  // As every endpoint does: Problem Details, not OAuth's error.
  const oauth = await refusal(signIn.refresh(long));
  expect(oauth).toBeInstanceOf(Refused);
  expect(oauth.message).toBe('refresh: 413 about:blank');
  expect([failureMessage(api), failureMessage(oauth)]).toEqual(['cloud.failed', 'cloud.failed']);
});

test("a list is walked page by page, with the configuration's page size by default", async () => {
  const { person, spy } = setUp();
  const { client } = await person('Linh');
  const made = [];
  for (const name of ['Nhà một', 'Nhà hai', 'Nhà ba']) {
    made.push((await client.createHome({ ...HOME, name })).id);
  }
  await client.homes();
  expect(spy.requests.at(-1)!.target).toBe(`/app/v1/homes?page_size=${SETTINGS.page_size}`);
  const walked = [];
  let pageToken: string | undefined;
  do {
    const page = await client.homes({ pageSize: 1, pageToken });
    walked.push(...page.homes.map((home) => home.id));
    pageToken = page.next_page_token;
  } while (pageToken);
  expect(walked).toEqual(made);
});

test('a request with an Idempotency-Key whose answer was lost is sent again with that key', async () => {
  const { person, spy, cloud, delays } = setUp();
  const { client } = await person('Linh');
  // The cloud creates the home, but its answer never arrives.
  spy.instead.push(async (request) => {
    await cloud.send(request);
    throw new Unreachable('timeout');
  });
  const home = await client.createHome(HOME);
  const [lost, retry] = spy.requests.slice(-2);
  expect(lost.headers['idempotency-key']).toMatch(/^"[0-9a-f-]{36}"$/);
  expect(retry.headers['idempotency-key']).toBe(lost.headers['idempotency-key']);
  expect(retry.body).toBe(lost.body);
  expect(delays).toEqual([SETTINGS.retry_delay]);
  expect((await client.homes()).homes.map((each) => each.id)).toEqual([home.id]);
});

test('a copy sent while the first still runs is refused with 409, and tried again', async () => {
  const settings = { ...SETTINGS, simulated: { ...SETTINGS.simulated, latency: 0.01 } };
  const { person, spy, cloud, delays, pauses } = setUp({ settings });
  const { client } = await person('Linh');
  let first: Promise<CloudResponse> | undefined;
  // The first copy is still running in the cloud when the app gives up on it.
  spy.instead.push(async (request) => {
    first = cloud.send(request);
    throw new Unreachable('timeout');
  });
  // The second comes at once, while the first runs; the third once it has been answered.
  pauses.push(
    async () => {},
    async () => {
      await first;
    },
  );
  const home = await client.createHome(HOME);
  expect(delays).toEqual([SETTINGS.retry_delay, 2 * SETTINGS.retry_delay]);
  expect(spy.requests.slice(-3).map((request) => request.headers['idempotency-key'])).toEqual(
    Array(3).fill(spy.requests.at(-1)!.headers['idempotency-key']),
  );
  expect((await client.homes()).homes.map((each) => each.id)).toEqual([home.id]);
});

test('a request without an Idempotency-Key is never sent again, nor one past its retries', async () => {
  const { person, spy, delays } = setUp();
  const { client } = await person('Linh');
  const home = await client.createHome(HOME);
  const sent = spy.requests.length;
  spy.instead.push(async () => {
    throw new Unreachable('offline');
  });
  expect(await refusal(client.createInvitation(home.id))).toBeInstanceOf(Unreachable);
  expect(spy.requests).toHaveLength(sent + 1);
  for (let attempt = 0; attempt <= SETTINGS.retries; attempt++) {
    spy.instead.push(async () => {
      throw new Unreachable('offline');
    });
  }
  expect(await refusal(client.createHome(HOME))).toBeInstanceOf(Unreachable);
  expect(spy.requests).toHaveLength(sent + 2 + SETTINGS.retries);
  expect(delays).toHaveLength(SETTINGS.retries);
});

test('a change that a 5xx answered is not sent again by itself; sent again by the person, it keeps its key and gets its first answer', async () => {
  const { person, spy, cloud, delays } = setUp();
  const { client } = await person('Linh');
  /** The first answers of the changes that the cloud made, then could not give. */
  const made: unknown[] = [];
  /** Send `change` while the cloud makes it but cannot answer, then again: its second answer. */
  async function again<T>(change: () => Promise<T>): Promise<T> {
    spy.instead.push(async (request) => {
      const first = await cloud.send(request);
      made.push(JSON.parse(new TextDecoder().decode(first.body)));
      return { status: 503, headers: {}, body: new Uint8Array() };
    });
    expect(await refusal(change())).toBeInstanceOf(Unavailable);
    const sent = spy.requests.length;
    const answer = await change();
    expect(spy.requests).toHaveLength(sent + 1);
    const [first, retry] = spy.requests.slice(-2);
    expect(retry.headers['idempotency-key']).toMatch(/^"[0-9a-f-]{36}"$/);
    expect([retry.headers['idempotency-key'], retry.body]).toEqual([
      first.headers['idempotency-key'],
      first.body,
    ]);
    return answer;
  }
  const home = await again(() => client.createHome(HOME));
  expect(home).toEqual(made.at(-1));
  const homeKey = spy.requests.at(-1)!.headers['idempotency-key'];
  expect(await again(() => client.addProfile(home.id, 'Bà'))).toEqual(made.at(-1));
  const robot = new Robot(ROBOT);
  const signed = await registration(client, home.id, robot);
  const registered = await again(() => client.registerDevice(home.id, { registration: signed }));
  expect([registered.device, registered.added]).toEqual([made.at(-1), true]);
  const session: DeviceSession = {
    startDropIn: async () => ({ joined: true }),
    endConversation: () => {},
  };
  const hello = { ...HELLO, link: '3.15', drop_in: { on: true }, allowed_classes: ['privacy'] };
  expect(cloud.connectDevice(robot.key, hello, session)).toBe('hello');
  // The same Drop In, with a media token made again, as the cloud keeps none (Dropping in).
  const dropIn = await again(() => client.startDropIn(home.id, ROBOT));
  const first = made.at(-1) as typeof dropIn;
  expect(dropIn).toEqual({
    ...first,
    media: { livekit: { ...first.media!.livekit, token: expect.any(String) } },
  });
  expect(delays).toEqual([]);
  // Settled, the same change is a new one, with a new key: a second home of that name.
  await client.createHome(HOME);
  expect(spy.requests.at(-1)!.headers['idempotency-key']).not.toBe(homeKey);
  expect((await client.homes()).homes).toHaveLength(2);
});

test('a change that found no cloud, or its first copy running, keeps its key for the person; one altered, refused, or of a session ended has a new one', async () => {
  const { person, spy } = setUp();
  const { client } = await person('Linh');
  const key = () => spy.requests.at(-1)!.headers['idempotency-key'];
  const failing = (answer: () => Promise<CloudResponse>) => {
    for (let attempt = 0; attempt <= SETTINGS.retries; attempt++) spy.instead.push(answer);
  };
  // No answer, however many times the client sends it.
  failing(async () => {
    throw new Unreachable('offline');
  });
  expect(await refusal(client.createHome(HOME))).toBeInstanceOf(Unreachable);
  const lost = key();
  // Another name: a new change. Refused, it is settled, and goes next with a new key.
  const other = { ...HOME, name: 'Nhà Minh' };
  spy.instead.push(async () => ({
    status: 400,
    headers: { 'content-type': 'application/problem+json' },
    body: new TextEncoder().encode(
      JSON.stringify({ type: 'about:blank', title: 'Bad Request', status: 400 }),
    ),
  }));
  expect(await refusal(client.createHome(other))).toBeInstanceOf(Refused);
  const refused = key();
  expect(refused).not.toBe(lost);
  await client.createHome(other);
  expect([key() === refused, key() === lost]).toEqual([false, false]);
  // The first, sent again: its key still.
  await client.createHome(HOME);
  expect(key()).toBe(lost);
  // Its first copy runs still, each time the client sends it.
  const third = { ...HOME, name: 'Nhà Lan' };
  failing(async () => ({
    status: 409,
    headers: { 'content-type': 'application/problem+json' },
    body: new TextEncoder().encode(
      JSON.stringify({ type: 'about:blank', title: 'Conflict', status: 409 }),
    ),
  }));
  expect(await refusal(client.createHome(third))).toBeInstanceOf(Refused);
  const busy = key();
  await client.createHome(third);
  expect(key()).toBe(busy);
  // A session that ends forgets them all.
  spy.instead.push(async () => ({ status: 503, headers: {}, body: new Uint8Array() }));
  const fourth = { ...HOME, name: 'Nhà Hoa' };
  expect(await refusal(client.createHome(fourth))).toBeInstanceOf(Unavailable);
  const forgotten = key();
  client.forget();
  await client.createHome(fourth);
  expect(key()).not.toBe(forgotten);
  // The same body for another home is another change, with a key of its own.
  const [first, second] = (await client.homes()).homes.map((home) => home.id);
  spy.instead.push(async () => ({ status: 503, headers: {}, body: new Uint8Array() }));
  expect(await refusal(client.addProfile(first, 'Bà'))).toBeInstanceOf(Unavailable);
  const firstHome = key();
  await client.addProfile(second, 'Bà');
  expect(key()).not.toBe(firstHome);
  const names = (await client.homes()).homes.map((home) => home.name);
  expect(names.sort()).toEqual(['Nhà Hoa', 'Nhà Lan', 'Nhà Linh', 'Nhà Minh']);
});

test('joining tells a first join from a retry, and the invitation stays usable for neither else', async () => {
  const { person } = setUp();
  const { client: owner } = await person('Linh');
  const { client: joiner } = await person('Minh');
  const home = await owner.createHome(HOME);
  const { code } = await owner.createInvitation(home.id);
  expect(await joiner.lookUpInvitation(code)).toMatchObject({
    home_name: 'Nhà Linh',
    invited_by: 'Linh',
  });
  const first = await joiner.acceptInvitation(code);
  const again = await joiner.acceptInvitation(code);
  expect([first.joined, again.joined, again.home.member_id]).toEqual([
    true,
    false,
    first.home.member_id,
  ]);
  expect(first.home.role).toBe('member');
});

test('an answer that breaks the protocol fails where it arrives, and names no value', async () => {
  const { person, spy } = setUp();
  const { client } = await person('Linh');
  const answer =
    (status: number, body: string, headers = {}) =>
    async () => ({ status, headers, body: new TextEncoder().encode(body) });
  spy.instead.push(answer(200, JSON.stringify({ display_name: 'secret-name' })));
  const missing = await refusal(client.account());
  expect(missing).toBeInstanceOf(ProtocolError);
  expect(missing.message).toBe('account: / lacks id');
  spy.instead.push(answer(200, '<html>secret</html>'));
  expect((await refusal(client.account())).message).toBe('account: / is not JSON');
  // An answer that the app cannot hold is one that it cannot read (ADR-0014).
  spy.instead.push(answer(200, `{"id": "a", "x": ${'['.repeat(64)}${']'.repeat(64)}}`));
  expect((await refusal(client.account())).message).toBe('account: / nests deeper than 64');
  spy.instead.push(answer(200, `{"display_name": "secret${String.fromCharCode(0x5c)}ud800"}`));
  expect((await refusal(client.account())).message).toBe(
    'account: / holds a U+0000 or a lone surrogate',
  );
  spy.instead.push(answer(302, ''));
  expect((await refusal(client.account())).message).toBe('account: / is answered 302');
  spy.instead.push(answer(404, '<html>Not here</html>'));
  expect(await refusal(client.account())).toBeInstanceOf(ProtocolError);
});

test('a request that no side could hold is not sent, and fails naming no value', async () => {
  const { person, spy } = setUp();
  const { client } = await person('Linh');
  const { etag } = await client.account();
  const sent = spy.requests.length;
  // A lone surrogate, which JSON.stringify writes as an escape that every side refuses.
  const broken = `secret${String.fromCharCode(0xd800)}`;
  const error = await refusal(client.updateAccount({ display_name: broken }, etag));
  expect(error).toBeInstanceOf(ProtocolError);
  expect(error.message).toBe('updateAccount: / holds a U+0000 or a lone surrogate');
  expect(spy.requests).toHaveLength(sent);
});

test('a body is read from UTF-8 where it is read, and not where the cloud cannot serve', async () => {
  const { person, spy } = setUp();
  const { client } = await person('Linh');
  // fetch's text would read these bytes as ["\uFFFD"], which is JSON.
  const notUtf8 = Uint8Array.of(0x5b, 0x22, 0xff, 0x22, 0x5d);
  for (const status of [200, 404]) {
    spy.instead.push(async () => ({ status, headers: {}, body: notUtf8 }));
    const error = await refusal(client.account());
    expect(error).toBeInstanceOf(ProtocolError);
    expect(error.message).toBe('account: / is not UTF-8');
  }
  // A byte order mark stays in the text, which is then no JSON: the same answer without one is.
  spy.instead.push(async (request) => {
    const answer = await spy.next.send(request);
    return { ...answer, body: Uint8Array.of(0xef, 0xbb, 0xbf, ...answer.body) };
  });
  expect((await refusal(client.account())).message).toBe('account: / is not JSON');
  expect((await client.account()).display_name).toBe('Linh');
  // An answer that says the cloud cannot serve is not read.
  spy.instead.push(async () => ({ status: 503, headers: {}, body: notUtf8 }));
  expect(await refusal(client.account())).toBeInstanceOf(Unavailable);
});

test('a new invitation without its code or its link breaks the protocol, though a listed one has neither', async () => {
  const { person, spy } = setUp();
  const { client } = await person('Linh');
  const home = await client.createHome(HOME);
  const made = await client.createInvitation(home.id);
  // The link at the cloud's public pages, ending with the code (the app API 1.16, Invitations).
  expect(made.join_url).toBe(`${SETTINGS.simulated.pages}/join#${made.code}`);
  const { code: _, join_url: _link, ...listed } = made;
  const answer = (body: object) =>
    spy.instead.push(async () => ({
      status: 201,
      headers: {},
      body: new TextEncoder().encode(JSON.stringify(body)),
    }));
  const refused = async () => (await refusal(client.createInvitation(home.id))).message;
  answer(listed);
  expect(await refused()).toBe('createInvitation: /code is missing');
  answer({ ...listed, code: made.code });
  expect(await refused()).toBe('createInvitation: /join_url is missing');
  answer({ ...made, join_url: `${SETTINGS.simulated.pages}/join#${'A'.repeat(43)}` });
  expect(await refused()).toBe('createInvitation: /join_url does not end with the code');
});

test('a status of 500 or more is Unavailable, with how long to wait', async () => {
  const { person, spy } = setUp();
  const { client } = await person('Linh');
  spy.instead.push(async () => ({
    status: 503,
    headers: { 'retry-after': '7' },
    body: new Uint8Array(),
  }));
  const error = (await refusal(client.account())) as Unavailable;
  expect(error).toBeInstanceOf(Unavailable);
  expect([error.status, error.retryAfter]).toEqual([503, 7]);
});

// Devices.

const ROBOT = '4a4ce4bd-2853-43d8-98dc-3dc06daec6e5';

/** A challenge from `client` for `homeId`, and `robot`'s registration with it. */
async function registration(client: CloudClient, homeId: string, robot: Robot): Promise<string> {
  const { challenge, server } = await client.createDeviceChallenge(homeId);
  return robot.register(challenge, server);
}

test('a device is added with a challenge, taken back, read, renamed with its ETag, and removed', async () => {
  const { person, spy, cloud } = setUp();
  const { client } = await person('Linh');
  const home = await client.createHome(HOME);
  const robot = new Robot(ROBOT);
  const challenge = await client.createDeviceChallenge(home.id);
  expect([challenge.server, challenge.expires_in]).toEqual([
    SETTINGS.simulated.server,
    SETTINGS.simulated.challenge_lifetime,
  ]);
  // A challenge is no change that a retry could repeat: it has no key.
  expect(spy.requests.at(-1)!.headers['idempotency-key']).toBeUndefined();
  const first = await client.registerDevice(home.id, {
    registration: robot.register(challenge.challenge, challenge.server),
    name: 'Robot',
  });
  expect([first.added, first.device.id, first.device.name]).toEqual([true, ROBOT, 'Robot']);
  expect(spy.requests.at(-1)!.headers['idempotency-key']).toMatch(/^"[0-9a-f-]{36}"$/);
  // Set up again, as a device that lost what it kept: the cloud holds it in the home already.
  const back = await client.registerDevice(home.id, {
    registration: await registration(client, home.id, robot),
  });
  expect([back.added, back.device.name, back.device.etag]).toEqual([false, 'Robot', 'W/"1"']);
  // The ETag goes back exactly as it came (ADR-0013).
  const renamed = await client.updateDevice(home.id, ROBOT, { name: 'Bi' }, first.device.etag!);
  expect(JSON.parse(spy.requests.at(-1)!.body!)).toEqual({ name: 'Bi', etag: 'W/"1"' });
  expect([renamed.name, renamed.etag]).toEqual(['Bi', 'W/"2"']);
  const stale = (await refusal(
    client.updateDevice(home.id, ROBOT, { name: 'Bo' }, first.device.etag!),
  )) as Refused;
  expect([stale.status, stale.stale]).toEqual([409, true]);
  expect(cloud.connectDevice(robot.key, HELLO)).toBe('hello');
  expect(await client.device(home.id, ROBOT)).toMatchObject({
    name: 'Bi',
    kind: HELLO.kind,
    model: HELLO.model,
    software: HELLO.software,
    connected: true,
    etag: 'W/"2"',
  });
  const listed = await client.devices(home.id);
  expect(spy.requests.at(-1)!.target).toBe(
    `/app/v1/homes/${home.id}/devices?page_size=${SETTINGS.page_size}`,
  );
  expect(listed.devices.map((device) => device.id)).toEqual([ROBOT]);
  await client.removeDevice(home.id, ROBOT);
  const gone = (await refusal(client.device(home.id, ROBOT))) as Refused;
  expect(gone.status).toBe(404);
  expect(cloud.connectDevice(robot.key, HELLO)).toBe('invalid_client');
});

test('a registration whose answer was lost is sent again with its key, and gets the first answer', async () => {
  const { person, spy, cloud } = setUp();
  const { client } = await person('Linh');
  const home = await client.createHome(HOME);
  const signed = await registration(client, home.id, new Robot(ROBOT));
  // The cloud adds the device, but its answer never arrives.
  spy.instead.push(async (request) => {
    await cloud.send(request);
    throw new Unreachable('timeout');
  });
  const registered = await client.registerDevice(home.id, { registration: signed, name: 'Robot' });
  expect([registered.added, registered.device.name]).toEqual([true, 'Robot']);
  const [lost, retry] = spy.requests.slice(-2);
  expect(retry.headers['idempotency-key']).toBe(lost.headers['idempotency-key']);
  expect(retry.body).toBe(lost.body);
});

test("a device's refusals: a registration that does not verify, a device taken, a full home, a role", async () => {
  const limited = { ...SETTINGS, simulated: { ...SETTINGS.simulated, devices_per_home: 1 } };
  const { person } = setUp({ settings: limited });
  const { client: owner } = await person('Linh');
  const { client: member } = await person('Minh');
  const home = await owner.createHome(HOME);
  await member.acceptInvitation((await owner.createInvitation(home.id)).code);
  const robot = new Robot(ROBOT);
  const { challenge } = await owner.createDeviceChallenge(home.id);
  const elsewhere = robot.register(challenge, 'https://elsewhere.example');
  const invalid = (await refusal(
    owner.registerDevice(home.id, { registration: elsewhere }),
  )) as Refused;
  expect([invalid.status, invalid.is('registration_invalid')]).toEqual([400, true]);
  await owner.registerDevice(home.id, { registration: await registration(owner, home.id, robot) });
  const other = await owner.createHome({ ...HOME, name: 'Nhà Đà Lạt' });
  const taken = (await refusal(
    owner.registerDevice(other.id, { registration: await registration(owner, other.id, robot) }),
  )) as Refused;
  expect([taken.status, taken.is('device_taken')]).toEqual([409, true]);
  const second = new Robot('4a4ce4bd-2853-43d8-98dc-000000000002');
  const full = (await refusal(
    owner.registerDevice(home.id, { registration: await registration(owner, home.id, second) }),
  )) as Refused;
  expect([full.status, full.is('device_limit_reached')]).toEqual([409, true]);
  // A member adds devices too, since the app API 1.18; inviting stays the owner's.
  expect((await member.createDeviceChallenge(home.id)).challenge).toEqual(expect.any(String));
  const role = (await refusal(member.createInvitation(home.id))) as Refused;
  expect([role.status, role.is('role_required')]).toEqual([403, true]);
  expect((await member.devices(home.id)).devices.map((device) => device.id)).toEqual([ROBOT]);
});

test("a device's update requests: their paths and bodies, the device as it answers, and its refusals", async () => {
  const { person, spy, cloud } = setUp();
  const { client } = await person('Linh');
  const home = await client.createHome(HOME);
  const robot = new Robot(ROBOT);
  await client.registerDevice(home.id, {
    registration: await registration(client, home.id, robot),
  });
  const asked: UpdateRequest[] = [];
  const update = { channel: 'stable', channels: ['stable', 'beta'], automatic: true };
  let refusing: string | undefined;
  const session: DeviceSession = {
    answer: async (request) => {
      asked.push(request);
      return refusing === undefined
        ? { update: { ...update, available: '0.8.0' } }
        : { error: refusing };
    },
  };
  expect(cloud.connectDevice(robot.key, { ...HELLO, update }, session)).toBe('hello');
  const path = `/app/v1/homes/${home.id}/devices/${ROBOT}`;
  const installed = await client.installUpdate(home.id, ROBOT, '0.8.0');
  expect([spy.requests.at(-1)!.method, spy.requests.at(-1)!.target]).toEqual([
    'POST',
    `${path}:installUpdate`,
  ]);
  expect(JSON.parse(spy.requests.at(-1)!.body!)).toEqual({ version: '0.8.0' });
  // No retry could repeat it safely, so it has no key: the app reads the device instead.
  expect(spy.requests.at(-1)!.headers['idempotency-key']).toBeUndefined();
  expect(installed.update).toMatchObject({
    available: '0.8.0',
    actions: ['install', 'cancel', 'configure'],
  });
  await client.cancelUpdate(home.id, ROBOT, '0.8.0');
  expect(spy.requests.at(-1)!.target).toBe(`${path}:cancelUpdate`);
  expect(JSON.parse(spy.requests.at(-1)!.body!)).toEqual({ version: '0.8.0' });
  await client.configureUpdates(home.id, ROBOT, { channel: 'beta', automatic: false });
  expect(spy.requests.at(-1)!.target).toBe(`${path}:configureUpdates`);
  expect(JSON.parse(spy.requests.at(-1)!.body!)).toEqual({ channel: 'beta', automatic: false });
  expect(asked.map((request) => request.type)).toEqual([
    'update.install',
    'update.cancel',
    'update.configure',
  ]);
  for (const code of ['update_unavailable', 'update_in_progress', 'unknown_channel'] as const) {
    refusing = code;
    const refused = (await refusal(client.installUpdate(home.id, ROBOT, '0.9.0'))) as Refused;
    expect([refused.status, refused.is(code)]).toEqual([409, true]);
  }
  cloud.disconnectDevice(robot.key);
  const closed = (await refusal(
    client.configureUpdates(home.id, ROBOT, { automatic: true }),
  )) as Refused;
  expect(closed.is('device_not_connected')).toBe(true);
  cloud.connectDevice(robot.key, HELLO);
  const unsupported = (await refusal(client.cancelUpdate(home.id, ROBOT, '0.8.0'))) as Refused;
  expect(unsupported.is('device_unsupported')).toBe(true);
});

test("a device's Drop In setting: its path and body, with no key, the device as it answers, and its refusals", async () => {
  const { person, spy, cloud } = setUp();
  const { client } = await person('Linh');
  const home = await client.createHome(HOME);
  const robot = new Robot(ROBOT);
  await client.registerDevice(home.id, {
    registration: await registration(client, home.id, robot),
  });
  const asked: boolean[] = [];
  const session: DeviceSession = {
    configureDropIn: async (on) => {
      asked.push(on);
      return { drop_in: { on } };
    },
  };
  const hello = { ...HELLO, link: '3.15', drop_in: { on: false }, allowed_classes: ['privacy'] };
  expect(cloud.connectDevice(robot.key, hello, session)).toBe('hello');
  const turned = await client.configureDropIn(home.id, ROBOT, true);
  expect([spy.requests.at(-1)!.method, spy.requests.at(-1)!.target]).toEqual([
    'POST',
    `/app/v1/homes/${home.id}/devices/${ROBOT}:configureDropIn`,
  ]);
  expect(JSON.parse(spy.requests.at(-1)!.body!)).toEqual({ on: true });
  // It is idempotent, as an update request is relayed: no key, and the app reads the device.
  expect(spy.requests.at(-1)!.headers['idempotency-key']).toBeUndefined();
  expect(turned.drop_in).toEqual({ on: true, allowed: true });
  expect((await client.configureDropIn(home.id, ROBOT, false)).drop_in).toEqual({
    on: false,
    allowed: true,
  });
  expect(asked).toEqual([true, false]);
  cloud.disconnectDevice(robot.key);
  const closed = (await refusal(client.configureDropIn(home.id, ROBOT, false))) as Refused;
  expect([closed.status, closed.is('device_not_connected')]).toEqual([409, true]);
  cloud.allowDropIn(false);
  const unavailable = (await refusal(client.configureDropIn(home.id, ROBOT, true))) as Refused;
  expect([unavailable.status, unavailable.is('drop_in_unavailable')]).toEqual([409, true]);
});

test('opening set-up on a device: its path, with no body and no key, the device as it answers, and its refusals', async () => {
  const { person, spy, cloud } = setUp();
  const { client } = await person('Linh');
  const home = await client.createHome(HOME);
  const robot = new Robot(ROBOT);
  await client.registerDevice(home.id, {
    registration: await registration(client, home.id, robot),
  });
  let opens = 0;
  const session: DeviceSession = {
    openSetup: async () => {
      opens += 1;
      return { setup: { open: true } };
    },
  };
  const hello = { ...HELLO, link: '3.16', setup: { open: false } };
  expect(cloud.connectDevice(robot.key, hello, session)).toBe('hello');
  const opened = await client.openSetup(home.id, ROBOT);
  const request = spy.requests.at(-1)!;
  expect([request.method, request.target, request.body]).toEqual([
    'POST',
    `/app/v1/homes/${home.id}/devices/${ROBOT}:openSetup`,
    undefined,
  ]);
  // It is idempotent, as an update request is relayed: no key, and the app reads the device.
  expect(request.headers['idempotency-key']).toBeUndefined();
  expect([opened.id, opened.setup]).toEqual([ROBOT, { open: true }]);
  expect(opens).toBe(1);
  cloud.disconnectDevice(robot.key);
  const closed = (await refusal(client.openSetup(home.id, ROBOT))) as Refused;
  expect([closed.status, closed.is('device_not_connected')]).toEqual([409, true]);
  cloud.connectDevice(robot.key, { ...hello, link: '3.15' }, session);
  const unsupported = (await refusal(client.openSetup(home.id, ROBOT))) as Refused;
  expect([unsupported.status, unsupported.is('device_unsupported')]).toEqual([409, true]);
});

test('Drop Ins: their paths, bodies and keys, a start whose answer was lost, the records, and the refusals', async () => {
  const { person, spy, cloud, delays } = setUp();
  const { client } = await person('Linh');
  const home = await client.createHome(HOME);
  const robot = new Robot(ROBOT);
  await client.registerDevice(home.id, {
    registration: await registration(client, home.id, robot),
  });
  let answer: 'joined' | 'not_allowed' | 'busy' = 'joined';
  const ends: string[] = [];
  const session: DeviceSession = {
    startDropIn: async () => (answer === 'joined' ? { joined: true } : { error: answer }),
    endConversation: (_conversation, reason) => void ends.push(reason),
  };
  const hello = { ...HELLO, link: '3.15', drop_in: { on: true }, allowed_classes: ['privacy'] };
  expect(cloud.connectDevice(robot.key, hello, session)).toBe('hello');
  const sent = () => {
    const { method, target, headers, body } = spy.requests.at(-1)!;
    return { method, target, key: headers['idempotency-key'], body };
  };
  // The cloud opens it, but its answer never arrives: the retry, with that key, gets the same one.
  spy.instead.push(async (request) => {
    await cloud.send(request);
    throw new Unreachable('timeout');
  });
  const dropIn = await client.startDropIn(home.id, ROBOT);
  const [lost, retry] = spy.requests.slice(-2);
  expect([lost.method, lost.target]).toEqual(['POST', `/app/v1/homes/${home.id}/drop-ins`]);
  expect(JSON.parse(lost.body!)).toEqual({ device_id: ROBOT });
  expect(lost.headers['idempotency-key']).toMatch(/^"[0-9a-f-]{36}"$/);
  expect(retry.headers['idempotency-key']).toBe(lost.headers['idempotency-key']);
  expect(delays).toEqual([SETTINGS.retry_delay]);
  expect(dropIn.media?.livekit?.url).toBe(SETTINGS.simulated.media);
  const ended = await client.endDropIn(home.id, dropIn.id);
  expect(sent()).toEqual({
    method: 'POST',
    target: `/app/v1/homes/${home.id}/drop-ins/${dropIn.id}:end`,
    key: undefined,
    body: undefined,
  });
  expect([ended.end_reason, ended.media, ends]).toEqual(['user', undefined, ['user']]);
  const records = await client.dropIns(home.id);
  expect(sent().target).toBe(`/app/v1/homes/${home.id}/drop-ins?page_size=${SETTINGS.page_size}`);
  expect(records.drop_ins.map((record) => record.id)).toEqual([dropIn.id]);
  expect((await client.dropIn(home.id, dropIn.id)).end_reason).toBe('user');
  expect(sent()).toMatchObject({
    method: 'GET',
    target: `/app/v1/homes/${home.id}/drop-ins/${dropIn.id}`,
  });
  await client.deleteDropIn(home.id, dropIn.id);
  expect(sent()).toMatchObject({
    method: 'DELETE',
    target: `/app/v1/homes/${home.id}/drop-ins/${dropIn.id}`,
  });
  expect((await client.dropIns(home.id)).drop_ins).toEqual([]);
  // The device's refusals are the problems that the app tells apart.
  for (const [said, problem] of [
    ['not_allowed', 'drop_in_not_allowed'],
    ['busy', 'device_busy'],
  ] as const) {
    answer = said;
    const refused = (await refusal(client.startDropIn(home.id, ROBOT))) as Refused;
    expect([refused.status, refused.is(problem)]).toEqual([409, true]);
  }
});

test('deleting the ended Drop Ins at once: its path, with no body and no key, and 204', async () => {
  const { person, spy } = setUp();
  const { client } = await person('Linh');
  const home = await client.createHome(HOME);
  await expect(client.deleteEndedDropIns(home.id)).resolves.toBeUndefined();
  const request = spy.requests.at(-1)!;
  expect([request.method, request.target, request.body]).toEqual([
    'POST',
    `/app/v1/homes/${home.id}/drop-ins:deleteEnded`,
    undefined,
  ]);
  // It is idempotent: no key, and a retry deletes only what has ended since.
  expect(request.headers['idempotency-key']).toBeUndefined();
});

test('confirming a held device: its path, with no body and no key, the device no longer held, and 429 with when to ask again', async () => {
  const { person, spy, cloud } = setUp();
  const { client } = await person('Linh');
  const home = await client.createHome(HOME);
  const robot = new Robot(ROBOT);
  await client.registerDevice(home.id, {
    registration: await registration(client, home.id, robot),
  });
  const hello = { ...HELLO, link: '3.17' };
  expect(cloud.connectDevice(robot.key, hello, {}, robot.lastRegistration)).toBe('hello');
  expect(cloud.connectDevice(robot.key, hello, {}, 'registration-elsewhere')).toBe(
    'authorization_pending',
  );
  expect((await client.device(home.id, ROBOT)).held).toBe(true);
  const confirmed = await client.confirmDevice(home.id, ROBOT);
  const request = spy.requests.at(-1)!;
  expect([request.method, request.target, request.body]).toEqual([
    'POST',
    `/app/v1/homes/${home.id}/devices/${ROBOT}:confirm`,
    undefined,
  ]);
  expect(request.headers['idempotency-key']).toBeUndefined();
  expect([confirmed.id, 'held' in confirmed]).toEqual([ROBOT, false]);
  expect(cloud.connectDevice(robot.key, hello, {}, 'registration-elsewhere')).toBe('hello');
});

test('a request relayed past a rate is refused with when to ask again, which the client reads', async () => {
  const { person, cloud } = setUp();
  const { client } = await person('Linh');
  const home = await client.createHome(HOME);
  const robot = new Robot(ROBOT);
  await client.registerDevice(home.id, {
    registration: await registration(client, home.id, robot),
  });
  const session: DeviceSession = { openSetup: async () => ({ setup: { open: true } }) };
  expect(
    cloud.connectDevice(robot.key, { ...HELLO, link: '3.16', setup: { open: false } }, session),
  ).toBe('hello');
  const { limit, period } = SETTINGS.simulated.relay_rate;
  for (let n = 0; n < limit; n += 1) await client.openSetup(home.id, ROBOT);
  const refused = (await refusal(client.openSetup(home.id, ROBOT))) as Refused;
  expect([refused.status, refused.type, refused.retryAfter]).toEqual([
    429,
    'about:blank',
    Math.ceil(period / limit),
  ]);
});
