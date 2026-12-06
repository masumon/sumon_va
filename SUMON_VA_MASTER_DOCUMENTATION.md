# SUMON VA — REMAINING WORK (একমাত্র সক্রিয় কাজের তালিকা)
**সর্বশেষ হালনাগাদ:** ৭ ডিসেম্বর, ২০২৬ (`main` = `cf45554`, `vivo V2317` ফোনে সর্বশেষ `arm64` APK ইনস্টল ও যাচাইকৃত)  
**নিয়ম:** যা ইতিমধ্যে সম্পন্ন ও যাচাই হয়ে গেছে, তা মুছে ফেলা হয়েছে। এই ফাইলে **শুধুমাত্র বাকি থাকা কাজগুলো** রাখা হলো।

---

## ১. মালিকের তাৎক্ষণিক অ্যাকশন (Owner Actions)

| # | বাকি কাজ | কেন প্রয়োজন | অবস্থা |
|---|---|---|---|
| ১ | **Render ড্যাশবোর্ডে Manual Deploy** | কমিট `cf45554` (Central Brain `/admin/wa/brain/*`, RBAC `wa.manage`, LiveKit SIP ফিক্স, AI Hub ফিক্স) লাইভ সার্ভারে চালু করতে। | `BLOCKED` (মালিকের অ্যাকশন) |
| ২ | **লাইভ AI কল সেটআপ (Brilliant 09638 + LiveKit)** | অ্যাপের **মাস্টার প্ল্যান → কল সেটিং** পাতায় `sip_server`, `sip_username`, `sip_password`, `livekit_url`, `livekit_api_key`, `livekit_api_secret` বসিয়ে **"লাইন যুক্ত করুন"** ও **"লাইভ কল চালু"** সুইচ অন করতে। | `BLOCKED` (তথ্য বাকি) |
| ৩ | **Mistral ও SambaNova AI কী যাচাই** | ফোনের **AI চাবি** পাতায় Mistral বন্ধ এবং SambaNova (`402`) পেমেন্ট চাচ্ছে; চাইলে নতুন ফ্রি কী বসান বা বন্ধ রাখুন (বাকি ৪টি ফ্রি AI চলছে)। | `NOT STARTED` |
| ৪ | **ABO অ্যাডমিন প্যানেলে Webhook URL বসানো** | মাস্টার প্ল্যানের **উন্নত সেটিংস → ABO সংযোগ** থেকে Webhook URL কপি করে ABO অ্যাডমিনে `ops_alert_webhook_url` ঘরে বসালে হট লিড ও অ্যালার্ট সরাসরি এই অ্যাপে আসবে। | `NOT STARTED` |

---

## ২. বাস্তব ফোনে ও দীর্ঘমেয়াদি যাচাই বাকি (Real-World Verification)

| # | বাকি পরীক্ষা | বিবরণ | অবস্থা |
|---|---|---|---|
| ১ | **৭–১০ দিন নিরবচ্ছিন্ন ব্যাকগ্রাউন্ড সোক টেস্ট** | অ্যাপ না খুলে ৭–১০ দিন `PollService` (`remoteMessaging` + `onTimeout` + `Watchdog`) ও `VaNotificationListener` নিরবচ্ছিন্ন চলে কি না এবং ব্যাটারি খরচ পর্যবেক্ষণ। | `NOT STARTED` |
| ২ | **ডিভাইস রিবুট রিকভারি টেস্ট** | ফোন রিস্টার্ট করার পর `BootReceiver` দিয়ে `PollService` ও `Watchdog` নিজে থেকে চালু হয় কি না যাচাই। | `NOT STARTED` |
| ৩ | **বাস্তব সিম কল ও ডুয়াল-সিম অডিও টেস্ট** | মাস্টার প্ল্যান থেকে সরাসরি সিম কল (`TelecomManager.placeCall`) এবং ২ মিনিটের বেশি কথা বলার পর `CallReceiver` কল লগে সময়কাল দেখায় কি না যাচাই। | `NOT STARTED` |
| ৪ | **ইন্টারনেট বিচ্ছিন্ন / অফলাইন ও রিকানেক্ট টেস্ট** | নেটওয়ার্ক বন্ধ অবস্থায় `Outbox` কিউ ও নেট ফেরার পর অটো-সিঙ্ক যাচাই। | `NOT STARTED` |
| ৫ | **ডাটাবেজ ব্যাকআপ ও রিস্টোর সিদ্ধান্ত** | `server/scripts/backup_db.py` তৈরি আছে; দৈনিক স্বয়ংক্রিয় ব্যাকআপ চালু করবেন কি না সিদ্ধান্ত এবং রিস্টোর টেস্ট। | `NOT STARTED` |

---

## ৩. ভবিষ্যৎ টেকনিক্যাল উন্নয়ন (Optional / Next Phase)

| # | কাজ | বিবরণ | অবস্থা |
|---|---|---|---|
| ১ | **UI/UX দ্বিতীয় ধাপ (Bottom Sheets + স্প্যাম ছাঁকনি)** | অবস্থা বদলানো ও চ্যাট ফিল্টারে ৫০% মডাল বটম শিট, এবং Facebook-এর `Friend suggestion`-এর মতো সিস্টেম নোটিফিকেশন ইনবক্স থেকে আলাদা করা। | `NOT STARTED` |
| ২ | **দুটি মেমরি স্টোর একীভূতকরণ** | `memory.py` ও `master_plan/memory_crm.py` সতর্কভাবে এক কাঠামোয় আনা (ডেটা ব্যাকআপ নিয়ে)। | `NOT STARTED` |
| ৩ | **পেইড/ঐচ্ছিক মডিউল (চাইলে চালু)** | `soniox_stt` / `sarvam_stt` (পেইড STT), `scheduled_outbound` (লাইভ কল চালুর পর), `mission_control` (ওয়েব সাবডোমেইন), `ui_agent` (Accessibility), `offline_llm` (LiteRT)। | `BLOCKED` (ঐচ্ছিক) |
| ৪ | **লিগ্যাসি কোড ক্লিনআপ (নিম্ন অগ্রাধিকার)** | `server/app/models/`-এ পুরোনো অব্যবহৃত ABO ghost মডেল আলাদা করা, `routes/auth.py` থেকে lockout helper `core/`-তে সরানো, `Presence.stop(ctx)` ও Kotlin JVM পার্সার টেস্ট। | `NOT STARTED` |

---

## ৪. প্রজেক্টে সুরক্ষিত কোর ফাইলসমূহ (অপরিবর্তিত)
- **অ্যাপ কোড:** `routes/`, `src/`, `modules/va-bridge/`, `android/`, `assets/`, `tools/`
- **সার্ভার কোড:** `server/` (`main` = `cf45554`, ১৩৪টি রুট, ৪৯/৪৯ কোর pytest পাস)
- **সর্বশেষ APK:** `dist/sumon-va-arm64.apk`
- **প্রজেক্ট নিয়ম ও ডিজাইন:** `CLAUDE.md`, `DESIGN.md`, `SUMON_VA_MASTER_DOCUMENTATION.md`
