import { request } from '../../modules/va-bridge';
import { resolveHttpErrorMessage } from './errors';

/** Everything the app asks of the server goes through here, and through the native bridge: the device token never reaches JavaScript. */
export class VaError extends Error {
  /** 'timeout' = the server is just slow (not a failure); 'offline' = the phone has no internet; 'other' = a real error. */
  constructor(public status: number, message: string, public kind: 'timeout' | 'offline' | 'other' = 'other') { super(message); }
}

type Envelope<T> = { data: T; message?: string };

function networkKind(reason?: string): 'timeout' | 'offline' | 'other' {
  if (reason?.includes('Timeout')) return 'timeout';
  if (reason && (reason.includes('UnknownHost') || reason.includes('ConnectException') || reason.includes('NoRoute') || reason.includes('Network'))) return 'offline';
  return 'other';
}

/** Says what really went wrong instead of a vague "no connection": timeout, no internet, or a secure-connection failure. */
function networkReason(reason?: string): string {
  if (!reason) return 'সহকারীর সিস্টেমের সাথে সংযোগ হয়নি';
  if (reason.includes('Timeout')) return 'উত্তর আসতে সময় লাগছে। এটা ত্রুটি নয়, ফ্রি সহকারীর সিস্টেম বা AI মাঝে মাঝে সময় নেয়। একটু পরে আবার দেখুন';
  if (reason.includes('UnknownHost') || reason.includes('ConnectException') || reason.includes('NoRoute') || reason.includes('Network')) return 'ফোনে ইন্টারনেট নেই বা দুর্বল। ইন্টারনেট চালু করে আবার চেষ্টা করুন';
  if (reason.includes('SSL') || reason.includes('Certificate')) return 'নিরাপদ সংযোগ হয়নি। ফোনের তারিখ ও সময় ঠিক আছে কি না দেখুন';
  if (reason === 'not paired') return 'এই ফোন এখনও জোড়া লাগানো নেই। আবার ঢুকুন';
  if (reason === 'path not allowed') return 'এই কাজটা অ্যাপ থেকে করা যায় না';
  // Never show the raw reason (a Java exception class name, e.g. SocketTimeoutException) to the owner.
  return 'সহকারীর সিস্টেমের সাথে সংযোগ হয়নি';
}

// Short cache + shared in-flight request for a few read-only GETs. Errors are never cached; any change (non-GET) clears everything.
const cache = new Map<string, { at: number; value: unknown }>();
const inflight = new Map<string, Promise<unknown>>();
export function clearApiCache(): void { cache.clear(); }
function cachedGet<T>(path: string, ttlMs: number): Promise<T> {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < ttlMs) return Promise.resolve(hit.value as T);
  const running = inflight.get(path);
  if (running) return running as Promise<T>;
  const p: Promise<T> = rawCall<T>('GET', path).then((value) => {
    if (inflight.get(path) === p) { cache.set(path, { at: Date.now(), value }); inflight.delete(path); }
    return value;
  }, (e: unknown) => {
    if (inflight.get(path) === p) inflight.delete(path);
    throw e;
  });
  inflight.set(path, p);
  return p;
}

/** For feature modules that keep their own endpoint list (e.g. src/va/pc.ts). */
export async function vaCall<T>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  return call<T>(method, path, body);
}

async function call<T>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  if (method === 'GET') return rawCall<T>(method, path, body);
  clearApiCache();
  try { return await rawCall<T>(method, path, body); } finally { clearApiCache(); }
}

async function rawCall<T>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  let r = await request<Envelope<T> & { detail?: unknown }>(method, path, body);
  // A read that only timed out (the free server was waking up) gets one more try before anything is reported.
  if (method === 'GET' && r.status === 0 && networkKind(r.reason) === 'timeout') r = await request<Envelope<T> & { detail?: unknown }>(method, path, body);
  if (r.status === 0) throw new VaError(0, networkReason(r.reason), networkKind(r.reason));
  if (r.status === 401) throw new VaError(401, 'এই ফোনের অনুমতি বাতিল হয়েছে বা মেয়াদ শেষ। আবার জোড়া লাগান');
  if (r.status < 200 || r.status >= 300) {
    const detail = (r.data as { detail?: unknown } | null)?.detail;
    // Framework default details ("Not Found" …) are mapped to Bangla; the server's own words pass through (audit F1).
    throw new VaError(r.status, resolveHttpErrorMessage(r.status, detail));
  }
  return (r.data as Envelope<T>).data;
}

export type Channel = 'whatsapp' | 'telegram' | 'sms' | 'notif' | 'email' | 'webhook';
export type View = 'all' | 'urgent' | 'held' | 'waiting' | 'drafts' | 'failed' | 'owner' | 'done' | 'blocked' | 'family' | 'vip' | 'work' | 'business' | 'personal' | 'social' | 'spam';

export type Tag = { label: string; value: string; important: boolean };
export type Category = 'business' | 'partner' | 'office' | 'service' | 'family' | 'relative' | 'friend' | 'personal' | 'social' | 'finance' | 'medical' | 'religious' | 'official' | 'expat' | 'spam';

export type Engine = 'combined' | 'ai' | 'rules' | 'brain' | 'telegram';

export type Contact = {
  id: string; channel: Channel; category: Category | null; tags: Tag[]; phone: string; name: string | null; relation: string | null; mode: 'inherit' | 'auto' | 'draft' | 'notify' | 'telegram';
  engine: Engine;
  is_vip: boolean; is_family: boolean; is_blocked: boolean; state: 'assistant' | 'owner' | 'done'; priority: number;
  need: string | null; summary: string | null; unread: number; last_message_at: string | null; preview: string;
  ago?: string; source_label?: string; purpose?: string;
  draft_id?: string | null; draft_body?: string | null;
  /** Per-person profile JSON from the server (tone, address, reply length, sensitive topics…). */
  profile?: Record<string, unknown> | null;
  /** সহকারী কখন পর্যন্ত চুপ (আপনি উত্তর দিলে অল্পক্ষণ, নিজে নিলে বেশিক্ষণ)। */
  hold_until?: string | null;
  lang?: string | null;
  /** Learned from this person's own chats (server, 2026-12-16): 'sylheti' | 'bangla' | 'english'. */
  lang_learned?: string | null;
  calls_him?: string | null;
};

