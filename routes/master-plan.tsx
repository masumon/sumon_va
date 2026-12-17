import { useRef, useState } from 'react';
import * as Clipboard from 'expo-clipboard';
import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { AppText as Text } from '../src/ui/AppText';
import { AppBadge, AppButton } from '../src/ui/AppSurface';
import { Card, Field, FormBar, MoreBox, ToggleRow, useKit } from '../src/ui/AppKit';
import { useAppFeedback } from '../src/ui/AppFeedback';
import { clearApiCache, errTone, va, type CallLineStatus } from '../src/va/api';
import { callDirect, getStatus, speakBriefing } from '../modules/va-bridge';
import { useLoad } from '../src/va/hooks';
import { useShell } from '../src/va/shell';
import { Page, Status } from '../src/va/Page';
import { Hero } from '../src/va/Hero';
import { num } from '../src/va/bd';

const PRAYER_BN: Record<string, string> = { fajr: 'ফজর', sunrise: 'সূর্যোদয়', dhuhr: 'যোহর', asr: 'আসর', maghrib: 'মাগরিব', isha: 'এশা' };

type CallLineCfg = { number?: string; sip_server?: string; sip_username?: string; livekit_url?: string; livekit_api_key?: string };

/** The কল সেটিং form. Seeded from the saved config (passwords never come back from the server —
 * their fields start empty; saving an empty password keeps the stored one). */
