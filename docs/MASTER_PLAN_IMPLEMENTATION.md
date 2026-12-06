# মাস্টার প্ল্যান — ইমপ্লিমেন্টেশন অবস্থা

> **উৎস প্ল্যান:** `MASTER_PLAN_AGENT.md` (সুমন ভাইয়ের ৯৯% ফুল অটোমেটেড ভার্চুয়াল পার্সোনাল সেক্রেটারি, ২০২৬-১২-০৪, ২৩টি অংশ)
> **এই ফাইলটি কেন:** অন্য যেকোনো AI এজেন্ট বা মানুষ এই ফাইল পড়লেই বুঝবে — কোন অংশ **শেষ**, কোনটা **আগে থেকেই ছিল** (প্ল্যানের সঙ্গে মিলিয়ে দেওয়া হয়েছে), কোনটা **তৈরি কিন্তু সুইচ বন্ধ** (মালিক পরে বাইরের সেবা কিনে/চালু করে সক্রিয় করবেন), আর কোনটা ফোনের নেটিভ দিকে বাকি।
> **§২৩ অনুযায়ী:** এই প্ল্যান এখনো খোলা — পরে আরও নতুন পথ যুক্ত হবে। নতুন পথ এলে এই ফাইলে তার সারি যোগ করে অবস্থা লিখতে হবে।
> **সর্বশেষ হালনাগাদ:** ২০২৬-১২-০৬

## অবস্থার শব্দ

- **শেষ (নতুন)** — এই রাউন্ডে নতুন কোডে করা হয়েছে, টেস্টসহ।
- **আগে থেকেই ছিল** — বিদ্যমান কোডেই ছিল; প্ল্যানের সঙ্গে মিলিয়ে/ওয়্যার করে দেওয়া হয়েছে, ডুপ্লিকেট করা হয়নি।
- **রেডি — সুইচ বন্ধ** — কোড তৈরি, feature switch দিয়ে বন্ধ। সুইচ: সার্ভার কনফিগ `cfg["master_plan"]["<নাম>"]` অথবা env `VA_MP_<নাম>`। তালিকা: `server/app/assistant/master_plan/switches.py`, অ্যাপে পর্দা: **আরও সেটিং → মাস্টার প্ল্যান** (`routes/master-plan.tsx`, সার্ভার: `GET /admin/wa/master-plan/status`)।
- **ফোন-নেটিভ বাকি** — সিদ্ধান্ত/নীতি সার্ভারে তৈরি; Android (Kotlin) অংশ মালিকের পরের বিল্ড-রাউন্ডে যোগ হবে (এই রাউন্ডে নেটিভ কোড ছোঁয়া হয়নি যাতে চলমান অ্যাপ না ভাঙে)।

## অংশভিত্তিক অবস্থা

