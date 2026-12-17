import { useRef, useState } from 'react';
import * as Clipboard from 'expo-clipboard';
import { Pressable, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { AppText as Text } from '../src/ui/AppText';
import { AppIcon, type IconName } from '../src/ui/AppIcon';
import { useKit } from '../src/ui/AppKit';
import { useAppFeedback } from '../src/ui/AppFeedback';
import { NocturneSwitch } from '../src/ui/nocturne/NocturnePrimitives';
import { fonts } from '../src/theme';
import { clearApiCache, errTone, va, type CallLineStatus } from '../src/va/api';
import { callDirect, getStatus, speakBriefing } from '../modules/va-bridge';
import { useLoad } from '../src/va/hooks';
import { useShell } from '../src/va/shell';
import { Page, Status } from '../src/va/Page';
import { num } from '../src/va/bd';
import { GlassInput, Pill, RoundIcon, Section, Tag, useKitColors } from '../src/va/ui/Kit';

const PRAYER_BN: Record<string, string> = { fajr: 'ফজর', sunrise: 'সূর্যোদয়', dhuhr: 'যোহর', asr: 'আসর', maghrib: 'মাগরিব', isha: 'এশা' };
const PRAYER_ICON: Record<string, IconName> = { fajr: 'weather-night', sunrise: 'weather-sunset-up', dhuhr: 'white-balance-sunny', asr: 'weather-partly-cloudy', maghrib: 'weather-sunset-down', isha: 'moon-waning-crescent' };

type CallLineCfg = { number?: string; sip_server?: string; sip_username?: string; livekit_url?: string; livekit_api_key?: string };

/** One line of "done / not yet" with an icon instead of ✓ / ○. */
function Check({ ok, text, warn }: { ok: boolean; text: string; warn?: boolean }) {
  const { pal, ctx } = useKitColors();
  return (
    <View style={st.row}>
      <AppIcon name={ok ? 'check-circle' : warn ? 'alert-circle-outline' : 'circle-outline'} size={18} color={ok ? ctx.emerald.base : warn ? ctx.gold.base : pal.textMuted} />
      <Text style={[st.body, { color: ok ? pal.textPrimary : pal.textSecondary, flex: 1 }]}>{text}</Text>
    </View>
  );
}

/** A switch row: icon, title, short help, switch. */
function SwitchRow({ icon, label, hint, value, onChange, tone = 'emerald' }: { icon: IconName; label: string; hint?: string; value: boolean; onChange: (v: boolean) => void; tone?: 'emerald' | 'danger' }) {
  const { pal, ctx } = useKitColors();
  return (
    <View style={st.row}>
      <View style={[st.icon, { backgroundColor: ctx[tone].soft, borderColor: ctx[tone].border }]}>
        <AppIcon name={icon} size={18} color={ctx[tone].base} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[st.label, { color: pal.textPrimary }]}>{label}</Text>
        {hint ? <Text style={[st.small, { color: pal.textMuted }]}>{hint}</Text> : null}
      </View>
      <NocturneSwitch value={value} onChange={onChange} accessibilityLabel={label} />
    </View>
  );
}

