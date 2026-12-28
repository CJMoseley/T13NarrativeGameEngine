param(
  [ValidateSet("discover", "update", "prepare", "distill", "full")]
  [string]$Mode = "discover",
  [ValidateSet("ollama", "llamacpp")]
  [string]$Teacher = "llamacpp",
  [string]$Model = "e2b",
  [switch]$AllModels,
  [switch]$UpdateModels,
  [string]$OllamaDir = "D:\comfy\ComfyUI_windows_portable\ComfyUI\models\ollamas",
  [string]$LlamaServerExe = "",
  [string]$CudaPython = "D:\GIthubreps\BitNet\venv_gpu\Scripts\python.exe",
  [int]$MaxPrompts = 24,
  [int]$LargeModelMaxPrompts = 6,
  [int]$Steps = 150,
  [int]$NPredict = 12,
  [int]$NProbs = 64,
  [int]$VocabSize = 4096,
  [int]$NumChannels = 16,
  [int]$DSsm = 256,
  [int]$NumLayers = 4,
  [int]$PageSizeMiB = 24,
  [switch]$TrainCuda,
  [switch]$TernarySte,
  [switch]$PackTernary,
  [switch]$DryRun,
  [switch]$Force
)

$ErrorActionPreference = "Stop"
$AiGraceDir = Split-Path -Parent $PSScriptRoot
$RepoRoot = Split-Path -Parent $AiGraceDir
$OutDir = Join-Path $AiGraceDir "distill_out"
$ModelsDir = Join-Path $AiGraceDir "models"
$TrainScript = Join-Path $AiGraceDir "training\train_grace_cuda.py"
$ReleaseExe = Join-Path $AiGraceDir "target\release\t13-grace-distill.exe"
$DebugExe = Join-Path $AiGraceDir "target\debug\t13-grace-distill.exe"

if (-not $LlamaServerExe) {
  $ollamaCudaServer = Join-Path $env:LOCALAPPDATA "Programs\Ollama\lib\ollama\llama-server.exe"
  if (Test-Path $ollamaCudaServer) {
    $LlamaServerExe = $ollamaCudaServer
  } else {
    $LlamaServerExe = "D:\GIthubreps\llama.cpp\build\bin\Release\llama-server.exe"
  }
}

if (Test-Path $ReleaseExe) {
  $Exe = $ReleaseExe
} elseif (Test-Path $DebugExe) {
  $Exe = $DebugExe
} else {
  cargo build --release --manifest-path (Join-Path $AiGraceDir "Cargo.toml") -p t13-grace-distill
  $Exe = $ReleaseExe
}

function Invoke-Step($StepName, $ArgsList) {
  Write-Host "`n=== $StepName ===" -ForegroundColor Cyan
  & $Exe @ArgsList
  if ($LASTEXITCODE -ne 0) {
    throw "$StepName failed with exit code $LASTEXITCODE"
  }
}

function Get-UniqueGemma4Tags($RootDir) {
  $gemmaDir = Join-Path $RootDir "manifests\registry.ollama.ai\library\gemma4"
  if (-not (Test-Path $gemmaDir)) {
    throw "No local gemma4 manifests found at $gemmaDir"
  }
  $seenDigests = @{}
  $entries = @()
  # Order smallest -> largest; skip 'latest' alias if its digest duplicates a named tag
  $files = Get-ChildItem -File $gemmaDir | Sort-Object { if ($_.Name -eq "latest") { "zzz" } else { $_.Name } }
  foreach ($f in $files) {
    try {
      $json = Get-Content -Raw $f.FullName | ConvertFrom-Json
      $modelLayer = $json.layers | Where-Object { $_.mediaType -eq "application/vnd.ollama.image.model" } | Select-Object -First 1
      if (-not $modelLayer) { continue }
      $digest = $modelLayer.digest
      if ($seenDigests.ContainsKey($digest)) { continue }
      $seenDigests[$digest] = $f.Name
      $blobName = $digest -replace ":", "-"
      $blobPath = Join-Path $RootDir "blobs\$blobName"
      if (Test-Path $blobPath) {
        $sizeBytes = (Get-Item $blobPath).Length
        $entries += [PSCustomObject]@{
          Tag = $f.Name
          BlobPath = $blobPath
          SizeBytes = $sizeBytes
          IsLarge = ($sizeBytes -gt 8GB)
        }
      }
    } catch {}
  }
  return ($entries | Sort-Object SizeBytes)
}

