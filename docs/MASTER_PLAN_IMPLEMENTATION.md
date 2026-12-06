# মাস্টার প্ল্যান — ইমপ্লিমেন্টেশন অবস্থা

> **উৎস প্ল্যান:** `docs/PLAN.md` (আগে `MASTER_PLAN_AGENT.md` নামে উল্লিখিত; সুমন ভাইয়ের ৯৯% ফুল অটোমেটেড ভার্চুয়াল পার্সোনাল সেক্রেটারি, ২০২৬-১২-০৪, ২৩টি অংশ)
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

---

# Round 2 — 2026-12-06

Round 1-এর বাকি সবকিছু এখন আসল ফ্লোতে যুক্ত। সব পরিবর্তন additive — পুরোনো
কিছুই বাদ পড়েনি, কোনো DB স্কিমা বদল হয়নি। নতুন dependency: শুধু
`pypdf` (server/requirements.txt) — PDF পড়ার জন্য।

## ১. সবার জন্য অটো উত্তর (পরিবারসহ)

- `ai.family_ai` সুইচ (সেটিংসে আগেই ছিল, এখন আসলেই কাজ করে) চালু থাকলে
  পরিবার/ব্যক্তিগত ক্যাটাগরির মানুষকেও সহকারী নিজে উত্তর দেয় — `wa_brain`
  এর family-handoff গেট, `wa_flow` এর privacy গেট (ভয়েস/ছবির AI পড়া) আর
  `wa_ai`-এর private গেট — তিন জায়গাতেই একই শর্ত।
- সুইচ বন্ধ থাকলে আগের আচরণই (পরিবার = হ্যান্ডঅফ)। গ্রুপে কখনোই অটো নয়,
  never_auto_words (আইনি/অফিসিয়াল) সবসময় হ্যান্ডঅফ, প্রতি-ঘণ্টা ক্যাপ,
  ২৪-ঘণ্টা উইন্ডো চেক — সব আগের মতোই।
- `deliver()` এখন পাঠানোর ঠিক আগে মাস্টার সুইচ (`enabled`) আবার যাচাই করে —
  সুইচ বন্ধ থাকলে মেসেজ queued অবস্থায় থেকে যায়, হারায় না।

## ২. Whisper এখন আসল ফ্লোতে

ভয়েস নোট এলে প্রথমে Groq Whisper (`groq_whisper_stt` সুইচ) দিয়ে লেখা
তোলা হয়; ব্যর্থ হলে আগের Gemini-audio পথে — WhatsApp ও Telegram দুই
জায়গাতেই। আগের পথ কিছুই সরানো হয়নি।

## ৩. লাইব্রেরি মডিউলগুলো এখন লাইভ

- **style_engine** → প্রতিটি smart reply পাঠানোর আগে AI-ভাব মুছে মালিকের
  ভঙ্গিতে সাজায় (`style_engine` সুইচ)।
- **dialect** → ইনকামিং লেখায় সিলেটি শনাক্ত হলে brain-এর নোটে চিহ্ন থাকে
  (`dialect_engine` সুইচ)।
- **memory_crm** → প্রতিটি কন্ট্যাক্টের স্মৃতি (profile-এ `crm_facts`)
  কথোপকথনের আগে brain-এর প্রসঙ্গে যায়, পরে নতুন প্রয়োজন/সারাংশ স্মৃতিতে
  জমা হয় (`bitemporal_memory` সুইচ)।
- **fraud_guard** → পেমেন্ট-দাবির TrxID আসল ব্যাংক SMS-এর খাতার সঙ্গে
  মেলানো হয়; ভুয়া/ডুপ্লিকেট হলে `FRAUD_FLAGGED` রেকর্ড হয়
  (`fraud_guard` সুইচ)।
- **approvals** → মালিকের takeover (hold) মেয়াদ আর পেমেন্ট-নিশ্চিতকরণের
  outbox সিদ্ধান্ত এখন approvals মডিউল দিয়ে যায় (`approval_lock` সুইচ)।
- **alarm_policy + নামাজের নীরবতা** → owner alert-এর অ্যালার্ম/নীরব সিদ্ধান্ত
  alarm_policy দিয়ে; নামাজের সময় (prayer) অ-জরুরি alert আটকে রেখে পরে
  digest-এ যায় (`persistent_alarm`, `prayer_mode` সুইচ)।
- **briefing (BLUF)** → দৈনিক digest-এর শুরুতে "উত্তরের অপেক্ষায় / কাজ /
  উইন্ডো শেষ হওয়ার আগে" সারাংশ (`chief_briefing` সুইচ)।

## ৪. PDF / ডকুমেন্ট বোঝা

WhatsApp-এ PDF/docx/txt ফাইল এলে লেখা বের করে (PDF সর্বোচ্চ ১২ পৃষ্ঠা)
একই brain/AI পথে যায় — ছবির মতোই বুঝে উত্তর হয়।

## ৫. ২৪-ঘণ্টা পার হলে ফোন থেকে পাঠানো (টেমপ্লেট ছাড়া)

