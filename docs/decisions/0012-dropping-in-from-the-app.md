# 0012 — Dropping in from the app: where it starts, a call that lasts while its screen shows, LiveKit behind a port

- **Status:** Accepted (delegated to the developer, 2026-12-24)
- **Date:** 2026-12-24
- **Revised:** 2026-12-25, for the app API 1.20 (ai-platform ADR-0030): `POST …/drop-ins:deleteEnded` deletes at once the records of all the home's Drop Ins that have ended, for the owner alone, and a Drop In under way goes on, with its record; the Context's "No request deletes a home's records together" and the Consequences' "The owner deletes the records one at a time", with its follow-up, no longer hold. The owner deletes them on the records' page, "Delete all" at the top of the records, which the app shows as a button, since its pages have no menu where Alexa's Recents page and Android's call history keep theirs; the phone's own dialog asks first, in the words of Android's "Clear call history?", and says that a Drop In under way goes on ([dev log, 2026-12-25](../devlog/2026-12.md)).

## Context

- **The app API 1.17, Dropping in** (ai-platform ca8ac50; ai-platform ADR-0027):
  - `POST …/drop-ins` starts a Drop In on a device. Once the device has joined the room, it answers `201` with the person's own token for the room, `media.livekit`. Sound only (decision 4).
  - `:end` ends it, and is idempotent.
  - When the room closes, "the app reads the Drop In" for why it ended.
  - The home keeps records of who dropped in and when. A member reads only their own, and only the owner deletes one (PRIV-4).
  - `DELETE …/drop-ins/{drop_in_id}` deletes one record. No request deletes a home's records together.
  - A Drop In lasts until, among other ends, the person hangs up or its `longest` passes ("It lasts").
