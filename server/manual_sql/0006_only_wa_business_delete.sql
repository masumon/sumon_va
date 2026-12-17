-- SUMONIX AI · ধাপ খ · Execution: WhatsApp Business ছাড়া অন্য সব অ্যাপের পুরোনো মানুষ ও বার্তা মোছা (বার্তা/নোট CASCADE, কাজ SET NULL)
WITH gone AS (DELETE FROM public.wa_contacts WHERE channel IN ('sms', 'email') OR (channel = 'notif' AND phone NOT LIKE 'notif:com.whatsapp.w4b:%') RETURNING channel, split_part(phone, ':', 2) AS app) SELECT channel, app, count(*) AS deleted FROM gone GROUP BY 1, 2 ORDER BY 3 DESC;
-- Verification
SELECT channel, split_part(phone, ':', 2) AS app, count(*) AS people FROM public.wa_contacts WHERE channel <> 'whatsapp' GROUP BY 1, 2 ORDER BY 3 DESC;