/** The call-line form. Seeded from the saved config (passwords never come back from the server —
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
  const kept = bn ? 'আগে দেওয়া আছে — বদলাতে চাইলে নতুনটা লিখুন' : 'Already saved — type a new one only to change it';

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
      showSnackbar(bn ? 'কলের লাইন রাখা হয়েছে' : 'Call settings saved', 'success');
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
    <View style={{ gap: 10 }}>
      <GlassInput label={bn ? 'নম্বর' : 'Number'} value={number} onChangeText={setNumber} keyboardType="phone-pad" />
      <GlassInput label={bn ? 'লাইনের ঠিকানা' : 'Line address (SIP)'} value={sipServer} onChangeText={setSipServer} placeholder="sip.brilliant.com.bd" keyboardType="url" />
      <GlassInput label={bn ? 'লাইনের নাম' : 'Line name (SIP username)'} value={sipUser} onChangeText={setSipUser} />
      <GlassInput label={bn ? 'লাইনের পাসওয়ার্ড' : 'Line password (SIP)'} value={sipPass} onChangeText={setSipPass} secure placeholder={cl?.sip_set ? kept : undefined} />
      <GlassInput label={bn ? 'কল চালানোর ঠিকানা' : 'Call service address (LiveKit)'} value={lkUrl} onChangeText={setLkUrl} placeholder="wss://…" keyboardType="url" />
      <GlassInput label={bn ? 'কল চালানোর চাবি' : 'Call service key (LiveKit)'} value={lkKey} onChangeText={setLkKey} secure />
      <GlassInput label={bn ? 'কল চালানোর গোপন চাবি' : 'Call service secret (LiveKit)'} value={lkSecret} onChangeText={setLkSecret} secure placeholder={cl?.livekit_set ? kept : undefined} />
      <View style={st.row}>
        <Pill flex tone="neutral" icon="close" label={bn ? 'বাতিল' : 'Cancel'} onPress={onSaved} />
        <Pill flex tone="primary" icon="content-save-outline" label={bn ? 'রাখুন' : 'Save'} loading={savingCall} onPress={() => void saveCall()} />
      </View>
      {cl ? (
        <View style={{ gap: 6 }}>
          <Check ok={cl.sip_set} text={bn ? 'Brilliant লাইনের তথ্য দেওয়া হয়েছে' : 'Brilliant line details saved'} />
          <Check ok={cl.livekit_set} text={bn ? 'কল চালানোর তথ্য দেওয়া হয়েছে' : 'Call service details saved'} />
          <Check ok={cl.trunk_connected} text={bn ? 'লাইন সহকারীর সাথে যুক্ত' : 'Line connected'} />
          {cl.missing.length ? <Check ok={false} warn text={bn ? 'কিছু তথ্য এখনো বাকি — ওপরের ঘরগুলো পূরণ করুন।' : 'Some details are still missing — fill in the boxes above.'} /> : null}
        </View>
      ) : null}
      <Pill tone="gold" icon="phone-in-talk-outline" label={bn ? 'লাইন যুক্ত করুন' : 'Connect the line'} onPress={() => void connectLine()} />
    </View>
  );
}

/** ABO সংযোগ: the secret address ABO Enterprise pushes automation alerts and hot leads
 * to. The address is a password — it is only copied, never shown. */
function AboIntegrationCard({ bn }: { bn: boolean }) {
  const { showSnackbar } = useAppFeedback();
  const { pal } = useKitColors();
  const abo = useLoad(() => va.aboIntegrationStatus(), 'abo-integration-status', 30000);
  const a = abo.data;
  const copyUrl = () => {
    if (!a?.webhook_url) return;
    void Clipboard.setStringAsync(a.webhook_url).then(() =>
      showSnackbar(bn ? 'ঠিকানাটি কপি হয়েছে' : 'Address copied', 'success'));
  };
  return (
    <Section tone="ocean" icon="storefront-outline" title={bn ? 'ABO ওয়েবসাইটের সংযোগ' : 'ABO connection'}
      hint={bn ? 'ওয়েবসাইটে কোনো কাজে সমস্যা হলে বা নতুন গুরুত্বপূর্ণ ক্রেতা এলে সঙ্গে সঙ্গে এই অ্যাপে খবর আসবে।' : 'When an ABO automation fails or a hot lead arrives, you get a notification here right away.'}>
      {a ? (
        <>
          <View style={st.tags}>
            <Tag tone={a.configured ? 'emerald' : 'gold'} icon={a.configured ? 'check' : 'clock-outline'} label={a.configured ? (bn ? 'তৈরি আছে' : 'Ready') : (bn ? 'তৈরি হয়নি' : 'Not ready')} />
            <Tag tone="ocean" icon="email-outline" label={bn ? `মোট ${num(a.total, true)}` : `${a.total} total`} />
            {a.unread ? <Tag tone="gold" icon="email-alert-outline" label={bn ? `না পড়া ${num(a.unread, true)}` : `${a.unread} unread`} /> : null}
          </View>
          <Text style={[st.small, { color: pal.textMuted }]}>{bn ? 'শেষ খবর: ' : 'Last received: '}{a.last_received_at ? num(a.last_received_at.replace('T', ' ').slice(0, 16), bn) : (bn ? 'এখনো আসেনি' : 'none yet')}</Text>
          <Pill tone="neutral" icon="content-copy" label={bn ? 'গোপন ঠিকানা কপি করুন' : 'Copy the secret address'} onPress={copyUrl} />
          <View style={st.row}>
            <AppIcon name="lock-outline" size={15} color={pal.textMuted} />
            <Text style={[st.small, { color: pal.textMuted, flex: 1 }]}>{bn ? 'শুধু ABO ওয়েবসাইটের সেটিংসের নির্দিষ্ট ঘরে বসান — অন্য কোথাও দেবেন না।' : 'Paste it only into the named box in the ABO website settings.'}</Text>
          </View>
        </>
      ) : (
        <Text style={[st.small, { color: pal.textMuted }]}>{abo.error ?? (bn ? 'তথ্য আসছে…' : 'Loading…')}</Text>
      )}
    </Section>
  );
}

