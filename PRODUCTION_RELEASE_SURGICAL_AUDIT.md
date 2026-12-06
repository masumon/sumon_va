# Sumon VA ("সুমন সহকারী") — Production Release Surgical Audit & Remediation Report

**Audit Date:** 2026-12-07 (BDT / UTC+6)  
**Target Monorepo:** `e:\sumon_VA` (`masumon/sumon_va`, base commit `39d85a8` with local surgical remediations uncommitted awaiting owner review & push approval)  
**Production Backend Checked (Read-Only):** `https://va-api.aboenterprise.com/health` → HTTP `200 OK` (`{"status":"ok","service":"Sumon VA API","version":"1.0.0"}`)  
**Release Decision:** **READY WITH ACCEPTED NON-CRITICAL RISKS (AFTER COMMIT/DEPLOY & APK BUILD)** — All confirmed CRITICAL & HIGH runtime crashes, security/SSRF holes, privacy encryption leaks, emergency-stop bypasses, Android foreground/lifecycle hazards, and TypeScript/Kotlin defects discovered in source code have been surgically repaired and verified against local regression suites. Live cloud Postgres migrations/pooler, live Meta WhatsApp webhook/TTS delivery, LiveKit/SIP trunking, and an updated physical-device APK soak remain externally unverified until সুমন ভাই approves pushing to GitHub and rebuilding/installing the APK on Vivo V2317.

---

## 1. Independent System Discovery

### 1.1 Workspace & Runtime Architecture
1. **Expo / React Native Android Client (`app.json`, `routes/*.tsx`, `src/**`, `modules/va-bridge/**`)**
   - Single-owner Android assistant built on Expo Router, React 19 / React Native 0.86, Hermes engine, and `expo-sqlite` (`app_preferences` local key-value table).
   - Native Android functionality is encapsulated inside custom Expo local module `modules/va-bridge` (`VaBridgeModule.kt`, `Core.kt`, `PollService.kt`, `Receivers.kt`, `ChatOpener.kt`, `VaAutoSendService.kt`, `PasskeyHelper.kt`, `Guard.kt`, `VaStatusWidget.kt`).
   - Authentication token (`dvc_...`) and server URL live natively inside Android `EncryptedSharedPreferences` (`Store` in `Core.kt`); JavaScript cannot read the raw device token and performs all authenticated API requests through `VaBridgeModule.request(method, path, body)`.
2. **FastAPI + Async SQLAlchemy Backend (`server/app/**`)**
   - Entrypoint `server/app/main.py` mounts `api_router` (`prefix="/api/v1"`) from `server/app/api/v1/router.py` (8 routers: `ai_hub`, `brain`, `master_plan`, `integrations_abo`, `wa_assistant`, `coex`, `inbox`, `integration`) plus `health_router` at root (`/health`) and `passkeys` (via `inbox.router` / passkey flows). Note: `server/app/api/v1/routes/auth.py` is intentionally **unmounted** (deprecated web-admin router kept solely because `inbox.py` imports its IP lockout helpers).
   - Total mounted HTTP routes verified at import: **137 routes**.
   - PostgreSQL via `asyncpg` (`server/app/core/database.py`: `pool_size=2, max_overflow=3, pool_timeout=30, pool_pre_ping=True, recycle=300` — max 5 connections/worker).
   - In-process APScheduler background cron jobs start only when `APP_ENV == "production"` (`main.py`).
3. **Database & Privacy Boundary (`server/app/models/*.py`, `server/app/assistant/privacy.py`)**
   - Primary assistant models live in `server/app/models/wa.py` (`WaContact`, `WaMessage`, `WaNote`, `WaTask`, `InboxDevice`, `InboxPairCode`, `InboxCommand`).
   - Configuration, encrypted credentials, ABO catalog snapshot, scheduled outbound jobs, and payment verification state are stored as rows in `settings` (`Setting`) with Fernet encryption (`app.core.totp_crypto`).
   - Private contacts (`is_family=True` or `category in ("family", "relative", "personal", "medical", "finance")`) use `privacy.seal()` / `privacy.unseal()` (`enc1:...` Fernet ciphertexts) so plaintext message bodies do not reside unencrypted at rest.

