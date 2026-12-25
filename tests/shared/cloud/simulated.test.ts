// SPDX-License-Identifier: MIT
// The simulated cloud keeps to the app API where ai-platform's examples do not go: what it
// refuses and when, its limits, how long things last, and what deleting takes with it.
import type { Method } from '@/src/shared/cloud';
import { MAX_BODY } from '@/src/shared/cloud/http';

import { CLOUD, HOME, SETTINGS, setUp, type Body } from './simulated';

test('nonces are limited, and the limit says how long to wait', async () => {
  // Two at once, then one every 30 seconds, as ai-cloud's rates count (GCRA).
  const { send, later } = setUp({ nonce_rate: { limit: 2, period: 60 } });
  expect((await send('POST', '/app/v1/nonces')).status).toBe(201);
  later(10);
  expect((await send('POST', '/app/v1/nonces')).status).toBe(201);
  const refused = await send('POST', '/app/v1/nonces');
  expect([refused.status, refused.headers['retry-after']]).toEqual([429, '20']);
  // A refusal counts for nothing: the wait is still the first one's, less the time passed.
  later(19);
  const again = await send('POST', '/app/v1/nonces');
  expect([again.status, again.headers['retry-after']]).toEqual([429, '1']);
  later(1);
  expect((await send('POST', '/app/v1/nonces')).status).toBe(201);
});

test('an ID token works once, within its lifetime and its nonce', async () => {
  const { cloud, nonce, exchange, later } = setUp();
  const person = { subject: 'linh', email: 'linh@example.com', name: 'Linh' };
  const { idToken } = cloud.signInWith('google', person, await nonce());
  expect((await exchange(idToken)).status).toBe(200);
  const again = await exchange(idToken);
  expect([again.status, again.body.error]).toEqual([400, 'invalid_grant']);
  const late = cloud.signInWith('google', person, await nonce());
  later(SETTINGS.id_token_lifetime);
  expect((await exchange(late.idToken)).body.error).toBe('invalid_grant');
  const stale = cloud.signInWith('google', person, await nonce());
  later(SETTINGS.nonce_lifetime - 1);
  expect((await exchange(stale.idToken)).status).toBe(200);
  const unknown = cloud.signInWith('google', person, 'a-nonce-the-cloud-never-gave');
  expect((await exchange(unknown.idToken)).body.error).toBe('invalid_grant');
});

test("Apple's ID token needs the authorization code that came with it", async () => {
  const { cloud, nonce, exchange } = setUp();
  const person = { subject: '000000.abc.0000', email: 'x7q2k9@privaterelay.appleid.com' };
  const without = cloud.signInWith('apple', person, await nonce());
  expect((await exchange(without.idToken)).body.error).toBe('invalid_grant');
  const signIn = cloud.signInWith('apple', person, await nonce());
  const answer = await exchange(signIn.idToken, { authorization_code: signIn.authorizationCode! });
  expect(answer.status).toBe(200);
});

test("an account starts with the provider's name, or its email's, and a session with its label", async () => {
  const { cloud, nonce, exchange, send } = setUp();
  const signIn = cloud.signInWith(
    'apple',
    { subject: 's', email: 'bao@example.com' },
    await nonce(),
  );
  const { body } = await exchange(signIn.idToken, {
    authorization_code: signIn.authorizationCode!,
    session_label: 'iPhone 16',
  });
  const account = await send('GET', '/app/v1/account', { token: body.access_token as string });
  expect(account.body.display_name).toBe('bao');
  expect([account.body.etag, account.headers.etag]).toEqual(['W/"1"', undefined]);
  const sessions = await send('GET', '/app/v1/account/sessions', {
    token: body.access_token as string,
  });
  expect(sessions.body.sessions).toEqual([
    expect.objectContaining({ label: 'iPhone 16', current: true }),
  ]);
  const control = cloud.signInWith('google', { subject: 'c', name: 'C' }, await nonce());
  const refused = await exchange(control.idToken, { session_label: 'Pixel\u00078' });
  expect([refused.status, refused.body.error]).toEqual([400, 'invalid_request']);
  // A label is empty, or a name: one that shows nothing is refused as one with a control character.
  const blank = cloud.signInWith('google', { subject: 'b', name: 'B' }, await nonce());
  const unseen = await exchange(blank.idToken, { session_label: '\u200b' });
  expect([unseen.status, unseen.body.error]).toEqual([400, 'invalid_request']);
});

