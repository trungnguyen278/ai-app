// SPDX-License-Identifier: MIT
// What the homes' screens decide alone: the code in what a person pastes or a link brings,
// what each role is offered, the roles the owner gives, and the reads a home's screen shows.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { QueryClient, type QueryFilters } from '@tanstack/react-query';

import { HOMES, HOMES_READ, homeReads, invitationsOf, membersOf } from '@/src/homes/domain/keys';
import { codeIn } from '@/src/homes/domain/links';
import {
  mayManageHome,
  mayOverseeDropIns,
  mayRemove,
  mayRename,
} from '@/src/homes/domain/permissions';

// The app API's example: 32 random bytes, base64url without padding.
const CODE = '_qkVmTR2PblWSSdl5dzV2U5KeCbtmjs4Pd7HS-vBAx4';

describe('codeIn', () => {
  test.each([
    [CODE, CODE],
    [`https://cloud.example/join#${CODE}`, CODE],
    [`  vn.io.orbitai.app://join#${CODE}\n`, CODE],
    [`https://cloud.example/join?from=chat#${CODE}`, CODE],
    ['https://cloud.example/join', null],
    [`https://cloud.example/join#${CODE}x`, null],
    [CODE.slice(1), null],
    [`${CODE.slice(1)}=`, null],
    ['', null],
  ])('%j holds %j', (text, code) => {
    expect(codeIn(text)).toBe(code);
  });
});

describe('mayManageHome and mayOverseeDropIns', () => {
  // The owner alone since the app API 1.18 (ai-platform ADR-0028): an admin of 1.17, as a role
  // of a later version, counts as a member, and a profile has none.
  test.each([
    ['owner', true],
    ['member', false],
    ['admin', false],
    ['guest', false],
    [undefined, false],
  ])('%j: %j', (role, expected) => {
    expect(mayManageHome(role)).toBe(expected);
    expect(mayOverseeDropIns(role)).toBe(expected);
  });
});

describe('mayRename and mayRemove', () => {
  const person = (current: boolean) => ({ kind: 'account', role: 'member', current });
  test.each([
    ['owner', false, true, true],
    // Anyone renames themself, and leaves rather than removes themself.
    ['owner', true, true, false],
    ['member', true, true, false],
    ['member', false, false, false],
    ['admin', false, false, false],
    [undefined, false, false, false],
  ])('%j, on themself %j: renames %j, removes %j', (role, current, renames, removes) => {
    expect(mayRename(role, person(current))).toBe(renames);
    expect(mayRemove(role, person(current))).toBe(removes);
  });
});

test("the app API's change of a person takes no role, since 1.18", () => {
  const schema = JSON.parse(
    readFileSync(
      join(__dirname, '..', '..', 'platform', 'protocols', 'app', 'schema.json'),
      'utf8',
    ),
  );
  expect(schema.$defs.member_update.properties.role).toBeUndefined();
});

describe("a screen's reads", () => {
  /** The keys of the queries in a cache that holds a read of each of `keys`, that `filters` find. */
  function found(filters: QueryFilters[]) {
    // Kept for good: a query without an observer would leave a timer that holds Jest open.
    const queries = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
    const keys = [
      HOMES,
      membersOf('a'),
      invitationsOf('a'),
      ['homes', 'a', 'devices'],
      membersOf('b'),
    ];
    for (const key of keys) queries.setQueryData(key, []);
    const cache = queries.getQueryCache();
    return filters.flatMap((each) => cache.findAll(each).map((query) => query.queryKey));
  }

  test('of the homes are those of the list alone', () => {
    expect(found([HOMES_READ])).toEqual([HOMES]);
  });

  test("of a home's own screen are the homes, and every read under the home, none of another's", () => {
    expect(found(homeReads('a'))).toEqual([
      HOMES,
      membersOf('a'),
      invitationsOf('a'),
      ['homes', 'a', 'devices'],
    ]);
  });
});
