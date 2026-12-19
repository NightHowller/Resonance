# Resonance Music for Windows · 1.2.0

The Next.js 15 export in apps/desktop reuses the monorepo dependencies, shuffle and duration helpers. apps/windows serves that export from its private Windows WebView2 window. The self-hosted Next server in apps/web retains its own Prisma routes and authentication. Its queues, metadata providers, cache registrations and credentials are outside the Windows package. No WPF or server database migration takes place.

## Windows lifecycle

Run Resonance-Setup-x64.exe, confirm the per-user install and open **Resonance Music** from Start. Windows 11 x64 must have the Microsoft Edge WebView2 runtime and Windows .NET Framework 4.x. The application bundles the WebView2 loader, .NET 10 x64 runtime, Kestrel, SQLite and TagLibSharp. It needs no Node, Docker, server database or AI process. The candidate is unsigned.

Add a folder of licensed local recordings. Use Ctrl+K to search, choose an album and select a track. The top-bar field is the single search entry on every page: results group into Playlists, Albums, Artists and Tracks with type chips, the query and chosen type survive drilling into a result and returning with Back, Escape clears the focused field first and dismisses panels second, and only rows with a ready local file offer Play, Play Next and Add to Queue. Use Q for the queue, Space for playback outside form controls, M for mute, left/right for ten-second seeks and Shift+left/right for track changes. The sidebar separator accepts arrows. Press Tab to reach move and remove actions. The queue has separate buttons for playing next and appending. **Offline → Rescan folders** updates disk availability. Import Spotify Account Data playlist JSON using Import Playlist. Choose a list and inspect the preview. After import, choose Review or Find file and approve only the right recording. M3U8 contains local paths and should be treated as private. The **Global** page searches YouTube Music through its private InnerTube endpoint: type chips narrow by songs, albums, artists, playlists or videos, album and artist rows open a tracklist with Download all, and every song row shows Download unless a normalized title/artist match already exists in the library, in which case it offers Play and an In library badge. Downloads run the bundled yt-dlp with the bundled QuickJS runtime, land in the Global folder under the user data directory, which becomes an approved library root, and are indexed with TagLib metadata so they appear in the library, search and Offline views.

Data lives in %LOCALAPPDATA%\ResonanceNext\User, separate from %LOCALAPPDATA%\Programs\ResonanceNext. Close the app before updating or uninstalling via Installed apps. The installer stages a new program directory and uses a manifest to remove the previous program files. Uninstall retains the library, WebView profile and encrypted key. Clear any saved key in Settings before uninstall if desired. Back up the User folder with the app closed. SQLite uses WAL, schema version 1 and an FTS5 index. Opening a newer schema fails closed. The playlist entry ID belongs to an occurrence. A changed file gets a new ID and needs review instead of inheriting approval.

## Desktop HTTP contract

A single ephemeral 127.0.0.1 HTTP origin serves UI, media and API. Only the native window supplies the per-process X-Resonance header. Host must match, and Origin must match when present. External navigation, popup windows and other WebView requests are blocked. This is a private desktop interface. There is no stable network address. The host strips exception details. JSON fields use camelCase. Send application/json with POST. Empty commands may send {}. A successful operation returns its JSON value directly. Application errors use HTTP status and {error:{code:number,message:string}}. Status codes include 400 invalid input, 401 local model credentials, 403 origin or path, 404 missing recording, 409 stale state, 422 model or URL, 429 busy, 502 malformed upstream and 503 offline. Framework binding and transport failures can return a bare status. The request body limit is 16 MiB.