| অংশ | অবস্থা | কোথায় |
|---|---|---|
| §১ একক মস্তিষ্ক (৪ স্তর) | আগে থেকেই ছিল | `wa_flow` + `wa_brain` + `ai_hub` পাইপলাইনই এই নকশা; নতুন master_plan প্যাকেজ একই পাইপলাইনে বসে |
| §২ ফ্রি AI ড্রিম টিম (কাজ-ভিত্তিক রাউটিং) | **শেষ (নতুন)** | `master_plan/ai_routing.py` — কাজ অনুযায়ী provider ক্রম; `ai_hub._candidates`-এ ওয়্যার করা (ফ্রি আগে, পিন থাকলে পিনই জেতে)। STT ক্রমও এখানে |
| §৩ মাধ্যম অনুযায়ী কৌশল | আগে থেকেই ছিল + **নতুন** ঠিকানা বুদ্ধিমত্তা | Notification/RemoteInput ব্রিজ বিদ্যমান; Maps লিংক/এলাকা পার্স: `master_plan/digital_life.parse_address` |
| §৪ Tool-Calling সেক্রেটারি (অ্যাপ + Telegram) | আগে থেকেই ছিল | `f0.py` (কমান্ড-কেন্দ্র) + Telegram বট; এই রাউন্ডে নতুন টুল যোগ হয়নি |
| §৫ বাস্তবায়নের ৪ ধাপ | **ধাপ ১ শেষ** (Whisper STT + Vision রাউটিং), ধাপ ২–৩ বিদ্যমান কোডে আংশিক চলমান, ধাপ ৪ নীতি তৈরি | STT: `master_plan/stt.py` → `analyze-media`-তে ওয়্যার (Groq Whisper প্রথমে, Gemini Audio ব্যাকআপ) |
| §৬ বাকি ৩ পর্দা | **শেষ (নতুন ২টি)** + ১টি আগে থেকেই ছিল | "কী পাঠিয়েছে (৳০)": `routes/sent-audit.tsx` + `GET /admin/wa/master-plan/sent-audit` · মিসকল যাচাই/কল-সময়কাল: `routes/call-log.tsx` + `GET /admin/wa/master-plan/call-log` · টেমপ্লেট ও সাপ্তাহিক সময়সূচি: আগে থেকেই `routes/scripts.tsx` + `routes/routine.tsx` |
| §৭ ৫ স্তরের সিকিউরিটি ঢাল | **শেষ (নতুন)** | OTP মাস্ক আগে থেকেই (`privacy.mask_secrets`); নতুন: Prompt-Injection গার্ড `master_plan/security_guard.py` — `channels/ingest.py`-তে flag + `wa_ai.smart_auto_reply`-তে guard-line ওয়্যার |
| §৮ Permission Matrix | **শেষ (নতুন)** | `master_plan/permission_matrix.py`; `wa_flow.explain_mode`-এ ওয়্যার: Instagram read-only, email draft-only (আগের), পরিবার/ব্যক্তিগত কখনো অটো নয় |
| §৯ পরিচয়, দ্বৈত ব্যবসা, আবেগ | আগে থেকেই ছিল + **নতুন** identity line | `master_plan/briefing.identity_line` (সেটিংসের নাম ব্যবহার করে, কখনো "আমি সুমন" নয়); দ্বৈত প্রোফাইল ও ক্যাটাগরি-ভিত্তিক সুর বিদ্যমান |
| §১০ নামাজ, ছন্দ, নাছোড়বান্দা অ্যালার্ম | **শেষ (নতুন)** | `master_plan/prayer.py` (অফলাইন হিসাব, Karachi/Hanafi, ঢাকা/সিলেট — নিচে "ফ্রি বিকল্প" দেখুন) + `master_plan/alarm_policy.py` (P1–P5, DND-ভাঙার নিয়ম, ৩-সেকেন্ড ফলো-আপ); ফোনে আসল অ্যালার্ম বাজানো নেটিভ — **ফোন-নেটিভ বাকি** |
| §১১ Chief of Staff ব্রিফিং + Vivo গার্ড | **শেষ (নতুন, সার্ভার)** | `master_plan/briefing.compose_bluf` (৫ ব্লকের BLUF + অডিও লাইন); Vivo চেকলিস্ট ডেটা `zero_touch.VIVO_CHECKLIST`; হোম উইজেট/ইয়ারবাড — **ফোন-নেটিভ বাকি** |
| §১২ Digital Twin Style Engine | **শেষ (নতুন)** | `master_plan/style_engine.py` — fingerprint, Anti-AI-Tell (fail-open), Confidence গেট, 3-tier graduation, multi-bubble chunking; clone-DNA ইনজেকশন আগে থেকেই `wa_ai`-তে |
| §১৩ Memory + CRM + দরজায় টোকা | **শেষ (নতুন)** | `master_plan/memory_crm.py` — bi-temporal (মেয়াদোত্তীর্ণ, মোছে না), CRM কার্ড, knock (দিনে কয়েকবার, একবারে একটি); CalendarProvider যাচাই ও LiteRT অফলাইন LLM — ফোন-নেটিভ/সুইচ বন্ধ (`offline_llm`) |
| §১৪ প্রতারণা + Coexistence ফাঁদ | **শেষ (নতুন)** | `master_plan/fraud_guard.py` — TrxID/অঙ্ক যাচাই (আসল SMS লেজারের সঙ্গে), duplicate ধরা, #131047 উইন্ডো হিসাব, bot-loop ও stale-flood গার্ড; §14.4 প্যাকেজ-সংঘাত: `wa_flow.explain_mode`-এ ওয়্যার (w4b-তে ফোন থেকে দ্বিতীয় উত্তর নয়) |
| §১৫ Self-Healing + Outbox + Approval Lock | **শেষ (নতুন, সার্ভার)** | `master_plan/approvals.py` — first-commit লক, মোড TTL, history-verified outbox verdict; ফোনের WorkManager watchdog — **ফোন-নেটিভ বাকি** |
| §১৬ Live Voice Call Secretary | **রেডি — সুইচ বন্ধ** (`live_call`) | `master_plan/live_call.py` — LiveKit SIP payload, পরিচয়-প্রম্পট (bn-BD), কল করার আসল API কল; লাগবে: 096XX IPTSP নম্বর + SIP trunk + LiveKit সার্ভার + env `VA_LIVEKIT_*`, `VA_IPTSP_*` |
| §১৭ Zero-Touch UI Agent | **নীতি শেষ, সুইচ বন্ধ** (`ui_agent`) | `master_plan/zero_touch.py` — ব্যাংকিং অ্যাপ সম্পূর্ণ নিষিদ্ধ, কুরিয়ার/বিল read-only, Semantic Pause; ফোনের Accessibility এজেন্ট — **ফোন-নেটিভ বাকি** |
| §১৮ Digital Life (ভল্ট, Geofence, Anti-Scam) | **শেষ (নতুন)** | `master_plan/digital_life.py` — বিল/ওয়ারেন্টি/NID তারিখ পড়া, জায়গা-ভিত্তিক মুড টেবিল, anti-scam শনাক্ত (ingest-এ flag ওয়্যার) |
| §১৯ Hardware Zero-Trust + অডিট চেইন | **শেষ (নতুন, সার্ভার অংশ)** | `security_guard.py` — PII vault টোকেন, canary, HMAC hash-chain অডিট; StrongBox/Biometric CryptoObject — **ফোন-নেটিভ বাকি** |
| §২০ Hybrid Dialect Engine | **শেষ (নতুন)** + STT **রেডি — সুইচ বন্ধ** | `master_plan/dialect.py` — সিলেটি/বাংলা/বাংলিশ/ইংরেজি শনাক্ত, কন্টাক্ট-ভিত্তিক ভাষা; Soniox/Sarvam: `master_plan/stt.py`-তে ready, সুইচ `soniox_stt`/`sarvam_stt` + env কী লাগবে |
| §২১ Scheduled Outbound Engine | **রেডি — সুইচ বন্ধ** (`scheduled_outbound`) | `live_call.py` — quiet-hours (২৩:০০–০৮:০০ কল নয়), idempotency key, AMD ফলব্যাক সিঁড়ি; সার্ভারের বিদ্যমান ১-মিনিটের scheduler-এই চলবে, APScheduler/Hatchet লাগেনি (নিচে দেখুন) |
| §২২ Mission Control Dashboard | **রেডি — সুইচ বন্ধ** (`mission_control`) | `live_call.py` — পাসওয়ার্ডবিহীন স্বল্পমেয়াদি সেশন টোকেন (HMAC), Listen/Whisper/Takeover participant নিয়ম; ওয়েব ড্যাশবোর্ডের আলাদা ফ্রন্টএন্ড সাবডোমেইনে বসবে — এই রাউন্ডে বানানো হয়নি |
| §২৩ Future Expansion | **খোলা আছে** | নতুন পথ এলে এখানে সারি যোগ হবে; এই ফাইলই তার জায়গা |

