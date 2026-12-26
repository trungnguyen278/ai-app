// SPDX-License-Identifier: MIT
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { getConfig, type ConfigContext } from 'expo/config';
import { compileModsAsync, type AndroidConfig } from 'expo/config-plugins';
import { getPrebuildConfigAsync } from '@expo/prebuild-config';

import appConfig, {
  appTransportSecurity,
  catalogLanguages,
  cleartextHost,
  appLinks,
  CLOUD_ADDRESS_VARIABLE,
  ENVIRONMENT_VARIABLE,
  LINKS_HOST_VARIABLE,
  loadSettings,
  merge,
  networkSecurityConfig,
  runtimeSettings,
  SOURCE_LANGUAGE,
} from '@/app.config';
import { CATALOGS, SOURCE } from '@/src/shared/catalog';
import { JOIN_PATH } from '@/src/shared/cloud/links';
import { PALETTE } from '@/src/shared/design';
import { accepts } from '@/src/shared/protocols';

const CONFIG = join(__dirname, '..', 'config');

let directory: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'config-'));
  cpSync(CONFIG, directory, { recursive: true });
});

afterEach(() => rmSync(directory, { recursive: true, force: true }));

test('every environment is complete', () => {
  for (const environment of ['development', 'production']) {
    expect(loadSettings(environment).app.slug).toBe('ai-app');
  }
});

test('the environment is base, then its file, then local.toml', () => {
  expect(loadSettings('production', directory).app.android_package).toBe('vn.io.orbitai.app');
  expect(loadSettings('development', directory).app.android_package).toBe('vn.io.orbitai.app.dev');
  writeFileSync(join(directory, 'local.toml'), '[app]\nname = "Mine"\n');
  expect(loadSettings('development', directory).app).toMatchObject({
    name: 'Mine',
    android_package: 'vn.io.orbitai.app.dev',
  });
});

test("each app's scheme is its identifiers, so that two apps on a phone never share one (ai-platform's ADR-0022, decision 4)", () => {
  const schemes = ['development', 'production'].map((environment) => {
    const { app } = loadSettings(environment);
    expect(app.android_package).toBe(app.scheme);
    expect(app.ios_bundle_identifier).toBe(app.scheme);
    return app.scheme;
  });
  expect(schemes).toEqual(['vn.io.orbitai.app.dev', 'vn.io.orbitai.app']);
});

test('the environment is required and must exist', () => {
  expect(() => loadSettings(undefined, directory)).toThrow(ENVIRONMENT_VARIABLE);
  expect(() => loadSettings('', directory)).toThrow(ENVIRONMENT_VARIABLE);
  expect(() => loadSettings('staging', directory)).toThrow(
    "unknown environment 'staging' (available: development, production)",
  );
});

test.each([
  ['a missing value', '[app]\nscheme = "x"\n', 'base.toml', "must have required property 'name'"],
  [
    'an unknown key',
    '[app]\nnmae = "x"\n',
    'local.toml',
    '/app must NOT have additional properties (nmae)',
  ],
  ['a wrong type', '[app]\nname = 3\n', 'local.toml', '/app/name must be string'],
  [
    'a bad identifier',
    '[app]\nandroid_package = "1x"\n',
    'local.toml',
    '/app/android_package must match',
  ],
  ['malformed TOML', '[app\n', 'local.toml', 'local.toml'],
])('%s stops the build, named', (_, text, file, problem) => {
  writeFileSync(join(directory, file), text);
  expect(() => loadSettings('production', directory)).toThrow(problem);
});

