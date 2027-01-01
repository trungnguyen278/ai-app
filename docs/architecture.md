# Architecture

> **Status:** accepted in [ADR-0002](decisions/0002-architecture.md) (the shape), on [ADR-0001](decisions/0001-platforms-and-framework.md) (the framework). Its skeleton is built: the routes, the catalogs and the foundation of the design system in `shared`, and the `studio`. So are the client of the app API, a home's devices included, with its simulated cloud, in `shared/cloud`; the cloud's cache, in `shared/queries`; `account`: signing in with the development provider, the session, and the person's account, with its name, its languages and the other phones signed in; and the first of `homes`: the main screen, which is one home and its people; creating a home; inviting people with a link or its QR code, and the invitations not yet used; adding profiles; joining a home from a link, a pasted one, or a QR code read with `shared/scanner`; and each person's page, to rename them or remove them, or to leave; and the first of `devices`: a home's devices on its screen, online, offline, updating or needing an update, and each device's page, to rename it or remove it from the home, to follow and control its software updates, to turn its Drop In on or off, behind the phone's lock (`shared/lock`), and to give it another Wi-Fi network, through set-up that the cloud opens on it, to confirm it while the cloud holds it, and to say when to ask a device again after a request refused past a rate; and `dropins`: dropping in on a device from a home's screen, the call with mute and hang-up, and the home's records, which the owner deletes one at a time or all at once ([ADR-0012](decisions/0012-dropping-in-from-the-app.md)).

The app is how an owner reaches their devices and their home. It sets a device up, signs in to ai-cloud, manages homes and their people, changes settings and controls devices. One person builds it, for Android first and iOS from the same code (ADR-0001), and it serves every kind of device the project makes.

## Principles

1. **Modules with boundaries, in one codebase**, as in ai-cloud. Each module owns its screens, its rules and its state, and offers a public API. No module reaches into another's internals, and CI checks it.
2. **Ports and adapters, as on the robot and in the cloud.** Everything outside the app sits behind a port: a device over Bluetooth LE, ai-cloud, the phone's secure storage, its notifications, its camera. Simulated adapters serve tests, and running without a device or a cloud.
3. **Contracts come from ai-platform**, pinned at `platform/`: set-up, and the app API.
   - Types are generated from the schemas, never written by hand ([ADR-0004](decisions/0004-talking-to-the-cloud.md)).
   - Every message received is checked against its schema (SEC-14).
4. **A device is the authority on itself.** The app shows and drives what a device declares, within its owner's safety classes (SEC-8, SEC-9). It never assumes one kind of device.
5. **Secrets stay in the phone's secure storage:** the Keystore on Android, the Keychain on iOS. They are never in logs, error reports or analytics, and logs carry no content.
6. **Every text comes from a catalog**, in the owner's language (ai-platform ADR-0002). Layouts hold longer translations and larger text. The catalogs format dates, numbers and plurals, and load the parts of Intl that Hermes lacks ([ADR-0008](decisions/0008-intl-on-hermes.md)).
7. **Unreachable is a normal state.** A device out of range, a cloud that does not answer, a phone offline: each screen says what it can and cannot do then.

## The big picture

```
                 ┌──────────────── ai-app ────────────────┐
 device ◀──BLE──▶│ setup, and what the cloud may not set   │
                 │ account · homes · devices · settings    │──HTTPS──▶ ai-cloud ──control channel──▶ device
                 │ control · notifications                 │◀──push─── ai-cloud
                 └─────────────────────────────────────────┘
```

- **Near a device, over Bluetooth LE:** set-up (set-up 2.5). Later, what must not go through the cloud, such as the classes of capabilities the cloud may use (SEC-9).
- **Through ai-cloud, everything else:**
  - sign-in, homes and the devices' state;
  - the settings the cloud may change;
  - control, for which the cloud calls the device on its control channel;
  - notifications.

## Modules