/**
 * "সব ব্যবস্থা": emergency stop, auto-reply switches, call line, prayer times,
 * scheduled calls and phone safety — one page, each part in its own glass box.
 */
export default function MasterPlanScreen() {
  const { bn } = useKit();
  const { pal, ctx } = useKitColors();
  const { showSnackbar } = useAppFeedback();
  const stt = useLoad(() => va.masterPlanStatus(), 'master-plan-status', 30000);
  const brain = useLoad(() => va.brainStatus(), 'brain-status', 20000);
  const acfg = useLoad(() => va.assistantConfig(), 'assistant-config-mp', 30000);
  const sched = useLoad(() => va.scheduledCalls(), 'mp-scheduled', 20000);
  const audit = useLoad(() => va.auditChain(), 'mp-audit', 30000);
  const [mcToken, setMcToken] = useState('');
  const [callNum, setCallNum] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showAgents, setShowAgents] = useState(false);
  const [showLine, setShowLine] = useState(false);
  const [stopBusy, setStopBusy] = useState(false);
  const d = stt.data;
  const b = brain.data;
  const c = acfg.data?.config;
  const bridge = getStatus();
  const on = (d?.switches ?? []).filter((s) => s.on);
  const off = (d?.switches ?? []).filter((s) => !s.on);
  const ink = { color: pal.textPrimary };
  const muted = { color: pal.textMuted };

  const saveChain = useRef<Promise<void>>(Promise.resolve());

  const savePatch = async (patch: Record<string, unknown>) => {
    const next = saveChain.current.then(async () => {
      try {
        await va.saveConfig(patch);
        clearApiCache();
        useShell.getState().refresh();
        await acfg.reload();
        await stt.reload();
        showSnackbar(bn ? 'রাখা হয়েছে' : 'Saved', 'success');
      } catch (e) {
        showSnackbar(e instanceof Error ? e.message : '', errTone(e));
      }
    });
    saveChain.current = next;
    return next;
  };

  const cl = d?.call_line;
  const reloadAll = () => { void acfg.reload(); void stt.reload(); };
  const tgAuto = (c?.channels?.telegram?.enabled ?? false) && (c?.channels?.telegram?.auto ?? false);
  // The connections page can stop Telegram as a whole; then this switch has nothing to answer.
  const tgStopped = (c as unknown as { platforms?: Record<string, { enabled?: boolean }> } | undefined)?.platforms?.telegram?.enabled === false;
  const smsAuto = (c?.channels?.device?.enabled ?? false) && (c?.channels?.device?.auto_sms ?? false);
  const liveCallOn = c?.master_plan?.live_call ?? cl?.switch_on ?? false;
  const schedItems = sched.data?.items ?? [];
  const schedOpen = schedItems.filter((j) => j.status === 'pending' || j.status === 'paused_quiet').length;
  const jobState = (s: string) => (s === 'pending' ? { t: bn ? 'অপেক্ষায়' : 'Waiting', tone: 'ocean' as const, icon: 'clock-outline' as const }
    : s === 'paused_quiet' ? { t: bn ? 'রাতের নীরবতায় থেমে' : 'Paused for quiet hours', tone: 'gold' as const, icon: 'weather-night' as const }
      : s === 'done' ? { t: bn ? 'হয়ে গেছে' : 'Done', tone: 'emerald' as const, icon: 'check' as const }
        : s === 'cancelled' ? { t: bn ? 'বাতিল' : 'Cancelled', tone: 'danger' as const, icon: 'close' as const }
          : { t: bn ? 'জানা নেই' : 'Unknown', tone: 'ocean' as const, icon: 'help' as const });

  const toggleStop = (v: boolean) => {
    if (stopBusy) return;
    setStopBusy(true);
    void va.emergencyStop(v)
      .then((r) => {
        clearApiCache();
        useShell.getState().refresh();
        void brain.reload();
        void stt.reload();
        showSnackbar(r.note, r.emergency_stop ? 'warning' : 'success');
      })
      .catch((e) => showSnackbar(e instanceof Error ? e.message : '', errTone(e)))
      .finally(() => setStopBusy(false));
  };

  return (
    <Page title={bn ? 'সব ব্যবস্থা' : 'Everything'} subtitle={bn ? 'বার্তা, কল, কাজ — সব এক নজরে' : 'Messages, calls and work at a glance'} back={bn ? 'সেটিং' : 'Settings'} onRefresh={() => { void stt.reload(); void acfg.reload(); }} refreshing={stt.loading && !!d} bottomPadding={48}>
      <Status loading={stt.loading && !d} error={d ? null : stt.error} onRetry={stt.reload} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />
      {d ? (
        <View style={{ gap: 12 }}>
          {b ? (
            <View style={[st.stop, { backgroundColor: b.emergency_stop ? ctx.danger.soft : pal.glass, borderColor: b.emergency_stop ? ctx.danger.border : pal.glassBorder }]}>
              <SwitchRow tone="danger" icon="shield-alert-outline" label={bn ? 'জরুরি সব থামান' : 'Emergency stop'}
                hint={bn ? 'চালু করলে সহকারী নিজে থেকে কোনো বার্তা পাঠাবে না, কলও করবে না।' : 'Halts all auto-sending and live actions immediately.'}
                value={b.emergency_stop} onChange={toggleStop} />
            </View>
          ) : null}

          <Section fold icon="account-circle-outline" title={bn ? 'সহকারীর পরিচয়' : 'Assistant identity'}>
            <Text style={[st.body, ink]}>{d.identity}</Text>
          </Section>

          {b ? (
            <Section fold tone="emerald" icon="brain" title={bn ? 'সহকারীর মূল বুদ্ধি' : 'Central brain'}>
              <View style={st.tags}>
                <Tag tone={b.emergency_stop ? 'danger' : b.enabled ? 'emerald' : 'gold'} icon={b.emergency_stop ? 'hand-back-right-outline' : b.enabled ? 'check' : 'shield-outline'} label={b.emergency_stop ? (bn ? 'থামানো আছে' : 'Stopped') : b.enabled ? (bn ? 'সচল' : 'Active') : (bn ? 'নিরাপদে চলছে' : 'Safe mode')} />
                <Tag tone="ocean" icon="toggle-switch-outline" label={bn ? `সুইচ ${num(b.switches_on, true)}/${num(b.switches_total, true)}` : `Switches ${b.switches_on}/${b.switches_total}`} />
                <Tag tone="gold" icon="home-heart" label={bn ? 'পরিবার সবার আগে' : 'Family first'} />
              </View>
              <View style={st.row}>
                <Pill flex tone="neutral" icon={showAgents ? 'chevron-up' : 'account-group-outline'} label={bn ? `সহায়ক ${num(b.agents.length, true)}টি` : `${b.agents.length} helpers`} onPress={() => setShowAgents((v) => !v)} />
                <Pill flex tone="neutral" icon="gavel" label={bn ? 'নিয়ম' : 'Rules'} onPress={() => router.push('/rules' as never)} />
              </View>
              {showAgents ? (
                <View style={{ gap: 6 }}>
                  {b.agents.map((ag) => (
                    <View key={ag.id} style={[st.item, { backgroundColor: pal.glass, borderColor: pal.glassBorder }]}>
                      <Text style={[st.label, ink]}>{bn ? ag.bn : ag.en}</Text>
                      <Text style={[st.small, muted]}>{ag.task} · {ag.scope}</Text>
                    </View>
                  ))}
                </View>
              ) : null}
            </Section>
          ) : null}

          <Section fold icon="forum-outline" title={bn ? 'নিজে উত্তর' : 'Automatic replies'}>
            <SwitchRow icon="send-outline" label={bn ? 'Telegram-এ নিজে উত্তর' : 'Telegram: replies by itself'} hint={tgStopped ? (bn ? 'সংযোগ পাতায় Telegram বন্ধ আছে, তাই এখন কোনো উত্তর যায় না।' : 'Telegram is off on the connections page, so nothing is sent now.') : (bn ? 'বন্ধ থাকলে শুধু আপনাকে জানাবে।' : 'Off: only tells you.')} value={tgAuto} onChange={(v) => void savePatch({ channels: { telegram: { enabled: true, auto: v } } })} />
            <SwitchRow icon="message-text-outline" label={bn ? 'SMS-এ নিজে উত্তর' : 'SMS: replies by itself'} hint={bn ? 'ব্যাংকের কোড বা টাকার SMS-এ কখনো নয়। বন্ধ থাকলে শুধু জমা রাখবে।' : 'Never bank or code SMS. Off: only keeps them.'} value={smsAuto} onChange={(v) => void savePatch({ channels: { device: { enabled: true, auto_sms: v } } })} />
            <Pill tone="neutral" icon="link-variant" label={bn ? 'সংযোগ' : 'Connections'} onPress={() => router.push('/channels' as never)} />
          </Section>

          {/* Plan §8 (2026-12-17): AI calling stays hidden while its switch is off; shown when on, so it can be switched off. */}
          {liveCallOn ? (
            <Section fold tone="gold" icon="phone-outline" title={bn ? 'কলের লাইন' : 'Call line'}>
              <SwitchRow icon="phone-outline" label={bn ? 'সরাসরি কল চালু' : 'Live calls on'} hint={bn ? 'বন্ধ থাকলে কোনো কল হবে না — সব তথ্য দেওয়া থাকলেও।' : 'No call happens while this is off.'} value={liveCallOn} onChange={(v) => void savePatch({ master_plan: { live_call: v } })} />
              <Pill tone="neutral" icon={showLine ? 'chevron-up' : 'cog-outline'} label={bn ? 'লাইনের তথ্য' : 'Line details'} onPress={() => setShowLine((v) => !v)} />
              {showLine ? (
                <>
                  <Text style={[st.small, muted]}>{bn ? 'Brilliant থেকে পাওয়া তথ্য নিচে বসান। ফোন বন্ধ থাকলেও এই নম্বরে কল এলে সহকারী ধরবে ও কথা বলবে।' : 'Paste the details from Brilliant. Even with the phone off, the assistant answers calls to this number.'}</Text>
                  {c ? <CallSettingsForm key={`${c.call_line?.number ?? ''}|${c.call_line?.sip_server ?? ''}|${cl?.trunk_id ?? ''}`} bn={bn} line={c.call_line ?? {}} cl={cl} onSaved={reloadAll} /> : null}
                  <View style={[st.item, { backgroundColor: pal.glass, borderColor: pal.glassBorder }]}>
                    <Text style={[st.label, ink]}>{bn ? 'সিম থেকে এই লাইনে পাঠাতে ডায়াল করুন' : 'To forward your SIM, dial'}</Text>
                    <Text style={[st.small, muted]}>{bn ? 'না ধরলে **61*নম্বর# · ব্যস্ত থাকলে **67*নম্বর# · ফোন বন্ধ থাকলে **62*নম্বর# · সব বন্ধ ##002#' : 'No answer **61*number# · busy **67*number# · phone off **62*number# · cancel all ##002#'}</Text>
                  </View>
                </>
              ) : null}
            </Section>
          ) : null}

          <Section fold icon="mosque" title={bn ? 'আজকের নামাজের সময়' : "Today's prayer times"}>
            <View style={st.prayerGrid}>
              {Object.entries(d.prayer_today.times).map(([k, v]) => {
                const now = d.prayer_today.in_prayer === k;
                return (
                  <View key={k} style={[st.prayer, { backgroundColor: now ? ctx.emerald.soft : pal.glass, borderColor: now ? ctx.emerald.border : pal.glassBorder }]}>
                    <AppIcon name={PRAYER_ICON[k] ?? 'clock-outline'} size={18} color={now ? ctx.emerald.base : ctx.gold.base} />
                    <Text style={[st.small, muted]} numberOfLines={1}>{bn ? (PRAYER_BN[k] ?? k) : k}</Text>
                    <Text style={[st.label, ink]} numberOfLines={1}>{num(v, bn)}</Text>
                  </View>
                );
              })}
            </View>
            {d.prayer_today.in_prayer ? <Tag tone="emerald" icon="mosque" label={bn ? `এখন ${PRAYER_BN[d.prayer_today.in_prayer] ?? d.prayer_today.in_prayer}-এর সময়` : `Prayer time now (${d.prayer_today.in_prayer})`} /> : null}
            <Pill tone="neutral" icon="calendar-clock" label={bn ? 'দিনের রুটিন' : 'Daily routine'} onPress={() => router.push('/routine' as never)} />
          </Section>

          <Section fold icon="calendar-clock" title={bn ? `আগে ঠিক করা কল${schedOpen ? ` · ${num(schedOpen, true)}টি বাকি` : ''}` : 'Scheduled calls'}>
            {schedItems.length === 0 ? (
              <Text style={[st.small, muted]}>{bn ? 'সহকারীকে মুখে বলে বা লিখে সময় ঠিক করলে এখানে দেখাবে।' : 'Voice/text scheduled calls appear here.'}</Text>
            ) : schedItems.slice(0, 8).map((j) => {
              const js = jobState(j.status);
              const open = j.status === 'pending' || j.status === 'paused_quiet';
              return (
                <View key={j.id} style={[st.item, { backgroundColor: pal.glass, borderColor: pal.glassBorder }]}>
                  <View style={st.row}>
                    <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                      <Text style={[st.label, ink]} numberOfLines={1}>{j.name}</Text>
                      <View style={st.tags}>
                        <Tag tone="ocean" icon="clock-outline" label={num(j.when_iso.slice(0, 16).replace('T', ' '), bn)} />
                        <Tag tone={js.tone} icon={js.icon} label={js.t} />
                      </View>
                    </View>
                    {open ? <RoundIcon icon="close" tone="danger" size={38} accessibilityLabel={bn ? 'এই কল বাতিল করুন' : 'Cancel this call'} onPress={() => void va.cancelScheduledCall(j.id).then(() => sched.reload()).catch((e) => showSnackbar(e instanceof Error ? e.message : (bn ? 'বাতিল করা যায়নি' : 'Could not cancel'), errTone(e)))} /> : null}
                  </View>
                  <Text style={[st.body, { color: pal.textSecondary }]}>{j.message}</Text>
                  {j.result ? <Text style={[st.small, muted]}>{j.result}</Text> : null}
                </View>
              );
            })}
          </Section>

          <Section fold icon="shield-check-outline" title={bn ? 'ফোনের সুরক্ষা' : 'Phone safety'}>
            <Check ok={!!bridge.biometricStrong} text={bn ? `আঙুলের ছাপ সুরক্ষা · ${bridge.strongBox ? 'সবচেয়ে শক্তিশালী' : 'সাধারণ'}` : `Fingerprint protection · ${bridge.strongBox ? 'strongest' : 'standard'}`} />
            <Check ok={!!bridge.batteryExempt} text={bn ? 'ব্যাটারি বাঁচানো থেকে ছাড়' : 'Battery exemption'} />
            <Check ok={!!bridge.notificationAccess} text={bn ? 'বিজ্ঞপ্তি পড়ার অনুমতি' : 'Notification access'} />
            <Check ok={!!bridge.fullScreen} text={bn ? 'পুরো পর্দার অ্যালার্ম' : 'Full-screen alarm'} />
            <Check ok={!!audit.data?.verified} warn={!audit.data?.verified} text={bn ? `বদলানো যায় না এমন হিসাবের খাতা (${num(audit.data?.total ?? 0, true)}টি লেখা)` : `Tamper-proof record (${audit.data?.total ?? 0} entries)`} />
            <View style={st.row}>
              <Pill flex tone="neutral" icon="web" label={bn ? 'ওয়েবে ঢোকার কোড' : 'Web code'} onPress={() => void va.mintMissionSession().then((r) => setMcToken(r.token)).catch((e) => showSnackbar(e instanceof Error ? e.message : '', errTone(e)))} />
              <Pill flex tone="neutral" icon="volume-high" label={bn ? 'সারাংশ শুনুন' : 'Hear summary'} onPress={() => void speakBriefing(`${d.identity}। চালু আছে ${on.length}টি সুবিধা। আজকের নামাজ ${d.prayer_today.in_prayer ? (PRAYER_BN[d.prayer_today.in_prayer] ?? d.prayer_today.in_prayer) : 'স্বাভাবিক সময়'}।`, true)} />
            </View>
            {mcToken ? (
              <View style={[st.item, { backgroundColor: ctx.gold.soft, borderColor: ctx.gold.border }]}>
                <Text style={[st.small, muted]}>{bn ? '১৫ মিনিট চলবে' : 'Valid for 15 minutes'}</Text>
                <Text selectable style={[st.small, ink]}>{mcToken}</Text>
              </View>
            ) : null}
            <View style={st.row}>
              <View style={{ flex: 1 }}>
                <GlassInput value={callNum} onChangeText={setCallNum} placeholder={bn ? 'সিম থেকে কল পরীক্ষা: 01…' : 'SIM call test: 01…'} keyboardType="phone-pad" />
              </View>
              <RoundIcon icon="phone" tone="primary" size={46} disabled={!callNum.trim()} accessibilityLabel={bn ? 'এখনই সরাসরি কল করুন' : 'Place direct call'}
                onPress={() => { const r = callDirect(callNum.trim()); if (!r.ok) showSnackbar(r.error ?? (bn ? 'কল করা যায়নি' : 'Could not call'), 'danger'); else showSnackbar(bn ? `${num(r.number ?? callNum, true)} নম্বরে কল হচ্ছে` : `Calling ${r.number ?? callNum}`, 'success'); }} />
            </View>
          </Section>

          <Pressable accessibilityRole="button" accessibilityState={{ expanded: showAdvanced }} onPress={() => setShowAdvanced((v) => !v)}
            style={({ pressed }) => [st.more, { backgroundColor: pal.glass, borderColor: pal.glassBorder }, pressed && { opacity: 0.85 }]}>
            <AppIcon name="view-list-outline" size={20} color={ctx.emerald.base} />
            <Text style={[st.name, ink, { flex: 1 }]}>{bn ? `বিস্তারিত ব্যবস্থা · ${num(on.length, true)}টি চালু` : `Details · ${on.length} on`}</Text>
            <AppIcon name={showAdvanced ? 'chevron-up' : 'chevron-down'} size={20} color={pal.textMuted} />
          </Pressable>

          {showAdvanced ? (
            <>
              <AboIntegrationCard bn={bn} />
              <Section fold tone="emerald" icon="check-circle-outline" title={bn ? `চালু আছে · ${num(on.length, true)}` : `On · ${on.length}`}>
                {on.map((s) => <Check key={s.name} ok text={s.note} />)}
              </Section>
              <Section fold icon="pause-circle-outline" title={bn ? 'তৈরি, কিন্তু বন্ধ' : 'Ready but off'} hint={bn ? 'আপনি চালু করলে চলবে।' : 'They run once you switch them on.'}>
                {off.map((s) => <Check key={s.name} ok={false} text={s.note} />)}
                <Check ok={d.live_call.switch_on && d.live_call.env_ready} text={bn
                  ? `সরাসরি কল: সুইচ ${d.live_call.switch_on ? 'চালু' : 'বন্ধ'} · সহকারীর দিকের তথ্য ${d.live_call.env_ready ? 'ঠিক আছে' : 'এখনো বাকি'}`
                  : `Live calls: switch ${d.live_call.switch_on ? 'on' : 'off'} · details ${d.live_call.env_ready ? 'ready' : 'missing'}`} />
                <Pill tone="neutral" icon="gavel" label={bn ? 'নিয়ম' : 'Rules'} onPress={() => router.push('/rules' as never)} />
              </Section>
            </>
          ) : null}
        </View>
      ) : null}
    </Page>
  );
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  icon: { width: 36, height: 36, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 15, lineHeight: 21, fontFamily: fonts.bold },
  label: { fontSize: 14, lineHeight: 20, fontFamily: fonts.bold },
  body: { fontSize: 13.5, lineHeight: 21, fontFamily: fonts.regular },
  small: { fontSize: 12.5, lineHeight: 19, fontFamily: fonts.medium },
  stop: { borderRadius: 18, borderWidth: 1, padding: 13 },
  item: { borderRadius: 14, borderWidth: 1, padding: 11, gap: 6 },
  prayerGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  prayer: { width: '31%', flexGrow: 1, alignItems: 'center', gap: 2, paddingVertical: 10, borderRadius: 14, borderWidth: 1 },
  more: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 54, paddingHorizontal: 14, borderRadius: 18, borderWidth: 1 },
});