---

## 2. System Relationship Map & Critical Execution Paths

1. **Phone Notification / SMS / Call → Server → Assistant Decision → Outbox/Phone Execution**
   - `VaNotificationListener` / `SmsReceiver` / `CallReceiver` (`Receivers.kt`) → local durable `Outbox.add()` (`Core.kt`) → `Outbox.flush()` (`POST /api/v1/device/ingest` in `server/app/api/v1/routes/inbox.py`).
   - `inbox.device_ingest()` calls `channels.ingest.ingest()`, then schedules `wa_flow.process_inbound(mid)`.
   - `wa_flow._process()` unseals message text if private, runs grouping/dialect/CRM memory/call-context/brain rules (`wa_brain.decide()`), optional AI polish (`wa_ai` → `ai_hub.run()`), creates `draft` or `queued` `WaMessage`, and invokes `wa_flow.deliver()` (cloud Meta via `wa_send.py`, Telegram via `channels/telegram.py`, or phone `InboxCommand` queue via `channels/dispatch.py`).
   - `PollService.loop()` (`PollService.kt`) long-polls `GET /api/v1/device/poll?wait=25`, executes `alert` / `sms` / `reply` / `owner_wa` / `clear_alert`, and reports completion via `POST /api/v1/device/ack`.
2. **Meta WhatsApp Cloud Coexistence Path (`server/app/api/v1/routes/coex.py`)**
   - Meta POST `/api/v1/wa/webhook` validates `x-hub-signature-256`, deduplicates `wa_id`, handles `messages` / `statuses` / `smb_message_echoes` / `history` / `smb_app_state_sync` / `account_update`, and triggers `wa_flow.process_inbound(mid)`.
   - App chat thread UI (`routes/contact.tsx`) loads inline media (`GET /api/v1/admin/wa/coex/media/{media_id}`), plays audio natively via `VaBridgeModule.playAudioBase64()`, sends text (`POST /api/v1/admin/wa/contacts/{cid}/reply`), Bangla TTS voice notes (`POST /api/v1/admin/wa/coex/send-voice`), and emoji reactions (`POST /api/v1/admin/wa/coex/react`).
3. **Master Switch, Scope Split & Emergency Stop (`server/app/assistant/wa_config.py`, `brain_orchestrator.py`)**
   - Settings exist in two independent scopes (`app` → `wa_config_app`, `web` → `wa_config`) switched per channel (`whatsapp` → `web`; all other channels → `app`).
   - Emergency Stop (`master_plan.emergency_stop`) and Master Switch (`enabled`) are the top-level safety gates across automated sending, scheduled outbound jobs, live calling, and payment confirmation sends.

---

## 3. Audit Scope & Methodology

Every layer was audited directly from source code (`server/app/**`, `modules/va-bridge/**`, `routes/*.tsx`, `src/**`) without relying on docs or prior claims:
- Security, authentication/device pairing, PII encryption at rest, SSRF surfaces, native bridge allowlist, Android PIN/biometric gate, and SQLite offline cache exposure.
- Control-plane consistency across `app` vs `web` config scopes, Master Switch, Emergency Stop, and manual vs automated execution paths.
- Async concurrency, database connection pool usage, Android `ForegroundService` / `BroadcastReceiver` / `AccessibilityService` / `MediaPlayer` / `TextToSpeech` lifecycle safety.
- React Compiler hooks discipline, navigation param sync, render-phase native IPC cost, and race guards.

---

## 4. Findings & Surgical Remediations

### 4.1 Backend Critical & High Defects Fixed

