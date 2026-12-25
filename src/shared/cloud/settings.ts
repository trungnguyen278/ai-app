// SPDX-License-Identifier: MIT
// How the app reaches ai-cloud: config/base.toml's [cloud] (ADR-0004, decision 6).

/** The address that runs the app API inside the app, in memory, instead of a cloud's. */
export const SIMULATED = 'simulated';

/** `limit` at once, then one every `period` / `limit` seconds: any span of T seconds takes
 *  `limit` + T x `limit` / `period` at most, as ai-cloud counts its rates (GCRA). */
export interface Rate {
  limit: number;
  period: number;
}

/** The simulated cloud's settings: ai-cloud's (the app API, Settings), and its pace. */
export interface SimulatedSettings {
  /** Seconds it takes to answer. */
  latency: number;
  nonce_lifetime: number;
  access_lifetime: number;
  refresh_idle: number;
  refresh_reuse: number;
  recent_sign_in: number;
  idempotency_retention: number;
  homes_per_account: number;
  members_per_home: number;
  invitation_lifetime: number;
  invitations_per_home: number;
  /** Seconds the simulated providers' ID tokens are valid. */
  id_token_lifetime: number;
  /** The address that devices use, which challenges give and registrations name. */
  server: string;
  /** The address of the cloud's public pages, which each invitation's join_url starts with. */
  pages: string;
  challenge_lifetime: number;
  devices_per_home: number;
  device_answer_timeout: number;
  /** The service's Drop In switch as the simulated cloud starts (the app API 1.17). */
  drop_in_service: boolean;
  /** The media server that the simulated Drop Ins' rooms are on, which their answers give. */
  media: string;
  /** Seconds the simulated cloud keeps the record of a Drop In after it began. */
  drop_in_retention: number;
  nonce_rate: Rate;
  invitation_rate: Rate;
  challenge_rate: Rate;
  /** The requests that one account has the cloud relay to devices (the app API 1.22). */
  relay_rate: Rate;
  /** The requests that the cloud relays to one device, whoever asks (the app API 1.22). */
  device_relay_rate: Rate;
}

/** How the app reaches the cloud; config/base.toml says what each setting is. */
export interface CloudSettings {
  /** `SIMULATED`, or a cloud's address. */
  address: string;
  plain_http: boolean;
  client_id: string;
  /** Seconds. */
  timeout: number;
  retries: number;
  /** Seconds. */
  retry_delay: number;
  page_size: number;
  /** Bytes. */
  answer_limit: number;
  simulated: SimulatedSettings;
}
