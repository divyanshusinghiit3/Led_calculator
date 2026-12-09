param(
    [int]$Port = 0,
    [string]$Folder = ".",
    [switch]$Lan
)

# Resolve directory
$folderPath = (Resolve-Path $Folder).Path
if (-not (Test-Path (Join-Path $folderPath "index.html"))) {
    if (Test-Path (Join-Path $folderPath "..\dist\index.html")) {
        $folderPath = (Resolve-Path (Join-Path $folderPath "..\dist")).Path
    } elseif (Test-Path (Join-Path $folderPath "..\LED_Calculator_Offline\index.html")) {
        $folderPath = (Resolve-Path (Join-Path $folderPath "..\LED_Calculator_Offline")).Path
    }
}

# Find an available port if not specified
if ($Port -eq 0) {
    for ($p = 8080; $p -le 8999; $p++) {
        $ipGlobal = [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties()
        $endpoints = $ipGlobal.GetActiveTcpListeners()
        $used = $endpoints | Where-Object { $_.Port -eq $p }
        if (-not $used) {
            $Port = $p
            break
        }
    }
}
if ($Port -eq 0) { $Port = 8080 }

$url = "http://localhost:$Port/"

$mime = @{
    ".html"        = "text/html; charset=utf-8"
    ".htm"         = "text/html; charset=utf-8"
    ".js"          = "application/javascript; charset=utf-8"
    ".mjs"         = "application/javascript; charset=utf-8"
    ".css"         = "text/css; charset=utf-8"
    ".json"        = "application/json"
    ".webmanifest" = "application/manifest+json"
    ".svg"         = "image/svg+xml"
    ".png"         = "image/png"
    ".jpg"         = "image/jpeg"
    ".jpeg"        = "image/jpeg"
    ".ico"         = "image/x-icon"
    ".woff2"       = "font/woff2"
    ".woff"        = "font/woff"
    ".ttf"         = "font/ttf"
}

function Get-DefaultLedgerPath {
    foreach ($name in @("OneDriveCommercial", "OneDrive", "OneDriveConsumer")) {
        $root = [System.Environment]::GetEnvironmentVariable($name)
        if (-not [string]::IsNullOrWhiteSpace($root) -and [System.IO.Directory]::Exists($root)) {
            return [System.IO.Path]::Combine($root, "LightForms", "team-stock-ledger.json")
        }
    }
    return [System.IO.Path]::Combine($env:LOCALAPPDATA, "LightForms", "team-stock-ledger.json")
}

function Resolve-LedgerPath($request) {
    $requested = $request.QueryString["path"]
    if ([string]::IsNullOrWhiteSpace($requested)) {
        $path = Get-DefaultLedgerPath
    } else {
        $requested = [System.Uri]::UnescapeDataString($requested)
        if ([System.IO.Path]::IsPathRooted($requested)) {
            $path = $requested
        } else {
            $path = [System.IO.Path]::Combine($folderPath, $requested)
        }
    }
    $path = [System.IO.Path]::GetFullPath($path)
    if (-not $path.EndsWith(".json", [System.StringComparison]::OrdinalIgnoreCase)) {
        throw "Ledger path must end with .json"
    }
    $dir = [System.IO.Path]::GetDirectoryName($path)
    if (-not [System.IO.Directory]::Exists($dir)) { [System.IO.Directory]::CreateDirectory($dir) | Out-Null }
    return $path
}

function Read-LedgerFile($path) {
    if (-not [System.IO.File]::Exists($path)) { return @{ Revision = 0; Body = "" } }
    $text = [System.IO.File]::ReadAllText($path, [System.Text.Encoding]::UTF8)
    $newline = $text.IndexOf("`n")
    if ($newline -lt 0) {
        $parsed = 0
        [void][int]::TryParse($text.Trim(), [ref]$parsed)
        return @{ Revision = $parsed; Body = "" }
    }
    $parsed = 0
    [void][int]::TryParse($text.Substring(0, $newline).Trim(), [ref]$parsed)
    return @{ Revision = $parsed; Body = $text.Substring($newline + 1) }
}

function Write-LedgerFile($path, [int]$revision, [string]$body) {
    $dir = [System.IO.Path]::GetDirectoryName($path)
    $temp = [System.IO.Path]::Combine($dir, ([System.IO.Path]::GetFileName($path) + ".tmp"))
    [System.IO.File]::WriteAllText($temp, ($revision.ToString() + "`n" + $body), (New-Object System.Text.UTF8Encoding($false)))
    if ([System.IO.File]::Exists($path)) {
        try {
            [System.IO.File]::Replace($temp, $path, $null)
        } catch {
            [System.IO.File]::Copy($temp, $path, $true)
            [System.IO.File]::Delete($temp)
        }
    } else {
        [System.IO.File]::Move($temp, $path)
    }
}

function Add-CorsHeaders($response) {
    $response.AddHeader("Access-Control-Allow-Origin", "*")
    $response.AddHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
    $response.AddHeader("Access-Control-Allow-Headers", "Content-Type, If-Match, Accept")
    $response.AddHeader("Access-Control-Expose-Headers", "X-Ledger-Revision")
    $response.AddHeader("Cache-Control", "no-store")
}

function Write-Body($response, [string]$body) {
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($body)
    $response.ContentLength64 = $bytes.Length
    if ($bytes.Length -gt 0) { $response.OutputStream.Write($bytes, 0, $bytes.Length) }
}

function Write-JsonError($response, [int]$status, [string]$message) {
    $response.StatusCode = $status
    $response.ContentType = "application/json; charset=utf-8"
    Write-Body $response (@{ error = $message } | ConvertTo-Json -Compress)
    $response.Close()
}

function Handle-StockLedger($context) {
    $request = $context.Request
    $response = $context.Response
    Add-CorsHeaders $response
    try {
        if ($request.HttpMethod -eq "OPTIONS") {
            $response.StatusCode = 204
            $response.Close()
            return
        }

        try {
            $ledgerPath = Resolve-LedgerPath $request
        } catch {
            Write-JsonError $response 400 $_.Exception.Message
            return
        }

        if ($request.HttpMethod -eq "GET") {
            $current = Read-LedgerFile $ledgerPath
            $response.StatusCode = 200
            $response.ContentType = "application/json; charset=utf-8"
            $response.AddHeader("X-Ledger-Revision", [string]$current.Revision)
            Write-Body $response $current.Body
            $response.Close()
            return
        }

        if ($request.HttpMethod -eq "POST") {
            $reader = New-Object System.IO.StreamReader($request.InputStream, [System.Text.Encoding]::UTF8)
            $body = $reader.ReadToEnd()
            $current = Read-LedgerFile $ledgerPath

            $ifMatch = $request.Headers["If-Match"]
            $expected = 0
            [void][int]::TryParse(([string]$ifMatch).Trim(), [ref]$expected)

            if ($expected -ne $current.Revision) {
                $response.StatusCode = 409
                $response.ContentType = "application/json; charset=utf-8"
                $response.AddHeader("X-Ledger-Revision", [string]$current.Revision)
                Write-Body $response $current.Body
                $response.Close()
                return
            }

            $next = $current.Revision + 1
            Write-LedgerFile $ledgerPath $next $body
            $response.StatusCode = 200
            $response.ContentType = "application/json; charset=utf-8"
            $response.AddHeader("X-Ledger-Revision", [string]$next)
            Write-Body $response $body
            $response.Close()
            return
        }

        Write-JsonError $response 405 "Use GET or POST."
    } catch {
        try { Write-JsonError $response 500 $_.Exception.Message } catch { }
    }
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add($url)
if ($Lan) {
    $listener.Prefixes.Add("http://+:$Port/")
}

try {
    $listener.Start()
} catch {
    Write-Host "Error: Could not start local server on $url : $_" -ForegroundColor Red
    exit 1
}

Write-Host ""
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "  LED Strip Stock-Cut Optimizer - Offline Server            " -ForegroundColor Yellow
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host " Local Path: $folderPath"
Write-Host " App URL:    $url" -ForegroundColor Green
if ($Lan) {
    $lanIps = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
        Where-Object { $_.IPAddress -notlike "127.*" -and $_.IPAddress -notlike "169.254.*" } |
        Select-Object -ExpandProperty IPAddress
    foreach ($ip in $lanIps) {
        Write-Host " LAN URL:    http://$ip`:$Port/  (other PCs: set Hub URL to this)" -ForegroundColor Green
    }
}
Write-Host " Status:     RUNNING (100% Offline, No Internet Required)" -ForegroundColor Green
Write-Host "------------------------------------------------------------"
Write-Host " To stop this server: close this window or press Ctrl+C" -ForegroundColor Gray
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host ""

# Automatically launch default browser
try {
    Start-Process $url
} catch {
    Write-Host "Could not open browser automatically. Please open: $url in Chrome or Edge." -ForegroundColor Yellow
}

while ($listener.IsListening) {
    try {
        $context = $listener.GetContext()
        $request = $context.Request
        $response = $context.Response

        if ($request.Url.AbsolutePath -eq "/api/stock-ledger") {
            Handle-StockLedger $context
            continue
        }

        $relPath = $request.Url.LocalPath.TrimStart('/')
        if ([string]::IsNullOrWhiteSpace($relPath)) {
            $relPath = "index.html"
        }

        # URL decode
        $relPath = [System.Uri]::UnescapeDataString($relPath)
        $cleanRelPath = $relPath.Replace('/', [System.IO.Path]::DirectorySeparatorChar)
        $fullPath = [System.IO.Path]::Combine($folderPath, $cleanRelPath)

        # SPA fallback: if file does not exist, serve index.html
        if (-not [System.IO.File]::Exists($fullPath)) {
            $fullPath = [System.IO.Path]::Combine($folderPath, "index.html")
        }

        if ([System.IO.File]::Exists($fullPath)) {
            $ext = [System.IO.Path]::GetExtension($fullPath).ToLower()
            $contentType = if ($mime.ContainsKey($ext)) { $mime[$ext] } else { "application/octet-stream" }
            $response.ContentType = $contentType
            $response.AddHeader("Access-Control-Allow-Origin", "*")
            $response.AddHeader("Cache-Control", "no-cache")

            $bytes = [System.IO.File]::ReadAllBytes($fullPath)
            $response.ContentLength64 = $bytes.Length
            $response.OutputStream.Write($bytes, 0, $bytes.Length)
        } else {
            $response.StatusCode = 404
        }
        $response.Close()
    } catch {
        # ignore disconnects / server shutdown
    }
}