describe("the settings keep to the app API's device_answer_timeout, 10 s at most (1.13, Limits)", () => {
  // The limit's value is written here as the app API writes it, so that a wrong constant fails.
  const LIMIT = "the app API's device_answer_timeout (1.13, Limits)";

  /**
   * The simulated cloud's wait in the cases about another setting: below the limit, so that a
   * bound held to that wait instead of the limit fails (one thing varies, the rest held apart).
   */
  const SIMULATED_WAIT = 3;

  /** The settings with `setting` of `[table]` at `value`, on top of every other one as it is. */
  function withSetting(table: string, setting: string, value: number) {
    const simulated =
      table === 'cloud.simulated'
        ? ''
        : `[cloud.simulated]\ndevice_answer_timeout = ${SIMULATED_WAIT}\n`;
    writeFileSync(join(directory, 'local.toml'), `[${table}]\n${setting} = ${value}\n${simulated}`);
    return () => loadSettings('production', directory);
  }

  test.each([
    [
      'a page that follows a request less long than a cloud may wait',
      ['devices', 'follow_after_request', 9.999],
      `/devices/follow_after_request must be at least ${LIMIT}`,
    ],
    [
      'an app that waits for the cloud no longer than the cloud may wait for the device',
      ['cloud', 'timeout', 10],
      `/cloud/timeout must be more than ${LIMIT}`,
    ],
    [
      'a simulated cloud that waits longer than the limit',
      ['cloud.simulated', 'device_answer_timeout', 11],
      `/cloud/simulated/device_answer_timeout must be at most ${LIMIT}`,
    ],
  ] as const)(
    '%s stops the build, named, without the values',
    (_, [table, setting, value], problem) => {
      expect(withSetting(table, setting, value)).toThrow(new Error(`configuration: ${problem}`));
    },
  );

  test.each([
    ['following as long as the limit', ['devices', 'follow_after_request', 10]],
    ['waiting for the cloud a little longer', ['cloud', 'timeout', 10.001]],
    ['a simulated cloud that waits the limit', ['cloud.simulated', 'device_answer_timeout', 10]],
    ['a simulated cloud that waits less', ['cloud.simulated', 'device_answer_timeout', 3]],
  ] as const)('%s is enough', (_, [table, setting, value]) => {
    expect(withSetting(table, setting, value)).not.toThrow();
  });
});

describe("the app waits longer than set-up's join_timeout, 60 s at most (2.4, Limits)", () => {
  // The limit's value is written here as the set-up protocol writes it, so that a wrong constant
  // fails.
  const problem = "/setup/answer_timeout must be more than set-up's join_timeout (2.4, Limits)";

  function waiting(seconds: number) {
    writeFileSync(join(directory, 'local.toml'), `[setup]\nanswer_timeout = ${seconds}\n`);
    return () => loadSettings('production', directory);
  }

  test('an app that waits no longer than a device may take stops the build, named', () => {
    expect(waiting(60)).toThrow(new Error(`configuration: ${problem}`));
  });

  test('an app that waits a little longer is enough', () => {
    expect(waiting(60.001)).not.toThrow();
  });
});

describe("a simulated device allows no more failed attempts than set-up's attempts, 20 at most (2.5, Limits)", () => {
  // The limit's value is written here as the set-up protocol writes it, so that a wrong constant
  // fails.
  const problem = "/setup/simulated/attempts must be at most set-up's attempts (2.5, Limits)";

  function allowing(attempts: number) {
    writeFileSync(join(directory, 'local.toml'), `[setup.simulated]\nattempts = ${attempts}\n`);
    return () => loadSettings('production', directory);
  }

  test('a device that allows more stops the build, named', () => {
    expect(allowing(21)).toThrow(new Error(`configuration: ${problem}`));
  });

  test('a device that allows the limit, or fewer, is enough', () => {
    expect(allowing(20)).not.toThrow();
    expect(allowing(1)).not.toThrow();
  });
});

describe("a device's page follows a confirmation longer than a simulated device held waits (the cloud link 3.17, Held for its home)", () => {
  const problem =
    '/devices/follow_after_confirm must be more than /setup/simulated/reconnect_max, the ' +
    'longest that a simulated device held waits';

  function following(confirm: number, longest: number) {
    writeFileSync(
      join(directory, 'local.toml'),
      `[devices]\nfollow_after_confirm = ${confirm}\n` +
        `[setup.simulated]\nreconnect_max = ${longest}\nbind_timeout = ${2 * longest}\n`,
    );
    return () => loadSettings('production', directory);
  }

  test.each([
    ['as long as it waits', [30, 30]],
    ['less long', [29.999, 30]],
  ] as const)('a page that follows %s stops the build, named', (_, [confirm, longest]) => {
    expect(following(confirm, longest)).toThrow(new Error(`configuration: ${problem}`));
  });

  test('a page that follows a little longer is enough', () => {
    expect(following(30.001, 30)).not.toThrow();
  });
});