test("the name an account starts with is cleaned as the cloud cleans it, or the cloud's word for a person", async () => {
  const { cloud, nonce, exchange, send } = setUp();
  const nameOf = async (person: { subject: string; name?: string; email?: string }) => {
    const { idToken } = cloud.signInWith('google', person, await nonce());
    const { body } = await exchange(idToken);
    if (body.access_token === undefined) return body.error;
    const token = body.access_token as string;
    return (await send('GET', '/app/v1/account', { token })).body.display_name;
  };
  expect(await nameOf({ subject: 'l', name: 'Linh\r\nAn\u202e' })).toBe('Linh An');
  expect(await nameOf({ subject: 'm', name: ' \u200b', email: 'mai\u2069@example.com' })).toBe(
    'mai',
  );
  expect(await nameOf({ subject: 't', name: '\u00a0Mai Anh ', email: 'mai@example.com' })).toBe(
    'Mai Anh',
  );
  // As 1.15 has it: a sign-in never fails for want of a name.
  expect(await nameOf({ subject: 'n', name: '\u0007', email: '\u200b@example.com' })).toBe(
    'Person',
  );
  expect(await nameOf({ subject: 'p' })).toBe('Person');
});

test('every name and label that a request sets is kept trimmed (the app API 1.15)', async () => {
  const { cloud, nonce, exchange, send, createHome, newKey } = setUp();
  const { idToken } = cloud.signInWith('google', { subject: 't', name: 'Linh' }, await nonce());
  const { body } = await exchange(idToken, { session_label: ' iPhone 16\u3000' });
  const token = body.access_token as string;
  const sessions = await send('GET', '/app/v1/account/sessions', { token });
  expect(sessions.body.sessions).toEqual([expect.objectContaining({ label: 'iPhone 16' })]);
  const account = await send('PATCH', '/app/v1/account', {
    token,
    json: { display_name: '\u00a0Linh An ' },
  });
  expect(account.body.display_name).toBe('Linh An');
  const { body: home } = await createHome(token, { ...HOME, name: ' Nhà Linh\u202f' });
  expect(home.name).toBe('Nhà Linh');
  const homePath = `/app/v1/homes/${home.id as string}`;
  const renamed = await send('PATCH', homePath, { token, json: { name: 'Nhà\u2003' } });
  expect(renamed.body.name).toBe('Nhà');
  // A selector after a space meets the rules, and goes with the space.
  const profile = await send('POST', `${homePath}/members`, {
    token,
    json: { display_name: ' \ufe0fBà' },
    headers: { 'idempotency-key': `"${newKey()}"` },
  });
  expect(profile.body.display_name).toBe('Bà');
  const member = `${homePath}/members/${profile.body.id as string}`;
  const changed = await send('PATCH', member, { token, json: { display_name: 'Bà nội\u205f' } });
  expect(changed.body.display_name).toBe('Bà nội');
});

test('access tokens expire, and a session left unused ends', async () => {
  const { signIn, send, refresh, later } = setUp();
  const linh = await signIn('Linh');
  later(SETTINGS.access_lifetime);
  const expired = await send('GET', '/app/v1/account', { token: linh.access });
  expect([expired.status, expired.headers['www-authenticate']]).toEqual([
    401,
    'Bearer error="invalid_token"',
  ]);
  const renewed = await refresh(linh.refresh);
  expect(renewed.status).toBe(200);
  later(SETTINGS.refresh_idle);
  const idle = await refresh(renewed.body.refresh_token as string);
  expect([idle.status, idle.body.error]).toEqual([400, 'invalid_grant']);
});

test('a refresh token refreshes again after a lost answer, while its replacement is unused', async () => {
  const { signIn, refresh, later } = setUp();
  const { refresh: first } = await signIn('Linh');
  const lost = await refresh(first);
  const again = await refresh(first);
  const third = await refresh(first);
  expect([lost.status, again.status, third.status]).toEqual([200, 200, 200]);
  // The token of the answer that arrived goes on; a retry past refresh_reuse does not.
  const next = await refresh(third.body.refresh_token as string);
  expect(next.status).toBe(200);
  const { refresh: other } = await signIn('Minh');
  await refresh(other);
  later(SETTINGS.refresh_reuse + 1);
  expect((await refresh(other)).body.error).toBe('invalid_grant');
});

