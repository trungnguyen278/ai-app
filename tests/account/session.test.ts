// SPDX-License-Identifier: MIT
// The session (ADR-0004, decision 4), against the simulated cloud: kept in secure storage,
// refreshed one at a time, sent again after a lost answer or a 5xx (the app API 1.3 and 1.24),
// and ended when the cloud refuses its token, or the person signs out, whose revocation waits,
// set apart, until the cloud answers it (the app API 1.24, Signing out).
import { loadSettings } from '@/app.config';
import { developmentProvider } from '@/src/account/adapters/development';
import { MemorySecrets } from '@/src/account/adapters/memory';
import { Session } from '@/src/account/services/session';
import {
  CloudClient,
  SignedOut,
  SignInClient,
  SimulatedCloud,
  Unreachable,
  type CloudRequest,
  type CloudResponse,
  type CloudSettings,
  type Transport,
} from '@/src/shared/cloud';

const SETTINGS: CloudSettings = (() => {
  const { cloud } = loadSettings('development');
  return { ...cloud, simulated: { ...cloud.simulated, latency: 0 } };
})();
const MARGIN = 60;
const LIFETIME = SETTINGS.simulated.access_lifetime;
const NAME = 'session.simulated';
const REVOKING = `${NAME}.revoking`;
// The revocations' backoff, and the jitter's draw: half of each cap.
const REVOKE = { revoke_first: 30, revoke_max: 100 };
const JITTER = 0.5;
const JSON_TYPE = 'application/json';
const PROBLEM_TYPE = 'application/problem+json';

/** A transport that hands requests on, and lets a test see them and stand in for the cloud. */
class Spy implements Transport {
  readonly requests: CloudRequest[] = [];
  readonly instead: ((request: CloudRequest) => Promise<CloudResponse>)[] = [];

  constructor(private readonly next: Transport) {}

  send(request: CloudRequest): Promise<CloudResponse> {
    this.requests.push(request);
    const answer = this.instead.shift();
    return answer === undefined ? this.next.send(request) : answer(request);
  }

  /** The tokens of the revocations sent so far, in order. */
  revoked(): (string | null)[] {
    return this.requests
      .filter((request) => request.target === '/app/revoke')
      .map((request) => new URLSearchParams(request.body).get('token'));
  }

  /** The refreshes sent so far. */
  refreshes(): number {
    return this.requests.filter(
      (request) =>
        request.target === '/app/token' && request.body?.includes('grant_type=refresh_token'),
    ).length;
  }
}

function setUp(secrets = new MemorySecrets()) {
  let now = Date.UTC(2026, 10, 4, 8, 0, 0);
  const clock = () => now;
  const cloud = new SimulatedCloud(SETTINGS.simulated, [SETTINGS.client_id], { clock });
  const spy = new Spy(cloud);
  const client = new SignInClient(spy, SETTINGS, { clock });
  const ended = jest.fn();
  /** The revocations sent again later, each with its wait in seconds, for a test to run. */
  const timers: { seconds: number; run: () => void }[] = [];
  function session() {
    return new Session(
      client,
      secrets,
      { refresh_margin: MARGIN, ...REVOKE },
      {
        storeAs: NAME,
        label: 'Pixel 8',
        onEnd: ended,
        clock,
        random: () => JITTER,
        later: (run, milliseconds) => void timers.push({ seconds: milliseconds / 1000, run }),
      },
    );
  }
  const first = session();
  const api = (of: Session) => new CloudClient(spy, SETTINGS, of, { clock });
  return {
    cloud,
    spy,
    client,
    secrets,
    ended,
    timers,
    session: first,
    cloudClient: api(first),
    another: () => {
      const next = session();
      return { session: next, cloudClient: api(next) };
    },
    later: (seconds: number) => {
      now += seconds * 1000;
    },
    person: developmentProvider(client, { displayName: 'Linh', email: 'linh@example.com' }),
  };
}

/** An answer of `status` with `body` as JSON, none if null, for a test to give in the cloud's
 *  place. */
