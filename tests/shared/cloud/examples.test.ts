// SPDX-License-Identifier: MIT
// ai-platform's examples of the app API, replayed against the simulated cloud as they are
// against ai-cloud (ADR-0004, decision 3): each request the app makes, at the transport, and
// each answer the cloud gives, as the example writes it.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { loadSettings } from '@/app.config';
import { developmentProvider } from '@/src/account/adapters/development';
import { MemorySecrets } from '@/src/account/adapters/memory';
import { Session } from '@/src/account/services/session';
import {
  SignInClient,
  SimulatedCloud,
  type ChannelFile,
  type CloudRequest,
  type DeviceSession,
  type DropInAnswer,
  type DropInJoin,
  type DropInStart,
  type HelloAnswer,
  type Method,
  type SetupAnswer,
  type SimulatedOptions,
  type SimulatedSettings,
  type Transport,
  type UpdateAnswer,
  type UpdateReport,
  type UpdateRequest,
} from '@/src/shared/cloud';

import { HELLO, Robot } from './robot';

type Body = Record<string, unknown>;

interface Step {
  from?: 'app' | 'cloud' | 'publisher';
  request?: string;
  headers?: Record<string, string>;
  message?: Body;
  status?: number;
  note?: string;
}

interface Person {
  subject: string;
  email: string;
  name: string;
}

/**
 * The robot of an example, as ai-cloud's replay has it (tests/devices/test_example.py): the
 * example's identifier, a key of the tests' own, and whether its control channel is open.
 */
class ExampleRobot {
  readonly robot: Robot;
  linked = false;
  /** Its registrations, for the example's. */
  private readonly signed = new Map<string, string>();

  constructor(
    private readonly cloud: SimulatedCloud,
    id: string,
  ) {
    this.robot = new Robot(id);
  }

  /** Its registration in place of the example's `theirs`, for `challenge`: the same one each
   *  time the example sends `theirs` again. */
  sign(theirs: string, challenge: string, server: string): string {
    if (!this.signed.has(theirs)) this.signed.set(theirs, this.robot.register(challenge, server));
    return this.signed.get(theirs)!;
  }

  connect(): void {
    expect(this.cloud.connectDevice(this.robot.key, HELLO)).toBe('hello');
    this.linked = true;
  }

  /** It stops, its connection with it. */
  stop(): void {
    this.cloud.disconnectDevice(this.robot.key);
    this.linked = false;
  }

  /** Removed, its session ends, and it offers set-up: the cloud no longer knows its key. */
  removed(): void {
    expect(this.cloud.connectDevice(this.robot.key, HELLO)).toBe('invalid_client');
    this.linked = false;
  }
}

/**
 * The robot of the update examples, at the cloud link: each hello and `device.changed` says
 * what the example's next answer shows of it, and it answers each update request as that answer
 * has it. So the replay checks the cloud's part: what it adds of its own (`required`, `notes`,
 * `actions`), what it relays, and how it answers when the robot refuses, cannot be reached, or
 * answers too late. The device's rules are SimulatedUpdater's, which its own tests check.
 */
class UpdatingRobot implements DeviceSession {
  readonly robot: Robot;
  /** Whether its session is open. */
  linked = false;
  /** Whether it answers no request in time, as on a poor connection. */
  slow = false;
  /** The requests and notices that it had, in order. */
  readonly heard: unknown[] = [];
  private next?: UpdateAnswer;

  constructor(
    private readonly cloud: SimulatedCloud,
    id: string,
    private readonly link: string,
    private software: string,
    private update: UpdateReport,
  ) {
    this.robot = new Robot(id);
  }

  hello(): HelloAnswer {
    const hello = { ...HELLO, software: this.software, link: this.link, update: this.update };
    const answer = this.cloud.connectDevice(this.robot.key, hello, this);
    this.linked = answer === 'hello';
    return answer;
  }

  /** It is switched off. */
  stop(): void {
    this.cloud.disconnectDevice(this.robot.key);
    this.linked = false;
  }

  answer(request: UpdateRequest): Promise<UpdateAnswer> {
    this.heard.push(request);
    // On a poor connection, its answer never comes in time.
    if (this.slow) return new Promise(() => undefined);
    const answer = this.next!;
    if ('update' in answer) this.update = answer.update;
    return Promise.resolve(answer);
  }

  notice(channel: string, version: string): void {
    this.heard.push({ type: 'update.notice', channel, version });
  }

  /** What it does before the app's `method`, for the example's `answer`. */
  before(method: Method, answer: Step): void {
    const device = answer.message;
    if (method === 'POST') {
      // Its answer to the request: the update that the example shows, or its refusal, by the
      // problem's code.
      const type = device?.type;
      this.next =
        answer.status === 200
          ? { update: reported(device!.update as Body) }
          : { error: String(type).split('/').pop()! };
      return;
    }
    if (method !== 'GET' || device?.update === undefined) return;
    const update = reported(device.update as Body);
    if (this.linked && device.software === this.software) {
      // A `device.changed`, in its session.
      this.update = update;
      this.cloud.reportUpdate(this.robot.key, update);
      return;
    }
    // A hello, which the cloud refuses while it requires an update: it starts again after it
    // installed one, or until its software is one the cloud allows.
    this.software = device.software as string;
    this.update = update;
    expect(this.hello()).toBe(device.connected === true ? 'hello' : 'update_required');
  }
}

