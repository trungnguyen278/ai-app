# 0009 — The phone offline: one strip across the app, and no change held for later

- **Status:** Accepted. The owner agreed on 2026-12-10, choosing the strip's Vietnamese texts.
- **Date:** 2026-12-10
- **Revised:**
  - 2026-12-10, for ai-app#53: the Context and the References name `readAnew`, and the References `useReadSinceOpened` too, in place of `useReadSince`; rewritten in place before the rule of 2026-12-24 (a865cb0).
  - 2026-12-11, for the review of ai-app#54: decision 1: what the strip says on the app's return to the front, and what counts as the background. Rewritten in place before the rule of 2026-12-24, with a note under it on its first text (c08b8cd).
  - 2026-12-23, for the review of ai-app#56 and #57: decision 1: back in front, the delay counts again from the return, and on Android a system dialog over the app is the background, in a second note under it (0d13483).
  - 2026-12-26, for the app API 1.24: decision 6: a sign-out's revocation is the one request held for later: the phone is signed out at once, and sends it again by itself after no answer, a `429` or a `5xx`, with a capped backoff, and at its next start, since it changes nothing that a person may no longer want, and ends a session that must not outlive the sign-out. A change that the person sends again, after no answer, a busy `409` or a `5xx`, keeps the Idempotency-Key that it was first sent with, so that the keys also stop a change made twice when the person tries again, which the app does not do by itself; a change altered meanwhile is a new one.

## Context

