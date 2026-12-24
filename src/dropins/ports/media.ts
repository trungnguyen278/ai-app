// SPDX-License-Identifier: MIT
// What a Drop In asks of the phone: its microphone, and a room of the cloud's media server, for
// sound alone (the app API 1.17, Dropping in; ai-platform's ADR-0027, decision 4).

/** What the phone says of its microphone: `blocked` once the person refused it for good, which
 *  only the phone's settings change. */
export type Microphone = 'granted' | 'denied' | 'blocked';

/** The room that the cloud gives in a Drop In's `media`: a token for that room alone, which no
 *  side logs or keeps (the app API, Security and privacy). */
export interface RoomAccess {
  url: string;
  token: string;
}

/** The phone in a room: it publishes its microphone, and plays what the device sends. */
export interface Room {
  /** Mute the phone's microphone, or unmute it. */
  setMuted(muted: boolean): Promise<void>;
  /** Leave the room, and give the phone's sound back to the rest of it. */
  leave(): Promise<void>;
}

/** A way into the cloud's rooms, the phone's or one simulated. */
export interface Media {
  /** Whether this app can join a room at all: the web's and Expo Go's cannot. */
  readonly supported: boolean;
  /** Ask for the microphone, which the phone asks the person the first time. */
  askMicrophone(): Promise<Microphone>;
  /**
   * Whether the microphone is the app's now, without asking: the person may have allowed it in the
   * phone's settings, or taken it back, since the app last asked.
   */
  hasMicrophone(): Promise<boolean>;
  /**
   * Join `access`'s room, publishing the microphone. `closed` is called once, when the room ends
   * or the phone loses it, unless the app left it first.
   */
  join(access: RoomAccess, closed: () => void): Promise<Room>;
}
