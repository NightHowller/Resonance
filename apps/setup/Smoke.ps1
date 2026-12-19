$ErrorActionPreference="Stop"
Push-Location "$PSScriptRoot\..\windows"
try {
$env:DOTNET_CLI_TELEMETRY_OPTOUT=1
$env:NUGET_PACKAGES="$env:USERPROFILE\.nuget\packages"
$env:RESONANCE_TEST=Join-Path (Resolve-Path ../../.scratch) ("t"+[guid]::NewGuid().ToString('N'))
$out="$env:RESONANCE_TEST\bin"
dotnet build -c Release -r win-x64 --self-contained true --source "$env:NUGET_PACKAGES" -p:NuGetAudit=false --disable-build-servers -m:1 -p:DefineConstants=SMOKE -o $out
if($LASTEXITCODE){throw 'smoke build'}
ffmpeg -v error -f lavfi -i "sine=frequency=440:duration=9" "$out\fixture.m4a"
if($LASTEXITCODE){throw 'audio fixture'}
ffmpeg -v error -f lavfi -i "color=c=teal:s=128x128" -frames:v 1 "$out\fixture.png"
if($LASTEXITCODE){throw 'cover fixture'}
node ../../tests/local-song.mjs "$out\local-song.wav"
if($LASTEXITCODE){throw 'local song fixture'}
Copy-Item ../desktop/out "$out\ui" -Recurse
Copy-Item ../../tools/yt-dlp.exe "$out\yt-dlp.exe"
Copy-Item ../../tools/qjs.exe "$out\qjs.exe"
$env:RESONANCE_TEST
foreach($n in 1,2){
    $p=Start-Process -FilePath "$out\ResonanceDesk.exe" -WindowStyle Hidden -PassThru
    if(!$p.WaitForExit(140000)){Stop-Process -Id $p.Id; throw 'timeout'}
    if($p.ExitCode){Get-Content "$env:RESONANCE_TEST\log"; throw "exit $($p.ExitCode)"}
    if($env:RESONANCE_PUBLIC_STREAM -eq "only"){Get-Content "$env:RESONANCE_TEST\log";return}
}
Get-Content "$env:RESONANCE_TEST\log"
"Checks passed: "+(Select-String -Path "$env:RESONANCE_TEST\log" -Pattern '^PASS').Count
Get-Content "$env:RESONANCE_TEST\offline.m3u8" | Select-Object -Skip 1 | ForEach-Object {
    ffmpeg -v error -i $_ -f null NUL
    if($LASTEXITCODE){throw 'decode error'}
    "Decoded $([IO.Path]::GetFileName($_))"
}

} finally { Pop-Location }