Cloud পাঠানো #131047 (উইন্ডো বন্ধ) বা স্থানীয় উইন্ডো-চেকে আটকালে উত্তরটি
এখন ফোনের বিদ্যমান কমান্ড-চ্যানেলে (`inbox_commands`, kind=reply) জমা হয় —
ফোনের PollService সেটি তুলে মালিকের নিজের WhatsApp অ্যাপ থেকে পাঠিয়ে দেয়
(একই পথে status sent/failed ফিরে আসে)। উইন্ডোর ভেতরে পাঠালে কোনো কমান্ড
তৈরি হয় না। সুইচ: `coex_window_guard`।

## ৬. IMO / Telegram / SMS অটো সুইচ

অ্যাপের "মাস্টার প্ল্যান" স্ক্রিনে নতুন কার্ড **"চ্যানেল অটো উত্তর"** —
IMO, Telegram, SMS-এর আলাদা Bangla সুইচ, ডিফল্ট বন্ধ। সুইচগুলো সার্ভার
কনফিগে জমা হয় (`platforms.imo.phone_auto`, `channels.telegram.auto`,
`channels.device.auto_sms`) এবং প্রতিটি চ্যানেলের ফ্লো তা মেনে চলে।

## ৭. কল লাইন — Brilliant (Intercloud) 09638, সম্পূর্ণ সার্ভার-সাইড

**গুরুত্বপূর্ণ: এই লাইনটি ফোনের Brilliant অ্যাপের ওপর নির্ভর করে না।**
SIP তথ্য যুক্ত করার পর লাইনটি সার্ভারে (LiveKit SIP) ২৪/৭ জীবিত থাকে —
Brilliant অ্যাপ বন্ধ থাকলেও, ফোন বন্ধ থাকলেও কল আসবে এবং সহকারী উত্তর দেবে।

অ্যাপের "মাস্টার প্ল্যান" স্ক্রিনে **"কল সেটিং (Brilliant লাইন)"** কার্ডে যা
করতে হবে (শুধু একবার):

1. Brilliant/Intercloud থেকে **SIP trunk** নিন এবং এই ৩টি মান সংগ্রহ করুন:
   **SIP সার্ভার**, **SIP ইউজারনেম**, **SIP পাসওয়ার্ড**।
