# SUMON VA — MASTER DOCUMENTATION (SINGLE SOURCE OF TRUTH)
**অ্যাপ:** সুমনের ভার্চুয়াল সহকারী (`com.masumon.sumonva`)  
**সর্বশেষ হালনাগাদ:** ৭ ডিসেম্বর, ২০২৬ (Asia/Dhaka)  
**স্ট্যাটাস শব্দকোষ:** `NOT STARTED` | `IN PROGRESS` | `BLOCKED` | `COMPLETED` | `VERIFIED`

---

## 1. System Inventory
- **Android Device (Live):** `vivo V2317`, Android `15` (API `35`), `1080×2400`, `440 dpi`, ADB ID `10EDAX04RL0002X`.
- **Android App:** Expo `57`, React Native `0.86.2`, `expo-router`, `zustand`, `expo-sqlite`, Native Kotlin module `modules/va-bridge` (`versionName=1.0.0`, `versionCode=46`, `minSdk=24`, `targetSdk=36`, `arm64-v8a`, `22.4 MB`).
- **Backend Server:** FastAPI (`server/`), Python 3.12, Render (`https://va-api.aboenterprise.com`, `/health` OK, `/health/db` connected).
- **Database:** Supabase PostgreSQL (Free tier, Singapore pooler, RLS enabled on all 14 tables). Zero destructive migrations performed.
- **Native Services:** `PollService` (Foreground Service `remoteMessaging` on Android 14+, `onTimeout` + `Watchdog` 15m chain), `VaNotificationListener`, `CallReceiver`, `SmsReceiver`, `BootReceiver`, `VaAutoSendService` (opt-in Accessibility, OFF by default).

---

## 2. Audit Findings & Live Device Status
- **Verified Working:** App runs cleanly on `vivo V2317` with `0` crashes/JS errors across all 19 tested screens; all `15/15` phone permissions granted (`জরুরি ৬/৬ ✓`); `PollService` and `VaNotificationListener` alive; Battery Optimization exempt; `SCHEDULE_EXACT_ALARM: allow`; 4/6 Free AI providers active (`Gemini`, `Groq`, `OpenRouter`, `Cerebras`, paid usage `0`).
- **Real Bugs Found & Fixed:**
  - Background direct SIM call blocked by Android 10–15 BAL (`ChatOpener.kt` → `TelecomManager.placeCall`).
  - Answered calls > 2 min silently dropped (`Receivers.kt` → 4h limit for answered calls + detached `Outbox.flush`).
  - LiveKit SIP backend 3 critical bugs (`live_call.py` → `wss://`→`https://`, `"sip"` JWT grant, Protobuf JSON schema, `AgentDispatchService`).
  - English missed-call crash (`call_context.py:197` → `DEFAULT_SAY_EN`).
  - Inbox filter chips `699 px` height bug (`routes/inbox.tsx` → `flexGrow: 0`, verified `99 px` on phone).
  - Home task count mismatch `150` vs `100` (`routes/index.tsx` → `o?.tasks_open`, verified `১৫০ = ১৫০` on phone).
  - Call Log raw UTC timestamps (`routes/call-log.tsx` → `formatBangladeshDateTime`, verified `0` UTC leaks on phone).
  - `m/calls` empty module gap → solved with dedicated Communication Hub (`routes/communication.tsx`).
  - Backend `permission_matrix.py` unenforced + RBAC `settings.read/write` escalation → enforced in `wa_flow.py` and locked to `wa.manage` (`OWNER`).
  - Offline WakeLock drain, TTS/Bluetooth SCO leak, `LockGate` Android `elevation`, `Settings` biometric unlock guard, `Core.kt` Keystore safety, `Tasks` 20-item windowed rendering, `Channels` throttled batching.

---

## 3. Feature Test Matrix & Untested Features