| ID | Severity | File & Symbol | Root Cause | Impact | Surgical Remediation & Status |
|---|---|---|---|---|---|
| **B-01** | **CRITICAL** | `server/app/api/v1/routes/coex.py:631` (`coex_send_voice`) | Imported nonexistent module `app.assistant.wa_privacy` instead of `app.assistant.privacy`. | 100% `ModuleNotFoundError` HTTP 500 crash whenever sending Bangla TTS voice notes. | Fixed import to `privacy` and enforced `wcfg.is_active(cfg)` (Master Switch + Emergency Stop). **Fixed & Verified.** |
| **B-02** | **CRITICAL** | `server/app/api/v1/routes/inbox.py:217-220` (`device_ingest` `self_replied`) | Missing `privacy` import (`NameError`) + invalid column kwarg `ext_id=ext` on `WaMessage` (`TypeError`, column is `wa_id`), silently swallowed by savepoint catch. | Owner's direct WhatsApp/Notification replies on phone never marked `owner`, never cleared unread alerts, and never closed tasks. | Imported `privacy`, switched to `wa_id=f"self:{ext}"[:120]` with duplicate guard and `privacy.seal()` for private contacts. **Fixed & Verified.** |
| **B-03** | **CRITICAL** | `server/app/assistant/channels/telegram.py:281,319` (`send_approval`, `_owner_reply_from_telegram`, `_owner_command`, `_approve_from_telegram`) | Missing `privacy` import (`NameError` on owner Telegram reply); `send_approval` printed raw `enc1:...` ciphertext to Telegram; `/stop` & `/resume` updated only active scope (leaving `web` Coexistence auto-replying); `_approve_from_telegram` lacked `is_blocked` check; owner self-reply at L540 wrote plaintext. | Telegram replies crashed on private chats, leaked raw ciphertexts to cards, and `/stop` failed to halt WhatsApp Coexistence auto-replies. | Imported `privacy`, unsealed `draft.body` in approval card, sealed private owner replies, mirrored `/stop` and `/resume` across `"app"` and `"web"` scopes, and enforced `is_blocked`. **Fixed & Verified.** |
| **B-04** | **CRITICAL** | `server/app/assistant/master_plan/switches.py`, `wa_config.py`, `wa_flow.py`, `f0.py`, `wa_payments.py`, `outbound_jobs.py`, `live_call.py`, `wa_assistant.py` | `emergency_stop` was absent from `switches.SWITCHES` so `wa_config.sanitize()` stripped it on save; `outbound_jobs.run_due_jobs`, `live_call.ready`, `f0._auto_send`, `wa_payments.approve_and_send_confirmation`, and `bulk_inbox_action("approve_all_drafts")` bypassed `emergency_stop` / `enabled`; `outbound_jobs` wrote `reason="owner"` (bypassing `deliver()`); `wa_payments` forced state to `AWAITING_RECIPIENT_REPLY` even when `deliver()` failed; `f0.toggle_auto` only updated `"app"` scope. | Turning on Emergency Stop or Master Switch could be stripped or ignored by scheduled outbound jobs, live calling, payment sends, F0 auto-send, and bulk draft approval. | Added `"emergency_stop"` to `SWITCHES` and `wcfg.is_active(cfg)` helper; gated all automated send/call/bulk paths; blocked `wa_payments` & `live_call` when `emergency_stop=True`; gated `wa_payments` state transition on actual `deliver()` success; changed `outbound_jobs` reason to `"scheduled_job"` + private seal; mirrored `f0.toggle_auto` to `"web"` scope. **Fixed & Verified.** |
| **B-05** | **CRITICAL** | `server/app/assistant/channels/ingest.py:62`, `coex.py:175,213`, `wa_coexist.py:106,148`, `wa_assistant.py:1152`, `wa_flow.py:592-844` | Inbound & echo messages for private contacts (`personal`, `family`, `medical`, `finance`) were inserted in plaintext before `_process()` ran (leaving plaintext stored if assistant was off/delayed); `wa_coexist.py` edits & history imports stored plaintext; `bulk_inbox_action("auto_organize")` checked `not c.is_family` instead of `not privacy.is_private(c)` (sending `"personal"` chats to AI); `wa_flow.py` wrote unsealed `crm_facts` when `family_ai=True`; `coex.receive_meta_webhook` skipped `privacy.mask_secrets`, injection/scam flags, and accepted `META_SAMPLE_PHONE_ID` in `production`. | Unencrypted private messages and OTPs could persist in `wa_messages` or be sent to cloud AI despite privacy boundaries. | Sealed private messages immediately on insert across `ingest.py`, `coex.py`, and `wa_coexist.py`; updated `wa_flow._process` to unseal `msg.body` consistently for rules/grouping/Telegram cards; added `mask_secrets` & `mp_flags` and blocked `META_SAMPLE_PHONE_ID` in `production`; updated `auto_organize` to `not privacy.is_private(c)` and sealed `crm_facts`. **Fixed & Verified.** |
| **B-06** | **HIGH** | `server/app/core/url_safety.py`, `abo_store_sync.py:57,312`, `ai_hub.py:570`, `live_call.py:283` | Admin-supplied URLs (`abo_store_sync`, `ai_hub`, `live_call`) lacked public-IP/scheme checks, allowed custom `base_url` on non-local/custom providers, and followed arbitrary HTTP redirects (`follow_redirects=True`). | Server-Side Request Forgery (SSRF) against loopback, cloud metadata (`169.254.169.254`), or internal RFC1918 endpoints. | Created shared `app.core.url_safety.validate_external_url()` blocking non-HTTPS/WSS, embedded creds, localhost, and private/link-local/reserved IPs; enforced across `abo_store_sync` (with `follow_redirects=False`), `ai_hub.add`, and `live_call.create_outbound_call`. **Fixed & Verified.** |
| **B-07** | **HIGH** | `server/app/core/device_auth.py:70`, `inbox.py:135,299`, `ai_hub.py:156` | `device_auth` omitted `AdminUser.is_deleted == False`; `current_device` skipped `AdminUser` active/deleted checks; `device_poll` did not lock `"reply"` / `"owner_wa"` commands `"fetched"` (unlike `"sms"`); `ai_hub._flush_stats()` awaited an independent `AsyncSessionLocal()` inline while caller already held a Postgres connection (pool size max 5). | Soft-deleted admin tokens remained valid; concurrent long-polls risked duplicate WhatsApp/reply execution; nested DB sessions risked pool exhaustion under load. | Enforced `is_active` & `not is_deleted` checks (keeping legacy `admin_id=None` SQLite test compatibility outside `production`); marked `"reply"` & `"owner_wa"` `"fetched"` on poll; dispatched non-forced `_flush_stats()` asynchronously. **Fixed & Verified.** |
| **B-08** | **HIGH** | `server/app/assistant/wa_flow.py:270-277`, `wa_brain.py:27`, `master_plan/memory_crm.py:48,88`, `wa_assistant.py:927` | `#131056` retry inside `TEXT_AND_VOICE` re-synthesized and sent duplicate voice notes; `PROTECTED` omitted `"condolence"`, `"sick"`, `"sensitive"`, `"vip_tactful"`, `"voice"`, `"media_ack"`, `"call_missed"`; `memory_crm.recall`/`knock` raised `TypeError` on mixed naive/aware timestamps; `wa_assistant.learn` stripped `crm_facts` & `context_type`. | Duplicate audio messages on rate limit, accidental AI rewording of bereavement/medical replies, and silent CRM recall crashes. | Added `msg.meta["audio_sent"]` retry guard; expanded `PROTECTED`; normalized naive/aware datetimes in `memory_crm`; preserved `crm_facts` & `context_type` in `learn()`. **Fixed & Verified.** |