test('the token of a lost answer, or one presented after its replacement was used, ends the session', async () => {
  const { signIn, refresh } = setUp();
  const { refresh: first } = await signIn('Linh');
  const lost = await refresh(first);
  const again = await refresh(first);
  expect((await refresh(lost.body.refresh_token as string)).body.error).toBe('invalid_grant');
  expect((await refresh(again.body.refresh_token as string)).body.error).toBe('invalid_grant');
  const { refresh: second } = await signIn('Minh');
  const used = await refresh(second);
  await refresh(used.body.refresh_token as string);
  expect((await refresh(second)).body.error).toBe('invalid_grant');
});

test('no refresh token refreshes again when refresh_reuse is 0', async () => {
  const { signIn, refresh } = setUp({ refresh_reuse: 0 });
  const { refresh: first } = await signIn('Linh');
  expect((await refresh(first)).status).toBe(200);
  expect((await refresh(first)).body.error).toBe('invalid_grant');
});

test('signing out with either token ends the session at once; any other token ends nothing', async () => {
  const { signIn, send } = setUp();
  const linh = await signIn('Linh');
  const revoke = (token: string, client = CLOUD.client_id) =>
    send('POST', '/app/revoke', { form: { token, client_id: client } });
  expect((await revoke('not-a-token')).status).toBe(200);
  expect((await revoke(linh.access, 'another-app')).status).toBe(401);
  expect((await send('GET', '/app/v1/account', { token: linh.access })).status).toBe(200);
  expect((await revoke(linh.access)).status).toBe(200);
  expect((await send('GET', '/app/v1/account', { token: linh.access })).status).toBe(401);
});

test.each(['refresh', 'access'] as const)(
  'signing out with the %s token ends the session, whatever the hint says',
  async (kind) => {
    // The two hints the cloud reads, either of them wrong, and two it does not know, which it
    // ignores (the app API 1.9, Signing out; RFC 7009, 2.1).
    for (const hint of [
      'refresh_token',
      'access_token',
      'pct',
      'urn:ietf:params:oauth:token-type:refresh_token',
    ]) {
      const { signIn, send } = setUp();
      const linh = await signIn('Linh');
      const revoked = await send('POST', '/app/revoke', {
        form: { token: linh[kind], token_type_hint: hint, client_id: CLOUD.client_id },
      });
      const after = await send('GET', '/app/v1/account', { token: linh.access });
      expect({ hint, revoked: revoked.status, after: after.status }).toEqual({
        hint,
        revoked: 200,
        after: 401,
      });
    }
  },
);

test('the token endpoint refuses what OAuth refuses', async () => {
  const { send } = setUp();
  const token = (form: Record<string, string>) => send('POST', '/app/token', { form });
  expect((await token({ client_id: CLOUD.client_id })).body.error).toBe('invalid_request');
  expect((await token({ grant_type: 'password', client_id: CLOUD.client_id })).body.error).toBe(
    'unsupported_grant_type',
  );
  const json = await send('POST', '/app/token', { json: { grant_type: 'refresh_token' } });
  expect(json.body.error).toBe('invalid_request');
  const twice = await send('POST', '/app/token', {
    body: 'grant_type=refresh_token&grant_type=refresh_token',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
  });
  expect(twice.body.error).toBe('invalid_request');
});

