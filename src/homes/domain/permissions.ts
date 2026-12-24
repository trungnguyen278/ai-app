// SPDX-License-Identifier: MIT
// What each role may do in a home (the app API, What each role may do). The cloud decides; the
// app offers only what the person's role allows.
import { hasAccount, roleOf } from './people';

/** A person in the home, as far as what may be done to them goes. */
export interface Target {
  kind: string;
  role?: string;
  /** Whether the target is the person who asks. */
  current: boolean;
}

/** Whether a person of `role` may change the home, add, rename and remove its devices, invite
 *  people and add profiles. */
export function mayManage(role: string | undefined): boolean {
  const known = roleOf(role);
  return known === 'owner' || known === 'admin';
}

/** Whether a person of `role` may turn a device's Drop In on: the owner alone, since it lets
 *  everyone of the home hear the room that the device is in (the app API 1.17, Dropping in).
 *  Turning it off is for those who manage the home. */
export function mayAllowDropIn(role: string | undefined): boolean {
  return roleOf(role) === 'owner';
}

/** Whether a person of `role` may delete the record of a Drop In: the owner alone (PRIV-4). The
 *  records are the home's audit trail, which protects the people at the device, so a person who
 *  dropped in cannot delete their own (the app API 1.17, Dropping in: The records). */
export function mayDeleteDropIn(role: string | undefined): boolean {
  return roleOf(role) === 'owner';
}

/** Whether `target` is a member or a profile, whom admins look after. */
function inAdminsCare(target: Target): boolean {
  return !hasAccount(target.kind) || roleOf(target.role) === 'member';
}

/** Whether a person of `role` may rename `target`: anyone themself, the owner anyone, an admin
 *  members and profiles. */
export function mayRename(role: string | undefined, target: Target): boolean {
  const known = roleOf(role);
  return target.current || known === 'owner' || (known === 'admin' && inAdminsCare(target));
}

/** Whether a person of `role` may remove `target`, someone else: the owner anyone, an admin
 *  members and profiles. Removing oneself is leaving. */
export function mayRemove(role: string | undefined, target: Target): boolean {
  const known = roleOf(role);
  if (target.current) return false;
  return known === 'owner' || (known === 'admin' && inAdminsCare(target));
}

/** Whether a person of `role` may make `target` an admin or a member: the owner, for another
 *  person with an account. A profile has no role, and only handing the home over makes an
 *  owner, or changes the owner's. */
export function maySetRole(role: string | undefined, target: Target): boolean {
  return (
    roleOf(role) === 'owner' &&
    !target.current &&
    hasAccount(target.kind) &&
    roleOf(target.role) !== 'owner'
  );
}

/** Whether a person of `role` may leave: anyone but the owner, who hands the home over or
 *  deletes it. */
export function mayLeave(role: string | undefined): boolean {
  return roleOf(role) !== 'owner';
}