| Feature / Screen | Status | Evidence |
|---|---|---|
| Home Command Center (`/`) | `VERIFIED` | Live phone: `বাকি কাজ: ১৫০` = `✅ কাজ (১৫০)`, 0 errors. |
| Inbox (`/inbox`) | `VERIFIED` | Live phone: filter chips `99 px` (fixed from `699 px`), FlatList + dedupe. |
| Assistant F0 (`/f0`) | `VERIFIED` | Live phone: tapped `সহকারীর অবস্থা` → live reply received. |
| Tasks (`/tasks`) | `VERIFIED` | Live phone: 20-item windowed render, 0 errors. |
| Rules (`/rules`) | `VERIFIED` | Live phone: switches, missed-call tactical reply, 2nd WA intact. |
| Call Log (`/call-log`) | `VERIFIED` | Live phone: `মোট ৪৭টি কল`, `0` raw UTC leaks. |
| Master Plan (`/master-plan`) | `VERIFIED` | Live phone: SIP/LiveKit status & direct SIM call test verified. |
| AI Connections (`/ai`) | `VERIFIED` | Live phone: `৪টি AI চলছে ✓` (free tier). |
| Channels (`/channels`), Settings (`/settings`), Coex (`/coex`), Sent Audit (`/sent-audit`) | `VERIFIED` | Live phone: all 4 screens opened cleanly with 0 logcat errors. |
| Communication Categories (`m/whatsapp`, `m/email`, `m/facebook`, `m/messenger`, `m/sms`) | `VERIFIED` | Live phone: all 5 opened cleanly (`m/calls` was empty → replaced by `/communication` Hub). |
| Extra Screens (`routine`, `scripts`, `report`, `alerts`, `health`, `setup`, `about`, `contact`) | `VERIFIED` | Live phone: all 8 opened cleanly (`setup`: `জরুরি ৬/৬ ✓ · মোট ১৫/১৫`). |
| Central Brain Orchestrator (`/admin/wa/brain/*`) | `COMPLETED` | Coded + 7/7 pytest passed; awaits Render Manual Deploy for live phone verification. |
| Communication Hub (`/communication`) | `COMPLETED` | Coded (`tsc`/`eslint` 0 errors); awaits next APK build for live phone verification. |
| LiveKit Voice Call (09638 SIP) | `BLOCKED` | Backend bugs fixed, but Brilliant SIP & LiveKit credentials not yet entered by owner. |
| Device Reboot & 7–10 Day Unattended Soak Test | `NOT STARTED` | Requires multi-day physical soak test on `vivo V2317` after final build. |
| Dual SIM / Live Outgoing Voice Call Audio | `NOT STARTED` | Requires real call test by owner on physical SIM after next build. |
| Backup / Restore Full Cycle | `NOT STARTED` | Local encrypted backup exists; full restore verification pending owner test. |

---

## 4. Online Research Sources & Architectural Decisions
1. **Android 15 Background Execution (Official Android Docs):** `dataSync` foreground services hit a 6-hour/24h cap and trigger `Service.onTimeout()` (fatal `RemoteServiceException` if not stopped). **Decision:** Keep `FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING` on API 34+, re-arm `Watchdog` & refresh widget inside `onTimeout()` before `stopSelf()`.
2. **Material Design 3 UX Guidelines (M3 Expressive / AI Command Center):** Cap primary navigation at 3–5 clear destinations with pill active indicator and actionable badges; avoid crowding bottom bar with extra FABs. **Decision:** Keep clean 5-tab bar + dedicated `যোগাযোগ কেন্দ্র` (`/communication`) with 6 horizontal category tabs (`WhatsApp | Email | Facebook | Messenger | Calls | SMS`).
3. **Multi-Agent Orchestration & Prompt Injection Defense (OWASP LLM01 / HITL State-Machine):** Separate untrusted ingestion from privileged actions; enforce deterministic Risk-Tier HITL approvals and ABAC/RBAC permissions in backend code, never in prompts alone. **Decision:** Built `brain_orchestrator.py` with a deterministic 9-step pipeline and `looks_like_trap` guard.
4. **Non-Technical User UI/UX Blueprint (LIVE Browser Verified via Chrome `127.0.0.1:9222` across 7 Official Pages — M3, Android Accessibility & NN/g):**
   - **Verified Live Sources:** `m3.material.io/components/navigation-bar/{guidelines,accessibility,specs}`, `m3.material.io/components/cards/guidelines`, `m3.material.io/components/snackbar/guidelines`, `m3.material.io/components/bottom-sheets/guidelines`, `developer.android.com/design/ui/mobile/guides/foundations/accessibility`, `nngroup.com/articles/progressive-disclosure/`.
   - **Navigation Bar:** Strictly 3–5 top-level destinations; always-visible 1–2 word labels; filled icon + pill indicator for active tab; numeric badge top-right; grow vertically at 2× system font.
   - **Cards ("No Carditis"):** One topic per card; swap heavy cards for compact lists on repetitive message/task feeds; no nested scrolling inside cards; at most 1 swipe action with explicit button fallback.
   - **Snackbar vs Dialog:** Snackbar = low-priority, bottom above nav bar (48–64dp), **4–10s** duration (Action/Undo stays until dismissed — upgrade `AppFeedback.tsx` from `2.6s` to `4.5s`), max 1 text button, never stacked. Dialog = high-priority/destructive only. Inline status cards for ongoing issues (no separate M3 Banner).
   - **Bottom Sheets:** Cap initial modal height at **50%**, multiple exits (tap scrim, swipe down, back gesture, close button, tappable drag handle).
   - **Touch Targets & Contrast:** Minimum `48dp × 48dp` targets, `4.5:1` text contrast, `3:1` icon contrast, `sp` typography (never `<12sp`, `15–16sp` + `1.6×` line-height for `Noto Sans Bengali`).
   - **Progressive Disclosure (NN/g):** Max **2 disclosure levels** (Primary → Secondary "Advanced"); strong plain-Bangla information scent; linear step-by-step wizards for channel setup.

