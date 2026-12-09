-- ============================================================================
-- 0005_unified_safety_ROLLBACK.sql  --  OWNER-RUN ONLY / শুধু মালিক নিজে চালাবেন
-- ============================================================================
-- ⚠️⚠️  DESTRUCTIVE / ধ্বংসাত্মক — পড়ে, বুঝে, তারপরই চালাবেন  ⚠️⚠️
--
-- এই ফাইল 0005-এ তৈরি সবকিছু স্থায়ীভাবে মুছে ফেলবে:
--   * va_webhook_events, va_ledger_entries, va_provider_quota_state,
--     va_media_assets — এই ৪টি table-এর সব row চিরতরে যাবে
--     (webhook রেকর্ড, সিদ্ধান্তের খাতা, quota অবস্থা, media metadata)।
--   * wa_contacts-এর bsuid / wa_username কলাম ও তাতে থাকা সব মান যাবে
--     (BSUID পরিচয়ের যোগসূত্র হারাবে; contact/message/task নিজে থাকবে)।
--   * Media ফাইল নিজে মুছবে না, কিন্তু storage_ref হারালে ফাইল খুঁজে
--     পাওয়া/মেলানো যাবে না।
--   * ফেরত আনার কোনো উপায় নেই। 0005 আবার চালালে খালি table তৈরি হবে,
--     পুরোনো তথ্য ফিরবে না।
--
-- চালানোর আগে বাধ্যতামূলক (EXPORT FIRST):
--   1. Database backup আছে কিনা যাচাই করুন।
--   2. নিচের EXPORT অংশের query আলাদা করে চালিয়ে ৪টি table ও BSUID
--      কলামের তথ্য export করে encrypted জায়গায় রাখুন। Export-এ ব্যক্তিগত
--      metadata থাকতে পারে — chat/GitHub-এ কখনো তুলবেন না।
--   3. এই table/কলাম পড়ে এমন নতুন code/feature switch আগে বন্ধ করুন,
--      নইলে সেই code ভেঙে পড়বে। (পুরোনো code এগুলো পড়ে না।)
--   4. নিশ্চিত না হলে চালাবেন না — master switch বন্ধ রাখাই নিরাপদ পথ।
--
-- Agent এই ফাইল চালায়নি, চালাবেও না। Idempotent: table/কলাম না থাকলে
-- error ছাড়াই শেষ হবে। PREFLIGHT / EXPORT / VERIFICATION অংশ commented —
-- আলাদা করে চালাতে হবে।
-- ============================================================================

-- ----------------------------------------------------------------------------
-- PREFLIGHT (commented -- run separately first; know what you are deleting)
-- ----------------------------------------------------------------------------
-- SELECT (SELECT count(*) FROM va_webhook_events)        AS webhook_events,
--        (SELECT count(*) FROM va_ledger_entries)        AS ledger_entries,
--        (SELECT count(*) FROM va_provider_quota_state)  AS quota_rows,
--        (SELECT count(*) FROM va_media_assets)          AS media_assets;
-- SELECT count(*) AS with_bsuid FROM wa_contacts WHERE bsuid IS NOT NULL;
-- SELECT count(*) AS contacts FROM wa_contacts;

-- ----------------------------------------------------------------------------
-- EXPORT FIRST (commented -- run separately, save results encrypted, offline)
-- ----------------------------------------------------------------------------
-- SELECT * FROM va_webhook_events ORDER BY received_at;
-- SELECT * FROM va_ledger_entries ORDER BY created_at;
-- SELECT * FROM va_provider_quota_state ORDER BY provider, model, quota_scope;
-- SELECT * FROM va_media_assets ORDER BY created_at;
-- SELECT id, phone, bsuid, wa_username, bsuid_first_seen_at, bsuid_last_seen_at
--   FROM wa_contacts WHERE bsuid IS NOT NULL OR wa_username IS NOT NULL;

BEGIN;

-- New tables first (their indexes drop with them). Order is FK-safe:
-- none of these four is referenced by wa_contacts / wa_messages.
DROP TABLE IF EXISTS va_media_assets;
DROP TABLE IF EXISTS va_provider_quota_state;
DROP TABLE IF EXISTS va_ledger_entries;
DROP TABLE IF EXISTS va_webhook_events;

-- BSUID identity columns last (indexes first, then columns).
DROP INDEX IF EXISTS uq_wa_contacts_bsuid;
DROP INDEX IF EXISTS uq_wa_contacts_wa_username;
ALTER TABLE wa_contacts DROP COLUMN IF EXISTS bsuid;
ALTER TABLE wa_contacts DROP COLUMN IF EXISTS wa_username;
ALTER TABLE wa_contacts DROP COLUMN IF EXISTS bsuid_first_seen_at;
ALTER TABLE wa_contacts DROP COLUMN IF EXISTS bsuid_last_seen_at;
-- RLS on wa_contacts stays ON (from 0001) -- rollback does not weaken it.

COMMIT;

-- ============================================================================
-- VERIFICATION (commented -- run separately AFTER; expect: 0 va_* tables,
-- 0 bsuid columns, contacts count unchanged from preflight, RLS still true.
-- Record the result in docs/PROGRESS_LEDGER_BN.md.)
-- ============================================================================
-- SELECT table_name FROM information_schema.tables
--  WHERE table_schema = 'public'
--    AND table_name IN ('va_webhook_events','va_ledger_entries',
--                       'va_provider_quota_state','va_media_assets');  -- 0 rows
-- SELECT column_name FROM information_schema.columns
--  WHERE table_name = 'wa_contacts'
--    AND column_name IN ('bsuid','wa_username',
--                        'bsuid_first_seen_at','bsuid_last_seen_at');    -- 0 rows
-- SELECT count(*) AS contacts FROM wa_contacts;                     -- unchanged
-- SELECT relname, relrowsecurity FROM pg_class
--  WHERE relname = 'wa_contacts';                                   -- true
