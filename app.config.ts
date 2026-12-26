// SPDX-License-Identifier: MIT
// The app's configuration (docs/architecture.md, Configuration): config/base.toml, then the
// environment's file, then an optional, git-ignored config/local.toml, merged and checked
// against config/schema.json. Expo reads this file when it starts or builds the app, and
// cannot import TypeScript modules from it, so the loader lives here.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { join } from 'node:path';

import Ajv2020 from 'ajv/dist/2020';
import type { ConfigContext, ExpoConfig } from 'expo/config';
import {
  AndroidConfig,
  withAndroidManifest,
  withDangerousMod,
  type ConfigPlugin,
} from 'expo/config-plugins';
import { parse } from 'smol-toml';

export const ENVIRONMENT_VARIABLE = 'AI_APP_ENVIRONMENT';
// The cloud a build talks to, set on the machine that builds it (ADR-0004, decision 6).
export const CLOUD_ADDRESS_VARIABLE = 'AI_APP_CLOUD_ADDRESS';
// Beside it, the host of the links that open the app (ai-platform's ADR-0022, decision 5).
export const LINKS_HOST_VARIABLE = 'AI_APP_LINKS_HOST';

const CONFIG_DIR = join(__dirname, 'config');
const LOCALES_DIR = join(__dirname, 'locales');
/** The catalogs' source language, which has every message: the catalog's `SOURCE` (ADR-0002). */
export const SOURCE_LANGUAGE = 'en';
// The design system's colours (ADR-0003), which the splash screen shares with the app.
const PALETTE = join(__dirname, 'src', 'shared', 'design', 'palette.json');
// The paths of the links that the cloud gives (the app API 1.16, Invitations), which the app
// shares with the links that a build claims: src/shared/cloud/links.ts.
const LINKS = join(__dirname, 'src', 'shared', 'cloud', 'links.json');

/**
 * The most seconds that the cloud waits for a device's answer to an update request that it
 * relays, before it answers `504`: a limit of the app API, which the settings keep to
 * (platform/protocols/app/README.md, Limits, since 1.13).
 */
export const DEVICE_ANSWER_TIMEOUT = 10;

/**
 * The most seconds that a device in set-up takes to answer a message of the app, from reading it:
 * `join_timeout`'s limit, which a join undone fits in too, and which the app waits longer than
 * (platform/protocols/setup/README.md, Limits, since 2.4).
 */
export const JOIN_TIMEOUT = 60;

/**
 * The most failed attempts with a code after which a device closes set-up: `attempts`'s limit,
 * which the simulated devices keep to (platform/protocols/setup/README.md, Limits, since 2.5).
 */
export const SETUP_ATTEMPTS = 20;

/**
 * The most requests that the cloud relays to a device, whoever asks: in any span of time, no more
 * than `DEVICE_RELAY_AT_ONCE`, and `DEVICE_RELAY_HOURLY` more for each hour of the span
 * (`device_relay_rate`'s limit, platform/protocols/app/README.md, Limits, since 1.22), which the
 * simulated cloud's rate keeps to.
 */
export const DEVICE_RELAY_AT_ONCE = 30;
export const DEVICE_RELAY_HOURLY = 100;

const SECONDS_IN_AN_HOUR = 3600;

type Table = { [key: string]: unknown };

export interface Settings {
  app: {
    name: string;
    slug: string;
    scheme: string;
    android_package: string;
    ios_bundle_identifier: string;
    claims_links: boolean;
  };
  studio: { enabled: boolean };
  sign_in: { providers: string[] };
  session: { refresh_margin: number; revoke_first: number; revoke_max: number };
  queries: { retries: number; stale_time: number };
  offline_notice: { delay: number; back_online: number };
  setup: {
    answer_timeout: number;
    simulated: { attempts: number; reconnect_max: number; bind_timeout: number };
  };
  devices: { update_poll: number; follow_after_request: number; follow_after_confirm: number };
  cloud: {
    address: string;
    links_host: string;
    plain_http: boolean;
    client_id: string;
    timeout: number;
    retries: number;
    retry_delay: number;
    page_size: number;
    answer_limit: number;
    simulated: {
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
      id_token_lifetime: number;
      server: string;
      pages: string;
      challenge_lifetime: number;
      devices_per_home: number;
      device_answer_timeout: number;
      drop_in_service: boolean;
      media: string;
      drop_in_retention: number;
      nonce_rate: { limit: number; period: number };
      invitation_rate: { limit: number; period: number };
      challenge_rate: { limit: number; period: number };
      relay_rate: { limit: number; period: number };
      device_relay_rate: { limit: number; period: number };
    };
  };
}