export type CustomRole = {
  id: string;
  name: string;
  tone: 'auto' | 'short' | 'warm' | 'formal';
  auto_level: 'low' | 'balanced' | 'high';
  instruction: string;
  builtin?: boolean;
};

export type Message = {
  id: string; wa_id?: string | null; direction: 'in' | 'out'; kind: string; body: string | null; transcript: string | null;
  gist?: string | null;
  w5?: Record<string, string> | null;
  status: 'received' | 'draft' | 'queued' | 'sending' | 'sent' | 'failed' | 'skipped' | 'discarded'; reason: string | null;
  error: string | null; created_at: string | null; note: string | null; tag: string | null; delivery: string | null;
  media_id?: string | null; reaction?: string | null; voice_duration_sec?: number | null;
  /** মিডিয়ার মেয়াদ শেষের সময়/ধরন/আকার — পুরনো সংস্করণে নাও থাকতে পারে। */
  media_expires_at?: string | null; media_mime?: string | null; media_size?: number | null;
  /** একই মানুষের কয়েকটি মাধ্যম জোড়া থাকলে: বার্তাটি কোথা থেকে এসেছে (যেমন "SMS")। */
  via?: string | null;
  /** কোন অ্যাপ থেকে এসেছে (WhatsApp, Messenger, imo, SMS …) — আসা বার্তায়। */
  source?: string | null;
  /** মালিকের রায়: ১ = 👍, -১ = 👎 (সহকারীর উত্তরে)। */
  feedback?: number | null;
  /** ৪৮ ঘণ্টার পুরোনো খসড়া নিজে সরানো হয়েছে (মোছা হয়নি)। */
  stale?: boolean;
  /** "private" = পরিবারের/ব্যক্তিগত ভয়েস ইচ্ছা করে লেখা হয়নি (গোপন রাখা)। */
  transcribe_skipped?: string | null;
  /** ভয়েস লেখায় আনা যায়নি — কারণ (শুধু ছোট নোট হিসেবে দেখানো হয়, কথা হিসেবে নয়)। */
  transcribe_error?: string | null;
  /** সহকারীর উত্তর কণ্ঠেও (ভয়েস নোট) পাঠানো হয়েছে। */
  audio_sent?: boolean;
};

/** AI summary on the overview — every field optional; older servers send none of it. */
export type OverviewAiStatus = {
  enabled?: boolean;
  connected?: boolean;
  voice?: boolean;
  /** AI may read/hear family & personal chats (needed for real replies to family). */
  family_ai?: boolean;
  /** How many AI connections are working right now (absent = server did not say). */
  working?: number;
  total?: number;
  /** Plain-language note from the server (e.g. why AI is resting), shown as-is. */
  note?: string | null;
};

export type Overview = {
  enabled: boolean; /** on AND not emergency-stopped (server `active`). */ active?: boolean; emergency_stop?: boolean; mode: 'auto' | 'shadow'; waiting: number; urgent: number; urgent_total?: number; drafts: number; queued: number; failed_24h: number;
  tasks_open: number; tasks_late: number;
  /** Messages sent today. Optional/backward-compatible: absent on older servers — Home hides it, never guesses 0. */
  sent_today?: number;
  /** #45: আজ সহকারী নিজে যে উত্তরগুলো পাঠিয়েছে — শেষ ৫টি। */
  recent_auto?: { contact_id: string; name: string; at: string | null; count?: number; text: string; voice: boolean; reason: string | null }[];
  /** A "শুধু জরুরি" (auto_level low) role is on: every non-urgent reply is held for the owner. */
  urgent_only_role?: boolean;
  /** AI state summary. Optional/backward-compatible; `ai` accepted as an alias of `ai_status`. */
  ai_status?: OverviewAiStatus | null;
  ai?: OverviewAiStatus | null;
  status_now?: { key: string; label: string; say?: string; source?: string };
  alerts_held?: {
    count: number;
    /** Why alerts were held (plain Bangla from the server). Optional: older servers only carry it per item in `why`. */
    reason?: string | null;
    items: { who: string; p: number; why: string; ts: string; cid?: string; contact_id?: string; unread?: number; priority?: number; state?: string }[];
  };
  presence?: { state: 'active' | 'idle' | 'still' | 'moving' | 'unknown'; seen_at: string | null };
};

export type Limits = { urgent_per_day: number; quiet_from: string; quiet_to: string; quiet_urgent_only: boolean };

export type ChannelsInfo = {
  kill_switch_on: boolean; limits: Limits;
  channels: { key: Channel; label: string; can_auto: boolean; icon: string; messages: number }[];
  settings: { telegram: { enabled: boolean; auto: boolean }; device: { enabled: boolean; auto_sms: boolean }; email?: { enabled: boolean } };
  email?: { configured: boolean; inbound_configured?: boolean };
  telegram: { configured: boolean; owner_set: boolean; secret_set: boolean; bot?: string; url?: string; pending?: number; last_error?: string; error?: string; hint_bn?: string };
  devices: { id: string; name: string; paired_at: string; last_seen_at: string | null; revoked: boolean }[];
};

export type Task = { id: string; title: string; due_at: string | null; is_done: boolean; source: string; contact_name?: string | null; contact_phone?: string | null; proposed?: boolean; abandoned?: boolean };
export type FollowUp = { total: number; done: number; pending: number; blocked: number; proposed: number; percent: number; waiting: number; urgent: number; held: number; next: { id: string; title: string; due_at: string | null; late: boolean }[]; summary: string; reminders_on: boolean; reminders_lead_min: number };
export type OwnerMemoryKind = 'decision' | 'preference' | 'prohibition' | 'fact';
export type OwnerMemoryEntry = { id: string; kind: OwnerMemoryKind; kinds?: OwnerMemoryKind[]; text: string; pinned?: boolean; created_at: string; superseded_by: string | null };

