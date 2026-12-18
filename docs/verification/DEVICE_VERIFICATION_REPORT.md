# DEVICE_VERIFICATION_REPORT — SUMONIX AI

**Date:** 2026-12-19 00:53 +06:00  
**Connected Device:** Vivo `V2317` (Serial `10EDAX04RL0002X`, Android `15`, SDK `35`, `arm64-v8a`, `56 GB` free on `/data`)  
**Package:** `com.masumon.sumonva` — `versionName=2.0.0`, `versionCode=53` (`minSdk=24`, `targetSdk=36`)  
**APK Artifact:** `android/app/build/outputs/apk/release/app-release.apk` (`37.97 MB`; previous v53 backed up at `app-release-prev-v53.apk`)

## Runtime & Service Verification (Live on Device)
- **Install Mode:** `adb -s 10EDAX04RL0002X install -r` — `Performing Streamed Install -> Success` (user data preserved; `lastUpdateTime=2026-12-19 00:53:47`).
- **Launch & Process:** `PID 18672` active; Cold/restart `TotalTime=1218 ms`, `WaitTime=1229 ms`; Warm resume `WaitTime=18 ms`.
- **Crash Check (`logcat -s AndroidRuntime:E ReactNativeJS:E`):** `ZERO_CRASHES`.
- **Running Native Services:**
  - `expo.modules.vabridge.VaNotificationListener` — **RUNNING** & enabled in `enabled_notification_listeners`.
  - `expo.modules.vabridge.PollService` — **RUNNING**.
- **Runtime Permissions Verified (`granted=true`):** `RECORD_AUDIO`, `POST_NOTIFICATIONS`, `ACCESS_FINE_LOCATION`, `READ_SMS`, `READ_CALL_LOG`.
- **Limitations Honestly Noted:** Interactive voice microphone capture and owner UI tapping on the live Render backend's new `owner_language_mode` / `/approvals` endpoints require the owner to unlock the screen and approve pushing/deploying the local backend changes to Render (`commit` on Render is still `6fafcbb`).
