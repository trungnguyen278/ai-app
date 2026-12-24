// SPDX-License-Identifier: MIT
// The simulated media server: the rooms of the Drop Ins, in memory, which the app joins with the
// token that the cloud gave it, as it joins a LiveKit room (the app API 1.17, Dropping in). The
// cloud's API keeps no token (Security and privacy); this server knows the tokens of its rooms,
// as LiveKit's server checks the tokens that the cloud signs with its key.

/** Someone in a room: what the room tells them. */
export interface Guest {
  /** The room closed, as its Drop In ended: LiveKit disconnects everyone in a room that the
   *  cloud deletes. */
  closed(): void;
}

/** A guest's place in a room, which they leave. */
export interface Presence {
  leave(): void;
}

export class Rooms {
  /** The room of each token, by token. */
  private readonly tokens = new Map<string, string>();
  /** The guests of each open room, by room. */
  private readonly rooms = new Map<string, Set<Guest>>();

  /** Open the room `room`, which holds no one yet. */
  open(room: string): void {
    this.rooms.set(room, new Set());
  }

  /** Let `token` into `room`. */
  admit(room: string, token: string): void {
    this.tokens.set(token, room);
  }

  /** `guest` joins the room that `token` lets into, or undefined when it lets into none open,
   *  as LiveKit refuses a token that it did not sign, or for a room that it deleted. */
  join(token: string, guest: Guest): Presence | undefined {
    const room = this.tokens.get(token);
    const guests = room === undefined ? undefined : this.rooms.get(room);
    if (guests === undefined) return undefined;
    guests.add(guest);
    return { leave: () => guests.delete(guest) };
  }

  /** How many are in `room`: none, once it has closed. */
  guestsOf(room: string): number {
    return this.rooms.get(room)?.size ?? 0;
  }

  /** Close `room`: everyone in it is told, and its tokens let in no more. */
  close(room: string): void {
    const guests = this.rooms.get(room);
    this.rooms.delete(room);
    for (const [token, of] of this.tokens) {
      if (of === room) this.tokens.delete(token);
    }
    for (const guest of guests ?? []) guest.closed();
  }
}
