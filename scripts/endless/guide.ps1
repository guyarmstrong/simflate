param([string]$src, [string]$out)  # the city picture (6144 x 3072 or smaller) and the folder to write the guide to
Add-Type -AssemblyName System.Drawing
New-Item -ItemType Directory -Force $out | Out-Null
$W = 6144; $H = 3072
$img = [System.Drawing.Image]::FromFile($src)

function New-Base {
  $bmp = New-Object System.Drawing.Bitmap $W, $H, ([System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.DrawImage($img, 0, 0, $W, $H)
  return @($bmp, $g)
}

# 1: the clean base
$b = New-Base; $b[0].Save("$out\1 - base picture (edit this).png", [System.Drawing.Imaging.ImageFormat]::Png); $b[1].Dispose(); $b[0].Dispose()

# 2: the guide
$b = New-Base; $bmp = $b[0]; $g = $b[1]
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$yellow = New-Object System.Drawing.Pen ([System.Drawing.Color]::Yellow), 3
$red = New-Object System.Drawing.Pen ([System.Drawing.Color]::Red), 3
$fill = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(235, 255, 0, 255))
$edge = New-Object System.Drawing.Pen ([System.Drawing.Color]::Black), 1
$font = New-Object System.Drawing.Font 'Arial', 15, ([System.Drawing.FontStyle]::Bold)
$big = New-Object System.Drawing.Font 'Arial', 34, ([System.Drawing.FontStyle]::Bold)
$ink = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::Black)
$wbg = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(220, 255, 255, 255))

$hz = 1536; $gr = 1605
# The grid: 1 square = 1 m at the prop line (24 m away) = 41 px, from the ground line up to 8 m and 1 m below.
$gridPen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(200, 0, 255, 255)), 1
$cell = 41
for ($y = $gr + $cell; $y -ge $gr - 8 * $cell; $y -= $cell) { $g.DrawLine($gridPen, 0, $y, $W, $y) }
for ($x = 0; $x -le $W; $x += $cell) { $g.DrawLine($gridPen, $x, $gr - 8 * $cell, $x, $gr + $cell) }
# Zones, labelled at the left of each quarter.
$zf = New-Object System.Drawing.Font 'Arial', 28, ([System.Drawing.FontStyle]::Bold)
foreach ($x in 40, 1576, 3112, 4648) {
  $g.FillRectangle($wbg, $x, 1700, 1100, 40); $g.DrawString('ZONE A (below the red line): open plaza paving, EMPTY', $zf, $ink, $x, 1700)
  $g.FillRectangle($wbg, $x + 800, $gr - 8 * $cell - 50, 1150, 40); $g.DrawString('ZONE B (cyan grid): trees, people, street furniture. 1 square = 1 m', $zf, $ink, $x + 800, $gr - 8 * $cell - 50)
  $g.FillRectangle($wbg, $x + 300, 700, 820, 40); $g.DrawString('ZONE C: buildings behind (shop fronts 3 squares high)', $zf, $ink, $x + 300, 700)
}
$g.DrawLine($yellow, 0, $hz, $W, $hz)
$g.DrawLine($red, 0, $gr, $W, $gr)
foreach ($x in 40, 1576, 3112, 4648) {
  $g.FillRectangle($wbg, $x, $hz - 120, 760, 46); $g.DrawString('YELLOW = horizon / eye height (row 1536)', $big, $ink, $x, $hz - 120)
  $g.FillRectangle($wbg, $x, $gr + 40, 900, 46); $g.DrawString('RED = ground line of the props (row 1605)', $big, $ink, $x, $gr + 40)
}

function Label($t, $x, $y) { $s = $g.MeasureString($t, $font); $g.FillRectangle($wbg, $x - $s.Width / 2, $y - 22, $s.Width, 20); $g.DrawString($t, $font, $ink, $x - $s.Width / 2, $y - 22) }
function Box($x, $w, $h, $t) { $g.FillRectangle($fill, $x - $w / 2, $gr - $h, $w, $h); $g.DrawRectangle($edge, $x - $w / 2, $gr - $h, $w, $h); Label $t ($x) ($gr - $h - 4) }
function Lamp($x) { $g.FillRectangle($fill, $x - 4, $gr - 203, 8, 203); $g.FillRectangle($fill, $x - 14, $gr - 207, 28, 6); Label 'lamp post 5 sq' $x ($gr - 212) }
function Person($x) { $g.FillEllipse($fill, $x - 6, $hz, 12, 12); $g.FillRectangle($fill, $x - 9, $hz + 12, 18, 57); Label 'person 1.7 sq' $x ($hz - 4) }
function Cafe($x) {
  $g.FillRectangle($fill, $x - 49, $gr - 94, 98, 10); $g.FillRectangle($fill, $x - 2, $gr - 94, 4, 94)
  $g.FillRectangle($fill, $x - 15, $gr - 29, 31, 4); $g.FillRectangle($fill, $x - 2, $gr - 29, 4, 29)
  $g.FillRectangle($fill, $x - 38, $gr - 35, 14, 35); $g.FillRectangle($fill, $x + 24, $gr - 35, 14, 35)
  Label 'parasol 2.3 sq, table 0.7 sq, chairs 0.85 sq' $x ($gr - 100)
}
function Bollards($x, $n) { for ($i = 0; $i -lt $n; $i++) { $g.FillRectangle($fill, $x + $i * 57 - 3, $gr - 41, 6, 41) }; Label 'bollards 1 sq, 1.4 sq apart' ($x + ($n - 1) * 28) ($gr - 46) }

# One set of props per quarter of the panorama, shifted so the quarters differ.
$sets = @(0, 1536, 3072, 4608)
$k = 0
foreach ($o in $sets) {
  $s = ($k * 97) % 300
  Lamp ($o + 120 + $s)
  Box ($o + 300 + $s) 49 41 'planter 1 x 1 sq'
  Box ($o + 470 + $s) 73 35 'bench 0.85 x 1.8 sq'
  Box ($o + 620 + $s) 73 41 'bicycle 1 x 1.8 sq'
  Person ($o + 760 + $s)
  Cafe ($o + 930 + $s)
  Bollards ($o + 1100 + $s) 4
  Person ($o + 1340 + $s)
  Lamp ($o + 1460 + $s - 20)
  $k++
}
$bmp.Save("$out\2 - size guide (do not draw the guide).png", [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose(); $img.Dispose()
Get-ChildItem $out | Select-Object Name, Length