describe('a simulated device says that it connects after set-up longer than it waits to ask again (ai-robot ADR-0037, decision 7)', () => {
  const problem =
    '/setup/simulated/bind_timeout must be more than /setup/simulated/reconnect_max, the ' +
    'longest that a simulated device waits to ask again';

  function connecting(timeout: number, longest: number) {
    writeFileSync(
      join(directory, 'local.toml'),
      `[setup.simulated]\nreconnect_max = ${longest}\nbind_timeout = ${timeout}\n`,
    );
    return () => loadSettings('production', directory);
  }

  test.each([
    ['as long', [10, 10]],
    ['less long', [9.999, 10]],
  ] as const)('a device that says so %s stops the build, named', (_, [timeout, longest]) => {
    expect(connecting(timeout, longest)).toThrow(new Error(`configuration: ${problem}`));
  });

  test('one that says so a little longer is enough', () => {
    expect(connecting(10.001, 10)).not.toThrow();
  });
});

describe("the simulated cloud relays to a device no more than the app API's device_relay_rate: 30 at once, then 100 an hour, at most (1.22, Limits)", () => {
  // The limit's values are written here as the app API writes them, so that a wrong constant
  // fails: a rate takes `limit` at once, then `limit` each `period`.
  const LIMIT = "the app API's device_relay_rate (1.22, Limits)";

  function relaying(limit: number, period: number) {
    writeFileSync(
      join(directory, 'local.toml'),
      `[cloud.simulated.device_relay_rate]\nlimit = ${limit}\nperiod = ${period}\n`,
    );
    return () => loadSettings('production', directory);
  }

  test.each([
    ['more at once', [31, 3600], `takes at most ${LIMIT} at once`],
    ['more an hour, 30 at once', [30, 1079], `takes at most ${LIMIT} an hour`],
    ['more an hour, a few at once', [5, 179], `takes at most ${LIMIT} an hour`],
  ] as const)('%s stops the build, named, without the values', (_, [limit, period], problem) => {
    expect(relaying(limit, period)).toThrow(
      new Error(`configuration: /cloud/simulated/device_relay_rate ${problem}`),
    );
  });

  test.each([
    ['30 at once, then 100 an hour', [30, 1080]],
    ['a few at once, then 100 an hour', [5, 180]],
    ['fewer', [10, 3600]],
  ] as const)('%s is enough', (_, [limit, period]) => {
    expect(relaying(limit, period)).not.toThrow();
  });
});

test('a problem never shows the value', () => {
  writeFileSync(join(directory, 'local.toml'), '[app]\nandroid_package = "s3cr3t!"\n');
  expect(() => loadSettings('production', directory)).toThrow(/^(?!.*s3cr3t).*$/s);
});

test('merge merges tables and replaces the rest', () => {
  const base = { a: { b: 1, c: [1, 2] }, d: 1 };
  const override = { a: { c: [3] }, d: { e: 2 } };
  expect(merge(base, override)).toEqual({ a: { b: 1, c: [3] }, d: { e: 2 } });
  expect(base).toEqual({ a: { b: 1, c: [1, 2] }, d: 1 });
});

test('the languages offered to the system are the catalogs in locales/', () => {
  expect(catalogLanguages()).toEqual(['en', 'vi']);
});

test('only the development app has the studio', () => {
  expect(runtimeSettings(loadSettings('development')).studio).toBe(true);
  expect(runtimeSettings(loadSettings('production')).studio).toBe(false);
});

test('every build talks to the simulated cloud, unless its machine names a cloud', () => {
  for (const environment of ['development', 'production']) {
    expect(runtimeSettings(loadSettings(environment)).cloud.address).toBe('simulated');
  }
  writeFileSync(join(directory, 'local.toml'), '[cloud]\naddress = "https://mine.example"\n');
  expect(loadSettings('production', directory).cloud.address).toBe('https://mine.example');
  const variables = { [CLOUD_ADDRESS_VARIABLE]: 'https://release.example/' };
  expect(loadSettings('production', directory, variables).cloud.address).toBe(
    'https://release.example/',
  );
  const unset = { [CLOUD_ADDRESS_VARIABLE]: '' };
  expect(loadSettings('production', directory, unset).cloud.address).toBe('https://mine.example');
});

test("http:// only where the environment allows it, to a developer's own machine (SEC-1)", () => {
  const plain = { [CLOUD_ADDRESS_VARIABLE]: 'http://192.168.1.20:8000' };
  expect(loadSettings('development', directory, plain).cloud.address).toBe(
    'http://192.168.1.20:8000',
  );
  expect(() => loadSettings('production', directory, plain)).toThrow('SEC-1');
  expect(() => loadSettings('production', directory, plain)).toThrow(/^(?!.*192\.168).*$/s);
});