/**
 * The robot of drop-in.json, at the cloud link 3.15: it takes Drop Ins, reports no updates of its
 * own, and decides as the cloud link's drop-in.json has it, refusing while it is muted. So the
 * replay checks the cloud's part: what it relays, when it answers, and the records it keeps.
 */
class DroppingRobot implements DeviceSession {
  readonly robot: Robot;
  /** Whether someone at it muted it. */
  muted = false;
  /** What the cloud told it, in order. */
  readonly heard: unknown[] = [];
  private on = false;

  constructor(
    private readonly cloud: SimulatedCloud,
    id: string,
    private readonly link: string,
  ) {
    this.robot = new Robot(id);
  }

  hello(): HelloAnswer {
    const hello = {
      ...HELLO,
      software: '0.9.0',
      link: this.link,
      drop_in: { on: this.on },
      allowed_classes: ['informational', 'privacy', 'system'],
    };
    return this.cloud.connectDevice(this.robot.key, hello, this);
  }

  async configureDropIn(on: boolean): Promise<DropInAnswer> {
    this.heard.push({ type: 'drop_in.configure', on });
    this.on = on;
    return { drop_in: { on } };
  }

  async startDropIn(start: DropInStart): Promise<DropInJoin> {
    this.heard.push({ type: 'conversation.start', drop_in: start });
    return this.on && !this.muted ? { joined: true } : { error: 'not_allowed' };
  }

  endConversation(conversation: string, reason: string): void {
    this.heard.push({ type: 'conversation.end', conversation, reason });
  }
}

// The fields of a device's `update` that are the cloud's (the app API, Reading a home's devices).
const THE_CLOUDS = ['required', 'notes', 'actions'];

/** The device's own fields of an `update` that the cloud gave: without the cloud's. */
function reported(update: Body): UpdateReport {
  const own: Body = { ...update };
  for (const field of THE_CLOUDS) delete own[field];
  return own as UpdateReport;
}

/** A channel's file, as the update channels' example publishes it. */
function channelFile(name: string): ChannelFile {
  const path = join(__dirname, '..', '..', '..', 'platform', 'protocols', 'updates', 'examples');
  const steps: Step[] = JSON.parse(readFileSync(join(path, `${name}.json`), 'utf8')).messages;
  return steps.find((step) => step.from === 'publisher')!.message as unknown as ChannelFile;
}

/**
 * The robot of setup-open.json, at the cloud link 3.16: it opens set-up on request, reports no
 * updates of its own, and does as the cloud link's setup-open.json has it, keeping its code when
 * set-up is open already. So the replay checks the cloud's part: what it relays, and what it gives
 * the app of the robot's set-up.
 */
class OpeningRobot implements DeviceSession {
  readonly robot: Robot;
  /** What the cloud told it, in order. */
  readonly heard: unknown[] = [];
  private open = false;

  constructor(
    private readonly cloud: SimulatedCloud,
    id: string,
    private readonly link: string,
  ) {
    this.robot = new Robot(id);
  }

  hello(): HelloAnswer {
    const hello = { ...HELLO, software: '0.10.0', link: this.link, setup: { open: this.open } };
    return this.cloud.connectDevice(this.robot.key, hello, this);
  }

  async openSetup(): Promise<SetupAnswer> {
    this.heard.push({ type: 'setup.open' });
    this.open = true;
    return { setup: { open: true } };
  }

  /** Set-up over, which closes it, and the robot on its new network: it says hello again. */
  finish(): void {
    this.open = false;
    this.cloud.reportSetup(this.robot.key, { open: false });
    this.cloud.disconnectDevice(this.robot.key);
    expect(this.hello()).toBe('hello');
  }

  /** Its network lost: its connection ends, which the app has not read yet. */
  lose(): void {
    this.cloud.disconnectDevice(this.robot.key);
  }

  /** Set-up closes once its window ends, with no session, which it reports. */
  close(): void {
    this.open = false;
    this.cloud.reportSetup(this.robot.key, { open: false });
  }
}

/**
 * The robot of held.json, at the cloud link 3.17: each request for a token names the registration
 * that it signed last, as its assertion does (the cloud link 3.17, Tokens from the server), and
 * its hello reports nothing of updates. So the replay checks the cloud's part: what it holds, what
 * it gives the app of the hold, and what a confirmation lets in.
 */
class HeldRobot {
  readonly robot: Robot;
  /** The `jti` of the registration that it signed last, which it loses with its data. */
  registration?: string;

  constructor(
    private readonly cloud: SimulatedCloud,
    id: string,
    private readonly link: string,
  ) {
    this.robot = new Robot(id);
  }

  /** Its registration for `challenge`, which it keeps. */
  register(challenge: string, server: string): string {
    const registration = this.robot.register(challenge, server);
    this.registration = this.robot.lastRegistration;
    return registration;
  }

  /** It asks for a token, naming its registration, then says hello if it gets one. */
  connect(): HelloAnswer {
    const hello = { ...HELLO, software: '0.11.0', link: this.link };
    return this.cloud.connectDevice(this.robot.key, hello, {}, this.registration);
  }

