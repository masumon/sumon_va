import { useRef, useState } from 'react';
import * as Clipboard from 'expo-clipboard';
import { Pressable, View } from 'react-native';
import { AppText as Text } from '../src/ui/AppText';
import { AppBadge, AppButton } from '../src/ui/AppSurface';
import { Card, Field, FormBar, ToggleRow, useKit } from '../src/ui/AppKit';
import { useAppFeedback } from '../src/ui/AppFeedback';
import { errTone, va, type CallLineStatus } from '../src/va/api';
import { callDirect, getStatus, speakBriefing } from '../modules/va-bridge';
import { useLoad } from '../src/va/hooks';
import { Page, Status } from '../src/va/Page';

type CallLineCfg = { number?: string; sip_server?: string; sip_username?: string; livekit_url?: string; livekit_api_key?: string };

/** The কল সেটিং form. Seeded from the saved config (passwords never come back from the server —
 * their fields start empty; saving an empty password keeps the stored one). */
function CallSettingsForm({ bn, line, cl, onSaved }: { bn: boolean; line: CallLineCfg; cl?: CallLineStatus; onSaved: () => void }) {
  const { colors } = useKit();
  const { showSnackbar } = useAppFeedback();
  const [number, setNumber] = useState(line.number ?? '+8809638652511');
  const [sipServer, setSipServer] = useState(line.sip_server ?? '');
  const [sipUser, setSipUser] = useState(line.sip_username ?? '');
  const [sipPass, setSipPass] = useState('');
  const [lkUrl, setLkUrl] = useState(line.livekit_url ?? '');
  const [lkKey, setLkKey] = useState(line.livekit_api_key ?? '');
  const [lkSecret, setLkSecret] = useState('');
  const [savingCall, setSavingCall] = useState(false);

  const saveCall = async () => {
    setSavingCall(true);
    try {
      await va.saveCallLine({
        number, sip_server: sipServer, sip_username: sipUser, sip_password: sipPass,
        livekit_url: lkUrl, livekit_api_key: lkKey, livekit_api_secret: lkSecret,
      });
      setSipPass('');
      setLkSecret('');
      onSaved();
      showSnackbar(bn ? 'কল সেটিং সংরক্ষণ হয়েছে' : 'Call settings saved', 'success');
    } catch (e) {
      showSnackbar(e instanceof Error ? e.message : '', errTone(e));
    } finally {
      setSavingCall(false);
    }
  };

  const connectLine = async () => {
    try {
      const r = await va.connectCallLine();
      onSaved();
      showSnackbar(r.ok ? (bn ? 'লাইন সার্ভারে যুক্ত হয়েছে' : 'Line connected on the server') : (r.note || (bn ? 'লাইন যুক্ত হয়নি' : 'Not connected')), r.ok ? 'success' : 'info');
    } catch (e) {
      showSnackbar(e instanceof Error ? e.message : '', errTone(e));
    }
  };

  return (
    <>
      <View style={{ gap: 10, marginTop: 8 }}>
        <Field label={bn ? 'নম্বর' : 'Number'} value={number} onChangeText={setNumber} keyboardType="phone-pad" />
        <Field label={bn ? 'SIP সার্ভার' : 'SIP server'} value={sipServer} onChangeText={setSipServer} placeholder="sip.brilliant.com.bd" />
        <Field label={bn ? 'SIP ইউজারনেম' : 'SIP username'} value={sipUser} onChangeText={setSipUser} />
        <Field label={bn ? 'SIP পাসওয়ার্ড' : 'SIP password'} value={sipPass} onChangeText={setSipPass} secure autofill="password" hint={cl?.sip_set ? (bn ? 'আগে দেওয়া আছে — বদলাতে চাইলে নতুনটা লিখুন' : 'Already saved — type a new one only to change it') : undefined} />
        <Field label={bn ? 'LiveKit ঠিকানা' : 'LiveKit URL'} value={lkUrl} onChangeText={setLkUrl} placeholder="wss://…" />
        <Field label={bn ? 'LiveKit API Key' : 'LiveKit API key'} value={lkKey} onChangeText={setLkKey} />
        <Field label={bn ? 'LiveKit API Secret' : 'LiveKit API secret'} value={lkSecret} onChangeText={setLkSecret} secure autofill="password" hint={cl?.livekit_set ? (bn ? 'আগে দেওয়া আছে — বদলাতে চাইলে নতুনটা লিখুন' : 'Already saved — type a new one only to change it') : undefined} />
      </View>
      <FormBar onCancel={onSaved} onSave={saveCall} saving={savingCall} saveLabel={bn ? 'কল সেটিং রাখুন' : 'Save call settings'} cancelLabel={bn ? 'বাতিল' : 'Cancel'} />
      {cl ? (
        <View style={{ gap: 4, marginTop: 6 }}>
          <Text style={{ lineHeight: 22 }}>{cl.sip_set ? '✓' : '○'} {bn ? 'SIP তথ্য দেওয়া হয়েছে' : 'SIP details saved'}</Text>
          <Text style={{ lineHeight: 22 }}>{cl.livekit_set ? '✓' : '○'} {bn ? 'LiveKit তথ্য দেওয়া হয়েছে' : 'LiveKit details saved'}</Text>
          <Text style={{ lineHeight: 22 }}>{cl.trunk_connected ? '✓' : '○'} {bn ? 'লাইন সার্ভারে যুক্ত' : 'Line connected on the server'}</Text>
          {cl.missing.length ? <Text style={{ lineHeight: 22, opacity: 0.8 }}>{bn ? `বাকি: ${cl.missing.join(', ')}` : `Missing: ${cl.missing.join(', ')}`}</Text> : null}
        </View>
      ) : null}
      <Pressable accessibilityRole="button" onPress={() => void connectLine()} style={({ pressed }) => [{ marginTop: 10, paddingVertical: 10, alignItems: 'center', borderRadius: 10, borderWidth: 1, borderColor: colors.borderStrong }, pressed && { opacity: 0.85 }]}>
        <Text style={{ fontWeight: '600' }}>{bn ? 'লাইন যুক্ত করুন (সার্ভারে)' : 'Connect the line (on the server)'}</Text>
      </Pressable>
    </>
  );
}

