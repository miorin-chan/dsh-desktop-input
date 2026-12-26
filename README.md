# dsh-desktop-input

[简体中文](README.zh.md)

Place the cursor in a Mac app and press **⌃⌥Space** to open the DSH floating editor,
or press **Dictation (F5)** to open straight into recording.
Type or dictate, review the draft and press Enter or **⌃⌥Space** again to insert it at the original cursor position.
The plugin writes to supported text fields.
It never sends messages or installs or switches input sources.

## Install and grant access

Use DSH Desktop running natively on a Mac with Apple silicon and macOS 14 or later.
Under **Plugins → Add plugin**, install `@miorin/dsh-desktop-input@0.1.0` with optional dependencies enabled.
The Mac component installs automatically.
For offline installation or if a registry has not made the component available yet,
extract the `darwin-arm64` offline archive from [Releases](https://github.com/miorin-chan/dsh-desktop-input/releases)
and select the complete `desktop-input` directory, including `node_modules`.
Keep the directory in place. The editor can start and edit text offline.
Online speech and refinement need their services.

Open **Desktop input** in Plugins to check whether the editor is ready and
which permissions and shortcuts are available.
If the component is missing or incompatible, reinstall the complete plugin with optional dependencies enabled.
The details show the expected component name and version.
Only the main plugin needs to be managed in DSH.

Inserting text into another app requires macOS Accessibility permission.
Allow the item named in the macOS prompt under **System Settings → Privacy & Security → Accessibility**.
Typing and local acronym merging work without a microphone or a model.

## Insert or replace text

1. Click where you want to insert text or select the text to replace in a local app.
   Press **⌃⌥Space** (toggle shortcut) to open the editor, or press **Dictation (F5)** (dictation shortcut)
   to open straight into recording.
   You can add, remove, or record custom shortcuts in each mutually exclusive group
   on the plugin detail page (the menu bar icon stays available when empty or taken).
2. Type or paste into the floating editor. Use Shift+Enter for a new line.
   Open **+** to try a sample or join acronyms locally.
3. Press Enter, click the blue arrow, or press **⌃⌥Space** again.
   After a successful insertion the editor closes and focus returns to the app.
   Press Esc when text is present to clear the content first (undoable with Command+Z);
   press Esc on an empty editor to close it.
   Switching windows or clicking the menu bar icon hides the editor and keeps the draft.

In DSH Desktop, the floating editor closes before inserting text into the chat draft.
You decide when to send it. After switching apps, open the editor again at the new destination.
Password fields, terminal apps and some custom editors are unsupported.
If permission is missing, the destination is uncertain or insertion fails, the draft stays available to copy manually.
The plugin never reads the entire document, simulates a send keystroke or pastes automatically.
Drafts live in memory until you disable **Desktop input** or quit DSH.
If the helper stops, re-enable the plugin.

### When the text field can't be detected

Some apps, such as WeChat, don't let the plugin see their text fields.
To insert there, click into the text field first, then open the editor.
The plugin types a single-line draft at the cursor, and the editor shows **Field not confirmed** next to the app name.
You still send the message yourself. The plugin recognizes these apps by itself, and other apps are unaffected:
if you simply have not clicked into a text field, the editor still asks you to.
Terminals and developer tools are excluded.
To stop inserting into these apps, turn off **Insert even when the text field can't be detected**
on the plugin detail page.

The plugin can confirm only that the window is unchanged, not the cursor position,
the open chat or the result, so check the text field afterwards.
If the cursor is not in a text field, the app may treat the text as shortcuts.
The editor is empty the next time you open it. If nothing arrived, click into the text field,
reopen the editor, press Command+Z to restore the draft and press Enter to try again.
Drafts with line breaks are not inserted.

## Dictation and refinement

Pressing **Dictation (F5)** (or any custom dictation shortcut) opens straight into recording
when an editable field is focused, regardless of the toggle below; when no editable field is focused
or the target is protected, it plays a system alert sound without opening the editor.
Press it again in the editor to stop recording into the draft, press again to append another segment,
and press Enter or **⌃⌥Space** to insert.

**Start voice input on open** is off by default. When enabled, opening an empty floating editor via **⌃⌥Space**
or the menu bar icon automatically starts dictation if a speech provider is ready.
Pressing **⌃⌥Space** again finishes any active recording (and automatic refinement) or inserts the draft before closing;
if insertion cannot complete or there is a conflict or error, it plays an alert sound and keeps the editor open.
Toggling this setting never restarts the editor or discards your draft.
Existing drafts, protected targets, uncertain insertion warnings, and unready speech providers stay in typing mode.
Cloud recognition still asks for confirmation before accessing the microphone.

Click the microphone or press ⇧⌘D in the editor to start dictation manually.
The panel stays on a single row while the draft is empty and shows the live waveform.
Press Enter or ⇧⌘D or click the stop button to transcribe.
Cancel, press Esc or switch windows to discard the recording.
If you edit while waiting, preview the result and choose where to insert it or copy it.

Enable manual or automatic refinement in the **Dictation refinement** plugin.
Use the sparkle button for a transcript or selection.
During automatic refinement you can keep the original.
In review, click a highlight to undo or restore one change.
Use the curved arrow for the passage and the checkmark to finish.

Dictation uses your DSH speech provider and language.
Allow microphone access on first use. Cloud recognition asks you to confirm the service before recording.
Model refinement sends the dictated passage or selected text to the configured model.
Cloud recognition and model refinement may incur charges.
The editor has no chat session and supplies no session vocabulary or examples.

## Development checks

Use Swift 6, Node.js 24 and pnpm 11.
Run `pnpm install --frozen-lockfile` and `npm run build` here to link this checkout in DSH Desktop.
Run `npm run pack:platform` to create two package archives and a self-contained `desktop-input` directory
under `bin/delivery-*/`.
Preserve file permissions when copying the directory.

Run `npm test` and `npm run check` with DSH development environment variables available.
On Mac the tests briefly create a menu bar icon and exercise the WebKit editor in a hidden window
with simulated levels and service replies.

[Project documentation](docs/README.md)
