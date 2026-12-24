// SPDX-License-Identifier: MIT
// What the app offers and says of a Drop In (the app API 1.17, Dropping in): the offer on each
// device, the message of each refusal of a start, and of each end.
import { endOf, offerOf, refusalOf } from '@/src/dropins/domain/offers';
import {
  PROBLEM_TYPES,
  Refused,
  Unavailable,
  Unreachable,
  type ProblemCode,
} from '@/src/shared/cloud';
import type { App } from '@/src/shared/protocols';

/** A device of the home, online, that takes a Drop In, with `change` made to it. */
function device(change: Partial<App.Device> = {}): App.Device {
  return {
    id: '4a4ce4bd-2853-43d8-98dc-3dc06daec6e5',
    name: 'Bi',
    connected: true,
    drop_in: { on: true, allowed: true },
    ...change,
  } as App.Device;
}

test('a Drop In is offered on a device online whose setting and privacy class are on', () => {
  expect(offerOf(device())).toBe('ready');
  expect(offerOf(device({ connected: false }))).toBe('offline');
  // What is off is said before whether it is online.
  expect(offerOf(device({ drop_in: { on: false, allowed: true }, connected: false }))).toBe('off');
  expect(offerOf(device({ drop_in: { on: false, allowed: false } }))).toBe('off');
  expect(offerOf(device({ drop_in: { on: true, allowed: false }, connected: false }))).toBe(
    'not_allowed',
  );
  // Nothing on a device that takes none, or while the service allows none.
  expect(offerOf(device({ drop_in: undefined }))).toBeUndefined();
});

const refused = (code: ProblemCode) => new Refused('startDropIn', 409, PROBLEM_TYPES + code);

test.each([
  ['drop_in_not_allowed', refused('drop_in_not_allowed')],
  ['device_busy', refused('device_busy')],
  ['device_not_connected', refused('device_not_connected')],
  ['drop_in_unavailable', refused('drop_in_unavailable')],
  ['timeout', new Unavailable('startDropIn', 504)],
  ['failed', new Unavailable('startDropIn', 502)],
])('a start refused says %s', (message, error) => {
  expect(refusalOf(error)).toBe(message);
});

test.each([
  ['another problem', refused('etag_mismatch')],
  ['a refusal that names no problem', new Refused('startDropIn', 403, 'about:blank')],
  ['a 503', new Unavailable('startDropIn', 503)],
  ['no answer', new Unreachable('timeout')],
  ['an error of the app', new Error('startDropIn: no media')],
])("%s is the cloud's own failure", (_, error) => {
  expect(refusalOf(error)).toBeUndefined();
});

test.each([
  ['muted', 'muted'],
  ['longest', 'longest'],
  ['not_allowed', 'not_allowed'],
  ['no_person', 'lost'],
  ['media_lost', 'lost'],
  ['user', 'user'],
  [undefined, 'user'],
  // A reason that the cloud link adds later, and names that an object has of its own.
  ['away', 'user'],
  ['constructor', 'user'],
  ['toString', 'user'],
  ['__proto__', 'user'],
])('an end of reason %s says %s', (reason, message) => {
  expect(endOf(reason)).toBe(message);
});