/** ABO সংযোগ card: the secret webhook URL ABO Enterprise pushes automation alerts and hot leads
 * to. The URL is a password — it is shown only here, inside the owner's own app. */
function AboIntegrationCard({ bn }: { bn: boolean }) {
  const { colors } = useKit();
  const { showSnackbar } = useAppFeedback();
  const abo = useLoad(() => va.aboIntegrationStatus(), 'abo-integration-status', 30000);
  const a = abo.data;
  const copyUrl = () => {
    if (!a?.webhook_url) return;
    void Clipboard.setStringAsync(a.webhook_url).then(() =>
      showSnackbar(bn ? '✓ ঠিকানাটি কপি হয়েছে' : '✓ Address copied', 'success'));
  };
  return (
    <Card title={bn ? 'ABO সংযোগ' : 'ABO connection'}>
      <Text style={{ lineHeight: 22, opacity: 0.85 }}>
        {bn
          ? 'ABO ওয়েবসাইটে কোনো অটোমেশন সমস্যা হলে বা নতুন হট লিড এলে খবরটা এই ঠিকানায় আসবে, আর সঙ্গে সঙ্গে এই অ্যাপে বিজ্ঞপ্তি পাবেন — ইমেইলের অপেক্ষা করতে হবে না।'
          : 'When an ABO automation fails or a hot lead arrives on the website, the news comes to this address and you get a notification in this app right away — no waiting for email.'}
      </Text>
      {a ? (
        <>
          <Text selectable style={{ lineHeight: 22, marginTop: 8, color: colors.textMuted }}>{a.webhook_url}</Text>
          <Pressable accessibilityRole="button" onPress={copyUrl} style={({ pressed }) => [{ marginTop: 10, paddingVertical: 10, alignItems: 'center', borderRadius: 10, borderWidth: 1, borderColor: colors.borderStrong }, pressed && { opacity: 0.85 }]}>
            <Text style={{ fontWeight: '600' }}>{bn ? 'ঠিকানাটি কপি করুন' : 'Copy the address'}</Text>
          </Pressable>
          <View style={{ gap: 4, marginTop: 8 }}>
            <Text style={{ lineHeight: 22 }}>{a.configured ? '✓' : '○'} {bn ? 'ঠিকানা তৈরি আছে' : 'Address is ready'}</Text>
            <Text style={{ lineHeight: 22 }}>{bn ? `মোট খবর এসেছে: ${a.total}টি · পড়া হয়নি: ${a.unread}টি` : `Received so far: ${a.total} · unread: ${a.unread}`}</Text>
            <Text style={{ lineHeight: 22 }}>{bn ? 'শেষ খবর: ' : 'Last received: '}{a.last_received_at ? a.last_received_at.replace('T', ' ').slice(0, 16) : (bn ? 'এখনো আসেনি' : 'none yet')}</Text>
          </View>
          <Text style={{ lineHeight: 22, opacity: 0.8, marginTop: 8 }}>
            {bn
              ? 'এই ঠিকানাটি গোপন — শুধু ABO অ্যাডমিন প্যানেলের সেটিংসে ops_alert_webhook_url ঘরে বসান। অন্য কোথাও শেয়ার করবেন না; ঠিকানাটা জানলেই যে কেউ ভুয়া খবর পাঠাতে পারবে।'
              : 'This address is a secret — paste it only into the ops_alert_webhook_url field in the ABO admin panel settings. Do not share it anywhere else; anyone who knows it can send fake news.'}
          </Text>
        </>
      ) : (
        <Text style={{ lineHeight: 22, opacity: 0.8, marginTop: 8 }}>{abo.error ?? (bn ? 'আসছে…' : 'Loading…')}</Text>
      )}
    </Card>
  );
}

