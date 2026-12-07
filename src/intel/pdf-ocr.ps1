# Zero-dependency PDF text fallback: render with Windows.Data.Pdf, recognize with Windows.Media.Ocr.
# Args: <pdf path> <max pages> <output json path> [render width]
# Only writes JSON to the output file; OCR text is approximate and must be verified against the original.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null

$inPath = $args[0]
$maxPages = 0
[void][int]::TryParse([string]$args[1], [ref]$maxPages)
$outPath = $args[2]
$renderWidth = 0
[void][int]::TryParse([string]$args[3], [ref]$renderWidth)
if ($renderWidth -le 0) { $renderWidth = 1800 }

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]
$asTaskAction = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction'
})[0]

function Await($op, $type) {
  $task = $asTaskGeneric.MakeGenericMethod($type).Invoke($null, @($op))
  try { $task.Wait(-1) | Out-Null } catch { throw $_.Exception.InnerException }
  $task.Result
}
function AwaitAction($op) {
  $task = $asTaskAction.Invoke($null, @($op))
  try { $task.Wait(-1) | Out-Null } catch { throw $_.Exception.InnerException }
}

function Write-Result($payload) {
  $json = $payload | ConvertTo-Json -Depth 6
  [System.IO.File]::WriteAllText($outPath, $json, (New-Object System.Text.UTF8Encoding($false)))
}

try {
  $file = [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]::GetFileFromPathAsync($inPath)
  $storageFile = Await $file ([Windows.Storage.StorageFile])
  $pdf = Await ([Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType=WindowsRuntime]::LoadFromFileAsync($storageFile)) ([Windows.Data.Pdf.PdfDocument])

  $languages = [Windows.Media.Ocr.OcrEngine, Windows.Media.Ocr, ContentType=WindowsRuntime]::AvailableRecognizerLanguages
  $preferred = @('zh-Hant-HK', 'zh-Hant', 'zh-Hans-CN', 'zh-Hans', 'en-US', 'en-GB')
  $engine = $null
  foreach ($tag in $preferred) {
    $lang = $languages | Where-Object { $_.LanguageTag -like "$tag*" } | Select-Object -First 1
    if ($lang) {
      $engine = [Windows.Media.Ocr.OcrEngine, Windows.Media.Ocr, ContentType=WindowsRuntime]::TryCreateFromLanguage($lang)
      if ($engine) { break }
    }
  }
  if (-not $engine) {
    Write-Result ([pscustomobject]@{ ok = $false; error = 'No OCR language pack available'; languages = @($languages | ForEach-Object { $_.LanguageTag }) })
    exit 0
  }

  $pageCount = [Math]::Min($maxPages, $pdf.PageCount)
  $pages = @()
  $errors = 0
  for ($i = 0; $i -lt $pageCount; $i++) {
    try {
      $page = $pdf.GetPage($i)
      $mem = [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType=WindowsRuntime]::new()
      $render = [Windows.Data.Pdf.PdfPageRenderOptions]::new()
      $render.DestinationWidth = [uint32]$renderWidth
      AwaitAction ($page.RenderToStreamAsync($mem, $render))
      $mem.Seek(0)
      $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]::CreateAsync($mem)) ([Windows.Graphics.Imaging.BitmapDecoder])
      $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
      $result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
      $pages += [pscustomobject]@{ page = $i; text = $result.Text }
      $mem.Dispose()
    } catch {
      $errors += 1
      $pages += [pscustomobject]@{ page = $i; text = ''; error = $_.Exception.Message }
    }
  }
  Write-Result ([pscustomobject]@{
    ok = $true
    pages = $pdf.PageCount
    read = $pages.Count
    errors = $errors
    ocr = $engine.RecognizerLanguage.LanguageTag
    items = $pages
  })
} catch {
  Write-Result ([pscustomobject]@{ ok = $false; error = $_.Exception.Message })
}
exit 0
