<#
  Serves the web/ folder so PaperDesk can run from this PC.

    serve_pwa.ps1                  this PC only (http://localhost:8080) and opens the browser
    serve_pwa.ps1 -Lan             also listens on your Wi-Fi / LAN, for trying it on a phone
    serve_pwa.ps1 -Quiet           for sign-in autostart: no browser, exits if PaperDesk is already running
    serve_pwa.ps1 -IdleMinutes 30  stops after 30 minutes without requests (used by PaperDesk_PWA.ps1)

  The port does not change by itself when 8080 is busy: the browser keeps each address's data apart
  and sign-in accepts only registered addresses, so another port would show an empty desk and fail to
  sign in. Use -Port only on purpose. Problems are written to %LOCALAPPDATA%\PaperDesk\server.log.
#>
param(
  [switch]$Quiet,
  [switch]$Lan,
  [ValidateRange(1, 65535)][int]$Port = 8080,
  [ValidateRange(0, 10080)][int]$IdleMinutes = 0
)
$ErrorActionPreference = 'Stop'
$sep = [System.IO.Path]::DirectorySeparatorChar
$webRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot 'web'))
# Ends with a separator, so "web-old\..." or "website\..." next to "web" never counts as inside it.
$rootPrefix = $webRoot.TrimEnd($sep) + $sep
$logFile = Join-Path $env:LOCALAPPDATA 'PaperDesk\server.log'

function Write-Problem([string]$Text) {
  $line = '{0:yyyy-MM-dd HH:mm:ss}  {1}' -f (Get-Date), $Text
  if (-not $Quiet) { Write-Host $line -ForegroundColor Red }
  try {
    [void](New-Item -ItemType Directory -Force -Path (Split-Path $logFile))
    Add-Content -LiteralPath $logFile -Value $line
  } catch {}
}

function Test-PaperDeskServer([int]$P) {
  try { (Invoke-WebRequest "http://localhost:$P/sw.js" -UseBasicParsing -TimeoutSec 2).StatusCode -eq 200 } catch { $false }
}

$bindAddr = if ($Lan) { [System.Net.IPAddress]::Any } else { [System.Net.IPAddress]::Loopback }
$listener = New-Object System.Net.Sockets.TcpListener($bindAddr, $Port)
try {
  $listener.Start()
} catch {
  if (Test-PaperDeskServer $Port) {
    if (-not $Quiet) {
      Write-Host "  PaperDesk is already running at http://localhost:$Port" -ForegroundColor Green
      Start-Process "http://localhost:$Port"
    }
    exit 0
  }
  Write-Problem ("Port $Port is in use by another program, so PaperDesk cannot start. Close that program and try again. " +
    "(serve_pwa.ps1 -Port <number> picks another port, but that is a different address: its desks are separate, " +
    "and sign-in works only after the address is registered as described in README.md.)")
  if (-not $Quiet) { Read-Host '  Press Enter to close' | Out-Null }
  exit 1
}

