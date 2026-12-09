param(
    [int]$Port = 0,
    [string]$Folder = "."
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

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add($url)

try {
    $listener.Start()
} catch {
    Write-Host "Error: Could not start local server on $url : $_" -ForegroundColor Red
    exit 1
}

Write-Host ""
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "  LED Strip Stock-Cut Optimizer — Offline Server            " -ForegroundColor Yellow
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host " Local Path: $folderPath"
Write-Host " App URL:    $url" -ForegroundColor Green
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
