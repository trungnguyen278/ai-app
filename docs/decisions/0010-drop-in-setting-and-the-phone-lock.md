# 0010 — A device's Drop In setting, behind the phone's lock

- **Status:** Accepted (delegated to the developer, 2026-12-23)
- **Date:** 2026-12-23
- **Amended by:** ai-platform's [ADR-0028](https://github.com/trungnguyen278/ai-platform/blob/main/docs/decisions/0028-a-home-without-admins.md), 2026-12-25: with the app API 1.18, a home without admins, in decision 2 the owner and the members turn the setting on, behind the phone's lock, and off, and no one is told that only the owner turns it on; the admin of decision 2 and of the alternatives is no more ([dev log, 2026-12-25](../devlog/2026-12.md)).

## Context

- **ai-platform ADR-0027 (Drop In) and the app API 1.17** (Dropping in): a device has `drop_in`, its setting (`on`) and whether its `privacy` class allows a Drop In (`allowed`), only while the service's switch is on and the device's latest `hello` on the cloud link 3.15 or later carries a setting. `POST …/devices/{id}:configureDropIn {on}` is relayed to the device as the update requests are: `409 drop_in_unavailable` when the switch is off or the device takes none, `device_not_connected`, and after a `504` or a `502` the outcome is unknown.
  - **Who:** "The owner gives access by turning a device's setting on, in the app, behind the phone's lock" (decision 1.2); it is turned off "by the owner or an admin in the app, or at the device" (1.3). The device turns it off among its own settings, and never on (decision 2).
  - **The class and the setting are told apart:** a device refuses a Drop In without saying why, and "the app tells the class and the setting apart beforehand, from what it" reads (decision 5.2).
