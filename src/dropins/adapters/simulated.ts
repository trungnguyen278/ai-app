// SPDX-License-Identifier: MIT
// The rooms of the simulated cloud's media server, which the app joins with the token that the
// cloud gave it, as it joins LiveKit's (the app API 1.17, Dropping in). No sound goes through
// them: the simulated device hears no one.
import type { SimulatedCloud } from '@/src/shared/cloud';

import type { Media, Microphone, Room, RoomAccess } from '../ports/media';

export class SimulatedMedia implements Media {
  readonly supported = true;

  /** `microphone` is what the person answers when the app asks for the microphone, and what the
   *  phone's settings say; a test changes it as the person would there. */
  constructor(
    private readonly cloud: SimulatedCloud,
    public microphone: Microphone = 'granted',
  ) {}

  async askMicrophone(): Promise<Microphone> {
    return this.microphone;
  }

  async hasMicrophone(): Promise<boolean> {
    return this.microphone === 'granted';
  }

  /** The room refuses a token that it did not give, or for a room that has closed, as LiveKit's
   *  server does, and the app's join fails. */
  async join(access: RoomAccess, closed: () => void): Promise<Room> {
    let left = false;
    const presence = this.cloud.joinRoom(access.url, access.token, {
      closed: () => {
        if (left) return;
        left = true;
        closed();
      },
    });
    if (presence === undefined) throw new Error('media: the room refused the join');
    return {
      setMuted: async () => {},
      leave: async () => {
        left = true;
        presence.leave();
      },
    };
  }
}
