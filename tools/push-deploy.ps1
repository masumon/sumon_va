<#
  push + Render deploy, in one step (free; no GitHub Actions or webhooks needed).

  Why: Render's Auto-Deploy is "On Commit", but GitHub no longer tells Render about new commits
  (the GitHub account is billing-locked), so every push needed a manual "Deploy" click.
  Render's Deploy Hook starts the same deploy directly.

  One-time setup (owner):
    Render → sumon-va-api → Settings → Deploy Hook → copy the URL and save it, on ONE line, in
    _private\render_deploy_hook.txt   (the _private folder is git-ignored; the URL is a secret)

  Use:
    .\tools\push-deploy.ps1            # git push origin main, then start the Render deploy
    .\tools\push-deploy.ps1 -NoPush    # only start the deploy
#>
param([switch]$NoPush)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$hookFile = Join-Path $root '_private\render_deploy_hook.txt'

if (-not $NoPush) {
  git push origin main
  if ($LASTEXITCODE -ne 0) { Write-Host 'git push হয়নি — ডিপ্লয় শুরু করা হলো না।'; exit 1 }
}
if (-not (Test-Path $hookFile)) {
  Write-Host "Render-এর Deploy Hook ঠিকানা নেই: $hookFile — Render → Settings → Deploy Hook থেকে কপি করে এই ফাইলে রাখুন।"
  exit 2
}
$hook = (Get-Content $hookFile -Raw).Trim()
if ($hook -notmatch '^https://api\.render\.com/deploy/srv-[A-Za-z0-9]+\?key=[A-Za-z0-9_-]+$') {
  Write-Host 'Deploy Hook ঠিকানাটা ঠিক দেখাচ্ছে না — Render থেকে আবার কপি করুন।'
  exit 3
}
$sha = (git rev-parse --short HEAD).Trim()
try {
  $r = Invoke-RestMethod -Method Post -Uri $hook -TimeoutSec 30
  $id = if ($r.deploy) { $r.deploy.id } elseif ($r.id) { $r.id } else { '' }
  Write-Host "Render ডিপ্লয় শুরু হয়েছে ($sha) $id — ১০-১৫ মিনিটে লাইভ হবে। যাচাই: https://va-api.aboenterprise.com/health"
} catch {
  Write-Host "Render ডিপ্লয় শুরু করা যায়নি: $($_.Exception.Message)"
  exit 4
}