---

## 5. Central Brain Architecture & 16-Agent Registry (`server/app/assistant/brain_orchestrator.py`)
**9-Step Governance Pipeline:**
`1. Identity → 2. Intent → 3. Role → 4. Permission → 5. Risk & Priority → 6. Policy → 7. Agent & Model → 8. Verification → 9. Audit Log`

| # | Agent ID | বাংলা নাম | Task Route | Default Autonomy |
|---|---|---|---|---|
| 1 | `personal_assistant` | ব্যক্তিগত সহকারী | `chat` | `automatic` |
| 2 | `family_priority` | পরিবার অগ্রাধিকার এজেন্ট | `writing` | `approval_required` |
| 3 | `whatsapp` | WhatsApp এজেন্ট | `writing` | `approval_required` |
| 4 | `email` | ইমেইল এজেন্ট | `json` | `approval_required` |
| 5 | `facebook` | Facebook এজেন্ট | `chat` | `approval_required` |
| 6 | `messenger` | Messenger এজেন্ট | `writing` | `approval_required` |
| 7 | `call` | কল এজেন্ট | `chat` | `approval_required` |
| 8 | `sms` | SMS ও OTP এজেন্ট | `json` | `automatic` |
| 9 | `voice` | ভয়েস এজেন্ট | `vision` | `automatic` |
| 10 | `research` | গবেষণা এজেন্ট | `chat` | `automatic` |
| 11 | `memory_rag` | স্মৃতি ও প্রোফাইল এজেন্ট | `json` | `automatic` |
| 12 | `task_management` | কাজ ও ফলো-আপ এজেন্ট | `json` | `automatic` |
| 13 | `automation` | অটোমেশন এজেন্ট | `json` | `approval_required` |
| 14 | `notification` | বিজ্ঞপ্তি ও অ্যালার্ট এজেন্ট | `chat` | `automatic` |
| 15 | `security` | নিরাপত্তা ও অনুমতি এজেন্ট | `json` | `restricted` |
| 16 | `system_health` | সিস্টেম স্বাস্থ্য এজেন্ট | `chat` | `automatic` |

---

## 6. AI Provider / Model Matrix (Live Status)
- **Gemini:** Active (`gemini-3.7-flash`, Free) — Bangla writing, vision, audio fallback.
- **Groq:** Active (`qwen/qwen3.8-27b` + Whisper STT, Free) — Fast chat & primary voice transcription.
- **OpenRouter:** Active (`:free` models enforced after fix, Free) — Backup chat/reasoning.
- **Cerebras:** Active (`gpt-oss-120b`, Free) — Ultra-fast chat & analysis.
- **Mistral:** Inactive (key/quota check needed by owner).
- **SambaNova:** Inactive (`402` payment required — free tier exhausted).

