# dsh-desktop-input

[简体中文](README.zh.md)

Place the cursor in a desktop app, open the DSH floating editor and type, dictate or refine a draft.
Press **Enter** or click the blue arrow to insert it at the cursor or replace the original selection.
Keep using your usual input method.
The plugin never installs an input source or sends a message for you.

| System running DSH Desktop | Open the editor | Start recording directly | Toggle recording in the editor |
| --- | --- | --- | --- |
| Windows x64 | Ctrl+Alt+Space or the tray keyboard icon | Ctrl+Alt+D | Ctrl+Shift+D |
| Linux x64 or arm64, X11 | Ctrl+Alt+Space or the desktop keyboard button | Ctrl+Alt+D | Ctrl+Shift+D |
| Linux x64 or arm64, Wayland | Desktop keyboard button | Open the editor and click the microphone | Ctrl+Shift+D |
| Apple silicon, macOS 14 or later | ⌃⌥Space or the menu bar keyboard icon | Apple Dictation key (F5) | ⇧⌘D |

## Install and grant access

In **DSH Desktop → Plugins → Add plugin**,
add [@miorin/dsh-desktop-input](https://www.npmjs.com/package/@miorin/dsh-desktop-input).
Leave optional dependencies enabled so the installer selects the matching component.
Windows and Linux require version **0.1.1** or later of the main package.
Open **Desktop input → npm packages and platforms** to see versions and npm links for all four packages.
When the editor is ready, the matching component is marked **In use**.

For a local installation, extract the entire `win32-x64`, `linux` or `darwin-arm64` offline archive.
In **Add plugin**, link the extracted `desktop-input` directory, including `node_modules`.
Keep the directory in place.

Open **Desktop input** in Plugins to check readiness, permissions and shortcuts.
If the component is missing, the details show which package and version you need.
Reinstall the complete plugin. The editor runs only in a local desktop profile.
With the system requirements in place you can type and merge acronyms offline.

- **Windows** requires the Explorer notification area and Microsoft Edge WebView2 Runtime 123 or later.
  The Windows executable is unsigned. Direct insertion supports Unicode `EDIT` and Rich Edit controls.
  In web editors and other apps that expose a writable selection through Windows UI Automation,
  you can insert a single line.
  Copy the draft manually if the app hides the caret or selection.
- **Linux** requires a graphical session, `/usr/bin/python3` (3.9 or later), PyGObject,
  GTK 3 and WebKitGTK 4.1 (engine 2.46 or later).
  Direct insertion requires AT-SPI 2 and an app that exposes an editable field.
  Tests cover GTK entries and text views. X11 global shortcuts require libxcb.
  On Wayland, use the desktop keyboard button.
  Optional GtkLayerShell support keeps the button from taking focus on compatible desktops.
  Dictation requires GStreamer and PulseAudio or the PipeWire PulseAudio service.
  See [Linux packages and checks](docs/README.md#linux-上屏实验).
- **Mac** requires Accessibility permission for insertion.
  Allow the item named in the system prompt under **System Settings → Privacy & Security → Accessibility**.

## Insert or replace text

1. Click at the insertion point or select the text to replace.
   Open the editor using the table above.
   On desktops with global shortcuts, record shortcuts for each action on the plugin detail page.
   Use the arrows to move a shortcut between groups.
2. Type or paste into the editor. Shift+Enter adds a line break.
   Remove line breaks for single-line fields.
   Open **+** to try a sample, merge acronyms or copy the draft.
3. Press Enter, click the blue arrow or press the open shortcut again.
   Successful insertion closes the editor.
   While editing, press Esc to clear the draft and Esc again to close.
   Undo clearing with Ctrl+Z or Command+Z on Mac.
   Switching windows hides the editor and keeps the draft.

Password fields, terminals and unverified editing positions are excluded from direct insertion.
The plugin never reads the whole document, simulates a send keystroke or pastes automatically.
If the cursor or selection changed, select the destination again and reopen the editor.
If insertion is uncertain, **check the destination before pasting**.
Linux inserts and verifies the new text before deleting the original.
An interruption can leave both passages in place. The plugin never retries automatically.
Drafts last until you disable the plugin, the helper exits or you quit DSH.

On X11, selecting or composing text in the editor may clear the selection in the original app.
Keep the draft, reselect the original passage, reopen the editor and confirm.
On Wayland desktops where a click moves focus to the keyboard button, click within two seconds of pointing to it.
Move away and back to try again. On Weston you may need to click back into the original field after insertion.
If a separate IBus candidate window takes focus and hides the editor on Wayland, try Fcitx 5.
Pinyin selection worked with Fcitx 5 on Sway and with IBus on X11.

### When a Mac app hides its text field

In apps such as WeChat, click into the field before opening the editor.
If **Field not confirmed** appears next to the app name, the plugin can check only the window and accepts a single line.
It cannot verify the cursor, the conversation or the result.
Outside a text field the app might treat text as shortcuts.
Check the field afterwards. If nothing arrived, reopen the editor and press Command+Z to restore the draft.
Terminals and developer tools are excluded.
To disable this behavior, turn off **Insert even when the text field can't be detected** on the plugin detail page.

## Review terms before inserting

Enable **Draft glossary** to check terms as you type, paste or dictate.
The floating editor uses the base glossary when enabled and all globally shared folders in this profile.
To include a project, click **Manage** under **Workspace glossaries**,
choose **Share globally** for its folder and confirm.
You can then check several projects in one sentence without choosing a workspace in the editor.
The destination app and your latest chat have no effect on which glossaries apply.

With the base glossary on, type `check the project on github` and click **Term suggestions** in the toolbar.
In the preview, click the highlighted term in the sentence to switch between `github` and `GitHub`.
By default, the preview fixes capitalization, joins standard acronyms and leaves aliases as written.

If there are several suggestions, use the arrow keys or the previous and next buttons to move between them.
Moving the focus keeps your choices intact.
Press Enter or Space to switch spellings, or Tab to reach the other controls.
**Ignore once** skips this occurrence and moves to the next.
Esc closes the preview and returns focus to the unchanged draft.

Click **Apply selected** to update the draft.
Ctrl+Z (Command+Z on Mac) undoes the whole batch.

The editor checks the draft locally without sending it to the DSH host or a model.
If the draft or glossary changes, or the editor cannot verify the glossary, it discards the old suggestions.
You can still edit, dictate and insert text when the glossary is unavailable.

## Dictation and refinement

In a supported field, the dictation shortcut opens the editor and starts recording.
Press it again to transcribe, then again to append another segment.
You can also click the microphone in the editor. A live waveform appears while recording.
Press Enter or click the square to stop and transcribe.
Cancel, press Esc or switch windows to discard the recording.
If you edit while waiting, preview the result and choose where to insert it or copy it.

**Start voice input on open** is off by default.
Enable it to dictate when the editor opens empty and speech is ready.
Existing drafts, protected targets and uncertain insertion warnings stay in typing mode.
Pressing the open shortcut while recording waits for transcription and automatic refinement before attempting insertion.
A conflict or failure keeps the draft available.

Dictation uses your DSH speech provider and language.
Allow microphone access on first use. Cloud recognition asks for confirmation before recording.
Choose **Manual** or **Auto** in **Dictation refinement**.
Auto mode starts warming local models as recording begins.
Use the sparkle button on a transcript or a selection.
Click a highlight to undo or restore one change, the curved arrow to switch passages or the checkmark to finish.

To correct recurring recognition errors, keep **Personal dictation corrections** on in **Dictation refinement**.
Under **Draft glossary → Desktop dictation corrections**, click **Review and enable**.
Check the shared folders and corrections, mark ambiguous terms **Suggest only**, then click **Confirm and enable**.
Once confirmed, changes to shared sources apply to new dictation.
**Original** mode and selection refinement skip these corrections.

Cloud recognition sends the recording to the provider.
Model refinement sends the dictated passage or selection as it reaches that step, including any earlier corrections.
Both may incur charges.
Each model step receives extra terms or examples only if you enable the corresponding references.
Desktop input supplies only matching global terms and relevant examples, without session or workspace IDs.
Reviewing terms and applying personal corrections require no model.

## Development checks

Use Node.js 24, pnpm 11 and the local toolchain.
Windows uses Go 1.22 or later, Linux uses Python 3.9 or later and Mac uses Swift 6.
This source checkout uses the unreleased `@miorin/text-morphisms` component.
Build it first with `pnpm --dir ../../packages/text-morphisms install --frozen-lockfile`.
The packaged plugin includes the component.

Run `pnpm install --frozen-lockfile`, `npm test` and `npm run check` in this directory.
`npm run pack:platform` generates the main package, the local component
and a linkable `desktop-input` directory under `bin/delivery-*/`.
See [project documentation](docs/README.md) for packaging and desktop checks.
