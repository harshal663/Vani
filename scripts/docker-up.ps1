# purpose: PowerShell wrapper to build and start the Vani Docker Compose stack on Windows.
$ErrorActionPreference = "Stop"

$RootDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Set-Location $RootDir

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  Write-Error "docker CLI not found in PATH. Start Docker Desktop and retry."
  exit 1
}

if (-not (Test-Path (Join-Path $RootDir ".env"))) {
  Write-Warning ".env not found. Copy .env.example -> .env and run scripts/set-keys.ps1 first."
}

Write-Host "Starting Vani stack via docker compose..."
docker compose up -d --build --wait
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

docker compose ps
Write-Host "Vani is running:"
Write-Host "  Patient PWA:    http://localhost:3000"
Write-Host "  Doctor Console: http://localhost:3001"
Write-Host "  API Worker:     http://127.0.0.1:8787/v1/health"
