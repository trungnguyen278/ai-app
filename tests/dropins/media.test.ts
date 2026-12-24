// SPDX-License-Identifier: MIT
// The media that a Drop In goes through (ADR-0012): LiveKit's SDK, as a Drop In uses it, the
// simulated cloud's rooms, and none, in an app without LiveKit's native modules.
import { NativeModules, PermissionsAndroid } from 'react-native';

import { loadSettings } from '@/app.config';
import { mediaFor } from '@/src/dropins';
import { LiveKitMedia, phoneMedia, type LiveKit } from '@/src/dropins/adapters/livekit';
import { SimulatedMedia } from '@/src/dropins/adapters/simulated';
import { NoMedia } from '@/src/dropins/adapters/unavailable';
import { SimulatedCloud, type Transport } from '@/src/shared/cloud';

jest.mock('@livekit/react-native', () => ({
  registerGlobals: jest.fn(),
  AudioSession: { startAudioSession: jest.fn(), stopAudioSession: jest.fn() },
}));
jest.mock('@livekit/react-native-webrtc', () => ({
  permissions: { query: jest.fn(), request: jest.fn() },
}));
jest.mock('livekit-client', () => ({
  Room: jest.fn(),
  RoomEvent: { Disconnected: 'disconnected' },
}));

const ACCESS = { url: 'wss://media.example', token: 'a-room-token' };

/** LiveKit's Room, as a Drop In uses it: each step noted, in order with the audio session's. */
class FakeRoom {
  static asked: string[] = [];
  static made: FakeRoom[] = [];
  readonly handlers = new Map<string, () => void>();
  connecting: () => Promise<void> = async () => {};
  publishing: () => Promise<void> = async () => {};
  readonly localParticipant = {
    setMicrophoneEnabled: async (on: boolean) => {
      FakeRoom.asked.push(`microphone ${on}`);
      await this.publishing();
    },
  };

  constructor() {
    FakeRoom.made.push(this);
    FakeRoom.next?.(this);
  }

  static next: ((room: FakeRoom) => void) | undefined;

  once(event: string, handler: () => void): this {
    this.handlers.set(event, handler);
    return this;
  }

  async connect(url: string, token: string): Promise<void> {
    FakeRoom.asked.push(`connect ${url} ${token}`);
    await this.connecting();
  }

  async disconnect(): Promise<void> {
    FakeRoom.asked.push('disconnect');
  }

  /** The room ends, or the phone loses it, as LiveKit says with `Disconnected`. */
  lose(): void {
    this.handlers.get('disconnected')?.();
  }
}

function sdk(answers: { query?: string; request?: boolean } = {}): LiveKit {
  const asked = FakeRoom.asked;
  return {
    client: {
      Room: FakeRoom,
      RoomEvent: { Disconnected: 'disconnected' },
    } as unknown as LiveKit['client'],
    audio: {
      startAudioSession: async () => void asked.push('start audio'),
      stopAudioSession: async () => void asked.push('stop audio'),
    },
    permissions: {
      query: async () => (answers.query ?? 'prompt') as never,
      request: async () => answers.request ?? false,
    },
  };
}

