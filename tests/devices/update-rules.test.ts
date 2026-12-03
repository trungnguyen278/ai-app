// SPDX-License-Identifier: MIT
// The rules of a device's updates, as the page applies them: whether a device updates itself,
// whether its page follows it, what its owner is offered, and its channels.
import {
  channelsOf,
  following,
  installsRequired,
  offers,
  requiredInstall,
  takesRequests,
  updatesItself,
} from '@/src/devices/domain/updates';
import type { App } from '@/src/shared/protocols';

const ACTIONS = ['install', 'cancel', 'configure'];
const WAITING = { version: '0.8.0', state: 'waiting', waiting_for: 'idle' };

/** Bi, online, whose update is `update`, that takes every request unless `update` says not. */
function bi(update: Partial<App.UpdateState>, connected = true): App.Device {
  return {
    id: '8f2c5a4e-1b7d-4c3e-9a6f-2d8b0e4c7a19',
    connected,
    create_time: '2026-12-03T08:00:00Z',
    update: { required: false, actions: ACTIONS, ...update },
  };
}

test.each([
  ['its channel', { channel: 'stable' }],
  ['its automatic updates', { automatic: false }],
  ['a version available', { available: '0.8.0' }],
  ['an install', { install: WAITING }],
])('a device that reports %s updates itself', (_, update) => {
  expect(updatesItself({ required: false, ...update })).toBe(true);
});

test('a device that reports nothing of its own does not update itself', () => {
  expect(updatesItself(undefined)).toBe(false);
  expect(updatesItself({ required: true, actions: ACTIONS })).toBe(false);
});

test.each([
  ['an update required', { required: true }, true],
  ['an install that waits', { install: WAITING }, true],
  ['an install under way', { install: { version: '0.8.0', state: 'downloading' } }, true],
  ['an install that failed', { install: { version: '0.8.0', state: 'failed' } }, false],
  ['nothing under way', { available: '0.8.0' }, false],
])('the page follows a device with %s: %s', (_, update, followed) => {
  expect(following(bi(update))).toBe(followed);
});

test('nothing is offered while an update is required, even to a device that takes requests', () => {
  expect(offers(bi({ required: true, available: '0.8.0', install: WAITING }), true)).toEqual({
    configure: false,
  });
});

test('an install under way offers no other', () => {
  const install = { version: '0.8.0', state: 'downloading' };
  expect(offers(bi({ available: '0.9.0', install }), true).install).toBeUndefined();
});

test('an install that waits is not offered again, but another version is', () => {
  expect(offers(bi({ available: '0.8.0', install: WAITING }), true).install).toBeUndefined();
  expect(offers(bi({ available: '0.9.0', install: WAITING }), true).install).toBe('0.9.0');
});

test('only the requests that the device names are offered', () => {
  const update = { available: '0.9.0', install: WAITING };
  expect(offers(bi(update), true)).toEqual({ install: '0.9.0', cancel: '0.8.0', configure: true });
  expect(offers(bi({ ...update, actions: ['configure'] }), true)).toEqual({ configure: true });
});

test.each([
  ['names no request', { required: false, actions: [] }, false],
  ['speaks the cloud link 3.8', { required: false, available: '0.8.0' }, false],
  ['must update', { required: true, actions: ACTIONS }, false],
  ['names its requests', { required: false, actions: ACTIONS }, true],
])('a device offline that %s takes requests once online: %s', (_, update, takes) => {
  expect(takesRequests({ ...bi({}, false), update })).toBe(takes);
});

test('the channel followed is among the channels, first if the device does not name it', () => {
  expect(channelsOf({ required: false, channel: 'stable', channels: ['stable', 'beta'] })).toEqual([
    'stable',
    'beta',
  ]);
  expect(channelsOf({ required: false, channel: 'nightly', channels: ['stable'] })).toEqual([
    'nightly',
    'stable',
  ]);
  expect(channelsOf({ required: false })).toEqual([]);
});

test.each([
  [
    'of the cloud link 3.9, whatever its automatic updates',
    { actions: ACTIONS, automatic: false },
    'itself',
  ],
  ['of 3.8, with its automatic updates on', { actions: undefined, automatic: true }, 'itself'],
  ['of 3.8, with them off', { actions: undefined, automatic: false }, 'asked'],
  ['that reports nothing of its own', { actions: undefined }, 'elsewhere'],
])('how a device %s installs a required update', (_, update, how) => {
  expect(requiredInstall({ required: true, ...update })).toBe(how);
});

test('a device that the page does not know installs a required update some other way', () => {
  expect(requiredInstall(undefined)).toBe('elsewhere');
});

test('only a device that names its requests installs a required update whatever its settings', () => {
  expect(installsRequired({ required: true, actions: ['install'] })).toBe(true);
  expect(installsRequired({ required: true, actions: [] })).toBe(false);
  expect(installsRequired({ required: true })).toBe(false);
});
