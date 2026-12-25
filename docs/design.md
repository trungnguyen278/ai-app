# The design system

> **Status:** built: the colours of both themes and the tone, type, space and corners, motion and its components, and the studio. The app's screens are built on them. Decided in [ADR-0003](decisions/0003-interface-and-motion.md).

The app speaks the robot's visual language: one tone, glowing, on a quiet canvas. This page is for whoever builds a screen. It says where each value lives and what rule it keeps.

## Where it lives

- **`src/shared/design/`:** the tokens, as data, and the components that read them.
  - Screens import it through its `index.ts`.
  - A component never holds a colour, a size or a duration of its own.
- **`src/studio/`:** every token and component on a page, in both themes. It exists only in the development app.

## Colour

The app follows the phone's light or dark appearance, or the one chosen.

### Neutrals

They do not change with the tone. They are in `palette.json`, which the splash screen reads too.

| Role | For | Rule |
|---|---|---|
| `canvas` | The ground of every screen | In the dark, the robot's own: RGB 6, 9, 13 |
| `surface` | Cards, sheets, grouped rows | |
| `fill` | Controls on a surface, a pressed row | |
| `hairline` | Lines that only separate | |
| `outline` | Lines that show where a control is | 3:1 with every background (WCAG 1.4.11) |
| `text` | Text | 7:1 with every background (1.4.6, AAA) |
| `textMuted` | Text that comes second | 4.5:1 with every background (1.4.3) |
| `shimmer` | The light that crosses a shape still loading | Lighter than the `fill` it crosses |

### The tone

The tone is the robot's colour of the moment: its calm cyan while it is not known. Each theme works four colours out of it.

| Role | For | How |
|---|---|---|
| `accent` | Text, icons, fills and focus in the tone | The tone itself, if it reaches 4.5:1 with the canvas, the surface, the fill and `accentSoft`. Otherwise it is made lighter, in the dark theme, or darker, in the light one, only as far as it must. The change is in OKLCH, so the hue stays. |
| `onAccent` | What is written on an accent fill | The canvas or the surface, whichever stands out more |
| `accentSoft` | A surface tinted with the tone | The tone's hue, at the lightness and the chroma in `palette.json` (`tint`) |
| `glow` | Light that glows | The tone as the robot shows it; never for text |

- **On the dark canvas,** the robot's nine tones keep their own colours, since all of them can be read there. On the light canvas, they darken.
- **When the tone changes,** the colours blend in 280 ms, as the robot's face does from one expression to the next. The blend runs on the UI thread: `Text` does it for its accent inks, and a view does it with `VIEW_BLEND`.
- **The tests** check every pair against WCAG 2.2, with arithmetic of their own. They check the robot's nine tones, and colours all round the hue circle, from grey to the most vivid.

### Danger

What went wrong, or cannot be undone, is red, whatever the robot's tone. Each theme works danger's colours out of the red in `palette.json` (`danger`), as it does the tone's, so they keep the same contrasts.

| Role | For | How |
|---|---|---|
| `danger` | Text, lines and fills of what went wrong or cannot be undone | The red, made readable with every background and `dangerSoft`, as `accent` is |
| `onDanger` | What is written on a danger fill | As `onAccent` |
| `dangerSoft` | A surface tinted with danger, behind danger's text | As `accentSoft` |

Colour is never the only sign: a fault is said in words too.

### QR codes

A QR code is dark on light in both themes: the light theme's text on white, in `palette.json` (`code`). Some scanners read only that way round: ZXing tries the inverted image only when asked. The tests check it is darker than its paper, and as clear as the main text.

## Type

- **The font:** Be Vietnam Pro, drawn for Vietnamese, in the weights 400, 500, 600 and 700. Only those four files ship.
  - The app loads them while the splash screen shows.
  - Each weight is a family of its own, so no style sets `fontWeight`.
