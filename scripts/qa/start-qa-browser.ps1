# Starts (or reuses) the shared QA Chrome that every Claude chat attaches to.
# Sign in to Agora once in this window; the profile persists across restarts.
$port = 9222
$profile = Join-Path $env:USERPROFILE '.agora-qa-chrome'
try {
  Invoke-RestMethod "http://127.0.0.1:$port/json/version" -TimeoutSec 2 | Out-Null
  Write-Host "QA browser already running on port $port"; return
} catch {}
Start-Process 'C:\Program Files\Google\Chrome\Application\chrome.exe' -ArgumentList `
  "--remote-debugging-port=$port", "--user-data-dir=$profile", '--no-first-run', 'about:blank'
Write-Host "Started QA browser on port $port (profile: $profile)"
