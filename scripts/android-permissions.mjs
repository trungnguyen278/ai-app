// SPDX-License-Identifier: MIT
// Checks the permissions that the built Android app declares against those it means to, since a
// library's own manifest merges into the app's only in Gradle's build, where no test sees it
// (ADR-0012):
//
//   node scripts/android-permissions.mjs <apk>   fails, naming each difference, if they differ (CI)
//
// It reads the APK's with aapt2's `dump permissions`, from the highest build-tools of the Android
// SDK under ANDROID_HOME (Android's AAPT2 guide, read 2026-12-24). A library that adds a permission
// fails the check: the app then removes it (app.config.ts, `android.blockedPermissions`), or lists
// it below, with why.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** The app's package, as the declarations below name it: CI's build and a developer's differ. */
const PACKAGE = '<package>';

/**
 * Each declaration of CI's debug build, as aapt2 prints it, and why. A release build declares the
 * same, but for the two of the debug build alone.
 */
const MEANT = new Map([
  // Set-up finds a device over Bluetooth LE and talks to it (react-native-ble-manager's plugin,
  // ADR-0007): Android 11 and earlier ask for the location to scan, Android 12 and later for
  // nearby devices, and never for the location (`neverForLocation`).
  [
    "uses-permission-sdk-23: name='android.permission.ACCESS_COARSE_LOCATION' maxSdkVersion='30'",
    'Bluetooth LE scans up to Android 11',
  ],
  [
    "uses-permission-sdk-23: name='android.permission.ACCESS_FINE_LOCATION' maxSdkVersion='30'",
    'Bluetooth LE scans up to Android 11',
  ],
  ["uses-permission: name='android.permission.BLUETOOTH'", 'Bluetooth up to Android 11'],
  ["uses-permission: name='android.permission.BLUETOOTH_ADMIN'", 'Bluetooth up to Android 11'],
  ["uses-permission: name='android.permission.BLUETOOTH_CONNECT'", 'a device in set-up'],
  [
    "uses-permission: name='android.permission.BLUETOOTH_SCAN' usesPermissionFlags='neverForLocation'",
    'finding a device in set-up, never locating the phone',
  ],
  ["uses-permission: name='android.permission.CAMERA'", "QR codes: a device's, a home's link"],
  ["uses-permission: name='android.permission.INTERNET'", 'the cloud'],
  [
    "uses-permission: name='android.permission.ACCESS_NETWORK_STATE'",
    'whether the phone is online (expo-network)',
  ],
  [
    "uses-permission: name='android.permission.ACCESS_WIFI_STATE'",
    "expo-network's read of the Wi-Fi",
  ],
  ["uses-permission: name='android.permission.VIBRATE'", 'haptic feedback (expo-haptics)'],
  [
    "uses-permission: name='android.permission.USE_BIOMETRIC'",
    "the phone's lock before a sensitive action (expo-local-authentication, ADR-0010)",
  ],
  [
    "uses-permission: name='android.permission.USE_FINGERPRINT'",
    "the phone's lock on Android 9 and earlier (androidx.biometric)",
  ],
  // A Drop In's sound (ADR-0012): the microphone, and the phone's audio session for calls.
  ["uses-permission: name='android.permission.RECORD_AUDIO'", "a Drop In's microphone"],
  [
    "uses-permission: name='android.permission.MODIFY_AUDIO_SETTINGS'",
    "a Drop In's audio session (LiveKit)",
  ],
  // Expo's template and expo-file-system ask for shared storage up to Android 12.
  [
    "uses-permission: name='android.permission.READ_EXTERNAL_STORAGE' maxSdkVersion='32'",
    "Expo's template and expo-file-system",
  ],
  [
    "uses-permission: name='android.permission.WRITE_EXTERNAL_STORAGE' maxSdkVersion='32'",
    "Expo's template and expo-file-system",
  ],
  // Expo's template declares it again in its debug manifest (expo/expo,
  // templates/expo-template-bare-minimum, at sdk-58, read 2026-12-24), which outranks the main
  // manifest: the main one's removal (app.config.ts) leaves it, as CI's debug build showed.
  [
    "uses-permission: name='android.permission.SYSTEM_ALERT_WINDOW'",
    "Expo's template, the debug build only",
  ],
  // React Native's debug build reaches the development server on the local network.
  [
    "uses-permission: name='android.permission.ACCESS_LOCAL_NETWORK'",
    "the development server, React Native's debug build only",
  ],
  // androidx.core keeps the receivers that the app registers without exporting them its own.
  [
    `permission: ${PACKAGE}.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`,
    "androidx.core's receivers, the app's alone",
  ],
  [
    `uses-permission: name='${PACKAGE}.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION'`,
    "androidx.core's receivers, the app's alone",
  ],
]);

function fail(message) {
  console.error(`android-permissions: ${message}`);
  process.exit(1);
}

/** The highest build-tools' aapt2 in the Android SDK. */
function aapt2() {
  const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT;
  if (sdk === undefined) fail("ANDROID_HOME is not set: the check needs the Android SDK's aapt2");
  const tools = join(sdk, 'build-tools');
  const binary = process.platform === 'win32' ? 'aapt2.exe' : 'aapt2';
  const versions = existsSync(tools)
    ? readdirSync(tools).filter((version) => existsSync(join(tools, version, binary)))
    : [];
  if (versions.length === 0) fail('no build-tools of the Android SDK holds aapt2');
  versions.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  return join(tools, versions.at(-1), binary);
}

const [apk] = process.argv.slice(2);
if (apk === undefined) fail('usage: node scripts/android-permissions.mjs <apk>');
const dump = spawnSync(aapt2(), ['dump', 'permissions', apk], { encoding: 'utf8' });
if (dump.status !== 0) fail(`aapt2 could not read the APK: ${dump.stderr.trim()}`);
const lines = dump.stdout
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line !== '');
const named = lines.find((line) => line.startsWith('package: '));
if (named === undefined) fail('aapt2 named no package');
const app = named.slice('package: '.length);
const declared = new Set(
  lines.filter((line) => line !== named).map((line) => line.split(app).join(PACKAGE)),
);
const added = [...declared].filter((line) => !MEANT.has(line));
const missing = [...MEANT.keys()].filter((line) => !declared.has(line));
if (added.length === 0 && missing.length === 0) {
  console.log(`android-permissions: the app declares the ${declared.size} that it means to`);
} else {
  console.error('android-permissions: the app declares other permissions than it means to.');
  for (const line of added) {
    console.error(`  + ${line}  (remove it in app.config.ts, or list it here, with why)`);
  }
  for (const line of missing) console.error(`  - ${line}  (meant, and not declared)`);
  console.error('What it declares:');
  for (const line of declared) console.error(`    ${line}`);
  process.exit(1);
}
