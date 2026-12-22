param([string]$Dir, [string]$Out, [int]$Cols = 6, [int]$Cell = 300)
Add-Type -AssemblyName System.Drawing
$files = Get-ChildItem $Dir -Filter *.webp | Sort-Object Name
# System.Drawing cannot read webp: convert with ffmpeg if present, else via WIC
$rows = [math]::Ceiling($files.Count / $Cols)
$bmp = New-Object System.Drawing.Bitmap ($Cols * $Cell), ($rows * $Cell)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.Clear([System.Drawing.Color]::White)
$font = New-Object System.Drawing.Font 'Arial', 13
Add-Type -AssemblyName PresentationCore
$i = 0
foreach ($f in $files) {
  $dec = New-Object System.Windows.Media.Imaging.BitmapImage
  $dec.BeginInit(); $dec.UriSource = New-Object System.Uri $f.FullName; $dec.CacheOption = 'OnLoad'; $dec.EndInit()
  $enc = New-Object System.Windows.Media.Imaging.PngBitmapEncoder
  $enc.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($dec))
  $ms = New-Object System.IO.MemoryStream; $enc.Save($ms); $ms.Position = 0
  $im = [System.Drawing.Image]::FromStream($ms)
  $x = ($i % $Cols) * $Cell; $y = [math]::Floor($i / $Cols) * $Cell
  $g.DrawImage($im, $x, $y, $Cell, $Cell)
  $g.DrawString($f.BaseName, $font, [System.Drawing.Brushes]::Black, $x + 4, $y + 4)
  $im.Dispose(); $ms.Dispose(); $i++
}
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
"$i images"
