-- ============================================================================
-- 0005_unified_safety.sql  --  OWNER-RUN ONLY / শুধু মালিক নিজে চালাবেন
-- ============================================================================
-- Sumon VA unified safety schema (canonical plan 2026-12-10, Phase 3/4/5).
-- Agent লিখেছে, চালায়নি, চালাবেও না। Supabase SQL Editor থেকে মালিক চালাবেন।
--
-- WHAT THIS DOES (additive only, idempotent -- safe to run more than once):
--   1. BSUID-ready identity columns + indexes on wa_contacts.
--   2. va_webhook_events        -- durable webhook record + dedup key.
--   3. va_ledger_entries        -- append-only decision ledger (redacted meta).
--   4. va_provider_quota_state  -- per-provider quota/cooldown state (no keys).
--   5. va_media_assets          -- media metadata + encrypted-storage reference.
--   Row Level Security ON for every new table, NO policies (same as 0001:
--   only the server's database role can read or write).
--
-- NAME-CONFLICT AUDIT (checked against repo models + manual_sql 0001-0004):
--   * `media_assets` ALREADY EXISTS as a ghost shop model -- do NOT touch it.
--     That is why the new table is named `va_media_assets`.
--   * va_webhook_events / va_ledger_entries / va_provider_quota_state /
--     va_media_assets and the bsuid / wa_username columns do not exist yet.
--   If the PREFLIGHT below shows any va_* table already exists with a
--   different shape, STOP and report -- do not run this file.
--
-- SAFETY:
--   * No existing row is changed or deleted. New columns start NULL,
--     new tables start empty. Old code never reads them, so the app works
--     with OR without this SQL.
--   * Take/verify a database backup FIRST.
--   * No secrets in this file. Never store API keys, passwords, OTPs or
--     private message text in these tables (meta = redacted codes only;
--     webhook payload only as payload_encrypted, never plaintext).
--   * KNOWN LIMIT: wa_contacts.phone stays NOT NULL. A BSUID-only contact
--     with no phone number still cannot be inserted after this SQL.
--     Relaxing that needs a separate owner decision + separate SQL.
--     Identity merge rule (app side): merge BSUID + phone only when both
--     IDs arrive together; never guess-merge.
--   * Rollback: 0005_unified_safety_ROLLBACK.sql (DESTRUCTIVE -- read its
--     warnings and export first).
--
-- HOW TO RUN: paste this whole file into Supabase SQL Editor and Run once.
-- The PREFLIGHT (top) and VERIFICATION (bottom) sections are COMMENTED OUT:
-- run them separately, before / after, by removing the leading "-- ".
-- ============================================================================

-- ----------------------------------------------------------------------------
-- PREFLIGHT (commented -- run separately BEFORE the main file, expect:
--   wa_contacts exists; 0 rows for the va_* tables and bsuid columns)
-- ----------------------------------------------------------------------------
-- SELECT count(*) AS contacts FROM wa_contacts;
-- SELECT table_name FROM information_schema.tables
--  WHERE table_schema = 'public'
--    AND table_name IN ('va_webhook_events','va_ledger_entries',
--                       'va_provider_quota_state','va_media_assets');  -- 0 rows
-- SELECT column_name FROM information_schema.columns
--  WHERE table_name = 'wa_contacts'
--    AND column_name IN ('bsuid','wa_username',
--                        'bsuid_first_seen_at','bsuid_last_seen_at');    -- 0 rows

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. BSUID-ready identity on wa_contacts (nullable; no backfill, no merge)
-- ----------------------------------------------------------------------------
ALTER TABLE wa_contacts ADD COLUMN IF NOT EXISTS bsuid VARCHAR(128);
ALTER TABLE wa_contacts ADD COLUMN IF NOT EXISTS wa_username VARCHAR(128);
ALTER TABLE wa_contacts ADD COLUMN IF NOT EXISTS bsuid_first_seen_at TIMESTAMPTZ;
ALTER TABLE wa_contacts ADD COLUMN IF NOT EXISTS bsuid_last_seen_at TIMESTAMPTZ;

-- One contact per BSUID / username (NULLs unrestricted, existing rows safe).
CREATE UNIQUE INDEX IF NOT EXISTS uq_wa_contacts_bsuid
    ON wa_contacts (bsuid) WHERE bsuid IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_wa_contacts_wa_username
    ON wa_contacts (lower(wa_username)) WHERE wa_username IS NOT NULL;
-- RLS is already ON for wa_contacts (0001); re-asserting is idempotent.
ALTER TABLE public.wa_contacts ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- 2. Durable webhook events: signature -> save -> fast 200 -> process later.
--    Dedup by (source, dedup_key), e.g. WhatsApp wamid / ABO lead_id.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS va_webhook_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source VARCHAR(32) NOT NULL,               -- whatsapp|abo|telegram|email|...
    event_type VARCHAR(64),                    -- provider event name, if any
    external_event_id VARCHAR(191),            -- wamid / lead_id / provider id
    dedup_key VARCHAR(191) NOT NULL,           -- idempotency key within source
    payload_hash VARCHAR(128),                 -- hash only, for change detection
    payload_encrypted TEXT,                    -- encrypted payload; NEVER plaintext
    payload_meta JSONB NOT NULL DEFAULT '{}'::jsonb,  -- redacted meta only
    signature_verified BOOLEAN NOT NULL DEFAULT FALSE,
    status VARCHAR(16) NOT NULL DEFAULT 'received'
        CHECK (status IN ('received','processing','processed','failed','ignored')),
    attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
    last_error_code VARCHAR(64),               -- code only, never message body
    contact_id UUID REFERENCES wa_contacts (id) ON DELETE SET NULL,
    message_id UUID REFERENCES wa_messages (id) ON DELETE SET NULL,
    received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    processed_at TIMESTAMPTZ,
    UNIQUE (source, dedup_key)
);
CREATE INDEX IF NOT EXISTS ix_va_webhook_events_status_received
    ON va_webhook_events (status, received_at);