export type StatusDef = { key: string; label: string; say: string; say_en?: string };
export type ScheduleBlock = { days: number[]; from: string; to: string; status: string };
export type SavedPlace = { key: string; label: string; say: string; lat: number; lng: number; radius_m: number };
export type AssistantConfig = {
  enabled: boolean; mode: 'auto' | 'shadow'; assistant_name: string; assistant_given_name?: string; owner_name: string; reply_by: string;
  status: { key: string; until: string | null; custom: string; source?: string }; statuses: StatusDef[];
  schedule?: ScheduleBlock[]; places?: SavedPlace[]; status_now?: { key: string; source?: string; label?: string };
  categories: Record<Category, { auto?: boolean; silent?: boolean }>;
  delay: { min: number; max: number }; hold_hours: number; quiet_after_reply_min: number; per_sender_hour: number; retention_days: number;
  notify: { urgent: boolean; digest: boolean; digest_time: string }; ai: { enabled: boolean; voice: boolean; family_ai?: boolean; private_voice?: boolean }; f0?: { auto_send: boolean };
  calls?: { burst_min: number; escalate_after: number; reply: boolean };
  call_tactical_reply?: boolean;
  presence_draft_when_active?: boolean;
  owner_whatsapp?: string;
  owner_alert_to_number?: boolean;
  /** প্রথম চালু ভূমিকা (পুরনো সংস্করণের জন্য); সব চালু ভূমিকা active_roles-এ। */
  active_role?: string;
  /** একসঙ্গে চালু সব ভূমিকা। পুরনো সার্ভার/তথ্যে নেই — তখন active_role-ই একমাত্র চালু। */
  active_roles?: string[];
  custom_roles?: CustomRole[];
  automation?: { auto_spam_clean?: boolean; auto_callback_done?: boolean; daily_briefing?: boolean; briefing_time?: string };
  grouping?: { window_min: number };
  reminders?: { unanswered_min: number; only_important: boolean; task_lead_min: number };
  limits?: Limits;
  promo?: { enabled: boolean; allow: string[]; block: string[] };
  abo?: { enabled?: boolean; info?: boolean; orders?: boolean; prices?: boolean; facts?: string; api_base_url?: string; auto_sync?: boolean; sync_interval_minutes?: number };
  channels?: { telegram?: { enabled?: boolean; auto?: boolean }; device?: { enabled?: boolean; auto_sms?: boolean }; email?: { enabled?: boolean } };
  platforms?: Record<string, { enabled?: boolean; phone_auto?: boolean; auto_for?: string; alerts?: string }>;
  master_plan?: Record<string, boolean>;
  call_line?: { number?: string; sip_server?: string; sip_username?: string; sip_trunk_id?: string; livekit_url?: string; livekit_api_key?: string };
  voice?: { mode?: 'TEXT_ONLY' | 'VOICE_ONLY' | 'TEXT_AND_VOICE'; gender?: 'male' | 'female'; on_text_inbound?: boolean; fallback_to_text?: boolean };
};

export type CoexHealthCheck = { key: string; label: string; ok: boolean; detail: string };
type CoexHookEvent = { ts?: string; field?: string; detail?: string; pid_tail?: string };

type CoexSecretEntry = string | { set?: boolean; preview?: string };

type CoexStatus = {
  connected: boolean;
  webhook_url: string;
  verify_token: string;
  hook_verified_at?: string | null;
  last_webhook_at: string | null;
  lost_reason: string | null;
  history_state: { pct?: number; chunks?: number; messages?: number; contacts?: number; done?: boolean };
  recent_events?: CoexHookEvent[];
  health?: { ok_count: number; total: number; checks: CoexHealthCheck[] };
  secrets: Record<string, CoexSecretEntry>;
  voice: { mode: 'TEXT_ONLY' | 'VOICE_ONLY' | 'TEXT_AND_VOICE'; gender: 'male' | 'female'; on_text_inbound: boolean; fallback_to_text: boolean };
  abo: { enabled?: boolean; info?: boolean; orders?: boolean; prices?: boolean; api_base_url?: string; auto_sync?: boolean; sync_interval_minutes?: number };
  abo_cache: { synced_at: string | null; counts: Record<string, number>; last_error: string | null };
  teach_count: number;
  payments_total: number;
};

export type AboCacheData = {
  synced_at: string | null;
  source_url: string;
  last_error: string | null;
  is_stale: boolean;
  counts: { products?: number; services?: number; combos?: number; categories?: number; delivery_zones?: number };
};

export type QuickCatalogItem = { kind: string; name: string; price: number; snippet: string; in_stock?: boolean };
export type TeachRule = { id: string; category: string; title: string; rule_text: string; context_scope: 'PERSONAL' | 'BUSINESS' | 'BOTH'; active: boolean; created_at?: string };
export type SylhetiItem = { term: string; meaning_bn: string; builtin?: boolean };
export type PaymentRecord = {
  id: string;
  target_query: string;
  contact_id: string | null;
  contact_name: string | null;
  contact_phone: string | null;
  amount: number;
  method: string;
  note: string;
  state: string;
  draft_message?: string;
  customer_reply?: string | null;
  created_at?: string;
  updated_at?: string;
};

export type HubModel = { id: string; label?: string; free?: boolean };
export type HubConn = {
  id: string; provider: string; label: string; hint: string; base_url: string; enabled: boolean; tier: 'free' | 'paid';
  status: 'ok' | 'bad' | 'limit' | 'new' | 'error'; note: string; checked_at: string; resting_until: string; used_today: number; models: HubModel[]; last_error?: string;
};
export type HubTask = 'chat' | 'translate' | 'vision' | 'writing' | 'json';
export type HubPrefs = { allow_paid: boolean; paid_daily_cap: number; tasks: Partial<Record<HubTask, string>> };
export type HubSummary = {
  enabled: boolean; connections: HubConn[]; prefs: HubPrefs; today: { count: number; paid: number };
  best: Record<HubTask, string>; last_error: { text: string; at: string }; working: number;
};

export type MasterPlanSwitch = { name: string; on: boolean; default: boolean; env: string; note: string };
export type CallLineStatus = {
  number: string; number_set: boolean; sip_set: boolean; livekit_set: boolean;
  trunk_id: string; trunk_connected: boolean; switch_on: boolean; ready: boolean;
  missing: string[]; app_independent: boolean; note_bn: string;
};

export type MasterPlanStatus = {
  switches: MasterPlanSwitch[];
  live_call: { switch_on: boolean; env_ready: boolean; missing_env: string[]; model: string };
  call_line?: CallLineStatus;
  prayer_today: { period: string; in_prayer: string | null; times: Record<string, string> };
  identity: string;
  doc: string;
};

export type CallLineIn = {
  number?: string; sip_server?: string; sip_username?: string; sip_password?: string;
  livekit_url?: string; livekit_api_key?: string; livekit_api_secret?: string;
};

