# সুমন VA — অগ্রগতির খাতা (Progress Ledger)

> **এই খাতাই একমাত্র সত্যের উৎস:** কী হয়েছে, কী বাকি, কেন — প্রমাণসহ।
> প্রমাণ ছাড়া কোনো কিছু "১০০% হয়ে গেছে" লেখা যাবে না। প্রমাণ না থাকলে লেখা হবে
> "পরীক্ষা বাকি / অপ্রমাণিত"।
>
> **গোপন তথ্য নিষেধ:** API চাবি, পাসওয়ার্ড, ABO গোপন URL, OTP/PIN বা কারো
> ব্যক্তিগত পুরো লেখা এই খাতায়, chat-এ বা GitHub-এ কখনো লেখা যাবে না।
> শুধু অবস্থা লেখা যাবে (যেমন: "চাবি বসানো বাকি"), মান নয়।

শেষ হালনাগাদ: ২০২৬-১২-১০ (Asia/Dhaka)

---

## ১. ভিত্তি (Base)

| বিষয় | মান |
|---|---|
| Canonical পরিকল্পনা | `Sumon_VA_UNIFIED_FINAL_PLAN_AND_IMPLEMENTATION_BN.md` (১০ ডিসেম্বর ২০২৬) — একমাত্র canonical ফাইল; আগের পরিকল্পনা/গবেষণার সঙ্গে দ্বন্দ্ব হলে এটাই চূড়ান্ত |
| কাজের branch | `safe/unified-20261210` (main সরাসরি বদলানো হয় না) |
| Base commit | `c2d308c` — docs(handoff): M-007 production-ready plan for tomorrow |
| অগ্রগতির হিসাবের উৎস | `Sumon_VA_SAFE_IMPLEMENTATION_PROGRESS_BN.md` (২০২৬-১২-১০ ০৪:০৮ Asia/Dhaka) |
| SQL নিয়ম | Owner-run: SQL লিখে দেওয়া হয়, **মালিক নিজে চালান**। Agent schema change চালায় না |
| Calling | **Frozen (যেমন আছে তেমনই)** — নতুন SIP/provider/খরচ এখন নয়; কোনো phase calling-এর ওপর আটকে থাকবে না; calling এই খাতার শতাংশের হিসাবে ধরা হয় না |
| M-007 receipt | **Ack বাকি (pending)** — `agent-handoff/03_RECEIPTS.md`-তে M-007 শুধু "পাঠানো হয়েছে (`REPLY_SENT`), প্রাপ্তির অপেক্ষা"; Antigravity-র প্রাপ্তি-স্বীকার (ack) এখনো আসেনি |

---

## ২. প্রমাণের স্তর (Proof tiers)

শতাংশ বাড়াতে হলে নিচের স্তর অনুযায়ী প্রমাণ লাগবে। উপরের স্তরের প্রমাণ ছাড়া
নিচের স্তরের দাবি "হয়ে গেছে" ধরা হবে না।

| স্তর | মানে | উদাহরণ |
|---|---|---|
| **T0 — দাবি** | শুধু বলা হয়েছে, যাচাই হয়নি | অন্য agent-এর রিপোর্টে "হয়ে গেছে" (নিজে যাচাই ছাড়া) |
| **T1 — Code/static** | Code লেখা আছে, পড়ে যাচাই করা | ফাইল আছে, typecheck/lint পরিষ্কার |
| **T2 — Automated test** | Test suite পাস | pytest / jest পাসের সংখ্যা |
| **T3 — Simulation/shadow** | নকল পরিস্থিতি বা shadow mode-এ পরীক্ষা (আসল পাঠানো নয়) | Brain scenario, local LLM shadow তুলনা |
| **T4 — আসল ফোন/live** | আসল ফোনে বা live নম্বরে পরীক্ষা | আসল মেসেজ পাঠিয়ে উত্তর দেখা, demo মিল ফোনে দেখা |
| **T5 — Soak/মালিক-গৃহীত** | লম্বা সময় চলা প্রমাণিত বা মালিক নিজে দেখে গ্রহণ করেছেন | ২–৩ দিন অ্যাপ না খুলে চলা, মালিকের স্পষ্ট অনুমোদন |