  /** Its boots kept failing, and it recreated its data partition: it lost its session and its
   *  registration, and kept its key. */
  loseData(): void {
    this.cloud.disconnectDevice(this.robot.key);
    this.registration = undefined;
  }
}

/** What a replay knows: who is who, and what the cloud made up for what the example did. */
class Replay {
  readonly cloud: SimulatedCloud;
  /** Each person's tokens, as the cloud last gave them. */
  readonly tokens = new Map<string, { access: string; refresh: string }>();
  /** The example's made-up values, and the cloud's. */
  readonly known = new Map<string, string>();
  speaker: string;
  /** The example's robot, if it has one. */
  robot?: ExampleRobot;
  /** The robot of an update example, if it is one. */
  updating?: UpdatingRobot;
  dropping?: DroppingRobot;
  opening?: OpeningRobot;
  held?: HeldRobot;
  /** What the replay does at each note, besides what its notes name: such as passing the time. */
  onNote?: (note: string) => void;

  constructor(
    first: string,
    private readonly simulated: Partial<SimulatedSettings> = {},
    options: SimulatedOptions = {},
  ) {
    const { cloud } = loadSettings('development');
    this.cloud = new SimulatedCloud(
      { ...cloud.simulated, latency: 0, ...simulated },
      [cloud.client_id],
      options,
    );
    this.speaker = first;
  }

  /** What the example made up, as the cloud did. */
  ours<T>(value: T): T {
    if (typeof value === 'string') {
      let text: string = value;
      for (const [theirs, mine] of this.known) text = text.split(theirs).join(mine);
      return text as T;
    }
    if (Array.isArray(value)) return value.map((each) => this.ours(each)) as T;
    if (typeof value === 'object' && value !== null) {
      return Object.fromEntries(
        Object.entries(value).map(([key, each]) => [key, this.ours(each)]),
      ) as T;
    }
    return value;
  }

  /** Note what the cloud made up, and compare the rest. */
  learn(expected: unknown, answered: unknown, where = ''): void {
    if (typeof expected === 'object' && expected !== null && !Array.isArray(expected)) {
      expect([where, typeof answered]).toEqual([where, 'object']);
      const body = answered as Body;
      for (const [key, value] of Object.entries(expected)) {
        if (IGNORED.includes(key)) continue;
        expect([where, key, key in body]).toEqual([where, key, true]);
        if (MADE_UP.includes(key)) {
          expect(typeof body[key]).toBe('string');
          const mine = this.known.get(value as string);
          if (mine === undefined) {
            this.known.set(value as string, body[key] as string);
          } else {
            expect([where, key, body[key]]).toEqual([where, key, mine]);
          }
        } else {
          this.learn(value, body[key], `${where}/${key}`);
        }
      }
      const extra = Object.keys(body).filter((key) => !(key in expected) && !LOGGED.includes(key));
      expect([where, extra]).toEqual([where, []]);
    } else if (Array.isArray(expected)) {
      expect([where, (answered as unknown[]).length]).toEqual([where, expected.length]);
      expected.forEach((each, index) =>
        this.learn(each, (answered as unknown[])[index], `${where}/${index}`),
      );
    } else {
      // A value that holds one the cloud made up, such as an invitation's link with its code.
      expect([where, answered]).toEqual([where, this.ours(expected)]);
    }
  }

  /** `robot` set up into `homeId` by the speaker, and named `name`, as in devices.json. */
  async setUp(robot: Robot, homeId: string, name: string): Promise<void> {
    const { challenge } = await this.call('POST', `/app/v1/homes/${homeId}/device-challenges`);
    const device = await this.call(
      'POST',
      `/app/v1/homes/${homeId}/devices`,
      { registration: robot.register(challenge as string, this.simulated.server!) },
      { 'Idempotency-Key': `"${randomUUID()}"` },
    );
    await this.call('PATCH', `/app/v1/homes/${homeId}/devices/${device.id}`, {
      name,
      etag: device.etag,
    });
  }

  /** Sign `who` in with Google, as `person`, on a phone with `label`. */
  async signIn(who: string, person: Person, label: string): Promise<void> {
    const { nonce } = await this.call('POST', '/app/v1/nonces');
    const { idToken } = this.cloud.signInWith('google', person, nonce as string);
    const tokens = await this.call('POST', '/app/token', {
      grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
      subject_token: idToken,
      subject_token_type: 'urn:ietf:params:oauth:token-type:id_token',
      client_id: 'ai-app',
      session_label: label,
    });
    this.tokens.set(who, {
      access: tokens.access_token as string,
      refresh: tokens.refresh_token as string,
    });
  }

  /** A request of the setting up, as `this.speaker`, which must succeed. */
  async call(method: Method, target: string, body?: Body, headers: Body = {}): Promise<Body> {
    const response = await this.cloud.send(this.request(method, target, body, headers));
    const text = new TextDecoder().decode(response.body);
    if (response.status >= 300) throw new Error(`${target}: ${response.status} ${text}`);
    return text === '' ? {} : JSON.parse(text);
  }

