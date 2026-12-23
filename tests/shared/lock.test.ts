// SPDX-License-Identifier: MIT
// The phone's own lock (ai-platform ADR-0025): the system's prompt, and nothing on a phone with no
// lock. tests/setup.ts stands in for expo-local-authentication's native module.
import { authenticateAsync, getEnrolledLevelAsync, SecurityLevel } from 'expo-local-authentication';
import { Platform } from 'react-native';

import { askLock } from '@/src/shared/lock';

const prompt = { reason: 'Turn on Drop In on Bi', cancel: 'Cancel' };
const enrolled = jest.mocked(getEnrolledLevelAsync);
const authenticate = jest.mocked(authenticateAsync);

beforeEach(() => authenticate.mockClear());

test('a phone with no lock asks nothing more', async () => {
  await expect(askLock(prompt)).resolves.toBe(true);
  expect(authenticate).not.toHaveBeenCalled();
});

test.each([SecurityLevel.SECRET, SecurityLevel.BIOMETRIC_WEAK, SecurityLevel.BIOMETRIC_STRONG])(
  "a phone with a lock (level %s) asks it, with the system's prompt, its strong biometrics or its credential",
  async (level) => {
    enrolled.mockResolvedValueOnce(level);
    authenticate.mockResolvedValueOnce({ success: true });
    await expect(askLock(prompt)).resolves.toBe(true);
    expect(authenticate).toHaveBeenCalledWith({
      promptMessage: 'Turn on Drop In on Bi',
      cancelLabel: 'Cancel',
      biometricsSecurityLevel: 'strong',
    });
  },
);

test.each(['user_cancel', 'lockout', 'authentication_failed', 'passcode_not_set'] as const)(
  'a prompt that ends in %s passes nothing',
  async (error) => {
    enrolled.mockResolvedValueOnce(SecurityLevel.SECRET);
    authenticate.mockResolvedValueOnce({ success: false, error });
    await expect(askLock(prompt)).resolves.toBe(false);
  },
);

test('a prompt that could not open passes nothing', async () => {
  enrolled.mockResolvedValueOnce(SecurityLevel.BIOMETRIC_STRONG);
  authenticate.mockRejectedValueOnce(new Error('no activity'));
  await expect(askLock(prompt)).resolves.toBe(false);
  enrolled.mockRejectedValueOnce(new Error('no module'));
  await expect(askLock(prompt)).resolves.toBe(false);
});

describe("on Android, the biometrics beside the phone's credential", () => {
  // AndroidX refuses strong ones beside the credential on Android 9 and 10 (API 28 and 29), and
  // throws where the app cannot catch it (androidx.biometric 1.2.0-alpha04,
  // `AuthenticatorUtils.isSupportedCombination`): there, weak ones; strong ones around them.
  const LEVELS = [
    [27, 'strong'],
    [28, 'weak'],
    [29, 'weak'],
    [30, 'strong'],
  ] as const;

  afterEach(() => jest.restoreAllMocks());

  test.each(LEVELS)('API %i asks for %s ones', async (version, level) => {
    jest.replaceProperty(Platform, 'OS', 'android');
    jest.spyOn(Platform, 'Version', 'get').mockReturnValue(version);
    enrolled.mockResolvedValueOnce(SecurityLevel.SECRET);
    await expect(askLock(prompt)).resolves.toBe(true);
    expect(authenticate).toHaveBeenCalledWith({
      promptMessage: 'Turn on Drop In on Bi',
      cancelLabel: 'Cancel',
      biometricsSecurityLevel: level,
    });
  });
});
