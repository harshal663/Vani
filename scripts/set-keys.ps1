# purpose: Prompt securely for Vani API keys on Windows and write git-ignored .env.
$ErrorActionPreference = 'Stop'

$RootDir = Split-Path -Parent $PSScriptRoot
$EnvFile = Join-Path $RootDir '.env'
$ExampleFile = Join-Path $RootDir '.env.example'

if (-not (Test-Path $EnvFile) -and (Test-Path $ExampleFile)) {
  Copy-Item $ExampleFile $EnvFile
}
if (-not (Test-Path $EnvFile)) {
  New-Item -ItemType File -Path $EnvFile | Out-Null
}

function Upsert-Env([string]$Key, [string]$Value) {
  $lines = Get-Content -Path $EnvFile -ErrorAction SilentlyContinue
  if ($null -eq $lines) { $lines = @() }
  $found = $false
  $updated = foreach ($line in $lines) {
    if ($line.StartsWith("$Key=")) {
      $found = $true
      "$Key=$Value"
    } else {
      $line
    }
  }
  if (-not $found) {
    $updated += "$Key=$Value"
  }
  Set-Content -Path $EnvFile -Value $updated -Encoding UTF8
}

function Prompt-Secret([string]$Key, [string]$Label) {
  $secure = Read-Host -Prompt "Enter $Label ($Key, leave blank to keep existing)" -AsSecureString
  $bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try {
    $plain = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
  } finally {
    [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  }
  if ($plain.Length -gt 0) {
    Upsert-Env $Key $plain
    Write-Host "${Key}: updated ($($plain.Length) chars)"
  } else {
    Write-Host "${Key}: unchanged"
  }
}

Prompt-Secret 'META_API_KEY' 'Meta Muse API key'
Prompt-Secret 'GEMINI_API_KEY' 'Gemini API key'
Prompt-Secret 'GOOGLE_TTS_API_KEY' 'Google Cloud TTS API key'
Prompt-Secret 'GOOGLE_TRANSLATE_API_KEY' 'Google Cloud Translation API key'
Prompt-Secret 'CLINIC_DEV_PASSCODE' 'Clinic dev passcode'

Write-Host "Saved to .env. Run 'pnpm tsx scripts/env-check.ts' to verify."