/** ABO → VA সংযোগ: webhook_url carries the secret token — the app shows it to the owner only. */
export type AboIntegrationStatus = {
  configured: boolean; webhook_url: string; total: number; unread: number; last_received_at: string | null;
};

export type AboEvent = { id: string; kind: string; color: 'red' | 'yellow' | 'green' | string; title: string; body: string; read: boolean; repeats: number; at: string | null };
export type AboApproval = {
  id: string;
  kind: string;
  kind_label: string;
  state: string;
  state_label: string;
  customer_name: string;
  contact_id: string;
  summary: string;
  abo_action: string | null;
  abo_result: string | null;
  abo_text: string;
  created_at: string;
  updated_at: string;
};
export type AboAuditRow = { at: string; what: string; result: string; detail: string };
export type AboLink = {
  stopped: boolean; keys: { sms: boolean; actions: boolean }; last_event_at: string | null;
  last_sms_at: string | null; last_sms_text: string; sms_counts: Record<string, number>; waiting_sms: number;
  last_action_at: string | null; last_action_text: string; last_otp_at: string | null; last_otp_ok: boolean | null;
  reachable: boolean | null; audit: AboAuditRow[];
};

export type SentPath = 'business' | 'phone' | 'other' | 'none';
export type SentAuditItem = { to: string; channel: string; status: string; at: string; preview: string; cost_taka: number; path?: SentPath; dup_skipped?: boolean };
export type SentAudit = { days: number; counts: Record<string, number>; by_path?: Partial<Record<SentPath, number>>; total: number; items: SentAuditItem[] };
export type CallLogItem = { name: string; channel: string; at: string; missed: boolean; duration_sec: number; duration_text: string };
export type CallLog = { days: number; total: number; items: CallLogItem[] };
export type ScheduledCallJob = { id: string; name: string; phone: string; channel: string; when_iso: string; message: string; status: string; result: string };
export type AuditChainReport = { verified: boolean; total: number; entries: { seq: number; event: string; detail: string; hash: string }[] };
export type MissionSession = { token: string; expires: number };

export type BackupState = {
  on: boolean;
  last_ok_day: string | null;
  telegram_ready: boolean;
  /** #87: Telegram ছাড়াই আপনার গোপন অনলাইন ভাণ্ডারে ব্যাকআপ রাখা যায়। */
  store_ready?: boolean;
  last: { ok: boolean; why?: string; at?: string; bytes?: number; counts?: Record<string, number> } | null;
};

export type TrustRow = { category: string; label_bn: string; as_is: number; edited: number; rejected: number; auto: number; waiting: number; stale: number; decided: number; as_is_pct: number | null; ready: boolean; auto_on: boolean };
export type TrustReport = { by_category: TrustRow[]; overall: { as_is: number; edited: number; rejected: number; auto: number; waiting: number; stale: number; decided: number; as_is_pct: number | null }; min_decided: number; ready_pct: number; days: number; assistant_on: boolean; mode: string };
export type LearnedExample = { contact_id: string; name: string; id: string; status: string; source: string; at: string | null; input: string; output: string; private: boolean };
export type IdentityRef = { id: string; name: string; channel: string; key: string };
export type IdentitySuggestion = { a: IdentityRef; b: IdentityRef; level: 'high' | 'medium'; reasons: string[] };
export type Fact = {
  id: string; text: string; source: string; confidence: 'high' | 'medium' | 'low';
  provenance: 'owner' | 'ai' | 'imported' | 'platform'; status: 'active' | 'disputed' | 'superseded' | 'corrected'; at: string;
};
export type RelationshipObservation = { text: string; confidence: 'high' | 'medium' | 'low'; basis: string };
export type HistoryReport = {
  found: number; imported: number; duplicates: number; skipped_old?: number; skipped_period?: number; truncated?: boolean; note?: string;
  need_consent?: boolean; need_owner?: boolean; speakers?: string[];
};
export type F0Draft = { id: string; to: string; channel: string; body: string; warnings: string[] };
export type F0Result = {
  intent: 'reply' | 'remember' | 'add_task' | 'set_owner_wa' | 'ai_answer' | 'brain_fallback' | 'ai_busy' | 'task_status' | 'missed_calls' | 'pending' | 'tasks' | 'person' | 'memory' | 'search' | 'alerts' | 'drafts' | 'history' | 'system' | 'rules' | 'help' | 'bulk_clean_spam' | 'bulk_organize' | 'bulk_approve_drafts' | 'smart_tasks' | 'send_report_wa' | 'switch_role' | 'toggle_auto' | 'sync_catalog' | 'schedule_outbound' | 'scheduled_list' | 'unknown';
  answer: string; items: { title: string; subtitle?: string; contact_id?: string }[];
  choices: { contact_id: string; label: string }[]; draft: F0Draft | null;
  /** Present when auto mode sent it at once: the message's own stored status. */
  sent?: { status: string; error?: string | null };
};

export type BrainAgent = { id: string; bn: string; en: string; task: string; scope: string; tools: string[]; autonomy: string };
export type BrainStatus = {
  orchestrator: string; enabled: boolean; mode: string; emergency_stop: boolean;
  agents_count: number; agents: BrainAgent[];
  priority_levels: { code: string; rank: number; bn: string; en: string; bypass_quiet: boolean }[];
  execution_policies: Record<string, string>;
  communication_categories: string[];
  switches_on: number; switches_total: number;
};
export type BrainPlan = {
  identity: string; source: string; intent: string; role: string;
  priority: string; priority_bn: string; agent_id: string; agent_bn: string;
  model_order: string[]; permission_ok: boolean; risk_level: string;
  execution_policy: string; approval_required: boolean;
  blocked: boolean; block_reason: string; steps: string[]; timestamp: string;
};

/** Phase 0 — "AI কী দেখল": metadata-only (আসল লেখা কখনো নয়)। সার্ভার এজেন্ট বানাচ্ছে:
 *  GET /admin/wa/privacy/ai-audit?days=7 → { days, total, items: [{ at, provider, model, kind, chars, pseudonymized, tier }] } */
export type AiAuditEntry = {
  at: string; provider: string; model?: string | null;
  kind: 'chat' | 'translate' | 'vision' | 'writing' | 'json' | 'voice' | 'photo';
  chars: number; pseudonymized: boolean; tier: 'tier0-local' | 'tier1-masked' | 'tier2-pass';
};
export type AiAudit = { days: number; total: number; items: AiAuditEntry[] };