**নিয়ম:**

- কোনো phase "সম্পন্ন" বলতে হলে অন্তত T2 + সংশ্লিষ্ট T3/T4 প্রমাণ লাগবে।
- T0/T1 দিয়ে শতাংশ অর্ধেকের বেশি তোলা যাবে না।
- প্রমাণ আংশিক হলে শতাংশও আংশিক — যেমন demo মিল ৯১–৯২%, ১০০% নয়।

---

## ৩. অবস্থার শব্দভাণ্ডার (Status vocabulary)

খাতায় শুধু এই শব্দগুলোই ব্যবহার হবে, যাতে সব agent একই মানে বোঝে।

| অবস্থা | মানে |
|---|---|
| `NOT_STARTED` | শুরু হয়নি |
| `IN_PROGRESS` | কাজ চলছে |
| `SHADOW` | কাজ করে/উত্তর বানায় কিন্তু পাঠায় না; ফল খাতায় তুলনা হয় |
| `SWITCH_OFF` | Code আছে, default বন্ধ (feature বাদ নয়, switch-এর আড়ালে) |
| `BLOCKED_OWNER` | মালিকের কাজ ছাড়া এগোনো যাবে না (চাবি, SQL, অনুমোদন) |
| `BLOCKED_PHONE` | আসল ফোনে পরীক্ষা ছাড়া প্রমাণ হবে না |
| `DONE_UNPROVEN` | Code শেষ, কিন্তু T3/T4 প্রমাণ বাকি — "হয়ে গেছে" বলা যাবে না |
| `DONE_PROVEN` | নির্ধারিত proof tier পর্যন্ত প্রমাণিত |
| `FROZEN` | সিদ্ধান্ত অনুযায়ী যেমন আছে তেমনই (যেমন calling) |
| `PENDING_ACK` | পাঠানো হয়েছে, প্রাপ্তি-স্বীকার বাকি (যেমন M-007) |

---

## ৪. Phase-এর ওজন (Phase weights)

সার্বিক শতাংশ = প্রতিটি phase-এর (ওজন × phase-এর প্রমাণভিত্তিক অগ্রগতি) যোগফল।
ওজন canonical পরিকল্পনার গুরুত্ব অনুযায়ী (WhatsApp ≈ ৯০% আসল কাজ, তাই Phase 3 সবচেয়ে ভারী)।
Calling frozen বলে ওজনের বাইরে।

| Phase | কাজ | ওজন |
|---|---|---:|
| 0 | সত্য এক করা ও সুরক্ষা বসানো | ৫% |
| 1 | জট কমানো ও UI final (demo অনুযায়ী) | ১০% |
| 2 | Always-online (server-first) ও one-tap voice | ১০% |
| 3 | WhatsApp মূল পথ শক্ত করা | ২৫% |
| 4 | একটাই সিদ্ধান্তের পথ, খাতা ও শেখা | ১৫% |
| 5 | Cloud AI নির্ভরযোগ্য করা (quota/self-healing) | ৮% |
| 6 | Local LLM (offline-memory থেকে, shadow প্রমাণে) | ১০% |
| 7 | এক পর্দায় সত্য, সকালের সারাংশ, alarm নিয়ম | ৫% |
| 8 | Email ধাপে ধাপে (8a → 8b → 8c) | ৫% |
| 9 | অন্যান্য মাধ্যম একটা একটা করে | ৩% |
| 10 | স্থিরতা পরীক্ষা (soak) ও final হিসাব | ৪% |
| | **মোট** | **১০০%** |

---

## ৫. Baseline — সৎ শতাংশ (২০২৬-১২-১০)

দুটি হিসাব আলাদা রাখা হয়েছে, গুলিয়ে ফেলা যাবে না:

### ৫.১ এই নিরাপদ implementation run-এর অগ্রগতি: ৩০%

উৎস: `Sumon_VA_SAFE_IMPLEMENTATION_PROGRESS_BN.md` (০৪:০৮ Asia/Dhaka)।
Isolated branch ও rollback ভিত্তি ১০০%, baseline server test ১০০% (pytest 718 passed),
বাকি audit/implementation চলমান, final test/diff/push সিদ্ধান্ত ০% (parent যাচাই করবে)।
এটি **এই run-এর** অগ্রগতি, পুরো পণ্যের নয়।