- **The app knows when the phone is offline, and says nothing.** `followTheApp` (`src/shared/queries`) gives TanStack Query's `onlineManager` what expo-network says, as TanStack's React Native guide wires it: offline only when the phone says it has no network (`isConnected === false`). Offline, a read waits, `fetchStatus: 'paused'`, and goes on when the phone comes back (TanStack Query, Network Mode, `online`, the default). Pages show what the cache holds, or their skeletons, and nothing says why.
- **A change pressed offline waits too, without end.** A mutation that cannot start pauses before its first try and runs when the phone comes back (@tanstack/query-core 5.105.3, `retryer.js`: `pause(canStart).then(run)`); mutations are "retried in the same order when the device reconnects" (TanStack Query, Mutations). Its button stays busy meanwhile, and the change goes out whenever the phone returns, perhaps after the person has left the page or changed their mind. It is held in memory only: an app closed meanwhile drops it unsaid (the same guide: persisting needs a plugin and a default `mutationFn`).
- **What the pages say of reads that fail** (`docs/design.md`, Building a screen): `Outdated`, "This page may be out of date.", why, and Refresh, once a read fails over what an earlier read showed; the error page, with Try again (ai-app#41), while there is nothing to show; a part with nothing to show says why in place. A read that waits says nothing: it did not fail.
- **Set-up's "Ready" must never blame the robot while only the phone is offline.** It says that the device is online, late or gone only from a read sent after the moment it is about (`readAnew`); a read that waits is no such read. The dev log of 2026-12-10 left open whether the app says that it is offline: "a question for the whole app, not for Ready".
- **The phone's signal is one-sided.** expo-network, SDK 58: `isConnected` "does not mean that internet is reachable"; `isInternetReachable` needs `NET_CAPABILITY_VALIDATED` on Android, and "on iOS, this value will always be the same as `isConnected`". On iOS, Wi-Fi without internet, or behind a captive portal, looks online: only a failed request shows it. "No network" is certain; "a network" is a hint.
- **Prior art** (read 2026-12-10, most of it by the research below):
  - Material's offline pattern: "Your app should indicate whether it's offline or online", with the label "No internet"; "it's better to load something than nothing, while explaining that the internet connection is limited"; features unavailable offline are marked.
  - Material's banners: "displayed at the top of the screen, below a top app bar. They're persistent and nonmodal"; "Only one banner should be shown at a time"; below a top app bar, they "remain fixed at the top of the screen" (MDC Web, `mdc-banner`). A banner "requires a user action to be dismissed".
  - Android's snackbars "don't require user input to disappear", one at a time: made for what passes, not for a state that lasts.
  - web.dev: "Tell the user both the application's state and the actions they can still take"; its store example "disables pricing and the Buy button until a connection is reestablished"; "non-technical audiences often misunderstand the word 'offline'".
  - Mattermost's mobile app, in React Native: one connection banner, one line, at the top of its channel list, above its other banners. It says "Connection restored" for 2 s (`CLOSE_TIMEOUT_DURATION_MS = 2000`), and starts again, hidden, when the app leaves the front (`use_connection_banner.ts`).
  - Element: "Connectivity to the server has been lost." and "Sent messages will be stored until your connection has returned.", a bar that, in its code's words, "trumps all else, as you won't be able to resend or do anything!" (`RoomStatusBar.ts`). It comes after three failed syncs (`FAILED_SYNC_ERROR_THRESHOLD = 3`, matrix-js-sdk's `sync.ts`). Calls say "You cannot place calls without a connection to the server."
  - WhatsApp ("Waiting for network") and Gmail hold a person's messages and send them later; Apple asks apps to let the system wait for connectivity and to say why.
  - **Found in no product's primary source:** how long to wait before saying it, and what a screen reader hears. Smart-home apps' help pages leave it to people to tell their phone offline from a device offline (Google Home, Ring); none shows an app telling them apart. What follows on these is our inference, marked as such.

## Decision

The app says that the phone is offline in one strip, the same on every page, from the phone's own "no network"; while it shows, what needs the cloud cannot be pressed, and no change is ever held to be sent later.

1. **When it shows:** once the phone has said that it has no network (`onlineManager` offline, as `followTheApp` sets it) for `offline_notice.delay` seconds without a break: 3 s, in `config/base.toml`. A phone back online within the delay shows nothing. *Inference:* no product publishes its delay; 3 s outlasts a switch between Wi-Fi and mobile data, and comes before people wonder why a page waits. In the background (React Native's `AppState` `background`), nothing shows; back in front, the strip shows the state as it is, and says that the phone is back online if it had said that the phone was offline, as Mattermost's banner says "Connection restored" after a disconnection it had shown. iOS's `inactive`, while Notification Center, Control Center or a call covers the app, is not the background: Mattermost hides its banner then too (`appState !== 'active'`), but the strip stays, so that a phone brought back online from Control Center is said to be, and a screen reader does not hear the strip again as Notification Center goes (5).
   - *Corrected on 2026-12-11,* after the review of ai-app#54: this decision first said that the strip shows no "back online" for what happened in the background, "as Mattermost's banner starts again". Mattermost's keeps the state it had shown across the background (`previousWebsocketState`), and its `handleConnectedState` says "Connection restored" on the return. The first build also hid the strip while iOS said `inactive`. The texts are unchanged.
   - *Corrected on 2026-12-23,* after the review of ai-app#56 and #57: back in front, the delay counts again from the return, also when the strip had said before the app left that the phone was offline (ai-app#57), so "the state as it is" is the state once the delay has passed. The state is unknown until Android gives the app its network back: from Android 15 it blocks the network of an app in the background, `ConnectivityManager.getActiveNetwork()` returns `null` while it does, and expo-network 58.0.6 reads the state again 250 ms after `onBlockedStatusChanged` (Android 15's behavior changes for all apps and the `ConnectivityManager` reference, read 2026-12-17). So neither an offline heard in the background nor one carried through it says what the phone has on the return. On Android, `background` also covers a system dialog over the app, such as the Bluetooth permission prompt or the share sheet, since React Native 0.88.2 says `background` on every `onHostPause` and a dialog pauses the activity it covers (Android's activity lifecycle guide): the strip hides while the dialog shows, and comes back after the delay once it closes. The texts are unchanged.
2. **Where:** at the top of every page, below its header, fixed as the page scrolls, pushing the page down rather than covering it (Material's banners). Every page's frame, the design system's `Screen`, draws it, so that no page can lack it; the app's root gives it the state, so that the design system learns nothing of the network. It is the one banner: while it shows, `Outdated` steps aside (7).
3. **What it says:** that there is no internet, naming the phone, since the app says "online" and "offline" of devices too ("Offline" on a device's row, "Waiting for … to come online" on "Ready"), and what people cannot do meanwhile (web.dev). From the catalogs, as every text is (ai-platform ADR-0002):

   | | en | vi |
   |---|---|---|
   | Offline | No internet connection. Changes can be made once this phone is back online. | Điện thoại đang mất kết nối Internet. Bạn có thể thay đổi khi có mạng trở lại. |
   | Back | This phone is back online. | Điện thoại đã có mạng trở lại. |

   A status, in the design system's quiet ink, not danger's: nothing went wrong in the app, and danger's red stays for what failed (inference).
4. **When it leaves:** when the phone says it has a network again, the strip says so for `offline_notice.back_online` seconds, 2 s, as Mattermost's does, then leaves. Offline again meanwhile, the delay starts again. It arrives and leaves as `Appear` does, its neighbours making room; with reduce motion, it fades.
5. **Screen readers hear each change once:** going offline as the strip comes, and coming back as it says so, each a status, said the design system's way (`Notice`'s: an announcement on iOS, a live region on Android). One owner of the state says it, for the whole app: a page opened while the phone is offline shows the strip already there and does not say it again, as a `Notice` never speaks again for a mere render (`docs/design.md`). *Inference:* no product's source says how theirs is announced.
6. **Actions that need the network:**
   - **No change is held for later.** Mutations take `networkMode: 'always'`: a change is sent as it is asked, or fails at once and says why where it was asked, "The cloud cannot be reached. Check your connection, then try again.", as a change that fails does now. A change to a home or a robot that goes out minutes later, the person gone from its page, is one they may no longer want; the app API's idempotency keys stop a change sent twice, not one sent late (inference: WhatsApp and Gmail hold a person's own messages, not commands).
   - **While the strip shows, a button whose only effect is a request to the cloud is disabled,** faint, as web.dev's Buy and Element's calls are: a change, Refresh, Try again. What a person typed stays. The strip says why. Back online, TanStack Query reads again on its own (`refetchOnReconnect`, true in the `online` mode), so nothing waits for a press.
   - **What needs no network stays:** moving between pages, what the cache holds, QR codes, the studio, and set-up, whose first steps talk to the robot over Bluetooth. A set-up step that needs the cloud fails as it does now, with Try again.
7. **With the other notices:**
   - **`Outdated` does not show while the strip does:** the strip says it all, and its Refresh could not read (Element's bar "trumps all else"; Material, one banner at a time). Back online, the reads go again, and one that fails brings it back.
   - **The error page (ai-app#41), and a part's why in place, stay:** they are the page's content, with nothing else to show. Their Try again is disabled while the strip shows.
   - **"Ready" keeps its rules:** "Waiting for … to come online" while its reads wait, never late or gone from a read that waited. The strip is the only part of the app that speaks of the phone's connection.
8. **The strip speaks only from the phone's "no network", never from failures.** A read or a change that fails says so in its page, as it does now: a failed request cannot tell the phone's internet from the cloud being down, and "No internet connection" would blame the phone for the cloud. On iOS, a captive portal or Wi-Fi without internet shows no strip, then: the pages' failures say "The cloud cannot be reached. Check your connection, then try again.", and their Refresh and Try again stay pressable.

## Alternatives considered

| Alternative | Why not |
|---|---|
| A snackbar or a toast | Made for what passes, and gone without a touch (Android's Snackbar); being offline lasts. |
| A notice in each page, as `Outdated` is | Every page would have to place it, and one that forgot would say nothing; people moving between pages would hear it again. |
| A page of its own, "You're offline" | It hides what the cache holds, which Material and web.dev would show, with why. |
| Android's `isInternetReachable` (`NET_CAPABILITY_VALIDATED`) as the signal | iOS has none, so the platforms would differ. It means that connectivity "was successfully validated" (Android's `NetworkCapabilities`); not yet validated, as just after joining a network, is not "no internet" (our reading). Offline, TanStack Query sends nothing: a false "offline" would stop every read with no way to try, where a failed request tells the truth. |
| The app's own probe: a third party's page, as NetInfo's default (Google's `generate_204`), or the cloud | A third party would learn when and where the app runs (design rule 3). A probe to the cloud is what every read already is, and neither can tell the phone's internet from the cloud being down. |
| The strip from failed requests too, as Element's after three failed syncs | Element speaks of its own connection to its server. Here a failure cannot tell whose it is, and "No internet connection" would blame the phone for the cloud. |
| Changes held and sent once back: TanStack Query's default, as WhatsApp and Gmail hold messages | Late commands to a robot or a home; held in memory only, and lost unsaid if the app closes; a busy button for as long as the phone is offline. |
| Changes left pressable, failing with a message | What the app does within the delay. For a state that lasts, prior art disables or marks what cannot work (web.dev, Material, Element). |
| No "back online" | Material says nothing of it, and Element's bar leaves silently. But a screen reader's user heard that the phone went offline and would never hear it end; Mattermost says it, for 2 s. |
| The strip at once, with no delay | A switch between networks would flash it, and screen readers would say two changes for nothing (inference). |
| A strip that people can dismiss, as Material's banners | It tells a state that ends on its own; hidden, it would leave faint buttons unexplained. |

## Consequences

- **Positive:**
  - People learn why pages wait and why they cannot change anything, once, in the same words and place on every page.
  - No change goes out late, after the person has left it.
  - "Ready", and every page, keep from blaming the robot or the cloud for the phone.
- **Negative / accepted trade-offs:**
  - On iOS, no network is told from Wi-Fi without internet only by failures: no strip, but the pages' failure notices.
  - For up to `offline_notice.delay`, reads wait silently, and a change pressed fails at once with "The cloud cannot be reached…".
  - "This phone is back online." follows the phone's word: back on a network that cannot reach the internet, the pages' reads then fail and say so.
  - A disabled button says why only through the strip at the top of the page.
  - Every page is a strip's height shorter while the phone is offline.
- **Follow-up:** one pull request builds it: the `[offline_notice]` settings; the state, debounced, beside `followTheApp`; the strip in `Screen`, its row in `docs/design.md`'s components and in the studio; `Outdated`; the disabled buttons; mutations' `networkMode`; the catalogs' four texts; the review checklist. Its tests hold the delay, the return, one announcement per change, `Outdated` stepping aside, and no mutation paused. The owner settled the open questions on 2026-12-10: the delay (3 s), the time "back online" stays (2 s), and the texts.

## References

- The research, "Offline notice: prior art", pages read 2026-12-10 (the coordinator's notes), and the pages it cites:
  - Material Design 1, [Offline states](https://m1.material.io/patterns/offline-states.html).
  - Material Components for Android, [Snackbar](https://github.com/material-components/material-components-android/blob/master/docs/components/Snackbar.md).
  - web.dev, [Offline UX design guidelines](https://web.dev/articles/offline-ux-design-guidelines), 2016-11-10.
  - Apple, [tech talk 111378](https://developer.apple.com/videos/play/tech-talks/111378/), on waiting for connectivity.
  - WhatsApp, [help on unsent messages](https://faq.whatsapp.com/5155925751185676/); Google Home, [devices offline](https://support.google.com/googlehome/answer/9494683); Ring, [offline devices](https://ring.com/support/articles/uii72/fixing-offline-devices).
  - Expo, [Network, SDK 58](https://docs.expo.dev/versions/v58.0.0/sdk/network.md); Android, [`NetworkCapabilities`](https://developer.android.com/reference/android/net/NetworkCapabilities); [NetInfo](https://github.com/react-native-netinfo/react-native-netinfo).
- Read for this ADR, 2026-12-10:
  - MDC Web, [`packages/mdc-banner/README.md`](https://github.com/material-components/material-components-web/blob/6ceadb81df50/packages/mdc-banner/README.md), at `6ceadb81df50`.
  - Mattermost mobile, [`app/components/connection_banner/use_connection_banner.ts`](https://github.com/mattermost/mattermost-mobile/blob/1d235c7a5012/app/components/connection_banner/use_connection_banner.ts) and `app/screens/home/channel_list/channel_list.tsx`, at `1d235c7a5012`.
  - Element Web, [`apps/web/src/viewmodels/room/RoomStatusBar.ts`](https://github.com/element-hq/element-web/blob/f3cf8f0bba93/apps/web/src/viewmodels/room/RoomStatusBar.ts) and the English strings of `apps/web` and `packages/shared-components`, at `f3cf8f0bba93`; matrix-js-sdk, [`src/sync.ts`](https://github.com/matrix-org/matrix-js-sdk/blob/98afd0ebd5ad/src/sync.ts), at `98afd0ebd5ad`.
  - TanStack Query, [Network Mode](https://tanstack.com/query/v5/docs/framework/react/guides/network-mode) and [Mutations](https://tanstack.com/query/v5/docs/framework/react/guides/mutations), at `57aa55454629`; @tanstack/query-core 5.105.3, `build/modern/retryer.js` and `mutation.js`.
- Read again for the correction of decision 1, 2026-12-11:
  - Mattermost mobile, [`app/components/connection_banner/use_connection_banner.ts`](https://github.com/mattermost/mattermost-mobile/blob/09950d0854f2/app/components/connection_banner/use_connection_banner.ts), at `09950d0854f2`: `handleConnectedState`, and the `useDidUpdate` on `appState`, which resets the banner but not `previousWebsocketState`.
  - React Native, [`docs/appstate.md`](https://github.com/facebook/react-native-website/blob/9a412e6fdea7/docs/appstate.md), at `9a412e6fdea7`: iOS's `inactive` "during periods of inactivity such as entering the multitasking view, opening the Notification Center or in the event of an incoming call"; on Android, "`AppState` won't change" as the notification drawer comes down.
- This repository: `src/shared/queries` (`followTheApp`, `Outdated`, `readAnew`, `useReadSinceOpened`), `docs/design.md` (Components, Building a screen), and the dev log of 2026-12-10.