test('a request is refused for its body, its media type, its path, its method or its page', async () => {
  const { signIn, send, createHome } = setUp();
  const { access: token } = await signIn('Linh');
  const status = async (...args: Parameters<typeof send>) => (await send(...args)).status;
  expect((await createHome(token, { ...HOME, name: 'Nhà\u0000' })).status).toBe(400);
  expect((await createHome(token, { ...HOME, time_zone: 'Asia/Nowhere' })).status).toBe(400);
  const patch = {
    token,
    body: '{"display_name": "\\ud800"}',
    headers: { 'content-type': 'application/json' },
  };
  expect(await status('PATCH', '/app/v1/account', patch)).toBe(400);
  // A body that the cloud cannot hold, in a field that its schema leaves free (ADR-0014).
  const free = (extra: string) => ({ ...patch, body: `{"display_name": "Linh", ${extra}}` });
  expect(await status('PATCH', '/app/v1/account', free('"x": [[1]]'))).toBe(200);
  expect(
    await status('PATCH', '/app/v1/account', free(`"x": ${'['.repeat(64)}${']'.repeat(64)}`)),
  ).toBe(400);
  expect(
    await status('PATCH', '/app/v1/account', free(`"a${String.fromCharCode(0x5c)}u0000": 1`)),
  ).toBe(400);
  expect(
    await status('PATCH', '/app/v1/account', { token, json: { display_name: 'Lin\u0085h' } }),
  ).toBe(400);
  // The other rules of a name, which the schema holds a name to too.
  for (const display_name of ['\u200b', 'Lin\ufe0f\ufe0fh', 'Linh\u{e0041}']) {
    expect(await status('PATCH', '/app/v1/account', { token, json: { display_name } })).toBe(400);
  }
  const text = { token, body: '{}', headers: { 'content-type': 'text/plain' } };
  expect(await status('PATCH', '/app/v1/account', text)).toBe(415);
  expect(await status('GET', '/app/v1/somewhere', { token })).toBe(404);
  const method = await send('PUT' as Method, '/app/v1/account', { token });
  expect([method.status, method.headers.allow]).toEqual([405, 'GET, PATCH']);
  expect(await status('GET', '/app/v1/homes/not-a-uuid', { token })).toBe(404);
  expect(await status('GET', '/app/v1/homes?page_size=51', { token })).toBe(400);
  expect(await status('GET', '/app/v1/homes?page_token=x', { token })).toBe(400);
});

test('a body over 64 KiB is refused with 413 at every endpoint, before anything else', async () => {
  const { signIn, send } = setUp();
  const { access: token } = await signIn('Linh');
  // A body of `size` bytes, with a field that the schema leaves free, of characters that are
  // three bytes each in UTF-8: the limit counts bytes.
  const sized = (size: number) => {
    const [head, tail] = ['{"display_name": "Linh", "x": "', '"}'];
    const free = size - head.length - tail.length;
    return head + 'ệ'.repeat(Math.floor(free / 3)) + 'a'.repeat(free % 3) + tail;
  };
  const patch = (body: string) =>
    send('PATCH', '/app/v1/account', {
      token,
      body,
      headers: { 'content-type': 'application/json' },
    });
  expect(new TextEncoder().encode(sized(MAX_BODY)).length).toBe(MAX_BODY);
  expect((await patch(sized(MAX_BODY))).status).toBe(200);
  const over = await patch(sized(MAX_BODY + 1));
  expect([over.status, over.headers['content-type'], over.body.type, over.body.title]).toEqual([
    413,
    'application/problem+json',
    'about:blank',
    'Content Too Large',
  ]);
  // At the OAuth endpoints, and where nothing would be found, as well.
  const token413 = await send('POST', '/app/token', {
    body: sized(MAX_BODY + 1),
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
  });
  const nowhere = await send('POST', '/app/v1/somewhere', { token, body: sized(MAX_BODY + 1) });
  expect([token413.status, token413.body.type, nowhere.status]).toEqual([413, 'about:blank', 413]);
});

test('an Idempotency-Key gives a retry the first answer, for a while, and only for that request', async () => {
  const { signIn, send, createHome, later } = setUp();
  const { access: token } = await signIn('Linh');
  const key = '01a1a06c-1400-75e6-a77f-f2149dbe59d5';
  const first = await createHome(token, HOME, key);
  const retry = await createHome(token, HOME, key.toUpperCase());
  expect([retry.status, retry.body]).toEqual([201, first.body]);
  expect((await createHome(token, { ...HOME, name: 'Nhà khác' }, key)).status).toBe(422);
  const missing = await send('POST', '/app/v1/homes', { token, json: HOME });
  expect(missing.status).toBe(400);
  later(SETTINGS.idempotency_retention);
  expect((await createHome(token, HOME, key)).body.id).not.toBe(first.body.id);
});

