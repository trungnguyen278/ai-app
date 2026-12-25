// SPDX-License-Identifier: MIT
// A Drop In from the app, from its start to its end (the app API 1.17, Dropping in): one at a
// time, held above the screens, so that one ends in the cloud even once its screen has gone.
import { relayWait, type CloudClient, type Waits } from '@/src/shared/cloud';
import type { App } from '@/src/shared/protocols';

import type { Media, Room } from '../ports/media';

/** The device that a Drop In is on, with its name as the person saw it. */
export interface Callee {
  homeId: string;
  deviceId: string;
  name: string;
}

/** How a Drop In ended: the cloud refused to start it; it ended, with the cloud's reason, if
 *  known; or the phone lost its room, or never joined it, and the app ended it. */
export type CallEnd =
  | { kind: 'refused'; error: unknown }
  | { kind: 'ended'; reason: string | undefined }
  | { kind: 'lost' };

/** A Drop In, as its screen shows it. `hungUp` says that the person hung up, as they did on a
 *  screen that has gone. */
export type Call =
  | { phase: 'starting'; callee: Callee }
  | { phase: 'live'; callee: Callee; muted: boolean }
  | { phase: 'ending'; callee: Callee; hungUp: boolean }
  | { phase: 'ended'; callee: Callee; end: CallEnd; hungUp: boolean };

/** What the app does as a Drop In changes, besides showing it: the home's records change once
 *  one is under way, and once it has ended; and a start that the cloud refused leaves the page
 *  behind what the cloud knows of the device, as any refusal of a request relayed to it does. */
export interface CallEvents {
  recorded(callee: Callee): void;
  refused(callee: Callee): void;
}

/** One Drop In of the person's, from its start. */
interface Run {
  readonly cloud: CloudClient;
  readonly callee: Callee;
  dropIn?: App.DropIn;
  room?: Room;
  hungUp: boolean;
  /** The room closed before the Drop In was shown under way. */
  roomClosed: boolean;
  /** Its screen has gone, and so it is forgotten as it ends (`dismiss`). */
  dismissed: boolean;
}

/**
 * The person's Drop In, if any, as `useSyncExternalStore` reads it. Its steps follow the app API:
 * the start, answered once the device has joined the room; the room, joined at once with the
 * person's own token, the microphone published; and the end, by `:end`, which is idempotent.
 */
export class Calls {
  private run: Run | undefined;
  private current: Call | null = null;
  private readonly watchers = new Set<() => void>();

  /** `waits` keeps the wait after a start refused past a rate, by device, in memory, while the
   *  app runs and the session lasts (the app API 1.22, How often a device is asked). */
  constructor(
    private readonly media: Media,
    private readonly waits: Waits,
    private readonly events: CallEvents,
  ) {}

  subscribe(watcher: () => void): () => void {
    this.watchers.add(watcher);
    return () => {
      this.watchers.delete(watcher);
    };
  }

  /** The Drop In, as it is now: null before the first, and once one is dismissed. */
  get call(): Call | null {
    return this.current;
  }

  /** Whether a Drop In is starting, under way or ending, which another cannot start beside. */
  get busy(): boolean {
    return this.current !== null && this.current.phase !== 'ended';
  }

  /**
   * Drop in on `callee`, once the microphone is the app's. A start that the cloud refuses, or
   * answers without the room, ends at once. A person who hangs up while it starts ends it as soon
   * as the cloud answers, since the cloud names the Drop In only then.
   */
  async start(cloud: CloudClient, callee: Callee): Promise<void> {
    if (this.busy) return;
    const run: Run = { cloud, callee, hungUp: false, roomClosed: false, dismissed: false };
    this.run = run;
    this.show({ phase: 'starting', callee });
    let dropIn: App.DropIn;
    try {
      dropIn = await cloud.startDropIn(callee.homeId, callee.deviceId);
    } catch (error) {
      const wait = relayWait(error, Date.now());
      if (wait !== undefined) this.waits.hold(callee.deviceId, 'startDropIn', wait);
      this.finish(run, { kind: 'refused', error });
      this.events.refused(callee);
      return;
    }
    run.dropIn = dropIn;
    this.events.recorded(callee);
    // A retry's answer, once the Drop In has ended, comes without the room.
    const access = dropIn.media?.livekit;
    if (access === undefined) {
      this.finish(run, { kind: 'ended', reason: dropIn.end_reason });
      return;
    }
    if (run.hungUp) {
      await this.end(run, { kind: 'ended', reason: undefined });
      return;
    }
    try {
      run.room = await this.media.join({ url: access.url, token: access.token }, () => {
        run.roomClosed = true;
        void this.closed(run, dropIn);
      });
    } catch {
      await this.end(run, { kind: 'lost' });
      return;
    }
    if (run.hungUp) {
      await this.end(run, { kind: 'ended', reason: undefined });
      return;
    }
    this.show({ phase: 'live', callee, muted: false });
    // A room that closed while the phone joined it, the app reads as it reads one closed later.
    if (run.roomClosed) await this.closed(run, dropIn);
  }

