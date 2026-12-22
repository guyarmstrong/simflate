param([string]$Src, [string]$Out, [int]$W, [int]$X0 = 0, [int]$Y0 = 0, [int]$CW = 0, [int]$CH = 0)
Add-Type -AssemblyName System.Drawing
$img = [System.Drawing.Image]::FromFile($Src)
if ($CW -eq 0) { $CW = $img.Width; $CH = $img.Height }
$H = [int]($W * $CH / $CW)
$bmp = New-Object System.Drawing.Bitmap $W, $H
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.InterpolationMode = 'HighQualityBicubic'
$g.DrawImage($img, (New-Object System.Drawing.Rectangle 0, 0, $W, $H), (New-Object System.Drawing.Rectangle $X0, $Y0, $CW, $CH), 'Pixel')
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose(); $img.Dispose()
"$Out"
