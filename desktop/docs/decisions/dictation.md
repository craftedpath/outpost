# Dictation

The dictation components are at `/__qa/dictation`. The original Tiles prototype is option 1 at `/__qa/voice`.

## What it does
Hold right Option in any app and talk. Letting go puts the words where the cursor is. Escape cancels. In a chat the microphone button beside Send does the same without the key. Text is never sent for the user.

Where the words show and go depends on what is in front:

| In front | Shows in | Words go to |
| --- | --- | --- |
| A chat | The message box | The cursor in the message |
| Another field in Outpost, or a page in the browser pane | The strip | That field |
| Another app | The strip | That app, by paste |
| Outpost with nowhere to type, or an app that did not take the paste | The strip | The clipboard, and the strip says so |

- In the message box the wave takes the typing row and the words grow above it. No button moves. The field stays focused underneath, and the insertion point is fixed when talking starts. Send and Enter finish the dictation; they never send without the last words.
- Settled words are in ink. Words that may still change are in quiet gray.
- The wave is square cells lighting from the middle outward, matching the logo. A light sweeps across while the last words settle. Do not add color to it.
- The strip is 236px, or 400px with words, at the bottom center of the display the pointer is on. It never takes focus or clicks.

## How it is built
- `native/dictation/main.swift` is one small process: hold key, microphone, TinyASR, paste. `scripts/prepare-dictation.mjs` builds it with TinyASR at a pinned commit. Electron cannot see a lone modifier being held, which is why the key is watched there.
- It runs only while dictation is on and a speech model is on this Mac. It drops the model from memory five minutes after the last use.
- Recording starts when the key goes down, and the interface appears after 200 ms, so quick presses do nothing and first words are not lost. Pressing another key before any words are heard cancels, so Option shortcuts still work.
- Ordinary keys pass through the helper only while the hold key is down, for Escape.
- The paste is a clipboard promise, so the helper knows whether an app read it. If one did, the old clipboard goes back. If none did, the words stay there.
- Speech models come from TinyASR's Hugging Face repository at a pinned revision, checked by SHA-256, on first use. This is the only network call. English uses `en-ru-uk`. In long-sentence tests it made fewer mistakes than `en-es-it-pt`, which also dropped a short phrase.
- TinyASR's paragraph model is left out on purpose. A pasted line break runs a command in a terminal.
- Custom words are passed to the recognizer and then matched again in `src/dictationText.js`, because the recognizer gets the spelling but not the capitals.
- Pulse at 25% volume is the default. Each of the six sound pairs uses a single note to start and a lower note on the same instrument to stop. Keep each cue to one note. Changing the sound or volume plays a preview. When muting other audio, wait until the start cue finishes so it plays in full.
- A new sound must stay under 0.8 seconds, fade on its own, and keep almost everything below 2 kHz. Avoid sustained harmonics between 2 and 5 kHz. Trim the lead-in, since the cue marks the moment, and match loudness to Pulse.
- Audio is never written to disk. The last dictation stays in memory only, so it can be copied from Settings.

## Settings > Dictation
On or off, hold key, language, microphone, custom words, sounds with a choice of pair and three volumes, mute other sound, the two macOS permissions, open at login, and the last dictation. Filler words are always removed. Keep the model, post-processing, overlay style and paste method fixed. Do not retain a dictation history.
