# SUMONIX AI — Product Source of Truth

**Last Verified:** 2026-12-19  
**Product:** SUMONIX AI (`com.masumon.sumonva`, v2.0.0)  
**Owner:** Sumon Bhai (`ABO ENTERPRISE`)

---

## 1. Product Vision & Three Interconnected Identities
1. **Sylheti-First Personal & Family Assistant (PR-01, PR-02):** Understands and replies naturally to the owner in respectful Sylheti (with configurable standard Bangla toggle), maintains personal/family context, and protects private chats.
2. **ABO ENTERPRISE Business Intelligence (PR-03):** Grounded in verified ABO business facts, live synced product catalog (`abo_store_sync.py`), and structured policy knowledge (`knowledge_base.py`) — never invents prices, stock, delivery charges, or policies.
3. **WhatsApp Business Coexistence Automation (PR-05, PR-06):** Supports the complete customer lifecycle from inquiry → product verification → order/support draft → transparent owner approval → verified `abo_link.act` execution → status tracking.

## 2. Core Requirements (PR-01 to PR-07)
- **PR-01 (Sylheti-First Communication):** `wa_config.py` (`owner_language_mode = "sylheti"` default | `"bangla"`), `wa_ai.py` owner-only Sylheti system prompt, `f0.py` Sylheti small-talk & fallback responses, `routes/settings.tsx` 1-tap toggle. Customer replies remain professional Bangla/English.
- **PR-02 (Personal & Family Intelligence):** `owner_memory` injected into owner context; family/personal contacts isolated from business flows.
- **PR-03 (ABO Verified Knowledge):** `server/app/assistant/knowledge_base.py` provides source-tracked, timestamped verified ABO entries merged with owner-configured `abo.facts` and live catalog sync.
- **PR-04 (SUMONIX AI Self-Knowledge):** `knowledge_base.py` provides accurate app self-knowledge (screens, navigation, permissions, voice, offline Gemma 1B, AI providers, memory, troubleshooting) injected into `wa_ai.ask()` and `f0.py` offline brain fallback.
- **PR-05 (Business Lifecycle):** `business_workflow.py` enforces validated state transitions (`new → collecting_information → draft → pending_owner_approval → approved/rejected → executing → completed/failed/cancelled`) wired into `wa_flow.py` (`shop_chat` order drafts & `support_case` refund/return/exchange/warranty/demo/complaint).
- **PR-06 (Autonomous With Human Approval):** `GET /admin/wa/integrations/abo/approvals` and `POST /admin/wa/integrations/abo/approvals/{id}/decide` + 1-tap approval UI in `routes/shop.tsx`. Never marks `completed` unless `abo_link.act` confirms `result == "ok"`; financial refunds remain manual verification.
- **PR-07 (Strict Data Separation):** `privacy.py` (`enc1:` encryption, OTP/PIN masking, family retention) + `knowledge_base.retrieve(..., audience="customer")` strictly excludes app internals and owner memory from customer contexts.

## 3. Architecture Summary
- **Frontend:** Expo + React Native + Expo Router (`routes/`), Nocturne UI Kit (`src/va/ui/Kit.tsx`, `src/ui/nocturne/`), Kotlin native bridge (`modules/va-bridge/`), offline Gemma 1B (`llama.rn`), 2-wave staggered Home loading (`routes/index.tsx`).
- **Voice:** In-app `VoiceConversationModal` (`src/va/VoiceConversation.tsx`) + ChatGPT-style inline live dictation (`src/va/VoiceDictateBar.tsx`), 3.2s neural-TTS timeout with instant native fallback, `compactSpokenLead()` sentence-boundary trimming, 180ms turn recovery.
- **Backend:** FastAPI + SQLAlchemy (PostgreSQL/Supabase) + APScheduler + free-first multi-provider AI Hub with 0.85s hedged racing (`ai_hub.py`).

## 4. Known Limitations & Release Rules
- Real-time WebRTC full-duplex voice (`gemini-live`) is not yet enabled; current voice uses optimized low-latency in-app STT + HTTP F0 + 3.2s-capped TTS.
- Remaining low-traffic legacy secondary routes still use `AppKit` wrappers (theme-aligned to Nocturne) and can be migrated incrementally without breaking functionality.
- Production deploys, Git pushes, DB migrations, and APK releases always require explicit owner approval.