2. LiveKit Cloud (বা নিজের LiveKit সার্ভার) থেকে **LiveKit ঠিকানা (wss://…)**,
   **API Key**, **API Secret** নিন।
3. অ্যাপের কল সেটিং কার্ডে সব মান বসান (নম্বর আগে থেকেই আছে:
   **+8809638652511**) → **"কল সেটিং রাখুন"** চাপুন। পাসওয়ার্ড/Secret
   এনক্রিপ্ট করে রাখা হয় — সাধারণ কনফিগে থাকে না।
4. **"লাইভ কল চালু"** সুইচ অন করুন।
5. **"লাইন যুক্ত করুন (সার্ভারে)"** বোতাম চাপুন — সার্ভার তখন LiveKit-এ
   SIP trunk ও dispatch rule তৈরি করে Brilliant-এর সঙ্গে যুক্ত হয়ে যায়।
   কার্ডে ✓ চিহ্নে দেখা যাবে কোনটা হয়েছে, কোনটা বাকি।

নিজের SIM-এর কল এই নম্বরে পাঠাতে (ফোনের ডায়ালার থেকে):

- ব্যস্ত থাকলে: `**67*+8809638652511#`
- উত্তর না দিলে: `**61*+8809638652511#`
- ফোন বন্ধ/নাগালের বাইরে থাকলে: `**62*+8809638652511#`
- সব ফরওয়ার্ড বন্ধ করতে: `##002#`

সার্ভার API: `GET /admin/wa/master-plan/status` এখন `call_line` রেডিনেস
(number/SIP/LiveKit/যুক্ত কিনা) জানায়; `PUT .../call-line` সেটিং রাখে;
`POST .../call-line/connect` trunk যুক্ত করে; `POST .../call-line/call`
আউটবাউন্ড কল করে (সুইচ বন্ধ বা SIP অসম্পূর্ণ হলে ভদ্রভাবে না বলে দেয়)।

## ৮. ফোনের Kotlin — বারবার বাজা জরুরি অ্যালার্ম + ওয়াচডগ

- জরুরি alert এলে প্রতি ৩ মিনিটে আবার বাজে (সর্বোচ্চ ১০ বার), যতক্ষণ না
  মালিক নোটিফিকেশন মুছে/স্বীকার করেন বা সার্ভার `clear_alert` পাঠায়।
- ওয়াচডগ: প্রতি ১৫ মিনিটে AlarmManager চেক — PollService মরে গেলে আবার
  চালু করে (WorkManager dependency নেই বলে AlarmManager-ভিত্তিক; নতুন
  কোনো permission লাগে না)।
- **প্রকৃত অবস্থা (২০২৬-১২-০৬ পিসি অডিট ও রাউন্ড ৩ সমাপ্তির পর):**
  - **সার্ভার ও অ্যাপ-সাইডে সম্পূর্ণ যুক্ত/তৈরি:**
    - `outbound_jobs.py` (§21 শিডিউলড আউটবাউন্ড কল/WhatsApp + §19.4 `AuditChain` সেটিংসে সংরক্ষণ + §13.4 `knock()` ক্রন-ট্রিগার + §12.1/§12.3 `fingerprint`/`graduate`), `livekit_worker.py` (§16 বাংলা লাইভ কল `LiveKit + Gemini Live` এজেন্ট ওয়ার্কার), `f0.py` (`"আগামীকাল সকাল ১০টায় অমুককে কল দিয়ে জানাও..."` ভয়েস/টেক্সট কমান্ড), `wa_flow.py` (`run_cron` বাগ সমাধান, `stale_flood` ২০-মিনিটের সুরক্ষা, `parse_address`, `extract_dates`), `wa_ai.py` (`pii_tokenize`/`pii_restore` + `find_canary`), `alerts.py` (`send_app_digest`-এ `chief_briefing` BLUF)।
    - `routes/master-plan.tsx`: নির্ধারিত কল তালিকা ও বাতিল বাটন, ১৫-মিনিটের ফোন-অনুমোদিত ওয়েব টোকেন, `HMAC` অডিট চেইন অবস্থা, হার্ডওয়্যার `Class 3 Biometric / StrongBox` চেক এবং ব্লুটুথ/স্পিকার বাংলা সারাংশ।
    - `mission-control/index.html`: আলাদা সাবডোমেইনের জন্য স্ট্যাটিক ওয়েব "মিশন কন্ট্রোল" ড্যাশবোর্ড (§২২)।
  - **ফোন-নেটিভ ও অটোমেশন যুক্ত (`modules/va-bridge/android/`):**
    - `VaStatusWidget.kt`: হোম/লক-স্ক্রিন লাইভ স্ট্যাটাস উইজেট (§১১.৩), `VaBridgeModule.kt`-এ `speakBriefing` (ব্লুটুথ SCO + বাংলা TTS) এবং `biometricStrong`/`strongBox` যাচাই (§১৯.১), `VaAutoSendService.kt`-এ ব্যাংক/বিকাশ/নগদ/পিন/OTP পর্দায় অটো-বিরতি (`Semantic Action Pause`, §১৭.৩)।
  - **মালিক চালু করলে যা চলবে (বাইরের সেবা/সাবডোমেইন):** `096XX` SIP ও LiveKit চালু করলে `livekit_worker` এবং আপনার আলাদা সাবডোমেইনে `mission-control/index.html` বসালে ওয়েব প্যানেল ব্যবহার করা যাবে।
- Android Kotlin (`:va-bridge:compileDebugKotlin --no-daemon --offline`): **পিসিতে যাচাই সম্পন্ন — BUILD SUCCESSFUL**।

## ৯. পুরোনো failing test ঠিক হয়েছে

`test_ai_gemini` — মূল কারণ ছিল এই হোস্টের `no_proxy` পরিবেশ-ভেরিয়েবলে `[::1]` এন্ট্রি, যা httpx parse করতে না পেরে client তৈরিতেই ভেঙে যেত। `ai_gemini` এখন এমন হলে `trust_env=False` দিয়ে পুনরায় চেষ্টা করে।

## যাচাই (২০২৬-১২-০৬ রাউন্ড ২ শেষে)

- pytest: **545 passed, 0 failed** (আগে 520 passed / 1 failed; নতুন
  `tests/test_round2.py`-তে 24টি টেস্ট)।
- `npx tsc --noEmit`: 0 error। eslint (বদলানো ফাইল): পরিষ্কার।
- কোনো SQL চালানো হয়নি, কোনো স্কিমা বদল হয়নি।

# ABO সংযোগ (ABO → VA রিসিভার) — 2026-12-06

স্পেসিফিকেশন: `Sumon_VA_ABO_Integration_Specification_BN.md` (মালিকের দেওয়া,
2026-12-06)। ABO Enterprise-এর দিক সম্পূর্ণ লাইভ; এই পর্বে শুধু VA-র দিকে
খবর গ্রহণের দরজাটি বানানো হয়েছে।

## যা বানানো হয়েছে

- **রিসিভার:** `POST /api/v1/integrations/abo/webhook/<গোপন-টোকেন>`
  (`server/app/api/v1/routes/integrations_abo.py`)। ABO কোনো হেডার পাঠায়
  না — পাথের 48-hex টোকেনই একমাত্র পাসওয়ার্ড: ভুল/অনুপস্থিত টোকেনে
  **404** (রুটটাই নেই এমন আচরণ), অবৈধ JSON/পেলোডে **400**, বৈধ ইভেন্টে
  সঙ্গে সঙ্গে **200** (ABO-র 5-সেকেন্ডের সীমার অনেক আগে)। প্রতি IP-তে
  মৌলিক rate-limit (60/মিনিট) আছে।
- **সংরক্ষণ:** বিদ্যমান `notifications` টেবিলেই — নতুন টেবিল নেই, স্কিমা
  বদল হয়নি, SQL লাগেনি। অটোমেশন সতর্কতা `type="abo_alert"`, হট লিড
  `type="abo_lead"`, কাঁচা পেলোড `meta`-তে।
- **ডিডুপ:** লিডে `lead_id` — একই লিড দ্বিতীয়বার এলে নতুন এন্ট্রি নয়।
  সতর্কতায় একই `automation`+`severity`-র পুনঃসতর্কতা (6 ঘণ্টা পরেরটি)
  নতুন এন্ট্রি নয় — বিদ্যমান বিজ্ঞপ্তিটির লেখা হালনাগাদ হয়ে, পড়া-হয়নি
  অবস্থায় তালিকার ওপরে আবার ওঠে (`meta.repeats` গুনতি থাকে)।
- **বার্তার রূপ:** স্পেক §4 হুবহু — `⚠️ ABO অটোমেশন সমস্যা — {বাংলা নাম}`
  / কেন: / করণীয়: / সময়: এবং `🔥 নতুন হট লিড — {name} ({phone})` /
  আগ্রহ: / সারসংক্ষেপ। স্পেকের 25টি automation key-র বাংলা নামের পুরো
  তালিকা কোডে আছে; তালিকার বাইরের key এলে key-টাই দেখায়, ক্র্যাশ হয় না।
- **মালিককে জানানো:** সংরক্ষণের পরে ব্যাকগ্রাউন্ডে, বিদ্যমান
  `channels/alerts.push_owner` পথেই (আলাদা কোনো নোটিফায়ার বানানো হয়নি) —
  critical সতর্কতা = জরুরি (priority 1), হট লিড = উচ্চ (2), warning =
  সাধারণ (3)। অ্যালার্ম-নীতি/নামাজের নীরব-সময়সহ push_owner-এর বিদ্যমান
  সব আচরণই প্রযোজ্য। পুনঃসতর্কতা/ডুপ্লিকেট লিডে মালিককে নতুন করে
  অ্যালার্ম করা হয় না (শুধু তালিকায় আবার দৃশ্যমান হয়) — স্পেক §4.3
  VA-র নিজের নীতির কথা বলেছে, এটাই সেই নীতি।
- **টোকেন:** `secrets.token_hex(24)` (48-hex), Fernet-এনক্রিপ্ট করা
  secrets রো-তে (`va_abo_secrets_enc`, wa_config-এর call-secrets প্যাটার্ন
  অনুসরণ করে) — plain config-এ কখনো নয়, লগে কখনো নয়। পূর্ণ URL শুধু
  authenticated admin রুটে দেখা যায়।
- **অ্যাপ:** মাস্টার প্ল্যান পর্দায় **"ABO সংযোগ"** কার্ড — পূর্ণ webhook
  URL (কপি বোতামসহ), মোট/অপঠিত খবরের সংখ্যা, শেষ খবরের সময়, আর গোপনীয়তার
  সতর্কবার্তা। admin রুট: `GET /admin/wa/integrations/abo/status`
  (প্রথম কলে টোকেন তৈরি হয়ে যায়)।

## স্পেক §9/§10 ডেলিভারেবল চেকলিস্ট

- ইভেন্ট সংরক্ষণ হয় ✓ (`notifications` টেবিলে, কাঁচা পেলোডসহ)
- লিডে `lead_id` ডিডুপ হয় ✓
- সতর্কবার্তার পুনঃপ্রেরণে স্প্যাম হয় না ✓ (একই এন্ট্রি পুনরায়-দৃশ্যমান)
- অ্যাপে নোটিফিকেশন যায় ✓ (বিজ্ঞপ্তি তালিকা + মালিকের অ্যালার্ট)
- **ABO-তে কোনো পোলিং নেই** ✓ (কোডে ABO-র দিকে কোনো আউটবাউন্ড কলই নেই;
  সংযোগ সম্পূর্ণ একমুখী PUSH)
- WhatsApp App/WABA/নম্বরে হাত দেওয়া হয়নি ✓ (এই কাজে Meta-সংক্রান্ত
  কোনো কোডই ছোঁয়া হয়নি)
- **বিজ্ঞপ্তির চ্যানেল (এক লাইনে):** খবর অ্যাপের বিজ্ঞপ্তি তালিকায় জমা
  হয় এবং মালিকের বিদ্যমান অ্যালার্ট ফ্লোতে (ফোনের অ্যালার্ট + Telegram,
  যেভাবে সেট করা আছে) যায়; এই পর্বে WhatsApp দিয়ে আলাদা করে পাঠানো হয়
  না (মালিক `owner_whatsapp` সেট করে থাকলে push_owner-এর বিদ্যমান রিলে
  সেটাও পাঠায়)।
- বিশেষ নোট: সার্ভার ডাউন থাকলে ABO রিট্রাই করে না বলে সেই ইভেন্ট
  হারাবে (স্পেক §3 অনুযায়ী এটা জানা সীমাবদ্ধতা)। URL বদলাতে হলে নতুন
  টোকেন তৈরি করে ABO-র সেটিংসেও নতুন URL বসাতে হবে।

## মালিকের চালু করার ধাপ (কোড পুশ + ডেপ্লয়ের পরে)

1. Render-এ `sumon-va-api` সার্ভিসে **Manual Deploy → Deploy latest
   commit** চাপুন (Auto-Deploy বন্ধ), Live হওয়া পর্যন্ত অপেক্ষা করুন।
2. নতুন APK-তে মাস্টার প্ল্যান পর্দার **"ABO সংযোগ"** কার্ড থেকে পূর্ণ
   webhook URL-টি কপি করুন। (URL = গোপন — চ্যাটে/প্রকাশ্যে নয়।)
3. ABO অ্যাডমিন প্যানেলের সেটিংসে `ops_alert_webhook_url` ঘরে URL-টি
   বসিয়ে সংরক্ষণ করুন (অথবা ABO-র দিকের Muse-কে দিন, সে বসাবে)।
4. স্পেক §7-এর দুটো টেস্ট curl চালান — দুটোতেই HTTP 200 এলে এবং অ্যাপের
   বিজ্ঞপ্তি তালিকায় দুটো টেস্ট এন্ট্রি এলে সংযোগ সম্পূর্ণ। টেস্ট
   এন্ট্রি দুটো পরে মুছে ফেলা যাবে।

## যাচাই (ABO সংযোগ শেষে)

- pytest: **555 passed, 0 failed** (545 baseline + নতুন
  `tests/test_abo_integration.py`-তে 10টি টেস্ট: সতর্কতা/লিড সংরক্ষণ ও
  বাংলা রূপ, ডিডুপ, পুনঃসতর্কতায় পুনরায়-দৃশ্যমান, ভুল টোকেনে 404,
  টোকেন-না-থাকলে 404, অবৈধ JSON-এ 400, অচেনা key, status রুটে টোকেন
  তৈরি/গণনা/গোপনীয়তা, ব্যাকগ্রাউন্ড নোটিফায়ারের priority)।
- `npx tsc --noEmit`: 0 error। eslint (বদলানো ফাইল): পরিষ্কার।
- কোনো SQL চালানো হয়নি, কোনো স্কিমা বদল হয়নি।

## যাচাই (২০২৬-১২-০৬ রাউন্ড ৩ ও একীভূত main শেষে)

- pytest: **559 passed, 0 failed** (ABO সংযোগের ৫৫৫টি + রাউন্ড ৩-এর নতুন ৪টি টেস্টসহ পুরো একীভূত `main`)।
- `npx tsc --noEmit`: ০ ত্রুটি। `npx eslint routes src modules`: ০ ত্রুটি।
- Kotlin `:va-bridge:compileDebugKotlin --no-daemon --offline`: **BUILD SUCCESSFUL**।
- কোনো SQL চালানো হয়নি, কোনো স্কিমা বদল হয়নি।

## AI-স্তর উন্নয়ন পর্ব (২০২৬-১২-০৬, কোড-ভিত্তিক AI অডিটের পর)

অডিট: `~/workspace/sumon_va_audit/AI_LAYER_AUDIT_2026-12-06.md` (commit `9dcf9a9`)। নিয়ম মেনে কোনো ফিচার বাদ দেওয়া হয়নি — ডুপ্লিকেট পথগুলো একটিমাত্র কার্যকর পথে মেলানো হয়েছে।

**শেষ:**
- **P0 — `ai_hub.check()`-এর NameError ঠিক:** সফল AI-পরীক্ষায় `brain` নামটি import ছাড়াই ব্যবহৃত হচ্ছিল, তাই ভালো কী যোগ/পুনঃপরীক্ষা/দৈনিক যাচাই ভেঙে যেত। এখন `wa_brain.bn_digits` lazy import হয় + regression টেস্ট (`test_check_success_regression`সহ ৪টি নতুন টেস্ট)।
- **P0 — GitHub Models অবসর:** vendor সেবাটি বন্ধ (২০২৬-০৭-৩০)। `ai_routing`-এর সব পছন্দ-তালিকা থেকে বাদ, অ্যাপ গাইডে "বন্ধ হয়ে গেছে" লেখা; registry entry রয়ে গেছে যাতে আগে-যোগ-করা সংযোগ fail-safe থাকে।
- **P1 — একটিমাত্র মাস্কিং:** NID/কার্ড/অ্যাকাউন্ট নম্বরের প্যাটার্ন এখন `privacy.tokenize_structured`-এ; `privacy.pseudonymize` প্রতিটি hub-কলে তা প্রয়োগ করে (আগে শুধু smart-reply পথে চলত — analyze/vision/chat-এ ফাঁক ছিল)। `security_guard.pii_tokenize` এখন thin alias; `wa_brain.scrub`-ও `pseudonymize`-এর wrapper।
- **P1 — একটিমাত্র provider detector:** `ai_hub.detect()` এখন `ai_providers.detect()`-এর delegate (আগে prefix-ডুপ্লিকেট ছিল)।
- **P1 — রাউটিংয়ে measured rank-ই প্রধান:** plan-এর স্থির তালিকা এখন শুধু কখনো-চালানো-হয়নি মডেলের cold-start seed; প্রমাণিত (সফলতা/গতি মাপা) মডেল plan-পছন্দকে হারায়। free-before-paid সবসময় বজায়; per-task pin আগের মতোই সবার ওপরে। rollback: `task_ai_routing` সুইচ বন্ধ করলেই plan-seed থামে।
- **P1 — Soniox/Sarvam চাবির উপস্থিতি:** status endpoint এখন `stt_keys` (শুধু আছে/নেই, চাবি নয়) দেয়; সুইচ ON কিন্তু চাবি না থাকলে অ্যাপের নোটে "চাবি দেওয়া হয়নি, তাই এখনো চালু নয়" দেখায়।
- **P1 — `ai_gemini` legacy surface:** `answer/generate_json/generate_text/is_available/save_key/verify_key/update_options` DEPRECATED চিহ্নিত (কোড অক্ষত, কোনো production caller নেই) — একমাত্র কার্যকর পথ `ai_hub.run()`; moduleটি hub-এর Gemini transport+config library হিসেবে থাকে।
- **P2 — নতুন ফ্রি AI সংযোগ (registry + অ্যাপ গাইড + কী-ঘর, চাবি খালি থাকলে নিজে বাদ পড়ে):** Z.AI GLM (glm-4.7-flash + ছবি-বোঝা glm-4.6v-flash; vision order-এ Gemini-র পরে), LLM7.io, SiliconFlow, OVH AI Endpoints, OpenCode Zen। Kilo Gateway চাইলে অ্যাপের "অন্য (custom)" দিয়ে আজই যোগ করা যায়।
- **P2 — Cloudflare Whisper STT:** বিদ্যমান Cloudflare hub-সংযোগ দিয়েই তৃতীয় ফ্রি ভয়েস→লেখা পথ (`stt_order`: Groq Whisper → Cloudflare Whisper → Gemini audio)। নতুন চাবি লাগে না।

**পরে রাখা হয়েছে (কারণসহ):**
- ২টি memory store এক করা (memory.py + memory_crm) — সংরক্ষিত প্রোফাইল ডেটার shape বদলাতে হয়; ডেটা-ঝুঁকি এড়াতে আলাদা সতর্ক রাউন্ডে।
- style_engine-এর `gate()` deliver()-এ wiring — আচরণ-বদল; আলাদা সিদ্ধান্ত দরকার। clone-DNA (declared) + style_engine (measured/filter) একই সিস্টেমের দুই স্তর হিসেবে অডিটে নথিভুক্ত।
- dialect.profile_for() reply-language-এ wiring — আচরণ-বদল, আলাদা রাউন্ডে।
- ৩টি transcription caller-এর shared helper (§4.4 refactor) — Cloudflare engine `stt.transcribe`-এর ভেতরেই যোগ হয়েছে বলে সব caller এমনিতেই পায়; বড় refactor অপ্রয়োজনীয় ঝুঁকি।
- `_VISION` নাম-ভিত্তিক regex-এর বদলে probe-verified flag — regex-এ GLM-V যোগ করা হয়েছে; পূর্ণ বদল আলাদা রাউন্ডে।
- llama.rn/ML-Kit build residue পরিষ্কার — মালিকের নিশ্চিতকরণ ছাড়া build ছোঁয়া হয়নি (অডিট P3 শর্ত)।

## যাচাই (AI-স্তর উন্নয়ন পর্ব শেষে)

- pytest: **579 passed, 0 failed** (559 baseline + ২০টি নতুন টেস্ট: check() regression, routing measured-vs-plan, unified masking, নতুন provider registry, Cloudflare Whisper)।
- `npx tsc --noEmit`: ০ ত্রুটি। eslint (বদলানো অ্যাপ ফাইল): পরিষ্কার।
- কোনো SQL চালানো হয়নি, কোনো স্কিমা বদল হয়নি। কোনো ফিচার বাদ দেওয়া হয়নি।

## পূর্ণাঙ্গ অডিট-ফিক্স পর্ব (২০২৬-১২-০৬, FINAL_FULL_AUDIT-এর বাকি সব finding)

অডিট: `~/workspace/sumon_va_audit/FINAL_FULL_AUDIT_2026-12-06.md` (commit `9dcf9a9`)। AI-স্তরের আইটেম আগের পর্বে শেষ (ওপরে); এই পর্বে বাকি সব। নিয়ম একই: কোনো ফিচার/backend ভাঙা হয়নি, কিছু মোছা হয়নি — মরা জিনিসে সতর্কতা-নোট/আলাদা চিহ্ন, জীবিত কোডে শুধু যোগ/গোছানো। মালিকের নির্দেশে এই রাউন্ডে **কোনো APK build হয়নি** — যাচাই শুধু টেস্ট/স্ট্যাটিক চেকে।

**শেষ:**
- **F1 — error এখন বাংলায়:** FastAPI-র নিজস্ব ইংরেজি detail ("Not Found", "Method Not Allowed") আর মালিকের পর্দায় যাবে না; `src/va/errors.ts`-এ একটাই mapping (সার্ভারের নিজের বাংলা detail আগের মতোই হুবহু আসবে)। emulator-এর "Not Found" রহস্যের এটাই সমাধান।
- **F2 — ইনবক্সে FlatList:** rows এখন windowed rendering (আগে জমা সব row একসঙ্গে আঁকা হতো)। একই ContactRow, একই 30/page পেজিং; শেষে পৌঁছালে পরের পেজ নিজে আসে, "আরও দেখান" বোতামও আছে। `Page`-এ যোগ হয়েছে ঐচ্ছিক `scroll={false}` (default আগের মতোই — অন্য কোনো পর্দা বদলায়নি)। ⚠️ আসল ফোনে একবার scroll/pull-refresh দেখে নেওয়া বাকি (পরের build রাউন্ডে)।
- **F3 — overview-র একটাই cache:** আগে home (20s), health (15s), header (30s), tasks (30s) আলাদা key-তে একই `/admin/wa/overview` বারবার ডাকত; এখন সবাই একই `'overview'` key + api-cache TTL 20s — একটাই fetch ভাগাভাগি হয়।
- **F4 — পুরনো লেখা ঠিক:** WhatsApp module-এর hint থেকে মুছে যাওয়া Cloud API-র ("Business WhatsApp (API)") উল্লেখ সরানো — এখন নোটিফিকেশন + coexistence-ই লেখা।
- **F5 — অ্যাপের প্রথম টেস্ট:** `npm test` (jest) চালু; ৩ suite, ১১ টেস্ট — error mapping (F1), বাংলা digit/placeholder helper, আর menu integrity (প্রতিটা menu href-এর আসল route ফাইল আছে কিনা + প্রতিটা module ঠিকঠাক কিনা)।
- **K2 — `SYSTEM_ALERT_WINDOW` সরানো:** va-bridge manifest থেকে (কোথাও overlay ব্যবহার নেই — grep-প্রমাণিত)। ⚠️ অডিটের শর্তমতো full build + emulator smoke দিয়ে চূড়ান্ত যাচাই পরের build রাউন্ডে বাধ্যতামূলক।
- **K3 — microphone-এর মিথ্যা সতর্কতা শেষ:** RECORD_AUDIO কোনো manifest-এ declared নয়, কোনো recorder-ও নেই (voice input RecognizerIntent দিয়ে) — Kotlin `getStatus()` থেকে অসম্ভব entry-টি সরানো হলো (অ্যাপের দিকের entry আগেই সরানো ছিল, `src/va/permissions.ts`-এ নোটসহ)। declared করার বদলে সরানোই বেছে নেওয়া হয়েছে: অব্যবহৃত সংবেদনশীল permission ঘোষণা করাটাই K2-জাতীয় সমস্যা।
- **K5 — SMS guard একটাই:** JS-এর `sendDirectSms` পথ এখন PollService-র server-command পথের একই `PollService.smsGuard` দিয়ে যায় (নম্বর যাচাই + ঘণ্টায় ৩০, একই shared ledger-এ গণনা)।
- **S1 — unmounted router ফাঁদে সতর্কতা:** `routes/auth.py` ও `routes/passkeys.py`-র মাথায় বড় সতর্কতা (live নয়; কিন্তু auth.py-র lockout helper live `inbox.py` ব্যবহার করে — মোছা/নড়ানো যাবে না)। নতুন টেস্ট (`test_unmounted_routers.py`): helper-গুলো সত্যিই কাজ করে (৫ বার ব্যর্থ → lock, clear → খোলা) + route table-এ ওই দুটো router নেই, live route আছে — প্রমাণিত।
- **S2 — ghost মডেলে quarantine-নোট:** `models/models.py` ও `models/customer.py`-র মাথায় live/inert/ghost তালিকা (live: AdminUser, Setting, ActivityLog, Notification, EmailTemplate, SystemEvent, Passkey; বাকি ~৩৫টি ABO দোকানের ghost — টেবিলই নেই)। কোনো মডেল মোছা/সরানো হয়নি।
- **S3 — মরা সেটিংস চিহ্নিত:** `core/config.py`-তে BKASH/NAGAD/SSLCOMMERZ/SMS_API/GA4/VAPID/CLOUDINARY/GITHUB_ACTIONS_TOKEN-এর ওপর "inherited & unused" নোট (কিছু মোছা হয়নি)।
- **S4 — `wa_custom_roles` superseded:** `manual_sql/0004`-এর মাথায় নোট — roles-এর একমাত্র বাড়ি এখন config JSON (`wa_config.custom_roles`); টেবিল inert।
- **S5 — schema_guard-এর ভুল রেফারেন্স ঠিক:** comment/log থেকে অন্য repo-র migration নম্বর (0041/0050/0055, `backend/manual_sql/...`) সরিয়ে সত্য লেখা — statements এই ফাইলেই inline, self-contained।
- **S6 — run_cron-এর যমজ block এক helper-এ:** `_expire_status_if_due()` এখন দুই scope-ই ব্যবহার করে (আগে একই নিয়ম দুইবার লেখা ছিল)। আচরণ হুবহু একই — নতুন টেস্ট (`test_cron_status_expiry.py`) দুই scope-এর expiry, not-due ও disabled ক্ষেত্রসহ প্রমাণ করে; পুরনো সব টেস্ট সবুজ।
- **S7 — ABO চার মডিউলে cross-reference:** `abo_client`, `abo_store_sync`, `integration`, `integrations_abo` — প্রতিটার docstring-এ "কোনটা কোন কাজ" এক লাইন।
- **S8 — cron token নোট:** `inbox.py`-র channels endpoint-এ comment — e-mail cron URL-এর token `SECRET_KEY` থেকে derived; SECRET_KEY বদলালে সব cron URL নীরবে অকেজো, নতুন URL আবার কপি করতে হয়।
- **S9 — imap_mail-এর প্রথম টেস্ট:** `test_imap_mail.py` — সাধারণ মেইল, বাংলা encoded-word subject, attachment-সহ multipart, HTML-only, ভাঙা MIME (raise করে না), snippet cap।
- **C3 — "audit" নামের তিন ব্যবস্থা (নথি):** (১) `activity_logs` — live, `wa_assistant._audit` লেখে; (২) `assistant_action_logs` — মডেল আছে, এই DB-তে টেবিল নেই, `admin_safety`-র guard একটি অস্তিত্বহীন route pattern পাহারা দেয় (inherited, inert — guard-এর docstring-এ এখন তা লেখা); (৩) master-plan HMAC AuditChain — live, settings-এ। আসল audit trail বলতে (১) ও (৩)।
- **D2 — CI চালু:** `.github/workflows/ci.yml` — push/PR-এ server pytest + app tsc + eslint + jest। সঙ্গে একটি আসল বাধা দূর হয়েছে: vendored `.claude/**` টুলিং lint-এ ধরা পড়ে `npm run lint` fresh clone-এও fail করত — এখন eslint ignore-এ, ফলে `eslint .` পুরো repo-তে পরিষ্কার।
- **D3 — render.yaml repo-তে:** dashboard-এর নথিভুক্ত settings হুবহু (rootDir `server`, build, start `--workers 1` স্পষ্ট করে, health `/health`)। ⚠️ live service dashboard-থেকে তৈরি — মালিক Blueprint হিসেবে connect না করা পর্যন্ত এই ফাইল কিছু বদলায় না; প্রয়োগের আগে dashboard-এর মান মিলিয়ে নিতে হবে।
- **D4 — docs drift-এ stamp:** `docs/HANDOFF.md` ও `docs/REMAINING_WORK.md`-এর মাথায় "ঐতিহাসিক — বর্তমান অবস্থা নয়" stamp; বর্তমান সত্যের একটাই জায়গা এই ফাইল (test count-সহ)। পুরনো docs-এর ভেতরের ঐতিহাসিক সংখ্যাগুলো ইতিহাস হিসেবেই থাকল — বদলে দিলে ইতিহাস মিথ্যা হতো।
- **D1 — ব্যাকআপ (কোডের অংশ শেষ, সিদ্ধান্ত মালিকের):** `server/scripts/backup_db.py` (pg_dump → gzip, ১৪ দিন retention, ব্যর্থতায় অর্ধেক ফাইল নয়) + `docs/BACKUP.md` (restore পদ্ধতিসহ)। **মালিকের বাকি কাজ:** daily স্বয়ংক্রিয় ব্যাকআপ চালু করবেন কিনা সিদ্ধান্ত; রাজি হলে workflow + GitHub-এ `DATABASE_URL` secret (মালিক নিজে বসাবেন) — আগের workflow মালিকের নির্দেশে মোছা হয়েছিল বলে এই রাউন্ডে ফেরত আনা হয়নি।

**পরে রাখা হয়েছে (কারণসহ):**
- **K1 — Kotlin parsing-এর JVM টেস্ট:** pure parsing অংশ service class থেকে আলাদা করা (ধাপ ১) ছাড়া টেস্ট লেখা যায় না; এই VM-তে Android SDK নেই আর এই রাউন্ডে build নিষেধ ছিল — অযাচাইকৃত refactor অ্যাপের "চোখে" ঝুঁকি। পরের build রাউন্ডে: প্রথমে extraction (আচরণ হুবহু), build যাচাই, তারপর fixture টেস্ট। (CI workflow তৈরি — SDK-ওয়ালা runnerে ওই টেস্ট ভবিষ্যতে সেখানেই চলবে।)
- **S1/S2 পূর্ণ cleanup (ধাপ ২):** lockout helper `core/`-তে সরানো ও ghost মডেল `models/legacy_abo.py`-তে আলাদা করা — import graph ছোঁয়া medium-risk কাজ; এই রাউন্ডে সতর্কতা-নোটই অডিটের P0 ধাপ ছিল। আলাদা, টেস্ট-ঘেরা রাউন্ডে হবে।
- **C4 — health-এর দুই ভাষা এক করা:** নকশা-সিদ্ধান্ত (app health-ই মালিকের মুখ; server `service_health` শুধু cron/DB অংশে) — আচরণ-বদল, আলাদা রাউন্ডে।
- **C5 — app↔server version guard:** server build overview/health-এ দেওয়া + অ্যাপে "সার্ভার আপডেট বাকি" বার্তা — F1 দিয়ে লক্ষণটা (কাঁচা "Not Found") এখন বাংলায় আসে; পূর্ণ guard-টা আলাদা ছোট রাউন্ডে।

## যাচাই (পূর্ণাঙ্গ অডিট-ফিক্স পর্ব শেষে)

- pytest: **591 passed, 0 failed** (579 baseline + ১২টি নতুন: S1 ×৩, S9 ×৬, S6 ×৩)।
- jest: **3 suites, 11 passed, 0 failed** (নতুন — F5)।
- `npx tsc --noEmit`: ০ ত্রুটি। `npx eslint .`: পুরো repo-তে পরিষ্কার (০ error, ০ warning)।
- কোনো SQL চালানো হয়নি, কোনো স্কিমা বদল হয়নি, কোনো APK build হয়নি (মালিকের নির্দেশ)। কোনো ফিচার বাদ দেওয়া হয়নি।
- Kotlin/manifest বদল (K2/K3/K5) এই VM-তে compile-যাচাই সম্ভব নয় — পরের build রাউন্ডে যাচাই বাধ্যতামূলক (K2-র ক্ষেত্রে অডিটের শর্তও তাই)।


> **Owner decision (2026-12-06, later the same day):** the CI workflow (D2) was NOT adopted — the owner does not want CI/CD on this repo. The workflow file was removed from the tree the same day; the rest of the D2 checks (pytest/tsc/eslint/jest) continue to be run manually each round, as before.
