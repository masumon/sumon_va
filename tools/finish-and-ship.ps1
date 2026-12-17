# Waits for any running build, then commits the notification polish, pushes, builds and installs on the phone.
Set-Location E:\sumon_VA
$log = "E:\sumon_VA\tools\finish-and-ship.log"
"start $(Get-Date)" | Out-File $log
while (Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'build-apk\.ps1' -and $_.ProcessId -ne $PID }) { Start-Sleep 20 }
git add -u *>> $log   # tracked files only: private untracked files are never added
git commit -m "$(if ($args[0]) { $args[0] } else { 'update(SUMONIX AI)' })" *>> $log
git push origin main *>> $log
.\tools\build-apk.ps1 -Target phone -Install -FreeMemory *>> $log
"done $(Get-Date) exit $LASTEXITCODE" | Out-File $log -Append
