param(
    [switch]$Selftest,
    [switch]$HarvestCouncil,
    [switch]$CritiquePass,
    [switch]$ThenCritique,
    [switch]$TrainV09,
    [switch]$TrainLobes,
    [switch]$PauseForCorpus,
    [switch]$FullStagedPipeline,
    [switch]$Stop,
    [int]$MaxModels = 0,
    [int]$MaxPairs = 0,
    [int]$TotalSteps = 8000,
    [int]$SleepCycles = 200,
    [int]$LobeSteps = 400,
    [double]$MaxModelGb = 10.5
)

$ErrorActionPreference = "Stop"
$RepoRoot = "D:\GIthubreps\t13nge\T13NarrativeGameEngine.worktrees\t13-grace-ai"
$CouncilDir = Join-Path $RepoRoot "ai-grace\distill_out\v09_teacher_council"
$RunDir = Join-Path $RepoRoot "ai-grace\distill_out\v09_resumable_run"
$LobesOutDir = Join-Path $RepoRoot "ai-grace\distill_out\v09_lobes"
$RegimeStatus = Join-Path $RunDir "regime_status.json"
$StopFile = Join-Path $CouncilDir "STOP_REQUESTED"
$TrainStopFile = Join-Path $RunDir "STOP_REQUESTED"
$PauseFlag = Join-Path $RunDir "PAUSE_FOR_CORPUS"
$PythonExe = "D:\comfy\ComfyUI_windows_portable\python_embeded\python.exe"
$Installer = Join-Path $RepoRoot "ai-grace\scripts\install_multimodal_teachers.py"
$Harvester = Join-Path $RepoRoot "ai-grace\training\harvest_teacher_council.py"
$Doctor = Join-Path $RepoRoot "ai-grace\scripts\repair_and_prune_ollama.py"
$Trainer = Join-Path $RepoRoot "ai-grace\training\train_grace_v09.py"
$Lobes = Join-Path $RepoRoot "ai-grace\training\train_grace_lobes.py"

New-Item -ItemType Directory -Force -Path $CouncilDir | Out-Null
New-Item -ItemType Directory -Force -Path $RunDir | Out-Null
New-Item -ItemType Directory -Force -Path $LobesOutDir | Out-Null

function Write-RegimeStatus {
    param([string]$Stage, [string]$State)
    $obj = [ordered]@{
        stage = $Stage
        state = $State
        pid = $PID
        updated_utc = (Get-Date).ToUniversalTime().ToString("o")
    }
    $tmp = "$RegimeStatus.tmp"
    ($obj | ConvertTo-Json -Depth 3) | Set-Content -Path $tmp -Encoding UTF8
    Move-Item -Force -Path $tmp -Destination $RegimeStatus
}

function Test-StopRequested {
    return (Test-Path $StopFile) -or (Test-Path $TrainStopFile)
}

function Ensure-OllamaSafe {
    try {
        $null = Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/tags" -TimeoutSec 3
        Write-Host "[OLLAMA] Server already reachable." -ForegroundColor Green
        return
    } catch {
        Write-Host "[OLLAMA] Starting Ollama with safe single-model config (1/1/2m)..." -ForegroundColor Yellow
    }
    $env:OLLAMA_MODELS = "D:\comfy\ComfyUI_windows_portable\ComfyUI\models\ollamas"
    $env:OLLAMA_MAX_LOADED_MODELS = "1"
    $env:OLLAMA_NUM_PARALLEL = "1"
    $env:OLLAMA_CONTEXT_LENGTH = "4096"
    $env:OLLAMA_KEEP_ALIVE = "2m"
    $appExe = "C:\Users\chris\AppData\Local\Programs\Ollama\ollama app.exe"
    $cliExe = "C:\Users\chris\AppData\Local\Programs\Ollama\ollama.exe"
    if (Test-Path $appExe) {
        Start-Process -FilePath $appExe -WindowStyle Minimized | Out-Null
    } else {
        Start-Process -FilePath $cliExe -ArgumentList "serve" -WindowStyle Hidden | Out-Null
    }
    $deadline = (Get-Date).AddSeconds(25)
    while ((Get-Date) -lt $deadline) {
        try {
            $null = Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/tags" -TimeoutSec 3
            Write-Host "[OLLAMA] Server is ready." -ForegroundColor Green
            return
        } catch {
            Start-Sleep -Seconds 1
        }
    }
    Write-Host "[OLLAMA WARN] Server did not respond within 25s; downstream stage will retry." -ForegroundColor Yellow
}

if ($Stop) {
    Set-Content -Path $StopFile -Value "STOP" -Encoding ASCII
    Set-Content -Path $TrainStopFile -Value "STOP" -Encoding ASCII
    Write-RegimeStatus -Stage "stopped" -State "stop_requested"
    Write-Host "Requested graceful stop for Grace v0.9 training regime."
    exit 0
}