| Module | Owns |
|---|---|
| `setup` | Finding a device in set-up, its code (from a QR code or typed), the SPAKE2+ session, the Wi-Fi network and first settings, and relaying the registration; set-up again on a device of the home, chosen on its page (set-up 2.5) |
| `account` | Signing in to ai-cloud, the session, the person's account: their name, their languages, and where they are signed in, to sign them out there; signing out at once, and the revocations that wait after it, sent again with a capped backoff and at the app's next start (`Revocations`, the app API 1.24); the session's waits after requests refused past a rate (`useWaits`), in memory, which end with it or with the app, after which the cloud's rate holds them |
| `homes` | Homes, their members and profiles, invitations ([ai-platform ADR-0005](https://github.com/trungnguyen278/ai-platform/blob/main/docs/decisions/0005-homes.md)) |
| `devices` | A home's devices: their kind, model, state, health and updates, their Drop In setting ([ADR-0010](decisions/0010-drop-in-setting-and-the-phone-lock.md)), a hold of the cloud's on a device, which a person of the home confirms, and what each declares; and, for `dropins` too, the wait after a request that the cloud relays to a device, refused past a rate, read from the session's waits as a page opens (`useWait`, `WaitNotice`) |
| `dropins` | Dropping in on a device: where one starts, the microphone, the call and its end, through the media port (LiveKit's rooms, the simulated cloud's, or none), and the home's records, on a page of their own, which the owner deletes one at a time or all those that have ended at once ([ADR-0012](decisions/0012-dropping-in-from-the-app.md)) |
| `settings` | A device's settings: through the cloud, or near the device for those the cloud cannot change |
| `control` | Driving a device's capabilities, within their safety classes |
| `notifications` | Registering the phone for push, and showing what the cloud sends |
| `studio` | The design system, a page for each of its parts, in both themes: in the development app only ([ADR-0003](decisions/0003-interface-and-motion.md)) |
| `shared` | Configuration, catalogs, the protocols' schemas read from `platform/`, errors, logs, the [design system](design.md), the cloud's cache and what a screen says when a read of it fails (`queries`), reading QR codes with the camera (`scanner`), for `homes` and `setup`, going back from a page that a link may have opened, with nothing behind it (`navigation`), and the rules of a name ([ai-platform ADR-0021](https://github.com/trungnguyen278/ai-platform/blob/main/docs/decisions/0021-values-people-write.md)): what every side shows of a value from outside the catalogs, which the catalogs apply to each value, and what a field keeps of a name as a person types it (`names`), and the phone's own lock, before what ai-platform's ADR-0024 and ADR-0025 guard (`lock`) |

Each module has the same shape:

```
src/<module>/
├── index.ts      what other modules may import: the only import they may make
├── domain/       its rules and types, without I/O
├── ports/        what it needs from outside
├── adapters/     the ports' implementations: real ones, and simulated ones
├── services/     its use cases, joining the domain and the ports
└── screens/      its screens and their components
```

`app/`, Expo Router's directory, holds only routes: each route renders a module's screen. Every screen then has an address, so a notification or a QR code can open it.

## How modules talk

- **Through each other's `index.ts`**, and nothing else.
- **What ai-cloud holds** goes through one query cache (TanStack Query). Screens share it, and it knows when to fetch again; no module keeps a copy of its own. A screen names the reads it shows to `Outdated`, in `shared/queries`, which says once when one failed after it had shown something, a part with nothing to show keeps why its read failed while Try again reads it (`useLoadingError`), and what a read says of now, such as that a page's item is gone or that a device is late, comes only from a read sent since the moment it is about: the screen drops a read under way as the moment comes, marks the last read once the drop has settled, and reads again (`readAnew`), which a page of one item does as it opens over a read under way, given its query's key (`useReadSinceOpened`); `homes` gives the reads of a home's screens (`homeReads`, `HOMES_READ`), and `devices` those of a home's devices (`devicesOf`).
- **Whether the phone is offline** is TanStack Query's `onlineManager`, which `followTheApp` sets from the phone. `OfflineStrip`, in `shared/queries`, at the app's root, says so once the phone has been offline for `offline_notice.delay` with the app in front, through the design system's `Strip` on every page, and tells screens through `useOffline`, which disables the buttons that only ask the cloud. No change waits for the network: mutations take `networkMode: 'always'` (ADR-0009).
- **A screen of one module that shows another's part** takes it as a slot that its route fills: the home's screen, in `homes`, shows its devices, from `devices`, which reads `homes` for the home. Every person of a home manages its devices (the app API 1.18, ai-platform ADR-0028), so `devices` and `setup` ask no role; `homes` keeps what only the owner may do, in `domain/permissions.ts`, which `dropins` reads for the records. Importing back would be a cycle, which the boundaries refuse.
- **State that is the app's own** stays in the module that owns it, or in a small store when several modules need it.
- **A device's session**, over Bluetooth LE, belongs to the module that opened it, and ends with the screen that needs it.

## Set-up, end to end

1. The owner or a member taps "Add a device" on the home (`/homes/[id]/devices/new`), reads why Bluetooth is needed, and allows it.
2. They scan the device's QR code, or type its code. `setup` scans for the set-up service, and keeps the device whose discriminator matches; a typed code, with several devices in set-up, asks for the discriminator first, so that no code is tried on another device.
3. The session: the hellos, then SPAKE2+ with the code. Every message after that is encrypted.
4. The Wi-Fi network, from the device's own scan, unless it reaches the Internet already; then the home's languages and its time zone.
5. `setup` asks ai-cloud for a challenge for the home. The device signs its registration with it, and the app relays the registration to ai-cloud, with the device's name.
6. The device is bound once ai-cloud accepts its first assertion. The app asks for its name in the home, then says it is ready once the cloud sees it online, and opens its page.

A device that is bound already, in one of the person's homes, is given its new network and nothing else, then `finish`. One in no home of theirs is taken. After an interruption, the app looks the device up in the home by its identifier, and otherwise starts again from the code the device shows then. A device chosen on its page, whose set-up the cloud opened (the app API 1.19, Opening set-up), must be the device that the session reached: its `info` gives its identifier, and another device's session ends there, leaving that device in set-up (set-up 2.4, How the app runs it).

Steps 5 and 6 need the owner's sign-in and the app ⇄ cloud protocol, which ai-platform decides. `shared/cloud` speaks the app's part of step 5 (the app API's Devices): `createDeviceChallenge`, then `registerDevice`, with an Idempotency-Key, which tells a device new to the home from one the home held already, such as a device that lost what it kept.

### The session, in `setup`

- **`domain/`**: set-up 2.5 itself, without I/O: the fragments, never more than 512 bytes (`fragments.ts`), SPAKE2+ (`spake2plus.ts`), the context, the session keys and AES-GCM (`channel.ts`), the messages, read from UTF-8 as JSON that every side can hold (`shared/protocols`' `utf8Text` and `readJson`, ai-platform ADR-0014) and checked against the schema (`messages.ts`), the set-up string and the typed code (`code.ts`), and what a session can end in (`errors.ts`). The cryptography is noble's ([ADR-0006](decisions/0006-set-up-cryptography.md)).
- **`ports/link.ts`**: what set-up needs of the radio, a link to one device's set-up service, its indications enabled: write a fragment, hear the device's, close.
- **`ports/radio.ts`**: the phone's radio: whether Bluetooth may be used (`ready`, `ask`, `blocked`, `off`, `unsupported`), asking for it, and the devices that advertise the set-up service, each a `Link` to connect. `adapters/connect.ts`' `radioFor` gives the one `[setup].radio` names: the simulated radio, or the phone's Bluetooth LE, or `NoRadio`, which says set-up is not supported, in an app without Bluetooth: the web's, Expo Go's.
- **`services/session.ts`**: the app's side. `greet` says hello and gives the device's discriminator; `exchange` runs SPAKE2+ with the code, then `info`; `Session` sends the requests, encrypted, one at a time.
  - Every message the device sends is checked: its fragments, its JSON, its schema, its `seq` and `reply_to`, its encryption. Anything else ends the session (`SessionLost`, `broken`), as does a link that ends (`ended`) or no answer within `[setup].answer_timeout` (`timeout`).
  - A device's error comes as `DeviceRefused`, with its code, and leaves the session open; a wrong confirmation of the device's, as `NotConfirmed`.
  - The app ends a session by disconnecting: it sends no error of its own.
- **`services/flow.ts`**: `SetupFlow`, the steps a person goes through, as a store that the screens read (`subscribe` and `current`): finding the device, the exchange, the network, the settings, the registration and `finish`, and each failure the screens name. It sends no `configure` and no `register` to a bound device, and drops the session once it ends. Closed while it waits, it lets go of whatever it got meanwhile. It tells the cloud's failures and the phone's radio's from the device's by where they come from: each request to the cloud is wrapped, and only those leave the device's session open; each question to the phone's radio (`state`, `allow`, `scan`) is wrapped too, and its failure is `radio`, the phone's own, whose "Try again" asks for Bluetooth again.
- **`screens/`**: `SetupScreen` and its steps; `RadioProvider`, which the app's root fills with `radioFor`'s radio; and `SimulatedDevicesScreen`, the studio's page of the simulated devices' screens, their codes and QR codes, whether each is bound or held, and the button by which one loses what it keeps.
- **`adapters/bluetooth/`**: the phone's radio, Bluetooth LE ([ADR-0001](decisions/0001-platforms-and-framework.md)). `radio.ts`' `BluetoothRadio` scans for the set-up service, connects, learns the size of a write and turns on Answer's indications before the first write, all within `[setup].connect_timeout`, else lets the device go; its link writes one fragment per write with a response, ends when the device disconnects, and ends a write that the device does not confirm within `[setup].write_timeout`. It speaks to a `Central` (`central.ts`), the few GATT operations set-up uses. `phone.ts`' `PhoneCentral` is react-native-ble-manager's, loaded only where its native module is: Android's runtime permissions, the MTU that Android asks for, and on an iPhone the length of a write without a response. Before Android 12 it reads the Location setting too, through the app's own Expo module `modules/location-setting`, since a scan finds nothing while Location is off ([ADR-0007](decisions/0007-bluetooth-le-library.md)).
- **`adapters/simulated/device.ts`**: a device in set-up, in memory, as the robot runs it: its code and discriminator, drawn again after a failed attempt; one session at a time; its networks, settings and key; and every error the protocol names. Its set-up opens and closes as the robot's does, and once registered it reaches the simulated cloud, if that is the server its registration names. `adapters/simulated/radio.ts` hears those that advertise.

## Security and privacy

- **The owner's session** lives in secure storage: its refresh token, under a name of the cloud's own; its access token only in memory. A refresh token set apart for its revocation after a sign-out waits there too, under that name and `.revoking`, until the cloud has answered it: it never signs anyone in.
  - Only while the phone is unlocked, and never restored to another phone (iOS's `WHEN_UNLOCKED_THIS_DEVICE_ONLY`); Android's Keystore keeps it out of backups.
  - Android loses it when the app is uninstalled, and the owner then signs in again.
  - A read guarded by biometrics blocks the interface, so none happens on the path that starts the app.
  - On the simulated cloud, which forgets its sessions when the app stops, the session is kept in memory too.
- **What the app receives,** from a device or from the cloud, is read from its bytes: as UTF-8, a byte order mark refused, then as JSON that every side can hold (`shared/protocols`' `utf8Text` and `readJson`, ai-platform ADR-0014), then checked against its schema. What the app sends the cloud is written as JSON that every side can hold too (`writeJson`): a request with a lone surrogate, which a field can be pasted, is not sent. An answer of the cloud comes as fetch's bytes, not its text, which repairs what is not UTF-8; its limit, `[cloud].answer_limit`, counts them. The transport carries them, and `exchange` reads a body where it reads one: never that of an answer that says the cloud cannot serve.
  - The limit holds as the bytes come: the transport reads fetch's body as a stream, and aborts the fetch at the chunk that passes the limit, before the rest arrives; an answer that says a longer length is refused unread. It needs a fetch whose body is a stream, as the Fetch Standard's is: SDK 58's global fetch, `expo/fetch` on Android and iOS. React Native's own, which `EXPO_PUBLIC_USE_RN_FETCH` would restore, has none.
- **TLS on every connection to the cloud** (SEC-1). Plain HTTP only to a development cloud on the developer's own machine.
  - A build whose cloud's address is `http://` lets the phone's system reach that host alone without TLS, from `app.config.ts`: Android's network security configuration, in a release build, and iOS's App Transport Security, with why the app reaches the local network.
  - Any other build refuses plain HTTP on Android, before Android 9 too. A debug build keeps it for its development server, as React Native's template has it, and so does iOS's local networking, from Expo's template.
- **Permissions** (Bluetooth, the camera, notifications) are asked for when first needed, with the reason in the owner's language.
- **Logs and error reports** carry no secrets and no content: no codes, tokens, Wi-Fi passwords or conversations.

## Testing

- **Unit and component tests:** Jest, with Expo's `jest-expo` preset, and React Native Testing Library.
- **Protocols:** set-up's exchange is replayed from ai-platform's examples, byte for byte.
- **ai-platform's vectors** (`platform/vectors/`, in `tests/shared/vectors.test.ts`), which ai-cloud and ai-robot run too: every text of `reading.json` through set-up's reader and the app API's, each from the bytes its transport gives, and every message of `validating.json` of set-up and the app API through the generated checks, each within its file's `seconds`.
- **A simulated device:** the device's side of set-up 2.5, as the robot speaks it (ai-robot's `modules/setup.py` and `core/setup_session.py`), in TypeScript, behind the Bluetooth LE port. Set-up then runs end to end in tests, and on a phone with no robot nearby.
- **A simulated cloud:** the app API in memory, behind the transport of `shared/cloud`. ai-platform's examples are replayed against it, as against ai-cloud.
  - It verifies a device's registration as ai-cloud does, and the tests' robot (`tests/shared/cloud/robot.ts`) signs registrations with a key of its own.
  - It plays what the app sees of a device's own side: a device opens its control channel with the key it registered and says what it is (`connectDevice`), or stops (`disconnectDevice`); it reports a Drop In setting, the classes it allows, or set-up opening and closing on it (`reportDropIn`, `reportAllowedClasses`, `reportSetup`), and answers a request that the cloud relays, `setup.open` among them. The studio's simulated devices speak the cloud link 3.17 through it: each asks for a token naming the registration that it signed last at its next attempt, as the robot's link does, after a wait drawn up to its `reconnect_max` (`[setup.simulated]`), or, held by its home, between half of it and it. Held, it closes the set-up that it opened by itself, unless a session runs or someone asked for it, and its face says that it connects for `bind_timeout` after a set-up that registered it, before it shows held. Bound, it keeps its updates, its owner's choices and its Drop In setting from one session to the next; held or removed, it forgets its owner's choices, an install that they chose and that waits, and its Drop In setting, and keeps its other installs, as the robot does (ai-robot `modules/updates.py`, `_forget`). The studio has a device lose what it keeps, as when its card is replaced, so that a set-up from another home leaves it held, and the development app shows a held device.
  - It drops in as ai-cloud does: the device is asked to join (`startDropIn`), the cloud's rooms are in memory (`rooms.ts`), where the app's simulated media joins as a guest, and a Drop In ends as the app API says, on what the device ends (`endConversation`) and on what stops allowing it. Its records go `[cloud.simulated].drop_in_retention` after their start.
- **End to end:** Maestro, on an Android emulator and the iOS simulator, once the first flows exist.
- **Boundaries:** dependency-cruiser in CI, as import-linter does in ai-cloud.

## Configuration

- **What someone may tune** (a timeout, a retry, a limit, a colour) is in the app's configuration, required and commented. It comes as one file for every build, then a file for each environment: development, with the simulated device and cloud, and production.
- **What belongs to one machine,** such as the address of a developer's own cloud, goes in `config/local.toml`, which git ignores; a cloud's address may come from the environment instead (`AI_APP_CLOUD_ADDRESS`). Without one, the app runs on the simulated cloud.
- **The links that open the app:** a release's machine names their host beside the cloud (`[cloud].links_host`, or `AI_APP_LINKS_HOST`), and `app.config.ts` writes from it Android's verified intent filter for `https://<host>/join` and iOS's associated domain (ai-platform ADR-0022, decisions 3 and 5), and only a build whose `[app].claims_links` is true may name one, which the development app's is not ([ADR-0011](decisions/0011-the-links-a-build-claims.md)). The app shares the link that the cloud gives with each invitation; the simulated cloud builds it from `[cloud.simulated].pages`, as ai-cloud from its pages' address. The development app claims no host, and its scheme and identifiers are its own (`vn.io.orbitai.app.dev`).
- **Settings are checked** when the app starts or is built: against `config/schema.json`, then, for a rule between two settings that JSON Schema cannot state, by the loader in `app.config.ts`, such as an `http://` cloud only with `plain_http` (SEC-1), a links' host only with an `https://` cloud, and settings that a limit of a protocol bounds, which the loader names once, pointing to the limit: a device's page follows a request at least as long as the app API's `device_answer_timeout`, the app waits longer than it for the cloud's answer, and the simulated cloud waits no longer; and the app waits for each answer of a device in set-up longer than set-up's `join_timeout` (set-up 2.4, Limits); a simulated device allows no more failed attempts than set-up's `attempts` (2.5, Limits); a device's page follows a confirmation longer than a simulated device held waits (`follow_after_confirm` above `[setup.simulated] reconnect_max`), and says that it connects longer than it waits to ask again (`bind_timeout` above `reconnect_max`, ai-robot ADR-0037, decision 7); and the simulated cloud relays to a device no more than the app API's `device_relay_rate` (1.22, Limits).
- **The app holds no secret of the project's:** the cloud keeps the providers' keys.
- **The name people see** comes from one setting.

## Builds and releases

- **Expo generates** the Android and iOS projects from the configuration (ADR-0001).
- **Android** is built on Windows, and in CI.
- **iOS** is built for the simulator in CI, from the first code.
- **Releases:** Android first, to the owner's phone, then to other people's phones (ADR-0001). iOS comes when an owner needs it.

## Repository layout

```
ai-app/
├── platform/        ai-platform, pinned
├── app/             routes (Expo Router), each rendering a module's screen
├── src/
│   ├── shared/
│   ├── setup/  account/  homes/  devices/  dropins/
│   └── settings/  control/  notifications/
├── modules/         the app's own native modules (Expo's local modules)
├── config/          the app's settings, per environment
├── assets/          icons, fonts and images
├── tests/           per module, and end to end against a simulated device and cloud
└── docs/
```

## Decisions

| ADR | Decides |
|---|---|
| [0001](decisions/0001-platforms-and-framework.md) | The platforms and the framework: React Native with Expo, Android first |
| [0002](decisions/0002-architecture.md) | This architecture |
| [0003](decisions/0003-interface-and-motion.md) | The interface: the robot's visual language, in motion |
| [0004](decisions/0004-talking-to-the-cloud.md) | Talking to ai-cloud: types and checks made from the protocol, one client, a session in secure storage |
| [0005](decisions/0005-checks-for-every-definition.md) | The app API's checks: one for every definition |
| [0006](decisions/0006-set-up-cryptography.md) | Set-up's cryptography: noble's libraries, in JavaScript, and the phone's randomness |
| [0007](decisions/0007-bluetooth-le-library.md) | The Bluetooth LE library: react-native-ble-manager, behind the radio port |
| [0008](decisions/0008-intl-on-hermes.md) | Intl on Hermes: FormatJS's polyfills of what the catalogs need, loaded by them |
| [0009](decisions/0009-the-phone-offline.md) | The phone offline: one strip across the app, and no change held for later |
| [0010](decisions/0010-drop-in-setting-and-the-phone-lock.md) | A device's Drop In setting, behind the phone's lock |
| [0011](decisions/0011-the-links-a-build-claims.md) | The links a build claims: one setting for each build, one file for the paths |
| [ai-platform 0007](https://github.com/trungnguyen278/ai-platform/blob/main/docs/decisions/0007-catalogs.md) | The catalogs: Unicode MessageFormat 2, one JSON file per language |
| [ai-platform 0008](https://github.com/trungnguyen278/ai-platform/blob/main/docs/decisions/0008-sign-in.md), [0009](https://github.com/trungnguyen278/ai-platform/blob/main/docs/decisions/0009-people-in-a-home.md) | The owners' sign-in, and the people in a home, which the app API carries ([`platform/protocols/app/`](https://github.com/trungnguyen278/ai-platform/blob/main/protocols/app/README.md)) |
