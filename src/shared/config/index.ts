// SPDX-License-Identifier: MIT
// What the app reads of its settings while it runs (docs/architecture.md, Configuration).
import Constants from 'expo-constants';

import type { CloudSettings } from '@/src/shared/cloud';

/** How people sign in (config/base.toml, [sign_in]). */
export interface SignInSettings {
  /** The providers the sign-in screen offers, in its order. */
  providers: 'development'[];
}

/** The session of the person signed in (config/base.toml, [session]). */
export interface SessionSettings {
  /** Seconds before its access token expires when the session refreshes it. */
  refresh_margin: number;
  /** Seconds that a revocation waits at most after its first failed attempt: then twice as long
   *  after each, up to `revoke_max`. */
  revoke_first: number;
  /** Seconds that a revocation waits at most between two attempts. */
  revoke_max: number;
}

/** The query cache of what the cloud answers (config/base.toml, [queries]). */
export interface QueriesSettings {
  /** How many times a read is tried again after no answer, or a cloud that cannot serve. */
  retries: number;
  /** Seconds that what a read brought stays fresh. */
  stale_time: number;
}

/** The strip that says that the phone is offline (config/base.toml, [offline_notice]). */
export interface OfflineNoticeSettings {
  /** Seconds that the phone says it has no network, without a break, before the strip shows. */
  delay: number;
  /** Seconds that the strip says that the phone is back online, before it leaves. */
  back_online: number;
}

/** How the app runs a device's set-up (config/base.toml, [setup]). */
export interface SetupSettings {
  /** Seconds the app waits for each of a device's answers. */
  answer_timeout: number;
  /** The radio that finds devices in set-up: the phone's, or one simulated in memory. */
  radio: 'bluetooth' | 'simulated';
  /** Seconds the app listens for devices in set-up before it connects to them. */
  scan_time: number;
  /** Seconds the app gives a device it heard to connect and turn on its indications. */
  connect_timeout: number;
  /** Seconds the app waits for a device to confirm a write, before it ends the link: the way out
   * of a write that the phone's stack never calls back on. */
  write_timeout: number;
  /** Seconds the app asks again while a device does not know whether it reaches the Internet. */
  internet_wait: number;
  /** Seconds between those questions. */
  recheck: number;
  /** Seconds between reads of a device just added, until it is online. */
  online_poll: number;
  /** Seconds after which the app says that a device just added has not come online. */
  online_timeout: number;
  simulated: SimulatedSetupSettings;
}

/** The simulated radio's devices in set-up (config/base.toml, [setup.simulated]). */
export interface SimulatedSetupSettings {
  /** How many devices are in set-up. */
  devices: number;
  /** The failed attempts with a code after which a device closes set-up. */
  attempts: number;
  /** Seconds that each step of their installs takes. */
  update_step: number;
  /** The cloud link's `reconnect_max` of theirs, in seconds: the longest wait between their
   *  attempts to reach their server; held, they ask again within it. */
  reconnect_max: number;
  /** Seconds that their screens say that they connect after set-up, until their server accepts
   *  them: more than `reconnect_max`. */
  bind_timeout: number;
  /** The release notes of the updates that the studio publishes. */
  release_notes: string;
  /** The networks they see. */
  networks: {
    ssid: string;
    security: 'open' | 'wpa2' | 'wpa3' | 'other';
    signal: number;
    password?: string;
    hidden?: boolean;
  }[];
}

/** How the app shows a home's devices (config/base.toml, [devices]). */
export interface DevicesSettings {
  /** Seconds between reads of a device whose page shows it updating, or required to update. */
  update_poll: number;
  /**
   * Seconds that a device's page reads it again after a request whose outcome it may report
   * later: a channel change, or a request that it did not answer in time.
   */
  follow_after_request: number;
  /** Seconds that a device's page reads it again after someone confirmed it while the cloud held
   *  it, until it is online. */
  follow_after_confirm: number;
}

/** The settings app.config.ts puts in Expo's `extra`, from config/. */
export interface RuntimeSettings {
  /** Whether the studio can be opened (ADR-0003): in the development app only. */
  studio: boolean;
  sign_in: SignInSettings;
  session: SessionSettings;
  queries: QueriesSettings;
  offline_notice: OfflineNoticeSettings;
  setup: SetupSettings;
  devices: DevicesSettings;
  /** How the app reaches ai-cloud (ADR-0004). */
  cloud: CloudSettings;
}

/** The app's settings, as built into it. */
export function runtimeSettings(): RuntimeSettings {
  const settings = Constants.expoConfig?.extra?.settings;
  if (typeof settings?.studio !== 'boolean' || typeof settings?.cloud?.address !== 'string') {
    throw new Error('the app was built without its settings: see app.config.ts');
  }
  return settings;
}