  request(method: Method, target: string, body?: Body, extra: Body = {}): CloudRequest {
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(extra)) headers[name.toLowerCase()] = String(value);
    const oauth = target === '/app/token' || target === '/app/revoke';
    const tokens = this.tokens.get(this.speaker);
    if (!oauth && tokens !== undefined) headers.authorization = `Bearer ${tokens.access}`;
    if (body === undefined) return { method, target, headers };
    if (oauth) {
      headers['content-type'] = 'application/x-www-form-urlencoded';
      const form = new URLSearchParams(body as Record<string, string>);
      return { method, target, headers, body: form.toString() };
    }
    headers['content-type'] = 'application/json';
    return { method, target, headers, body: JSON.stringify(body) };
  }

  /** The example's ID tokens, made again by the simulated providers: the same person, with the
   *  cloud's nonce, and Apple's authorization code where the example sends one, beside the
   *  identity that a request adds. Those the cloud made itself, the development provider's, it
   *  knows. */
  idTokens(body: Body): Body {
    const result = { ...body };
    for (const field of ['subject_token', 'id_token', 'account_id_token']) {
      const token = body[field];
      if (typeof token !== 'string' || this.known.has(token)) continue;
      const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
      const provider = PROVIDERS[claims.iss as string];
      const made = this.cloud.signInWith(
        provider,
        { subject: claims.sub, email: claims.email, name: claims.name },
        this.ours(claims.nonce as string),
      );
      result[field] = made.idToken;
      if (field !== 'account_id_token' && 'authorization_code' in body) {
        result.authorization_code = made.authorizationCode;
      }
    }
    return result;
  }

  /** The example's registration, signed again by the replay's robot: the same device, with
   *  the cloud's challenge. */
  registration(body: Body): Body {
    const theirs = body.registration;
    if (typeof theirs !== 'string' || this.robot === undefined) return body;
    const claims = JSON.parse(Buffer.from(theirs.split('.')[1], 'base64url').toString());
    const server = this.simulated.server!;
    return { ...body, registration: this.robot.sign(theirs, this.ours(claims.nonce), server) };
  }

  /** Every exchange of `steps`, as the example writes it. */
  async run(steps: Step[], speakers: Record<string, string>): Promise<void> {
    for (let index = 0; index < steps.length; index++) {
      const step = steps[index];
      if (step.note !== undefined) {
        this.onNote?.(step.note);
        for (const [words, who] of Object.entries(speakers)) {
          if (step.note.includes(words)) this.speaker = who;
        }
        if (step.note.includes('loses what it kept')) this.robot?.stop();
        if (step.note.includes('connects again')) this.robot?.connect();
        if (step.note.includes('is switched off')) this.updating?.stop();
        if (step.note.includes('poor connection') && this.updating !== undefined) {
          this.updating.slow = true;
          expect(this.updating.hello()).toBe('hello');
        }
        if (step.note.includes('connection is good again') && this.updating !== undefined) {
          this.updating.slow = false;
        }
        if (step.note.includes('has muted the robot') && this.dropping !== undefined) {
          this.dropping.muted = true;
        }
        if (step.note.includes('finishes set-up')) this.opening?.finish();
        if (step.note.includes('loses its network')) this.opening?.lose();
        if (step.note.includes('Set-up closes once its window ends')) this.opening?.close();
        if (step.note.includes('next request for a token') && this.held !== undefined) {
          expect(this.held.connect()).toBe('hello');
        }
        continue;
      }
      const answer = steps[++index];
      const [method, target] = step.request!.split(' ') as [Method, string];
      const message = step.message === undefined ? undefined : this.registration(step.message);
      const body = message === undefined ? undefined : this.ours(this.idTokens(message));
      const request = this.request(method, this.ours(target), body, this.ours(step.headers ?? {}));
      if (answer.message?.connected === true && this.robot?.linked === false) {
        // The app reads the device until it has connected: it connects meanwhile.
        this.robot.connect();
      }
      this.updating?.before(method, answer);
      const response = await this.cloud.send(request);
      expect([step.request, response.status]).toEqual([step.request, answer.status]);
      for (const [name, value] of Object.entries(answer.headers ?? {})) {
        expect([step.request, name, response.headers[name.toLowerCase()]]).toEqual([
          step.request,
          name,
          value,
        ]);
      }
      if (method === 'DELETE' && this.robot?.linked) this.robot.removed();
      if (answer.message !== undefined) {
        const answered = JSON.parse(new TextDecoder().decode(response.body));
        this.learn(answer.message, answered, step.request);
        if (typeof answered.access_token === 'string') {
          this.tokens.set(this.speaker, {
            access: answered.access_token,
            refresh: answered.refresh_token,
          });
        }
      }
    }
  }
}

// Fields whose values the cloud makes up, and the example too.
const MADE_UP = [
  'id',
  'member_id',
  'code',
  'nonce',
  'challenge',
  'access_token',
  'refresh_token',
  'id_token',
  'token',
  // A Drop In's times, which the cloud's clock gives: the same in each answer that shows it.
  'start_time',
  'end_time',
];
// Fields for logs, not part of the protocol.
const LOGGED = ['detail', 'error_description'];
// Fields compared by neither: the cloud's clock, or logs.
const IGNORED = ['create_time', 'expire_time', 'last_use_time', ...LOGGED];
// The providers, by their ID tokens' issuer (the app API, The exchange and Development).
const PROVIDERS: Record<string, 'google' | 'apple'> = {
  'https://accounts.google.com': 'google',
  'https://appleid.apple.com': 'apple',
};

