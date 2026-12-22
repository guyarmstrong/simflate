param([string]$Src, [string]$Dst, [double]$Gamma = 0.8, [double]$Gain = 1.12, [int]$Quality = 92)
# Brighter copy: gamma below 1 lifts the darks and mid-tones more than the highlights, then an even gain.
Add-Type -AssemblyName System.Drawing
$img = [System.Drawing.Image]::FromFile($Src)
$bmp = New-Object System.Drawing.Bitmap $img.Width, $img.Height
$g = [System.Drawing.Graphics]::FromImage($bmp)
$attr = New-Object System.Drawing.Imaging.ImageAttributes
$attr.SetGamma([single]$Gamma)
$cm = New-Object System.Drawing.Imaging.ColorMatrix
$cm.Matrix00 = [single]$Gain; $cm.Matrix11 = [single]$Gain; $cm.Matrix22 = [single]$Gain
$attr.SetColorMatrix($cm)
$g.DrawImage($img, (New-Object System.Drawing.Rectangle 0, 0, $img.Width, $img.Height), 0, 0, $img.Width, $img.Height, 'Pixel', $attr)
$enc = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
$p = New-Object System.Drawing.Imaging.EncoderParameters 1
$p.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), ([long]$Quality)
$bmp.Save($Dst, $enc, $p)
$g.Dispose(); $bmp.Dispose(); $img.Dispose()
(Get-Item $Dst).Length