- **The scale:**

  | Variant | Size / line | Weight |
  |---|---|---|
  | `display` | 32 / 46 | 700 |
  | `title` | 26 / 37 | 700 |
  | `heading` | 20 / 29 | 600 |
  | `body`, `bodyStrong` | 16 / 24 | 400, 600 |
  | `label` | 15 / 22 | 500 |
  | `caption` | 13 / 19 | 400 |

- **Lines are at least 1.414 times the text's size.** Vietnamese stacks its marks: a capital with two of them, such as Ẫ, reaches 1.149 em above the line, and the descender reaches 0.265 em below it. A shorter line can clip them on Android.
- **Headings** (`display`, `title`, `heading`) are announced as headings.
- **Text scales** with the phone's text size; layouts grow with it.

## Space and corners

- **`SPACE`,** on a grid of 4: `xs` 4, `sm` 8, `md` 12, `lg` 16, `xl` 24, `xxl` 32, `xxxl` 48. A screen's edge is `GUTTER` (16).
- **`TARGET`:** what a finger presses is at least 48 across. That is Android's 48 dp, which covers Apple's 44 pt too.
- **`AVATAR`:** a person's disc, 32 across, in a header or a row. Its `hitSlop` makes it up to `TARGET`.
- **`CODE_SIZE`:** a QR code's side, 240 at most: an invitation's link takes 45 modules, so each is 5 across.
- **`RADIUS`:** `sm` 8, `md` 14, `lg` 22, `full`. Each corner is drawn with a continuous curve.
- **`RING_WIDTH`** is the ring around what is chosen. **`GLOW_RADIUS`** is how far light glows.
- **`MARK`:** the mark beside each option of a choice, in a square 20 across. On Android it is a radio button: a ring `RING_WIDTH` wide and, when chosen, a dot 12 across, as Compose's Material 3 `RadioButton` draws one. On iOS it is a checkmark as thick as the ring, through the points that `check` gives as parts of the square.

## Motion

