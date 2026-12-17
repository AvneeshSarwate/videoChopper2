# Video Chopper 2

Play video from a MIDI keyboard. Give each key a clip and a start time, then play a phrase to cut between shots. A second video or camera can keep moving underneath the cuts. Playback is silent.

**[Download for Apple Silicon](https://github.com/AvneeshSarwate/videoChopper2/releases/download/v0.1.0/VideoChopper2-0.1.0-macOS-arm64.zip)** · **[Download the captioned demo](https://github.com/AvneeshSarwate/videoChopper2/releases/download/v0.1.0/Chopper.mp4)** (3:25, 158 MB) · [Manual](#manual) · [Captions](docs/demo/Chopper.srt)

[![MIDI Video Sampler showing seven mapped keys, the dancer on B3, and the motion feedback controls below the output](docs/screenshots/sampler.jpg)](https://github.com/AvneeshSarwate/videoChopper2/releases/download/v0.1.0/Chopper.mp4)

## Manual

Use the times to jump to the matching chapter in the downloaded video.

| Start playing | Build a set | Perform |
| --- | --- | --- |
| [Install and play a clip](#first-clip) · 0:09 | [Set a cue](#set-a-cue) · 0:26 | [Playback and color](#playback-and-color) · 1:31 |
| [Import and conversion](#import-and-conversion) | [Map a range](#map-a-range) · 0:45 | [Motion feedback](#motion-feedback) · 1:46 |
| [Keyboard and Ableton Live](#keyboard-and-ableton-live) · 1:21 | [Save and move projects](#save-and-move-projects) · 2:36 | [Camera](#camera) · 2:21 |
| [Troubleshooting](#troubleshooting) | [Build from source](#build-from-source) | [MIDI CC reference](#midi-cc-reference) · 2:51 |

## First clip

1. Unzip the [macOS release](https://github.com/AvneeshSarwate/videoChopper2/releases/tag/v0.1.0) and drag **MIDI Video Sampler.app** into Applications. The app includes its converter. You can try it with just a mouse.
2. Click **C4** on the left. Click **Import to C4** and choose a short video in a folder you can write to.
3. Wait for the filename to appear in the row. **Click C4 again** to start playback. Each tap restarts the clip.
4. Click **D4**, open **Video library**, choose the same clip, scrub to another moment and click **Send playhead to D4**. Close the library and alternate C4 and D4 to cut between the two moments.

The release is ad-hoc signed and has no Apple notarization. If macOS blocks the first launch because it cannot verify the developer, check that you trust the download, then follow [Apple’s Open Anyway instructions](https://support.apple.com/en-us/102445).

## Import and conversion

| What you have | What to do | What gets written |
| --- | --- | --- |
| MOV, MP4, M4V, WebM, MKV or AVI | Select a key and click **Import**. | A new `.happack` beside the original. |
| An existing `.happack` | Import the pack directly. | The app reads it in place. |
| A clip already in the library | Click the **Video** cell on another row and pick the clip. | A cue at 0 seconds. No additional media file. |

For example, importing `Reef.mp4` creates `Reef.happack`. Importing the MP4 again creates `Reef-2.happack` if the first pack still exists. The row can still say **Reef.mp4** while the project points to **Reef.happack**. The original stays untouched.

**Why convert?** The sampler can jump straight to a requested frame when a note arrives. The tradeoff is disk space. Allow room for both the temporary conversion and the final pack. Use a short excerpt if you only need a few seconds of a long film.

<details>
<summary>Inside a .happack</summary>

The native Rust helper probes the source with FFprobe. FFmpeg encodes a temporary, silent HAP Q movie using Snappy compression. Rust indexes the frames and writes the pack. The temporary movie is removed after conversion.

During playback the app reads frames by index and caches cue frames. A worker unpacks the data and WebGPU samples the compressed BC3 textures. The WGSL shader converts YCoCg to RGB and applies the effects.

</details>

## Set a cue

A **cue** is a clip plus a start time in seconds. Click the piano key to audition it, the **Video** cell to change or clear its clip, or the **Cue (s)** field to enter a time directly.

1. Select the destination key and open **Video library** above the output.
2. Pick a clip on the left and drag the playhead under the preview. You can browse other clips without changing the cue.
3. Check the note on **Send playhead to…** and click it. This assigns both the previewed clip and the displayed time. Play the note again to test the cut.

![The library previews Swan with B3 selected. The Send playhead to B3 button identifies the destination.](docs/screenshots/cue.jpg)

**While sequencing**, pause incoming notes before committing a cue. MIDI stays active while the library is open, and the last note received changes the selected key.

## Map a range

To turn one continuous shot into a playable sequence, spread its frames over adjacent keys.

1. Drag across the **piano keys**, or click the first key and **Shift-click** the last. Black keys count too.
2. In **Video library**, choose the source clip. Scrub to the first moment and click **Set In**. Scrub forward and click **Set Out**.
3. Check the highlighted span and target keys. Click **Map video range to MIDI range**. This replaces the cues on every selected key. **⌘Z** restores the previous mapping in one step.

![The timeline selection in Reef runs from 3.115 to 24.815 seconds. Six rows from C4 through F4 now show evenly spaced cues.](docs/screenshots/range.jpg)

In the demo, six keys divide 21.7 seconds into five equal jumps. Try playing the keys in order, then reverse the order.

| Key | C4 | C♯4 | D4 | D♯4 | E4 | F4 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| MIDI note | 60 | 61 | 62 | 63 | 64 | 65 |
| Start (s) | 3.115 | 7.455 | 11.795 | 16.135 | 20.475 | 24.815 |

**Out sets the last cue.** Each note plays forward past the next cue and past Out until you trigger another mapped note, stop, or reach the end of the file.

## Keyboard and Ableton Live

Choose your controller in **MIDI input** at the top right. The sampler listens on all channels of that port. Each mapped Note On takes over the output. Releasing the key lets playback continue. If your keyboard labels octaves differently, use the MIDI number at the bottom of the window. Here **C4 = 60**.

### Recreate the demo with your own footage

1. Put a contrasting shot on **B3 (59)** and map a second clip across **C4–F4 (60–65)**.
2. In Live, route a MIDI track to an available virtual bus. The demo uses **IAC Driver (Bus 1)**. Choose the same bus in the sampler.
3. Download a MIDI file below, drag it onto that track and launch the clip. Try 120 BPM.

| MIDI example | What to watch |
| --- | --- |
| [Four notes](docs/demo/four-notes.mid) | Loop **59 → 62 → 59 → 61**. B3 returns to the same shot between two different cuts. |
| [Seven keys with CC](docs/demo/seven-keys-cc.mid) | Enable **Motion feedback** first. The phrase sweeps Input mix, Hue and Wobble across seven cues. |

## Playback and color

**Drag horizontally** on a filled rectangle for a live adjustment. **Double-click** to type an exact value, then press **Return** to commit or **Esc** to cancel. These settings affect the whole performance.

- **Speed** runs from 0.25× to 3×. **Loop** wraps to the beginning of the file. With Loop off, the last frame holds.
- **Zoom**, **Hue**, **Contrast** and **Mirror** change the output. **Reset** restores those four controls and leaves speed and feedback alone.
- **Stop** freezes playback. A new mapped note starts it again. Stop the MIDI sequence too if you need the frame to stay put.
- **Fullscreen** (3:08 in the demo) shows the output while MIDI remains active. Choose **Exit fullscreen** to return to the controls.

## Motion feedback

**Input A** is the shot you play. For **Input B**, choose another imported clip to loop independently of your cuts, or choose **Use input A** to work with one source. Selecting a second clip enables feedback.

Try a dancer on A and moving water on B. Start with **Input mix 0.00**. You see A, while motion in B distorts it. Raise the mix toward **0.40** to bring the water into the picture. At **1.00**, you see B and A drives the motion. The shader samples B horizontally flipped.

| To change… | Adjust |
| --- | --- |
| Which movements register | Lower **Threshold** for subtle movements. Raise **Motion gain** for a stronger response. |
| How long the effect lingers | Raise **Trail decay** toward 1 for longer trails. |
| Color separation | Raise **RGB split** to spread the channels apart. |
| Distortion in moving areas | Raise **Bleed** for stronger displacement or **Invert** for negative colors. |
| The expanding circular ripple | Turn **Wobble** down to 0 to remove the ring while keeping the other effects. |

## Camera

Start a mapped clip, choose a device under **Camera** and click **Use camera**. Allow camera access if prompted. This enables feedback and replaces Input B. Move in front of the camera at a low Input mix to affect the triggered clip, then raise the mix to reveal the camera image.

![A prerecorded virtual camera feeds Input B. The video selector is disabled and Stop camera is available.](docs/screenshots/camera.jpg)

The walkthrough uses a prerecorded virtual camera. **Stop camera** returns to the selected video source. Turning feedback off also stops the camera. Reopening a project leaves the camera off until you enable it again.

## MIDI CC reference

Hover over a parameter to see its current CC number. **Enabling feedback changes the assignments**, including the four playback and color controls. Incoming values from 0 to 127 span each control’s range.

| Control | Feedback off | Feedback on |
| --- | ---: | ---: |
| Speed | 1 | 7 |
| Zoom | 2 | 8 |
| Hue | 3 | 9 |
| Contrast | 4 | 10 |
| Input mix | — | 0 |
| Threshold | — | 1 |
| Motion gain | — | 2 |
| Trail decay | — | 3 |
| RGB split | — | 4 |
| Bleed | — | 5 |
| Invert | — | 6 |
| Wobble | — | 11 |

## Save and move projects

**Save** writes a small `.vsampler` file containing the library, key assignments, cue times, playback and shader settings, and the Input B clip. It points to the converted packs using paths relative to the project file. You can play a saved set with just the project and those packs.

The simplest portable layout is to import from one folder and save into it.

```text
Tides/
├── Tides.vsampler
├── Reef.happack
└── Swan.happack
```

To move the set, copy the folder and use **Open** inside the app to load `Tides.vsampler`. Test a key from each clip. If your packs live in subfolders or outside the project folder, preserve those relative locations too.

| Action | Shortcut | Effect |
| --- | --- | --- |
| Save | ⌘S | Write the current project. A dot beside its name indicates unsaved changes. |
| Save As | ⇧⌘S | Create another version pointing to the same media. Packs stay where they are. |
| Open | ⌘O | Load a saved set. Check the MIDI input before performing. |
| New | ⌘N | Start an empty set with default controls. |
| Undo / Redo | ⌘Z / ⇧⌘Z | Step through edits. Undoing an import leaves the converted file on disk. |

The app remembers the last working state locally and can reopen as **Untitled**. Save a named project for anything you want to recall. New and Open start a fresh undo history.

## Troubleshooting

| Symptom | First check |
| --- | --- |
| No cut when you play | Click the mapped piano key. If it works, check **MIDI input** and the incoming note number. The app produces no audio. |
| Import fails | Check write access and free space beside the source. Try copying the video to a writable folder first. |
| Map button is dimmed | Select at least two keys and two distinct times. Choosing another library clip resets both marks. |
| A saved clip is missing | Open a copy of the `.vsampler` in a text editor and check the media `path`. Restore the matching pack there, then reopen the project. |
| A knob changes the wrong effect | Check whether feedback is enabled and use the matching [CC column](#midi-cc-reference). |
| WebGPU fails to start | The graphics adapter must expose WebGPU with `texture-compression-bc`. |

[Back to the manual](#manual)

## Build from source

For development on macOS, install Node.js 22.12 or later, Rust and FFmpeg with the HAP encoder. Put `ffmpeg` and `ffprobe` on your PATH.

```sh
npm ci
npm run dev
```

Dev mode builds the Rust helper and launches Electron against Vite without packaging. For a standalone app, run `npm run package:mac`. The build targets the architecture of the running Node process and places **MIDI Video Sampler.app** under `out/`. It stages FFmpeg, FFprobe and their dynamic libraries from PATH. Set `SAMPLER_FFMPEG_STAGING` to reuse a relocatable staging directory.

To sign and open the Apple Silicon build locally, run the following commands.

```sh
APP="out/MIDI Video Sampler-darwin-arm64/MIDI Video Sampler.app"
codesign --force --deep --sign - "$APP"
codesign --verify --deep --strict "$APP"
open "$APP"
```

The converter, HAP Q reader, Snappy decoder and WebGPU renderer build on avTools. The original videoSampler inspired the note-triggered playback and visual controls.
