param(
  [ValidateSet("discover", "prepare", "distill", "full")]
  [string]$Mode = "discover",
  [string]$Model = "e2b",
  [string]$OllamaDir = "D:\comfy\ComfyUI_windows_portable\ComfyUI\models\ollamas",
  [int]$MaxPrompts = 16,
  [int]$Steps = 200,
  [switch]$DryRun,
  [switch]$Force
)

$ErrorActionPreference = "Stop"
$AiGraceDir = Split-Path -Parent $PSScriptRoot
$RepoRoot = Split-Path -Parent $AiGraceDir
$OutDir = Join-Path $AiGraceDir "distill_out"
$ReleaseExe = Join-Path $AiGraceDir "target\release\t13-grace-distill.exe"
$DebugExe = Join-Path $AiGraceDir "target\debug\t13-grace-distill.exe"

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

if ($Mode -eq "discover") {
  Invoke-Step "Discover local Gemma 4 models" @("--discover-ollama", $OllamaDir)
  exit 0
}

if ($Mode -in @("prepare", "full")) {
  $s1Args = @("--stage1-warmstart", $OllamaDir, $Model, $OutDir)
  if ($Force) { $s1Args += "--force" }
  Invoke-Step "Stage 1 warm-start ($Model)" $s1Args
  Invoke-Step "Build T13 curriculum & Familiarizer (0.95 rules)" @("--build-curriculum", $RepoRoot, $OutDir)
}

if ($Mode -in @("distill", "full")) {
  $spawnedOllama = $null
  $prevOllamaModels = $env:OLLAMA_MODELS
  try {
    $dArgs = @("--distill-stage2a", $OutDir, $Model, "--max-prompts", "$MaxPrompts", "--steps", "$Steps")
    if ($DryRun) {
      $dArgs += "--dry-run"
    } else {
      $env:OLLAMA_MODELS = $OllamaDir
      $alreadyUp = $false
      try {
        $null = Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/tags" -TimeoutSec 2
        $alreadyUp = $true
      } catch {
        $alreadyUp = $false
      }
      if (-not $alreadyUp) {
        Write-Host "Starting temporary 'ollama serve' scoped to OLLAMA_MODELS=$OllamaDir ..." -ForegroundColor Yellow
        $spawnedOllama = Start-Process -FilePath "ollama" -ArgumentList "serve" -PassThru -WindowStyle Hidden
        Start-Sleep -Seconds 3
      }
    }
    Invoke-Step "Stage 2a distillation ($Model)" $dArgs
  } finally {
    $env:OLLAMA_MODELS = $prevOllamaModels
    if ($spawnedOllama -and -not $spawnedOllama.HasExited) {
      Write-Host "Stopping temporary ollama serve (PID $($spawnedOllama.Id))..." -ForegroundColor Yellow
      Stop-Process -Id $spawnedOllama.Id -Force -ErrorAction SilentlyContinue
    }
  }
}
