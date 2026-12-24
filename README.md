# dsh-desktop-input

[简体中文](README.zh.md)

Type, dictate and review text in a floating editor in DSH Desktop on Mac.
It writes only to its own test field.
Typing and local acronym merging work without a microphone or a model.
No accessibility access or input source is required.

## Build and use

Use a Mac with Swift 6, Node.js 24 and pnpm. This prototype links local development builds of `cs-ai-acronyms`,
`text-morphisms` and `dsh-voice-dictation` under `../../packages/`.
Build those first. Run `pnpm install --frozen-lockfile` and `npm run build` here.
Choose this directory under **Plugins → Add plugin** in DSH Desktop.

1. Click the keyboard icon in the macOS menu bar and start typing.
   The single row expands when the text wraps.
   Press Enter or click the blue arrow to insert, or use Shift+Enter for a new line.
   The test field appears below after the first insertion.
   Keep typing to append another sentence.
2. Click the microphone or press ⇧⌘D in the editor to start dictation.
   Watch the waveform and timer. Press Enter or ⇧⌘D to stop and transcribe, or Escape to discard.
   Switching windows during recording discards the audio.
   If you edit while waiting, preview the result and choose where to insert it or copy it.
3. Enable manual or automatic refinement in the dictation refinement plugin.
   Use the sparkle button for a transcript or selection.
   During automatic refinement you can keep the original.
   In review, click a highlight to undo or restore one change.
   Use the curved arrow for the passage and the checkmark to finish.
4. Open **+** to paste, try a sample, join acronyms or open the test field.
   With a draft ready, click a position or select text in the test field and press Enter to insert or replace.
   Reopening the editor collapses any previous selection to its end.

Dictation uses your DSH speech provider and language.
Allow microphone access on first use. Cloud recognition asks you to confirm the service before recording.
Model refinement sends the dictated passage or selected text to the configured model.
The editor has no chat session and supplies no session vocabulary or examples.

Closing either window hides both and keeps the draft in memory.
Disabling **Desktop input** or quitting DSH discards it.
If the helper stops, re-enable the plugin.
Other apps and platforms are outside this prototype.

Run `npm test` and `npm run check` with DSH development environment variables available.
On Mac the tests briefly create a menu bar icon and exercise WebKit and AppKit in hidden windows
with simulated levels and service replies.

[Project documentation](docs/README.md)