- **The phone's lock** (ai-platform ADR-0024, decision 8, and ADR-0025): the app asks the phone's own lock, its biometrics or its passcode, with the system's prompt, through Apple's `LAPolicy.deviceOwnerAuthentication` and Android's `BiometricPrompt` allowing `BIOMETRIC_STRONG` and `DEVICE_CREDENTIAL`. "A phone with no lock asks nothing more." The cloud cannot check it: it is the app's duty.
- **expo-local-authentication 58.0.3** (its source, read 2026-12-23): `getEnrolledLevelAsync()` gives `NONE` only on a phone with no lock (Android: not `isDeviceSecure`, and no biometrics; iOS: `deviceOwnerAuthentication` cannot be evaluated). `authenticateAsync` with `biometricsSecurityLevel: 'strong'` and the device's credential allowed (`disableDeviceFallback` false, its default) asks Android for `BIOMETRIC_STRONG | DEVICE_CREDENTIAL`, and iOS for `deviceOwnerAuthentication`. Its config plugin's `faceIDPermission` writes iOS's `NSFaceIDUsageDescription`.
- **Android 9 and 10 refuse that pair** (androidx.biometric 1.2.0-alpha04, which expo-local-authentication 58.0.3 uses, its sources from Google's Maven repository, read 2026-12-24): `AuthenticatorUtils.isSupportedCombination` accepts `BIOMETRIC_STRONG | DEVICE_CREDENTIAL` only below API 28 and above API 29, since "a Class 2 (Weak) biometric can be used instead of device credential on API 28-29", and accepts `BIOMETRIC_WEAK | DEVICE_CREDENTIAL` on every version. Otherwise `PromptInfo.Builder.build()` throws `IllegalArgumentException`, which the module calls outside its `try`, in a coroutine on the main queue with no handler: the app stops, and the call's promise never answers. The app runs from Android 7 (API 24, ADR-0007).
- **Prior art** (read 2026-12-23):
  - Alexa's Drop In is a device's setting, under Devices, the device, Settings, Communications, Drop In, and a device that cannot take a Drop In has none ([Amazon, Drop In settings](https://digprjsurvey.amazon.com/csad/help/node/GXEKQNFSP9QEWKAD)).
  - The robot calls Drop In "Ghé thăm" in Vietnamese (ai-robot's `ui/locales/vi.json`, `drop_in.title`).
- **The app API puts `drop_in` on the device,** beside `update`, and relays its request as it relays updates, which `devices` already speaks. The `settings` module (ADR-0002) is for the settings that a device declares, which the app API does not carry yet.

## Decision

A device's page shows its Drop In setting as a switch, only while the cloud gives `drop_in`, and the app asks the phone's lock before turning it on.

1. **Where:** in `devices`, on the device's page, after what it is and before its updates, as Alexa keeps it among a device's settings. Nothing shows while the device has no `drop_in`, as Alexa shows none for a device that cannot take one, except a refusal that the page has just received (below).
2. **Who changes it:** the owner turns it on and off; an admin turns it off, and sees, while it is off, that only the owner turns it on; a member sees it, and cannot change it, since every person of the home with an account may drop in on a device whose setting is on (decision 1.1). A device offline, or a phone offline (ADR-0009), keeps the switch from being pressed; the page says the first.
3. **The class:** when `allowed` is false, the switch still works, and a line under it says that the device does not allow what touches privacy, so no one can drop in yet (decision 5.2).
4. **The lock, on only:** turning it on asks the phone's lock first (`shared/lock`, `askLock`): a phone with no lock (`NONE`) passes; any other answer but success, an error included, turns nothing on. Android takes strong biometrics or the credential, as ADR-0025 names, but on Android 9 and 10 (API 28 and 29) weak ones or the credential, the one pair those versions take with the credential: still the phone's own lock, its biometrics or its passcode, with the system's prompt, which ADR-0025 decides. Turning it off asks nothing, as the device itself turns it off without one, and taking access back must not wait.
5. **The answer:** a refusal shows under the switch, which stays where it was. After a `504` or a `502`, the page says that it could not tell whether the device changed, and follows the device for a while, as it does after an update request (`onLater`).
6. **The words:** "Drop In", as Alexa says it, and "Ghé thăm", as the robot does. Face ID's reason comes from the catalogs, as the camera's and Bluetooth's do. expo-secure-store's plugin writes it too, and gives the same: Expo runs the plugins' mods in reverse (`withMod`, @expo/config-plugins 58.0.14, read 2026-12-24), so its `false`, listed first, deleted the reason as the last to write.
7. **The simulated devices of the studio speak the cloud link 3.15:** each reports its setting off and its `privacy` class allowed, and the studio turns either off, as a person at the device would. The simulated cloud's switch, `[cloud.simulated].drop_in_service`, starts on: ai-cloud's starts off, but the development app exists to build the app against it.

## Alternatives considered

| Alternative | Why not |
|---|---|
| A switch greyed out for a device that takes none | Alexa shows none, and the app API's `drop_in` is absent for a switch that is off and for a device that takes none alike, so the app could not say why |
| The lock to turn it off too | ADR-0027 asks it to give access; the device and an admin take it back without one, and taking access back should be quick |
| Hiding the switch from members | They would not know whether they may drop in on the device, which decision 1.1 gives them |
| Passing on `passcode_not_set`, or on an error | `getEnrolledLevelAsync` already says when there is no lock; anything else that goes wrong is no consent, so it fails closed |
| Raising the app's minimum to Android 11 (API 30), where the strong pair is taken | ADR-0007 sets Android 7 (API 24): the phones of Android 7 to 10 would lose the app, to keep a pair that Android 9 and 10 do not take |
| Another library (react-native-biometrics), or a module of our own | expo-local-authentication is Expo's, versioned with SDK 58, and asks the two platforms what ADR-0025 names, but on Android 9 and 10 (above) |
| The `settings` module | It is for the settings that a device declares; the app API puts `drop_in` on the device and relays it as updates, in `devices` |

## Consequences

- Positive: the owner gives access, behind the phone's lock, where Alexa's users would look for it; the app tells the setting and the class apart before anyone tries to drop in.
- Negative / accepted trade-offs: one more native module, which needs a new build of the app; the lock is the app's alone, which the cloud cannot check (ADR-0025).
- Follow-up: the same lock before linking or removing an identity, deleting the account or a home, and handing a home over (ADR-0024, decision 8; ADR-0025), once those screens exist; starting a Drop In, and the call's screen.

## References

- [ai-platform ADR-0027](https://github.com/trungnguyen278/ai-platform/blob/main/docs/decisions/0027-drop-in.md), decisions 1, 2, 5 and 8; the app API 1.17, Dropping in.
- [ai-platform ADR-0025](https://github.com/trungnguyen278/ai-platform/blob/main/docs/decisions/0025-phone-lock-before-deleting-or-handing-over.md) and [ADR-0024](https://github.com/trungnguyen278/ai-platform/blob/main/docs/decisions/0024-changing-how-one-signs-in.md), decision 8.
- expo-local-authentication 58.0.3: `src/LocalAuthentication.ts`, its Android and iOS modules, and `plugin/build/withLocalAuthentication.js` (read 2026-12-23).
- [Amazon, Drop In settings](https://digprjsurvey.amazon.com/csad/help/node/GXEKQNFSP9QEWKAD) (read 2026-12-23).
