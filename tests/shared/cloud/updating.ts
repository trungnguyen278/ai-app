// SPDX-License-Identifier: MIT
// A simulated cloud with a robot of the tests that updates itself, for the tests of updates: its
// hello, a channel's file, and the device's side of its session, which notes what it hears.
import type {
  ChannelFile,
  SimulatedSettings,
  DeviceHello,
  DeviceSession,
  DropInAnswer,
  DropInJoin,
  DropInStart,
  SetupAnswer,
  UpdateAnswer,
  UpdateRequest,
} from '@/src/shared/cloud';

import { HELLO, Robot } from './robot';
import { SETTINGS, setUp } from './simulated';

export const ID = '4a4ce4bd-2853-43d8-98dc-3dc06daec6e5';
export const UPDATE = { channel: 'stable', channels: ['stable', 'beta'], automatic: true };
/** The hello of a robot that updates itself, on the cloud link 3.9. */
export const UPDATING: DeviceHello = { ...HELLO, software: '0.6.3', update: UPDATE };
export const ACTIONS = ['install', 'cancel', 'configure'];
export const NOTES = 'https://github.com/trungnguyen278/ai-robot/releases/tag/v0.8.0';

/** A channel's file, with the releases for the robot of the tests. */
export function stable(
  ...releases: { version: string; from?: string; notes?: string }[]
): ChannelFile {
  return {
    channel: 'stable',
    releases: releases.map((release) => ({ kind: 'robot', model: 'concept-v0', ...release })),
  };
}

/** The device's side of its session: it notes what the cloud tells it and asks of it, and
 *  answers as `reply` does, its Drop In setting as `dropInReply` does, a Drop In's start
 *  as `joinReply` does, which joins, and a request to open set-up as `setupReply` does, which
 *  opens it. */
export class Session implements DeviceSession {
  readonly asked: UpdateRequest[] = [];
  readonly notices: [string, string][] = [];
  readonly byes: string[] = [];
  reply: (request: UpdateRequest) => Promise<UpdateAnswer> = async () => ({ update: UPDATE });
  readonly dropIns: boolean[] = [];
  dropInReply: (on: boolean) => Promise<DropInAnswer> = async (on) => ({ drop_in: { on } });
  readonly starts: DropInStart[] = [];
  readonly ends: [string, string][] = [];
  joinReply: (start: DropInStart) => Promise<DropInJoin> = async () => ({ joined: true });
  /** How many times the cloud asked it to open set-up. */
  setupOpens = 0;
  setupReply: () => Promise<SetupAnswer> = async () => ({ setup: { open: true } });

  answer(request: UpdateRequest): Promise<UpdateAnswer> {
    this.asked.push(request);
    return this.reply(request);
  }

  configureDropIn(on: boolean): Promise<DropInAnswer> {
    this.dropIns.push(on);
    return this.dropInReply(on);
  }

  startDropIn(start: DropInStart): Promise<DropInJoin> {
    this.starts.push(start);
    return this.joinReply(start);
  }

  openSetup(): Promise<SetupAnswer> {
    this.setupOpens += 1;
    return this.setupReply();
  }

  endConversation(conversation: string, reason: string): void {
    this.ends.push([conversation, reason]);
  }

  notice(channel: string, version: string): void {
    this.notices.push([channel, version]);
  }

  bye(reason: string): void {
    this.byes.push(reason);
  }
}

/** A cloud where Linh owns a home, Minh is a member of it, and her robot is registered in it,
 *  which has not said hello yet; with `settings` of its own, if any. */
export async function withRobot(
  sleep?: (seconds: number, signal?: AbortSignal) => Promise<void>,
  settings: Partial<SimulatedSettings> = {},
) {
  const sim = setUp(settings, sleep === undefined ? {} : { sleep });
  const linh = await sim.signIn('Linh');
  const minh = await sim.signIn('Minh');
  const home = (await sim.createHome(linh.access)).body.id as string;
  const invitation = await sim.send('POST', `/app/v1/homes/${home}/invitations`, {
    token: linh.access,
  });
  await sim.send('POST', '/app/v1/invitations:accept', {
    token: minh.access,
    json: { code: invitation.body.code },
  });
  const robot = new Robot(ID);
  const issued = await sim.send('POST', `/app/v1/homes/${home}/device-challenges`, {
    token: linh.access,
  });
  const registration = robot.register(issued.body.challenge as string, SETTINGS.server);
  const registered = await sim.send('POST', `/app/v1/homes/${home}/devices`, {
    token: linh.access,
    json: { registration },
    headers: { 'idempotency-key': `"${sim.newKey()}"` },
  });
  expect(registered.status).toBe(201);
  const path = `/app/v1/homes/${home}/devices/${ID}`;
  const session = new Session();
  return {
    ...sim,
    linh,
    minh,
    home,
    robot,
    path,
    session,
    hello: (hello: DeviceHello = UPDATING) => sim.cloud.connectDevice(robot.key, hello, session),
    read: async () => (await sim.send('GET', path, { token: linh.access })).body,
    ask: (action: string, json: unknown, token = linh.access) =>
      sim.send('POST', `${path}:${action}`, { token, json }),
  };
}
