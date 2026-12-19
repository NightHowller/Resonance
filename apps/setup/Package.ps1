param([switch]$QA,[switch]$LaunchQA)
$ErrorActionPreference='Stop'
if(!('System.IO.Compression.ZipFile' -as [type])){Add-Type -AssemblyName System.IO.Compression.FileSystem}
$env:DOTNET_CLI_TELEMETRY_OPTOUT=1
$env:NUGET_PACKAGES="$env:USERPROFILE\.nuget\packages"
Set-Location (Resolve-Path "$PSScriptRoot\..\..")
$root=$PWD.Path
$stage=Join-Path $root ('.scratch\pack-'+[guid]::NewGuid().ToString('N'))
$payload="$stage\app"
New-Item -ItemType Directory $payload | Out-Null
$version='2.2.0'
$release=if($QA){$stage}else{"$root\artifacts\release\$version"}
$setup="$release\Resonance-Setup-x64.exe"
if(Test-Path -LiteralPath $setup){throw "Version already built"}
foreach($asset in 'index.html','remix-analysis.js','remix-engine.js','afterglow.svg','Remix-Credits.txt'){
  if(!(Test-Path "apps/desktop/out/$asset")){throw "Missing $asset. Build apps/desktop first."}
}
node apps/setup/icon.cjs "$stage\icon.ico"
if($LASTEXITCODE){throw 'icon'}
Push-Location apps/windows
try {
  dotnet publish -c Release -r win-x64 --self-contained true -o "$payload" --source "$env:NUGET_PACKAGES" -p:NuGetAudit=false -p:DebugType=None -p:ApplicationIcon="$stage\icon.ico" --disable-build-servers -m:1
  if($LASTEXITCODE){throw 'publish'}
} finally { Pop-Location }
Copy-Item apps/desktop/out "$payload\ui" -Recurse
Copy-Item "$root\tools\yt-dlp.exe" "$payload\yt-dlp.exe"
Copy-Item "$root\tools\qjs.exe" "$payload\qjs.exe"
$licenses=New-Item -ItemType Directory "$payload\Licenses"
Copy-Item "$payload\ui\Remix-Credits.txt" $licenses
Copy-Item 'C:\Program Files\Git\ucrt64\share\licenses\libtasn1\COPYING.LESSERv2' "$licenses\TagLibSharp-LGPL-2.1.txt"
Copy-Item "$env:NUGET_PACKAGES\microsoft.netcore.app.runtime.win-x64\10.0.15\*.txt" $licenses
foreach($pkg in 'next','react','react-dom','lucide-react','@tanstack/react-virtual','@tanstack/virtual-core'){
  $name=$pkg.Replace('/','-')
  Get-ChildItem "node_modules\$pkg\license*" | Select-Object -First 1 | Copy-Item -Destination "$licenses\$name.txt"
}
'Resonance Music 2.2.0 • WebView2, .NET 10, Microsoft.Data.Sqlite and SQLitePCLRaw. TagLibSharp 2.3.0, Brian Nickel, Gabriel Burt, Stephen Shaw and contributors, LGPL 2.1. Source and build instructions at https://github.com/mono/taglib-sharp . The separate library DLL may be replaced with a compatible modified version. Bundled tools: yt-dlp (The yt-dlp project, Unlicense) and QuickJS-NG 0.18.0 (Fabrice Bellard, MIT).' | Set-Content "$licenses\Components.txt"
$compiler="$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$flags=@('/nologo','/target:winexe','/platform:x64','/optimize+',"/win32icon:$stage\icon.ico",'/r:System.IO.Compression.dll','/r:System.IO.Compression.FileSystem.dll','/r:Microsoft.CSharp.dll')
if($QA){$flags+='/define:QA'}
& $compiler @flags /define:UNINSTALL "/out:$payload\Uninstall.exe" "$root\apps\setup\Setup.cs"
if($LASTEXITCODE){throw 'uninstaller compile'}
$all=Get-ChildItem $payload -Recurse -File
if($all|Where-Object {$_.Name -match '(^\.env(?:\.|$)|\.db$|\.wav$|\.mp3$|\.flac$|\.cs$|\.pdb$|global.json|appsettings|\.m3u8$)'} ){throw 'Unexpected files in payload'}
if([Text.Encoding]::Unicode.GetString([IO.File]::ReadAllBytes("$payload\ResonanceDesk.dll")).Contains('RESONANCE_TEST')){throw 'Smoke binary'}
$all.FullName.Replace("$payload\",'') | Set-Content "$stage\manifest.txt"
[IO.Compression.ZipFile]::CreateFromDirectory($payload,"$stage\app.zip")
New-Item -ItemType Directory $release -Force | Out-Null
& $compiler @flags "/resource:$stage\app.zip,app.zip" "/out:$setup" "$root\apps\setup\Setup.cs"
if($LASTEXITCODE){throw 'installer compile'}
"Stage $stage"
Get-Item -LiteralPath $setup | Select-Object FullName,Length
$hash=(Get-FileHash -Algorithm SHA256 $setup).Hash.ToLowerInvariant()
"$hash  Resonance-Setup-x64.exe" | Set-Content -Encoding ascii "$release\SHA256SUMS.txt"
$hash
if($QA){
    if($LaunchQA){
        Add-Type -TypeDefinition '
using System;
using System.Runtime.InteropServices;
public class CloseTestWindow {
    delegate bool Visitor(IntPtr h,IntPtr l);
    [DllImport("user32.dll")]static extern bool EnumWindows(Visitor visit,IntPtr data);
    [DllImport("user32.dll")]static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern int GetWindowText(IntPtr h,System.Text.StringBuilder text,int size);
    [DllImport("user32.dll")]static extern bool PostMessage(IntPtr h,uint msg,IntPtr w,IntPtr l);
    public static bool Close(uint id){
        bool sent=false;
        EnumWindows(delegate(IntPtr h,IntPtr unused){
            uint pid;GetWindowThreadProcessId(h,out pid);if(pid!=id)return true;
            var title=new System.Text.StringBuilder(128);GetWindowText(h,title,128);
            if(title.ToString()=="Resonance"){sent=PostMessage(h,16,IntPtr.Zero,IntPtr.Zero);return false;}
            return true;
        },IntPtr.Zero);
        return sent;
    }
}'
    }
    $env:RESONANCE_QA="$stage\profile"
    New-Item -ItemType Directory "$env:RESONANCE_QA\ResonanceNext\User" | Out-Null
    $marker="$env:RESONANCE_QA\ResonanceNext\User\preserve.txt"
    Set-Content $marker "intact"
    $location="$env:RESONANCE_QA\Programs\ResonanceNext"
    foreach($pass in 1,2){
        $process=Start-Process -FilePath $setup -PassThru -WindowStyle Hidden -Wait
        if($process.ExitCode){Get-Content "$env:RESONANCE_QA\error.log";throw 'setup failure'}
        $current=Get-Content "$location\current.txt"
        $link=(New-Object -ComObject WScript.Shell).CreateShortcut("$env:RESONANCE_QA\Menu\Resonance Music.lnk")
        if($link.TargetPath -ne "$location\app-$current\ResonanceDesk.exe" -or !(Test-Path $link.TargetPath)){throw 'shortcut mismatch'}
        if((Get-Content $marker) -ne "intact"){throw 'data missing'}
        if((Get-ChildItem $location -Directory).Count -ne 1){throw 'upgrade left stale payload'}
        "PASS setup $pass and link"
        if($LaunchQA){
            $base=[Environment]::GetFolderPath('LocalApplicationData')
            if(!$base.Contains('#!sandbox.')){throw 'This check needs an isolated Windows profile.'}
            $data=Join-Path $base 'ResonanceNext\User'
            if($pass -eq 1 -and (Test-Path $data)){throw 'Need a fresh profile.'}
            $process=Start-Process -FilePath "$env:RESONANCE_QA\Menu\Resonance Music.lnk" -WindowStyle Hidden -PassThru
            Start-Sleep -Seconds 5
            $app=Get-Process -Name ResonanceDesk -ErrorAction Stop | Where-Object {$_.Path -eq $link.TargetPath} | Select-Object -First 1
            if(!$app -or !(Test-Path "$data\resonance.db") -or !(Test-Path "$data\WebView")){throw 'production host launch failed'}
            "PASS linked app opened WebView and SQLite"
            if(![CloseTestWindow]::Close($app.Id) -or !$app.WaitForExit(8000)){Stop-Process -Id $app.Id; throw 'window close failed'}
            if($pass -eq 1){$dbhash=(Get-FileHash "$data\resonance.db").Hash}
            elseif((Get-FileHash "$data\resonance.db").Hash -ne $dbhash){throw 'Unexpected database change on upgrade'}
        }
    }
    $process=Start-Process -FilePath "$location\app-$current\Uninstall.exe" -PassThru -WindowStyle Hidden -Wait
    for($n=0;$n -lt 50 -and (Test-Path $location);$n++){Start-Sleep -Milliseconds 100}
    if((Test-Path $location) -or (Test-Path "$env:RESONANCE_QA\Menu\Resonance Music.lnk") -or (Get-Content $marker) -ne 'intact'){
      Get-Content "$env:RESONANCE_QA\error.log" -ErrorAction SilentlyContinue
      throw 'uninstall failure'
    }
    if($LaunchQA -and (Get-FileHash "$data\resonance.db").Hash -ne $dbhash){throw 'Database changed on uninstall'}
    'PASS uninstall keeps data'
}