### 4.2 Android Native & Expo App Critical & High Defects Fixed

| ID | Severity | File & Symbol | Root Cause | Impact | Surgical Remediation & Status |
|---|---|---|---|---|---|
| **A-01** | **CRITICAL** | `src/ui/LockGate.tsx:148-159`, `routes/settings.tsx:162-185` | Auto-unlock checked 4–7 digit guesses on every keystroke without incrementing `brake.fails` unless tapping OK or hitting 8 digits (allowing unlimited brute force via Backspace); disabling App Lock required no verification when biometrics were not enrolled and omitted `disableDeviceFallback: true`. | An attacker with an unlocked screen session or lock timeout could brute-force 4–7 digit PINs indefinitely or turn off App Lock with zero auth on PIN-only devices. | Tracked wrong 4–7 digit attempts across backspace & pause (`wrongLenRef` + 1.4s timer) to feed the exponential lockout brake; required current PIN verification in `settings.tsx` when biometrics fail or are not enrolled, with `disableDeviceFallback: true`. **Fixed & Verified.** |
| **A-02** | **HIGH** | `modules/va-bridge/android/.../PollService.kt`, `Receivers.kt` | `PollService.onStartCommand` accessed `Store.prefs` (`EncryptedSharedPreferences`) before calling `startForeground`, risking `ForegroundServiceDidNotStartInTimeException`; `WatchdogReceiver` wrote false error notes on Android 14+ `ForegroundServiceStartNotAllowedException`; `CallReceiver` waited 5.5s inside `goAsync()` and started flush outside `PendingResult`; `VaNotificationListener` shared one executor for disk `Outbox.add()` and blocking HTTP `Outbox.flush()`; multipart SMS shared a single `PendingIntent` requestCode; `Presence.start/stop` lacked synchronization & `RECEIVER_EXPORTED`. | Background sync crashes, dropped call/notification events on busy networks, multipart SMS status collisions, and receiver leaks. | Called `startForeground()` immediately with lightweight boot notification before updating prefs; handled `ForegroundServiceStartNotAllowedException`; moved `CallReceiver` flush inside `goAsync()` worker; separated `persistExec` & `flushExec` executors; unique requestCode per SMS part; synchronized `Presence.start/stop`. **Fixed & Compiled.** |
| **A-03** | **HIGH** | `VaBridgeModule.kt`, `ChatOpener.kt:102`, `VaAutoSendService.kt:65`, `modules/va-bridge/index.ts`, `routes/contact.tsx`, `VoiceAndTeachCards.tsx` | `request` blocked valid `".."` in search query strings (`path.contains("..")`) while matching `/admin/ai-hub` loosely; `playAudioBase64` had no completion/error JS notification (leaving `playingMsgId` stuck forever) and ran on shared HTTP pool; `VoiceSettingsCard` did not stop audio on unmount and showed `'success'` when audio failed; `JSONObject(r.body)` could crash auth flows on non-JSON 2xx responses; `sendDirectSms` always prepended `+`; `speakBriefing` could leak TTS/SCO on error; `ChatOpener.placeCall` could dial numeric fragments from non-phone contact names (`"Shop 2024"`); `VaAutoSendService` clicked Send without checking active conversation header. | Broken Inbox/Chat searches with ellipses, stuck play icons, wrong-number dials, potential wrong-chat accessibility clicks, and native auth crashes. | Fixed segment-based path traversal check & `/admin/ai-hub/` allowlist; added dedicated `audioExec` + `audioState` event + JS listener + unmount `stopAudio()` + accurate error snackbar; added `optJson()`; fixed `+` rule; guarded `speakBriefing` `resolveOnce` & `ttsRef?.speak == ERROR`; enforced phone-like regex before raw-digit dialing; verified active chat header text/digits in `VaAutoSendService`. **Fixed, Typechecked, Linted & Kotlin Compiled.** |
| **A-04** | **HIGH** | `src/va/hooks.ts`, `src/va/api.ts`, `routes/login.tsx`, `routes/contact.tsx`, `routes/inbox.tsx`, `routes/f0.tsx`, `routes/rules.tsx`, `routes/master-plan.tsx` | `hooks.ts` persisted `family`, `urgent`, `contacts:*`, and `comm*` previews to plaintext SQLite `app_preferences`; `clearApiCache()` wiped `inflight` deduplication on resume; `useLoad` lacked stale-request sequence guards (`runIdRef`); `inbox.tsx` & `f0.tsx` mutated state during render; `contact.tsx` called `phoneNumberFor()` IPC synchronously on every composer keystroke & lacked `busy` guard on fallback buttons; `login.tsx` missed `catch` on `signIn`/`sendMail`/`verifyMail`, allowed overlapping Telegram polls, double-tap Telegram requests, and skipped `latin()` normalization on codes; `rules.tsx` & `master-plan.tsx` toggles raced out-of-order. | Unencrypted private preview leakage at rest, stale UI overwrites, keystroke lag, React Compiler errors, and duplicate auth/config submissions. | Split `isMemCacheable` (0ms RAM navigation) vs `isDiskCacheable` (non-PII configs/tasks/reports only); preserved `inflight` map in `clearApiCache()`; added `runIdRef` sequence guard; moved param sync to deferred `useEffect`; memoized `smsNumber`; added `busy` guards & chained `saveChain`; fixed `login.tsx` polling/error/Bangla-digit handling. **Fixed & Verified.** |

