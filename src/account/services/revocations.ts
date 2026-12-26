// SPDX-License-Identifier: MIT
// The revocations that wait after a sign-out (the app API 1.24, Signing out): each refresh token
// set apart in secure storage for its revocation alone, sent again with a capped backoff after
// no answer, a 429 or a 5xx, sent at once as the app starts, and deleted once the cloud has
// answered otherwise. The person sees nothing of them.
import {
  OAuthRefused,
  Refused,
  Unavailable,
  Unreachable,
  type SignInClient,
} from '@/src/shared/cloud';
import type { SessionSettings } from '@/src/shared/config';
import { readJson, writeJson } from '@/src/shared/protocols';

import type { Secrets } from '../ports/secrets';

/** Too Many Requests (RFC 6585, §4): the cloud asks for a wait, and the revocation goes again. */
const TOO_MANY_REQUESTS = 429;

export interface RevocationOptions {
  /** The waiting tokens' name in secure storage: one item, as expo-secure-store lists none. */
  storeAs: string;
  /**
   * `work` on the storage, after what was asked of it before: the session's, so that a token is
   * set apart before the session's own copy is deleted.
   */
  store: <T>(work: () => Promise<T>) => Promise<T>;
  /** A number from 0 to 1, below 1, for the backoff's jitter. */
  random?: () => number;
  /** Runs `work` once `milliseconds` have passed. */
  later?: (work: () => void, milliseconds: number) => void;
}

export class Revocations {
  /** Each token set apart, with its failed attempts in a row since the app started. */
  private readonly waiting = new Map<string, number>();
  private readonly random: () => number;
  private readonly later: (work: () => void, milliseconds: number) => void;

  constructor(
    private readonly client: SignInClient,
    private readonly secrets: Secrets,
    private readonly settings: Pick<SessionSettings, 'revoke_first' | 'revoke_max'>,
    private readonly options: RevocationOptions,
  ) {
    this.random = options.random ?? Math.random;
    this.later = options.later ?? ((work, milliseconds) => setTimeout(work, milliseconds));
  }

  /**
   * At start: the tokens set apart before, each sent at once, its backoff from the start
   * (Signing out: "n starts again at 0"). Storage that cannot be read, or holds what this app
   * never wrote, counts as none.
   */
  async restore(): Promise<ReadonlySet<string>> {
    let kept: string[];
    try {
      const stored = await this.options.store(() => this.secrets.get(this.options.storeAs));
      kept = stored === null ? [] : tokens(readJson(stored));
    } catch {
      kept = [];
    }
    for (const token of kept) {
      this.waiting.set(token, 0);
      void this.send(token);
    }
    return new Set(kept);
  }

  /**
   * Set `token` apart, in secure storage, for its revocation alone, before it is sent. Storage
   * that refuses leaves it in memory, sent again while the app runs.
   */
  setApart(token: string): Promise<void> {
    this.waiting.set(token, 0);
    return this.save();
  }

  /**
   * Send the revocation of a token set apart: deleted after a `200`, or any answer that sending
   * it again would not change; sent again later after no answer, a `429` or a `5xx`, since the
   * session may still be open (RFC 7009, §2.2.1). It settles once this attempt has.
   */
  async send(token: string): Promise<void> {
    try {
      await this.client.revoke(token);
    } catch (error) {
      if (again(error)) {
        this.retry(token, error);
        return;
      }
    }
    this.waiting.delete(token);
    await this.save();
  }

  /**
   * The next attempt, after a random wait from 0 to `min(revoke_max, revoke_first × 2ⁿ)`, n the
   * failed attempts in a row before the one that just failed, as `sign-out.json` has the first
   * wait up to `revoke_first`: full jitter. No sooner than the answer's `Retry-After`, if it has
   * one.
   */
  private retry(token: string, error: unknown): void {
    const failures = (this.waiting.get(token) ?? 0) + 1;
    this.waiting.set(token, failures);
    const { revoke_first, revoke_max } = this.settings;
    const cap = Math.min(revoke_max, revoke_first * 2 ** (failures - 1));
    const asked = error instanceof Refused || error instanceof Unavailable ? error.retryAfter : 0;
    const seconds = Math.max(asked ?? 0, this.random() * cap);
    this.later(() => void this.send(token), seconds * 1000);
  }

  /** The tokens that wait, as they are when the storage comes to it; none deletes the item. */
  private async save(): Promise<void> {
    try {
      await this.options.store(() =>
        this.waiting.size === 0
          ? this.secrets.delete(this.options.storeAs)
          : this.secrets.set(this.options.storeAs, writeJson([...this.waiting.keys()])),
      );
    } catch {
      // Storage refused it: the revocations go on in memory until the app stops.
    }
  }
}

/** Whether a revocation that failed so goes again: after no answer, a `429` or a `5xx`. */
function again(error: unknown): boolean {
  if (error instanceof Unreachable || error instanceof Unavailable) return true;
  return (
    (error instanceof Refused || error instanceof OAuthRefused) &&
    error.status === TOO_MANY_REQUESTS
  );
}

/** The tokens of the stored item, as the app writes it: a list of strings, else none. */
function tokens(value: unknown): string[] {
  const listed = Array.isArray(value) && value.every((token) => typeof token === 'string');
  return listed ? value : [];
}