beforeEach(() => {
  FakeRoom.asked = [];
  FakeRoom.made = [];
  FakeRoom.next = undefined;
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('LiveKit, as a Drop In uses it', () => {
  test('joins with the audio session started first, the token given, and the microphone published', async () => {
    const media = new LiveKitMedia(sdk(), 'android');
    const closed = jest.fn();
    const room = await media.join(ACCESS, closed);
    expect(FakeRoom.asked).toEqual([
      'start audio',
      `connect ${ACCESS.url} ${ACCESS.token}`,
      'microphone true',
    ]);
    await room.setMuted(true);
    await room.setMuted(false);
    expect(FakeRoom.asked.slice(3)).toEqual(['microphone false', 'microphone true']);
    // Leaving disconnects, and then gives the phone's sound back; once.
    await room.leave();
    await room.leave();
    expect(FakeRoom.asked.slice(5)).toEqual(['disconnect', 'stop audio']);
    // The Disconnected that leaving brings is not the room lost.
    FakeRoom.made[0].lose();
    expect(closed).not.toHaveBeenCalled();
    expect(FakeRoom.asked).toHaveLength(7);
  });

  test('a room lost stops the audio session and says so once, and leaving it after does nothing', async () => {
    const media = new LiveKitMedia(sdk(), 'ios');
    const closed = jest.fn();
    const room = await media.join(ACCESS, closed);
    FakeRoom.made[0].lose();
    FakeRoom.made[0].lose();
    expect(closed).toHaveBeenCalledTimes(1);
    await room.leave();
    expect(FakeRoom.asked.slice(3)).toEqual(['stop audio']);
  });

  test('a join that fails leaves the room, stops the audio session, and fails', async () => {
    for (const fail of ['connecting', 'publishing'] as const) {
      FakeRoom.asked = [];
      FakeRoom.next = (room) => {
        room[fail] = async () => {
          throw new Error('could not establish signal connection');
        };
      };
      const closed = jest.fn();
      await expect(new LiveKitMedia(sdk(), 'android').join(ACCESS, closed)).rejects.toThrow(
        'could not establish signal connection',
      );
      expect(FakeRoom.asked.slice(-2)).toEqual(['disconnect', 'stop audio']);
      // The Disconnected that follows is not a room lost.
      FakeRoom.made.at(-1)!.lose();
      expect(closed).not.toHaveBeenCalled();
    }
  });

  test("a disconnect that fails still gives the phone's sound back, and a failed join says its own failure", async () => {
    const failing = () => {
      FakeRoom.next = (room) => {
        room.disconnect = async () => {
          FakeRoom.asked.push('disconnect');
          throw new Error('the room is gone');
        };
      };
    };
    failing();
    const room = await new LiveKitMedia(sdk(), 'android').join(ACCESS, jest.fn());
    await expect(room.leave()).rejects.toThrow('the room is gone');
    expect(FakeRoom.asked.slice(-2)).toEqual(['disconnect', 'stop audio']);
    FakeRoom.asked = [];
    failing();
    const next = FakeRoom.next!;
    FakeRoom.next = (made) => {
      next(made);
      made.connecting = async () => {
        throw new Error('could not establish signal connection');
      };
    };
    await expect(new LiveKitMedia(sdk(), 'ios').join(ACCESS, jest.fn())).rejects.toThrow(
      'could not establish signal connection',
    );
    expect(FakeRoom.asked.slice(-2)).toEqual(['disconnect', 'stop audio']);
  });

  test('the microphone: granted already, or asked, and on Android, refused for good', async () => {
    expect(await new LiveKitMedia(sdk({ query: 'granted' }), 'android').askMicrophone()).toBe(
      'granted',
    );
    const asked = jest.spyOn(PermissionsAndroid, 'request');
    for (const [answer, expected] of [
      [PermissionsAndroid.RESULTS.GRANTED, 'granted'],
      [PermissionsAndroid.RESULTS.DENIED, 'denied'],
      [PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN, 'blocked'],
    ] as const) {
      asked.mockResolvedValueOnce(answer);
      expect(await new LiveKitMedia(sdk(), 'android').askMicrophone()).toBe(expected);
    }
    expect(asked).toHaveBeenLastCalledWith(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
    // iOS asks once: a refusal there is for good.
    expect(await new LiveKitMedia(sdk({ request: true }), 'ios').askMicrophone()).toBe('granted');
    expect(await new LiveKitMedia(sdk({ request: false }), 'ios').askMicrophone()).toBe('blocked');
    expect(await new LiveKitMedia(sdk({ query: 'granted' }), 'ios').askMicrophone()).toBe(
      'granted',
    );
    expect(asked).toHaveBeenCalledTimes(3);
  });

  test("whether the microphone is the app's now, read without asking", async () => {
    const asked = jest.spyOn(PermissionsAndroid, 'request');
    for (const os of ['android', 'ios'] as const) {
      expect(await new LiveKitMedia(sdk({ query: 'granted' }), os).hasMicrophone()).toBe(true);
      for (const query of ['prompt', 'denied']) {
        const media = new LiveKitMedia(sdk({ query, request: true }), os);
        expect(await media.hasMicrophone()).toBe(false);
      }
    }
    expect(asked).not.toHaveBeenCalled();
  });
});

describe('the phone media', () => {
  const modules = NativeModules as Record<string, unknown>;

  afterEach(() => {
    delete modules.LKRNWebRTCModule;
    delete modules.LivekitReactNativeModule;
  });

  test("is none without both of LiveKit's native modules, as in Expo Go and the tests", () => {
    expect(phoneMedia()).toBeNull();
    modules.LKRNWebRTCModule = {};
    expect(phoneMedia()).toBeNull();
    delete modules.LKRNWebRTCModule;
    modules.LivekitReactNativeModule = {};
    expect(phoneMedia()).toBeNull();
  });

  test("is LiveKit's with them, its globals registered", () => {
    modules.LKRNWebRTCModule = {};
    modules.LivekitReactNativeModule = {};
    const native = jest.requireMock('@livekit/react-native') as { registerGlobals: jest.Mock };
    native.registerGlobals.mockClear();
    const media = phoneMedia();
    expect(media).toBeInstanceOf(LiveKitMedia);
    expect(media?.supported).toBe(true);
    expect(native.registerGlobals).toHaveBeenCalledTimes(1);
  });
});

describe('the media for a transport', () => {
  const { cloud } = loadSettings('development');

  test("is the simulated cloud's rooms for the simulated cloud, and none in an app without LiveKit", async () => {
    const simulated = new SimulatedCloud(cloud.simulated, [cloud.client_id]);
    expect(mediaFor(simulated)).toBeInstanceOf(SimulatedMedia);
    const elsewhere: Transport = { send: () => Promise.reject(new Error('not sent')) };
    const none = mediaFor(elsewhere);
    expect(none).toBeInstanceOf(NoMedia);
    expect(none.supported).toBe(false);
    expect(await none.askMicrophone()).toBe('denied');
    expect(await none.hasMicrophone()).toBe(false);
    await expect(none.join(ACCESS, () => {})).rejects.toThrow('media: this app cannot join a room');
  });

  test('the simulated rooms refuse a token that the cloud did not give, as the microphone is answered', async () => {
    const simulated = new SimulatedCloud(cloud.simulated, [cloud.client_id]);
    const media = new SimulatedMedia(simulated, 'blocked');
    expect(media.supported).toBe(true);
    expect(await media.askMicrophone()).toBe('blocked');
    expect(await media.hasMicrophone()).toBe(false);
    expect(await new SimulatedMedia(simulated).askMicrophone()).toBe('granted');
    // The person allows it in the phone's settings.
    media.microphone = 'granted';
    expect(await media.hasMicrophone()).toBe(true);
    await expect(
      media.join({ url: cloud.simulated.media, token: 'a-token-of-none' }, () => {}),
    ).rejects.toThrow('media: the room refused the join');
  });
});