function exchange(name: string): { messages: Step[]; cloud_link?: Record<string, string> } {
  const path = join(__dirname, '..', '..', '..', 'platform', 'protocols', 'app', 'examples');
  return JSON.parse(readFileSync(join(path, `${name}.json`), 'utf8'));
}

function example(name: string): Step[] {
  return exchange(name).messages;
}

/**
 * The version of the cloud link that `device` speaks in the exchange `name`, which says what the
 * cloud's answers carry (the app API, its examples' `cloud_link`).
 */
function linkOf(name: string, device: string): string {
  const link = exchange(name).cloud_link?.[device];
  if (link === undefined) throw new Error(`${name}.json names no cloud link for its device`);
  return link;
}

const LINH = { email: 'linh@example.com', name: 'Linh' };

test('sign-in.json: a new owner signs in with Google, and a refresh token used twice ends the session', async () => {
  await new Replay('linh').run(example('sign-in'), {});
});

test("sign-out.json: the app's side: signed out at once, the token set apart through a 503, and sent again after its backoff", async () => {
  // The example is the app's: the simulated cloud always serves, so the replay gives the
  // example's 503 in its place, and checks the app's requests, its storage and its wait; the
  // simulated cloud gives the 200.
  const steps = example('sign-out');
  const settings = loadSettings('development');
  const cloud = new SimulatedCloud({ ...settings.cloud.simulated, latency: 0 }, [
    settings.cloud.client_id,
  ]);
  const answers = steps.filter((step) => step.from === 'cloud');
  const NAME = 'session.example';
  const secrets = new MemorySecrets();
  const sent: CloudRequest[] = [];
  const transport: Transport = {
    send: async (request) => {
      if (request.target !== '/app/revoke') return cloud.send(request);
      sent.push(request);
      // As the app sends it: set apart, and no longer the session's.
      expect([...secrets.kept.keys()]).toEqual([`${NAME}.revoking`]);
      const answer = answers[sent.length - 1];
      if (answer.status! < 500) return cloud.send(request);
      return {
        status: answer.status!,
        headers: { 'content-type': 'application/json' },
        body: new TextEncoder().encode(JSON.stringify(answer.message)),
      };
    },
  };
  const client = new SignInClient(transport, settings.cloud);
  const waits: number[] = [];
  const timers: (() => void)[] = [];
  const session = new Session(client, secrets, settings.session, {
    storeAs: NAME,
    // The longest wait that the backoff draws.
    random: () => 1 - Number.EPSILON,
    later: (run, milliseconds) => {
      waits.push(milliseconds / 1000);
      timers.push(run);
    },
  });
  await session.restore();
  const person = { displayName: LINH.name, email: LINH.email };
  expect(await session.signIn(developmentProvider(client, person))).toBe(true);
  const token = secrets.kept.get(NAME)!;
  await session.signOut();
  expect(session.current()).toEqual({ status: 'signedOut', ended: false });
  expect(waits).toHaveLength(1);
  expect(waits[0]).toBeLessThanOrEqual(settings.session.revoke_first);
  expect(waits[0]).toBeGreaterThan(settings.session.revoke_first / 2);
  timers.shift()!();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const requests = steps.filter((step) => step.from === 'app');
  expect(sent.map((request) => `${request.method} ${request.target}`)).toEqual(
    requests.map((step) => step.request),
  );
  for (const [index, request] of sent.entries()) {
    const form = Object.fromEntries(new URLSearchParams(request.body));
    expect(form).toEqual({ ...requests[index].message, token });
  }
  expect([timers, secrets.kept.size]).toEqual([[], 0]);
});

test('development.json: the development provider signs a test person in', async () => {
  await new Replay('test').run(example('development'), {});
});

test('account.json: identities, sessions, the last identity, and an account that owns a home with others', async () => {
  const replay = new Replay('linh');
  // As in sign-in.json, on an Android phone, then on the iPhone of this example.
  const google = { ...LINH, subject: '100000000000000000001' };
  await replay.signIn('pixel', google, 'Pixel 8');
  await replay.signIn('linh', google, 'iPhone 16');
  // The owner's home, with a second person in it.
  replay.speaker = 'linh';
  const home = await replay.call(
    'POST',
    '/app/v1/homes',
    { name: 'Nhà Linh', time_zone: 'Asia/Ho_Chi_Minh', languages: ['vi'] },
    { 'Idempotency-Key': '"01a1a06c-1400-75e6-a77f-f2149dbe59d5"' },
  );
  const { code } = await replay.call('POST', `/app/v1/homes/${home.id}/invitations`);
  await replay.signIn(
    'minh',
    { subject: '108765432109876543210', email: 'minh@example.com', name: 'Minh' },
    'Pixel 9',
  );
  replay.speaker = 'minh';
  await replay.call('POST', '/app/v1/invitations:accept', { code });
  replay.speaker = 'linh';
  // What the example names without showing it: Google's identity, and the iPhone's refresh token.
  const account = await replay.call('GET', '/app/v1/account');
  replay.known.set(
    '01a190f9-000a-7b2d-8c3f-5e8a7b2c3d4e',
    (account.identities as Body[])[0].id as string,
  );
  replay.known.set(
    'zOnjMpFPXGzewOQbnU0ElPRrxtHj7tr85eAV6SSn8S4',
    replay.tokens.get('linh')!.refresh,
  );
  await replay.run(example('account'), {});
});

