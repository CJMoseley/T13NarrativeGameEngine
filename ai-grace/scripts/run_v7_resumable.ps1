param(
    [switch]$Start,
    [switch]$Status,
    [switch]$Stop,
    [int]$SaveEvery = 5,
    [int]$TotalSteps = 4000
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..")
$RunDir = Join-Path $RepoRoot "ai-grace\distill_out\v7_resumable_run"
$StateFile = Join-Path $RunDir "step_state.json"
$StopFile = Join-Path $RunDir "STOP_REQUESTED"
$Trainer = Join-Path $RepoRoot "ai-grace\training\train_grace_v7_resumable.py"
$Python = "D:\comfy\ComfyUI_windows_portable\python_embeded\python.exe"

if ($Status) {
    if (Test-Path $StateFile) {
        Get-Content $StateFile
    } else {
        Write-Host "No resumable run state found at $StateFile"
    }
    exit 0
}

if ($Stop) {
    New-Item -ItemType Directory -Force -Path $RunDir | Out-Null
    Set-Content -Path $StopFile -Value (Get-Date -Format "o")
    Write-Host "Stop requested ($StopFile). Trainer will finish the current step, fsync the A/B checkpoint slot, and exit cleanly."
    exit 0
}

Write-Host "Starting / resuming Grace V7 crash-safe training (save-every=$SaveEvery, total-steps=$TotalSteps)..."
& $Python $Trainer --auto-resume --save-every $SaveEvery --total-steps $TotalSteps