- **Alexa,** the prior art that ADR-0027 names (Amazon's help, read 2026-12-24):
  - [Use Drop In](https://digprjsurvey.amazon.com/csad/help/node/GPGLKUJR6Z3FX4LY): More, Communicate, the Drop In icon, then the device's name. "To end the Drop In, touch the screen and select Hang Up."
  - [Calling and Drop In History](https://digprjsurvey.amazon.com/csad/help/node/TTg9ffDTvljsyKR1Tj): More, Communicate, then the Recents icon, apart from Drop In's. It keeps "up to the last 90 days". A swipe removes one, and the Recents page's menu all of them: "Remove all Calling and Drop In history".
- **The app has no Communicate tab and no More menu.** A home's screen is where its devices are.
- **LiveKit's React Native SDK** (@livekit/react-native 3.2.0, its README, read 2026-12-24):
  - It needs native modules, which a development or store build has. The web and Expo Go do not.
  - `registerGlobals()` runs once, as the app starts.
  - `AudioSession.startAudioSession()` runs before `room.connect`, and `stopAudioSession()` after the room is left.
  - Its Expo plugin's README sets up `@livekit/react-native-expo-plugin` and `@config-plugins/react-native-webrtc`.
- **The microphone:**
  - WebRTC asks for the microphone only when it opens it, which would be after the device has already chimed.
  - iOS asks once: "After a user responds to a recording permission prompt from your app, the system remembers their choice and won't prompt them again" (Apple, `requestRecordPermission`, read 2026-12-24).
  - Android answers `never_ask_again` once the person does not want to be asked again (React Native 0.89's PermissionsAndroid, updated 2026-12-09, read 2026-12-24).
- **A call that goes on in the background** takes a foreground service on Android and CallKit on iOS, as LiveKit's example app has them (its `callservice`, read 2026-12-24). This app has neither.

## Decision

1. **A module of its own, `src/dropins`:** starting a Drop In, the call and the records, behind a media port. The home's screen gives it a slot. The devices module does not import it.
2. **Where it starts, and where its records are:** a Drop In section on a home's screen, as Alexa's Communicate holds Drop In and, apart, its Recents. Alexa's steps, without the Communicate tab that the app does not have:
   - "Drop In", shown while one of the home's devices takes one, opens the home's Drop In page: each device, with a button, or the reason it takes none now (its setting off, its owner's `privacy` class off, offline);
   - "Drop In history", always shown, opens the home's records, a page at a time.
   The records stay in reach when no device takes a Drop In: the service's switch off, a device that takes none, or the device removed from the home. They protect the people at the devices.
3. **The call screen:**
   - the device's name, "Dropping in on …" until the device has joined, then Mute or Unmute, and Hang up;
   - once the Drop In has ended other than by the person, why, and Done.
   The screen stays lit until the Drop In ends, and may sleep once it shows why. Leaving the screen, or the app, hangs up: the app holds no call in the background, and so leaves open no microphone that the person forgot.
4. **The microphone is asked before the start,** so that a device never chimes for a phone that cannot speak:
   - refused, the page says so;
   - refused for good, which only the phone's settings undo, it offers to open them.
   The page reads the microphone again, without asking, as the app comes back to the front, and drops its notice once the microphone is the app's. Android has an app check a permission each time it needs one, since the person can change it in the settings (Android's "Request runtime permissions", read 2026-12-24).
5. **Hanging up leaves the room, then sends `:end`.** The person stops being heard at once, without waiting on the cloud. An `:end` that fails, the phone offline, leaves no microphone open: the device's Drop In then lasts at most until its `longest` passes.
   When the room closes, the app reads the Drop In:
   - if it has ended, the screen shows the cloud's reason;
   - if it is still under way, or the read fails, the app ends it and says the connection was lost.
   A room that closes while the phone joins it is handled the same way.
6. **The media port has three adapters:**
   - LiveKit, loaded only where its native modules are;
   - the simulated cloud's rooms, which LiveKit cannot reach;
   - none, on the web and in Expo Go, where the page says that this app cannot drop in.
7. **The build's permissions:**
   - The two plugins named above give the microphone's reason from the catalogs.
   - `android.blockedPermissions` removes what LiveKit's and WebRTC's manifests ask for and the app never uses (Expo's guide to permissions, read 2026-12-24):
     - `SYSTEM_ALERT_WINDOW`, to draw over other apps. A debug build keeps it: Expo's template declares it again in its debug manifest (its bare template at sdk-58, read 2026-12-24), which outranks the main one, whose removal then leaves it;
     - `WAKE_LOCK`: no library takes a wake lock, and expo-keep-awake keeps the screen lit with the window's `FLAG_KEEP_SCREEN_ON`, which needs no permission;
     - `FOREGROUND_SERVICE`: WebRTC's one service is for sharing the screen, which the app never does.
     These were read in the sources of @livekit/react-native 3.2.0, @livekit/react-native-webrtc 150.2.0, expo-keep-awake 58.0.4, and in the classes of WebRTC's Android library 150.7871.04 and of audioswitch (2026-12-24).
   - A library's manifest merges into the app's only in Gradle's build, which no test sees. CI checks the debug build's declarations against the list in `scripts/android-permissions.mjs`, with `aapt2 dump permissions`. A library that adds one fails the check.
   - expo-camera writes the same microphone reason. Its `false` would delete the key that WebRTC's plugin writes, since Expo runs the plugins' mods in reverse.
8. **The simulated cloud speaks Dropping in,** and so do the studio's simulated devices:
   - rooms with guests;
   - each refusal, in the app API's order;
   - the ends, which follow what allows a Drop In;
   - the records, with `[cloud.simulated].drop_in_retention`;
   - for each studio device, a muted microphone, who is dropping in, and the touch that ends it.
9. **No video.** ADR-0027 keeps video Proposed. The app asks for no camera in a call, and publishes none.

## Alternatives considered

| Alternative | Why not |
|---|---|
| A Communicate tab, as Alexa's | The app has no tab bar. A tab for one feature would move every other screen, which is a product choice that the Drop In does not need |
| Drop In on each device's page alone | Alexa starts from a list of devices. A home's page already lists them, and the records are the home's |
| A call that goes on in the background (foreground service, CallKit) | A native service for each platform, and a microphone open that the person may have forgotten. A Drop In is short, and the device shows that it is under way |
| Letting WebRTC ask for the microphone as it opens it | The device has already joined and chimed by then. Refused, the call would be silent on the phone's side |
| Ending the Drop In on the room's close without reading it | The app API says to read it. The read gives why it ended, such as the device muted or the service switched off |
| A WebView or another SDK | ADR-0027 names LiveKit's rooms, and LiveKit's React Native SDK is its own |

## Consequences

- Positive:
  - The Drop In works the same on the simulated cloud and on a real one, and its screens are tested without a phone.
  - No call outlives its screen.
- Negative / accepted trade-offs:
  - Leaving the call screen, even to look at something else in the app, hangs up.
  - The owner deletes the records one at a time. Alexa's "Remove all" needs a request that deletes a home's records together, which the app API 1.17 does not have: ai-platform's spec comes first.
  - Expo Go and the web cannot drop in.
- Follow-up:
  - Video, once ai-platform ADR-0027 accepts it.
  - A phone check of the sound, the Android audio session (`communication`) and iOS's microphone reason.
  - "Remove all" of a home's records, once the app API has a request for it.

## References

- The app API 1.17, Dropping in, and the cloud link 3.15, Drop In (ai-platform ca8ac50); [ai-platform ADR-0027](https://github.com/trungnguyen278/ai-platform/blob/main/docs/decisions/0027-drop-in.md).
- Amazon: [Use Drop In](https://digprjsurvey.amazon.com/csad/help/node/GPGLKUJR6Z3FX4LY), [Calling and Drop In History](https://digprjsurvey.amazon.com/csad/help/node/TTg9ffDTvljsyKR1Tj) (read 2026-12-24).
- Android: [Request runtime permissions](https://developer.android.com/training/permissions/requesting), [AAPT2](https://developer.android.com/tools/aapt2) (read 2026-12-24).
- LiveKit: [client-sdk-react-native's README](https://github.com/livekit/client-sdk-react-native/blob/main/README.md), [its Expo plugin's README](https://github.com/livekit/client-sdk-react-native-expo-plugin/blob/main/README.md), [react-native-webrtc](https://github.com/livekit/react-native-webrtc) (read 2026-12-24).
- Apple: [`requestRecordPermission(completionHandler:)`](https://developer.apple.com/documentation/avfaudio/avaudioapplication/requestrecordpermission(completionhandler:)) (read 2026-12-24).
- React Native: [PermissionsAndroid](https://reactnative.dev/docs/permissionsandroid) (0.89, read 2026-12-24).
- Expo: [permissions, `blockedPermissions`](https://docs.expo.dev/guides/permissions/) (read 2026-12-24).
