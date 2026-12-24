// SPDX-License-Identifier: MIT
// What each role may do in a home (the app API 1.18, What each role may do): one owner, and
// members who manage the home's devices (ai-platform ADR-0028). The cloud decides; the app offers
// only what the person's role allows. Every person who signs in manages the devices, so their
// pages ask no role.
import { roleOf } from './people';

/** A person in the home, as far as what may be done to them goes. */
export interface Target {
  kind: string;
  role?: string;
  /** Whether the target is the person who asks. */
  current: boolean;
}

/** Whether a person of `role` may change the home, invite people and add profiles: the owner
 *  alone, as on SmartThings (ai-platform ADR-0028). */
export function mayManageHome(role: string | undefined): boolean {
  return roleOf(role) === 'owner';
}

/** Whether a person of `role` may read and end anyone's Drop Ins, and delete their records: the
 *  owner alone (PRIV-4). The records are the home's audit trail, which protects the people at
 *  the device, so a person who dropped in cannot delete their own (the app API, Dropping in). */
export function mayOverseeDropIns(role: string | undefined): boolean {
  return roleOf(role) === 'owner';
}

/** Whether a person of `role` may rename `target`: anyone themself, the owner anyone. */
export function mayRename(role: string | undefined, target: Target): boolean {
  return target.current || roleOf(role) === 'owner';
}

/** Whether a person of `role` may remove `target`, someone else: the owner alone. Removing
 *  oneself is leaving. */
export function mayRemove(role: string | undefined, target: Target): boolean {
  return !target.current && roleOf(role) === 'owner';
}

/** Whether a person of `role` may leave: anyone but the owner, who hands the home over or
 *  deletes it. */
export function mayLeave(role: string | undefined): boolean {
  return roleOf(role) !== 'owner';
}
