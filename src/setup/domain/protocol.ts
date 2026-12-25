// SPDX-License-Identifier: MIT
// The values that set-up 2.5 fixes (platform/protocols/setup/README.md), written here once.

/** The version the app speaks, in its `hello`. */
export const PROTOCOL = '2.5';

/** The major version of `version`, such as `2` for `2.0`: two sides speak if theirs match. */
export function major(version: string): string {
  return version.split('.')[0];
}

/** The random bytes of a registration's `jti`: at least 128 bits, which nobody can guess, since
 *  the way back of a device that the cloud holds rests on it (The registration; the cloud link
 *  3.17, Held for its home). */
export const JTI_BYTES = 16;

/** The label of the session's context (The session, SPAKE2+). */
export const LABEL = 'ai-platform/setup/2';

/** HKDF's info for the session keys, from K_shared (The session, SPAKE2+). */
export const KEYS_INFO = 'ai-platform/setup/2 keys';

/** The most bytes a message has, encrypted or not (The Bluetooth service; Limits). */
export const MAX_MESSAGE = 8192;

/** The set-up service, which a device advertises while set-up is open, and its two
 * characteristics: Request, which the app writes with a response, and Answer, which the device
 * indicates (The Bluetooth service). */
export const SERVICE_UUID = 'eaf35dcb-e774-4881-b0c6-4990127a1289';
export const REQUEST_UUID = 'eaf35dcc-e774-4881-b0c6-4990127a1289';
export const ANSWER_UUID = 'eaf35dcd-e774-4881-b0c6-4990127a1289';

/** The smallest fragment: the smallest ATT MTU, 23, minus 3 bytes (The Bluetooth service). */
export const MIN_FRAGMENT = 20;

/** The largest fragment, whatever the ATT MTU leaves: an attribute holds 512 bytes at most
 * (The Bluetooth service; Limits). */
export const MAX_FRAGMENT = 512;

/** The most bytes of a network's name, in `ssid` or `ssid_hex` (Limits; IEEE 802.11). */
export const SSID_BYTES = 32;

/** The most networks that `networks` gives (schema.json). */
export const MAX_NETWORKS = 50;

/** The code's decimal digits (The code). */
export const CODE_DIGITS = 8;

/** The bytes of the device's salt (Before the exchange). */
export const SALT_BYTES = 16;

/** The most characters of a network's password (Limits). */
export const MAX_PASSWORD = 128;

/** The characters of a WPA2 Personal passphrase, or the hexadecimal digits of its key (Limits;
 * NetworkManager's `psk`). */
export const WPA2_PASSPHRASE = { least: 8, most: 63 } as const;
export const PSK_DIGITS = 64;
