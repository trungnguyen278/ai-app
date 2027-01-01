# ai-app

> **Status:** new. The skeleton runs: its screens, in English and Vietnamese, on the [design system](docs/design.md): colour, type and motion, which the development app shows in a studio. CI checks it, and builds it for Android and the iOS simulator. Decided: React Native with Expo, Android first ([ADR-0001](docs/decisions/0001-platforms-and-framework.md)), the [architecture](docs/architecture.md) ([ADR-0002](docs/decisions/0002-architecture.md)), and the interface, in the robot's visual language ([ADR-0003](docs/decisions/0003-interface-and-motion.md)). People sign in with the development provider, on a simulated cloud or a development one, and see their account, where they change their name and languages, see where they are signed in and sign other phones out ([ADR-0004](docs/decisions/0004-talking-to-the-cloud.md)); deleting it comes next. They create homes, invite people with the cloud's link or its QR code, add profiles, join a home from a link or by scanning the code, rename people, remove them, and leave; handing a home over comes next. They see a home's devices, online or not, updating or needing an update, and the owner and the members rename them, remove them from the home, and install their software updates, cancel them, and choose how each device updates, over the app API 1.16, whose names every side shows alike and keeps trimmed ([ai-platform ADR-0021](https://github.com/trungnguyen278/ai-platform/blob/main/docs/decisions/0021-values-people-write.md)), and whose dates each phone shows in its own time zone. The owner and the members turn a device's Drop In on, behind the phone's lock, and off, as the app API 1.18 has it ([ADR-0010](docs/decisions/0010-drop-in-setting-and-the-phone-lock.md), amended by ai-platform ADR-0028). People of the home drop in on a device from the home's screen, with sound alone, mute and hang up, and read the home's records of who dropped in, on a page that stays in reach once no device takes one, which the owner deletes, one at a time or all those of the Drop Ins that have ended at once, as the app API 1.20 has it ([ADR-0012](docs/decisions/0012-dropping-in-from-the-app.md)): a development or store build joins the cloud's room through LiveKit, the development app the simulated cloud's, and Expo Go and the web say that this app cannot drop in. The owner and the members add a device to a home: its QR code or typed code, its Wi-Fi network, the home's languages and time zone, its registration at the cloud, its name, then ready; and give a device of the home another Wi-Fi network from its page, which asks the cloud to open set-up on it (the app API 1.19), over set-up 2.5, whose client is tested against ai-platform's examples ([ADR-0006](docs/decisions/0006-set-up-cryptography.md); [dev log](docs/devlog/2026-11.md)). A device that the cloud holds, since someone outside the home set it up again after it lost its data, shows as needing confirming, and the owner or a member confirms it, once the phone has asked whether it is with them, or removes it (the app API 1.21). A request that the cloud relays to a device, refused past a rate, says when to try again, and is offered again only then, on the page opened again meanwhile too (the app API 1.22); the requests that a device takes follow the version of its latest session at the cloud, and, while it needs an update, its update follows the hello that the cloud refused (the app API 1.23). Signing out is at once, and the cloud's session ends even when the cloud cannot answer then: the phone sends the revocation again later, and at its next start; a change sent again after a server error keeps its first key, and a refresh is sent again at once (the app API 1.24). A development or store build finds devices over the phone's Bluetooth LE ([ADR-0007](docs/decisions/0007-bluetooth-le-library.md)), tried on an Android phone with the robot; the development app sets up simulated devices, whose codes its studio shows, and which it has lose what they keep, so that one set up from another home is held, and Expo Go and the web say that set-up is not supported.

