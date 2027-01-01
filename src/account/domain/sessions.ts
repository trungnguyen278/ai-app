// SPDX-License-Identifier: MIT
import type { App } from '@/src/shared/protocols';

/** `sessions` as the person looks for one: this phone first, then the last used. */
export function arranged(sessions: readonly App.Session[]): App.Session[] {
  return [...sessions].sort(
    (one, other) =>
      Number(other.current) - Number(one.current) ||
      Date.parse(other.last_use_time) - Date.parse(one.last_use_time),
  );
}
