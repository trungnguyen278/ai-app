// SPDX-License-Identifier: MIT
// What a device's page knows of requests whose outcome may come later, and so how long it reads
// the device again (the app API 1.13, Updating a device: An outcome that comes later).
import {
  movedLate,
  nextLater,
  NOTHING_LATER,
  readsLater,
  runs,
  unknownOutcome,
  type Later,
  type LaterEvent,
} from '@/src/devices/domain/later';
import {
  OAuthRefused,
  PROBLEM_TYPES,
  Refused,
  SignedOut,
  Unavailable,
  Unreachable,
  type ProblemCode,
} from '@/src/shared/cloud';
import { ProtocolError } from '@/src/shared/protocols';

const CHANNEL: LaterEvent = { type: 'answered', outcome: { kind: 'channel' } };
const UNANSWERED: LaterEvent = { type: 'answered', outcome: { kind: 'unanswered' } };

/** A request for `channel` that the device did not answer in time. */
function unanswered(channel: string): LaterEvent {
  return { type: 'answered', outcome: { kind: 'unanswered', channel } };
}

const CONFIRMED: LaterEvent = { type: 'confirmed' };

/** The time of the latest start of `which` is up. */
function timeUp(later: Later, which: 'checks' | 'waits' | 'joins'): LaterEvent {
  return { type: 'ended', which, count: later[which].started };
}

function after(...events: LaterEvent[]): Later {
  return events.reduce(nextLater, NOTHING_LATER);
}

/** A refusal of an update request: the problem `code`, or one that its status says all of. */
function refused(status: number, code?: ProblemCode): Refused {
  return new Refused(
    'installUpdate',
    status,
    code === undefined ? 'about:blank' : PROBLEM_TYPES + code,
  );
}

describe("what the cloud's answer says of a request's outcome (the app API 1.13)", () => {
  test.each([
    ['a 500', new Unavailable('installUpdate', 500)],
    ['a 502, an error of the device that the app API does not name', new Unavailable('x', 502)],
    ['a 503', new Unavailable('installUpdate', 503)],
    ["a 504, no answer within the cloud's wait", new Unavailable('installUpdate', 504)],
    ['no answer, the phone offline', new Unreachable('offline')],
    ['no answer, the app done waiting', new Unreachable('timeout')],
  ])('%s: unknown, so followed', (_, error) => {
    expect(unknownOutcome(error)).toBe(true);
  });

  test.each([
    ["the device's refusal", refused(409, 'update_unavailable')],
    ['a device offline, which nothing reached', refused(409, 'device_not_connected')],
    ['a role that does not allow it', refused(403, 'role_required')],
    ['too many requests', refused(429)],
    ['a device gone from the home before the cloud read it back', refused(404)],
    ['an answer that the app cannot read', new ProtocolError('installUpdate', '/', 'is not JSON')],
    ['a session ended', new SignedOut('installUpdate')],
    ['a refresh refused', new OAuthRefused('refresh', 400, 'invalid_grant')],
  ])('%s: known, so not followed', (_, error) => {
    expect(unknownOutcome(error)).toBe(false);
  });
});

test('nothing asked: the page reads nothing later', () => {
  expect(readsLater(NOTHING_LATER)).toBe(false);
  expect(movedLate(NOTHING_LATER, undefined)).toBe(false);
  expect(movedLate(NOTHING_LATER, 'beta')).toBe(false);
});

test('a channel change answered: the device checks its channel, and the page reads it', () => {
  const later = after(CHANNEL);
  expect(runs(later.checks)).toBe(true);
  expect(runs(later.waits)).toBe(false);
  expect(readsLater(later)).toBe(true);
});

test('a request not answered in time: the page reads it, and says no check', () => {
  const later = after(UNANSWERED);
  expect(runs(later.waits)).toBe(true);
  expect(runs(later.checks)).toBe(false);
  expect(readsLater(later)).toBe(true);
  expect(later.asked).toBeUndefined();
});