---

## 5. Exact Post-Fix Verification Matrix

All checks below were executed directly in `e:\sumon_VA` **after the final code edits**:

| Check | Command | Scope & Conditions | Observed Result |
|---|---|---|---|
| **Backend Test Suite** | `cd server; python -m pytest -q --tb=short` *(with `BypassSandbox: true`)* | All unit/integration suites in `server/tests/` over in-memory SQLite (`conftest.py` test env) including 11 new audit regression tests in `tests/test_surgical_audit_fixes.py`. | **615 passed, 0 failed** (20.56s, 48 existing deprecation/loop-close warnings). Note: sandboxed `aiosqlite` hangs due to Windows sandbox loopback socket restriction; unsandboxed Python run completes cleanly. |
| **FastAPI Route Integrity** | `from app.main import app` | Full router assembly with test `DATABASE_URL`/`SECRET_KEY`. | **Import OK, 137 HTTP routes mounted.** |
| **TypeScript Typecheck** | `npx tsc --noEmit` | Entire Expo/React Native & `modules/va-bridge` TypeScript codebase. | **0 errors** (exit code 0). |
| **ESLint Check** | `npx eslint routes src modules` | All screens, shared UI/logic hooks, and TS bridge wrappers (including React Compiler hooks rules). | **0 errors, 0 warnings** (exit code 0). |
| **App Jest Suite** | `npm test -- --watchAll=false` | Unit tests in `src/va/__tests__/*.test.ts`. | **3 suites, 11 tests passed** (2.752s). |
| **Android Native Kotlin Compile** | `cd android; .\gradlew.bat :va-bridge:compileDebugKotlin --no-daemon` *(with `BypassSandbox: true`)* | Native Expo module `va-bridge` (`Core`, `PollService`, `Receivers`, `ChatOpener`, `VaAutoSendService`, `VaBridgeModule`, `Guard`, `PasskeyHelper`, `VaStatusWidget`). | **BUILD SUCCESSFUL** in 47s (0 errors; only pre-existing `EncryptedSharedPreferences`/`EXTRA_INCOMING_NUMBER` deprecation warnings). |
| **Live Production Health Probe** | `Invoke-RestMethod https://va-api.aboenterprise.com/health` | Read-only HTTP GET health check. | **HTTP 200** (`status: ok`). |