test('homes.json: a home, its people, an invitation, handing it over and deleting it', async () => {
  // The example's public pages, which its invitations' links start with.
  const replay = new Replay('linh', { pages: 'https://pages.cloud.example' });
  await replay.signIn('linh', { ...LINH, subject: '109876543210987654321' }, 'Pixel 8');
  await replay.signIn(
    'minh',
    { subject: '108765432109876543210', email: 'minh@example.com', name: 'Minh' },
    'Pixel 9',
  );
  await replay.signIn(
    'bao',
    { subject: '107654321098765432109', email: 'bao@example.com', name: 'Bảo' },
    'Galaxy',
  );
  // Who asks from each note on, as the notes tell it (ai-cloud's replay reads them alike).
  await replay.run(example('homes'), {
    'The second person opens it': 'minh',
    'Someone else': 'bao',
    'The owner sees': 'linh',
    'The second person, a member': 'minh',
    'The owner tries': 'linh',
    'So the owner': 'linh',
    'The second person, now': 'minh',
    'The old owner leaves': 'linh',
    'The new owner, the last': 'minh',
  });
});

test('names.json: a name that ends with a space, and a home whose name starts with one, kept trimmed', async () => {
  const replay = new Replay('linh');
  await replay.signIn('linh', { ...LINH, subject: '109876543210987654321' }, 'Pixel 8');
  // Her languages, as the example has them, which make her account's etag W/"2".
  await replay.call('PATCH', '/app/v1/account', { languages: ['vi', 'en'] });
  await replay.run(example('names'), {});
});

test('devices.json: a robot set up, named, read, taken back after it lost what it kept, and removed', async () => {
  // The example's server, as its challenges name it.
  const replay = new Replay('linh', { server: 'https://cloud.example' });
  await replay.signIn('linh', { ...LINH, subject: '109876543210987654321' }, 'Pixel 8');
  await replay.signIn(
    'minh',
    { subject: '108765432109876543210', email: 'minh@example.com', name: 'Minh' },
    'Pixel 9',
  );
  // Linh's two homes, and Minh a member of the first, as the example has them.
  replay.speaker = 'linh';
  const first = await replay.call(
    'POST',
    '/app/v1/homes',
    { name: 'Nhà Linh', time_zone: 'Asia/Ho_Chi_Minh', languages: ['vi'] },
    { 'Idempotency-Key': '"01a1a06c-1400-75e6-a77f-f2149dbe59d5"' },
  );
  const { code } = await replay.call('POST', `/app/v1/homes/${first.id}/invitations`);
  replay.speaker = 'minh';
  await replay.call('POST', '/app/v1/invitations:accept', { code });
  replay.speaker = 'linh';
  const second = await replay.call(
    'POST',
    '/app/v1/homes',
    { name: 'Nhà Đà Lạt', time_zone: 'Asia/Ho_Chi_Minh', languages: ['vi'] },
    { 'Idempotency-Key': '"01a1a5c8-0000-7000-8000-000000000001"' },
  );
  replay.known.set('01a1a592-7000-71fb-9722-9e6fccd5bf7b', first.id as string);
  replay.known.set('01a1a5c9-5e80-70e4-9678-2fc9ea0d06c7', second.id as string);
  replay.robot = new ExampleRobot(replay.cloud, '4a4ce4bd-2853-43d8-98dc-3dc06daec6e5');
  await replay.run(example('devices'), { 'Minh, a member': 'minh', 'A week later': 'linh' });
  expect(replay.robot.linked).toBe(false);
});

/** Linh's home and her robot Bi, the update examples' robot, set up as in devices.json. */
async function withBi(
  simulated: SimulatedOptions = {},
  settings: Partial<SimulatedSettings> = {},
): Promise<Replay> {
  const replay = new Replay('linh', { server: 'https://cloud.example', ...settings }, simulated);
  await replay.signIn('linh', { ...LINH, subject: '109876543210987654321' }, 'Pixel 8');
  const home = await replay.call(
    'POST',
    '/app/v1/homes',
    { name: 'Nhà Linh', time_zone: 'Asia/Ho_Chi_Minh', languages: ['vi'] },
    { 'Idempotency-Key': '"01a1a06c-1400-75e6-a77f-f2149dbe59d5"' },
  );
  replay.known.set('01a1a592-7000-71fb-9722-9e6fccd5bf7b', home.id as string);
  return replay;
}

const BI = '4a4ce4bd-2853-43d8-98dc-3dc06daec6e5';

test('updates.json: a robot that the cloud refuses until it installs the update it requires', async () => {
  const replay = await withBi();
  replay.cloud.publishChannel(channelFile('stable'));
  const robot = new UpdatingRobot(replay.cloud, BI, linkOf('updates', BI), '0.6.1', {
    channel: 'stable',
    automatic: false,
  });
  await replay.setUp(robot.robot, replay.ours('01a1a592-7000-71fb-9722-9e6fccd5bf7b'), 'Bi');
  replay.cloud.setLowest('robot', 'concept-v0', '0.7.0');
  expect(robot.hello()).toBe('update_required');
  replay.updating = robot;
  await replay.run(example('updates'), {});
  expect(robot.linked).toBe(true);
});

