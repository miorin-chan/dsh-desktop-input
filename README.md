# dsh-desktop-input

[简体中文](README.zh.md)

Try a floating editor in DSH Desktop on Mac. It writes only to its own test field.
No microphone, accessibility access, system input source or model is needed.

## Build and use

Use a Mac with Swift 6, Node.js 24 and pnpm. This prototype links local development builds of `cs-ai-acronyms`,
`text-morphisms` and `dsh-voice-dictation` under `../../packages/`.
Build those first. Run `pnpm install --frozen-lockfile` and `npm run build` here.
Choose this directory under **Plugins → Add plugin** in DSH Desktop.

1. Click the keyboard icon in the macOS menu bar.
   The floating editor follows the DSH chat layout and uses your Mac’s language and light or dark appearance.
   Open **+** to paste text, check keyboard shortcuts or close the windows.
2. Choose **Join acronyms** for the selection or the whole draft.
   Open **Changes** and choose an edit to undo or restore it.
3. Click the blue arrow or press Enter to replace the selected text in the test field.
   Shift+Enter starts a line. After inserting, moving the cursor or reopening the windows,
   choose **Use current selection** in the test field or from the menu next to the arrow before inserting again.

Closing either window hides both and keeps the draft in memory.
Disabling **Desktop input** or quitting DSH discards it.
If the helper stops, re-enable the plugin.
Other apps and platforms are outside this prototype.

Run `npm test` and `npm run check` with DSH development environment variables available.
On Mac the tests briefly create a menu bar icon and exercise the AppKit editor in hidden windows.

[Project documentation](docs/README.md)