CREATE INDEX IF NOT EXISTS ix_va_webhook_events_external_id
    ON va_webhook_events (source, external_event_id)
    WHERE external_event_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_va_webhook_events_contact
    ON va_webhook_events (contact_id) WHERE contact_id IS NOT NULL;
ALTER TABLE public.va_webhook_events ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- 3. Append-only decision ledger: what happened, what was decided, why,
--    what remains. Corrections are NEW rows (supersedes_id), never edits.
--    meta holds redacted codes/references only -- no private text, no secrets.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS va_ledger_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idempotency_key VARCHAR(191) NOT NULL UNIQUE,
    event_kind VARCHAR(48) NOT NULL,           -- inbound|decision|send|hold|approval|follow_up|...
    channel VARCHAR(32),                       -- whatsapp|email|sms|telegram|...
    contact_id UUID REFERENCES wa_contacts (id) ON DELETE SET NULL,
    message_id UUID REFERENCES wa_messages (id) ON DELETE SET NULL,
    person_id UUID,                            -- wa_contacts.person_id value (no persons table)
    risk_tier VARCHAR(16),                     -- low|medium|high|hard_stop
    decision VARCHAR(32),                      -- auto_reply|draft|hold|alarm|ignore|...
    reason_code VARCHAR(64),                   -- machine code; Bangla text lives in app
    provider VARCHAR(48),                      -- AI provider name only, never the key
    model VARCHAR(128),
    confidence NUMERIC(5,4) CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
    outcome VARCHAR(32),                       -- sent|failed|approved|rejected|pending|...
    approval_state VARCHAR(16),                -- none|pending|approved|rejected
    follow_up_at TIMESTAMPTZ,                  -- reminder time for pending work
    supersedes_id UUID REFERENCES va_ledger_entries (id) ON DELETE SET NULL,
    meta JSONB NOT NULL DEFAULT '{}'::jsonb,   -- redacted meta only
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_va_ledger_entries_created
    ON va_ledger_entries (created_at);
CREATE INDEX IF NOT EXISTS ix_va_ledger_entries_contact_created
    ON va_ledger_entries (contact_id, created_at) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_va_ledger_entries_kind_created
    ON va_ledger_entries (event_kind, created_at);
CREATE INDEX IF NOT EXISTS ix_va_ledger_entries_follow_up
    ON va_ledger_entries (follow_up_at) WHERE follow_up_at IS NOT NULL;
ALTER TABLE public.va_ledger_entries ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- 4. Provider quota / cooldown state for quota ledger + self-healing.
--    State and error CODES only -- there is deliberately no key column.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS va_provider_quota_state (
    provider VARCHAR(48) NOT NULL,
    model VARCHAR(128) NOT NULL DEFAULT '',
    quota_scope VARCHAR(32) NOT NULL DEFAULT 'default',  -- e.g. minute|day|month
    status VARCHAR(16) NOT NULL DEFAULT 'unknown'
        CHECK (status IN ('unknown','ok','cooldown','exhausted','auth_failed','disabled')),
    remaining_estimate BIGINT CHECK (remaining_estimate IS NULL OR remaining_estimate >= 0),
    limit_estimate BIGINT CHECK (limit_estimate IS NULL OR limit_estimate >= 0),
    window_started_at TIMESTAMPTZ,
    reset_at TIMESTAMPTZ,
    cooldown_until TIMESTAMPTZ,
    last_success_at TIMESTAMPTZ,
    last_failure_at TIMESTAMPTZ,
    last_error_code VARCHAR(64),               -- e.g. http_429; never key/body
    failure_count INTEGER NOT NULL DEFAULT 0 CHECK (failure_count >= 0),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (provider, model, quota_scope)
);
CREATE INDEX IF NOT EXISTS ix_va_provider_quota_reset
    ON va_provider_quota_state (status, reset_at);