test('the limits on homes, people and open invitations', async () => {
  const limits = { homes_per_account: 2, members_per_home: 2, invitations_per_home: 1 };
  const { signIn, send, createHome, newKey } = setUp(limits);
  const { access: token } = await signIn('Linh');
  const { body: home } = await createHome(token);
  await createHome(token);
  const third = await createHome(token);
  expect(third.body.type).toBe('/app/v1/problems/home_limit_reached');
  const invitations = `/app/v1/homes/${home.id}/invitations`;
  expect((await send('POST', invitations, { token })).status).toBe(201);
  const second = await send('POST', invitations, { token });
  expect(second.body.type).toBe('/app/v1/problems/invitation_limit_reached');
  const profile = (name: string) =>
    send('POST', `/app/v1/homes/${home.id}/members`, {
      token,
      json: { display_name: name },
      headers: { 'idempotency-key': `"${newKey()}"` },
    });
  expect((await profile('Bà')).status).toBe(201);
  expect((await profile('Ông bà')).body.type).toBe('/app/v1/problems/member_limit_reached');
});

test('an invitation expires, and only the owner makes one', async () => {
  const { signIn, send, createHome, later } = setUp();
  const { body: home } = await createHome((await signIn('Linh')).access);
  const invite = async (token: string) =>
    (await send('POST', `/app/v1/homes/${home.id}/invitations`, { token })).body.code as string;
  const accept = (token: string, code: string) =>
    send('POST', '/app/v1/invitations:accept', { token, json: { code } });
  const expiring = await invite((await signIn('Linh')).access);
  later(SETTINGS.invitation_lifetime);
  // Three days on, everyone signs in again.
  const linh = await signIn('Linh');
  const minh = await signIn('Minh');
  expect((await accept(minh.access, expiring)).body.type).toBe(
    '/app/v1/problems/invitation_invalid',
  );
  expect((await accept(minh.access, await invite(linh.access))).status).toBe(201);
  // A member invites no one, since the app API 1.18 (ai-platform ADR-0028).
  const refused = await send('POST', `/app/v1/homes/${home.id}/invitations`, {
    token: minh.access,
  });
  expect([refused.status, refused.body.type]).toEqual([403, '/app/v1/problems/role_required']);
  const list = await send('GET', `/app/v1/homes/${home.id}/invitations`, { token: linh.access });
  expect(list.body.invitations).toEqual([]);
});

test('a hand-over makes the old owner a member, and revokes the open invitations (the app API 1.18)', async () => {
  const { signIn, send, createHome, fresh } = setUp();
  const linh = await signIn('Linh');
  const minh = await signIn('Minh');
  const { body: home } = await createHome(linh.access);
  const invitations = `/app/v1/homes/${home.id}/invitations`;
  const { body: invited } = await send('POST', invitations, { token: linh.access });
  const { body: joined } = await send('POST', '/app/v1/invitations:accept', {
    token: minh.access,
    json: { code: invited.code },
  });
  await send('POST', invitations, { token: linh.access });
  expect((await send('GET', invitations, { token: linh.access })).body.invitations).toHaveLength(1);
  const handed = await send('POST', `/app/v1/homes/${home.id}:transfer`, {
    token: linh.access,
    json: { to_member_id: joined.member_id, id_token: await fresh(linh.person) },
  });
  expect([handed.status, handed.body.role]).toEqual([200, 'member']);
  expect((await send('GET', invitations, { token: minh.access })).body.invitations).toEqual([]);
});

test("a person's change with only a field that it does not know, as a 1.17 app's role, changes nothing (the app API 1.18)", async () => {
  const { signIn, send, createHome } = setUp();
  const linh = await signIn('Linh');
  const minh = await signIn('Minh');
  const { body: home } = await createHome(linh.access);
  const { body: invited } = await send('POST', `/app/v1/homes/${home.id}/invitations`, {
    token: linh.access,
  });
  const { body: joined } = await send('POST', '/app/v1/invitations:accept', {
    token: minh.access,
    json: { code: invited.code },
  });
  const path = `/app/v1/homes/${home.id}/members/${joined.member_id}`;
  const change = (json: Record<string, unknown>) =>
    send('PATCH', path, { token: linh.access, json });
  const before = await change({ display_name: 'Minh' });
  for (const json of [{ role: 'admin', etag: before.body.etag }, { role: 'admin' }]) {
    const answer = await change(json);
    // The person as they were, their etag the same.
    expect([answer.status, answer.body]).toEqual([200, before.body]);
  }
  // The etag still the person's renames them; one no longer theirs is refused all the same, as
  // ai-cloud checks it first.
  const renamed = await change({ display_name: 'Minh Bo', etag: before.body.etag });
  expect([renamed.status, renamed.body.display_name]).toEqual([200, 'Minh Bo']);
  const stale = await change({ role: 'admin', etag: before.body.etag });
  expect([stale.status, stale.body.type]).toEqual([409, '/app/v1/problems/etag_mismatch']);
});

