// SPDX-License-Identifier: MIT
// The media of an app without LiveKit's native modules: the web's and Expo Go's (ADR-0012). The
// app offers no Drop In there, and says why, instead of failing later.
import type { Media, Microphone, Room } from '../ports/media';

export class NoMedia implements Media {
  readonly supported = false;

  async askMicrophone(): Promise<Microphone> {
    return 'denied';
  }

  async hasMicrophone(): Promise<boolean> {
    return false;
  }

  async join(): Promise<Room> {
    throw new Error('media: this app cannot join a room');
  }
}
