# PRODUCT_ACCEPTANCE_REPORT — SUMONIX AI (PR-01 to PR-07)

**Date:** 2026-12-19

| Requirement | Expected Behavior | Test Environment | Actual Result | Evidence | Status |
|---|---|---|---|---|---|
| **PR-01** Sylheti Communication | Natural Sylheti default for owner, optional Bangla toggle, professional customer language | Automated (`pytest`, `tsc`, `eslint`) + APK installed | Sylheti prompt, small-talk, fallback & Settings toggle verified; customer language isolated | `test_product_vision_p0.py`, `routes/settings.tsx` | **VERIFIED (Local/APK); Pending Render Deploy for Live Cloud** |
| **PR-02** Personal & Family Assistant | Context-aware personal & family assistance without leakage | Automated (`pytest`) + Live APK | `owner_memory` injected for owner; family chats encrypted & isolated | `wa_ai.py`, `privacy.py`, `pytest` | **VERIFIED** |
| **PR-03** ABO Knowledge | Verified ABO policies & catalog without hallucination | Automated (`pytest`) | `knowledge_base.py` returns source-tracked ABO entries + owner `abo.facts` | `test_product_vision_p0.py` | **VERIFIED** |
| **PR-04** Application Knowledge | Accurate SUMONIX AI self-help (screens, voice, offline AI, permissions) | Automated (`pytest`) | `knowledge_base.py` answers offline AI, mic, settings & permissions in `wa_ai.ask` & `f0` fallback | `test_product_vision_p0.py` | **VERIFIED** |
| **PR-05** Business Lifecycle | Order drafts, return, exchange, refund, warranty, demo, complaint with state transitions | Automated (`pytest`) + APK UI | `business_workflow.py` wired into `wa_flow.py`, `integrations_abo.py`, `routes/shop.tsx` | `test_business_lifecycle_p1.py` | **VERIFIED (Local/APK); Pending Render Deploy** |
| **PR-06** Autonomous Approval & Security | 1-tap approval, idempotency, honest ABO `ok` verification, manual refund guard | Automated (`pytest`) | Duplicate approvals blocked; `not_yet` → `failed`; refunds never auto-transfer | `test_business_lifecycle_p1.py` | **VERIFIED** |
| **PR-07** Privacy Separation | Zero leakage of owner memory/app internals to customers | Automated adversarial tests (`pytest`) | `audience="customer"` strictly excludes app internals & personal memory | `test_product_vision_p0.py`, `privacy.py` | **VERIFIED** |
| **Voice Experience** | Fast in-app voice, no Google popup, quick interruption | Automated (`jest`) + APK (`RECORD_AUDIO=granted`) | TTS cap `6s → 3.2s`, `compactSpokenLead()`, `180ms` turn recovery | `VoiceConversation.tsx`, `voiceSession.ts` | **PARTIALLY VERIFIED (Live mic audio requires unlocked user speech test)** |
| **Android Runtime & Perf** | Clean startup, zero crashes, active background services | Live Vivo `V2317` (Android 15) | `1218 ms` cold start, `18 ms` warm, `252.9 MB` PSS, `ZERO_CRASHES` | `DEVICE_VERIFICATION_REPORT.md` | **VERIFIED** |