| Method and route | Request and response |
|---|---|
| GET /api/library | Full initial {tracks,folders,player,lists,liked,history}. folders is a count. No absolute paths. |
| POST /api/scan?add=true or false | Native local-folder picker or rescan approved roots. Waits for completion and returns {cancelled,count,rejected}. |
| GET /api/status | {scanning,count,rejected}. Skip reparse points, system and hidden files. |
| GET /api/search?q=...&offset=0&limit=200 | Up to 160 characters, nonnegative offset and 1–1000 results. FTS prefix AND query (unicode61, diacritics folded) across track title, artist and album, playlist name, folder and description, and imported playlist entry title, artist and album. Returns ranked {id,kind} hits where kind is track, playlist or row; the client resolves row hits to their parent playlist. Artist and album views group local track results. |
| GET /api/track/{id}, /api/album/{id}, /api/artist/{id} | Track or track array. Use a representative track ID for album or artist. Album grouping uses album artist and title. |
| GET /api/media/{id}, /api/art/{id} | Verified file handle beneath approved root with unchanged size and timestamp. Media supports single byte ranges (206 or 416). Art serves embedded JPEG, PNG or WebP under 12 MB. |
| POST /api/player | {queue:[{id,trackId}],index,seconds,volume,muted,shuffle,repeat,width}. Volume 0–1, repeat off/all/one, width 196–370, queue up to 100000 entries within request limit. Returns {saved:true}. Reopen paused. |
| POST /api/like/{id}, /api/history/{id} | Toggle like or record a play. Returns ordered IDs. History keeps up to 100 distinct tracks. |
| GET /api/playlists | Playlist array. Each holds id, name, description, folder, pinned and rows. Each row has id, nullable trackId, original title, artist, album, status, reason and candidates. |
| POST /api/playlists | An Edit object. op=create uses name, description, folder and optional ids of local tracks. Other operations require id of the playlist. update uses the same text fields. pin toggles. add takes track ids, order takes a permutation of row ids, remove takes unique row ids, review takes row and trackId. Returns updated playlist. |
| POST /api/import | Native JSON picker, returns a transient playlist preview array. Up to 16 MiB, 500 playlists and 50000 items. Reads playlists[].items[].track, a single playlist or a playlist array. No account tokens or OAuth. |
| POST /api/import/{id} | Commit one preview ID. Exact requires unique normalized artist/title with consistent supplied album, ISRC and duration within 2 seconds. Recognized edition words block automatic selection. Spotify URIs are never audio URLs. Metadata alone cannot establish editions absent from tags. |
| POST /api/export/{id} | Native save dialog. UTF-8 M3U8 uses absolute paths, duplicate rows and current order. Returns {written,missed} with one-based omitted row numbers, or {cancelled:true}. |
| GET or POST /api/ai | Read or save {enabled,url,model}. Returns {config,hasKey}. HTTP localhost, 127.0.0.1 or [::1] only. Normalized /v1, no proxies or redirects. Disabled initially. |
| POST /api/ai/key | Native masked input, empty clears. DPAPI current user, scoped to endpoint. Returns {hasKey}. |
| GET /api/ai/models | Model ID array via GET /v1/models, timeout 6 seconds. |
| POST /api/ai/chat | {action:mix, similar or why, seed?:trackId}. One active stream, 90 seconds, 1200 generated tokens requested, 12000 content characters. Client abort cancels the outbound POST /v1/chat/completions. Newline-delimited JSON events contain delta, error or {done:true,proposal}. |
| POST /api/ai/apply | Submit the preview {action,ids,expires} unchanged within ten minutes. The app checks pending action, ordered IDs, expiry and files. mix creates a playlist. similar returns approved ids for the player's append action. why has no mutation. |
| GET /api/global/search?q=...&type=all\|songs\|albums\|artists\|playlists\|videos&limit=24 | YouTube Music InnerTube search. Returns {hits:[{type,title,artists,album,videoId,browseId,playlistId,thumb,ms,meta,local,trackId}]}. local and trackId mark songs whose normalized title and artist already exist in the library. Up to 160 characters, limit 1–50. |
| GET /api/global/album/{browseId}, /api/global/playlist/{playlistId} | InnerTube browse. Returns {title,artists,year,description,thumb,tracks:[{videoId,title,artists,ms,number,thumb}]}. Artist browse IDs work through the same route. |
| GET /api/global/art?url=... | Cached proxy for remote artwork. HTTP or HTTPS only, at most 8 MiB, seven-day in-memory cache. |
| GET /api/global/jobs | Recent download jobs, newest first, at most 100: {id,videoId,title,state,error,trackId}. state is queued, downloading, indexing, done or error. |
| POST /api/global/download | {videoId,title?}. Starts a background yt-dlp bestaudio download into the Global folder, adds that folder as a library root when new, indexes the file with TagLib metadata and returns the job. Three downloads run concurrently. |

The model receives either aggregate counts or at most 32 local candidate tracks plus a seed. No account exports, imported track metadata, file paths or tools are included. Mix uses model ranking and fills from local choices up to 30 minutes. Sparse libraries can yield shorter playlists. No web downloads, generated songs, lyrics, crossfade, mini-player or gapless guarantee ship. WebView2 decoding varies with installed codec support. Supported scan extensions are MP3, FLAC, WAV, M4A, OGG, Opus and WebM. The badge reports file metadata, not provenance or mastering quality.

## Reproduction on ArasakaMK1

Use PowerShell 7 from the repository root.

```powershell
$env:NEXT_TELEMETRY_DISABLED=1
$env:DOTNET_CLI_TELEMETRY_OPTOUT=1
$env:npm_config_cache="$PWD\.scratch\npm"
npm run lint
npm run typecheck
npm test
npm run build
npm run desktop:lint
npm run desktop:check
npm run desktop:build
./apps/setup/Smoke.ps1
./apps/setup/Package.ps1 -QA
./apps/setup/Package.ps1
```

Smoke.ps1 builds a separate conditional test executable using synthetic tagged WAVs, injected picker responses and a loopback model mock. The setup QA variant omits registry writes and redirects shortcuts and installs to a temporary profile. Adding -LaunchQA checks the actual production app under an isolated Windows sandbox profile only. The release script refuses to replace an existing version. Increment the version in Setup.cs, Package.ps1 and the host project for a new release.