function Resolve-OllamaGemmaBlob($RootDir, $Tag) {
  $manifest = Join-Path $RootDir "manifests\registry.ollama.ai\library\gemma4\$Tag"
  if (-not (Test-Path $manifest)) {
    throw "Ollama manifest not found for gemma4:${Tag} at $manifest"
  }
  $json = Get-Content -Raw $manifest | ConvertFrom-Json
  $modelLayer = $json.layers | Where-Object { $_.mediaType -eq "application/vnd.ollama.image.model" } | Select-Object -First 1
  if (-not $modelLayer) {
    throw "No model layer in manifest $manifest"
  }
  $blobName = $modelLayer.digest -replace ":", "-"
  $blobPath = Join-Path $RootDir "blobs\$blobName"
  if (-not (Test-Path $blobPath)) {
    throw "GGUF blob missing at $blobPath"
  }
  return $blobPath
}

function Update-Gemma4Models($RootDir, $Tags) {
  $spawnedOllama = $null
  $prevOllamaModels = $env:OLLAMA_MODELS
  try {
    $env:OLLAMA_MODELS = $RootDir
    $alreadyUp = $false
    try {
      $null = Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/tags" -TimeoutSec 2
      $alreadyUp = $true
    } catch { $alreadyUp = $false }
    if (-not $alreadyUp) {
      Write-Host "Starting temporary 'ollama serve' scoped to OLLAMA_MODELS=$RootDir for model updates..." -ForegroundColor Yellow
      $spawnedOllama = Start-Process -FilePath "ollama" -ArgumentList "serve" -PassThru -WindowStyle Hidden
      Start-Sleep -Seconds 3
    }
    foreach ($tag in $Tags) {
      Write-Host "`n=== Updating gemma4:${tag} via ollama pull ===" -ForegroundColor Cyan
      & ollama pull "gemma4:${tag}"
      if ($LASTEXITCODE -ne 0) {
        throw "ollama pull gemma4:${tag} failed with exit code $LASTEXITCODE"
      }
    }
  } finally {
    $env:OLLAMA_MODELS = $prevOllamaModels
    if ($spawnedOllama -and -not $spawnedOllama.HasExited) {
      Write-Host "Stopping temporary ollama serve (PID $($spawnedOllama.Id))..." -ForegroundColor Yellow
      Stop-Process -Id $spawnedOllama.Id -Force -ErrorAction SilentlyContinue
    }
  }
}

if ($Mode -eq "discover") {
  Invoke-Step "Discover local Gemma 4 models" @("--discover-ollama", $OllamaDir)
  exit 0
}

$targetModels = if ($AllModels) {
  Get-UniqueGemma4Tags $OllamaDir
} else {
  $bp = Resolve-OllamaGemmaBlob $OllamaDir $Model
  $sz = (Get-Item $bp).Length
  @([PSCustomObject]@{ Tag = $Model; BlobPath = $bp; SizeBytes = $sz; IsLarge = ($sz -gt 8GB) })
}

$targetTags = $targetModels | ForEach-Object { $_.Tag }
Write-Host "Target Gemma 4 model(s): $($targetTags -join ', ')" -ForegroundColor Green

if (($Mode -eq "update") -or $UpdateModels) {
  if (-not $DryRun) {
    Update-Gemma4Models $OllamaDir $targetTags
    # Re-resolve blob paths in case ollama pull updated any manifest digests!
    $targetModels = if ($AllModels) {
      Get-UniqueGemma4Tags $OllamaDir
    } else {
      $bp = Resolve-OllamaGemmaBlob $OllamaDir $Model
      $sz = (Get-Item $bp).Length
      @([PSCustomObject]@{ Tag = $Model; BlobPath = $bp; SizeBytes = $sz; IsLarge = ($sz -gt 8GB) })
    }
  }
  if ($Mode -eq "update") { exit 0 }
}

if ($Mode -in @("prepare", "full")) {
  foreach ($m in $targetModels) {
    $s1Args = @("--stage1-warmstart", $OllamaDir, $m.Tag, $OutDir)
    if ($Force) { $s1Args += "--force" }
    Invoke-Step "Stage 1 warm-start ($($m.Tag))" $s1Args
  }
  Invoke-Step "Build T13 curriculum & Familiarizer (0.95 rules)" @("--build-curriculum", $RepoRoot, $OutDir)
}

