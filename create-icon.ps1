Add-Type -AssemblyName System.Drawing

function Draw-LightFormsIcon([int]$size) {
    $bmp = New-Object System.Drawing.Bitmap($size, $size)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)

    $scale = $size / 64.0

    # 1. Dark Slate Squircle Background
    $bgBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 9, 13, 22)) # #090d16
    $corner = [int](14 * $scale)
    $rect = New-Object System.Drawing.Rectangle(0, 0, $size, $size)
    
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = $corner * 2
    $path.AddArc(0, 0, $d, $d, 180, 90)
    $path.AddArc($size - $d, 0, $d, $d, 270, 90)
    $path.AddArc($size - $d, $size - $d, $d, $d, 0, 90)
    $path.AddArc(0, $size - $d, $d, $d, 90, 90)
    $path.CloseFigure()
    
    $g.FillPath($bgBrush, $path)

    # 2. Golden Amber Border
    $borderPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(200, 245, 158, 11), [float](2.0 * $scale))
    $g.DrawPath($borderPen, $path)

    # 3. Radial Glow in Center
    $glowPath = New-Object System.Drawing.Drawing2D.GraphicsPath
    $glowRect = New-Object System.Drawing.RectangleF([float](10 * $scale), [float](12 * $scale), [float](44 * $scale), [float](44 * $scale))
    $glowPath.AddEllipse($glowRect)
    $pbr = New-Object System.Drawing.Drawing2D.PathGradientBrush($glowPath)
    $pbr.CenterColor = [System.Drawing.Color]::FromArgb(120, 245, 158, 11)
    $pbr.SurroundColors = @([System.Drawing.Color]::FromArgb(0, 245, 158, 11))
    $g.FillPath($pbr, $glowPath)

    # 4. LED Track Bar at Top
    $trackBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 30, 41, 59))
    $trackPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 245, 158, 11), [float](1.2 * $scale))
    $tX = 11 * $scale
    $tY = 10 * $scale
    $tW = 42 * $scale
    $tH = 6 * $scale
    $tCorner = [int](3 * $scale)
    
    $tPath = New-Object System.Drawing.Drawing2D.GraphicsPath
    $tD = $tCorner * 2
    $tPath.AddArc($tX, $tY, $tD, $tD, 180, 90)
    $tPath.AddArc($tX + $tW - $tD, $tY, $tD, $tD, 270, 90)
    $tPath.AddArc($tX + $tW - $tD, $tY + $tH - $tD, $tD, $tD, 0, 90)
    $tPath.AddArc($tX, $tY + $tH - $tD, $tD, $tD, 90, 90)
    $tPath.CloseFigure()
    $g.FillPath($trackBrush, $tPath)
    $g.DrawPath($trackPen, $tPath)

    # 5. Glowing LED Diodes
    $diodeBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 254, 240, 138))
    $r = [float](1.8 * $scale)
    $diodesX = @([float](16 * $scale), [float](26.5 * $scale), [float](37 * $scale), [float](48 * $scale))
    $diodeY = [float](13 * $scale)
    foreach ($dx in $diodesX) {
        $g.FillEllipse($diodeBrush, [float]($dx - $r), [float]($diodeY - $r), [float]($r * 2), [float]($r * 2))
    }

    # 6. Radiant Golden Lightning Bolt
    # Coordinates in 64x64: (35,18) -> (18,36) -> (29,36) -> (25,52) -> (46,30) -> (34,30)
    $boltPts = @(
        (New-Object System.Drawing.PointF([float](35 * $scale), [float](18 * $scale))),
        (New-Object System.Drawing.PointF([float](18 * $scale), [float](36 * $scale))),
        (New-Object System.Drawing.PointF([float](29 * $scale), [float](36 * $scale))),
        (New-Object System.Drawing.PointF([float](25 * $scale), [float](52 * $scale))),
        (New-Object System.Drawing.PointF([float](46 * $scale), [float](30 * $scale))),
        (New-Object System.Drawing.PointF([float](34 * $scale), [float](30 * $scale)))
    )
    
    $boltPath = New-Object System.Drawing.Drawing2D.GraphicsPath
    $boltPath.AddPolygon($boltPts)

    $gradStart = New-Object System.Drawing.PointF([float](20 * $scale), [float](18 * $scale))
    $gradEnd = New-Object System.Drawing.PointF([float](45 * $scale), [float](52 * $scale))
    $boltBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        $gradStart, $gradEnd,
        [System.Drawing.Color]::FromArgb(255, 254, 240, 138), # light yellow
        [System.Drawing.Color]::FromArgb(255, 217, 119, 6)    # deep amber
    )
    $g.FillPath($boltBrush, $boltPath)

    # Bolt border / edge highlight
    $boltPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 255, 255, 255), [float](1.2 * $scale))
    $g.DrawPath($boltPen, $boltPath)

    # 7. Highlight Core
    $hiPts = @(
        (New-Object System.Drawing.PointF([float](33 * $scale), [float](22 * $scale))),
        (New-Object System.Drawing.PointF([float](22 * $scale), [float](34 * $scale))),
        (New-Object System.Drawing.PointF([float](29 * $scale), [float](34 * $scale))),
        (New-Object System.Drawing.PointF([float](27 * $scale), [float](45 * $scale))),
        (New-Object System.Drawing.PointF([float](39 * $scale), [float](32 * $scale))),
        (New-Object System.Drawing.PointF([float](33 * $scale), [float](32 * $scale)))
    )
    $hiPath = New-Object System.Drawing.Drawing2D.GraphicsPath
    $hiPath.AddPolygon($hiPts)
    $hiBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(100, 255, 255, 255))
    $g.FillPath($hiBrush, $hiPath)

    $g.Dispose()
    return $bmp
}

$rootDir = $PSScriptRoot

# Generate 512x512 PNG
$bmp512 = Draw-LightFormsIcon 512
$png512Path = Join-Path $rootDir "public\icon-512.png"
$bmp512.Save($png512Path, [System.Drawing.Imaging.ImageFormat]::Png)
Write-Host "Created $png512Path"

# Generate 192x192 PNG
$bmp192 = Draw-LightFormsIcon 192
$png192Path = Join-Path $rootDir "public\icon-192.png"
$bmp192.Save($png192Path, [System.Drawing.Imaging.ImageFormat]::Png)
Write-Host "Created $png192Path"

# Generate 128x128 ICO
$bmp128 = Draw-LightFormsIcon 128
$thumb = $bmp128.GetHicon()
$icon = [System.Drawing.Icon]::FromHandle($thumb)
$icoPath = Join-Path $rootDir "icon.ico"
$fs = New-Object System.IO.FileStream($icoPath, [System.IO.FileMode]::Create)
$icon.Save($fs)
$fs.Close()
Write-Host "Created $icoPath"

$bmp512.Dispose()
$bmp192.Dispose()
$bmp128.Dispose()

Write-Host "All Light Forms application icons generated successfully!"
