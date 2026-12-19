# Resonance for Windows

Resonance 2.2.0 adds **Remix Room** to the Listening desktop app. Start with **Try Remix Room** on an empty Home screen, or open a local song from **Now Playing → Remix** or **Library → … → Remix**. Try the demo from the track menu at any time.

## Play a mix

1. Press Play for the original, or choose **Tick** to start with percussion. Drag a sound onto its module or Tab to it and press Enter. Choose the alternative sound to swap it. Mute, solo, adjust the level or clear each of the four slots independently. Solo isolates layers while keeping the original.
2. Choose **Next beat** or **Next bar**. Waiting changes become active at the boundary. Use **A · Dry** and **B · Mix** to compare. The song and all layers share one audio-thread frame counter. Seek using the energy display.
3. Choose **Subtle**, **Club** or **Glitch** and press **Auto Mix**. Subtle starts with light percussion. Automatic layers recede during quiet passages and add short drum fills in stronger sections. Edit the choices directly, or press **Take over** to keep the sounds at manual levels. For a bonus, combine Tick, Pulse and Haze on a reliable grid and listen for two bars starting on the downbeat.
4. Click the BPM to tap along, correct the tempo by half or double, edit the offset in milliseconds or set the current position as a beat. Analysis estimates a fixed 4/4 grid. Swing, changing tempo or weak attacks can require correction. Below 65% confidence Auto Mix chooses only unpitched texture. Only the demo has known chords. Local bass is always manual.
5. **Undo** restores the preceding choice. **Save recipe** keeps one mix and the last 256 timestamped changes per file fingerprint in local SQLite. Reopen the song and choose **Load recipe**, then **Replay moves**. **Edit moves** cues a selected point. Changes from there replace the later performance. **Export JSON** writes controls and track ID to a new file. No audio or local path is included.
6. **Exit** or Escape returns to the untouched player queue and its original paused or playing position. Opening a song always starts without layers. **Settings → Prepare Mixes** optionally analyzes up to three upcoming or liked songs, sequentially while paused. Cancel, leave Settings or resume playback to stop. A decoder already in flight may finish. Preparation never starts playback.

## Audio and privacy

Remix uses accessible mono or stereo local recordings you have permission to process. The built-in demo and instruments use original synthesis. See [sound and preset credits](apps/desktop/public/Remix-Credits.txt). Layers play over the original recording. There is no stem separation, model, sign-in, cloud processing or audio sharing.

WebView2 must decode the recording. Limits are 128 MiB, 10 minutes and 28.8 million decoded frames per channel at output rate. Online streams and the app’s Global downloads are excluded. Streaming uses the ordinary seek bar without a second full-track waveform fetch. Recipes and a bounded cache of 64 analyses use the catalog ID, length and last-write timestamp. Files are only opened for reading.

The worklet smooths changes, matches stereo power approximately and soft-limits the processed mix. Settled dry bypass passes original decoded samples through the worklet. Both sides then use the existing EQ, meter and Windows output, with a room-only safety knee above 0.94 after EQ. Room volume starts at player volume and is independent. DSP or device resampling can change output samples. The original queue and EQ settings stay intact.

## Build and verify

Use Windows x64 with WebView2, Node 24 and the .NET 10 SDK pinned by apps/windows/global.json. The desktop export is in apps/desktop, the WebView2 host in apps/windows, the installer in apps/setup, and shared types in packages/shared. No apps/web checkout is required.

```powershell
npm ci --ignore-scripts
npm run ci
npm run desktop:build
Push-Location apps/windows
dotnet restore -r win-x64
dotnet build -c Release
Pop-Location
New-Item -ItemType Directory .scratch -Force
./apps/setup/Smoke.ps1
./apps/setup/Package.ps1 -QA
./apps/setup/Package.ps1
```

The host expects the Visual Studio 18 Community ModelBuilder WebView2 SDK path or a WebViewSdk override. Smoke needs FFmpeg. Smoke and packaging need separately provisioned tools/yt-dlp.exe and tools/qjs.exe. Packaging uses the local .NET 10.0.15 x64 runtime packs in NuGet, Git for Windows license files and the .NET Framework x64 compiler. The package script refuses to overwrite a built version. The QA installer redirects shortcuts and installation files to a generated profile and skips registry changes. Production output and SHA256SUMS.txt land under artifacts/release/2.2.0. Build products, credentials, external executables and libraries remain outside Git.

The Node tests run the production worker and worklet with generated audio. Windows smoke uses an isolated library, an independently synthesized 48 kHz stereo song and 44.1/96 kHz fixtures. To try the local fixture yourself, run `node tests/local-song.mjs "Neon Kite.wav"` with a new filename in a test folder and add that folder in Resonance.