test.each([
  'cloud.example',
  'ftp://cloud.example',
  'https://cloud.example/?debug=1',
  'https://cloud.example/#join',
  'https://user:secret@cloud.example',
  'simulated ',
])('a cloud address such as %j stops the build', (address) => {
  const variables = { [CLOUD_ADDRESS_VARIABLE]: address };
  expect(() => loadSettings('development', directory, variables)).toThrow(
    '/cloud/address must match',
  );
});

test.each(['https://cloud.example', 'https://cloud.example:8443/base/', 'http://[::1]:8000'])(
  'a cloud address such as %j is one',
  (address) => {
    const variables = { [CLOUD_ADDRESS_VARIABLE]: address };
    expect(loadSettings('development', directory, variables).cloud.address).toBe(address);
  },
);

describe("the links' host (ai-platform's ADR-0022, decision 5)", () => {
  const cloud = { [CLOUD_ADDRESS_VARIABLE]: 'https://cloud.example' };

  test('is none unless the building machine names one, beside its cloud', () => {
    for (const environment of ['development', 'production']) {
      expect(loadSettings(environment).cloud.links_host).toBe('');
    }
    const named = { ...cloud, [LINKS_HOST_VARIABLE]: 'links.example' };
    expect(loadSettings('production', directory, named).cloud.links_host).toBe('links.example');
    writeFileSync(join(directory, 'local.toml'), '[cloud]\nlinks_host = "mine.example"\n');
    expect(loadSettings('production', directory, cloud).cloud.links_host).toBe('mine.example');
    const unset = { ...cloud, [LINKS_HOST_VARIABLE]: '' };
    expect(loadSettings('production', directory, unset).cloud.links_host).toBe('mine.example');
  });

  test.each(['simulated', 'http://192.168.1.20:8000'])(
    'needs a real cloud over https://, not %j',
    (address) => {
      const variables = {
        [CLOUD_ADDRESS_VARIABLE]: address,
        [LINKS_HOST_VARIABLE]: 'links.example',
      };
      // The development app, which reaches a developer's cloud over http://, is told so first.
      expect(() => loadSettings('development', directory, variables)).toThrow(
        "/cloud/links_host is set, which needs a real cloud's https:// address",
      );
    },
  );

  test('is claimed by the release alone, whose identity the host names', () => {
    const named = { ...cloud, [LINKS_HOST_VARIABLE]: 'links.example' };
    expect(loadSettings('production').app.claims_links).toBe(true);
    expect(() => loadSettings('development', directory, named)).toThrow(
      '/cloud/links_host is set, but app.claims_links keeps this app from claiming a host',
    );
    writeFileSync(join(directory, 'local.toml'), '[app]\nclaims_links = false\n');
    expect(() => loadSettings('production', directory, named)).toThrow('app.claims_links');
    expect(loadSettings('production', directory, cloud).cloud.links_host).toBe('');
  });

  test.each([
    'Links.example',
    'localhost',
    'links.example.',
    'https://links.example',
    'links.example/join',
    '-links.example',
  ])('is a domain name in lowercase, never %j', (host) => {
    const variables = { ...cloud, [LINKS_HOST_VARIABLE]: host };
    expect(() => loadSettings('production', directory, variables)).toThrow(
      '/cloud/links_host must match',
    );
  });
});

