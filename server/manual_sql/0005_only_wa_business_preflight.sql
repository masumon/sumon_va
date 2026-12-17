-- SUMONIX AI · ধাপ খ · Preflight (শুধু গোনা, কিছু মোছে না)
SELECT c.channel,
       split_part(c.phone, ':', 1) AS kind,
       CASE WHEN c.phone LIKE 'notif:%' THEN split_part(c.phone, ':', 2) ELSE '' END AS phone_app,
       count(DISTINCT c.id) AS people,
       count(m.id)          AS messages
FROM wa_contacts c
LEFT JOIN wa_messages m ON m.contact_id = c.id
GROUP BY 1, 2, 3
ORDER BY people DESC;