CREATE INDEX IF NOT EXISTS ix_va_provider_quota_cooldown
    ON va_provider_quota_state (cooldown_until) WHERE cooldown_until IS NOT NULL;
ALTER TABLE public.va_provider_quota_state ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- 5. Media assets: metadata + reference to encrypted storage.
--    NOT `media_assets` (existing ghost shop table -- untouched).
--    storage_ref is an internal reference, never a public/signed URL or secret.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS va_media_assets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    contact_id UUID REFERENCES wa_contacts (id) ON DELETE SET NULL,
    message_id UUID REFERENCES wa_messages (id) ON DELETE SET NULL,
    channel VARCHAR(32) NOT NULL DEFAULT 'whatsapp',
    provider_media_id VARCHAR(191),            -- e.g. Meta media_id (~7-day expiry)
    kind VARCHAR(24),                          -- voice|image|video|document|sticker|...
    mime_type VARCHAR(128),
    byte_size BIGINT CHECK (byte_size IS NULL OR byte_size >= 0),
    duration_ms INTEGER CHECK (duration_ms IS NULL OR duration_ms >= 0),
    sha256 VARCHAR(64),
    storage_ref TEXT,                          -- encrypted-storage reference only
    encryption_state VARCHAR(16) NOT NULL DEFAULT 'pending'
        CHECK (encryption_state IN ('pending','encrypted','failed','not_stored')),
    download_state VARCHAR(16) NOT NULL DEFAULT 'pending'
        CHECK (download_state IN ('pending','downloaded','failed','expired')),
    provider_expires_at TIMESTAMPTZ,
    retention_until TIMESTAMPTZ,               -- owner-changeable retention policy
    downloaded_at TIMESTAMPTZ,
    meta JSONB NOT NULL DEFAULT '{}'::jsonb,   -- redacted meta only
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_va_media_assets_provider_media
    ON va_media_assets (channel, provider_media_id)
    WHERE provider_media_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_va_media_assets_message
    ON va_media_assets (message_id) WHERE message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_va_media_assets_download_state
    ON va_media_assets (download_state, created_at);
CREATE INDEX IF NOT EXISTS ix_va_media_assets_retention
    ON va_media_assets (retention_until) WHERE retention_until IS NOT NULL;
ALTER TABLE public.va_media_assets ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE va_webhook_events IS 'Sumon VA durable webhook record + dedup. Payload encrypted only; meta redacted.';
COMMENT ON TABLE va_ledger_entries IS 'Sumon VA append-only decision ledger. Corrections = new rows. No private text or secrets.';
COMMENT ON TABLE va_provider_quota_state IS 'Sumon VA provider quota/cooldown state. No API keys stored here.';
COMMENT ON TABLE va_media_assets IS 'Sumon VA media metadata + encrypted storage ref. Not the ghost shop media_assets table.';

COMMIT;

-- ============================================================================
-- VERIFICATION (commented -- run separately AFTER the main file; record the
-- result in docs/PROGRESS_LEDGER_BN.md. Expect: 4 BSUID columns, 4 va_*
-- tables, RLS = true for all 5 tables listed, new tables empty (0 rows),
-- contacts count unchanged from preflight, 0 rows with a bsuid yet.)
-- ============================================================================
-- SELECT column_name, data_type, is_nullable FROM information_schema.columns
--  WHERE table_name = 'wa_contacts'
--    AND column_name IN ('bsuid','wa_username',
--                        'bsuid_first_seen_at','bsuid_last_seen_at')
--  ORDER BY column_name;                                            -- 4 rows
-- SELECT table_name FROM information_schema.tables
--  WHERE table_schema = 'public'
--    AND table_name IN ('va_webhook_events','va_ledger_entries',
--                       'va_provider_quota_state','va_media_assets')
--  ORDER BY table_name;                                             -- 4 rows
-- SELECT relname, relrowsecurity FROM pg_class
--  WHERE relname IN ('wa_contacts','va_webhook_events','va_ledger_entries',
--                    'va_provider_quota_state','va_media_assets')
--  ORDER BY relname;                                                -- all true
-- SELECT indexname FROM pg_indexes
--  WHERE tablename IN ('wa_contacts','va_webhook_events','va_ledger_entries',
--                      'va_provider_quota_state','va_media_assets')
--    AND (indexname LIKE 'uq_wa_contacts_%' OR indexname LIKE 'ix_va_%'
--         OR indexname LIKE 'uq_va_%')
--  ORDER BY indexname;
-- SELECT count(*) AS contacts FROM wa_contacts;                     -- unchanged
-- SELECT count(*) AS with_bsuid FROM wa_contacts WHERE bsuid IS NOT NULL;  -- 0
-- SELECT (SELECT count(*) FROM va_webhook_events)        AS webhook_events,
--        (SELECT count(*) FROM va_ledger_entries)        AS ledger_entries,
--        (SELECT count(*) FROM va_provider_quota_state)  AS quota_rows,
--        (SELECT count(*) FROM va_media_assets)          AS media_assets;  -- all 0