### ৫.২ পণ্যের baseline (phase অনুযায়ী, প্রমাণ-সীমিত অনুমান)

নিচের শতাংশ canonical পরিকল্পনার "বর্তমান অবস্থা — সৎ ছবি" ও প্রমাণ register (§৮)
থেকে নেওয়া **রক্ষণশীল অনুমান**; T3/T4 প্রমাণ এলে তবেই বাড়বে।

| Phase | Baseline | অবস্থা | প্রমাণ / কেন এর বেশি নয় |
|---|---:|---|---|
| 0 | ২৫% | `IN_PROGRESS` | Base/branch/test জানা; GitHub=Render=ফোন build মিল, ৬ চাবির smoke, DB backup যাচাই বাকি |
| 1 | ৬০% | `DONE_UNPROVEN` | Demo মিল ~৯১–৯২% (A-003, T0/T4 আংশিক); ১০০% দাবি করা যাবে না, সব পর্দা ফোনে মেলানো বাকি |
| 2 | ৩০% | `BLOCKED_PHONE` | Server-first/one-tap নকশা আছে; reboot/kill/battery ফোন-পরীক্ষা বাকি |
| 3 | ৫৫% | `IN_PROGRESS` | Coexistence live চলছে; BSUID/dedup/media-সংরক্ষণ/voice-মেলানো অসম্পূর্ণ, SQL 0005 চালানো হয়নি |
| 4 | ৩৫% | `IN_PROGRESS` | Brain আছে; একটাই সিদ্ধান্ত-পথ ও append-only ledger এখনো প্রমাণিত নয় |
| 5 | ২০% | `BLOCKED_OWNER` | Provider registry আছে; **৬টি নতুন চাবি অ্যাপে বসানো/পরীক্ষা হয়নি — AI live reply অপ্রমাণিত (০% প্রমাণিত)** |
| 6 | ১০% | `SWITCH_OFF` | Local model অন্য অ্যাপে চলছে (Qwen2.5-1.5B); Sumon VA-তে shadow প্রমাণ নেই, বাংলা উত্তরের মান অপ্রমাণিত |
| 7 | ৩০% | `IN_PROGRESS` | সারাংশ/alarm আংশিক; alarm হিসাব সংখ্যায় মাপা বাকি |
| 8 | ২৫% | `IN_PROGRESS` | Email পড়া হয়; **উত্তর পাঠানোর পথ নেই** (A-002) |
| 9 | ১০% | `SWITCH_OFF` | অন্য অ্যাপে auto-send কার্যত শুধু WhatsApp; বাকি record-only/বন্ধ |
| 10 | ০% | `NOT_STARTED` | ২–৩ দিন soak, backup restore test — কিছুই প্রমাণিত নয় |

ওজন দিয়ে হিসাব করলে পণ্যের baseline ≈ **৩৫%** (অনুমান, ±; প্রমাণ বাড়লে বদলাবে)।
Calling এই হিসাবে নেই (`FROZEN`)।

**অপ্রমাণিত — দাবি করা যাবে না:** demo ১০০% মিল; AI live reply; ২–৩ দিন না খুলে চলা;
voice/call/soak test; email উত্তর পাঠানো; অন্য অ্যাপে auto-send; local model-এর উত্তরের মান।

---

## ৬. মালিকের ও ফোনের বাকি কাজ (Owner / phone pending)