/** Phase 7 — সার্ভারের লেখা সকালের ডাইজেস্ট (থাকলে)। সার্ভার এজেন্ট বানাচ্ছে:
 *  GET /admin/wa/digest/latest → { at, time, lines: string[], cost_note?: string }
 *  `pending` (থাকলে): সকালের ডাইজেস্টের বাকি তালিকা — window-rescue আইটেমসহ; আকৃতি
 *  এখনো চূড়ান্ত নয় বলে unknown, src/va/digest.ts-এর digestPendingItems ঢিলেঢালাভাবে পড়ে। */
export type DigestLatest = {
  at: string | null; time: string; lines: string[]; cost_note?: string | null;
  pending?: unknown;
};

/** Phase 1/3 — প্রতি-মানুষের প্রোফাইল। সার্ভার এজেন্ট বানাচ্ছে:
 *  PATCH /admin/wa/contacts/{id}/profile — engine-এর মতো profile JSON-এ মেশানো, স্কিমা বদল নয়। */
export type PersonProfilePatch = {
  lang?: 'bn' | 'sylheti' | 'en' | null;  // null = not chosen → learned from the chats
  tone?: 'auto' | 'short' | 'warm' | 'formal';
  reply_length?: 'short' | 'medium' | 'detailed';
  address?: string;
  sensitive_topics?: string[];
  reply_timing?: 'now' | 'normal' | 'later';
};

/** How to show an error: a slow answer is only a note, everything else is a real error. */
export const errTone = (e: unknown): 'info' | 'danger' => (e instanceof VaError && e.kind === 'timeout' ? 'info' : 'danger');

