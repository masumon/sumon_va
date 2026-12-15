-- 0006 — পরিচ্ছন্নতা (F-18): কোডে কোথাও ব্যবহার হয় না এমন ৪টি খালি টেবিল সরানো (0005-এ তৈরি)।
-- মালিকের সিদ্ধান্ত ৭-ক (২০২৬-১২-১৫)। মালিক নিজে Supabase SQL Editor-এ চালাবেন, একবারে একটা ধাপ।
-- কোনো টেবিলে একটি সারিও থাকলে ধাপ ২ নিজেই থেমে যাবে — কোনো তথ্য কখনো মুছবে না।
-- wa_custom_roles (0004) রাখা হলো: তাতে শুরুর ৪টি সারি থাকতে পারে, আর 0004 নিজেই বলে "রেকর্ড হিসেবে রাখা"।
-- ফেরানো: 0005_unified_safety.sql আবার চালালেই এই ৪টি টেবিল একই রূপে ফিরে আসে (IF NOT EXISTS, বারবার চালানো নিরাপদ)।

-- ── ধাপ ১ (শুধু দেখা, কিছু বদলায় না): প্রতিটি টেবিলে কয়টি সারি ──────────────────────────────
SELECT 'va_webhook_events' AS table_name, (SELECT count(*) FROM va_webhook_events) AS rows
UNION ALL SELECT 'va_ledger_entries', (SELECT count(*) FROM va_ledger_entries)
UNION ALL SELECT 'va_provider_quota_state', (SELECT count(*) FROM va_provider_quota_state)
UNION ALL SELECT 'va_media_assets', (SELECT count(*) FROM va_media_assets);
-- সব rows = 0 হলে তবেই ধাপ ২ চালাবেন। কোনোটিতে ০-এর বেশি থাকলে থামুন এবং ফলটা পাঠান।

-- ── ধাপ ২ (মোছা — শুধু সব খালি হলে; না হলে নিজেই ত্রুটি দিয়ে থামে) ────────────────────────
DO $$
DECLARE n bigint;
BEGIN
  SELECT (SELECT count(*) FROM va_webhook_events) + (SELECT count(*) FROM va_ledger_entries)
       + (SELECT count(*) FROM va_provider_quota_state) + (SELECT count(*) FROM va_media_assets) INTO n;
  IF n > 0 THEN
    RAISE EXCEPTION 'থামানো হলো: % টি সারি আছে — কিছুই মোছা হয়নি', n;
  END IF;
  DROP TABLE IF EXISTS va_webhook_events;
  DROP TABLE IF EXISTS va_ledger_entries;
  DROP TABLE IF EXISTS va_provider_quota_state;
  DROP TABLE IF EXISTS va_media_assets;
END $$;

-- ── ধাপ ৩ (যাচাই): ৪টির একটিও আর থাকবে না — ফল খালি হলে সফল ─────────────────────────────
SELECT table_name FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN ('va_webhook_events', 'va_ledger_entries', 'va_provider_quota_state', 'va_media_assets');