| # | কাজ | অবস্থা | কার হাতে |
|---|---|---|---|
| ১ | ৬টি নতুন free AI চাবি অ্যাপের AI সংযোগ পর্দায় বসিয়ে একটা একটা পরীক্ষা (মান chat-এ নয়) | `BLOCKED_OWNER` | মালিক (ফোন) |
| ২ | SQL `server/manual_sql/0005_unified_safety.sql` পড়ে সিদ্ধান্ত: backup যাচাই করে নিজে চালানো বা না চালানো | `BLOCKED_OWNER` | মালিক (Supabase) |
| ৩ | ABO সংযোগ: অ্যাপের ABO কার্ড থেকে গোপন URL কপি করে ABO-তে বসানো + পরীক্ষা (URL শুধু অ্যাপের ভেতরে) | `BLOCKED_OWNER` | মালিক (ফোন) |
| ৪ | Vivo ফোনে background/battery/autostart/recents-lock setting একবার ঠিক রাখা | `BLOCKED_PHONE` | মালিক (ফোন) |
| ৫ | ফোনে demo মিল দেখে মত দেওয়া; পরীক্ষার মেসেজ (text/voice/ছবি/ভিডিও/লিংক/ডকুমেন্ট) পাঠানো | `BLOCKED_PHONE` | মালিক (ফোন) |
| ৬ | প্রতি ১০–১২ দিনে WhatsApp Business অ্যাপ খুলে সংযোগ দেখা | চলমান দায়িত্ব | মালিক (ফোন) |
| ৭ | Telegram কার্ডে ✅/🗑, গুরুত্বপূর্ণ email খসড়া অনুমোদন, ভুল হলে সংশোধন | চলমান দায়িত্ব | মালিক |
| ৮ | DB backup রাখার জায়গা ঠিক করা; backup/restore test-এ সাহায্য | `BLOCKED_OWNER` | মালিক |
| ৯ | Group ও WhatsApp call নিজে দেখা (server এগুলো সামলাতে পারে না) | সীমা মেনে চলমান | মালিক |
| ১০ | M-007-এর ack ও পরবর্তী রিপোর্ট | `PENDING_ACK` | Antigravity (PC) |

---

## ৭. Rollback register

ব্যর্থ হলে আগের ভালো অবস্থায় ফেরার পথ আগে থেকে লেখা থাকবে।

| ID | অংশ | Rollback পথ | কখন | তথ্য-ক্ষতি |
|---|---|---|---|---|
| R-01 | এই branch-এর সব code | Branch ফেলে base `c2d308c`-তে ফেরা; main অপরিবর্তিত | Test ভাঙলে / মালিক না চাইলে | নেই (main ছোঁয়া হয়নি) |
| R-02 | SQL 0005 (BSUID + ৪টি নতুন table) | `server/manual_sql/0005_unified_safety_ROLLBACK.sql` — **মালিক নিজে, আগে export/backup** | SQL চালানোর পর সমস্যা হলে | **হ্যাঁ — নতুন table-এর সব row ও BSUID মান স্থায়ীভাবে মুছবে** |
| R-03 | WhatsApp auto-reply | Master switch বন্ধ (বন্ধ থাকলে আটকে থাকা মেসেজও যাবে না) | ভুল উত্তর / সন্দেহ হলে | নেই |
| R-04 | Brain-এর নতুন আচরণ | Draft-only অবস্থায় ফেরা; দ্বিতীয় brain shadow/switch-এ | Scenario test ব্যর্থ হলে | নেই |
| R-05 | Local LLM | Local বন্ধ করে পুরোপুরি cloud-এ ফেরা; model ফাইল মোছা যাবে | Shadow pass না হলে / তাপ-ব্যাটারি সমস্যা | নেই |
| R-06 | Email | শুধু-পড়া অবস্থায় ফেরা | ভুল খসড়া/পাঠানোর ঝুঁকি হলে | নেই |
| R-07 | অন্য মাধ্যম | প্রতিটা মাধ্যম আলাদা করে বন্ধ | ভুল ব্যক্তিকে উত্তর গেলে | নেই |
| R-08 | ফোনের build | আগের build ফোনে ফেরত; Git-এ আগের commit | UI ভাঙলে | নেই |
| R-09 | Calling | প্রযোজ্য নয় — `FROZEN`, যেমন আছে তেমনই | — | — |

---

## ৮. Proof register