test('update-requests.json: installing, joining the beta, cancelling, requests that fail, and an answer lost', async () => {
  let robot: UpdatingRobot | undefined;
  // The robot's answer comes at once, but on a poor connection, where the cloud's wait ends
  // first.
  const replay = await withBi({
    sleep: () => (robot?.slow === true ? Promise.resolve() : new Promise(() => undefined)),
  });
  replay.cloud.publishChannel(channelFile('stable'));
  replay.cloud.publishChannel(channelFile('beta'));
  robot = new UpdatingRobot(replay.cloud, BI, linkOf('update-requests', BI), '0.6.3', {
    channel: 'stable',
    channels: ['stable', 'beta'],
    automatic: false,
  });
  await replay.setUp(robot.robot, replay.ours('01a1a592-7000-71fb-9722-9e6fccd5bf7b'), 'Bi');
  expect(robot.hello()).toBe('hello');
  replay.updating = robot;
  await replay.run(example('update-requests'), {});
  // What the cloud told it, as the cloud link's update-requests.json has it, and relayed to it:
  // all but the request that could not reach it.
  expect(robot.heard).toEqual([
    { type: 'update.notice', channel: 'stable', version: '0.8.0' },
    { type: 'update.install', version: '0.8.0' },
    { type: 'update.configure', automatic: true, channel: 'beta' },
    { type: 'update.install', version: '0.9.0-beta.1' },
    { type: 'update.install', version: '0.9.0-beta.2' },
    { type: 'update.cancel', version: '0.9.0-beta.2' },
    { type: 'update.install', version: '0.9.0-beta.2' },
    { type: 'update.cancel', version: '0.9.0-beta.2' },
    { type: 'update.configure', channel: 'stable' },
    { type: 'update.configure', automatic: false },
  ]);
});

test('drop-in.json: a Drop In turned on, made and hung up, its record read, one refused, and the record deleted', async () => {
  const replay = await withBi({}, { media: 'wss://media.cloud.example' });
  replay.cloud.allowDropIn(true);
  const robot = new DroppingRobot(replay.cloud, BI, linkOf('drop-in', BI));
  await replay.setUp(robot.robot, replay.ours('01a1a592-7000-71fb-9722-9e6fccd5bf7b'), 'Bi');
  expect(robot.hello()).toBe('hello');
  replay.dropping = robot;
  await replay.run(example('drop-in'), {});
  // What the cloud told it, as the cloud link's drop-in.json has it: the person by their identity
  // in the room and their name, and the end of the Drop In that she hung up.
  const link = cloudLinkExample('drop-in');
  const [first, second] = link.filter((message) => message.type === 'conversation.start');
  const start = (message: Body) => ({
    type: 'conversation.start',
    drop_in: {
      conversation: replay.ours(message.conversation),
      ...(replay.ours(message.drop_in) as Body),
    },
  });
  expect(robot.heard).toEqual([
    { type: 'drop_in.configure', on: true },
    start(first),
    { type: 'conversation.end', conversation: replay.ours(first.conversation), reason: 'user' },
    { ...start(second), drop_in: { ...start(second).drop_in, conversation: expect.any(String) } },
  ]);
});

test('setup-open.json: set-up opened on a robot, asked again, finished, and a robot no longer connected', async () => {
  const replay = await withBi();
  const robot = new OpeningRobot(replay.cloud, BI, linkOf('setup-open', BI));
  await replay.setUp(robot.robot, replay.ours('01a1a592-7000-71fb-9722-9e6fccd5bf7b'), 'Bi');
  expect(robot.hello()).toBe('hello');
  replay.opening = robot;
  await replay.run(example('setup-open'), {});
  // What the cloud relayed, as the cloud link's setup-open.json has it: the request, twice.
  const asked = cloudLinkExample('setup-open')
    .filter((message) => message.type === 'setup.open')
    .map(({ type }) => ({ type }));
  expect(robot.heard).toEqual(asked);
  expect(asked).toHaveLength(2);
});

test('drop-in-records.json: the records of the Drop Ins that have ended deleted at once, one under way kept, and a member refused', async () => {
  const replay = await withBi({}, { media: 'wss://media.cloud.example' });
  replay.cloud.allowDropIn(true);
  await replay.signIn(
    'minh',
    { subject: '108765432109876543210', email: 'minh@example.com', name: 'Minh' },
    'Pixel 9',
  );
  const home = replay.ours('01a1a592-7000-71fb-9722-9e6fccd5bf7b');
  const { code } = await replay.call('POST', `/app/v1/homes/${home}/invitations`);
  replay.speaker = 'minh';
  await replay.call('POST', '/app/v1/invitations:accept', { code });
  replay.speaker = 'linh';
  const robot = new DroppingRobot(replay.cloud, BI, linkOf('drop-in', BI));
  await replay.setUp(robot.robot, home, 'Bi');
  expect(robot.hello()).toBe('hello');
  await replay.call('POST', `/app/v1/homes/${home}/devices/${BI}:configureDropIn`, { on: true });
  // Linh dropped in this morning and hung up; Minh drops in, and is still talking.
  const key = () => ({ 'Idempotency-Key': `"${randomUUID()}"` });
  const morning = await replay.call(
    'POST',
    `/app/v1/homes/${home}/drop-ins`,
    { device_id: BI },
    key(),
  );
  await replay.call('POST', `/app/v1/homes/${home}/drop-ins/${morning.id}:end`);
  replay.speaker = 'minh';
  await replay.call('POST', `/app/v1/homes/${home}/drop-ins`, { device_id: BI }, key());
  replay.speaker = 'linh';
  await replay.run(example('drop-in-records'), {
    'Linh removes all': 'linh',
    'Minh, a member': 'minh',
  });
  // Minh's Drop In went on: the robot heard no end of it.
  expect(robot.heard.filter((each) => (each as Body).type === 'conversation.end')).toHaveLength(1);
});