test('a fresh sign-in must be recent, and one of the account’s identities', async () => {
  // Shorter than the nonce's and the ID token's lifetimes, so that only this rule refuses.
  const recent = 60;
  expect(recent).toBeLessThan(Math.min(SETTINGS.nonce_lifetime, SETTINGS.id_token_lifetime));
  const { signIn, send, createHome, fresh, later } = setUp({ recent_sign_in: recent });
  const linh = await signIn('Linh');
  const minh = await signIn('Minh');
  const { body: home } = await createHome(linh.access);
  const remove = (idToken: string) =>
    send('POST', `/app/v1/homes/${home.id}:delete`, {
      token: linh.access,
      json: { id_token: idToken },
    });
  const someoneElse = await remove(await fresh(minh.person));
  expect(someoneElse.body.type).toBe('/app/v1/problems/recent_sign_in_required');
  const old = await fresh(linh.person);
  later(recent + 1);
  expect((await remove(old)).body.type).toBe('/app/v1/problems/recent_sign_in_required');
  expect((await remove(await fresh(linh.person))).status).toBe(204);
});

test('linking checks a fresh sign-in with one of the account’s identities first (the app API 1.16)', async () => {
  const { cloud, nonce, signIn, send, fresh } = setUp();
  const linh = await signIn('Linh');
  const minh = await signIn('Minh');
  const link = (json: Body) =>
    send('POST', '/app/v1/account/identities', { token: linh.access, json });
  const apple = { subject: '000000.linh.0000', email: 'x7q2k9@privaterelay.appleid.com' };
  const first = cloud.signInWith('apple', apple, await nonce());
  const code = first.authorizationCode!;
  // Without the account's own sign-in, and with another account's, before Apple's is read.
  expect((await link({ id_token: first.idToken, authorization_code: code })).status).toBe(400);
  const theirs = await link({
    id_token: first.idToken,
    authorization_code: code,
    account_id_token: await fresh(minh.person),
  });
  expect(theirs.body.type).toBe('/app/v1/problems/recent_sign_in_required');
  // Apple's needs its code, while the account's own sign-in needs none.
  const codeless = await link({
    id_token: first.idToken,
    account_id_token: await fresh(linh.person),
  });
  expect([codeless.status, codeless.body.type]).toEqual([403, 'about:blank']);
  const linked = await link({
    id_token: first.idToken,
    authorization_code: code,
    account_id_token: await fresh(linh.person),
  });
  expect([linked.status, linked.body.provider]).toEqual([201, 'apple']);
  const again = cloud.signInWith('apple', apple, await nonce());
  const twice = await link({
    id_token: again.idToken,
    authorization_code: again.authorizationCode!,
    account_id_token: await fresh(linh.person),
  });
  expect(twice.body.type).toBe('/app/v1/problems/identity_linked');
  const taken = await link({
    id_token: await fresh(minh.person),
    account_id_token: await fresh(linh.person),
  });
  expect(taken.body.type).toBe('/app/v1/problems/identity_taken');
});