describe('a channel change not answered in time', () => {
  test('a read that shows the channel asked starts the check from that read, once', () => {
    const asked = after(unanswered('beta'));
    expect(movedLate(asked, 'stable')).toBe(false);
    expect(nextLater(asked, { type: 'read', channel: 'stable' })).toBe(asked);
    expect(movedLate(asked, 'beta')).toBe(true);
    const moved = nextLater(asked, { type: 'read', channel: 'beta' });
    expect(runs(moved.checks)).toBe(true);
    expect(moved.waits).toBe(asked.waits);
    expect(moved.asked).toBeUndefined();
    expect(movedLate(moved, 'beta')).toBe(false);
  });

  test('a read without a channel is no move', () => {
    const asked = after(unanswered('beta'));
    expect(movedLate(asked, undefined)).toBe(false);
    expect(nextLater(asked, { type: 'read', channel: undefined })).toBe(asked);
  });

  test('another request not answered in time keeps the channel asked, which may still come', () => {
    const later = after(unanswered('beta'), UNANSWERED);
    expect(later.asked).toBe('beta');
    expect(after(unanswered('beta'), unanswered('stable')).asked).toBe('stable');
  });

  test('the same change, answered in time: the device checks, and nothing is asked any more', () => {
    const later = after(unanswered('beta'), CHANNEL);
    expect(runs(later.checks)).toBe(true);
    expect(runs(later.waits)).toBe(true);
    expect(later.asked).toBeUndefined();
  });

  test('once its while is over, the channel asked is forgotten', () => {
    const asked = after(unanswered('beta'));
    const over = nextLater(asked, timeUp(asked, 'waits'));
    expect(readsLater(over)).toBe(false);
    expect(over.asked).toBeUndefined();
    expect(movedLate(over, 'beta')).toBe(false);
    expect(nextLater(over, UNANSWERED).asked).toBeUndefined();
  });
});

describe('each while has its own time', () => {
  test('a request not answered in time leaves the check as it was', () => {
    const checking = after(CHANNEL);
    const later = nextLater(checking, UNANSWERED);
    expect(later.checks).toBe(checking.checks);
    const over = nextLater(later, timeUp(later, 'checks'));
    expect(runs(over.checks)).toBe(false);
    expect(runs(over.waits)).toBe(true);
    expect(readsLater(over)).toBe(true);
  });

  test('a check that ends keeps the channel asked', () => {
    const later = after(CHANNEL, unanswered('stable'));
    const over = nextLater(later, timeUp(later, 'checks'));
    expect(over.asked).toBe('stable');
    expect(over.waits).toBe(later.waits);
  });

  test('the end of a while leaves the other running', () => {
    const later = after(CHANNEL, UNANSWERED);
    const over = nextLater(later, timeUp(later, 'waits'));
    expect(over.checks).toBe(later.checks);
    expect(runs(over.waits)).toBe(false);
    expect(readsLater(over)).toBe(true);
  });

  test.each(['checks', 'waits'] as const)(
    'a start of %s within its while starts its time again: the earlier end changes nothing',
    (which) => {
      const event = which === 'checks' ? CHANNEL : UNANSWERED;
      const first = after(event);
      const again = nextLater(first, event);
      expect(nextLater(again, timeUp(first, which))).toBe(again);
      expect(runs(nextLater(again, timeUp(again, which))[which])).toBe(false);
    },
  );

  test('a while starts again once over', () => {
    const first = after(CHANNEL);
    const over = nextLater(first, timeUp(first, 'checks'));
    expect(runs(nextLater(over, CHANNEL).checks)).toBe(true);
  });
});

describe('a device confirmed while the cloud held it (the app API 1.21)', () => {
  test('starts a while of its own, which the requests leave as it is, and which leaves them', () => {
    const joining = after(CONFIRMED);
    expect([runs(joining.joins), readsLater(joining)]).toEqual([true, false]);
    const asked = nextLater(nextLater(joining, CHANNEL), unanswered('beta'));
    expect(asked.joins).toBe(joining.joins);
    const confirmed = nextLater(asked, CONFIRMED);
    expect([confirmed.checks, confirmed.waits, confirmed.asked]).toEqual([
      asked.checks,
      asked.waits,
      'beta',
    ]);
    const over = nextLater(confirmed, timeUp(confirmed, 'joins'));
    expect(runs(over.joins)).toBe(false);
    expect([over.checks, over.waits, over.asked]).toEqual([asked.checks, asked.waits, 'beta']);
    // The end of a request's while leaves the confirmation's running.
    const waited = nextLater(confirmed, timeUp(confirmed, 'waits'));
    expect(waited.joins).toBe(confirmed.joins);
  });

  test('a confirmation again starts its time again: the earlier end changes nothing', () => {
    const first = after(CONFIRMED);
    const again = nextLater(first, CONFIRMED);
    expect(nextLater(again, timeUp(first, 'joins'))).toBe(again);
    expect(runs(nextLater(again, timeUp(again, 'joins')).joins)).toBe(false);
  });
});