---

## 6. Remaining Accepted Non-Critical Risks & Externally Unverified Items

1. **Git Push / Live Deployment / APK Rebuild Hold (Owner Approval Gate):**  
   Per strict owner rule, local fixes remain uncommitted on workspace (`e:\sumon_VA`), **not** pushed to `main` (which triggers Render auto-deploy) and **not** built/installed onto phone `vivo V2317` (`39d85a8` APK currently installed).
2. **Legacy Unmounted & Future Modules (Non-Blocking for Release):**  
   `server/app/api/v1/routes/auth.py` remains intentionally unmounted per prior audit guard (`S1`); only its rate-limit IP helpers are imported by `inbox.py`. Dead/future legacy ABO commerce models in `models/models.py` remain untouched because schema changes require explicit owner approval (`manual_sql/`).
3. **External Live Runtime Verification Not Executed Post-Fix:**  
   Full end-to-end production behavior against managed Supabase Postgres (`pool_size=2, max_overflow=3` under concurrent webhooks), live Meta Graph API webhooks/TTS audio downloads, LiveKit SIP trunking, and a fresh APK release build (`tools\build-apk.ps1`) on physical device `vivo V2317` must be validated once সুমন ভাই approves deploying these changes.
4. **Local SQLite Key-Value Cache Tradeoff:**  
   PII/contact/preview keys (`family`, `urgent`, `contacts:*`, `comm*`) are kept strictly in process RAM and excluded from unencrypted `app_preferences` SQLite persistence. Non-PII configuration/task/report snapshots still persist locally while paired and are purged by `clearOfflineCache()` on unpair.

