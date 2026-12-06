# Opens PaperDesk from this folder in its own app window, starting the local server hidden if it is not running.
# The window uses your normal Edge or Chrome profile, so it shares desks, sign-in and site data with the installed
# app at http://localhost:8080. The server it starts stops by itself after 30 idle minutes; an open window keeps
# working from its offline copy, and the next launch starts the server again.
# -LegacyProfile opens the private profile that older versions used, to export desks made there.
param([switch]$LegacyProfile)
$root = $PSScriptRoot
$url = 'http://localhost:8080'
$dataDir = Join-Path $env:LOCALAPPDATA 'PaperDesk'
$legacyDir = Join-Path $dataDir 'browser-profile'

function Test-Server { try { (Invoke-WebRequest "$url/sw.js" -UseBasicParsing -TimeoutSec 1).StatusCode -eq 200 } catch { $false } }
function Show-Message([string]$Text, [int]$Icon = 64) { [void](New-Object -ComObject WScript.Shell).Popup($Text, 0, 'PaperDesk', $Icon) }

if (-not (Test-Server)) {
  $server = Start-Process powershell -WindowStyle Hidden -PassThru -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$root\serve_pwa.ps1`"", '-Quiet', '-IdleMinutes', '30'
  for ($i = 0; $i -lt 50 -and -not $server.HasExited -and -not (Test-Server); $i++) { Start-Sleep -Milliseconds 100 }
  if (-not (Test-Server)) {
    Show-Message "PaperDesk could not start its local server on port 8080. Another program may be using that port.`n`nDetails: $dataDir\server.log" 48
    exit 1
  }
}

$browser = @(
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $browser) { Start-Process $url; exit }   # no Edge/Chrome found: fall back to the default browser

if ($LegacyProfile) {
  Start-Process $browser -ArgumentList "--app=$url", "--user-data-dir=`"$legacyDir`"", '--no-first-run', '--no-default-browser-check'
  exit
}

# Once: tell people who used the old private window where those desks went.
$noteShown = Join-Path $dataDir 'profile-note-shown'
if ((Test-Path $legacyDir) -and -not (Test-Path $noteShown)) {
  Show-Message ("PaperDesk now opens in your normal browser profile, so it shares desks with the installed app.`n`n" +
    "Desks made in the old PaperDesk window are still saved. To bring them over, run PaperDesk_PWA.ps1 -LegacyProfile, " +
    "export them with Files & backup (or turn on Sync), then import them here.")
  try { [void](New-Item -ItemType File -Force -Path $noteShown) } catch {}
}

Start-Process $browser -ArgumentList "--app=$url"