describe("an invitation's link (the app API 1.16, Invitations)", () => {
  const CODE = 'A'.repeat(43);
  const invitation = (pages: string) => ({
    id: '00000000-0000-4000-8000-000000000000',
    invited_by: 'Linh',
    create_time: '2026-12-23T00:00:00Z',
    expire_time: '2026-12-30T00:00:00Z',
    code: CODE,
    join_url: `${pages}${JOIN_PATH}#${CODE}`,
  });
  const pages = (address: string) => {
    writeFileSync(join(directory, 'local.toml'), `[cloud.simulated]\npages = "${address}"\n`);
    return loadSettings('production', directory).cloud.simulated.pages;
  };

  test("is at the path that the build claims and that the app's route opens", () => {
    expect(appLinks('links.example').android.intentFilters[0].data[0].path).toBe(JOIN_PATH);
    expect(existsSync(join(__dirname, '..', 'app', `${JOIN_PATH.slice(1)}.tsx`))).toBe(true);
  });

  test("keeps within the app API's length at the longest pages' address that the settings take", () => {
    const schema = JSON.parse(readFileSync(join(CONFIG, 'schema.json'), 'utf8')) as PagesSchema;
    const { maxLength } = schema.properties.cloud.properties.simulated.properties.pages;
    const longest = `https://${'p'.repeat(maxLength - 'https://'.length)}`;
    expect(accepts('invitation', invitation(pages(longest)))).toBe(true);
    expect(() => pages(`${longest}p`)).toThrow('/cloud/simulated/pages must NOT have more than');
    expect(accepts('invitation', invitation(`${longest}p`))).toBe(false);
  });
});

/** Where config/schema.json bounds the simulated cloud's pages' address. */
interface PagesSchema {
  properties: {
    cloud: { properties: { simulated: { properties: { pages: { maxLength: number } } } } };
  };
}

/** A JSON Schema, or a part of one. */
type Schema = Record<string, unknown>;

const readSchema = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as Schema;

/** `schema`'s keywords, but its description, which bounds nothing. */
function bounds(schema: Schema): Schema {
  return Object.fromEntries(
    Object.entries(schema).filter(([keyword]) => keyword !== 'description'),
  );
}

/** How a setting's description names what the app API's schema bounds it with: a definition, and
 *  a property of it, or of a property of it, and so on, their names joined by dots. */
const NAMED = /the app API's \$defs\/(\w+)(?:, ([\w.]+))?/i;

test("each setting that the app API bounds keeps the app API's bounds", () => {
  const api = readSchema(join(__dirname, '..', 'platform', 'protocols', 'app', 'schema.json'))
    .$defs as Record<string, Schema>;
  const bound: Record<string, { ours: Schema; theirs: Schema }> = {};
  const walk = (node: unknown, at: string): void => {
    if (typeof node !== 'object' || node === null) return;
    const { description } = node as Schema;
    const named = typeof description === 'string' ? NAMED.exec(description) : null;
    if (named !== null) {
      const [, definition, path] = named;
      const theirs = (path?.split('.') ?? []).reduce(
        (schema, property) => (schema.properties as Record<string, Schema>)[property],
        api[definition],
      );
      bound[at] = { ours: bounds(node as Schema), theirs: bounds(theirs) };
    }
    for (const [key, child] of Object.entries(node)) walk(child, `${at}/${key}`);
  };
  walk(readSchema(join(CONFIG, 'schema.json')), '');
  expect(Object.keys(bound)).toContain('/properties/cloud/properties/client_id');
  for (const [at, { ours, theirs }] of Object.entries(bound)) {
    expect({ at, ...ours }).toEqual({ at, ...theirs });
  }
});

