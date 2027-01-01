# Changelog

## 0.1.8 — 2027-01-01

Align the release target and Cordis test harness with the current release train.
All three native components remain unchanged (macOS and Linux at 0.1.0, Windows at 0.1.1).

## 0.1.7 — 2026-12-30

Windows component 0.1.1 recognizes Unicode Rich Edit controls and uses Windows UI Automation
to check the caret or selection in web editors and other supported text fields.
The UI Automation path accepts single-line drafts and checks the inserted text before clearing the draft.

## 0.1.6 — 2026-12-29

Run publish jobs when on-demand macOS verification is skipped.

## 0.1.5 — 2026-12-29

Decouple routine builds and releases onto Ubuntu runners, reusing the verified published macOS helper
when `native/macos/` is unchanged and running `macos-26` arm64 verification on demand.
Keep the macOS self-test compatible with modern AppKit activation policies
and automatically synchronize the `latest` dist-tag for the active DSH release train.
All three native components remain at 0.1.0.

## 0.1.4 — 2026-12-29

- Move atlas setting to voice group.

## 0.1.3 — 2026-12-28

Expose the native `enabled` switch and search keywords under **Writing and dictation** in `atlas/settings.json`.
All three native components remain at 0.1.0.

## 0.1.2 — 2026-12-28

Atlas now lists macOS, Windows and Linux and explains how the default shortcut affects Apple Dictation.
On a Mac, granting Accessibility permission lets Desktop input take over the Dictation key (F5) across apps.
You can change the recording shortcut in the plugin settings, where reset buttons now use icons with tooltips.
All three native components remain at 0.1.0.

## 0.1.1

Desktop input now includes a Windows x64 tray editor and a Linux x64/arm64 editor for X11 and Wayland.
The main plugin selects the native component and reports missing system requirements in eight languages.
Expand **npm packages and platforms** in the plugin settings to see package versions and the component in use.
Windows uses WebView2 123+ and writes to standard Unicode EDIT controls.
Linux requires GTK 3 and WebKitGTK 4.1 (2.46 or later) and writes through AT-SPI.
Use the keyboard button on Wayland.
On Windows and X11, press Ctrl+Alt+Space to open the editor or Ctrl+Alt+D for dictation.

Text stays available to copy when the original selection cannot be confirmed.
If insertion is uncertain, check the original field before pasting.
Linux replacements can take two steps. The Windows executable is unsigned.
The Apple silicon helper remains at 0.1.0.

## 0.1.0

Initial release for DSH Desktop on Apple silicon, targeting macOS 14 or later.
Open a floating editor with Control+Option+Space, dictate or type, review the draft
and insert it into a supported field.
The plugin never sends a message.
Check the plugin settings for access permissions, shortcuts and startup diagnostics.

Install `@miorin/dsh-desktop-input@0.1.0` in DSH Desktop, or extract the offline archive
and link its `desktop-input` directory.
Keep `node_modules` inside it. The Mac helper uses an ad hoc signature and is not notarized by Apple.