/** What the app reads of its settings while it runs, in Expo's `extra` (src/shared/config). */
export function runtimeSettings(settings: Settings) {
  const { sign_in, session, queries, offline_notice, setup, devices, cloud } = settings;
  return {
    studio: settings.studio.enabled,
    sign_in,
    session,
    queries,
    offline_notice,
    setup,
    devices,
    cloud,
  };
}

/**
 * The settings of `environment`, from the files of `directory`, then the cloud's address and
 * its links' host from `variables` if they name them, checked.
 */
export function loadSettings(
  environment: string | undefined,
  directory = CONFIG_DIR,
  variables: Readonly<Record<string, string | undefined>> = {},
): Settings {
  if (!environment) {
    throw new Error(`${ENVIRONMENT_VARIABLE} is not set: name an environment (see .env.example)`);
  }
  const available = readdirSync(join(directory, 'environments'))
    .filter((name) => name.endsWith('.toml'))
    .map((name) => name.slice(0, -'.toml'.length))
    .sort();
  if (!available.includes(environment)) {
    const names = available.join(', ') || 'none';
    throw new Error(`unknown environment '${environment}' (available: ${names})`);
  }
  let settings = read(join(directory, 'base.toml'));
  settings = merge(settings, read(join(directory, 'environments', `${environment}.toml`)));
  const local = join(directory, 'local.toml');
  if (existsSync(local)) {
    settings = merge(settings, read(local));
  }
  const address = variables[CLOUD_ADDRESS_VARIABLE];
  if (address) {
    settings = merge(settings, { cloud: { address } });
  }
  const linksHost = variables[LINKS_HOST_VARIABLE];
  if (linksHost) {
    settings = merge(settings, { cloud: { links_host: linksHost } });
  }
  const schema = JSON.parse(readFileSync(join(directory, 'schema.json'), 'utf8'));
  const validate = new Ajv2020({ allErrors: true }).compile<Settings>(schema);
  if (!validate(settings)) {
    // Each problem names where it is, never the value.
    const problems = (validate.errors ?? []).map((error) => {
      const where = error.instancePath || '/';
      const extra = error.params.additionalProperty;
      return `${where} ${error.message}${extra ? ` (${extra})` : ''}`;
    });
    throw new Error(`configuration: ${problems.join('; ')}`);
  }
  if (settings.cloud.address.startsWith('http://') && !settings.cloud.plain_http) {
    throw new Error(
      'configuration: /cloud/address is http://, which only cloud.plain_http allows, to a ' +
        "developer's own machine (SEC-1)",
    );
  }
  // Android and Apple read the files that a host's links need over HTTPS alone (ai-platform's
  // ADR-0022, Context): a build that claims a host talks to a cloud there.
  if (settings.cloud.links_host && !settings.cloud.address.startsWith('https://')) {
    throw new Error(
      "configuration: /cloud/links_host is set, which needs a real cloud's https:// address",
    );
  }
  // The host's files name the release alone, so that another app claims no host (decision 5).
  if (settings.cloud.links_host && !settings.app.claims_links) {
    throw new Error(
      'configuration: /cloud/links_host is set, but app.claims_links keeps this app from ' +
        "claiming a host, which only the app that the host's files name may",
    );
  }
  // The app API's limit on the cloud's wait for a device (Limits): a device's page follows a
  // request at least as long as any cloud waits, the app waits longer than that for the cloud's
  // answer, and the simulated cloud waits no longer (Updating a device).
  const limit = "the app API's device_answer_timeout (1.13, Limits)";
  if (settings.devices.follow_after_request < DEVICE_ANSWER_TIMEOUT) {
    throw new Error(`configuration: /devices/follow_after_request must be at least ${limit}`);
  }
  if (settings.cloud.timeout <= DEVICE_ANSWER_TIMEOUT) {
    throw new Error(`configuration: /cloud/timeout must be more than ${limit}`);
  }
  if (settings.cloud.simulated.device_answer_timeout > DEVICE_ANSWER_TIMEOUT) {
    throw new Error(
      `configuration: /cloud/simulated/device_answer_timeout must be at most ${limit}`,
    );
  }
  // Set-up's limit on a device's answer (Limits): the app waits longer, so that an answer that
  // comes in time reaches it (How the app runs it, How long the app waits).
  if (settings.setup.answer_timeout <= JOIN_TIMEOUT) {
    throw new Error(
      "configuration: /setup/answer_timeout must be more than set-up's join_timeout (2.4, Limits)",
    );
  }
  // Set-up's limit on the failed attempts that a device allows (Limits): the simulated devices
  // allow no more, so that the app API's bound on the codes tried holds for them too.
  if (settings.setup.simulated.attempts > SETUP_ATTEMPTS) {
    throw new Error(
      "configuration: /setup/simulated/attempts must be at most set-up's attempts (2.5, Limits)",
    );
  }
  // A device held asks again within its reconnect_max (the cloud link 3.17, Held for its home):
  // a device's page follows a confirmation longer than a simulated device waits, so that it sees
  // the device come online (the app API 1.21, Confirming a held device).
  if (settings.devices.follow_after_confirm <= settings.setup.simulated.reconnect_max) {
    throw new Error(
      'configuration: /devices/follow_after_confirm must be more than ' +
        '/setup/simulated/reconnect_max, the longest that a simulated device held waits',
    );
  }
  // A simulated device says that it connects after set-up for longer than it waits to ask its
  // server again, or its screen could say that its home holds it before a set-up of that home has
  // reached the server, as the robot's bind_timeout and reconnect_max (ai-robot ADR-0037,
  // decision 7).
  if (settings.setup.simulated.bind_timeout <= settings.setup.simulated.reconnect_max) {
    throw new Error(
      'configuration: /setup/simulated/bind_timeout must be more than ' +
        '/setup/simulated/reconnect_max, the longest that a simulated device waits to ask again',
    );
  }
  // The app API's limit on the requests relayed to a device (Limits): a rate takes `limit` at
  // once, then `limit` in each `period`, so that a span of T seconds takes `limit` + T x `limit`
  // / `period` at most, which the limit bounds at once and for each hour.
  const relayed = settings.cloud.simulated.device_relay_rate;
  const relayLimit = "the app API's device_relay_rate (1.22, Limits)";
  if (relayed.limit > DEVICE_RELAY_AT_ONCE) {
    throw new Error(
      `configuration: /cloud/simulated/device_relay_rate takes at most ${relayLimit} at once`,
    );
  }
  if (relayed.limit * SECONDS_IN_AN_HOUR > DEVICE_RELAY_HOURLY * relayed.period) {
    throw new Error(
      `configuration: /cloud/simulated/device_relay_rate takes at most ${relayLimit} an hour`,
    );
  }
  return settings;
}