The owner's app for the project's AI devices, the first of which is [ai-robot](https://github.com/trungnguyen278/ai-robot), a mobile robot with an expressive face that people talk to. With it, an owner sets a device up, brings the people of their home in, changes a device's settings and controls it. The app signs in to [ai-cloud](https://github.com/trungnguyen278/ai-cloud), which registers the devices it sets up.

## What it does

The protocols it speaks, and their requirements, are defined in [ai-platform](https://github.com/trungnguyen278/ai-platform), with the decisions behind them: set-up with a device (`platform/protocols/setup/`), and the app API, its link to the cloud (`platform/protocols/app/`).

- **Set-up.** It finds a device waiting to be set up, over Bluetooth LE, and opens a session secured by the code the device shows. It gives the device its Wi-Fi network, its first languages and its time zone, then relays the device's registration to ai-cloud, which binds the device into the home the owner chose (SEC-3, [ai-platform ADR-0005](https://github.com/trungnguyen278/ai-platform/blob/main/docs/decisions/0005-homes.md)).
- **Homes and their people.** The owner signs in to ai-cloud. A home has one owner, members who manage its devices, and profiles for people who never sign in (ai-platform ADR-0005, ADR-0028).
- **Settings.** It shows and changes a device's settings over Bluetooth LE, such as its languages, and which classes of capabilities the cloud may use: a setting the cloud itself cannot change (SEC-9).
- **Drop In.** A person of the home talks through a device with whoever is near it, as on Alexa, while the device's setting and its owner allow it (ai-platform ADR-0027).
- **Control.** It drives what a device offers, within the safety classes its owner allows (SEC-8, SEC-9).
- **Notifications.** It tells the owner what the cloud pushes, such as a device that needs an update.
- **For every device, in the owner's language.** It handles each kind of device through what the device declares, and every text comes from a catalog, Vietnamese first ([ai-platform ADR-0002](https://github.com/trungnguyen278/ai-platform/blob/main/docs/decisions/0002-languages.md)).

## Repository layout

```
ai-app/
├── app/         Routes (Expo Router), each rendering a module's screen
├── src/         The modules, and shared beneath them (docs/architecture.md)
├── modules/     The app's own native modules, as Expo's local modules
├── locales/     The catalogs: one file per language, English the source
├── config/      The app's settings: base.toml, and a file per environment
├── tests/       By module, and the routes
├── docs/        The architecture, decision records (ADRs) and the dev log
├── platform/    ai-platform, pinned: the protocols, the catalogs' rules, the decisions that span the repositories
└── .claude/     Task checklists for AI assistants (see AGENTS.md)
```

Clone with `git clone --recurse-submodules`, or run `git submodule update --init` after a plain clone.

## Development

It needs Node.js, at the version `.nvmrc` names. Copy `.env.example` to `.env`; it names the configuration's environment.

```sh
npm ci                # the dependencies, as package-lock.json has them
npx expo start        # then scan the QR code with Expo Go, on an Android phone
```

In the development app, the studio opens from the header of the homes screen: it shows the design system in both themes ([docs/design.md](docs/design.md)).

Expo Go runs the app, but not the native code it adds, such as Bluetooth LE: there, set-up says it is not supported. A development build runs all of it: `npx expo run:android`, with an Android phone connected over USB, which on Windows needs Android Studio, for its SDK, and JDK 17. In the development environment, set-up finds simulated devices; `radio = "bluetooth"` in the `[setup]` table of `config/local.toml` makes it look for real ones. A build carries its configuration: a change to `config/` needs a new build.

The checks, as CI runs them, which also builds the app for Android and for the iOS simulator:

```sh
npm run protocols -- --check   # the protocols' types and checks, as platform/'s schemas make them
npm run typecheck
npm run lint          # ESLint, and Prettier's formatting
npm run boundaries    # the modules' boundaries (dependency-cruiser)
npm test              # Jest, with the catalogs' checks, MF2's test suite and ai-platform's vectors
```

After moving the pin of `platform/`, `npm run protocols` makes the protocols' types and checks again, in `src/shared/protocols/generated/` ([ADR-0004](docs/decisions/0004-talking-to-the-cloud.md)).

The configuration is `config/base.toml`, then the environment's file in `config/environments/`, then an optional `config/local.toml` for one machine, which git ignores. Every value is required, and is checked when the app starts or is built.

The app talks to a simulated cloud, the app API in memory, unless the machine that builds it names a cloud: `address` in the `[cloud]` table of `config/local.toml`, or `AI_APP_CLOUD_ADDRESS` (`.env.example`). In the development environment, a developer's own cloud may be reached over `http://`: the build lets Android and iOS reach that host, and no other, without TLS, so another address needs another build.

A release build opens an invitation's link, `https://<host>/join#<code>`, without a page when its machine names that host beside the cloud: `links_host` in the `[cloud]` table of `config/local.toml`, or `AI_APP_LINKS_HOST` (`.env.example`), never committed ([ai-platform ADR-0022](https://github.com/trungnguyen278/ai-platform/blob/main/docs/decisions/0022-hostnames.md), decision 5). The host must serve the files that Android and Apple read to verify it. The development app claims no host, and has its own identifiers and scheme, `vn.io.orbitai.app.dev`, so that both apps can be on one phone.

## Documentation

- [docs/architecture.md](docs/architecture.md) — modules, ports and adapters, set-up end to end, testing
- [docs/design.md](docs/design.md) — the design system: colour and the tone, type, space and corners, the studio
- [docs/](docs/README.md) — the app's own decisions and its dev log
- [ai-platform](https://github.com/trungnguyen278/ai-platform) — the protocols, and the decisions that span the repositories
- [CONTRIBUTING.md](CONTRIBUTING.md) — branches, commits, documentation, secrets, licensing

## Related repositories

| Repository | What it is |
|---|---|
| [ai-robot](https://github.com/trungnguyen278/ai-robot) | The robot: hardware, software, face, firmware |
| [ai-cloud](https://github.com/trungnguyen278/ai-cloud) | The cloud side of the devices: their AI, their tokens, set-up's registration, updates |
| [ai-platform](https://github.com/trungnguyen278/ai-platform) | What the repositories share: the protocols, and the decisions that span them |

## License

Released under the [MIT License](LICENSE).