---

## 7. Next Actions & Rollback Plan

1. **Immediate Owner Approval Required:** Ask সুমন ভাই for explicit permission to:
   - Commit & push verified changes to GitHub `main` (auto-deploys FastAPI server to Render).
   - Rebuild the release ARM64 APK (`tools\build-apk.ps1`) and install + verify live logs on Vivo V2317 (`adb -s 10EDAX04RL0002X`).
2. **Instant Rollback Plan:**  
   - Backend: `git revert <commit>` and push to `main` (Render auto-deploys prior commit `39d85a8` safely — zero DB schema migrations were added).  
   - Android App: reinstall previous signed artifact `dist\sumon-va-arm64.apk` built at `39d85a8`.

---

## 8. Four-Environment Production Verification & Cross-Environment Matrix

Executed read-only & non-destructive inspections across all four environments on **2026-12-07 04:33 BDT**:
1. **Local Source Tree:** `e:\sumon_VA`
2. **GitHub Remote Repository:** `origin/main` (`https://github.com/masumon/sumon_va.git`)
3. **Live Production Backend / External Endpoints:** `https://va-api.aboenterprise.com`, `https://api.aboenterprise.com`
4. **Connected Physical Android Device:** Vivo V2317 (ADB serial `10EDAX04RL0002X`, package `com.masumon.sumonva`)

### 8.1 Version & Consistency Drift Found
- **Code Ahead of GitHub & Production:** Local `HEAD` matches `origin/main` (`39d85a8273fafb5444e6bb0cfb032e52eb5fef60`), plus **35 modified files (+552 / -234) and 2 new files** uncommitted locally (`B-01..B-08`, `A-01..A-04`). Neither Render nor the installed APK contains these surgical fixes yet until approved, pushed, deployed, and rebuilt.
- **APK Binary Hash vs Installed Device:** `dist\sumon-va-arm64.apk` (`23,562,499` bytes) matches `/data/app/.../base.apk` on `10EDAX04RL0002X` byte-for-byte (**SHA-256:** `b435b08ea1c85796ce8f8640d987da49525444facd4b5db0dc763cac9f003f46`, `lastUpdateTime=2026-12-07 03:53:19`).
- **App Metadata Version Drift (Non-Critical):** `android/app/build.gradle` compiles `versionCode 46`, `versionName "1.0.0"`, whereas `app.json` declares `"version": "0.1.0"` / `versionCode: 1` and `src/va/config.ts` displays `APP_VERSION = '0.1.0'` on Settings.
- **Live AI Provider Quota Banner (Operational Observation):** Real-device live sync surfaced an active health banner noting free quota exhaustion on `Gemini`, `OpenRouter`, and `Mistral` on the production server right now (non-code quota state).

### 8.2 Cross-Environment Release Verification Matrix

