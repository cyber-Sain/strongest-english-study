param([string]$Output,[string]$Cache=(Join-Path $env:TEMP "study-build"))
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath "$PSScriptRoot\..\..").Path
$brand = Get-Content -LiteralPath "$root\frontend\src\lib\brand.json" -Encoding UTF8 -Raw | ConvertFrom-Json
if(!$Output) { $Output = Join-Path $root "dist" }
$version = '1.0.3650.58'
$hash = '911A472128C82AC8BAA0C486C23342CC9DD6E7DC50D754E676726642CA065C60'
$archive = "$Cache\microsoft.web.webview2.$version.zip"
$env:TEMP="$Cache\temp"
$env:TMP=$env:TEMP
New-Item -ItemType Directory -Path $env:TEMP,$Output -Force | Out-Null
if(!(Test-Path -LiteralPath $archive)) {
    Invoke-WebRequest -UseBasicParsing -Uri "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/microsoft.web.webview2.$version.nupkg" -OutFile $archive
}
if((Get-FileHash -LiteralPath $archive).Hash -ne $hash){throw 'WebView2 package hash mismatch'}
$lib = "$Cache\webview2\lib\net462"
Expand-Archive -LiteralPath $archive -DestinationPath "$Cache\webview2" -Force
$core = "$lib\Microsoft.Web.WebView2.Core.dll"
$forms = "$lib\Microsoft.Web.WebView2.WinForms.dll"
$loader = "$Cache\webview2\runtimes\win-x64\native\WebView2Loader.dll"
$exe = Join-Path $Output ($brand.name+'.exe')
$compiler = "$env:SystemRoot\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$assemblyVersion = "1.0.0.0"
$source = Join-Path $env:TEMP 'SainDesktopVersion.cs'
$attributes = '[assembly:System.Reflection.AssemblyVersion("' + $assemblyVersion + '")][assembly:System.Reflection.AssemblyFileVersion("' + $assemblyVersion + '")]'
[IO.File]::WriteAllText($source,$attributes,[Text.Encoding]::ASCII)
$options = @('/nologo','/target:winexe','/platform:x64','/optimize+','/codepage:65001',
    "/out:$exe","/win32manifest:$PSScriptRoot\app.manifest",
    '/r:System.dll','/r:System.Core.dll','/r:System.Drawing.dll','/r:System.Windows.Forms.dll',"/r:$core","/r:$forms",
    "/resource:$core,Microsoft.Web.WebView2.Core.dll","/resource:$forms,Microsoft.Web.WebView2.WinForms.dll",
    "/resource:$loader,WebView2Loader.dll","/resource:$Cache\webview2\LICENSE.txt,WebView2.LICENSE.txt",
    "/resource:$Cache\webview2\NOTICE.txt,WebView2.NOTICE.txt",
    $source,"$PSScriptRoot\Program.cs","$PSScriptRoot\Host.cs","$PSScriptRoot\StudyWindow.cs")
& $compiler @options
if ($LASTEXITCODE) {throw 'Windows build failed'}
Get-Item -LiteralPath $exe | Select-Object FullName,Length