/** `base` with `override` on top: tables merge key by key, any other value is replaced. */
export function merge(base: Table, override: Table): Table {
  const merged: Table = { ...base };
  for (const [key, value] of Object.entries(override)) {
    const current = merged[key];
    merged[key] = isTable(current) && isTable(value) ? merge(current, value) : value;
  }
  return merged;
}

function isTable(value: unknown): value is Table {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function read(path: string): Table {
  let table: Table;
  try {
    table = parse(readFileSync(path, 'utf8')) as Table;
  } catch (error) {
    throw new Error(`${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
  return ordinary(table) as Table;
}

/**
 * `value`, with each of its tables an ordinary object. smol-toml makes them without a
 * prototype, and Expo's reading of the configuration calls their `hasOwnProperty`.
 */
function ordinary(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(ordinary);
  }
  if (isTable(value) && Object.getPrototypeOf(value) === null) {
    return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, ordinary(each)]));
  }
  return value;
}

/** The languages the app has catalogs for, from locales/: the system offers them to people. */
export function catalogLanguages(directory = LOCALES_DIR): string[] {
  return readdirSync(directory)
    .filter((name) => name.endsWith('.json'))
    .map((name) => name.slice(0, -'.json'.length))
    .sort();
}

/**
 * The catalogs' messages that the phone's own system shows, by the key that the platform reads
 * them under: what iOS asks before the camera or the microphone opens. They are plain text, which
 * the catalogs' tests keep free of MF2's syntax, since the system shows them as they are written.
 */
export const NATIVE_MESSAGES = {
  NSCameraUsageDescription: 'native.camera',
  NSBluetoothAlwaysUsageDescription: 'native.bluetooth',
  NSLocalNetworkUsageDescription: 'native.local_network',
  NSFaceIDUsageDescription: 'native.face_id',
  NSMicrophoneUsageDescription: 'native.microphone',
} as const;

type NativeKey = keyof typeof NATIVE_MESSAGES;

/** Those of the native messages a build asks, in each catalog's language that has them. */
export function nativeLocales(
  keys: readonly NativeKey[],
  directory = LOCALES_DIR,
): Record<string, { ios: Table }> {
  const locales: Record<string, { ios: Table }> = {};
  for (const language of catalogLanguages(directory)) {
    const messages: Table = JSON.parse(readFileSync(join(directory, `${language}.json`), 'utf8'));
    const ios = Object.fromEntries(
      keys
        .filter((key) => typeof messages[NATIVE_MESSAGES[key]] === 'string')
        .map((key) => [key, messages[NATIVE_MESSAGES[key]]]),
    );
    if (Object.keys(ios).length > 0) locales[language] = { ios };
  }
  return locales;
}

/**
 * What a build that claims `host` adds to each platform, so that an invitation's link there,
 * https://<host>/join#<code>, opens the app without a page (ai-platform's ADR-0022, decisions 3
 * and 5): Android's intent filter, verified, for that path alone, and iOS's associated domain.
 * Expo's guides to Android App Links and iOS Universal Links write them so (read 2026-12-23).
 */
export function appLinks(host: string) {
  const { join: path } = JSON.parse(readFileSync(LINKS, 'utf8')) as { join: string };
  return {
    android: {
      intentFilters: [
        {
          action: 'VIEW',
          autoVerify: true,
          data: [{ scheme: 'https', host, path }],
          category: ['BROWSABLE', 'DEFAULT'],
        },
      ],
    },
    ios: { associatedDomains: [`applinks:${host}`] },
  };
}

/**
 * The host that a build reaches without TLS: its cloud's, when the address is http://, which
 * `loadSettings` allows only to a developer's own machine (SEC-1). It is written as both
 * platforms match it: lowercase, without a port, and an IPv6 address without its brackets, as
 * OkHttp gives it to Android's network security policy.
 */
export function cleartextHost(settings: Settings): string | undefined {
  const { address } = settings.cloud;
  if (!address.startsWith('http://')) return undefined;
  const { hostname } = new URL(address);
  return hostname.startsWith('[') ? hostname.slice(1, -1) : hostname;
}

/**
 * iOS's side of SEC-1, for a build that reaches a developer's own cloud over http://: an
 * exception of App Transport Security for the host by its name, never its subdomains, or local
 * networking for an IP address, which iOS takes as an exception only from iOS 17. The
 * template's own setting, which this replaces, is the same without the exception.
 */
export function appTransportSecurity(host: string): Table {
  const exception = { [host]: { NSExceptionAllowsInsecureHTTPLoads: true } };
  return {
    NSAllowsArbitraryLoads: false,
    NSAllowsLocalNetworking: true,
    ...(isIP(host) === 0 && { NSExceptionDomains: exception }),
  };
}

// Android's network security configuration: a resource of the app's, in each build type's
// sources, which the manifest names.
const NETWORK_SECURITY = 'network_security_config';

/**
 * What a release build may reach without TLS on Android: nothing, or a developer's own cloud
 * by the host its address names, never that host's subdomains (SEC-1). Android refuses plain
 * HTTP by default only from Android 9, and the app runs from Android 7, so the file says it.
 */
export function networkSecurityConfig(host?: string): string {
  const exception = host
    ? '  <domain-config cleartextTrafficPermitted="true">\n' +
      `    <domain includeSubdomains="false">${host}</domain>\n` +
      '  </domain-config>\n'
    : '';
  return (
    '<?xml version="1.0" encoding="utf-8"?>\n<network-security-config>\n' +
    `  <base-config cleartextTrafficPermitted="false" />\n${exception}</network-security-config>\n`
  );
}

// A debug build reaches its development server over plain HTTP, as React Native's template has
// it: those of the template's build types whose manifest allows it keep it in their own file,
// since Android 7 and later ignore `usesCleartextTraffic` once a configuration is named.
const DEVELOPMENT_SERVER =
  '<?xml version="1.0" encoding="utf-8"?>\n<network-security-config>\n' +
  '  <base-config cleartextTrafficPermitted="true" />\n</network-security-config>\n';
const OPEN_TO_CLEARTEXT = /android:usesCleartextTraffic="true"/;

/** Android's side of SEC-1: the configuration above, named by the manifest, in every build. */
export const withNetworkSecurity: ConfigPlugin<{ host?: string }> = (config, { host }) => {
  const named = withAndroidManifest(config, (each) => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(each.modResults);
    application.$['android:networkSecurityConfig'] = `@xml/${NETWORK_SECURITY}`;
    return each;
  });
  return withDangerousMod(named, [
    'android',
    (each) => {
      const sources = join(each.modRequest.platformProjectRoot, 'app', 'src');
      const write = (buildType: string, text: string) => {
        const directory = join(sources, buildType, 'res', 'xml');
        mkdirSync(directory, { recursive: true });
        writeFileSync(join(directory, `${NETWORK_SECURITY}.xml`), text);
      };
      write('main', networkSecurityConfig(host));
      for (const buildType of readdirSync(sources)) {
        const manifest = join(sources, buildType, 'AndroidManifest.xml');
        if (
          buildType !== 'main' &&
          existsSync(manifest) &&
          OPEN_TO_CLEARTEXT.test(readFileSync(manifest, 'utf8'))
        ) {
          write(buildType, DEVELOPMENT_SERVER);
        }
      }
      return each;
    },
  ]);
};

export default ({ config }: ConfigContext): ExpoConfig => {
  const settings = loadSettings(process.env[ENVIRONMENT_VARIABLE], CONFIG_DIR, process.env);
  const { app } = settings;
  const { version } = JSON.parse(readFileSync(join(__dirname, 'package.json'), 'utf8'));
  const { light, dark } = JSON.parse(readFileSync(PALETTE, 'utf8'));
  const languages = catalogLanguages();
  const host = cleartextHost(settings);
  // iOS asks why the app reaches the local network, as Apple asks of an app that does: a
  // build whose cloud is a developer's own machine.
  const asked = (Object.keys(NATIVE_MESSAGES) as NativeKey[]).filter(
    (key) => host !== undefined || key !== 'NSLocalNetworkUsageDescription',
  );
  const locales = nativeLocales(asked);
  const reason = (key: NativeKey): string => {
    const text = locales[SOURCE_LANGUAGE]?.ios[key];
    if (typeof text !== 'string') {
      throw new Error(`locales/${SOURCE_LANGUAGE}.json lacks ${NATIVE_MESSAGES[key]}`);
    }
    return text;
  };
  // A build with no links' host claims none, as the development app.
  const links = settings.cloud.links_host ? appLinks(settings.cloud.links_host) : undefined;
  const plainHttp = host && {
    NSAppTransportSecurity: appTransportSecurity(host),
    NSLocalNetworkUsageDescription: reason('NSLocalNetworkUsageDescription'),
  };
  const expo: ExpoConfig = {
    ...config,
    name: app.name,
    slug: app.slug,
    scheme: app.scheme,
    version,
    // The app follows the phone's light or dark appearance (ADR-0003).
    userInterfaceStyle: 'automatic',
    android: {
      package: app.android_package,
      ...links?.android,
      // What LiveKit's and WebRTC's manifests ask for and the app never uses, removed from the
      // merged manifest (Expo's guide to permissions, android.blockedPermissions), as CI checks on
      // the built app (scripts/android-permissions.mjs):
      // - to draw over other apps, which a call with sound alone never does (a debug build keeps
      //   it: Expo's template asks for it again in its debug manifest, out of this one's reach);
      // - a wake lock, which nothing takes: the call screen stays lit through expo-keep-awake's
      //   window flag, `FLAG_KEEP_SCREEN_ON`, which needs no permission;
      // - a foreground service, which only WebRTC's screen sharing starts, and the app shares no
      //   screen: it holds no call in the background (ADR-0012, decision 3).
      blockedPermissions: [
        'android.permission.SYSTEM_ALERT_WINDOW',
        'android.permission.WAKE_LOCK',
        'android.permission.FOREGROUND_SERVICE',
      ],
    },
    ios: {
      bundleIdentifier: app.ios_bundle_identifier,
      ...links?.ios,
      // What iOS shows of the app in the person's language, from `locales` (Expo's guide to
      // localization asks for both). A developer's own cloud over http:// is allowed (SEC-1).
      infoPlist: { CFBundleAllowMixedLocalizations: true, ...plainHttp },
    },
    locales,
    plugins: [
      'expo-router',
      'expo-status-bar',
      'expo-system-ui',
      [
        'expo-splash-screen',
        { backgroundColor: light.canvas, dark: { backgroundColor: dark.canvas } },
      ],
      ['expo-localization', { supportedLocales: { android: languages, ios: languages } }],
      // The session's refresh token: kept out of Android's backups, from which it could not be
      // decrypted. No read asks for Face ID, but its plugin writes iOS's reason for it, which the
      // phone's lock needs (below): it writes the same, since Expo runs the plugins' mods in
      // reverse, and the first that names a key writes it last.
      ['expo-secure-store', { faceIDPermission: reason('NSFaceIDUsageDescription') }],
      // The camera reads QR codes, and records nothing: it asks for no microphone on Android. On
      // iOS, its `false` would delete the microphone's reason, which a Drop In needs (below), so
      // it writes the same. iOS's reasons are English's, which each language's `locales` replaces.
      [
        'expo-camera',
        {
          cameraPermission: reason('NSCameraUsageDescription'),
          microphonePermission: reason('NSMicrophoneUsageDescription'),
          recordAudioAndroid: false,
        },
      ],
      // Bluetooth LE finds a device in set-up and talks to it, and never locates the phone: Android
      // 12 and later do not ask for its location (`neverForLocation`). A phone without Bluetooth LE
      // still installs the app, whose set-up says it is not supported.
      [
        'react-native-ble-manager',
        {
          neverForLocation: true,
          isBleRequired: false,
          bluetoothAlwaysPermission: reason('NSBluetoothAlwaysUsageDescription'),
        },
      ],
      // The phone's own lock before a sensitive action, as turning Drop In on (ADR-0025): Face ID
      // on an iPhone that has it, which iOS asks a reason for, and the passcode otherwise.
      ['expo-local-authentication', { faceIDPermission: reason('NSFaceIDUsageDescription') }],
      // A Drop In's sound, through LiveKit, as its Expo plugin's README sets it up: the audio
      // session for calls on Android (`audioType` `communication`, its default), and WebRTC's
      // permissions, among them the microphone, whose reason iOS asks (ADR-0012).
      '@livekit/react-native-expo-plugin',
      [
        '@config-plugins/react-native-webrtc',
        {
          cameraPermission: reason('NSCameraUsageDescription'),
          microphonePermission: reason('NSMicrophoneUsageDescription'),
        },
      ],
    ],
    extra: { ...config.extra, settings: runtimeSettings(settings) },
    experiments: { typedRoutes: true },
  };
  return withNetworkSecurity(expo, { host });
};
