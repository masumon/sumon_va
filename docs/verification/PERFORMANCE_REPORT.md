# PERFORMANCE_REPORT — SUMONIX AI

**Date:** 2026-12-19  
**Device:** Vivo `V2317` (Android 15, SDK 35, `arm64-v8a`)

## Live Measured Metrics
- **APK Size:** `37.97 MB` (Release build, R8/Hermes enabled).
- **Cold / Restart Launch (`am start -W -S`):** `TotalTime = 1218 ms`, `WaitTime = 1229 ms`.
- **Warm Resume (`am start -W`):** `WaitTime = 18 ms`.
- **Memory (`dumpsys meminfo com.masumon.sumonva`):**
  - `TOTAL PSS`: `252.9 MB` (`252,942 KB`)
  - `Java Heap`: `16.9 MB`
  - `Native Heap`: `76.1 MB`
  - `Graphics`: `77.1 MB`
- **Live Render Backend Latency (`https://va-api.aboenterprise.com/health`):**
  - Sample 1 (TLS handshake): `1251 ms`
  - Sample 2 (warm): `446 ms`
  - Sample 3 (warm): `398 ms`
- **Applied Optimizations:**
  - `routes/index.tsx`: 2-wave staggered Home loading (critical overview/cfg/urgent/family/drafts first; below-the-fold charts & AI hub deferred until `overview.data` arrives), eliminating 10-way mount contention on the DB pool.
  - `routes/health.tsx`: Migrated from legacy `Hero`/`AppKit` to lightweight Nocturne Kit.