describe("Expo's configuration", () => {
  const variables = [ENVIRONMENT_VARIABLE, CLOUD_ADDRESS_VARIABLE, LINKS_HOST_VARIABLE];
  const saved = variables.map((name) => process.env[name]);

  beforeEach(() => {
    process.env[ENVIRONMENT_VARIABLE] = 'production';
    delete process.env[CLOUD_ADDRESS_VARIABLE];
    delete process.env[LINKS_HOST_VARIABLE];
  });

  afterEach(() => {
    variables.forEach((name, index) => {
      if (saved[index] === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = saved[index];
      }
    });
  });

  const expo = () => appConfig({ config: {} } as ConfigContext);

  test("follows the phone's appearance, from a splash screen in the design's colours", () => {
    expect(expo().userInterfaceStyle).toBe('automatic');
    const splash = expo().plugins?.find(
      (plugin) => Array.isArray(plugin) && plugin[0] === 'expo-splash-screen',
    );
    expect(splash).toEqual([
      'expo-splash-screen',
      { backgroundColor: PALETTE.light.canvas, dark: { backgroundColor: PALETTE.dark.canvas } },
    ]);
  });

  test("asks for the camera, Bluetooth, Face ID and the microphone in each catalog's language", () => {
    const camera = expo().plugins?.find(
      (plugin) => Array.isArray(plugin) && plugin[0] === 'expo-camera',
    );
    expect(camera).toEqual([
      'expo-camera',
      {
        cameraPermission: CATALOGS.en['native.camera'],
        microphonePermission: CATALOGS.en['native.microphone'],
        recordAudioAndroid: false,
      },
    ]);
    // A Drop In's sound, through LiveKit, whose WebRTC asks for the microphone and the camera.
    expect(expo().plugins).toEqual(
      expect.arrayContaining([
        '@livekit/react-native-expo-plugin',
        [
          '@config-plugins/react-native-webrtc',
          {
            cameraPermission: CATALOGS.en['native.camera'],
            microphonePermission: CATALOGS.en['native.microphone'],
          },
        ],
      ]),
    );
    const bluetooth = expo().plugins?.find(
      (plugin) => Array.isArray(plugin) && plugin[0] === 'react-native-ble-manager',
    );
    expect(bluetooth).toEqual([
      'react-native-ble-manager',
      {
        neverForLocation: true,
        isBleRequired: false,
        bluetoothAlwaysPermission: CATALOGS.en['native.bluetooth'],
      },
    ]);
    const lock = expo().plugins?.find(
      (plugin) => Array.isArray(plugin) && plugin[0] === 'expo-local-authentication',
    );
    expect(lock).toEqual([
      'expo-local-authentication',
      { faceIDPermission: CATALOGS.en['native.face_id'] },
    ]);
    expect(expo().locales).toEqual(
      Object.fromEntries(
        Object.entries(CATALOGS).map(([language, messages]) => [
          language,
          {
            ios: {
              NSCameraUsageDescription: messages['native.camera'],
              NSBluetoothAlwaysUsageDescription: messages['native.bluetooth'],
              NSFaceIDUsageDescription: messages['native.face_id'],
              NSMicrophoneUsageDescription: messages['native.microphone'],
            },
          },
        ]),
      ),
    );
    expect(expo().locales?.vi).not.toEqual(expo().locales?.en);
    expect(expo().ios?.infoPlist?.CFBundleAllowMixedLocalizations).toBe(true);
    expect(SOURCE_LANGUAGE).toBe(SOURCE);
  });

  test('carries the settings the app reads while it runs', () => {
    expect(expo().extra?.settings).toEqual(runtimeSettings(loadSettings('production')));
  });

  test("names the cloud that the building machine's environment names", () => {
    process.env[CLOUD_ADDRESS_VARIABLE] = 'https://release.example';
    expect(expo().extra?.settings.cloud.address).toBe('https://release.example');
  });

  test('claims no host for links unless the building machine names one', () => {
    process.env[CLOUD_ADDRESS_VARIABLE] = 'https://release.example';
    expect(expo().android?.intentFilters).toBeUndefined();
    expect(expo().ios?.associatedDomains).toBeUndefined();
  });

  test("opens an invitation's link at the named host, verified, on its path alone", () => {
    process.env[CLOUD_ADDRESS_VARIABLE] = 'https://release.example';
    process.env[LINKS_HOST_VARIABLE] = 'links.example';
    expect(expo().android).toEqual({
      package: loadSettings('production').app.android_package,
      intentFilters: [
        {
          action: 'VIEW',
          autoVerify: true,
          data: [{ scheme: 'https', host: 'links.example', path: '/join' }],
          category: ['BROWSABLE', 'DEFAULT'],
        },
      ],
      blockedPermissions: [
        'android.permission.SYSTEM_ALERT_WINDOW',
        'android.permission.WAKE_LOCK',
        'android.permission.FOREGROUND_SERVICE',
      ],
    });
    expect(expo().ios?.associatedDomains).toEqual(['applinks:links.example']);
    expect(expo().ios?.bundleIdentifier).toBe(loadSettings('production').app.ios_bundle_identifier);
    expect(appLinks('links.example')).toEqual({
      android: { intentFilters: expo().android?.intentFilters },
      ios: { associatedDomains: expo().ios?.associatedDomains },
    });
  });

  test("is read by Expo's tools, as a build reads it, in every environment", () => {
    for (const environment of ['development', 'production']) {
      process.env[ENVIRONMENT_VARIABLE] = environment;
      const { exp } = getConfig(join(__dirname, '..'), { skipSDKVersionRequirement: true });
      expect(exp.extra?.settings).toEqual(runtimeSettings(loadSettings(environment)));
    }
  });

  test.each([
    ['simulated', undefined],
    ['https://cloud.example', undefined],
    ['http://192.168.1.20:8000', '192.168.1.20'],
    ['http://Dev-Box.example:8000/base/', 'dev-box.example'],
    ['http://[::1]:8000', '::1'],
  ])('a build whose cloud is %j reaches %j without TLS', (address, host) => {
    const variables = { [CLOUD_ADDRESS_VARIABLE]: address };
    expect(cleartextHost(loadSettings('development', directory, variables))).toBe(host);
  });

  test('a build that reaches no cloud over http:// keeps iOS as its template has it', () => {
    for (const environment of ['development', 'production']) {
      process.env[ENVIRONMENT_VARIABLE] = environment;
      expect(expo().ios?.infoPlist).toEqual({ CFBundleAllowMixedLocalizations: true });
      expect(JSON.stringify(expo().locales)).not.toContain('NSLocalNetworkUsageDescription');
    }
  });

  test("iOS reaches a developer's own cloud over http://, by its name only, and says why", () => {
    process.env[ENVIRONMENT_VARIABLE] = 'development';
    process.env[CLOUD_ADDRESS_VARIABLE] = 'http://Dev-Box.example:8000';
    expect(expo().ios?.infoPlist).toEqual({
      CFBundleAllowMixedLocalizations: true,
      NSAppTransportSecurity: {
        NSAllowsArbitraryLoads: false,
        NSAllowsLocalNetworking: true,
        NSExceptionDomains: { 'dev-box.example': { NSExceptionAllowsInsecureHTTPLoads: true } },
      },
      NSLocalNetworkUsageDescription: CATALOGS.en['native.local_network'],
    });
    for (const [language, messages] of Object.entries(CATALOGS)) {
      expect(expo().locales?.[language]).toEqual({
        ios: {
          NSCameraUsageDescription: messages['native.camera'],
          NSBluetoothAlwaysUsageDescription: messages['native.bluetooth'],
          NSLocalNetworkUsageDescription: messages['native.local_network'],
          NSFaceIDUsageDescription: messages['native.face_id'],
          NSMicrophoneUsageDescription: messages['native.microphone'],
        },
      });
    }
    // An IP address is the local network's, which iOS takes as an exception only from iOS 17.
    process.env[CLOUD_ADDRESS_VARIABLE] = 'http://192.168.1.20:8000';
    expect(expo().ios?.infoPlist?.NSAppTransportSecurity).toEqual({
      NSAllowsArbitraryLoads: false,
      NSAllowsLocalNetworking: true,
    });
  });

  describe("Android's network security configuration", () => {
    let root: string;
    const sources = () => join(root, 'android', 'app', 'src');
    const manifest = (buildType: string, application: string) => {
      mkdirSync(join(sources(), buildType), { recursive: true });
      writeFileSync(
        join(sources(), buildType, 'AndroidManifest.xml'),
        '<manifest xmlns:android="http://schemas.android.com/apk/res/android" ' +
          `xmlns:tools="http://schemas.android.com/tools">\n  <application ${application} />\n</manifest>\n`,
      );
    };
    const file = (buildType: string) =>
      join(sources(), buildType, 'res', 'xml', 'network_security_config.xml');
    const prebuild = () => compileModsAsync(expo(), { projectRoot: root, platforms: ['android'] });

    beforeEach(() => {
      root = mkdtempSync(join(tmpdir(), 'prebuild-'));
      // React Native's template opens its debug build types to plain HTTP. The main manifest
      // is open here too, as `usesCleartextTraffic` can make it, which the configuration ends.
      const open = 'android:usesCleartextTraffic="true"';
      manifest('main', `android:name=".MainApplication" ${open}`);
      manifest('debug', `${open} tools:replace="android:usesCleartextTraffic"`);
      manifest('debugOptimized', `${open} tools:replace="android:usesCleartextTraffic"`);
      manifest('release', 'tools:ignore="UnusedAttribute"');
      mkdirSync(join(sources(), 'test'));
    });

    afterEach(() => rmSync(root, { recursive: true, force: true }));

    test('a release build reaches nothing without TLS, and a debug build its development server', async () => {
      await prebuild();
      const named = readFileSync(join(sources(), 'main', 'AndroidManifest.xml'), 'utf8');
      expect(named).toContain('android:networkSecurityConfig="@xml/network_security_config"');
      expect(readFileSync(file('main'), 'utf8')).toBe(networkSecurityConfig());
      expect(networkSecurityConfig()).toContain(
        '<base-config cleartextTrafficPermitted="false" />',
      );
      expect(networkSecurityConfig()).not.toContain('domain');
      for (const buildType of ['debug', 'debugOptimized']) {
        expect(readFileSync(file(buildType), 'utf8')).toContain(
          '<base-config cleartextTrafficPermitted="true" />',
        );
      }
      expect(existsSync(file('release'))).toBe(false);
      expect(existsSync(file('test'))).toBe(false);
    });

    test("a release build reaches a developer's own cloud over http://, and no other host", async () => {
      process.env[ENVIRONMENT_VARIABLE] = 'development';
      process.env[CLOUD_ADDRESS_VARIABLE] = 'http://[::1]:8000';
      await prebuild();
      expect(readFileSync(file('main'), 'utf8')).toBe(networkSecurityConfig('::1'));
      expect(networkSecurityConfig('::1')).toContain(
        '<base-config cleartextTrafficPermitted="false" />\n' +
          '  <domain-config cleartextTrafficPermitted="true">\n' +
          '    <domain includeSubdomains="false">::1</domain>\n',
      );
    });
  });

  test("is read by Expo's tools with a developer's own cloud over http://", () => {
    process.env[ENVIRONMENT_VARIABLE] = 'development';
    process.env[CLOUD_ADDRESS_VARIABLE] = 'http://dev-box.example:8000';
    const { exp } = getConfig(join(__dirname, '..'), { skipSDKVersionRequirement: true });
    expect(exp.ios?.infoPlist?.NSAppTransportSecurity).toEqual(
      appTransportSecurity('dev-box.example'),
    );
  });

  test("gives iOS Face ID's and the microphone's reasons, which every plugin that names them writes", async () => {
    // Expo runs the plugins' mods in reverse: the first plugin that writes a key writes it last,
    // and expo-secure-store's would have deleted the reason that expo-local-authentication wrote,
    // as expo-camera's would delete the microphone's, which WebRTC's plugin wrote.
    const root = join(__dirname, '..');
    const { exp } = getConfig(root, { skipSDKVersionRequirement: true, isModdedConfig: true });
    const compiled = await compileModsAsync(exp, {
      projectRoot: root,
      platforms: ['ios'],
      introspect: true,
    });
    expect(compiled.ios?.infoPlist?.NSFaceIDUsageDescription).toBe(CATALOGS.en['native.face_id']);
    expect(compiled.ios?.infoPlist?.NSMicrophoneUsageDescription).toBe(
      CATALOGS.en['native.microphone'],
    );
    expect(compiled.ios?.infoPlist?.NSCameraUsageDescription).toBe(CATALOGS.en['native.camera']);
  });

  test('asks Android for the microphone, which a Drop In needs, and removes what the libraries ask for and the app never uses', async () => {
    // As `expo prebuild` reads the configuration (@expo/cli's configureProjectAsync), with Expo's
    // own plugins, which write `blockedPermissions`; introspected, on Expo's template's manifest,
    // whatever a build left in `android`. The libraries' own manifests merge only in Gradle's
    // build, whose permissions CI checks (scripts/android-permissions.mjs).
    const root = mkdtempSync(join(tmpdir(), 'prebuild-'));
    try {
      const { exp } = await getPrebuildConfigAsync(join(__dirname, '..'), {
        platforms: ['android'],
      });
      const compiled = await compileModsAsync(exp, {
        projectRoot: root,
        platforms: ['android'],
        introspect: true,
      });
      const { manifest } = compiled._internal?.modResults?.android
        ?.manifest as AndroidConfig.Manifest.AndroidManifest;
      const asked = (manifest['uses-permission'] ?? []).map(({ $ }) => $);
      const microphone = 'android.permission.RECORD_AUDIO';
      expect(asked.filter((permission) => permission['android:name'] === microphone)).toEqual([
        { 'android:name': microphone },
      ]);
      for (const unused of [
        'android.permission.SYSTEM_ALERT_WINDOW',
        'android.permission.WAKE_LOCK',
        'android.permission.FOREGROUND_SERVICE',
      ]) {
        expect(asked.filter((permission) => permission['android:name'] === unused)).toEqual([
          { 'android:name': unused, 'tools:node': 'remove' },
        ]);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
