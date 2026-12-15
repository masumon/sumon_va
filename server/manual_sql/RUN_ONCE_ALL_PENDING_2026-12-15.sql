-- ════════════════════════════════════════════════════════════════════════════════════════════════
-- সুমনের সহকারী — বাকি থাকা সব SQL একসাথে (২০২৬-১২-১৫)। Supabase → SQL Editor → পুরোটা পেস্ট → Run।
--
-- কী করে: কোডে কোথাও ব্যবহার হয় না এমন ৪টি খালি পুরোনো টেবিল সরায় (0006, F-18)।
-- নিরাপত্তা: কোনো টেবিলে একটি সারিও থাকলে নিজেই থেমে যায় — কিছুই মোছে না, শুধু কারণ দেখায়।
--           বারবার চালালেও ক্ষতি নেই (টেবিল না থাকলে চুপচাপ এগিয়ে যায়)।
-- ফেরানো: 0005_unified_safety.sql আবার চালালে ৪টি টেবিল একই রূপে ফিরে আসে।
-- আজকের অন্য সব বদল (পুরোনো কোড মোছা, ছোট AI) ডাটাবেস ছোঁয় না — আর কোনো SQL লাগবে না।
-- wa_custom_roles রাখা হলো (তাতে শুরুর সারি থাকতে পারে)।
-- ════════════════════════════════════════════════════════════════════════════════════════════════

DO $$
DECLARE
  t text;
  n bigint;
  total bigint := 0;
BEGIN
  FOREACH t IN ARRAY ARRAY['va_webhook_events', 'va_ledger_entries', 'va_provider_quota_state', 'va_media_assets'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('SELECT count(*) FROM public.%I', t) INTO n;
      RAISE NOTICE '% — % টি সারি', t, n;
      total := total + n;
    ELSE
      RAISE NOTICE '% — আগেই নেই', t;
    END IF;
  END LOOP;

  IF total > 0 THEN
    RAISE EXCEPTION 'থামানো হলো: % টি সারি আছে — কিছুই মোছা হয়নি। এই লেখাটা সহকারীকে পাঠান।', total;
  END IF;

  DROP TABLE IF EXISTS public.va_webhook_events;
  DROP TABLE IF EXISTS public.va_ledger_entries;
  DROP TABLE IF EXISTS public.va_provider_quota_state;
  DROP TABLE IF EXISTS public.va_media_assets;
  RAISE NOTICE 'সফল: ৪টি খালি পুরোনো টেবিল সরানো হয়েছে';
END $$;

-- যাচাই: নিচের ফলাফলে একটিই সারি আসবে — "remaining_tables = 0" মানে সফল।
SELECT count(*) AS remaining_tables
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN ('va_webhook_events', 'va_ledger_entries', 'va_provider_quota_state', 'va_media_assets');
