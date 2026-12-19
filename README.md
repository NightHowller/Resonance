# Resonance

Resonance is a Windows music player and library manager. This repository is a curated source snapshot of the Listening desktop app used for build 2.1.0.

- apps/desktop: Next.js desktop interface
- apps/windows: .NET 10 / WebView2 Windows host
- apps/setup: Windows installer packaging and smoke-check scripts
- packages/shared: shared UI and data types

The prebuilt Windows x64 installer is available under Releases. It requires Windows and the WebView2 Runtime. The installer is separate from the source tree.

Development: start with Node.js 20+ and .NET 10. Install the project dependencies, then from the repository root run npm run desktop:build. Build the Windows host using dotnet build apps/windows/ResonanceDesk.csproj. The packaging script additionally expects yt-dlp and QuickJS-NG binaries in tools/, provisioned separately, and the local .NET runtime and license files it references. The original snapshot had no matching npm lockfile; an exact clean rebuild has not been verified.

This snapshot excludes local configuration, libraries, downloads, credentials, generated outputs, third-party executables and older project copies.