if ($Mode -in @("distill", "full")) {
  $cacheFiles = @()
  foreach ($m in $targetModels) {
    $promptsForModel = if ($m.IsLarge) { $LargeModelMaxPrompts } else { $MaxPrompts }
    $safeTag = ($m.Tag -replace '[^A-Za-z0-9\-_]', '_')
    if ($Teacher -eq "llamacpp") {
      $spawnedLlama = $null
      try {
        $lArgs = @("--distill-llamacpp", $OutDir, $m.Tag, "--server-url", "127.0.0.1:18080", "--max-prompts", "$promptsForModel", "--n-predict", "$NPredict", "--n-probs", "$NProbs")
        if ($DryRun) {
          $lArgs += "--dry-run"
        } else {
          if (-not (Test-Path $LlamaServerExe)) {
            throw "llama-server.exe not found at $LlamaServerExe"
          }
          $nglArg = if ($m.IsLarge) { "10" } else { "99" }
          $ctxArg = if ($m.IsLarge) { "1024" } else { "4096" }
          $npArg = if ($m.IsLarge) { "1" } else { "4" }
          $prevPath = $env:PATH
          $ollamaCudaDir = Join-Path $env:LOCALAPPDATA "Programs\Ollama\lib\ollama\cuda_v13"
          if (Test-Path $ollamaCudaDir) {
            $env:PATH = "$ollamaCudaDir;$env:PATH"
          }
          Write-Host "Starting CUDA llama-server.exe for gemma4:$($m.Tag) (ngl=$nglArg, c=$ctxArg, np=$npArg, port 18080)..." -ForegroundColor Yellow
          $spawnedLlama = Start-Process -FilePath $LlamaServerExe `
            -ArgumentList @("-m", $m.BlobPath, "--host", "127.0.0.1", "--port", "18080", "--no-webui", "--offline", "-c", $ctxArg, "-np", $npArg, "--load-mode", "none", "--flash-attn", "auto", "-ngl", $nglArg) `
            -PassThru -WindowStyle Hidden
          $env:PATH = $prevPath
          $ready = $false
          $waitSecs = if ($m.IsLarge) { 240 } else { 120 }
          for ($k = 0; $k -lt $waitSecs; $k++) {
            if ($spawnedLlama.HasExited) { throw "llama-server.exe exited prematurely for gemma4:$($m.Tag) with code $($spawnedLlama.ExitCode)" }
            Start-Sleep -Seconds 1
            try {
              $h = Invoke-RestMethod -Uri "http://127.0.0.1:18080/health" -TimeoutSec 2
              if ($h.status -eq "ok") { $ready = $true; break }
            } catch {}
          }
          if (-not $ready) {
            throw "llama-server.exe did not become healthy for gemma4:$($m.Tag) within ${waitSecs}s"
          }
        }
        Invoke-Step "Gemma 4 ($($m.Tag)) top-$NProbs teacher cache ($promptsForModel prompts)" $lArgs
        $cacheFiles += (Join-Path $OutDir "llamacpp_cache_${safeTag}.jsonl")
      } finally {
        if ($spawnedLlama -and -not $spawnedLlama.HasExited) {
          Write-Host "Stopping llama-server.exe for gemma4:$($m.Tag) (PID $($spawnedLlama.Id))..." -ForegroundColor Yellow
          Stop-Process -Id $spawnedLlama.Id -Force -ErrorAction SilentlyContinue
          Start-Sleep -Seconds 2
        }
      }
    } else {
      Invoke-Step "Stage 2a Ollama fallback ($($m.Tag))" @("--distill-stage2a", $OutDir, $m.Tag, "--max-prompts", "$promptsForModel", "--steps", "$Steps")
    }
  }

  if ($TrainCuda) {
    if (-not (Test-Path $CudaPython)) {
      throw "CUDA Python not found at $CudaPython"
    }
    $modelLabel = if ($AllModels) { "gemma4-all" } else { ($Model -replace '[^A-Za-z0-9\-_]', '_') }
    $pagedDir = Join-Path $ModelsDir "t13-grace-${modelLabel}-stage2a"
    $pyArgs = @(
      $TrainScript,
      "--paged-out", $pagedDir,
      "--page-size-mib", "$PageSizeMiB",
      "--teacher-name", "gemma4:$($targetTags -join '+')",
      "--vocab-size", "$VocabSize",
      "--num-channels", "$NumChannels",
      "--d-ssm", "$DSsm",
      "--num-layers", "$NumLayers",
      "--steps", "$Steps"
    )
    if ($TernarySte) { $pyArgs += "--ternary-ste" }
    if ($PackTernary) { $pyArgs += "--pack-ternary" }
    if ($DryRun) {
      $pyArgs += "--smoke-test"
    } else {
      foreach ($cf in $cacheFiles) {
        if (Test-Path $cf) {
          $pyArgs += @("--cache", $cf)
        }
      }
    }
    Write-Host "`n=== RTX 4060 CUDA Training ($modelLabel -> $pagedDir) ===" -ForegroundColor Cyan
    & $CudaPython @pyArgs
    if ($LASTEXITCODE -ne 0) {
      throw "CUDA training failed with exit code $LASTEXITCODE"
    }
    Invoke-Step "Verify GitHub-safe paged checkpoint in pure-Rust Coda runtime" @("--verify-checkpoint", $pagedDir)
    Invoke-Step "Export & verify canonical paged Portolan Atlas bundle" @("--export-canonical-atlas", (Join-Path $ModelsDir "t13-canonical-atlas"), "--page-size-mib", "$PageSizeMiB")
    Invoke-Step "Run GitHub Upload Preflight Audit (<= 32 MiB/file, <= 800 MiB total)" @("--audit-github", $AiGraceDir, "--max-file-mib", "32", "--max-total-mib", "800")
  }
}