test('held.json: a robot set up from another home is held, its owner confirms it, and it connects', async () => {
  const replay = await withBi();
  const home = replay.ours('01a1a592-7000-71fb-9722-9e6fccd5bf7b');
  const robot = new HeldRobot(replay.cloud, BI, linkOf('held', BI));
  // Set up and named in Linh's home, as in devices.json: it names that registration from then on.
  const { challenge } = await replay.call('POST', `/app/v1/homes/${home}/device-challenges`);
  const device = await replay.call(
    'POST',
    `/app/v1/homes/${home}/devices`,
    { registration: robot.register(challenge as string, 'https://cloud.example') },
    { 'Idempotency-Key': `"${randomUUID()}"` },
  );
  await replay.call('PATCH', `/app/v1/homes/${home}/devices/${BI}`, {
    name: 'Bi',
    etag: device.etag,
  });
  expect(robot.connect()).toBe('hello');
  robot.loseData();
  // Her son, in a home of his own, sets it up on her network: his registration is refused, and
  // the robot, which uses its server whatever the cloud answers the app, asks for a token naming
  // it.
  await replay.signIn(
    'son',
    { subject: '106543210987654321098', email: 'son@example.com', name: 'Son' },
    'Pixel 7',
  );
  replay.speaker = 'son';
  const his = await replay.call(
    'POST',
    '/app/v1/homes',
    { name: 'Nhà Son', time_zone: 'Asia/Ho_Chi_Minh', languages: ['vi'] },
    { 'Idempotency-Key': `"${randomUUID()}"` },
  );
  const asked = await replay.call('POST', `/app/v1/homes/${his.id}/device-challenges`);
  const taken = await replay.cloud.send(
    replay.request(
      'POST',
      `/app/v1/homes/${his.id}/devices`,
      { registration: robot.register(asked.challenge as string, 'https://cloud.example') },
      { 'Idempotency-Key': `"${randomUUID()}"` },
    ),
  );
  expect(taken.status).toBe(409);
  expect(robot.connect()).toBe('authorization_pending');
  replay.speaker = 'linh';
  replay.held = robot;
  await replay.run(example('held'), {});
});

test("relay-rates.json: past the account's rate, 429 and when to ask again, then relayed once it has room", async () => {
  let now = Date.parse('2026-12-25T18:00:00Z');
  const replay = await withBi({ clock: () => now });
  await replay.signIn(
    'minh',
    { subject: '108765432109876543210', email: 'minh@example.com', name: 'Minh' },
    'Pixel 9',
  );
  const home = replay.ours('01a1a592-7000-71fb-9722-9e6fccd5bf7b');
  const { code } = await replay.call('POST', `/app/v1/homes/${home}/invitations`);
  replay.speaker = 'minh';
  await replay.call('POST', '/app/v1/invitations:accept', { code });
  replay.speaker = 'linh';
  const robot = new OpeningRobot(replay.cloud, BI, linkOf('relay-rates', BI));
  await replay.setUp(robot.robot, home, 'Bi');
  expect(robot.hello()).toBe('hello');
  // Minh's app, with a fault, asks it to open set-up ten times in the same second: the cloud
  // relays each, and the robot answers each, which spends the account's rate.
  replay.speaker = 'minh';
  const { limit } = loadSettings('development').cloud.simulated.relay_rate;
  for (let n = 0; n < limit; n += 1) {
    await replay.call('POST', `/app/v1/homes/${home}/devices/${BI}:openSetup`);
  }
  expect(robot.heard).toHaveLength(limit);
  replay.opening = robot;
  // Minh asks again long after the 6 s, once the window has closed.
  replay.onNote = (note) => {
    if (note.includes('long after the 6 s')) now += 60_000;
  };
  await replay.run(example('relay-rates'), {});
  // Nothing reached the robot past the rate: the request after it was the eleventh relayed.
  expect(robot.heard).toHaveLength(limit + 1);
});

/** The messages of the cloud link's example `name`. */
function cloudLinkExample(name: string): Body[] {
  const path = join(__dirname, '..', '..', '..', 'platform', 'protocols', 'cloud', 'examples');
  const steps: Step[] = JSON.parse(readFileSync(join(path, `${name}.json`), 'utf8')).messages;
  return steps.flatMap((step) => (step.message === undefined ? [] : [step.message]));
}