| # | Pair / Dimension | Method & Observed Evidence | Result / Status |
|---|---|---|---|
| **1** | **Local Source ↔ GitHub `origin/main`** | `git ls-remote origin refs/heads/main` = `39d85a8273fafb5444e6bb0cfb032e52eb5fef60`; `git diff --stat HEAD` shows 35 modified + 2 new local files (+552/-234) awaiting approval. | **CONSISTENT BASE (`39d85a8`), LOCAL AHEAD WITH UNPUSHED FIXES** |
| **2** | **GitHub `39d85a8` ↔ Deployed Live Backend** | `/health` → HTTP `200` (`version: 1.0.0`); `39d85a8` routes (`/admin/wa/brain/status`, `/admin/wa/coex/status`, `/admin/wa/coex/send-voice`, `/admin/wa/coex/react`, `/admin/wa/coex/media/*`, `/admin/wa/master-plan/status`, `/admin/wa/integrations/abo/status`, `/admin/wa/inbox/bulk`, `/admin/ai-hub`) all return `401` (mounted); `/wa/webhook` → `403`, `/device/poll` → `401`. Exact git commit SHA not exposed by `/health`; Render dashboard inaccessible without token. | **ROUTES MATCH `39d85a8` (RAW SHA HEADER UNVERIFIED; NEW LOCAL FIXES NOT YET DEPLOYED)** |
| **3** | **Deployed Backend ↔ Live Database Schema & Runtime** | Local workspace has no `server/.env*` / Postgres URI (`BLOCKED` direct SQL inspection). Indirectly confirmed via authenticated phone sync fetching live persisted DB counters (`উত্তর বাকি: ২৭০`, `খসড়া রেডি: ৩৩`, `জরুরি: ০`) with 0 server errors. | **DIRECT DB SCHEMA UNVERIFIED / BLOCKED; RUNTIME QUERIES VERIFIED VIA LIVE DEVICE** |
| **4** | **Source Code ↔ Installed APK (`vivo V2317`)** | Phone `base.apk` SHA-256 (`b435b08e...`) == `dist\sumon-va-arm64.apk` (`23,562,499` B, `versionCode 46`, `versionName 1.0.0`, `targetSdk 36`). Verified `app.json`/`config.ts` show `0.1.0` vs Gradle `1.0.0/46`. Today's `A-01..A-04` edits are NOT in the installed APK yet. | **MATCHES `39d85a8` BINARY; NEW LOCAL FIXES UNINSTALLED & VERSION LABEL DRIFTS (`0.1.0` vs `1.0.0`)** |
| **5** | **Installed APK ↔ Live Backend API Contracts** | `src/va/config.ts` pinned to `https://va-api.aboenterprise.com`; `/.well-known/assetlinks.json` HTTP `200` includes `com.masumon.sumonva`; `PollService` (`foreground=true`, `types=0x00000200`, green icon) + UI manual Sync completed (`সিঙ্ক হয়েছে ✓`) cleanly with `0` device error log lines. | **VERIFIED ON LIVE DEVICE (`39d85a8` CONTRACT MATCH)** |
| **6** | **Real Device User Actions ↔ Backend & Persisted Results** | Live UI workflow on `10EDAX04RL0002X`: tapped Sync `(863, 169)` → banner `'সিঙ্ক হয়েছে ✓ · ৭ ডিসেম্বর, ২০২৬, ভোর ৪:৩৩টা'`; navigated Home `(145, 2285)` → live counts & health banner rendered cleanly with `0` logcat errors; `VaNotificationListener` bound. Mutating actions (`send-voice`, outbound WhatsApp/SMS, OTP reset) withheld to avoid live customer side-effects. | **READ-ONLY SYNC & NAVIGATION VERIFIED; MUTATING E2E HELD BY SAFETY GATE** |
| **7** | **External Integrations ↔ Real Delivery Results** | • ABO Public Store API (`https://api.aboenterprise.com/api/v1/public/stats`): `httpx` → HTTP `200` (153 B; bare urllib UA gets `403`).<br>• Telegram Owner Delivery (`send-telegram-report.py`): HTTP `200` (`Telegram report sent.`).<br>• Live AI Providers: UI reports `Gemini`, `OpenRouter`, `Mistral` free quota limits exhausted.<br>• Meta Cloud Webhook live message send / LiveKit+Brilliant SIP trunk calling: **UNVERIFIED / BLOCKED** without external peer webhook/SIP traffic. | **ABO & TELEGRAM VERIFIED; AI QUOTA LIMITED; META/LIVEKIT E2E UNVERIFIED** |