function CallSettingsForm({ bn, line, cl, onSaved }: { bn: boolean; line: CallLineCfg; cl?: CallLineStatus; onSaved: () => void }) {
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
      showSnackbar(r.ok ? (bn ? 'লাইন সহকারীর সাথে যুক্ত হয়েছে' : 'Line connected') : (r.note || (bn ? 'লাইন যুক্ত হয়নি' : 'Not connected')), r.ok ? 'success' : 'info');
    } catch (e) {
      showSnackbar(e instanceof Error ? e.message : '', errTone(e));
    }
  };

  return (
    <>
      <View style={{ gap: 10, marginTop: 8 }}>
        <Field label={bn ? 'নম্বর' : 'Number'} value={number} onChangeText={setNumber} keyboardType="phone-pad" />
        <Field label={bn ? 'লাইনের ঠিকানা' : 'Brilliant line address (SIP)'} value={sipServer} onChangeText={setSipServer} placeholder="sip.brilliant.com.bd" />
        <Field label={bn ? 'লাইনের নাম' : 'Brilliant line name (SIP username)'} value={sipUser} onChangeText={setSipUser} />
        <Field label={bn ? 'লাইনের পাসওয়ার্ড' : 'Brilliant line password (SIP)'} value={sipPass} onChangeText={setSipPass} secure autofill="password" hint={cl?.sip_set ? (bn ? 'আগে দেওয়া আছে — বদলাতে চাইলে নতুনটা লিখুন' : 'Already saved — type a new one only to change it') : undefined} />
        <Field label={bn ? 'কল চালানোর ঠিকানা' : 'Call service address (LiveKit)'} value={lkUrl} onChangeText={setLkUrl} placeholder="wss://…" />
        <Field label={bn ? 'কল চালানোর চাবি' : 'Call service key (LiveKit)'} value={lkKey} onChangeText={setLkKey} secure hint={bn ? 'চাবি লেখার সময় দেখা যাবে না।' : 'The key stays hidden while you type.'} />
        <Field label={bn ? 'কল চালানোর গোপন চাবি' : 'Call service secret (LiveKit)'} value={lkSecret} onChangeText={setLkSecret} secure autofill="password" hint={cl?.livekit_set ? (bn ? 'আগে দেওয়া আছে — বদলাতে চাইলে নতুনটা লিখুন' : 'Already saved — type a new one only to change it') : undefined} />
      </View>
      <FormBar onCancel={onSaved} onSave={saveCall} saving={savingCall} saveLabel={bn ? 'কল সেটিং রাখুন' : 'Save call settings'} cancelLabel={bn ? 'বাতিল' : 'Cancel'} />
      {cl ? (
        <View style={{ gap: 4, marginTop: 6 }}>
          <Text style={{ lineHeight: 22 }}>{cl.sip_set ? '✓' : '○'} {bn ? 'Brilliant লাইনের তথ্য দেওয়া হয়েছে' : 'Brilliant line details saved'}</Text>
          <Text style={{ lineHeight: 22 }}>{cl.livekit_set ? '✓' : '○'} {bn ? 'কল চালানোর তথ্য দেওয়া হয়েছে' : 'Call service details saved'}</Text>
          <Text style={{ lineHeight: 22 }}>{cl.trunk_connected ? '✓' : '○'} {bn ? 'লাইন সহকারীর সাথে যুক্ত' : 'Line connected'}</Text>
          {cl.missing.length ? <Text style={{ lineHeight: 22, opacity: 0.8 }}>{bn ? 'কিছু তথ্য এখনো বাকি আছে — ওপরের ঘরগুলো পূরণ করুন।' : 'Some details are still missing — fill in the boxes above.'}</Text> : null}
        </View>
      ) : null}
      <View style={{ marginTop: 10 }}>
        <AppButton variant="secondary" icon="phone-in-talk-outline" label={bn ? 'লাইন যুক্ত করুন' : 'Connect the line'} onPress={() => void connectLine()} />
      </View>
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
    <Card icon="storefront-outline" title={bn ? 'ABO সংযোগ' : 'ABO connection'}>
      <Text style={{ lineHeight: 22, opacity: 0.85 }}>
        {bn
          ? 'ABO ওয়েবসাইটে নিজে চলা কোনো কাজে সমস্যা হলে বা নতুন গুরুত্বপূর্ণ ক্রেতা এলে খবরটা এই ঠিকানায় আসবে, আর সঙ্গে সঙ্গে এই অ্যাপে বিজ্ঞপ্তি পাবেন — ইমেইলের অপেক্ষা করতে হবে না।'
          : 'When an ABO automation fails or a hot lead arrives on the website, the news comes to this address and you get a notification in this app right away — no waiting for email.'}
      </Text>
      {a ? (
        <>
          <View style={{ marginTop: 10, borderRadius: 18, padding: 12, backgroundColor: colors.surfaceMuted }}>
            <Text style={{ lineHeight: 22, color: colors.textSecondary }}>{bn ? 'গোপন ঠিকানা তৈরি আছে — নিরাপত্তার জন্য এখানে দেখানো হয় না।' : 'The secret address is ready — it is not shown here, for safety.'}</Text>
          </View>
          <View style={{ marginTop: 10 }}>
            <AppButton variant="secondary" icon="content-copy" label={bn ? 'গোপন ঠিকানাটি কপি করুন' : 'Copy the secret address'} onPress={copyUrl} />
          </View>
          <View style={{ gap: 4, marginTop: 8 }}>
            <Text style={{ lineHeight: 22 }}>{a.configured ? '✓' : '○'} {bn ? 'ঠিকানা তৈরি আছে' : 'Address is ready'}</Text>
            <Text style={{ lineHeight: 22 }}>{bn ? `মোট খবর এসেছে: ${num(a.total, true)}টি · পড়া হয়নি: ${num(a.unread, true)}টি` : `Received so far: ${a.total} · unread: ${a.unread}`}</Text>
            <Text style={{ lineHeight: 22 }}>{bn ? 'শেষ খবর: ' : 'Last received: '}{a.last_received_at ? a.last_received_at.replace('T', ' ').slice(0, 16) : (bn ? 'এখনো আসেনি' : 'none yet')}</Text>
          </View>
          <Text style={{ lineHeight: 22, opacity: 0.8, marginTop: 8 }}>
            {bn
              ? 'কী করবেন: কপি করে শুধু ABO ওয়েবসাইটের সেটিংসের নির্দিষ্ট ঘরে বসান। অন্য কোথাও দেবেন না; ঠিকানাটা জানলেই যে কেউ ভুয়া খবর পাঠাতে পারবে।'
              : 'Copy it and paste it only into the named box in the ABO website settings. Do not share it anywhere else.'}
          </Text>
        </>
      ) : (
        <Text style={{ lineHeight: 22, opacity: 0.8, marginTop: 8 }}>{abo.error ?? (bn ? 'তথ্য আসছে…' : 'Loading…')}</Text>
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
        clearApiCache();
        useShell.getState().refresh();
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
  const tgAuto = (c?.channels?.telegram?.enabled ?? false) && (c?.channels?.telegram?.auto ?? false);
  const smsAuto = (c?.channels?.device?.enabled ?? false) && (c?.channels?.device?.auto_sms ?? false);
  const liveCallOn = c?.master_plan?.live_call ?? cl?.switch_on ?? false;

  return (
    <Page title={bn ? 'সব ব্যবস্থা' : 'Everything'} subtitle={bn ? 'বার্তা, কল, কাজ — সব এক নজরে' : 'Messages, calls and work at a glance'} back={bn ? 'সেটিং ও হিসাব' : 'Settings & records'} onRefresh={() => { void st.reload(); void acfg.reload(); }} refreshing={st.loading && !!d} bottomPadding={48}>
      <Status loading={st.loading && !d} error={d ? null : st.error} onRetry={st.reload} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />
      {d ? (
        <>
          <Hero icon="clipboard-check-outline" eyebrow={bn ? 'সব ব্যবস্থা' : 'Everything'} title={bn ? 'পুরো ব্যবস্থা এক নজরে' : 'Everything at a glance'} subtitle={bn ? 'কী করবেন: জরুরি হলে সবার আগে “জরুরি সব থামান” সুইচটি দেখুন। বাকি সব এখানেই সাজানো।' : 'In an emergency, the stop switch below comes first. Everything else is arranged here.'} />
          <Card icon="account-outline" title={bn ? 'সহকারীর পরিচয়' : 'Assistant identity'}>
            <Text style={{ lineHeight: 24 }}>{d.identity}</Text>
          </Card>

          {b ? (
            <Card icon="brain" title={bn ? `সহকারীর মূল বুদ্ধি (${num(b.agents_count, true)}টি সহায়ক)` : `Central brain (${b.agents_count} helpers)`} onPress={() => router.push('/rules' as never)}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                <AppBadge label={b.emergency_stop ? (bn ? 'জরুরি বন্ধ চালু আছে' : 'Emergency stop is on') : (b.enabled ? (bn ? 'সহকারী সচল আছে' : 'Assistant is active') : (bn ? 'নিরাপদে চলছে' : 'Safe mode'))} tone={b.emergency_stop ? 'danger' : b.enabled ? 'success' : 'warning'} />
                <AppBadge label={bn ? `চালু সুইচ ${num(b.switches_on, true)}/${num(b.switches_total, true)}` : `Switches ${b.switches_on}/${b.switches_total}`} tone="primary" />
                <AppBadge label={bn ? 'পরিবার সবার আগে' : 'Family first'} tone="neutral" />
              </View>
              <ToggleRow
                icon="shield-alert-outline"
                label={bn ? 'জরুরি সব থামান' : 'Emergency stop'}
                hint={bn ? 'চালু করলে সহকারী নিজে থেকে কোনো বার্তা পাঠাবে না, কলও করবে না — সঙ্গে সঙ্গে সব থেমে যাবে।' : 'Halts all auto-sending and live actions immediately.'}
                value={b.emergency_stop}
                onChange={(v) => {
                  if (stopBusy) return;
                  setStopBusy(true);
                  void va.emergencyStop(v)
                    .then((r) => {
                      clearApiCache();
                      useShell.getState().refresh();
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
                  label={showAgents ? (bn ? 'বিশেষজ্ঞ সহায়কদের তালিকা লুকান' : 'Hide the helper list') : (bn ? `বিশেষজ্ঞ সহায়কদের দেখুন (${num(b.agents.length, true)}টি)` : `View ${b.agents.length} helpers`)}
                  onPress={() => setShowAgents((v) => !v)}
                />
              </View>
              {showAgents ? (
                <View style={{ gap: 6, marginTop: 8 }}>
                  {b.agents.map((ag) => (
                    <View key={ag.id} style={{ padding: 12, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surfaceMuted }}>
                      <Text style={{ fontWeight: '700', fontSize: 12.5, color: colors.textPrimary }}>{bn ? ag.bn : ag.en}</Text>
                      <Text style={{ fontSize: 11.5, color: colors.textSecondary }}>{ag.task} · {ag.scope}</Text>
                    </View>
                  ))}
                </View>
              ) : null}
            </Card>
          ) : null}

          <Card icon="forum-outline" title={bn ? 'মাধ্যমে নিজে উত্তর' : 'Automatic replies by way'} onPress={() => router.push('/channels' as never)}>
            <ToggleRow icon="send-outline" label={bn ? 'Telegram-এ নিজে উত্তর' : 'Telegram: replies by itself'} hint={bn ? 'চালু: Telegram বার্তার উত্তর সহকারী নিজে পাঠাবে। বন্ধ: শুধু আপনাকে জানাবে।' : 'When on, the assistant answers Telegram messages itself.'} value={tgAuto} onChange={(v) => void savePatch({ channels: { telegram: { enabled: true, auto: v } } })} />
            <ToggleRow icon="message-text-outline" label={bn ? 'SMS-এ নিজে উত্তর' : 'SMS: replies by itself'} hint={bn ? 'চালু: সাধারণ SMS-এর উত্তর নিজে পাঠাবে (ব্যাংক/OTP SMS-এ কখনো নয়)। বন্ধ: শুধু জমা রাখবে।' : 'When on, the assistant answers ordinary SMS itself (never bank/OTP SMS).'} value={smsAuto} onChange={(v) => void savePatch({ channels: { device: { enabled: true, auto_sms: v } } })} />
            <Text style={{ fontSize: 12.5, lineHeight: 19, color: colors.textSecondary, marginTop: 4 }}>
              {bn
                ? 'IMO নোট: IMO থেকে আসা বার্তা শুধু বার্তার বাক্সে দেখা ও জানানোর জন্য; নিরাপদ রাখতে সরাসরি নিজে উত্তর পাঠানো হয় না।'
                : 'Note: IMO messages are collected and alerted safely without auto-sending.'}
            </Text>
          </Card>

          {/* Plan §8 (2026-12-17): AI calling stays hidden while its switch is off; shown when on, so it can be switched off. */}
          {liveCallOn ? (
          <Card icon="phone-outline" title={bn ? 'কলের লাইন' : 'Call setup (Brilliant line)'}>
            <ToggleRow icon="phone-outline" label={bn ? 'সরাসরি কল চালু' : 'Live calls on'} hint={bn ? 'এই সুইচ চালু না থাকলে কোনো কল হবে না — সব তথ্য দেওয়া থাকলেও।' : 'No call happens while this switch is off, even with every detail saved.'} value={liveCallOn} onChange={(v) => void savePatch({ master_plan: { live_call: v } })} />
            <MoreBox title={bn ? 'আরও বিস্তারিত দেখুন (কলের লাইন ও সহকারীর সেটিং)' : 'Show more details (call line & assistant setup)'}>
              <Text style={{ lineHeight: 22, opacity: 0.85 }}>
                {bn
                  ? 'কী করবেন: Brilliant থেকে পাওয়া তথ্য নিচে বসান। এই লাইন সহকারীর কাছেই থাকে — Brilliant অ্যাপ বন্ধ থাকলেও, ফোন বন্ধ থাকলেও এই নম্বরে কল এলে সহকারী ধরবে ও কথা বলবে।'
                  : 'This line lives in the assistant system — even with the Brilliant app closed and the phone off, calls to this number are answered by the secretary. Paste the SIP details from Brilliant below.'}
              </Text>
              {c ? <CallSettingsForm key={`${c.call_line?.number ?? ''}|${c.call_line?.sip_server ?? ''}|${cl?.trunk_id ?? ''}`} bn={bn} line={c.call_line ?? {}} cl={cl} onSaved={reloadAll} /> : null}
              <Text style={{ lineHeight: 22, opacity: 0.8, marginTop: 8 }}>
                {bn
                  ? 'আপনার SIM থেকে এই লাইনে ফরওয়ার্ড করতে ডায়াল করুন: না ধরলে **61*নম্বর#, ব্যস্ত থাকলে **67*নম্বর#, ফোন বন্ধ থাকলে **62*নম্বর# — সব বন্ধ করতে ##002#।'
                  : 'To forward your SIM to this line dial: no-answer **61*number#, busy **67*number#, phone off **62*number# — cancel all with ##002#.'}
              </Text>
            </MoreBox>
          </Card>
          ) : null}

          <AppButton
            variant="secondary"
            icon={showAdvanced ? 'chevron-up' : 'chevron-down'}
            label={showAdvanced
              ? (bn ? 'বিস্তারিত ব্যবস্থা লুকান' : 'Hide the details')
              : (bn ? `বিস্তারিত ব্যবস্থা দেখুন (${num(on.length, true)}টি চালু)` : `Show the details (${on.length} on)`)}
            onPress={() => setShowAdvanced((v) => !v)}
          />

          {showAdvanced ? (
            <>
              <AboIntegrationCard bn={bn} />

              <Card icon="check-circle-outline" title={bn ? `চালু আছে (${num(on.length, true)}টি)` : `On (${on.length})`} onPress={() => router.push('/rules' as never)}>
                <View style={{ gap: 8 }}>
                  {on.map((s) => (
                    <Text key={s.name} style={{ lineHeight: 22 }}>✓ {s.note}</Text>
                  ))}
                </View>
              </Card>
              <Card icon="pause-circle-outline" title={bn ? 'তৈরি, কিন্তু বন্ধ (আপনি চালু করলে চলবে)' : 'Ready but off (you switch these on)'} onPress={() => router.push('/rules' as never)}>
                <View style={{ gap: 8 }}>
                  {off.map((s) => (
                    <Text key={s.name} style={{ lineHeight: 22, opacity: 0.85 }}>○ {s.note}</Text>
                  ))}
                  <Text style={{ opacity: 0.7, lineHeight: 22 }}>
                    {bn
                      ? `সরাসরি কল: সুইচ ${d.live_call.switch_on ? 'চালু' : 'বন্ধ'} · সহকারীর দিকের তথ্য ${d.live_call.env_ready ? 'ঠিক আছে' : 'এখনো বাকি আছে'}`
                      : `Live calls: switch ${d.live_call.switch_on ? 'on' : 'off'} · assistant details ${d.live_call.env_ready ? 'ready' : 'still missing'}`}
                  </Text>
                </View>
              </Card>
            </>
          ) : null}
          <Card icon="mosque" title={bn ? 'আজকের নামাজের সময়' : "Today's prayer times"} onPress={() => router.push('/routine' as never)}>
            <View style={{ gap: 6 }}>
              {Object.entries(d.prayer_today.times).map(([k, v]) => (
                <View key={k} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 2 }}>
                  <Text style={{ lineHeight: 22, color: colors.textSecondary }}>{bn ? (PRAYER_BN[k] ?? k) : k}</Text>
                  <Text style={{ lineHeight: 22, fontWeight: '700', color: colors.textPrimary }}>{num(v, bn)}</Text>
                </View>
              ))}
              {d.prayer_today.in_prayer ? <Text style={{ lineHeight: 22 }}>{bn ? `এখন নামাজের সময় (${PRAYER_BN[d.prayer_today.in_prayer] ?? d.prayer_today.in_prayer})` : `Prayer time now (${d.prayer_today.in_prayer})`}</Text> : null}
            </View>
          </Card>

          <Card icon="calendar-clock" title={bn ? `আগে ঠিক করা কল (${num(sched.data?.items.filter((j) => j.status === 'pending' || j.status === 'paused_quiet').length ?? 0, true)}টি)` : 'Scheduled calls'}>
            {(sched.data?.items ?? []).length === 0 ? (
              <Text style={{ opacity: 0.75, lineHeight: 22 }}>{bn ? '“কথা বলুন” পেজে মুখে বলে বা লিখে সময় ঠিক করলে এখানে দেখাবে।' : 'Voice/text scheduled calls appear here.'}</Text>
            ) : (
              <View style={{ gap: 8 }}>
                {(sched.data?.items ?? []).slice(0, 8).map((j) => (
                  <View key={j.id} style={{ gap: 2, paddingBottom: 6, borderBottomWidth: 1, borderBottomColor: colors.border }}>
                    <Text style={{ fontWeight: '600', lineHeight: 22 }}>{j.name} · {num(j.when_iso.slice(0, 16).replace('T', ' '), bn)} · {j.status === 'pending' ? (bn ? 'অপেক্ষায় আছে' : 'Waiting') : j.status === 'paused_quiet' ? (bn ? 'রাতের নীরবতায় থেমে আছে' : 'Paused for quiet hours') : j.status === 'done' ? (bn ? 'হয়ে গেছে' : 'Done') : j.status === 'cancelled' ? (bn ? 'বাতিল হয়েছে' : 'Cancelled') : (bn ? 'অবস্থা জানা নেই' : 'Unknown')}</Text>
                    <Text style={{ opacity: 0.8, lineHeight: 20 }}>{j.message}</Text>
                    {j.result ? <Text style={{ opacity: 0.65, fontSize: 12 }}>{j.result}</Text> : null}
                    {(j.status === 'pending' || j.status === 'paused_quiet') ? (
                      <Pressable accessibilityRole="button" accessibilityLabel={bn ? 'এই কল বাতিল করুন' : 'Cancel this call'} hitSlop={6} onPress={() => void va.cancelScheduledCall(j.id).then(() => sched.reload()).catch((e) => showSnackbar(e instanceof Error ? e.message : (bn ? 'বাতিল করা যায়নি' : 'Could not cancel'), errTone(e)))} style={({ pressed }) => ({ alignSelf: 'flex-start', minHeight: 48, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 999, backgroundColor: colors.surfaceMuted, opacity: pressed ? 0.85 : 1 })}>
                        <Text style={{ color: colors.danger, fontSize: 13.5, fontWeight: '700' }}>{bn ? 'বাতিল করুন' : 'Cancel'}</Text>
                      </Pressable>
                    ) : null}
                  </View>
                ))}
              </View>
            )}
          </Card>

          <Card icon="shield-check-outline" title={bn ? 'ওয়েব থেকে দেখা ও ফোনের সুরক্ষা' : 'Web access and phone safety'}>
            <View style={{ gap: 6 }}>
              <Text style={{ lineHeight: 22 }}>
                {bridge.biometricStrong ? '✓' : '○'} {bn ? 'শক্তিশালী আঙুলের ছাপ সুরক্ষা' : 'Strong fingerprint protection'} · {bridge.strongBox ? (bn ? 'সবচেয়ে শক্তিশালী সুরক্ষা ✓' : 'Strongest protection ✓') : (bn ? 'সাধারণ সুরক্ষা' : 'Standard protection')}
              </Text>
              <Text style={{ lineHeight: 22 }}>
                {bridge.batteryExempt ? '✓' : '○'} {bn ? 'ব্যাটারির ছাড়' : 'Battery exemption'} · {bridge.notificationAccess ? '✓' : '○'} {bn ? 'বিজ্ঞপ্তি পড়া' : 'Notifications'} · {bridge.fullScreen ? '✓' : '○'} {bn ? 'পুরো পর্দার অ্যালার্ম' : 'Full-screen alarm'}
              </Text>
              <Text style={{ lineHeight: 22 }}>
                {audit.data?.verified ? '✓' : '⚠'} {bn ? `বদলানো যায় না এমন হিসাবের খাতা (${num(audit.data?.total ?? 0, true)}টি লেখা)` : `Tamper-proof record (${audit.data?.total ?? 0} entries)`}
              </Text>
              <Pressable onPress={() => void va.mintMissionSession().then((r) => setMcToken(r.token)).catch((e) => showSnackbar(e instanceof Error ? e.message : '', errTone(e)))} style={({ pressed }) => [{ marginTop: 6, minHeight: 48, justifyContent: 'center', alignItems: 'center', borderRadius: 999, paddingHorizontal: 14, borderWidth: 1, borderColor: colors.borderStrong }, pressed && { opacity: 0.85 }]}>
                <Text style={{ fontWeight: '600' }}>{bn ? '১৫ মিনিটের ওয়েবে ঢোকার কোড নিন' : 'Get a 15-minute web sign-in code'}</Text>
              </Pressable>
              {mcToken ? <Text selectable style={{ fontSize: 12, opacity: 0.85 }}>{mcToken}</Text> : null}
              <Pressable onPress={() => void speakBriefing(`${d.identity}। চালু আছে ${on.length}টি সুবিধা। আজকের নামাজ ${d.prayer_today.in_prayer ? (PRAYER_BN[d.prayer_today.in_prayer] ?? d.prayer_today.in_prayer) : 'স্বাভাবিক সময়'}।`, true)} style={({ pressed }) => [{ marginTop: 4, minHeight: 48, justifyContent: 'center', alignItems: 'center', borderRadius: 999, paddingHorizontal: 14, borderWidth: 1, borderColor: colors.borderStrong }, pressed && { opacity: 0.85 }]}>
                <Text style={{ fontWeight: '600' }}>{bn ? 'সারাংশ শুনুন' : 'Hear the summary'}</Text>
              </Pressable>
              <Field label={bn ? 'সরাসরি সিম থেকে কল পরীক্ষা' : 'Direct SIM call test'} value={callNum} onChangeText={setCallNum} placeholder="01..." keyboardType="phone-pad" />
              <Pressable disabled={!callNum.trim()} onPress={() => { const r = callDirect(callNum.trim()); if (!r.ok) showSnackbar(r.error ?? (bn ? 'কল করা যায়নি' : 'Could not call'), 'danger'); else showSnackbar(bn ? `${num(r.number ?? callNum, true)} নম্বরে কল হচ্ছে` : `Calling ${r.number ?? callNum}`, 'success'); }} style={({ pressed }) => [{ marginTop: 2, minHeight: 48, justifyContent: 'center', alignItems: 'center', borderRadius: 999, paddingHorizontal: 14, borderWidth: 1, borderColor: colors.borderStrong, opacity: !callNum.trim() ? 0.45 : pressed ? 0.85 : 1 }]}>
                <Text style={{ fontWeight: '600' }}>{bn ? 'এখনই সরাসরি কল করুন' : 'Place direct call'}</Text>
              </Pressable>
            </View>
          </Card>
        </>
      ) : null}
    </Page>
  );
}
