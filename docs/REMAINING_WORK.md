
## 2026-12-18 real-phone pass (e38d90a + next commit)
Done: swipe 'done' pane hidden till pulled (inbox, tasks); 4 tiles per row; helper page titles; plain words on alerts/shop/tasks/F0/people/AI/permissions; fake alert demos removed; shop order lines plain; map codes not used as place names; Telegram switches explain each other; Vivo battery+autostart buttons open this app's battery page (Funtouch 15: Vivo's own page needs a Vivo-only permission); assetlinks get_login_creds; reply reason group names in Bangla.
Checked on phone: settings switch saves+reloads, keyboard lifts boxes (Android 15), GPS place works, all helper pages open.
Auto-reply rules checked (explain_mode): business/new number = auto; family/personal = draft (auto only with family_ai); per-person draft; Telegram off = nothing; phone in hand = draft; spam = no reply.
STILL TO DO:
1. DONE: deployed 04a980b; fingerprint sign-in works on the phone (50152 fixed by get_login_creds).
2. DONE: main switch ON (owner OK 2026-12-18); family auto-reply is ON too (family_ai).
3. On phone after the new build: F0 photo/receipt reading, on-phone AI self-test (ondevice), "all permissions at once" walk-through, alarm test button.
4. Optional polish: BackupCard/SmsHistoryCard old look; digest server text emoji (☀️) and "মেয়াদোত্তীর্ণ"; vivo-setup ✓ in titles.

## 2026-12-18 night (v2.0.0)
Tested OK on phone: alarm (heads-up + buttons), on-phone AI (Gemma 1B answered in 6 s offline), folds, fingerprint sign-in, main switch ON.
NOT done (fixed next): people page folds, backup + old SMS new look, alerts P1/P4 & ✅/⏸ cleanup, vivo-setup ✓ cleanup.

## 2026-12-18 late night (v2.0.0)
Done & built + installed on real phone (10EDAX04RL0002X):
- People page (`routes/profile.tsx`): folds added to My details, About (starts open), Notes, What the assistant learned, and all 6 "How the assistant talks" sections.
- Backup & old SMS (`src/va/BackupCard.tsx`, `src/va/SmsHistoryCard.tsx`): redesigned with the new Kit look (matching Settings).
- Alerts list (`routes/alerts.tsx`): replaced P1–P4 codes with plain Bangla/English words (জরুরি/গুরুত্বপূর্ণ/অপেক্ষমাণ/খবর) and stripped old ✅/⏸ and P1–P5 from stored alert texts on display.
- Vivo setup (`routes/vivo-setup.tsx`): removed ✓ from step titles/badge and used clean icons.
- Typecheck (`tsc --noEmit`) passed and release APK (`app-release.apk`) built and installed on the connected phone.
STILL TO TEST ON PHONE:
- F0 photo/receipt reading test (`/sdcard/Pictures/receipt_test.png`) + visual check of the updated pages (waiting for phone app-lock unlock).
- Real WhatsApp auto-reply test (needs an outside message).