if ($PauseForCorpus) {
    Set-Content -Path $PauseFlag -Value "PAUSE_FOR_CORPUS" -Encoding ASCII
    Write-Host "Requested train_grace_v09.py pause so corpus generation can take VRAM."
    exit 0
}

if ($Selftest) {
    & $PythonExe -u $Trainer --selftest
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    & $PythonExe -u $Lobes --lobe physics_cl13 --steps 20 --out-dir $LobesOutDir
    exit $LASTEXITCODE
}

if ($FullStagedPipeline) {
    if (Test-Path $StopFile) { Remove-Item -Force $StopFile }
    if (Test-Path $TrainStopFile) { Remove-Item -Force $TrainStopFile }

    Write-RegimeStatus -Stage "1/5_wave2_pulls" -State "running"
    Write-Host "=== STAGE 1/5 (Network/Disk Only): Finish remaining Wave-2 Ollama specialist & Lean 4 pulls ===" -ForegroundColor Cyan
    Ensure-OllamaSafe
    & $PythonExe -u $Installer --stage wave2
    if (Test-StopRequested) { Write-RegimeStatus -Stage "1/5_wave2_pulls" -State "stopped"; exit 0 }

    Write-RegimeStatus -Stage "2/5_stageb_critique" -State "running"
    Write-Host "=== STAGE 2/5 (Ollama Only, max_model_gb=$MaxModelGb): Critic-grouped Stage B critiques ===" -ForegroundColor Cyan
    Ensure-OllamaSafe
    & $PythonExe -u $Harvester --critique --max-model-gb $MaxModelGb
    if (Test-StopRequested) { Write-RegimeStatus -Stage "2/5_stageb_critique" -State "stopped"; exit 0 }

    Write-RegimeStatus -Stage "3/5_doctor_and_harvest" -State "running"
    Write-Host "=== STAGE 3/5 (Ollama Only, max_model_gb=$MaxModelGb): Commit-guarded doctor + follow-up harvest & critiques ===" -ForegroundColor Cyan
    Ensure-OllamaSafe
    & $PythonExe -u $Doctor --diagnose-and-repair --then-resume-harvest --max-model-gb $MaxModelGb
    if (Test-StopRequested) { Write-RegimeStatus -Stage "3/5_doctor_and_harvest" -State "stopped"; exit 0 }

    Write-RegimeStatus -Stage "4/5_train_grace_v09" -State "running"
    Write-Host "=== STAGE 4/5 (PyTorch CUDA Only): Evict Ollama VRAM -> Grace v0.9 Core Training ===" -ForegroundColor Cyan
    & $PythonExe -u $Trainer --train --auto-resume --wait-for-corpus --total-steps $TotalSteps --sleep-cycles $SleepCycles
    if (Test-StopRequested) { Write-RegimeStatus -Stage "4/5_train_grace_v09" -State "stopped"; exit 0 }

    Write-RegimeStatus -Stage "5/5_train_5_lobes" -State "running"
    Write-Host "=== STAGE 5/5 (PyTorch CUDA Only): Train 5 Specialist Brain Lobes (visual, audio, spatial3d, psychosocial, physics_cl13) ===" -ForegroundColor Cyan
    & $PythonExe -u $Lobes --lobe all --steps $LobeSteps --out-dir $LobesOutDir
    $rc = $LASTEXITCODE
    Write-RegimeStatus -Stage "complete" -State $(if ($rc -eq 0) { "done" } else { "failed_$rc" })
    exit $rc
}

if ($HarvestCouncil) {
    if (Test-Path $StopFile) { Remove-Item -Force $StopFile }
    Ensure-OllamaSafe
    $Extra = @()
    if ($ThenCritique) { $Extra += "--then-critique" }
    if ($MaxPairs -gt 0) { $Extra += @("--max-pairs", "$MaxPairs") }
    & $PythonExe -u $Harvester --harvest --max-models $MaxModels --max-model-gb $MaxModelGb @Extra
    exit $LASTEXITCODE
}

if ($CritiquePass) {
    if (Test-Path $StopFile) { Remove-Item -Force $StopFile }
    Ensure-OllamaSafe
    & $PythonExe -u $Harvester --critique --max-pairs $MaxPairs --max-model-gb $MaxModelGb
    exit $LASTEXITCODE
}

if ($TrainV09) {
    if (Test-Path $TrainStopFile) { Remove-Item -Force $TrainStopFile }
    & $PythonExe -u $Trainer --train --auto-resume --wait-for-corpus --total-steps $TotalSteps --sleep-cycles $SleepCycles
    exit $LASTEXITCODE
}

if ($TrainLobes) {
    & $PythonExe -u $Lobes --lobe all --steps $LobeSteps --out-dir $LobesOutDir
    exit $LASTEXITCODE
}

Write-Host "Usage: run_v09_resumable.ps1 [-Selftest | -HarvestCouncil [-ThenCritique] | -CritiquePass | -TrainV09 | -TrainLobes | -PauseForCorpus | -FullStagedPipeline | -Stop]"