## যাচাই (২০২৬-১২-০৬)

- সার্ভার: `python -m pytest` → **৫২০ পাস, ১ ফেল**। ফেলটি এই কাজের **আগে থেকেই ছিল** (`tests/test_ai_gemini.py::test_answer_uses_saved_auth_masks_numbers_and_respects_daily_cap`, HEAD-এও একই ফল: ৪৯৭ পাস/১ ফেল) — এই রাউন্ডে ছোঁয়া হয়নি। নতুন টেস্ট: `tests/test_master_plan.py` (২৩টি, সব পাস)।
- অ্যাপ: `npx tsc --noEmit` → **০ ত্রুটি** · `npx eslint routes src modules` → **০ ত্রুটি/সতর্কতা**।
- APK বিল্ড করা হয়নি (মালিক নিজে লোকালে বিল্ড করবেন)।

## ডাটাবেজ

**কোনো পরিবর্তন লাগেনি** — নতুন সবকিছু বিদ্যমান কনফিগ/সেটিংস কাঠামোর ওপর চলে। কোনো SQL চালাতে হবে না।

## প্ল্যানের বাইরে যোগ করা সহজ/ফ্রি বিকল্প (মালিককে জানিয়ে)

1. **adhanpy-এর বদলে বিশুদ্ধ Python সৌর-হিসাব** (`prayer.py`) — নতুন dependency ছাড়াই একই Karachi/Hanafi ফল (~১ মিনিটের মধ্যে), সম্পূর্ণ ফ্রি ও অফলাইন।
2. **APScheduler/Hatchet/Temporal-এর বদলে বিদ্যমান ১-মিনিটের in-process scheduler** (`core/scheduler.py`) + idempotency key — নির্ধারিত কলের জন্য আলাদা সার্ভিস/খরচ লাগে না।
3. **Mem0/Zep-এর বদলে নিজস্ব bi-temporal fact কাঠামো** (`memory_crm.py`) — বাইরের সেবা ছাড়াই মেয়াদসহ স্মৃতি।
4. **Mission Control-এর জন্য আলাদা auth সিস্টেমের বদলে HMAC স্বল্পমেয়াদি টোকেন** — ফোন-অনুমোদনের পরই সেশন, স্থায়ী পাসওয়ার্ড নেই।
