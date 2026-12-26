# Architecture decision records (ADRs)

Each significant decision is a short file: context, decision, alternatives considered and consequences — so that years from now we still know **why**.

- Template: [0000-template.md](0000-template.md). How to write one: the `adr` checklist (`.claude/skills/adr/SKILL.md`).
- Never rewrite an accepted ADR's text. A later change is recorded in the ADR's header, in its status or a line under its date, and named in its row below: a new ADR that supersedes it, wholly or in part (`Supersedes:` in the new one, `Superseded by` in the old one's status); a new ADR that amends it, adding to it or changing some of its details without replacing it, the two naming each other (`Amends:` and `Amended by:`); or a dated item in its `Revised:` line, for a detail that changes with no new decision, such as a fact that a protocol's new minor or a library's new release changes, or a refinement accepted after a review, the text staying as it was. This repository marks only its own ADRs; how: the `adr` checklist, step 6.
- These are the app's own decisions. A decision that spans repositories, such as a protocol, is recorded in [ai-platform's decisions](https://github.com/trungnguyen278/ai-platform/tree/main/docs/decisions); cite it as "ai-platform ADR-NNNN".

| # | Decision | Status | Date |
|---|---|---|---|
| [0001](0001-platforms-and-framework.md) | Platforms and framework: React Native with Expo, Android first | Accepted; amended by [0007](0007-bluetooth-le-library.md) | 2026-10-29 |
| [0002](0002-architecture.md) | The architecture: modules with ports and adapters, as on the robot and in the cloud | Accepted | 2026-10-29 |
| [0003](0003-interface-and-motion.md) | The interface: the robot's visual language, in motion | Accepted | 2026-10-30 |
| [0004](0004-talking-to-the-cloud.md) | Talking to ai-cloud: types and checks made from the protocol, one client, a session in secure storage | Accepted; amended by [0005](0005-checks-for-every-definition.md) | 2026-11-04 |
| [0005](0005-checks-for-every-definition.md) | The app API's checks: one for every definition | Accepted | 2026-11-04 |
| [0006](0006-set-up-cryptography.md) | Set-up's cryptography: noble's libraries, in JavaScript, and the phone's randomness | Accepted (delegated); revised for its follow-up's measure of scrypt | 2026-11-12 |
| [0007](0007-bluetooth-le-library.md) | The Bluetooth LE library: react-native-ble-manager, behind the radio port | Accepted (delegated); revised for the report upstream and for react-native-ble-manager 14.1.0 | 2026-11-21 |
| [0008](0008-intl-on-hermes.md) | Intl on Hermes: FormatJS's polyfills, loaded by the catalogs | Accepted (delegated) | 2026-11-21 |
| [0009](0009-the-phone-offline.md) | The phone offline: one strip across the app, and no change held for later | Accepted; revised for ai-app#53, for the reviews of ai-app#54 and of #56 and #57, and for the app API 1.24 | 2026-12-10 |
| [0010](0010-drop-in-setting-and-the-phone-lock.md) | A device's Drop In setting, behind the phone's lock | Accepted (delegated); amended by [ai-platform ADR-0028](https://github.com/trungnguyen278/ai-platform/blob/main/docs/decisions/0028-a-home-without-admins.md) (decision 2) | 2026-12-23 |
| [0011](0011-the-links-a-build-claims.md) | The links a build claims: one setting for each build, one file for the paths | Accepted (delegated) | 2026-12-23 |
| [0012](0012-dropping-in-from-the-app.md) | Dropping in from the app: where it starts, a call that lasts while its screen shows, LiveKit behind a port | Accepted (delegated); revised for the app API 1.20's deletion of the ended records at once | 2026-12-24 |