  /** Mute the phone's microphone in the Drop In under way, or unmute it. What the room refuses
   *  leaves it as it was. */
  async setMuted(muted: boolean): Promise<void> {
    const { run, current } = this;
    if (run?.room === undefined || current?.phase !== 'live') return;
    try {
      await run.room.setMuted(muted);
    } catch {
      return;
    }
    if (this.run === run && this.current?.phase === 'live') {
      this.show({ ...this.current, muted });
    }
  }

  /** The person hangs up: the phone leaves the room, and the cloud ends the Drop In, `user`. */
  hangUp(): void {
    const { run, current } = this;
    if (run === undefined || current === null || current.phase === 'ended') return;
    run.hungUp = true;
    if (current.phase === 'live') {
      void this.end(run, { kind: 'ended', reason: undefined });
    } else {
      this.show({ phase: 'ending', callee: run.callee, hungUp: true });
    }
  }

  /**
   * Its screen has gone: forget the Drop In, at once if it has ended, or else as it ends, which no
   * screen shows then. So a Drop In is kept only while its screen shows it, or is about to, as the
   * screen follows a start; and a page under the screen, which leaves to it what it says, such as
   * a start refused past a rate, says that itself once the screen has gone (`WaitNotice`).
   */
  dismiss(): void {
    if (this.current?.phase === 'ended') {
      this.run = undefined;
      this.show(null);
    } else if (this.run !== undefined) {
      this.run.dismissed = true;
    }
  }

  /**
   * The room closed without the app leaving it. The cloud closes it as the Drop In ends, and the
   * app reads the Drop In for why (Dropping in: It lasts). One that the cloud still holds under
   * way, the phone lost: the person neither hears nor is heard, so the app ends it. The room
   * closes once, and never after the app left it (`Media.join`), so the Drop In shown is `run`'s.
   */
  private async closed(run: Run, dropIn: App.DropIn): Promise<void> {
    if (this.current?.phase !== 'live') return;
    run.room = undefined;
    this.show({ phase: 'ending', callee: run.callee, hungUp: false });
    const { homeId } = run.callee;
    const read = await run.cloud.dropIn(homeId, dropIn.id).catch(() => undefined);
    if (read?.end_time !== undefined) {
      this.finish(run, { kind: 'ended', reason: read.end_reason });
      this.events.recorded(run.callee);
      return;
    }
    await this.end(run, { kind: 'lost' });
  }

  /** Leave the room, if the phone is in it, and end the Drop In in the cloud: `end` says how it
   *  ended, unless the cloud's answer says, as it does of one that had ended already. */
  private async end(run: Run, end: CallEnd): Promise<void> {
    this.show({ phase: 'ending', callee: run.callee, hungUp: run.hungUp });
    const { room, dropIn } = run;
    run.room = undefined;
    await room?.leave().catch(() => undefined);
    const ended =
      dropIn === undefined
        ? undefined
        : await run.cloud.endDropIn(run.callee.homeId, dropIn.id).catch(() => undefined);
    const reason = ended?.end_reason;
    this.finish(
      run,
      end.kind === 'ended' && reason !== undefined ? { kind: 'ended', reason } : end,
    );
    this.events.recorded(run.callee);
  }

  private finish(run: Run, end: CallEnd): void {
    if (run.dismissed) {
      this.run = undefined;
      this.show(null);
      return;
    }
    this.show({ phase: 'ended', callee: run.callee, end, hungUp: run.hungUp });
  }

  private show(call: Call | null): void {
    this.current = call;
    for (const watcher of this.watchers) watcher();
  }
}