/**
 * Master Plan (2026-12-04) status + the owner's own switches (Round 2):
 * which pieces are on, which are ready but waiting for an outside service,
 * simple Bangla on/off switches for IMO / Telegram / SMS auto-replies, and
 * the কল সেটিং (call settings) for the Brilliant server-side SIP line.
 */
export default function MasterPlanScreen() {
  const { bn, colors } = useKit();
  const { showSnackbar } = useAppFeedback();
  const st = useLoad(() => va.masterPlanStatus(), 'master-plan-status', 30000);
  const brain = useLoad(() => va.brainStatus(), 'brain-status', 20000);
  const acfg = useLoad(() => va.assistantConfig(), 'assistant-config-mp', 30000);
  const sched = useLoad(() => va.scheduledCalls(), 'mp-scheduled', 20000);
  const audit = useLoad(() => va.auditChain(), 'mp-audit', 30000);
  const [mcToken, setMcToken] = useState('');
  const [callNum, setCallNum] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showAgents, setShowAgents] = useState(false);
  const [stopBusy, setStopBusy] = useState(false);
  const d = st.data;
  const b = brain.data;
  const c = acfg.data?.config;
  const bridge = getStatus();
  const on = (d?.switches ?? []).filter((s) => s.on);
  const off = (d?.switches ?? []).filter((s) => !s.on);

  const saveChain = useRef<Promise<void>>(Promise.resolve());

  const savePatch = async (patch: Record<string, unknown>) => {
    const next = saveChain.current.then(async () => {
      try {
        await va.saveConfig(patch);
        await acfg.reload();
        await st.reload();
        showSnackbar(bn ? 'সংরক্ষণ হয়েছে' : 'Saved', 'success');
      } catch (e) {
        showSnackbar(e instanceof Error ? e.message : '', errTone(e));
      }
    });
    saveChain.current = next;
    return next;
  };

  const cl = d?.call_line;
  const reloadAll = () => { void acfg.reload(); void st.reload(); };
  const imoAuto = c?.platforms?.imo?.phone_auto ?? false;
  const tgAuto = (c?.channels?.telegram?.enabled ?? false) && (c?.channels?.telegram?.auto ?? false);
  const smsAuto = (c?.channels?.device?.enabled ?? false) && (c?.channels?.device?.auto_sms ?? false);
  const liveCallOn = c?.master_plan?.live_call ?? cl?.switch_on ?? false;

  return (
    <Page title={bn ? 'মাস্টার প্ল্যান' : 'Master Plan'} subtitle={bn ? 'কোন অংশ চালু, কোনটা তৈরি কিন্তু বন্ধ' : 'What is on, and what is ready but off'} back={bn ? 'আরও সেটিং' : 'More settings'} onRefresh={() => { void st.reload(); void acfg.reload(); }} refreshing={st.loading && !!d} bottomPadding={40}>
      <Status loading={st.loading && !d} error={d ? null : st.error} onRetry={st.reload} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />
      {d ? (
        <>
          <Card title={bn ? 'সেক্রেটারির পরিচয়' : 'Secretary identity'}>
            <Text style={{ lineHeight: 24 }}>{d.identity}</Text>
          </Card>

          {b ? (
            <Card icon="brain" title={bn ? `কেন্দ্রীয় AI ব্রেইন (${b.agents_count}টি এজেন্ট)` : `Central AI Brain (${b.agents_count} agents)`}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                <AppBadge label={b.emergency_stop ? (bn ? '⛔ জরুরি বন্ধ চালু' : '⛔ Emergency Stop') : (b.enabled ? (bn ? '● ব্রেইন সচল' : '● Brain active') : (bn ? '○ খসড়া মোড' : '○ Safe mode'))} tone={b.emergency_stop ? 'danger' : b.enabled ? 'success' : 'warning'} />
                <AppBadge label={bn ? `সুইচ ${b.switches_on}/${b.switches_total}` : `Switches ${b.switches_on}/${b.switches_total}`} tone="primary" />
                <AppBadge label={bn ? 'পরিবার-প্রথম P0–P3' : 'Family-First P0–P3'} tone="neutral" />
              </View>
              <ToggleRow
                icon="shield-alert-outline"
                label={bn ? 'জরুরি সব থামান (Emergency Stop)' : 'Emergency Stop'}
                hint={bn ? 'চালু করলে সহকারী কোনো বার্তা, কল বা অটো কাজ করবে না — তাৎক্ষণিক নিরাপত্তা ব্রেক।' : 'Halts all auto-sending and live actions immediately.'}
                value={b.emergency_stop}
                onChange={(v) => {
                  if (stopBusy) return;
                  setStopBusy(true);
                  void va.emergencyStop(v)
                    .then((r) => {
                      void brain.reload();
                      void st.reload();
                      showSnackbar(r.note, r.emergency_stop ? 'warning' : 'success');
                    })
                    .catch((e) => showSnackbar(e instanceof Error ? e.message : '', errTone(e)))
                    .finally(() => setStopBusy(false));
                }}
              />
              <View style={{ marginTop: 8 }}>
                <AppButton
                  variant="secondary"
                  icon={showAgents ? 'chevron-up' : 'chevron-down'}
                  label={showAgents ? (bn ? '১৬টি বিশেষজ্ঞ এজেন্ট লুকান' : 'Hide specialist agents') : (bn ? `১৬টি বিশেষজ্ঞ এজেন্ট দেখুন (${b.agents.length}টি)` : `View ${b.agents.length} agents`)}
                  onPress={() => setShowAgents((v) => !v)}
                />
              </View>
              {showAgents ? (
                <View style={{ gap: 6, marginTop: 8 }}>
                  {b.agents.map((ag) => (
                    <View key={ag.id} style={{ padding: 8, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surfaceMuted }}>
                      <Text style={{ fontWeight: '700', fontSize: 12.5, color: colors.textPrimary }}>{bn ? ag.bn : ag.en}</Text>
                      <Text style={{ fontSize: 11.5, color: colors.textSecondary }}>{ag.task} · {ag.scope}</Text>
                    </View>
                  ))}
                </View>
              ) : null}
            </Card>
          ) : null}

          <Card title={bn ? 'চ্যানেল অটো উত্তর' : 'Channel auto-replies'}>
            <ToggleRow icon="chat-outline" label={bn ? 'IMO অটো উত্তর' : 'IMO auto-reply'} hint={bn ? 'চালু করলে IMO-তে আসা বার্তার উত্তর সহকারী নিজে পাঠাবে (ফোনের অ্যাপ দিয়ে)।' : 'When on, the assistant answers IMO messages itself (through the phone app).'} value={imoAuto} onChange={(v) => void savePatch({ platforms: { imo: { phone_auto: v } } })} />
            <ToggleRow icon="send-outline" label={bn ? 'Telegram অটো উত্তর' : 'Telegram auto-reply'} hint={bn ? 'চালু করলে Telegram বার্তার উত্তর সহকারী নিজে পাঠাবে।' : 'When on, the assistant answers Telegram messages itself.'} value={tgAuto} onChange={(v) => void savePatch({ channels: { telegram: { enabled: true, auto: v } } })} />
            <ToggleRow icon="message-text-outline" label={bn ? 'SMS অটো উত্তর' : 'SMS auto-reply'} hint={bn ? 'চালু করলে সাধারণ SMS-এর উত্তর সহকারী নিজে পাঠাবে (ব্যাংক/OTP SMS-এ কখনো নয়)।' : 'When on, the assistant answers ordinary SMS itself (never bank/OTP SMS).'} value={smsAuto} onChange={(v) => void savePatch({ channels: { device: { enabled: true, auto_sms: v } } })} />
          </Card>

          <Card title={bn ? 'কল সেটিং (Brilliant লাইন)' : 'Call settings (Brilliant line)'}>
            <Text style={{ lineHeight: 22, opacity: 0.85 }}>
              {bn
                ? 'এই লাইনটি সার্ভারে থাকে — Brilliant অ্যাপ বন্ধ থাকলেও, ফোন বন্ধ থাকলেও এই নম্বরে কল এলে সহকারী ধরবে ও কথা বলবে। Brilliant থেকে পাওয়া SIP তথ্য নিচে বসান।'
                : 'This line lives on the server — even with the Brilliant app closed and the phone off, calls to this number are answered by the secretary. Paste the SIP details from Brilliant below.'}
            </Text>
            {c ? <CallSettingsForm key={`${c.call_line?.number ?? ''}|${c.call_line?.sip_server ?? ''}|${cl?.trunk_id ?? ''}`} bn={bn} line={c.call_line ?? {}} cl={cl} onSaved={reloadAll} /> : null}
            <ToggleRow icon="phone-outline" label={bn ? 'লাইভ কল চালু' : 'Live calls on'} hint={bn ? 'এই সুইচ চালু না থাকলে কোনো কল হবে না — সব তথ্য দেওয়া থাকলেও।' : 'No call happens while this switch is off, even with every detail saved.'} value={liveCallOn} onChange={(v) => void savePatch({ master_plan: { live_call: v } })} />
            <Text style={{ lineHeight: 22, opacity: 0.8, marginTop: 8 }}>
              {bn
                ? 'আপনার SIM থেকে এই লাইনে ফরওয়ার্ড করতে ডায়াল করুন: না ধরলে **61*নম্বর#, ব্যস্ত থাকলে **67*নম্বর#, ফোন বন্ধ থাকলে **62*নম্বর# — সব বন্ধ করতে ##002#।'
                : 'To forward your SIM to this line dial: no-answer **61*number#, busy **67*number#, phone off **62*number# — cancel all with ##002#.'}
            </Text>
          </Card>

          <Pressable
            accessibilityRole="button"
            onPress={() => setShowAdvanced((v) => !v)}
            style={({ pressed }) => [{ paddingVertical: 13, paddingHorizontal: 14, borderRadius: 14, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.surface, alignItems: 'center' }, pressed && { opacity: 0.85 }]}
          >
            <Text style={{ fontWeight: '700' }}>
              {showAdvanced
                ? (bn ? '⚙ উন্নত ও টেকনিক্যাল সেটিংস লুকান ▴' : '⚙ Hide advanced technical settings ▴')
                : (bn ? `⚙ উন্নত ও টেকনিক্যাল সেটিংস দেখুন (${on.length}টি চালু) ▾` : `⚙ Show advanced technical settings (${on.length} on) ▾`)}
            </Text>
          </Pressable>

          {showAdvanced ? (
            <>
              <AboIntegrationCard bn={bn} />

              <Card title={bn ? `চালু আছে (${on.length}টি)` : `On (${on.length})`}>
                <View style={{ gap: 8 }}>
                  {on.map((s) => (
                    <Text key={s.name} style={{ lineHeight: 22 }}>✓ {s.note}</Text>
                  ))}
                </View>
              </Card>
              <Card title={bn ? 'তৈরি, কিন্তু বন্ধ (আপনি চালু করলে চলবে)' : 'Ready but off (you switch these on)'}>
                <View style={{ gap: 8 }}>
                  {off.map((s) => (
                    <Text key={s.name} style={{ lineHeight: 22, opacity: 0.85 }}>○ {s.note}</Text>
                  ))}
                  <Text style={{ opacity: 0.7, lineHeight: 22 }}>
                    {bn
                      ? `লাইভ কল: সুইচ ${d.live_call.switch_on ? 'চালু' : 'বন্ধ'} · সার্ভারের তথ্য ${d.live_call.env_ready ? 'ঠিক আছে' : `বাকি: ${d.live_call.missing_env.join(', ')}`}`
                      : `Live calls: switch ${d.live_call.switch_on ? 'on' : 'off'} · server details ${d.live_call.env_ready ? 'ready' : `missing: ${d.live_call.missing_env.join(', ')}`}`}
                  </Text>
                </View>
              </Card>
            </>
          ) : null}
          <Card title={bn ? 'আজকের নামাজ (ঢাকা/সিলেট, অফলাইন হিসাব)' : "Today's prayers (offline)"}>
            <View style={{ gap: 6 }}>
              {Object.entries(d.prayer_today.times).map(([k, v]) => (
                <Text key={k} style={{ lineHeight: 22 }}>{k}: {v}</Text>
              ))}
              {d.prayer_today.in_prayer ? <Text style={{ lineHeight: 22 }}>{bn ? `এখন নামাজের সময় (${d.prayer_today.in_prayer})` : `Prayer time now (${d.prayer_today.in_prayer})`}</Text> : null}
            </View>
          </Card>

          <Card title={bn ? `নির্ধারিত কল ও ফলো-আপ (${sched.data?.items.filter((j) => j.status === 'pending' || j.status === 'paused_quiet').length ?? 0}টি)` : 'Scheduled calls & follow-ups'}>
            {(sched.data?.items ?? []).length === 0 ? (
              <Text style={{ opacity: 0.75, lineHeight: 22 }}>{bn ? '“সহকারীকে বলুন” পর্দায় ভয়েস বা লিখে সময় ঠিক করলে এখানে দেখাবে।' : 'Voice/text scheduled calls appear here.'}</Text>
            ) : (
              <View style={{ gap: 8 }}>
                {(sched.data?.items ?? []).slice(0, 8).map((j) => (
                  <View key={j.id} style={{ gap: 2, paddingBottom: 6, borderBottomWidth: 1, borderBottomColor: colors.border }}>
                    <Text style={{ fontWeight: '600', lineHeight: 22 }}>{j.name} · {j.when_iso.slice(0, 16).replace('T', ' ')} · {j.status}</Text>
                    <Text style={{ opacity: 0.8, lineHeight: 20 }}>{j.message}</Text>
                    {j.result ? <Text style={{ opacity: 0.65, fontSize: 12 }}>{j.result}</Text> : null}
                    {(j.status === 'pending' || j.status === 'paused_quiet') ? (
                      <Pressable onPress={() => void va.cancelScheduledCall(j.id).then(() => sched.reload()).catch((e) => showSnackbar(e instanceof Error ? e.message : (bn ? 'বাতিল করা যায়নি' : 'Could not cancel'), errTone(e)))}>
                        <Text style={{ color: '#f87171', fontSize: 12, marginTop: 2 }}>{bn ? 'বাতিল করুন' : 'Cancel'}</Text>
                      </Pressable>
                    ) : null}
                  </View>
                ))}
              </View>
            )}
          </Card>

          <Card title={bn ? 'ওয়েব মিশন কন্ট্রোল ও হার্ডওয়্যার সুরক্ষা' : 'Web Mission Control & Hardware Security'}>
            <View style={{ gap: 6 }}>
              <Text style={{ lineHeight: 22 }}>
                {bridge.biometricStrong ? '✓' : '○'} {bn ? 'হার্ডওয়্যার আঙুলের ছাপ (Class 3 Biometric)' : 'Class 3 Strong Biometric'} · {bridge.strongBox ? 'StrongBox ✓' : 'TEE'}
              </Text>
              <Text style={{ lineHeight: 22 }}>
                {bridge.batteryExempt ? '✓' : '○'} Battery Unrestricted · {bridge.notificationAccess ? '✓' : '○'} Notification · {bridge.fullScreen ? '✓' : '○'} Full-Screen Alarm
              </Text>
              <Text style={{ lineHeight: 22 }}>
                {audit.data?.verified ? '✓' : '⚠'} {bn ? `অপরিবর্তনীয় HMAC অডিট চেইন (${audit.data?.total ?? 0}টি এন্ট্রি)` : `Audit chain (${audit.data?.total ?? 0})`}
              </Text>
              <Pressable onPress={() => void va.mintMissionSession().then((r) => setMcToken(r.token)).catch((e) => showSnackbar(e instanceof Error ? e.message : '', errTone(e)))} style={({ pressed }) => [{ marginTop: 6, paddingVertical: 10, alignItems: 'center', borderRadius: 10, borderWidth: 1, borderColor: colors.borderStrong }, pressed && { opacity: 0.85 }]}>
                <Text style={{ fontWeight: '600' }}>{bn ? '১৫ মিনিটের ওয়েব লগইন টোকেন নিন' : 'Mint 15m Web Token'}</Text>
              </Pressable>
              {mcToken ? <Text selectable style={{ fontSize: 12, opacity: 0.85 }}>{mcToken}</Text> : null}
              <Pressable onPress={() => void speakBriefing(`${d.identity}। চালু আছে ${on.length}টি সুবিধা। আজকের নামাজ ${d.prayer_today.in_prayer ?? 'স্বাভাবিক সময়'}।`, true)} style={({ pressed }) => [{ marginTop: 4, paddingVertical: 10, alignItems: 'center', borderRadius: 10, borderWidth: 1, borderColor: colors.borderStrong }, pressed && { opacity: 0.85 }]}>
                <Text style={{ fontWeight: '600' }}>{bn ? 'ব্লুটুথ/স্পিকারে সারাংশ শুনুন' : 'Hear Bangla briefing'}</Text>
              </Pressable>
              <Field label={bn ? 'সরাসরি সিম-কল পরীক্ষা' : 'Direct SIM call test'} value={callNum} onChangeText={setCallNum} placeholder="01..." keyboardType="phone-pad" />
              <Pressable disabled={!callNum.trim()} onPress={() => { const r = callDirect(callNum.trim()); if (!r.ok) showSnackbar(r.error ?? 'কল করা যায়নি', 'danger'); else showSnackbar(`${r.number ?? callNum} কল হচ্ছে`, 'success'); }} style={({ pressed }) => [{ marginTop: 2, paddingVertical: 10, alignItems: 'center', borderRadius: 10, borderWidth: 1, borderColor: colors.borderStrong, opacity: !callNum.trim() ? 0.45 : pressed ? 0.85 : 1 }]}>
                <Text style={{ fontWeight: '600' }}>{bn ? 'এখনই সরাসরি কল করুন' : 'Place direct call'}</Text>
              </Pressable>
            </View>
          </Card>
        </>
      ) : null}
    </Page>
  );
}