function given(
  status: number,
  body: object | null,
  headers: Record<string, string> = {},
): CloudResponse {
  const text = body === null ? '' : JSON.stringify(body);
  return { status, headers, body: new TextEncoder().encode(text) };
}

async function offline(): Promise<CloudResponse> {
  throw new Unreachable('offline');
}

/** Once what was begun has settled: the simulated cloud and the secrets answer at once. */
function settled(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

async function failure(work: Promise<unknown>): Promise<Error> {
  try {
    await work;
  } catch (error) {
    return error as Error;
  }
  throw new Error('it did not fail');
}

test('with nothing kept, the session is signed out; signing in keeps its refresh token', async () => {
  const { session, cloudClient, secrets, person, spy } = setUp();
  expect(session.current().status).toBe('restoring');
  await session.restore();
  expect(session.current()).toEqual({ status: 'signedOut', ended: false });
  expect(await cloudClient.account().catch((error) => error)).toBeInstanceOf(SignedOut);
  expect(await session.signIn(person)).toBe(true);
  expect(session.current()).toEqual({ status: 'signedIn', ended: false });
  expect(secrets.kept.get(NAME)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect((await cloudClient.account()).display_name).toBe('Linh');
  const exchange = spy.requests.find((request) => request.body?.includes('token-exchange'))!;
  expect(new URLSearchParams(exchange.body).get('session_label')).toBe('Pixel 8');
});

test('a session kept from before is restored, and refreshes for its first request', async () => {
  const { session, person, another, spy } = setUp();
  await session.restore();
  await session.signIn(person);
  const restarted = another();
  await restarted.session.restore();
  expect(restarted.session.current().status).toBe('signedIn');
  expect((await restarted.cloudClient.account()).display_name).toBe('Linh');
  expect(spy.refreshes()).toBe(1);
});

test('a request made while the session is restoring waits for it', async () => {
  const { session, person, another } = setUp();
  await session.restore();
  await session.signIn(person);
  const restarted = another();
  // Nothing restores it first: the screen asks before the app's root has.
  expect((await restarted.cloudClient.account()).display_name).toBe('Linh');
  expect(restarted.session.current().status).toBe('signedIn');
});

test('the access token serves until refresh_margin before it expires, then is refreshed', async () => {
  const { session, cloudClient, person, spy, later } = setUp();
  await session.restore();
  await session.signIn(person);
  await cloudClient.account();
  later(LIFETIME - MARGIN - 1);
  await cloudClient.account();
  expect(spy.refreshes()).toBe(0);
  later(1);
  await cloudClient.account();
  expect(spy.refreshes()).toBe(1);
});

test('one refresh at a time, whoever asks for it', async () => {
  const { session, cloudClient, person, spy, later } = setUp();
  await session.restore();
  await session.signIn(person);
  later(LIFETIME);
  await Promise.all([cloudClient.account(), cloudClient.homes(), cloudClient.sessions()]);
  expect(spy.refreshes()).toBe(1);
});

test('a refresh whose answer was lost is sent again at once, and the session goes on', async () => {
  const { session, cloudClient, person, spy, cloud, secrets, later } = setUp();
  await session.restore();
  await session.signIn(person);
  const before = secrets.kept.get(NAME);
  later(LIFETIME);
  spy.instead.push(async (request) => {
    await cloud.send(request);
    throw new Unreachable('timeout');
  });
  expect((await cloudClient.account()).display_name).toBe('Linh');
  expect(spy.refreshes()).toBe(2);
  expect(secrets.kept.get(NAME)).not.toBe(before);
  later(LIFETIME);
  expect((await cloudClient.account()).display_name).toBe('Linh');
});

test('a refresh that the cloud could not answer, 503, is sent again at once with the same token', async () => {
  const { session, cloudClient, person, spy, cloud, secrets, later } = setUp();
  await session.restore();
  await session.signIn(person);
  const before = secrets.kept.get(NAME);
  later(LIFETIME);
  // The cloud refreshes, then cannot answer: the same token picks the refresh up.
  spy.instead.push(async (request) => {
    await cloud.send(request);
    return given(503, { error: 'temporarily_unavailable' }, { 'content-type': JSON_TYPE });
  });
  expect((await cloudClient.account()).display_name).toBe('Linh');
  const [made, again] = spy.requests.filter((request) => request.target === '/app/token').slice(-2);
  expect([spy.refreshes(), again.body]).toEqual([2, made.body]);
  expect(secrets.kept.get(NAME)).not.toBe(before);
  expect(session.current().status).toBe('signedIn');
});

test('a refresh that finds no cloud keeps the session, for when the cloud is back', async () => {
  const { session, cloudClient, person, spy, later } = setUp();
  await session.restore();
  await session.signIn(person);
  later(LIFETIME);
  const silence = async () => {
    throw new Unreachable('offline');
  };
  spy.instead.push(silence, silence);
  expect(await failure(cloudClient.account())).toBeInstanceOf(Unreachable);
  expect(session.current().status).toBe('signedIn');
  expect((await cloudClient.account()).display_name).toBe('Linh');
});

test('a token the cloud refuses ends the session, which says so, and forgets its data', async () => {
  const { session, cloudClient, person, client, secrets, ended } = setUp();
  await session.restore();
  await session.signIn(person);
  // Ended elsewhere: from another phone's list of sessions, say.
  await client.revoke(secrets.kept.get(NAME)!);
  expect(await failure(cloudClient.account())).toBeInstanceOf(SignedOut);
  expect(session.current()).toEqual({ status: 'signedOut', ended: true });
  expect(ended).toHaveBeenCalledTimes(1);
  expect(secrets.kept.has(NAME)).toBe(false);
});

test('signing out ends the session here at once, then at the cloud, its token set apart until then', async () => {
  const { session, person, client, secrets, ended, spy, cloud } = setUp();
  await session.restore();
  await session.signIn(person);
  const token = secrets.kept.get(NAME)!;
  let kept: Map<string, string> | undefined;
  spy.instead.push(async (request) => {
    kept = new Map(secrets.kept);
    return cloud.send(request);
  });
  const set = jest.spyOn(secrets, 'set');
  const deleted = jest.spyOn(secrets, 'delete');
  const signingOut = session.signOut();
  // At once, before the cloud answers.
  expect(session.current()).toEqual({ status: 'signedOut', ended: false });
  expect(ended).toHaveBeenCalledTimes(1);
  await signingOut;
  // Set apart for its revocation alone before it was sent, and the session's own copy deleted.
  expect(kept).toEqual(new Map([[REVOKING, JSON.stringify([token])]]));
  // In that order, so that an app stopped between the two holds the token, set apart.
  expect([set.mock.calls[0], deleted.mock.calls[0]]).toEqual([
    [REVOKING, JSON.stringify([token])],
    [NAME],
  ]);
  expect(set.mock.invocationCallOrder[0]).toBeLessThan(deleted.mock.invocationCallOrder[0]);
  expect(spy.revoked()).toEqual([token]);
  // Deleted once the cloud has ended the session.
  expect(secrets.kept.size).toBe(0);
  const refused = await failure(client.refresh(token));
  expect(refused.message).toBe('refresh: 400 invalid_grant');
});

test('a revocation that finds no cloud, a 5xx or a 429 goes again after a random wait, twice as long each time, capped, and no sooner than Retry-After', async () => {
  const { session, person, spy, secrets, timers } = setUp();
  await session.restore();
  await session.signIn(person);
  const token = secrets.kept.get(NAME)!;
  spy.instead.push(offline);
  await session.signOut();
  expect(session.current().status).toBe('signedOut');
  expect(secrets.kept.has(NAME)).toBe(false);
  expect(secrets.kept.get(REVOKING)).toBe(JSON.stringify([token]));
  const unavailable = { error: 'temporarily_unavailable' };
  const tooMany = { type: 'about:blank', title: 'Too Many Requests', status: 429 };
  const answers = [
    given(503, unavailable, { 'content-type': JSON_TYPE, 'retry-after': '40' }),
    given(503, unavailable, { 'content-type': JSON_TYPE }),
    given(429, tooMany, { 'content-type': PROBLEM_TYPE, 'retry-after': '70' }),
    given(429, { error: 'slow_down' }, { 'content-type': JSON_TYPE }),
  ];
  const waits: number[] = [];
  for (const instead of answers) {
    spy.instead.push(async () => instead);
    const next = timers.shift()!;
    waits.push(next.seconds);
    next.run();
    await settled();
  }
  // Half of each cap, the jitter's draw: 30, 60, then 100 at most; 40 and 70 asked for.
  expect(waits).toEqual([15, 40, 50, 70]);
  expect(timers.map((timer) => timer.seconds)).toEqual([50]);
  expect(secrets.kept.get(REVOKING)).toBe(JSON.stringify([token]));
  // The cloud serves again, and ends the session.
  timers.shift()!.run();
  await settled();
  expect(spy.revoked()).toEqual(Array(6).fill(token));
  expect([timers, secrets.kept.size, spy.refreshes()]).toEqual([[], 0, 0]);
  expect(session.current().status).toBe('signedOut');
});

test('a revocation refused otherwise, or answered as no cloud would, is not sent again', async () => {
  const { session, person, spy, secrets, timers } = setUp();
  await session.restore();
  const answers = [
    given(400, { error: 'invalid_request' }, { 'content-type': JSON_TYPE }),
    given(
      413,
      { type: 'about:blank', title: 'Content Too Large', status: 413 },
      {
        'content-type': PROBLEM_TYPE,
      },
    ),
    given(302, null),
  ];
  for (const instead of answers) {
    await session.signIn(person);
    spy.instead.push(async () => instead);
    await session.signOut();
    expect([timers, secrets.kept.size]).toEqual([[], 0]);
  }
  expect(spy.revoked()).toHaveLength(3);
});

test('as the app starts, each revocation that waits is sent at once, its backoff from the start', async () => {
  const { session, person, spy, secrets, timers, another } = setUp();
  await session.restore();
  await session.signIn(person);
  const token = secrets.kept.get(NAME)!;
  spy.instead.push(offline, offline);
  await session.signOut();
  timers.shift()!.run();
  await settled();
  expect(timers.map((timer) => timer.seconds)).toEqual([30]);
  // The app stops, and starts again, with no cloud at first.
  timers.length = 0;
  spy.instead.push(offline);
  const restarted = another();
  await restarted.session.restore();
  await settled();
  expect(restarted.session.current().status).toBe('signedOut');
  expect(spy.revoked()).toEqual([token, token, token]);
  expect(timers.map((timer) => timer.seconds)).toEqual([15]);
  timers.shift()!.run();
  await settled();
  expect([spy.revoked().length, secrets.kept.size, spy.refreshes()]).toEqual([4, 0, 0]);
});

test('as the app starts, the revocations that wait go each on its own: one that ends leaves the other set apart', async () => {
  const { session, person, spy, secrets, cloud, another } = setUp();
  await session.restore();
  const tokens: string[] = [];
  for (let count = 0; count < 2; count++) {
    await session.signIn(person);
    tokens.push(secrets.kept.get(NAME)!);
    spy.instead.push(offline);
    await session.signOut();
  }
  expect(secrets.kept.get(REVOKING)).toBe(JSON.stringify(tokens));
  // The app stops, and starts again: the cloud ends the first's session, and answers the second
  // later.
  let release = () => {};
  const answer = async (request: CloudRequest) => {
    if (new URLSearchParams(request.body).get('token') === tokens[1]) {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    }
    return cloud.send(request);
  };
  spy.instead.push(answer, answer);
  await another().session.restore();
  await settled();
  expect(secrets.kept.get(REVOKING)).toBe(JSON.stringify([tokens[1]]));
  release();
  await settled();
  expect(secrets.kept.has(REVOKING)).toBe(false);
});

test('a token set apart never signs in again, though the app stopped before it deleted the session', async () => {
  const { session, person, client, spy, secrets, another } = setUp();
  await session.restore();
  await session.signIn(person);
  const token = secrets.kept.get(NAME)!;
  // The app stops as the person signs out: the token is set apart, and still the session's.
  secrets.kept.set(REVOKING, JSON.stringify([token]));
  const restarted = another();
  await restarted.session.restore();
  expect(restarted.session.current()).toEqual({ status: 'signedOut', ended: false });
  await settled();
  expect([spy.revoked(), spy.refreshes(), secrets.kept.size]).toEqual([[token], 0, 0]);
  const refused = await failure(client.refresh(token));
  expect(refused.message).toBe('refresh: 400 invalid_grant');
});

test('each token set apart waits on its own, beside a new sign-in', async () => {
  const { session, person, spy, secrets, timers, cloudClient } = setUp();
  await session.restore();
  await session.signIn(person);
  const first = secrets.kept.get(NAME)!;
  spy.instead.push(offline);
  await session.signOut();
  await session.signIn(person);
  const second = secrets.kept.get(NAME)!;
  expect((await cloudClient.account()).display_name).toBe('Linh');
  spy.instead.push(offline);
  await session.signOut();
  expect(JSON.parse(secrets.kept.get(REVOKING)!)).toEqual([first, second]);
  await session.signIn(person);
  // The first's wait ends, and the cloud ends its session: the second waits on, and the person
  // signed in again stays so.
  timers.shift()!.run();
  await settled();
  expect(JSON.parse(secrets.kept.get(REVOKING)!)).toEqual([second]);
  expect(session.current().status).toBe('signedIn');
  expect((await cloudClient.account()).display_name).toBe('Linh');
  timers.shift()!.run();
  await settled();
  expect([secrets.kept.has(REVOKING), secrets.kept.has(NAME)]).toEqual([false, true]);
});

test('storage that holds what the app never wrote sets nothing apart', async () => {
  for (const stored of ['{"token": "x"}', '["x", 7]', 'not JSON']) {
    const secrets = new MemorySecrets();
    secrets.kept.set(REVOKING, stored);
    const { session, spy } = setUp(secrets);
    await session.restore();
    await settled();
    expect([session.current().status, spy.revoked()]).toEqual(['signedOut', []]);
  }
});

test('storage that refuses to set a token apart leaves its revocation in memory, while the app runs', async () => {
  const secrets = new MemorySecrets();
  const { session, person, spy, timers } = setUp(secrets);
  await session.restore();
  await session.signIn(person);
  const token = secrets.kept.get(NAME)!;
  jest.spyOn(secrets, 'set').mockRejectedValue(new Error('the keystore refused'));
  spy.instead.push(offline);
  await session.signOut();
  expect([secrets.kept.has(NAME), secrets.kept.has(REVOKING)]).toEqual([false, false]);
  timers.shift()!.run();
  await settled();
  expect([spy.revoked(), timers]).toEqual([[token, token], []]);
});

test('a refresh that ends after signing out changes nothing', async () => {
  const { session, cloudClient, person, spy, cloud, secrets, later } = setUp();
  await session.restore();
  await session.signIn(person);
  later(LIFETIME);
  // The cloud refreshes, but its answer arrives only once the person has signed out.
  let release = () => {};
  spy.instead.push(async (request) => {
    const answer = await cloud.send(request);
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return answer;
  });
  const pending = failure(cloudClient.account());
  await new Promise((resolve) => setTimeout(resolve, 0));
  await session.signOut();
  release();
  expect(await pending).toBeInstanceOf(SignedOut);
  expect(session.current().status).toBe('signedOut');
  expect(secrets.kept.has(NAME)).toBe(false);
});

test('storage that refuses keeps the session in memory, until the app stops', async () => {
  const secrets = new MemorySecrets();
  jest.spyOn(secrets, 'set').mockRejectedValue(new Error('the keystore refused'));
  const { session, cloudClient, person } = setUp(secrets);
  await session.restore();
  expect(await session.signIn(person)).toBe(true);
  expect((await cloudClient.account()).display_name).toBe('Linh');
});

test('a person who gives up signs nothing in', async () => {
  const { session, spy } = setUp();
  await session.restore();
  const giveUp = { name: 'development' as const, signIn: async () => null };
  expect(await session.signIn(giveUp)).toBe(false);
  expect(session.current().status).toBe('signedOut');
  expect(spy.requests.some((request) => request.target === '/app/token')).toBe(false);
});
