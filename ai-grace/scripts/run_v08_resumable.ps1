param(
    [switch]$Start,
    [switch]$Stop,
    [switch]$Status,
    [int]$TotalSteps = 8000,
    [int]$SaveEvery = 5,
    [int]$BatchSize = 16,
    [int]$SeqLen = 256,
    [int]$SleepCycles = 250
)

$ErrorActionPreference = "Stop"
$RepoRoot = "D:\GIthubreps\t13nge\T13NarrativeGameEngine.worktrees\t13-grace-ai"
$RunDir = Join-Path $RepoRoot "ai-grace\distill_out\v08_resumable_run"
$StopFile = Join-Path $RunDir "STOP_REQUESTED"
$StateFile = Join-Path $RunDir "step_state.json"
$PythonExe = "D:\comfy\ComfyUI_windows_portable\python_embeded\python.exe"
$Trainer = Join-Path $RepoRoot "ai-grace\training\train_grace_v08_distill.py"

New-Item -ItemType Directory -Force -Path $RunDir | Out-Null

if ($Stop) {
    Set-Content -Path $StopFile -Value "STOP" -Encoding ASCII
    Write-Host "Requested graceful stop at $StopFile"
    exit 0
}

if ($Status) {
    if (Test-Path $StateFile) {
        Get-Content $StateFile
    } else {
        Write-Host "No step_state.json found yet in $RunDir"
    }
    exit 0
}

if ($Start) {
    if (Test-Path $StopFile) { Remove-Item -Force $StopFile }
    Write-Host "Starting / resuming Grace v0.8 full-corpus regime (save-every=$SaveEvery, total-steps=$TotalSteps, batch=$BatchSize, seq=$SeqLen, sleep=$SleepCycles)..."
    & $PythonExe $Trainer --train --auto-resume --run-dir $RunDir --total-steps $TotalSteps --save-every $SaveEvery --batch-size $BatchSize --seq-len $SeqLen --sleep-cycles $SleepCycles
    exit $LASTEXITCODE
}

Write-Host "Usage: run_v08_resumable.ps1 [-Start | -Stop | -Status] [-TotalSteps 8000] [-SaveEvery 5] [-BatchSize 16] [-SeqLen 256] [-SleepCycles 250]"