export const va = {
  loginPhone: () => call<{ set: boolean; masked: string }>('GET', '/admin/inbox/login-phone'),
  setLoginPhone: (phone: string) => call<{ set: boolean; masked: string }>('PUT', '/admin/inbox/login-phone', { phone }),
  tasks: (show: 'open' | 'done' = 'open') => call<Task[]>('GET', `/admin/wa/tasks?show=${show}`),
  followUp: () => call<FollowUp>('GET', '/admin/wa/follow-up'),
  followUpAutoDo: () => call<{ ran: Record<string, unknown> }>('POST', '/admin/wa/follow-up/auto-do', {}),
  ownerMemory: () => call<{ entries: OwnerMemoryEntry[]; summary: string }>('GET', '/admin/wa/owner-memory'),
  ownerMemoryAdd: (kinds: OwnerMemoryKind[], text: string, entry_id?: string, pinned?: boolean) => call<unknown>('POST', '/admin/wa/owner-memory', { kinds, kind: kinds[0], text, entry_id, pinned }),
  ownerMemoryRemove: (entry_id: string) => call<unknown>('DELETE', `/admin/wa/owner-memory/${entry_id}`),
  ownerMemoryPin: (entry_id: string, pinned: boolean) => call<unknown>('POST', `/admin/wa/owner-memory/${entry_id}/pin`, { pinned }),
  addTask: (title: string, due_at?: string, contact_id?: string) => call<unknown>('POST', '/admin/wa/tasks', { title, due_at, contact_id }),
  /** #77: এই চ্যাট এখন খোলা / আপনি লিখছেন — নতুন বার্তা এলে আগে আপনাকে সুযোগ দেবে। কিছু পাঠায় না। */
  watching: (id: string) => call<unknown>('POST', `/admin/wa/contacts/${id}/watching`),
  sentByHand: (id: string, text: string) => call<unknown>('POST', `/admin/wa/contacts/${id}/sent-by-hand`, { text }),
  clearChat: (id: string) => call<{ removed: number }>('POST', `/admin/inbox/contacts/${id}/clear`, {}),
  toggleTask: (id: string) => call<unknown>('POST', `/admin/wa/tasks/${id}/toggle`),
  removeTask: (id: string) => call<unknown>('DELETE', `/admin/wa/tasks/${id}`),
  addNote: (contactId: string, text: string) => call<unknown>('POST', `/admin/wa/contacts/${contactId}/notes`, { text }),
  removeNote: (noteId: string) => call<unknown>('DELETE', `/admin/wa/notes/${noteId}`),
  // status_now = the status in force right now (hand-picked → time schedule → place); every screen shows this one.
  assistantConfig: () => call<{ config: AssistantConfig; status_now?: { key: string; label: string; source?: string }; vault?: { family_store_separate?: boolean } }>('GET', '/admin/wa/config'),
  saveAssistantConfig: (config: Record<string, unknown>) => call<unknown>('PUT', '/admin/wa/config', { config }),
  aiHub: () => cachedGet<HubSummary>('/admin/ai-hub', 20000),
  brainStatus: () => cachedGet<BrainStatus>('/admin/wa/brain/status', 20000),
  brainPlan: (text: string, channel = '', is_family = false) => call<BrainPlan>('POST', '/admin/wa/brain/plan', { text, channel, is_family }),
  emergencyStop: (stop: boolean) => call<{ emergency_stop: boolean; enabled: boolean; note: string }>('POST', '/admin/wa/brain/emergency-stop', { stop }),
  masterPlanStatus: () => cachedGet<MasterPlanStatus>('/admin/wa/master-plan/status', 20000),
  aboIntegrationStatus: () => cachedGet<AboIntegrationStatus>('/admin/wa/integrations/abo/status', 20000),
  aboEvents: () => call<{ items: AboEvent[] }>('GET', '/admin/wa/integrations/abo/events?limit=80'),
  aboEventsRead: () => call<{ read: number }>('POST', '/admin/wa/integrations/abo/events/read', {}),
  aboLink: (check = false) => call<AboLink>('GET', `/admin/wa/integrations/abo/link${check ? '?check=true' : ''}`),
  aboStop: (stopped: boolean) => call<{ stopped: boolean }>('POST', '/admin/wa/integrations/abo/stop', { stopped }),
  aboKeys: (k: { sms_token?: string; actions_token?: string }) => call<{ sms: boolean; actions: boolean }>('POST', '/admin/wa/integrations/abo/keys', k),
  aboApprovals: (status?: string) => call<{ items: AboApproval[] }>('GET', `/admin/wa/integrations/abo/approvals${status ? `?status=${encodeURIComponent(status)}` : ''}`),
  decideAboApproval: (id: string, decision: 'approve' | 'reject', note = '') =>
    call<{ ok: boolean; message: string; item?: AboApproval }>('POST', `/admin/wa/integrations/abo/approvals/${encodeURIComponent(id)}/decide`, { decision, note, execute_abo: true }),
  liveVoiceStatus: () => call<{ available: boolean; model: string; input_sample_rate: number; output_sample_rate: number; ws_path: string }>('GET', '/admin/wa/live-voice/status'),
  liveVoiceTicket: () => call<{ ticket: string; expires_in: number }>('POST', '/admin/wa/live-voice/ticket', {}),
  saveCallLine: (d: CallLineIn) => call<{ call_line: CallLineStatus }>('PUT', '/admin/wa/master-plan/call-line', d),
  connectCallLine: () => call<{ ok: boolean; reason?: string; note?: string; missing?: string[] }>('POST', '/admin/wa/master-plan/call-line/connect', {}),
  sentAudit: (days = 7) => cachedGet<SentAudit>(`/admin/wa/master-plan/sent-audit?days=${days}`, 15000),
  callLog: (days = 30) => cachedGet<CallLog>(`/admin/wa/master-plan/call-log?days=${days}`, 15000),
  scheduledCalls: () => call<{ total: number; items: ScheduledCallJob[] }>('GET', '/admin/wa/master-plan/scheduled'),
  cancelScheduledCall: (id: string) => call<{ ok: boolean }>('DELETE', `/admin/wa/master-plan/scheduled/${id}`),
  auditChain: () => call<AuditChainReport>('GET', '/admin/wa/master-plan/audit-chain'),
  mintMissionSession: () => call<MissionSession>('POST', '/admin/wa/master-plan/mission/session', {}),
  aiAdd: (d: { key: string; provider: string; base_url?: string; account_id?: string; label?: string }) => call<HubConn>('POST', '/admin/ai-hub/connections', d),
  aiTest: (id: string) => call<HubConn>('POST', `/admin/ai-hub/connections/${id}/test`, {}),
  aiPatch: (id: string, d: { enabled?: boolean; move?: -1 | 0 | 1; tier?: 'free' | 'paid' }) => call<HubConn>('PATCH', `/admin/ai-hub/connections/${id}`, d),
  aiRemove: (id: string) => call<unknown>('DELETE', `/admin/ai-hub/connections/${id}`),
  aiPrefs: (d: Partial<HubPrefs>) => call<HubPrefs>('PUT', '/admin/ai-hub/prefs', d),
  aiTestAll: () => call<HubConn[]>('POST', '/admin/ai-hub/test-all', {}),
  aiTry: (task: HubTask, text: string) => call<{ text: string; provider?: string; model?: string }>('POST', '/admin/ai-hub/try', { task, text }),
  exportChat: (id: string) => call<{ filename: string; text: string; messages: number }>('GET', `/admin/wa/contacts/${id}/export`),
  learnChat: (id: string, chat_text: string, owner_speaker?: string, consent_private = false) =>
    call<{ need_owner?: boolean; speakers?: string[]; need_consent?: boolean; profile?: Record<string, unknown>; messages?: number }>('POST', `/admin/wa/contacts/${id}/learn`, { chat_text, owner_speaker, consent_private }),
  report: (days = 7) => call<{ days: number; counts: Record<string, number>; per_day: { day: string; in: number; out: number }[]; by_reason: Record<string, number>; avg_reply_seconds: number | null; approval_rate: number | null }>('GET', `/admin/wa/report?days=${days}`),
  simulate: (text: string, name = '', use_ai = true, relation = '') => call<{ reply: string | null; reason: string; priority: number; kind: string; summary: string; need: string; notify: boolean; action: 'send' | 'draft' | 'silent'; note: string; ai_used: boolean }>('POST', '/admin/wa/simulate', { text, name, use_ai , relation }),
  emailFilter: () => call<{ mode: 'important' | 'all'; allow: string[]; block: string[]; dropped_today: number }>('GET', '/admin/inbox/email-filter'),
  logout: () => call<unknown>('POST', '/device/logout', {}),

  // ONE shared cache for every overview reader (home, header, health, tasks — audit F3): the TTL now
  // spans the fastest poller (health, 15 s), so the duplicate 15 s/20 s/30 s polls reuse one fetch
  // instead of each hitting the free server and its small DB pool.
  overview: () => cachedGet<Overview>('/admin/wa/overview', 20000),
  /** Held alerts, one entry per contact still waiting — count == len(items). */
  heldAlerts: () => call<{ count: number; items: { who: string; p: number; why: string; ts: string; cid?: string; contact_id?: string }[] }>('GET', '/admin/wa/held-alerts'),
  contacts: (view: View, q = '', page = 1, src: string[] = []) =>
    call<{ items: Contact[]; total: number; page: number }>('GET', `/admin/wa/contacts?view=${view}&q=${encodeURIComponent(q)}&page=${page}&src=${encodeURIComponent(src.join(','))}`),
  business: () => call<{ available?: boolean; pending_orders: number; pending_bookings: number; new_leads: number; new_applications: number }>('GET', '/admin/inbox/business'),
  contact: (id: string) => call<{ contact: Contact; messages: Message[]; notes: { id: string; text: string }[]; tasks: { id: string; title: string; is_done: boolean }[] }>('GET', `/admin/wa/contacts/${id}`),
  patchContact: (id: string, patch: Partial<Pick<Contact, 'name' | 'relation' | 'mode' | 'engine' | 'is_vip' | 'is_family' | 'is_blocked' | 'state' | 'category' | 'tags' | 'calls_him'>>) => call<unknown>('PATCH', `/admin/wa/contacts/${id}`, patch),
  /** Per-person profile card — EXPECTED endpoint (server agent builds it): PATCH /admin/wa/contacts/{id}/profile. */
  patchContactProfile: (id: string, patch: PersonProfilePatch) => call<unknown>('PATCH', `/admin/wa/contacts/${id}/profile`, patch),
  /** Phase 0 — EXPECTED endpoint (server agent builds it): GET /admin/wa/privacy/ai-audit?days=7. */
  aiAudit: (days = 7) => call<AiAudit>('GET', `/admin/wa/privacy/ai-audit?days=${days}`),
  /** Phase 7 — EXPECTED endpoint (server agent builds it): GET /admin/wa/digest/latest. */
  digestLatest: () => call<DigestLatest>('GET', '/admin/wa/digest/latest'),
  /** এক সত্যি বাকি তালিকা — EXPECTED endpoint (server agent builds it in parallel):
   *  GET /admin/wa/pending. পুরোনো সার্ভারে 404; তখন src/va/pending.ts-এর
   *  loadPending() পুরোনো এন্ডপয়েন্টগুলো থেকে fallback বানায়। আকৃতি ঢিলেঢালা
   *  (প্রতি অংশে সংখ্যা / তালিকা / {count, items}) — normalizer দেখুন। */
  pending: () => call<Record<string, unknown>>('GET', '/admin/wa/pending'),
  reply: (id: string, text: string) => call<unknown>('POST', `/admin/wa/contacts/${id}/reply`, { text }),
  suggest: (id: string, opts: string | { instruction?: string; tone?: 'auto' | 'short' | 'warm' | 'formal'; avoid?: string[]; variant?: number } = '') => {
    const body = typeof opts === 'string' ? { instruction: opts } : { instruction: opts.instruction ?? '', tone: opts.tone ?? 'auto', avoid: opts.avoid ?? [], variant: opts.variant ?? 0 };
    return call<{ text?: string; reply?: string; pattern?: string; kind?: string; source?: 'ai' | 'rules'; tone?: 'auto' | 'short' | 'warm' | 'formal'; note?: string; warning?: string; private?: boolean }>('POST', `/admin/wa/contacts/${id}/suggest`, body);
  },
  approve: (mid: string, text?: string) => call<unknown>('POST', `/admin/wa/messages/${mid}/approve`, text ? { text } : undefined),
  discard: (mid: string) => call<unknown>('POST', `/admin/wa/messages/${mid}/discard`),
  confirmTask: (id: string) => call<unknown>('POST', `/admin/wa/tasks/${id}/confirm`, {}),
  taskProgress: (id: string, d: { status?: string; progress?: string; blocker?: string }) => call<unknown>('POST', `/admin/wa/tasks/${id}/progress`, d),
  messageFeedback: (id: string, good: boolean) => call<{ feedback: number }>('POST', `/admin/wa/messages/${id}/feedback`, { good }),
  cleanMachineTasks: (dry_run: boolean) => call<{ count: number }>('POST', '/admin/wa/tasks/clean-machine', { dry_run }),
  undoCleanMachineTasks: () => call<{ count: number }>('POST', '/admin/wa/tasks/clean-machine/undo', {}),
  trust: (days = 7) => call<TrustReport>('GET', `/admin/wa/trust?days=${days}`),
  backupStatus: () => call<BackupState>('GET', '/admin/wa/backup'),
  backupSwitch: (on: boolean) => call<BackupState>('POST', '/admin/wa/backup/switch', { on }),
  backupNow: () => call<BackupState>('POST', '/admin/wa/backup/now', {}),
  trustStart: (category: string) => call<{ auto_categories: string[] }>('POST', '/admin/wa/trust/start', { category }),
  learned: () => call<LearnedExample[]>('GET', '/admin/wa/learned'),
  forgetExample: (contact_id: string, example_id: string) => call<{ ok: boolean }>('POST', '/admin/wa/learned/forget', { contact_id, example_id }),
  identitySuggestions: (contactId?: string) => call<IdentitySuggestion[]>('GET', `/admin/wa/identity/suggestions${contactId ? `?cid=${encodeURIComponent(contactId)}` : ''}`),
  identityLink: (contact_ids: string[]) => call<unknown>('POST', '/admin/wa/identity/link', { contact_ids }),
  identityUnlink: (contactId: string) => call<unknown>('POST', `/admin/wa/identity/unlink/${contactId}`, {}),
  identityOf: (contactId: string) => call<{ linked: IdentityRef[] }>('GET', `/admin/wa/contacts/${contactId}/identity`),
  facts: (contactId: string) => call<Fact[]>('GET', `/admin/wa/contacts/${contactId}/facts`),
  addFact: (contactId: string, text: string) => call<unknown>('POST', `/admin/wa/contacts/${contactId}/facts`, { text }),
  correctFact: (contactId: string, fid: string, text: string) => call<unknown>('POST', `/admin/wa/contacts/${contactId}/facts/${fid}/correct`, { text }),
  removeFact: (contactId: string, fid: string) => call<unknown>('DELETE', `/admin/wa/contacts/${contactId}/facts/${fid}`),
  smsImport: (items: { a: string; b: string; t: number; k: number }[], days: number) =>
    call<{ people: number; found: number; imported: number; duplicates: number; promotions_left_out: number }>('POST', '/admin/wa/sms/import', { items, days }),
  clearSpam: () => call<{ messages: number; people: number }>('POST', '/admin/wa/spam/clear', {}),
  sendOwnerReport: () => call<{ text: string; telegram: boolean; whatsapp_queued: boolean; channel?: string; note_bn?: string }>('POST', '/admin/wa/report/send-owner', {}),
  bulkInbox: (action: 'auto_organize' | 'approve_all_drafts' | 'mark_done' | 'delete_contacts', contact_ids: string[] = []) =>
    call<{ drafted?: number; spam_cleared?: number; bad_drafts?: number; sent?: number; total?: number; count?: number }>('POST', '/admin/wa/inbox/bulk', { action, contact_ids }),
  cleanOldTasks: (days = 7) => call<{ closed: number }>('POST', `/admin/wa/tasks/clean-old?days=${days}`, {}),
  smartOrganizeTasks: () => call<{ confirmed: number; total_open: number }>('POST', '/admin/wa/tasks/smart-organize', {}),
  aliases: (contactId: string) => call<{ aliases: string[] }>('GET', `/admin/wa/contacts/${contactId}/aliases`),
  setAliases: (contactId: string, aliases: string[]) => call<{ aliases: string[] }>('PUT', `/admin/wa/contacts/${contactId}/aliases`, { aliases }),
  relationship: (contactId: string) => call<{ observations: RelationshipObservation[] }>('GET', `/admin/wa/contacts/${contactId}/relationship`),
  importHistory: (id: string, chat_text: string, owner_speaker: string | undefined, days: number, consent_private: boolean) =>
    call<HistoryReport>('POST', `/admin/wa/contacts/${id}/import-history`, { chat_text, owner_speaker, days, consent_private }),
  f0Command: (text: string) => call<F0Result>('POST', '/admin/wa/f0/command', { text }),
  analyzeMedia: (mime: string, data_b64: string, name = '', caption = '') =>
    call<{ ok: boolean; kind: 'audio' | 'image' | 'video'; summary: string; pattern?: string; suggested_reply?: string }>('POST', '/admin/wa/analyze-media', { mime, data_b64, name, caption }),
  channels: () => cachedGet<ChannelsInfo>('/admin/inbox/channels', 8000),
  // Paste-in connect: the token/owner id go to the server once and are stored encrypted there;
  // the server never sends them back, so the fields start empty every time (empty = keep saved).
  connectTelegram: (d: { bot_token?: string; owner_id?: string } = {}) =>
    call<{ ok?: boolean; url?: string; bot?: string; owner_set?: boolean; configured?: boolean; secret_set?: boolean }>('POST', '/admin/inbox/telegram/connect', d),
  createPairCode: () => call<{ code: string; minutes: number }>('POST', '/device/pair-code', {}),
  /** One tap: assistant on, auto replies, AI on, AI for family — on WhatsApp Business and the app alike. */
  fullAuto: () => call<{ active: boolean }>('POST', '/admin/wa/full-auto'),
  killSwitch: (on: boolean) => call<{ kill_switch_on: boolean }>('POST', '/admin/inbox/kill-switch', { on }),
  config: () => call<Record<string, unknown>>('GET', '/admin/wa/config'),
  saveConfig: (config: Record<string, unknown>) => call<unknown>('PUT', '/admin/wa/config', { config }),

  coexStatus: () => cachedGet<CoexStatus>('/admin/wa/coex/status', 10000),
  saveCoexSecrets: (d: Partial<{ token: string; phone_number_id: string; waba_id: string; app_secret: string; app_id: string; es_config_id: string; verify_token: string }>) =>
    call<{ secrets: Record<string, CoexSecretEntry | string> }>('POST', '/admin/wa/coex/secrets', d),
  testCoex: (syncHistory = false) =>
    call<{ ok: boolean; phone?: string; name?: string; message?: string; sync?: unknown }>('POST', `/admin/wa/coex/test?sync_history=${syncHistory ? 'true' : 'false'}`, {}),
  createCoexPairLink: () => call<{ pair_url: string; expires_in: number }>('POST', '/admin/wa/coex/pair-link', {}),
  aboCache: () => cachedGet<AboCacheData>('/admin/wa/coex/abo-cache', 15000),
  syncAboCache: (apiBaseUrl?: string) =>
    call<{ ok: boolean; synced_at: string | null; counts: Record<string, number>; last_error: string | null }>('POST', '/admin/wa/coex/abo-sync', apiBaseUrl ? { api_base_url: apiBaseUrl } : {}),
  catalogQuick: async (q = '', limit = 15): Promise<QuickCatalogItem[]> => {
    const raw = await call<unknown>('GET', `/admin/wa/coex/catalog-quick?q=${encodeURIComponent(q)}&limit=${limit}`);
    const list = Array.isArray(raw)
      ? raw
      : (raw && typeof raw === 'object' && Array.isArray((raw as { items?: unknown }).items) ? (raw as { items: unknown[] }).items : []);
    return list.map((it) => {
      const o = (it ?? {}) as Record<string, unknown>;
      const name = String(o.name ?? o.title ?? 'পণ্য');
      const snippet = String(o.snippet ?? o.share_text ?? name);
      return {
        kind: (o.kind === 'service' || o.kind === 'combo' ? o.kind : 'product') as QuickCatalogItem['kind'],
        name,
        price: typeof o.price === 'number' ? o.price : 0,
        in_stock: o.in_stock !== false,
        snippet,
      };
    });
  },
  teachList: () => call<{ items: TeachRule[]; categories: string[] }>('GET', '/admin/wa/coex/teach'),
  teachAdd: (d: { category?: string; title: string; rule_text: string; context_scope?: 'PERSONAL' | 'BUSINESS' | 'BOTH' }) =>
    call<TeachRule>('POST', '/admin/wa/coex/teach', d),
  teachRemove: (id: string) => call<{ deleted: boolean }>('DELETE', `/admin/wa/coex/teach/${id}`),
  sylhetiList: () => call<{ items: SylhetiItem[] }>('GET', '/admin/wa/coex/sylheti'),
  sylhetiSave: (term: string, meaning_bn: string) => call<{ items: SylhetiItem[] }>('POST', '/admin/wa/coex/sylheti', { term, meaning_bn }),
  payments: (state = 'ALL') => call<{ items: PaymentRecord[]; total: number }>('GET', `/admin/wa/coex/payments?state=${encodeURIComponent(state)}`),
  paymentCheck: (d: { target_query: string; amount: number; method?: string; note?: string; contact_id?: string }) =>
    call<PaymentRecord>('POST', '/admin/wa/coex/payments/check', d),
  paymentApprove: (id: string, d: { contact_id?: string; custom_message?: string } = {}) =>
    call<PaymentRecord>('POST', `/admin/wa/coex/payments/${id}/approve`, d),
  paymentResolve: (id: string, action: 'verify' | 'cancel', note = '') =>
    call<PaymentRecord>('POST', `/admin/wa/coex/payments/${id}/resolve`, { action, note }),
  voicePreview: (text: string, gender: 'male' | 'female' = 'male') =>
    call<{ mime: string; audio_b64: string }>('POST', '/admin/wa/coex/voice-preview', { text, gender }),
  coexMedia: (mediaId: string) =>
    call<{ media_id: string; mime: string; size: number; data_b64: string }>('GET', `/admin/wa/coex/media/${encodeURIComponent(mediaId)}`),
  coexSendVoice: (contact_id: string, text: string, gender: 'male' | 'female' = 'male') =>
    call<{ id: string; wa_id?: string; media_id?: string }>('POST', '/admin/wa/coex/send-voice', { contact_id, text, gender }),
  coexReact: (contact_id: string, wa_id: string, emoji: string) =>
    call<{ ok: boolean; emoji: string }>('POST', '/admin/wa/coex/react', { contact_id, wa_id, emoji }),
};