test('removing needs a fresh sign-in with an identity that stays, read after the last one is refused', async () => {
  const { cloud, nonce, signIn, send, fresh } = setUp();
  const linh = await signIn('Linh');
  const apple = { subject: '000000.linh.0000', email: 'x7q2k9@privaterelay.appleid.com' };
  const appleSignIn = async () => cloud.signInWith('apple', apple, await nonce()).idToken;
  const added = cloud.signInWith('apple', apple, await nonce());
  await send('POST', '/app/v1/account/identities', {
    token: linh.access,
    json: {
      id_token: added.idToken,
      authorization_code: added.authorizationCode!,
      account_id_token: await fresh(linh.person),
    },
  });
  const remove = (id: string, json: Body) =>
    send('POST', `/app/v1/account/identities/${id}:delete`, { token: linh.access, json });
  const { body: account } = await send('GET', '/app/v1/account', { token: linh.access });
  const [google, apples] = (account.identities as Body[]).map((each) => each.id as string);
  expect((await remove(google, {})).status).toBe(400);
  const unknown = await remove('01a1a06c-1400-7ffd-b448-26955bb4d510', {
    id_token: await fresh(linh.person),
  });
  expect(unknown.status).toBe(404);
  // The identity removed does not count, and Apple's that stays needs no code.
  const itself = await remove(google, { id_token: await fresh(linh.person) });
  expect(itself.body.type).toBe('/app/v1/problems/recent_sign_in_required');
  expect((await remove(google, { id_token: await appleSignIn() })).status).toBe(204);
  const last = await remove(apples, { id_token: 'not-a-token' });
  expect(last.body.type).toBe('/app/v1/problems/last_identity');
  const { body: after } = await send('GET', '/app/v1/account', { token: linh.access });
  expect((after.identities as Body[]).map((each) => each.provider)).toEqual(['apple']);
  // 1.15's DELETE is no longer served.
  const target = `/app/v1/account/identities/${apples}`;
  expect((await send('DELETE', target, { token: linh.access })).status).toBe(404);
});

test('ending the other sessions keeps only the one that asks, and the other accounts’', async () => {
  const { signIn, send, refresh } = setUp();
  const phone = await signIn('Linh');
  const tablet = await signIn('Linh');
  const minh = await signIn('Minh');
  const endOthers = () =>
    send('POST', '/app/v1/account/sessions:deleteOthers', { token: phone.access });
  expect((await endOthers()).status).toBe(204);
  const status = async (token: string) => (await send('GET', '/app/v1/account', { token })).status;
  expect([
    await status(phone.access),
    await status(tablet.access),
    await status(minh.access),
  ]).toEqual([200, 401, 200]);
  expect((await refresh(tablet.refresh)).body.error).toBe('invalid_grant');
  // Also when there is none.
  expect((await endOthers()).status).toBe(204);
  expect(await status(phone.access)).toBe(200);
});

test('deleting an account takes its homes and its places, or nothing when it cannot', async () => {
  const { signIn, send, createHome, fresh } = setUp();
  const linh = await signIn('Linh');
  const minh = await signIn('Minh');
  const { body: alone } = await createHome(linh.access, { ...HOME, name: 'Nhà riêng' });
  const { body: shared } = await createHome(minh.access, { ...HOME, name: 'Nhà Minh' });
  const { body: invitation } = await send('POST', `/app/v1/homes/${shared.id}/invitations`, {
    token: minh.access,
  });
  await send('POST', '/app/v1/invitations:accept', {
    token: linh.access,
    json: { code: invitation.code },
  });
  const { body: owned } = await createHome(linh.access, { ...HOME, name: 'Nhà chung' });
  const { body: back } = await send('POST', `/app/v1/homes/${owned.id}/invitations`, {
    token: linh.access,
  });
  await send('POST', '/app/v1/invitations:accept', {
    token: minh.access,
    json: { code: back.code },
  });
  const deletion = async () =>
    send('POST', '/app/v1/account:delete', {
      token: linh.access,
      json: { id_token: await fresh(linh.person) },
    });
  const stopped = await deletion();
  expect(stopped.body.type).toBe('/app/v1/problems/owns_home_with_members');
  const people = await send('GET', `/app/v1/homes/${shared.id}/members`, { token: minh.access });
  expect((people.body.members as Body[]).map((member) => member.display_name)).toEqual([
    'Minh',
    'Linh',
  ]);
  expect((await send('GET', `/app/v1/homes/${alone.id}`, { token: linh.access })).status).toBe(200);
  const minhs = (await send('GET', `/app/v1/homes/${owned.id}/members`, { token: minh.access }))
    .body;
  const minhInOwned = (minhs.members as Body[]).find((member) => member.display_name === 'Minh')!;
  await send('DELETE', `/app/v1/homes/${owned.id}/members/${minhInOwned.id}`, {
    token: minh.access,
  });
  expect((await deletion()).status).toBe(204);
  expect((await send('GET', '/app/v1/account', { token: linh.access })).status).toBe(401);
  const left = await send('GET', `/app/v1/homes/${shared.id}/members`, { token: minh.access });
  expect((left.body.members as Body[]).map((member) => member.display_name)).toEqual(['Minh']);
  expect((await send('GET', '/app/v1/homes', { token: minh.access })).body.homes).toHaveLength(1);
});