---

## 7. Role, Permission & Family-First Rules
- **Backend RBAC:** All VA-private endpoints (`/admin/wa/*`, `/admin/ai-hub/*`, `/admin/wa/brain/*`, `/admin/wa/master-plan/*`, `/admin/wa/integrations/abo/*`) enforce `owner_or_device("wa.manage")`.
- **Execution Policies:**
  - `automatic`: Routine reads, summaries, search, safe draft generation.
  - `approval_required`: Outbound replies, calls, business commitments, bulk actions.
  - `restricted`: Financial transfers, OTP/passwords, security/policy changes, destructive deletes, external prompt injection.
- **Family-First Priority:** `P0` (Emergency/Security, bypass quiet) → `P1` (Owner-designated Family, bypass quiet) → `P2` (Personal/Business) → `P3` (Routine). Never guesses family membership.
- **Emergency Stop:** `POST /admin/wa/brain/emergency-stop` immediately pauses automation (`enabled=False`, `mode="draft"`).

---

## 8. Communication Channel Status

| Category | App Route | Backend Enforcement | Status |
|---|---|---|---|
| **WhatsApp** | `/communication` & `/m/whatsapp` | Cloud Coexistence + Phone notif (`com.whatsapp.w4b` double-reply blocked) | `VERIFIED` |
| **Email** | `/communication` & `/m/email` | Cloudflare Worker inbound + Gmail notif; draft-only (never auto-send) | `VERIFIED` |
| **Facebook** | `/communication` & `/m/facebook` | Phone notif + lead detection | `VERIFIED` |
| **Messenger** | `/communication` & `/m/messenger` | Phone notif + RemoteInput reply per rules | `VERIFIED` |
| **Calls** | `/communication` & `/call-log` & `/master-plan` | `TelecomManager` direct call, `CallReceiver` (>2m fixed), LiveKit SIP (needs credentials) | `COMPLETED` |
| **SMS** | `/communication` & `/m/sms` | `SmsReceiver` + OTP mask + bank filter | `VERIFIED` |

---

## 9. Implementation Progress, Blockers & Production Readiness

### Completed & Verified
- `VERIFIED`: Round 1 & 2 surgical fixes across 23 files (Commit `47dbb77`, pushed to `origin/main`), arm64 APK built (`22.4 MB`) & verified on `vivo V2317` (19 screens tested, `0` crashes).
- `COMPLETED`: Central AI Brain Orchestrator (`brain_orchestrator.py`), 16 Specialist Agents, Brain API (`/admin/wa/brain/*`), Communication Hub (`routes/communication.tsx`), `PollService.onTimeout` Watchdog/Widget recovery, `test_brain_orchestrator.py`, M3 Snackbar duration (`4.5s` / `8s` Undo in `AppFeedback.tsx`), Home 1-tap Communication Hub chip & Quiet-hours held alerts clarity (`routes/index.tsx`), and NN/g 2-level Progressive Disclosure (`showAdvanced` in `routes/master-plan.tsx`).

### Pending & Blockers
- `BLOCKED` (Owner Action): Render **Manual Deploy** needed to activate new backend routes (`/admin/wa/brain/*`, RBAC, LiveKit & AI Hub fixes) on `va-api.aboenterprise.com`.
- `BLOCKED` (Owner Action): Brilliant SIP & LiveKit credentials needed in Master Plan to activate live AI voice calls.
- `NOT STARTED`: Push latest Central Brain + Communication Hub commit to `origin/main`, build updated APK (with owner permission), and run multi-day 7–10 day background soak test.

### Version / Test Summary
- **Latest Pushed Commit:** `47dbb77` (`main`) + local uncommitted Central Brain & Communication Hub updates ready to commit/push.
- **Automated Tests:** `tsc` (`0 errors`), `eslint` (`0 errors/warnings`), `jest` (`11/11 passed`), `pytest` (`49/49 passed`), Kotlin `:va-bridge:compileDebugKotlin` (`BUILD SUCCESSFUL`).
- **Production Readiness:** Core Android app is `VERIFIED` on `vivo V2317` with `0` crashes; full Autonomous AI OS features become live immediately upon **Git Push → Render Manual Deploy → Final APK Build**.
