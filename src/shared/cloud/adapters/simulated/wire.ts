// SPDX-License-Identifier: MIT
// The simulated cloud's HTTP: what it reads of a request, and how it answers, as ai-cloud does
// (its routes/http.py and shared/problems.py): JSON, Problem Details and OAuth's errors.
import {
  checked,
  JsonError,
  ProtocolError,
  readJson,
  type AppBody,
  type AppDefinition,
} from '@/src/shared/protocols';

import { ABOUT_BLANK, PROBLEM_TYPES, type ProblemCode } from '../../errors';
import { formDecode, JSON_TYPE, mediaType, PROBLEM_TYPE, FORM_TYPE } from '../../http';
import type { CloudRequest, CloudResponse } from '../../transport';

/** What answers carrying tokens or personal data say to caches (RFC 6749, 5.1). */
const NO_STORE = { 'cache-control': 'no-store', pragma: 'no-cache' };

/** `value` as an answer's body: its JSON text, in UTF-8. */
function encoded(value: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(value));
}

/** The reason phrases of the statuses it answers (RFC 9110, 15; RFC 6585, 4). */
const PHRASES: Readonly<Record<number, string>> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  409: 'Conflict',
  412: 'Precondition Failed',
  413: 'Content Too Large',
  415: 'Unsupported Media Type',
  422: 'Unprocessable Content',
  429: 'Too Many Requests',
  502: 'Bad Gateway',
  504: 'Gateway Timeout',
};

/** The problems with a type of their own: their status and title, as ai-cloud gives them. */
const TYPED: Readonly<Record<ProblemCode, [number, string]>> = {
  owns_home_with_members: [409, 'Owns a home with members'],
  identity_taken: [409, 'Identity taken'],
  identity_linked: [409, 'Identity linked'],
  last_identity: [409, 'Last identity'],
  recent_sign_in_required: [403, 'Recent sign-in required'],
  role_required: [403, 'Role required'],
  owner_cannot_leave: [409, 'Owner cannot leave'],
  invitation_invalid: [404, 'Invitation invalid'],
  home_limit_reached: [409, 'Home limit reached'],
  member_limit_reached: [409, 'Member limit reached'],
  invitation_limit_reached: [409, 'Invitation limit reached'],
  registration_invalid: [400, 'Registration invalid'],
  device_taken: [409, 'Device taken'],
  device_limit_reached: [409, 'Device limit reached'],
  etag_mismatch: [409, 'Etag mismatch'],
  device_not_connected: [409, 'Device not connected'],
  device_unsupported: [409, 'Device unsupported'],
  update_unavailable: [409, 'Update unavailable'],
  update_in_progress: [409, 'Update in progress'],
  unknown_channel: [409, 'Unknown channel'],
  drop_in_unavailable: [409, 'Drop in unavailable'],
  drop_in_not_allowed: [409, 'Drop In not allowed'],
  device_busy: [409, 'Device busy'],
};

/** An answer, thrown from where a request is refused to where it is answered. */
export class Answered extends Error {
  constructor(readonly response: CloudResponse) {
    super(`answered ${response.status}`);
    this.name = 'Answered';
  }
}

/** A JSON answer. */
export function json(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): CloudResponse {
  return {
    status,
    headers: { 'content-type': JSON_TYPE, ...NO_STORE, ...headers },
    body: encoded(body),
  };
}

/** An answer with no body. */
export function empty(status: number): CloudResponse {
  return { status, headers: { ...NO_STORE }, body: new Uint8Array() };
}

/** A problem whose status says it all: `about:blank`. */
export function problem(
  status: number,
  detail: string,
  headers: Record<string, string> = {},
): Answered {
  return new Answered({
    status,
    headers: { 'content-type': PROBLEM_TYPE, ...headers },
    body: encoded({ type: ABOUT_BLANK, title: PHRASES[status], status, detail }),
  });
}

/** A problem the app acts on, with a type of its own (the app API, Errors). */
export function typed(code: ProblemCode, detail: string): Answered {
  const [status, title] = TYPED[code];
  return new Answered({
    status,
    headers: { 'content-type': PROBLEM_TYPE },
    body: encoded({ type: PROBLEM_TYPES + code, title, status, detail }),
  });
}

/** An OAuth endpoint's error (RFC 6749, 5.2). */
export function oauthError(error: string, description: string, status = 400): Answered {
  return new Answered(json({ error, error_description: description }, status));
}

/** A request without an access token that works (RFC 6750, 3). */
export function unauthenticated(detail: string): Answered {
  return problem(401, detail, { 'www-authenticate': 'Bearer error="invalid_token"' });
}

/** A request to the simulated cloud, read. */
export class Incoming {
  readonly method: string;
  readonly path: string;
  readonly query: Map<string, string>;

  constructor(private readonly request: CloudRequest) {
    this.method = request.method;
    const mark = request.target.indexOf('?');
    this.path = mark < 0 ? request.target : request.target.slice(0, mark);
    this.query = new Map(mark < 0 ? [] : (formDecode(request.target.slice(mark + 1)) ?? []));
  }

  header(name: string): string | undefined {
    return this.request.headers[name];
  }

  get raw(): string {
    return this.request.body ?? '';
  }

  /** The JSON body, as `definition` describes it: 415, or 400, if it is not one. */
  json<K extends AppDefinition>(definition: K): AppBody<K> {
    if (mediaType(this.header('content-type')) !== JSON_TYPE) {
      throw problem(415, `the body must be ${JSON_TYPE}`);
    }
    // A body that the cloud cannot hold is refused as one that it cannot read (ADR-0014).
    let body: unknown;
    try {
      body = readJson(this.raw);
    } catch (error) {
      if (!(error instanceof JsonError)) throw error;
      throw problem(400, `the body ${error.message}`);
    }
    try {
      return checked(definition, body);
    } catch (error) {
      if (error instanceof ProtocolError) throw problem(400, error.message);
      throw error;
    }
  }

  /**
   * The form fields of an OAuth endpoint: a field without a value counts as absent, and none
   * may come twice (RFC 6749, 3.1 and 3.2).
   */
  form(): Record<string, string> {
    if (mediaType(this.header('content-type')) !== FORM_TYPE) {
      throw oauthError('invalid_request', `the body must be ${FORM_TYPE}`);
    }
    const fields = formDecode(this.raw);
    if (fields === null) {
      throw oauthError('invalid_request', 'the body is not a form');
    }
    const form: Record<string, string> = {};
    const seen = new Set<string>();
    for (const [name, value] of fields) {
      if (seen.has(name)) throw oauthError('invalid_request', `${name} is repeated`);
      seen.add(name);
      if (value !== '') form[name] = value;
    }
    return form;
  }
}

/** `form`, as `definition` describes it: `invalid_request` if it is not one. */
export function checkedForm<K extends AppDefinition>(definition: K, form: unknown): AppBody<K> {
  try {
    return checked(definition, form);
  } catch (error) {
    if (error instanceof ProtocolError) throw oauthError('invalid_request', error.message);
    throw error;
  }
}