Motion has a budget, set by how often it is seen (ADR-0003, from Expo's animation skill). What is touched a hundred times a day does not move; a press, touched tens of times, barely moves; the richest motion waits for rare moments. Every motion runs on the UI thread.

| Token | Value | For |
|---|---|---|
| `DURATION.press` | 120 ms | A press, as a spring that does not bounce (`CSS_SPRING`) |
| `DURATION.change` | 180 ms | A small change, and neighbours making room |
| `DURATION.enter`, `exit` | 250, 200 ms | Arriving, and leaving a fifth faster, on a strong ease-out |
| `DURATION.fade` | 150 ms | What would move or scale, with reduce motion on |
| `TONE_BLEND` | 280 ms | A change of tone, as the robot's face blends its expressions |
| `BREATH` | 4.4 s | Light breathing, with the robot's breath |
| `WAIT` | 1.2 s, 1.4 s | A pulse of the tone; a shimmer's sweep |

- **Nothing passes 300 ms,** and nothing starts slow: no curve eases in.
- **Reduce motion:** the phone's setting, read as the app starts and followed when it changes. The studio can force it either way.
  - What would move or scale fades instead, in `DURATION.fade`.
  - Loops stop: the shimmer, the pulse, the breath.
  - Colour still blends.
- **Haptics:** one for what a touch does, where the platforms' guidance puts one, and never the only sign of it.
  - `select` is a choice that moves, `success` and `error` the end of a wait.
  - iOS plays its feedback generators.
  - Android plays its haptics engine (`performHapticFeedback`), never the vibrator.
  - Both follow the phone's own setting for haptics.
- **120 Hz:** Expo's template for SDK 58 already lets iPhones with ProMotion animate at 120 frames a second (`CADisableMinimumFrameDurationOnPhone`).

## Components

| Component | What it is | How it moves |
|---|---|---|
| `Screen` | A page: the canvas, the gutter, room for the system's bars; a long page scrolls. At its top, below the header, the `Strip`, so that no page can lack it. | The page makes room as the strip comes and goes |
| `Strip` | The one banner of the app, at the top of every page, fixed as the page scrolls, pushing the page down rather than covering it (Material's banners): a line in quiet ink on the surface, above a hairline. `Screen` draws it; the app's root says what it says through `StripProvider`, so the design system learns nothing of what it is about: that the phone is offline, then that it is back (ADR-0009). Screen readers hear each change once, as a status: on iOS, one announcement for the whole app, from `StripProvider`; on Android and the web, each page's strip is a polite live region, on the screen before its text, so a page that opens with the strip already there is silent. | Arrives and leaves as `Appear` does, the page making room; with reduce motion, it fades |
| `Text` | Text on the scale, in an ink: `text`, `textMuted`, `accent`, `onAccent`, `danger` or `onDanger` | Accent inks blend with the tone |
| `Notice` | A message that appears or changes where people look for it, in an ink: an `alert` for what went wrong, a `status` for news. Each platform's screen reader says it as it comes and as its text changes, never again for a mere render; a new `key` says the same text again, for a new event. On iOS it is announced, an alert at once and a status after what is being said, and two that come together one after the other. On Android, and the web, it is a live region, assertive for an alert and polite for a status, on the screen before its text. A `silent` notice, for what another part of the screen says at the same moment, such as a page under a screen that says the same, is shown with its role and never said: one event, one voice. | |
| `TextField` | A field to type in. Its label is always above it, never a placeholder, which goes as one types and which screen readers may not read. Help, or what is wrong, is below it; what it holds (`name`, `email`, `link`) chooses the keyboard and what the phone may fill in. A field of what people write for others to read (`text`, `name`) drops, as it is typed or pasted, the characters that no name holds, as a browser's text field drops line breaks ([ai-platform ADR-0021](https://github.com/trungnguyen278/ai-platform/blob/main/docs/decisions/0021-values-people-write.md), decision 4); the others keep what is typed. | The outline turns to the tone's ring with focus, and to danger's with a fault, without moving the text. A fault is a `Notice`, an alert. |
| `Press` | Anything a finger presses | Shrinks a little, or dims with reduce motion. A row as wide as the screen lights up instead. It can play a haptic as the press commits. |
| `ChoiceList` | One of a few options, all in sight, for a choice people should see whole before they make it, such as a person's role. Its label is above it. Each option has its label and, below it, a line on what it means, on a surface parted by hairlines. Each platform marks the option chosen its own way: on Android, a radio button leads each option, as in Material's lists; on iOS, a checkmark in the tone ends the one chosen, as in Apple's lists of options. Screen readers hear each option as a radio button, checked or not, by its label, with its line after it. | An option lights up as it is pressed, and choosing another ticks (`select`); the one chosen does nothing. The radio's dot grows in with the spring, or fades in with reduce motion; the checkmark fades in and out. Busy, the tone pulses beside the label, and nothing else can be chosen until the choice is made. Disabled, it is faint. |
| `Button` | `primary`, filled with the tone and glowing; `secondary`, on a tint of it; `plain`, its text alone; `danger`, in danger's red on its tint, for what cannot be undone, which the phone's own dialog confirms first. Where buttons with the same label sit side by side, each tells screen readers which it is, starting with its label. | Presses as `Press` does. Disabled, it is faint; busy, the tone pulses where its label was, and screen readers still hear the label. |
| `Appear` | Something that arrives once, such as what a person waited for | Rises and grows into place, staggered; leaves the way it came; its neighbours make room |
| `Skeleton` | The shape of content still loading | A light crosses it |
| `Switch` | A setting that is on or off, in a row on a surface: its label, a line on what it does, and the platform's own switch at its end. On Android, Material's: its track in the tone and its thumb in the ink on it when on, its thumb in the outline on the fill when off (material-components-android, Switch, read 2026-12-03); on iOS, Apple's, in the tone when on. The whole row is one control, which screen readers hear as a switch, on or off, by its label. | The row lights up as it is pressed, and ticks (`select`); the switch slides as its platform's does. Busy, the tone pulses beside the label, and it cannot be pressed again until the change is made. Disabled, it is faint. |
| `Progress` | How far something is whose end is known: a bar of `PROGRESS` (4 points, Material's track thickness) that fills in the tone over a track of its tint, Material's determinate linear indicator, for "when progress and wait time is known" (material-components-android, ProgressIndicator, read 2026-12-03). Waiting whose end is unknown is a `Pulse`. Screen readers hear a progress bar, by its label, with its percent. | The bar grows to each new value; with reduce motion, it jumps |
| `Pulse` | Waiting, in the tone, with a name for screen readers | Three dots pulse one after another |
| `Glow` | Light in the tone, drawn with Skia, for rare moments | Blends with the tone; can breathe |
| `QrCode` | A QR code for another phone to read, drawn with Skia: the margin of four modules that DENSO WAVE asks for, and each module a whole number of pixels, so that no edge blurs | |

## Building a screen

- **Build it from the components above.** `useTheme()` gives the theme's colours to anything else, and `useMotion()` says whether motion is reduced.
- **A new value** goes into the tokens, named for what it does, and the studio shows it. A new colour role comes with its contrast rule, and a test of it.
- **A new motion** names its purpose, keeps the budget, and ships with its reduce-motion form.
- **A message that appears or changes**, such as a failure or what a change did, is a `Notice`. A role or a live region alone is silent on iOS, and React Native's `Text` drops `aria-live` on Android; the lint refuses both outside the design system.
- **While the phone is offline,** as the strip says it (`useOffline`, in `shared/queries`), a button whose only effect is a request to the cloud, such as a change, Refresh or Try again, is disabled, and a keyboard's key that would send the same does nothing; what was typed stays, and the strip says why. `Outdated` steps aside while the strip shows, as it says that the phone is back online too. Moving between pages, what the cache holds, QR codes and set-up's steps over Bluetooth stay. No change waits for the network: each is sent as it is asked, and fails where it was asked if it cannot go (ADR-0009).
- **A read that fails** shows an error page, with Try again, only while the screen has nothing to show, as when the list it last read lacks the item it is about, which a failed read cannot tell from an item gone. A part of a screen with nothing to show, such as a home's people or devices, says so in place, as an alert with Try again, and the rest of the screen stays. While Try again reads, the alert stays with its button busy, or the part shows its skeleton: nothing goes blank. What a read would tell of the world, such as that a device is online, gone, or did not come online in time, waits for a read sent after the moment it is about, such as the device added, the deadline passed or the page opened, and so ended after it too; a read under way as the moment comes was sent before it, as the world was then, so the screen drops it and reads again (`readAnew`, in `shared/queries`): a list that the cache held from before tells nothing of now, nor does a read that waits while the phone is offline, or one that keeps failing. A page of one item, over a list that lacks it, asks for such a read as it opens, and shows its shape until the read ends, as while its first read is under way (`useReadSinceOpened`). A change written into the cache would pass for such a read, so it goes only into a list that holds what it changes. Once a read has shown something, that its item is gone included, the screen keeps it, and says above it, as a status, that it may be out of date and why, with a button, Refresh, that reads again all that the screen shows; the reads that then succeed take it away. One notice serves the whole screen, whichever of its reads failed: `Outdated`, in `shared/queries`, given the reads the screen shows (TkDodo, "Status Checks in React Query" and "React Query Error Handling").

## The studio

- **Where:** the development app has it; production does not (`studio.enabled` in `config/`). It opens from the header of the homes screen.
- **What:** choose the appearance, the motion and one of the robot's tones. The pages then show:
  - the colours, with their contrasts;
  - the type, with Vietnamese's marks;
  - the spacing and corners;
  - the components, to press, notices for a screen reader to say, and the strip;
  - motion, to watch.
- **Judging motion:** on a release build of the development app, on the slowest phone the app supports (ADR-0003).
