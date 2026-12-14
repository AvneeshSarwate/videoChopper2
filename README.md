# MIDI Video Sampler

A macOS Electron app for triggering video cues from a MIDI keyboard. Each of the 128 MIDI notes can point to a video and a cue time in seconds. Import a video on a selected row or reuse an imported clip from a row’s video menu. Play the note or click its piano key to audition it. The latest mapped note takes over the preview and plays forward from its cue. The app remembers the library, mappings, and playback controls locally.

The renderer uses WebGPU with BC texture compression. A worker decompresses the HAP-Q frames and the WGSL shader converts YCoCg to RGB and applies the visual controls. MIDI CC 1–4 control speed, zoom, hue, and contrast. The preview is silent.

## Development

Install Node 22.12 or later, Rust, and FFmpeg with HAP support. Make sure `ffmpeg` and `ffprobe` are on PATH.

```sh
npm install
npm run dev
```

This builds the Rust helper and launches Electron directly from the project with the Vite development server. No app bundle is built for development.

## macOS application

```sh
npm run package:mac
```

This creates `MIDI Video Sampler.app` in `out/` for the current Mac architecture. Packaging stages FFmpeg and its dynamic libraries from PATH. Set `SAMPLER_FFMPEG_STAGING` to reuse an existing relocatable staging directory. The generated app is a local development build without Developer ID signing or notarization.

The Rust converter, HAP-Q reader, Snappy decoder and WebGPU renderer are based on the existing avTools implementations. The original videoSampler inspired the note-on cue behavior and live shader controls.

## Projects

Use **File → Save Project** to write a `.vsampler` file with the media library, note cues, and playback and shader settings. Media references are relative to the project file. New conversions are written beside the source video, and existing `.happack` files can be opened in place. Keep the project and media in the same relative locations when moving them.

Use **Edit → Undo** and **Edit → Redo** for project changes. Undoing an import removes it from the project and leaves the converted media on disk.

## Motion feedback

The MIDI-triggered clip is Input A. In the **Motion feedback** dock, choose an imported clip for Input B to use it as a camera proxy, or click **Use camera** to switch to a webcam. The proxy loops independently of MIDI cue changes. **Use input A** feeds the sampled clip into both paths.

This WGSL port compares current frames against snapshots taken every 80 ms, feeds the motion mask back between frames, and applies the original circular warp, RGB separation, bleed and motion-driven inversion. With feedback enabled, CC 0–6 control those seven parameters and CC 7–10 control speed, zoom, hue and contrast. Projects remember the proxy clip and effect settings. Webcam access is enabled explicitly for the current session.
