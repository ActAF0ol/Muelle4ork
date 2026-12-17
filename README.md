<div align="center">
  
<img width="50%" alt="Frame 1116606779" src="https://github.com/user-attachments/assets/8c715a53-a0df-4780-9dd4-09ce3ccd9043" />

### A lightweight, macOS-inspired dock for Windows 10 and 11

  Muelle replaces the Windows taskbar with a customizable dock and an optional
  macOS-style menu bar.

</div>

## About this fork

This is a personal fork of [Muelle](https://github.com/crafter-station/Muelle)
that adds features and changes I wanted. All credit for Muelle goes to its
original creator, [Cristian Olivera](https://github.com/CristianOlivera1), to
[Crafter Station](https://github.com/crafter-station), and to the
[Muelle contributors](https://github.com/crafter-station/Muelle/graphs/contributors).
Muelle is MIT-licensed, and their license and copyright notice are kept in
[LICENSE](LICENSE).

<p align="center">
  <img src="assets/screenshots/fork-aura.gif" width="960" alt="The menu bar and the Dock breathing through rainbow colors with the Aura animation">
  <br><sub>Rainbow Aura on the menu bar and the Dock (Fast speed). A preview rendered from Muelle's own color and timing code.</sub>
</p>

What this fork adds or changes:

- It only goes online for the weather. Automatic updates, the AI usage display
  and wallpaper downloads are off for good.
- A color glow for the menu bar, and glass effects and a transparency slider
  for the Dock.
- A UniFi Protect camera tile in the Dock, with a hover preview, its own window,
  live video, and access away from home through ui.com.
- Quit Muelle from the menu bar's circle menu, live notification icons (such as
  OneDrive's sync status), and fixes for full-screen video on multiple
  monitors.
- Desktop companions: anime characters and a black cat who live on your
  desktop, sit on your windows and keep you company
  ([below](#desktop-companions)).

Get this fork's installer from its
[Releases](https://github.com/derekdraiz-svg/Muelle4ork/releases) page. The
Install section below is the original's and installs the original Muelle.
Every change is listed in [CHANGELOG.md](CHANGELOG.md).

### Desktop companions

Characters that live on your desktop, as in the Steam app Desktop Mate. They
stand on the desktop, sit on top of your windows with their legs dangling and
ride along when a window moves, and hop from window to window. Drag one and it
dangles and swings from the pointer; drop it on a window to sit it there. Rub
its head for a pat (with hearts), click to poke it, double-click for the time
and right-click for options. Wiggle the pointer and they play with it. Left
alone they sway, tilt their head, make finger hearts and peace signs, look
around your screen, check out windows that open and sometimes say something
cute. With two or more out they live together like housemates: they visit
each other, chat using each other's names, react to what the others do and
play together (pat-a-cake, rock, paper, scissors, dancing side by side, high
fives, a friendly side hug, a peck on the cheek, and petting Kuro). Pick who
plays with whom from *Play together* in the menu. They know six dances, step
out of the way while you type, and tell you a fun fact, the weather or
something about the kind of app you're using, as often as you like, up to
almost non-stop. They travel between
your monitors, nap when you're away, hide while an app is full screen, and
can show your alarms in a speech bubble.

- **Optional:** the installer shows them and asks whether to install them
  (about 40 MB). Leave them out and run the installer again any time to add
  them.
- **Turn them on** in Settings → **Companions** → *Desktop companions*, then
  check up to four characters to put them out together. The same page sets
  their size, how see-through they are, how lively they are (Lazy to Wild),
  how much they travel between monitors, what they do (hop between windows,
  play with the pointer, nap, tuck away while a window is maximized, smooth
  motion), whether and how much they talk, whether and how often they play
  with each other, whether they stay clear while you type, and the alarms.
- **Add your own characters** with *Add character (.vrm)…*: any VRM model up
  to 128 MB, such as the ones on [VRoid Hub](https://hub.vroid.com/). Muelle
  keeps its copy in `%APPDATA%\Muelle\companions`. Use only models whose
  license allows it, and respect each author's terms.
- **Light on your PC:** they run in a small program of their own,
  `muelle-mate.exe`, that the Dock starts only while they are turned on and
  at least one character is checked. They
  draw nothing while hidden and never go online. They notice that you're
  typing without reading which keys you press, and comment on an app only by
  the kind of program it is, never its window titles or contents.

The characters that come with Muelle, with thanks to their creators:

| Character | Creator | Terms |
|---|---|---|
| [Cute Girl](https://hub.vroid.com/en/characters/6361440505033342561/models/8330639398849826207) | Mijuuri | Credit required; free to share |
| [Chloe](https://hub.vroid.com/en/characters/4596826882633714156/models/3630542777305053449) | C | Free to share |
| [Plu](https://hub.vroid.com/en/characters/1416176228034151785/models/4797271034321882642) | Plu | Included, with its textures resized, by the creator's permission |
| Kuro, the black cat | Drawn in code by Muelle | MIT, like Muelle |

The three 3D models store their large textures at 1024 pixels, the size Muelle
shows them at, so they look the same; nothing else about them is changed. They
are still under their own terms, not Muelle's MIT license: see
[apps/mate/characters/CREDITS.md](apps/mate/characters/CREDITS.md).

<img width="1500" height="436" alt="Frame 1116606780" src="https://github.com/user-attachments/assets/3c91b488-214d-453d-a8c2-a9e0dc7f245e" />

<img width="1000" height="259" alt="ezgif-6345057d171e16ef" src="https://github.com/user-attachments/assets/e5b2ce63-cec1-4d1d-8ef1-a4fa1c668c40" />

| Clawd Pet | Genie Effect on Minimize |
| :---: | :---: |
| ![GIF showing mascot the Dock and Menu Bar](https://github.com/user-attachments/assets/580b235e-6141-493a-a333-8f2b96f3acca) | ![GIF showing a window minimizing into the Dock with the Genie effect](https://github.com/user-attachments/assets/878503a8-7286-445d-826b-41c18da013bc) |
| **Usage preview** | **Usage detail** |
| ![GIF showing the Dock and Menu Bar automatically hiding and reappearing](https://github.com/user-attachments/assets/60a8f7c0-20fc-429b-977f-d5b4b7d97d88) | ![GIF showing a window minimizing into the Dock with the Genie effect](https://github.com/user-attachments/assets/fbf21cf6-c1c0-4173-9d68-ae883f0d2a45) |

## Features

- Glass-style dock with smooth, cursor-based icon magnification.
- Choose the dock's screen edge in Settings → Dock → *Position on screen*:
  left, bottom, or right. Bottom is the default.
- In Settings → Dock → *Apps shown*, show all displays' running apps or only
  this display's. Pinned apps stay available on every Dock.
- Launch, pin, reorder, and manage apps, including recent apps and open windows.
- Group pinned apps into a single dock icon: drop one app onto another, click
  the group to fan its apps out, and drag one out of the fan to take it back.
- Hover over a running app to show live, titled previews of its windows
  (Settings → Windows shows them for every app, only for apps with several
  windows, or never); hover a preview to inspect the window at full size without activating it;
  click a preview to switch to that window. Scroll over the previews for more
  windows, or press Escape to dismiss it.
- Minimized windows fold into their app's icon with the Genie effect; turn on
  Settings → Windows → *Show minimized windows* to keep them as live thumbnails
  on the right side of the dock instead.
- Click the app already in front to minimize it, as on the Windows taskbar.
- Right-click an app to see its jump list, with icons, as on the Windows
  taskbar: pinned and recent items, the app's own categories and its tasks.
- Drag and drop files onto apps, Downloads, or the Recycle Bin.
- An optional clock at the end of the dock, beside the weather: the time and
  a short date in your regional format. Turn it on in Settings → Dock; drag it
  along the dock to put it before or after the weather.
- A shortcuts folder at the right of the dock: its contents open as a menu,
  with a submenu for each folder inside, like a Windows 10 taskbar toolbar.
- Dock and menu bar visibility: always visible, automatic, or intelligent
  (hidden only while the active window reaches under them).
- Appearance: follow Windows, or pick Light, Dark, Frosted glass, Clear or
  Liquid Glass; plus a wallpaper gallery with optional automatic changes.
  Previews are bundled; originals download once and Windows handles rotation offline.
- An optional system monitor in the menu bar: CPU, memory and network speed.
- A search window, opened with Alt+Space or the menu bar's Search button:
  apps, Windows settings, files by name and by content (through the Windows
  Search index), a calculator, web and keyword searches, and offline
  definitions. Chips, or Ctrl+1 to Ctrl+4, narrow the results to one category.
  It follows the dock's theme and language; configure it, or turn
  it off, in Settings → Search. Definitions are English only and need the
  [WordNet 3.1](https://wordnet.princeton.edu/) dictionary: from a copy of
  this repository, run `scripts\Get-Dictionary.ps1` once.
- Optional music bars follow recent levels of the default audio output; no
  audio capture, and no sampling while paused, hidden or muted.
- A pixel-art mascot for moments worth it: AI plans, the battery, the network,
  the recycle bin and a daily hello. Santa is the default; Claude's crab, a cat,
  a fox, a capybara, a mochi and a girl remain available. Saved choices are kept;
  an optional break reminder is off by default.
- Optional battery levels for compatible connected mice and headsets. Enable
  Settings → Menu bar → *Show accessory battery*; it is off by default.
- A top menu bar with the app in front, clock, network, volume and battery, the
  input language, microphone/camera in use, the hidden tray icons, plus
  the Search and Task View buttons if enabled on the Windows taskbar. The
  Widgets button is off by default and can be enabled in Settings. With more
  than one display, each display shows the bar.
  Promoted tray icons use Windows' cached images and may not reflect live
  animations or speaking/mute states; the hidden-icons flyout remains native.
- A hollow circle before the app's name that opens a menu like macOS's Apple
  menu: about this PC, settings, recent apps, Force Quit, sleep, restart, shut
  down, lock and sign out, asking first before anything that can lose work.
  The ring fills as the menu springs out of it. It can be Windows' logo or your
  own picture instead: PNG (best, transparent), ICO, JPG or BMP; square, 32 to
  1024 pixels, up to 1 MB. Settings → Menu bar turns it off, or only its menu
  or its movement.
- A curved island in the menu bar for usage limits from Claude Code, Codex,
  OpenCode Go, Z.ai GLM Coding Plan, Gemini CLI, and Antigravity. Z.ai shows
  its 5-hour and weekly limits; Gemini Pro and Flash quotas appear separately
  when available.
  Claude uses its Code sign-in, with a local Desktop fallback when account and
  organization can be verified and its saved quota is at most 20 minutes old.
  A web-only sign-in is not read.
- Separate Settings app with live changes and a configurable Genie animation.
  Nine languages: English, Spanish, French, Simplified Chinese, Hindi, Arabic,
  Bengali, Portuguese and Russian. Pick a language or follow Windows automatically.

The Genie effect is **on by default** and can be turned off in Settings → Windows.
While enabled, Muelle temporarily disables Windows window transitions for
tracked windows so its minimize animation can run; those transitions are
restored when Muelle exits.

## Install

**[Download Muelle-Setup.exe](https://github.com/crafter-station/Muelle/releases/latest/download/Muelle-Setup.exe)**
(Windows 10 version 1903 or later, or Windows 11; 64-bit) or pick a version from
[Releases](https://github.com/crafter-station/Muelle/releases).

1. Run `Muelle-Setup.exe`. It installs for your user only: no administrator
   rights, no wizard, about two seconds.
2. Muelle is new, so Windows SmartScreen may not recognize it yet and say it
   protected your PC. Choose **More info → Run anyway**. See the
   [code-signing policy](https://muelle.crafter.run/code-signing-policy).
3. Open **Muelle** from the Start menu, then choose **Dock** to
   personalize the dock and top menu bar.

## Try it on Windows

### Prerequisites

- Windows 10 (version 1903 or later) or Windows 11. On Windows 10 the dock and
  menu bar are solid instead of glass: Windows 10 has no backdrop blur for
  desktop apps.
- Rust with the MSVC toolchain and Visual Studio C++ Build Tools
- Node.js and pnpm

### Run the dock

From the repository root:

```powershell
cargo run -p muelle
```

The dock hides the taskbar while it is running. Press **Ctrl+C** in the
terminal to exit; Muelle should restore the taskbar automatically. If you need
to restore it manually:

```powershell
cargo run -p muelle -- --restore
```

### Run Settings

Keep the dock running, open a second terminal, and run:

```powershell
cd apps\settings
pnpm install
pnpm tauri dev
```

This opens the native Settings window. Frontend changes hot-reload; after
changing the Rust backend, restart `tauri dev`. Settings changes are applied to
the running dock.

## Build and test

See [CONTRIBUTING.md](CONTRIBUTING.md) for contribution requirements and PR evidence.

From the repository root:

```powershell
cargo fmt --all -- --check
cargo test --workspace --locked
```

To build the Settings frontend:

```powershell
cd apps\settings
pnpm build
```

## Project layout

| Path | Purpose |
|---|---|
| `apps/dock` | Native Windows dock |
| `apps/settings` | Tauri desktop settings app |
| `apps/mate` | Desktop companions, run by the dock as a process of its own |
| `crates/muelle-core` | Platform-independent layout and animation logic |
| `crates/muelle-shell` | Windows shell integration |
| `crates/muelle-config` | Shared settings and persistence |
| `crates/muelle-search` | Search window, run by the dock as a process of its own |
| `muelle` | Astro website |

## Privacy

Muelle collects no data, has no telemetry and never sends anything to the
project. Its network features are optional:

- **Updates:** Settings asks GitHub Releases for a newer version when it
  opens, and once a day, a couple of minutes after you turn on the computer,
  Muelle does the same in the background and installs what it finds. Turn off
  the installing in Settings → System
  → *Install updates automatically*, or everything with *Check for updates
  automatically*.
- **AI provider usage:** while a supported client is running, Muelle reads its
  existing local sign-in and asks that provider for available plan limits
  every five minutes while visible, or when you press Refresh. For Gemini CLI
  and Antigravity, Gemini Pro and Flash quotas are shown separately when
  available; Antigravity is queried through its local service. Credentials stay
  in memory and are never stored by Muelle.
  Claude Desktop's optional fallback reads only local account metadata and
  saved quota observations; it never decrypts Desktop credentials or adds HTTP
  requests. Missing, ambiguous or expired observations are not displayed.
  For Z.ai Coding Plan, Muelle reads
  the key from OpenCode's local `auth.json` or `ZAI_API_KEY` /
  `ZHIPU_API_KEY`, then sends it to Z.ai's quota service. Turn usage queries
  off in Settings → Menu bar → *Show AI provider usage*.

- **Weather:** when enabled, approximate Windows coordinates are sent to
  Open-Meteo for a cached forecast (every 30 minutes while visible, or 60 in
  energy saver). Settings resolves the current device's city through
  BigDataCloud after Windows location consent, caching the name at the same
  approximate coordinates. No IP fallback is used. BigDataCloud may use
  anonymous location/IP pairings to improve its geolocation data. Manual city
  search uses Open-Meteo only when submitted. Turning weather off stops these
  requests.

Weather data: [Open-Meteo](https://open-meteo.com/) · location search:
[GeoNames](https://www.geonames.org/) via Open-Meteo ·
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
Temperatures are rounded and hourly values grouped for display.
Automatic city names: [BigDataCloud](https://www.bigdatacloud.com/docs/free-api/free-reverse-geocode-to-city-api).

Search happens on your PC: what you type is not sent anywhere, and a web search
opens your browser only when you choose that result. What you open from it is
remembered in `%APPDATA%\Muelle\search-history.tsv` to rank it higher; turn that
off, or clear it, in Settings → Search.

Details: [muelle.crafter.run/privacy](https://muelle.crafter.run/privacy).