# Local Wi-Fi / LAN IPv4 address, only needed with -Lan.
$lanIp = $null
if ($Lan) {
  try {
    # An active adapter with a default gateway (skips WSL / Hyper-V virtual adapters).
    $lanIp = [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces() |
      Where-Object { $_.OperationalStatus -eq 'Up' -and $_.NetworkInterfaceType -ne 'Loopback' } |
      ForEach-Object { $p = $_.GetIPProperties(); if ($p.GatewayAddresses | Where-Object { $_.Address.AddressFamily -eq 'InterNetwork' -and $_.Address.ToString() -ne '0.0.0.0' }) { $p.UnicastAddresses } } |
      Where-Object { $_.Address.AddressFamily -eq 'InterNetwork' } |
      Select-Object -First 1 | ForEach-Object { $_.Address.ToString() }
  } catch {}
  if (-not $lanIp) { $lanIp = '<this PC''s IP address>' }
}

if (-not $Quiet) {
  Write-Host ''
  Write-Host '  ============================================================' -ForegroundColor Cyan
  Write-Host '   PaperDesk local server is running' -ForegroundColor Green
  Write-Host '  ============================================================' -ForegroundColor Cyan
  Write-Host "   On this PC (install from here):  http://localhost:$Port" -ForegroundColor Yellow
  if ($Lan) {
    Write-Host "   On a phone on the same Wi-Fi:    http://${lanIp}:$Port" -ForegroundColor Yellow
    Write-Host '   A phone gets plain http here, which browsers do not treat as secure: it can look' -ForegroundColor DarkYellow
    Write-Host '   around, but cannot install the app, work offline, sync or sign in. On phones use' -ForegroundColor DarkYellow
    Write-Host '   the published https address instead.' -ForegroundColor DarkYellow
  } else {
    Write-Host '   Only this PC can connect. Add -Lan to try it from a phone on your Wi-Fi.'
  }
  Write-Host '  ------------------------------------------------------------'
  Write-Host '   Press Ctrl+C in this window to stop the server.'
  Write-Host ''
  Start-Process "http://localhost:$Port"
}

$mimeMap = @{
  '.html' = 'text/html; charset=utf-8'
  '.css'  = 'text/css; charset=utf-8'
  '.js'   = 'text/javascript; charset=utf-8'
  '.mjs'  = 'text/javascript; charset=utf-8'
  '.json' = 'application/json; charset=utf-8'
  '.webmanifest' = 'application/manifest+json; charset=utf-8'
  '.txt'  = 'text/plain; charset=utf-8'
  '.md'   = 'text/markdown; charset=utf-8'
  '.png'  = 'image/png'
  '.jpg'  = 'image/jpeg'
  '.webp' = 'image/webp'
  '.svg'  = 'image/svg+xml'
  '.ico'  = 'image/x-icon'
  '.wasm' = 'application/wasm'
}

# Each connection runs on its own thread: browsers open idle "preconnect" sockets that must not block real requests.
$handler = {
  param($client, $rootPrefix, $mimeMap)
  $stream = $null
  function Send-Response([int]$Code, [string]$Reason, [string]$Type, [byte[]]$Body, [bool]$HeadOnly) {
    $header = "HTTP/1.1 $Code $Reason`r`nContent-Type: $Type`r`nContent-Length: $($Body.Length)`r`n" +
      "Cache-Control: no-cache`r`nX-Content-Type-Options: nosniff`r`nConnection: close`r`n`r`n"
    $hBytes = [System.Text.Encoding]::ASCII.GetBytes($header)
    $stream.Write($hBytes, 0, $hBytes.Length)
    if (-not $HeadOnly -and $Body.Length) { $stream.Write($Body, 0, $Body.Length) }
  }
  function Send-Status([int]$Code, [string]$Reason, [bool]$HeadOnly) {
    Send-Response $Code $Reason 'text/plain; charset=utf-8' ([System.Text.Encoding]::UTF8.GetBytes("$Code $Reason")) $HeadOnly
  }
  try {
    $client.ReceiveTimeout = 5000
    $client.SendTimeout = 5000
    $stream = $client.GetStream()
    $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::ASCII, $false, 1024, $true)
    $reqLine = $reader.ReadLine()
    if (-not $reqLine) { return }            # an idle preconnect socket that closed
    while ($reader.ReadLine()) {}            # skip the request headers

    if ($reqLine -notmatch '^(GET|HEAD)\s+(\S+)\s+HTTP/') { Send-Status 405 'Method Not Allowed' $false; return }
    $headOnly = $Matches[1] -eq 'HEAD'
    $target = ($Matches[2] -split '[?#]')[0]
    try {
      $rawPath = [System.Uri]::UnescapeDataString($target)
      if ($rawPath -eq '/' -or $rawPath -eq '') { $rawPath = '/index.html' }
      if ($rawPath.IndexOf([char]0) -ge 0) { throw 'NUL in path' }
      $rel = $rawPath.TrimStart('/').Replace('/', [string][System.IO.Path]::DirectorySeparatorChar)
      $filePath = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($rootPrefix, $rel))
    } catch { Send-Status 400 'Bad Request' $headOnly; return }

    $inside = $filePath.StartsWith($rootPrefix, [System.StringComparison]::OrdinalIgnoreCase)
    if (-not $inside -or -not [System.IO.File]::Exists($filePath)) { Send-Status 404 'Not Found' $headOnly; return }

    $bytes = [System.IO.File]::ReadAllBytes($filePath)
    $ext = [System.IO.Path]::GetExtension($filePath).ToLowerInvariant()
    $type = if ($mimeMap.ContainsKey($ext)) { $mimeMap[$ext] } else { 'application/octet-stream' }
    Send-Response 200 'OK' $type $bytes $headOnly
  } catch {
    # A browser closing or timing out a socket is routine; anything else is reported by the main loop.
    $e = $_.Exception
    while ($e) {
      if ($e -is [System.IO.IOException] -or $e -is [System.Net.Sockets.SocketException] -or $e -is [System.ObjectDisposedException]) { return }
      $e = $e.InnerException
    }
    throw
  } finally {
    try { $client.Close() } catch {}
  }
}

$pool = [runspacefactory]::CreateRunspacePool(1, 16)
$pool.Open()
$jobs = New-Object System.Collections.Generic.List[object]
$lastRequest = [DateTime]::UtcNow
$accept = $listener.AcceptTcpClientAsync()
try {
  while ($true) {
    # Waits for the next connection without busy polling; the short timeout keeps Ctrl+C responsive.
    if ($accept.Wait(500)) {
      $client = $accept.Result
      $accept = $listener.AcceptTcpClientAsync()
      $lastRequest = [DateTime]::UtcNow
      $ps = [powershell]::Create()
      $ps.RunspacePool = $pool
      [void]$ps.AddScript($handler).AddArgument($client).AddArgument($rootPrefix).AddArgument($mimeMap)
      $jobs.Add([pscustomobject]@{ PS = $ps; Handle = $ps.BeginInvoke() })
    }
    # Collect finished requests: report unexpected errors and free each worker.
    for ($i = $jobs.Count - 1; $i -ge 0; $i--) {
      $job = $jobs[$i]
      if (-not $job.Handle.IsCompleted) { continue }
      try {
        [void]$job.PS.EndInvoke($job.Handle)
        foreach ($err in $job.PS.Streams.Error) { Write-Problem "Request error: $err" }
      } catch {
        $inner = $_.Exception
        while ($inner.InnerException) { $inner = $inner.InnerException }
        Write-Problem "Request failed: $($inner.Message)"
      }
      $job.PS.Dispose()
      $jobs.RemoveAt($i)
    }
    if ($IdleMinutes -gt 0 -and $jobs.Count -eq 0 -and ([DateTime]::UtcNow - $lastRequest).TotalMinutes -ge $IdleMinutes) { break }
  }
} catch {
  Write-Problem "Server stopped: $($_.Exception.Message)"
  exit 1
} finally {
  $listener.Stop()
  $pool.Close()
  $pool.Dispose()
}
