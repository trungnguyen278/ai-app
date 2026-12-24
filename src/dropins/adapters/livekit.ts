// SPDX-License-Identifier: MIT
// The phone's way into the cloud's rooms: LiveKit's React Native SDK, whose native modules are in
// a development or store build of the app, and not on the web nor in Expo Go (ADR-0012).
import { NativeModules, PermissionsAndroid, Platform } from 'react-native';
import type * as LiveKitClient from 'livekit-client';
import type * as LiveKitNative from '@livekit/react-native';
import type * as WebRTC from '@livekit/react-native-webrtc';

import type { Media, Microphone, Room, RoomAccess } from '../ports/media';

/** The part of the SDK that a Drop In uses. */
export interface LiveKit {
  client: Pick<typeof LiveKitClient, 'Room' | 'RoomEvent'>;
  audio: Pick<typeof LiveKitNative.AudioSession, 'startAudioSession' | 'stopAudioSession'>;
  permissions: Pick<typeof WebRTC.permissions, 'query' | 'request'>;
}

/**
 * The phone's media, or `null` in an app without the SDK's native modules: the web, Expo Go, the
 * tests. Its packages throw as they load where there are none, and so load only once they are
 * known to be there, as the packages find them. Its globals, WebRTC's and the polyfills that
 * livekit-client needs, are registered once, as the app starts, as LiveKit's README asks
 * (@livekit/react-native 3.2.0, Usage, read 2026-12-24).
 */
export function phoneMedia(): Media | null {
  if (Platform.OS !== 'android' && Platform.OS !== 'ios') return null;
  if (NativeModules.LKRNWebRTCModule == null || NativeModules.LivekitReactNativeModule == null) {
    return null;
  }
  /* eslint-disable @typescript-eslint/no-require-imports */
  const native = require('@livekit/react-native') as typeof LiveKitNative;
  const webrtc = require('@livekit/react-native-webrtc') as typeof WebRTC;
  native.registerGlobals();
  const client = require('livekit-client') as typeof LiveKitClient;
  /* eslint-enable @typescript-eslint/no-require-imports */
  return new LiveKitMedia({
    client,
    audio: native.AudioSession,
    permissions: webrtc.permissions,
  });
}

const MICROPHONE = { name: 'microphone' };

/**
 * A Drop In's sound through LiveKit: the phone's microphone published, and the device's played,
 * in the phone's audio session for calls, which cancels the echo (the Expo plugin's Android
 * `audioType`, `communication` by default; iOS's set by `registerGlobals`). The session is the
 * call's alone: it starts before the room is joined, and stops once it is left, as LiveKit's
 * README does.
 */
export class LiveKitMedia implements Media {
  readonly supported = true;

  constructor(
    private readonly sdk: LiveKit,
    private readonly os: typeof Platform.OS = Platform.OS,
  ) {}

  /**
   * The microphone, through WebRTC's permissions, which Android's and iOS's own answer. Android
   * says when the person refused it for good (`never_ask_again`), which WebRTC's request does
   * not, so the app asks Android itself; iOS asks only once, so a refusal there is for good.
   */
  async askMicrophone(): Promise<Microphone> {
    const { permissions } = this.sdk;
    if (await this.hasMicrophone()) return 'granted';
    if (this.os === 'android') {
      const answer = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
      if (answer === PermissionsAndroid.RESULTS.GRANTED) return 'granted';
      return answer === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN ? 'blocked' : 'denied';
    }
    return (await permissions.request(MICROPHONE)) === true ? 'granted' : 'blocked';
  }

  /** WebRTC's query, which asks no one: React Native's `PermissionsAndroid.check`, and iOS's
   *  authorization status (WebRTC's `Permissions.query`). */
  async hasMicrophone(): Promise<boolean> {
    return (await this.sdk.permissions.query(MICROPHONE)) === 'granted';
  }

  async join(access: RoomAccess, closed: () => void): Promise<Room> {
    const { client, audio } = this.sdk;
    const room = new client.Room();
    let left = false;
    // The phone's sound is given back even when the room's disconnect fails.
    const close = async () => {
      try {
        await room.disconnect();
      } finally {
        await audio.stopAudioSession();
      }
    };
    room.once(client.RoomEvent.Disconnected, () => {
      if (left) return;
      left = true;
      void audio.stopAudioSession();
      closed();
    });
    await audio.startAudioSession();
    try {
      await room.connect(access.url, access.token);
      await room.localParticipant.setMicrophoneEnabled(true);
    } catch (error) {
      left = true;
      // The join's own failure is what the app hears, not the leaving's.
      await close().catch(() => undefined);
      throw error;
    }
    return {
      setMuted: async (muted) => {
        await room.localParticipant.setMicrophoneEnabled(!muted);
      },
      leave: async () => {
        if (left) return;
        left = true;
        await close();
      },
    };
  }
}