| ID | দাবি | স্তর | প্রমাণ | অবস্থা |
|---|---|---|---|---|
| P-01 | Baseline server test পাস | T2 | pytest 718 passed (base `c2d308c`) | `DONE_PROVEN` |
| P-02 | Demo মিল | T4 আংশিক | A-003 রিপোর্টে ~৯১–৯২% (আগের ৯৫% দাবি A-002-তে ৮২–৮৫%-এ সংশোধিত) | `DONE_UNPROVEN` — ১০০% নয় |
| P-03 | Brain cross-check | T3 আংশিক | A-004: ১৪টি simulation, মাত্র ৬টি ফোন-পর্দা পুনঃযাচাই; phishing-link ফাঁক ধরা ও fix | `DONE_UNPROVEN` |
| P-04 | AI live reply | — | ৬ চাবি বসানো হয়নি (মালিক নিজে নিশ্চিত) | অপ্রমাণিত, দাবি নিষেধ |
| P-05 | SQL 0005 কার্যকর | — | ফাইল লেখা হয়েছে, **চালানো হয়নি** (owner-run) | `BLOCKED_OWNER` |
| P-06 | M-007 গৃহীত | — | Receipts-এ শুধু `REPLY_SENT` | `PENDING_ACK` |
| P-07 | ২–৩ দিন না খুলে চলা | — | Soak test হয়নি | `NOT_STARTED` |
| P-08 | ABO receiver live | T4 | Receiver deploy হয়েছে; ফোন থেকে URL বসানো ও পরীক্ষা বাকি | `BLOCKED_OWNER` |
| P-09 | Calling live (SIP) | — | সিদ্ধান্ত: frozen | `FROZEN` |

নতুন প্রমাণ এলে এই register-এ নতুন row যোগ হবে (তারিখসহ); পুরোনো row মুছে
শতাংশ বাড়ানো যাবে না — সংশোধন হলে কারণ লিখতে হবে।

---

## ৯. SQL 0005 — সারাংশ (owner-run, এখনো চালানো হয়নি)

- ফাইল: `server/manual_sql/0005_unified_safety.sql` +
  `server/manual_sql/0005_unified_safety_ROLLBACK.sql`
- কী যোগ হবে (additive, idempotent — বারবার চালালেও একই ফল):
  `wa_contacts`-এ BSUID/username কলাম ও index; নতুন table
  `va_webhook_events`, `va_ledger_entries`, `va_provider_quota_state`,
  `va_media_assets` — সবগুলোতে RLS চালু, কোনো policy নয় (শুধু server পড়তে/লিখতে পারবে)।
- **নাম-সংঘর্ষ যাচাই:** repo-তে আগে থেকেই `media_assets` নামে একটি ghost shop
  model আছে, তাই নতুন table-এর নাম `va_media_assets`; বাকি তিনটি `va_*` নাম ও
  BSUID কলাম repo-তে কোথাও নেই (audit-এ যাচাই করা)।
- **সীমা:** `wa_contacts.phone` এখনো `NOT NULL` — শুধু BSUID আছে, ফোন নম্বর নেই
  এমন contact এই SQL দিয়ে এখনো তৈরি করা যাবে না। সেটা বদলাতে হলে আলাদা
  সিদ্ধান্ত ও আলাদা SQL লাগবে।
- পুরোনো code এই কলাম/table পড়ে না, তাই SQL চালালেও বা না চালালেও বর্তমান
  অ্যাপ চলবে। চালানোর আগে backup, চালানোর পর ফাইলের শেষের commented
  verification query আলাদা করে চালিয়ে ফল এই খাতায় লিখতে হবে।

---

## ১০. খাতা হালনাগাদের নিয়ম

1. প্রতিটি হালনাগাদে তারিখ, কী বদলালো, প্রমাণের স্তর (T0–T5) লিখতে হবে।
2. শতাংশ শুধু প্রমাণ বাড়লে বাড়বে; কমলে কারণসহ কমবে (সৎ হিসাব)।
3. মালিক ভুলে গেলেও খাতা মনে রাখবে — বাকি কাজ ও মনে-করানোর সময় এখানেই থাকবে।
4. গোপন তথ্য বা ব্যক্তিগত পুরো লেখা কখনো নয় (§ শুরুর সতর্কতা)।
5. Calling `FROZEN` — মালিকের স্পষ্ট নতুন নির্দেশ ছাড়া এই অবস্থা বদলাবে না।
