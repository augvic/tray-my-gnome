<div align="center">

<img src="icon.png" width="160" alt="Tray My GNOME icon — a top bar of tray icons above a gear holding a paintbrush" />

# Tray My GNOME

**A customizable system tray for GNOME Shell.**
AppIndicator / StatusNotifierItem icons back in the top bar — and every icon in that bar, yours to style one by one: size, padding, order, visibility and GPU color filters.

[![GNOME Shell 51](https://img.shields.io/badge/GNOME%20Shell-51-4A86CF?logo=gnome&logoColor=white)](https://www.gnome.org/)
[![Wayland](https://img.shields.io/badge/Wayland-native-FFBC00?logo=wayland&logoColor=black)](https://wayland.freedesktop.org/)
[![StatusNotifierItem](https://img.shields.io/badge/StatusNotifierItem-%2B%20XEmbed-6E40C9?logo=dbus&logoColor=white)](https://www.freedesktop.org/wiki/Specifications/StatusNotifierItem/)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![GJS](https://img.shields.io/badge/GJS-ES%20modules-F7DF1E?logo=javascript&logoColor=black)](https://gjs.guide/)
[![GTK4 + libadwaita](https://img.shields.io/badge/Preferences-GTK4%20%2B%20libadwaita-4A86CF?logo=gtk&logoColor=white)](https://gnome.pages.gitlab.gnome.org/libadwaita/)
[![Architecture: FCA](https://img.shields.io/badge/Architecture-Fractal%20Component-8A2BE2)](https://github.com/augvic/fractal-component-architecture)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

</div>

---

## Table of contents

- [Why](#why)
- [Features](#features)
- [Which option reaches which icon](#which-option-reaches-which-icon)
- [Installation](#installation)
- [Usage](#usage)
- [How it works](#how-it-works)
- [Architecture](#architecture)
- [Translations](#translations)
- [Development](#development)
- [Known limitations](#known-limitations)
- [Credits](#credits)
- [License](#license)

## Why

GNOME ships without a system tray. Discord, Steam, Telegram, EasyEffects and most Electron and Qt apps still put an icon there, so the usual fix is an extension that brings the tray back — and stops there: every icon keeps whatever size, color and spacing its app chose, and the top bar ends up a patchwork of mismatched pictures.

**Tray My GNOME brings the tray back and hands you the brush.** It hosts tray icons itself, then lets you restyle *every* icon in the top bar — the tray's, the system's and other extensions' — so the whole bar looks like one piece:

- one **icon size**, **padding** and **gap** for everything, with exact, even spacing;
- **color filters** on the GPU: tint an icon blue, desaturate it, dim it, invert it;
- per-icon **order**, **visibility** and **replacement pictures**;
- native shell **menus** for every app.

It replaces the *AppIndicator and KStatusNotifierItem Support* extension; only one of the two can run at a time.

## Features

### The tray
- **Its own StatusNotifierWatcher** (`org.kde.StatusNotifierWatcher`). Apps register their icons with it directly; icons that already existed are found by scanning the session bus, and icons go away when their app quits.
- **Old X11 tray icons (XEmbed)**, through GNOME Shell's tray manager: X11 apps under Xwayland, and Electron/GTK apps that started before any tray existed (they fall back to XEmbed). Clicks are handed to the app.
- **Menus**: app menus (`com.canonical.dbusmenu`) are drawn as native shell menus, with icons, check and radio items, submenus and disabled items.
- **Mouse**: left click activates the app (or opens its menu when it has no activation), middle click runs its secondary action, right click opens the menu, and scrolling is passed on to the app. On Wayland, activation sends an XDG activation token, so apps can raise their windows.
- Text labels (`XAyatanaLabel`) are shown, and so are icons their apps mark as passive.

### The whole top bar
- **The other top bar icons** too: the system's (network, volume, power…) and other extensions' (clipboard, monitors, update notifiers…). They stay where their owners put them and keep their own look, except for what you change. Everything is put back when the extension is disabled.
- **Hover highlight and its corner radius**, and the **gap between icons**, apply to the whole bar: tray icons, other extensions' buttons (also those made of several buttons, like Astra Monitor's one per monitor), the system button and the screen sharing and recording pills.
- **Follow the system text color**: one switch paints every icon in the bar's text color, like the symbolic icons, keeping the shapes drawn inside each one, and updates them as soon as the theme changes it. Icons with a background (the screen sharing and recording pills, or one you set) get it in the text color, with the icon in the bar's color. While on, it takes the place of each icon's own colors; turned off, those come back as they were.
- **Even spacing everywhere**: an icon's horizontal padding is the distance from its frame's edge to its *picture*, whatever drew it. The extension measures where each picture really is and corrects for the theme's own margins, so the distance between any two neighbors is exactly *padding + gap + padding* (12 px + gap by default).
- **Padding at the bar's ends**: empty space between the screen's left and right edges and the first and last icons (activities, power…).
- **Nothing pushed off screen**: when the right side of the bar fills up (e.g. the screen sharing indicator appears while OBS records), the clock moves aside instead of the last icons — the system menu with power — disappearing past the screen's edge.
- Icons that only show up from time to time (microphone in use, screen sharing, screen capture) are listed in the preferences as soon as they first appear.

### Per-icon style
Open any icon in the preferences to set:
- **size**, **horizontal and vertical padding**, **opacity**;
- **tint** — color, strength, and mode (*keep shading* or *solid color*);
- **hue shift**, **saturation**, **brightness**, **contrast**, **invert**;
- **background color** and its **opacity**, set apart from the icon's colors (filters, tint and opacity never touch the background) — it also replaces the theme's own, like the orange of the screen sharing pill; opacity 0 keeps the icon's own background. Every background sits at the same height as the theme's colored pills, whatever the icon;
- **hidden**, **order**, and a **replacement picture** (any theme icon name).

The filters run as a **GLSL shader on the GPU**, and an icon gets the shader only while one of its filters is active. Changed icons are marked *Custom Style* in the list, and each icon's page has its own *Restore defaults*. Every option also has a fixed arrow at the end of its row that puts that one option back to its default.

### Preferences
- A single page: *Restore defaults* (every icon), the **gap between icons**, the **padding at the bar's ends**, the **highlight corner radius**, **follow the system text color**, then the list of every icon seen so far.
- The same **color picker** as [Tiling My GNOME](https://github.com/augvic/tiling-my-gnome): saturation/value field, hue, hex and a quick palette.
- A **conflict detector**: when *AppIndicator and KStatusNotifierItem Support* is enabled, a button turns it off for you.
- **Its own tray icon** — a click opens the preferences. It can be styled, moved or hidden like any other tray icon (it is listed as *Tray My GNOME*).

## Which option reaches which icon

| Option | Tray (StatusNotifier) | Tray (old X11) | Other extensions | System icons |
| --- | :-: | :-: | :-: | :-: |
| Hide | ✓ | ✓ | ✓ | ✓ |
| Order | ✓ | ✓ | — | — |
| Replacement icon | ✓ | ✓ | — | — |
| Icon size | ✓ | ✓ | ✓ (their `St.Icon`s) | ✓ |
| Horizontal padding | ✓ | ✓ | ✓ | ✓ |
| Vertical padding | ✓ | ✓ | — (buttons fill the bar) | — |
| Opacity, tint, hue, saturation, brightness, contrast, invert | ✓ | ✓ | ✓ | ✓ |
| Background color and opacity | ✓ | ✓ | ✓ | ✓ |
| Follow the system text color | ✓ | ✓ | ✓ | ✓ |
| Gap, hover highlight, corner radius | ✓ | ✓ | ✓ | ✓ (system button) |
| Click actions, scrolling, labels | ✓ | clicks go to the app | — (their own) | — (their own) |

## Installation

### Requirements
- **GNOME Shell 51** (Wayland session)
- `make`, `node` + `npm` (to compile the TypeScript), `glib-compile-schemas`, `msgfmt` (gettext), and `zip` (only for `make pack`)

### From source

```bash
git clone --recurse-submodules https://github.com/augvic/tray-my-gnome.git
cd tray-my-gnome
make install
```

`make install` installs the npm dev dependencies, compiles TypeScript to JavaScript, compiles the GSettings schema and the translations, and copies the extension to `~/.local/share/gnome-shell/extensions/tray-my-gnome@augvic`.

Then:

1. **Disable *AppIndicator and KStatusNotifierItem Support*** if you use it — both cannot own the tray at once. The preferences also offer a button that does this when the conflict is found.
2. **Log out and back in once** — on Wayland, GNOME Shell only discovers new extensions at login.
3. Enable it:

```bash
make enable
```

### Updating, disabling, removing

```bash
make install     # after pulling changes (log out/in again to load the new code)
make disable     # turn it off immediately, no logout needed
make uninstall   # remove the installed files
```

## Usage

Open the preferences by **clicking the Tray My GNOME icon** in the top bar, from the **Extensions** app, or with:

```bash
gnome-extensions prefs tray-my-gnome@augvic
```

- The main page holds the global settings — **gap between icons**, **padding at the bar's ends**, **highlight corner radius**, **interface language** — and the list of every icon the extension has seen.
- **Click an icon** in the list to open its page: size, padding, opacity, color filters, visibility, order and replacement picture. Changes apply live.
- **Restore defaults** on an icon's page resets that icon; the one on the main page resets them all (after a confirmation).

Everything is stored in GSettings (`org.gnome.shell.extensions.tray-my-gnome`), so a configuration survives updates and can be backed up with `dconf dump`.

## How it works

GNOME Shell extensions run inside the compositor process, so the extension talks directly to the shell's top bar (St / Clutter) and to the session bus.

**Hosting the tray.** The extension claims `org.kde.StatusNotifierWatcher` on the session bus. Apps register their `StatusNotifierItem` with it; apps that registered before it started are found by scanning the bus for item objects. Each item's properties, icon pixmaps and `com.canonical.dbusmenu` menu are read over D-Bus and kept in sync through their change signals. Old XEmbed icons come in through `Shell.TrayManager`.

**Styling icons it does not own.** For the system's and other extensions' buttons, the extension only touches what you changed — icon size, padding, opacity, visibility, filters — remembers the original values, and restores them on disable. Because themes and extensions draw their icons with their own margins, it measures where each picture actually sits inside its button and corrects the padding until the visible spacing matches the setting.

**Color filters.** Tint, hue shift, saturation, brightness, contrast and invert are one GLSL fragment shader applied as a Clutter effect. An icon with no active filter carries no effect at all, so untouched icons cost nothing.

## Architecture

The code follows the [**Fractal Component Architecture (FCA)**](https://github.com/augvic/fractal-component-architecture) (included as a git submodule): the folder tree *is* the architecture. The repository root is the development level (build, tests, packaging); the software itself lives in `tray_my_gnome/`. Every component is a folder with an `index.ts`, dependencies are received through constructors, and everything is wired in the two composition roots.

```text
tray-my-gnome/                          ← development level: package.json, tsconfig.json, Makefile, tests/
└── tray_my_gnome/                      ← the software
    ├── extension.ts                    ← composition root of the shell process (name required by GNOME)
    ├── prefs.ts                        ← composition root of the preferences process (name required by GNOME)
    ├── metadata.json  stylesheet.css  schemas/  icons/  po/
    ├── logger/
    ├── translator/                     system gettext, or the chosen language's .mo catalog
    ├── configuration/                  typed settings snapshot; merges the defaults with each icon's values
    │   └── overrides_codec/            style fields and defaults; validates the per-icon JSON
    ├── session_bus/                    D-Bus calls, signals, name tracking
    ├── status_notifier_watcher/        org.kde.StatusNotifierWatcher: registrations and lifetime
    │   ├── item_discovery/             finds icons that existed before the watcher
    │   └── status_notifier_item/       one app's icon: properties, signals, activation
    │       ├── dbus_menu/              com.canonical.dbusmenu client
    │       └── icon_resolver/          theme names, app icon folders, ARGB pixmaps → Gio.Icon
    ├── legacy_tray/                    old X11 (XEmbed) tray through Shell.TrayManager
    ├── item_catalog/                   remembers seen icons (name + picture) for the preferences
    ├── color_filter/                   GLSL filter (tint, hue, saturation, brightness, contrast, invert)
    ├── tray/                           the container in the top bar, ordering and placement
    │   ├── frame_styler/               padding, radius and hover highlight of each icon frame
    │   ├── settings_icon/              the extension's own icon: opens the preferences
    │   ├── tray_icon/                  one StatusNotifier icon: style, clicks, menu
    │   │   └── menu_renderer/          dbusmenu tree → PopupMenu
    │   └── legacy_tray_icon/           one XEmbed icon: style, clicks forwarded to the app
    ├── panel_layout/                   places the bar's three sections: edge padding, clock moved aside on overflow
    ├── panel_styler/                   finds the system's and other extensions' top bar icons
    │   └── panel_item/                 styles one of them and restores it afterwards
    └── preferences/                    GTK4 / libadwaita preferences window
        ├── row_factory/
        ├── conflict_detector/          spots the AppIndicator extension and offers to disable it
        ├── defaults_reset/
        ├── style_rows/
        │   └── color_picker/           popover color picker
        └── items_page/                 the icon list and one page per icon
            ├── group_rows/
            │   └── item_row/
            ├── item_page/
            │   └── item_style_store/
            ├── item_settings/
            ├── icon_preview/
            └── scroll_keeper/
```

One deliberate deviation from FCA: the composition roots are named `extension.ts` and `prefs.ts` instead of `index.ts`, because GNOME Shell requires those names.

## Translations

The whole interface is translated. By default it follows the **system language** through GNOME's native gettext support; the **Interface language** setting picks another one instead, applied right away without touching the language of the rest of GNOME. Every text was checked to fit, uncut, at the window's minimum width (400 px), drop-downs and the color picker included.

| Language | File |
| --- | --- |
| English | built in (source and fallback) |
| Portuguese (Brazil) | `tray_my_gnome/po/pt_BR.po` |
| Portuguese (Portugal) | `tray_my_gnome/po/pt.po` |
| Spanish | `tray_my_gnome/po/es.po` |
| French | `tray_my_gnome/po/fr.po` |
| Italian | `tray_my_gnome/po/it.po` |
| Russian | `tray_my_gnome/po/ru.po` |

`make build` compiles every `.po` file into `locale/<lang>/LC_MESSAGES/tray-my-gnome.mo`. A new language also needs an entry in the language selector and in the `language` key of the GSettings schema.

```bash
make pot                                                               # refresh the template from the code
msginit -i tray_my_gnome/po/tray-my-gnome.pot -l de -o tray_my_gnome/po/de.po   # start a new language
make po                                                                # merge new strings into every language
```

## Development

```bash
npm install        # TypeScript + GNOME type definitions (@girs)
make typecheck     # tsc --noEmit, strict mode
make build         # compiles to build/tray_my_gnome
make test          # builds, then runs the integration tests with gjs
make logs          # follow the extension's messages in the journal
make pot / po      # refresh the translation template / merge it into each .po
make pack          # zip ready for extensions.gnome.org / sharing
```

**Integration tests** (`tests/run.js`) run in a **private D-Bus session** (`dbus-run-session`), so they never touch your real tray. Fake tray apps on their own bus connections register icons, change their properties, expose menus and quit, while the tests check the watcher, item discovery, property and menu syncing, menu clicks reaching the app, and the settings codec (validation, clamping, defaults merging).

## Known limitations

- Icons of the system and other extensions cannot be reordered or given another picture: their owners place and draw them.
- XEmbed icons have no menu of ours: right click asks the app to show its own.
- The hover highlight color is a translucent white, which suits dark top bars.
- Only GNOME Shell 51 is supported for now.

## Credits

- Built on the [Fractal Component Architecture](https://github.com/augvic/fractal-component-architecture) by Augusto Viceli.
- Sister project: [Tiling My GNOME](https://github.com/augvic/tiling-my-gnome) — Hyprland-style tiling for GNOME Shell.
- Protocols: [StatusNotifierItem](https://www.freedesktop.org/wiki/Specifications/StatusNotifierItem/) and `com.canonical.dbusmenu`.
- Type definitions from [ts-for-gir / @girs](https://github.com/gjsify/ts-for-gir).

## License

Released under the [MIT License](LICENSE) © 2026 Augusto Viceli.
The [Fractal Component Architecture](https://github.com/augvic/fractal-component-architecture) submodule keeps its own license (CC BY 4.0).
