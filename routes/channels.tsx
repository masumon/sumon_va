import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { AppText as Text } from '../src/ui/AppText';
import { AppIcon } from '../src/ui/AppIcon';
import { useKit } from '../src/ui/AppKit';
import { NocturneSwitch } from '../src/ui/nocturne/NocturnePrimitives';
import { fonts } from '../src/theme';
import { Choices, GlassInput, Pill, Section, Tag, useKitColors } from '../src/va/ui/Kit';
import { useAppFeedback } from '../src/ui/AppFeedback';
import { ConnectGuide } from '../src/va/ConnectGuide';
import { formatBangladeshNumber } from '../src/i18n/date-time';
import { va, errTone } from '../src/va/api';
import { useLoad, useAppActive } from '../src/va/hooks';
import { Page } from '../src/va/Page';
import { KEPT_MODULES, notOnPhone, settingsKeyOf, type CustomApp, type ModuleDef } from '../src/va/modules';
import { BrandLogo } from '../src/va/BrandLogo';
import { useShell } from '../src/va/shell';
import { getStatus, installedApps, isInstalled, setPackages } from '../modules/va-bridge';
import { computeChecks, verdict } from '../src/va/connect';

/** মাধ্যম ও অ্যাপ: কোন মাধ্যম সচল, কোনটি যুক্ত করা বাকি — সচলগুলো সবার ওপরে। */

export default function ModulesScreen() {
  const { bn, language } = useKit();
  const { pal, ctx } = useKitColors();
  const [moreOpen, setMoreOpen] = useState(false);
  const { showSnackbar } = useAppFeedback();
  const n = (v: number) => formatBangladeshNumber(v, language);
  const customApps = useShell((st) => st.customApps);
  const setCustomApps = useShell((st) => st.setCustomApps);
  // Owner 2026-12-17: only WhatsApp Business (+ the Telegram bot for login & urgent alerts). Every other app is gone.
  const modules = useMemo<ModuleDef[]>(() => KEPT_MODULES, []);
  const moduleKeys = modules.map((m) => m.key).join(',');
  const overview = useLoad(() => va.overview(), 'overview', 20000);
  const cfg = useLoad(() => va.assistantConfig(), 'assistant-config', 60000);
  // নিজের যোগ করা অ্যাপ সার্ভারে রাখা থাকে — এখানে এলে তালিকায় ফিরিয়ে আনা হয়।
  useEffect(() => {
    const saved = (cfg.data?.config as unknown as { custom_platforms?: CustomApp[] } | undefined)?.custom_platforms;
    if (Array.isArray(saved) && JSON.stringify(saved) !== JSON.stringify(customApps)) setCustomApps(saved);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfg.data]);
  // Throttled batches of 2 modules (<= 6 concurrent calls) so the 6-thread native bridge pool is never starved.
  const counts = useLoad(async () => {
    const out: { key: string; waiting: number; urgent: number; total: number }[] = [];
    for (let i = 0; i < modules.length; i += 2) {
      const batch = modules.slice(i, i + 2);
      // Phone audit 2026-12-16: one slow/failed way must not keep the whole page on "দেখছি…" — it just shows zero.
      const res = await Promise.all(batch.map(async (m) => {
        try {
          const [w, u, all] = await Promise.all([
            va.contacts('waiting', '', 1, m.sources),
            va.contacts('urgent', '', 1, m.sources),
            va.contacts('all', '', 1, m.sources),
          ]);
          return { key: m.key, waiting: w.total, urgent: u.total, total: all.total };
        } catch {
          return { key: m.key, waiting: 0, urgent: 0, total: 0 };
        }
      }));
      out.push(...res);
    }
    return out;
  }, `module-counts:${moduleKeys}`, 60000);
  const chans = useLoad(() => va.channels(), 'channels', 30000);
  const active = useAppActive(); // asked again every time the app comes back, so installing/removing an app shows at once
  const missing = useMemo(() => (active ? notOnPhone(modules, isInstalled) : new Set<string>()), [active, modules]);
  const [pick, setPick] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [appQ, setAppQ] = useState('');
  const [adding, setAdding] = useState<string | null>(null);
  const by = new Map((counts.data ?? []).map((c) => [c.key, c]));
  const platforms = (cfg.data?.config as unknown as { platforms?: Record<string, { enabled?: boolean }> } | undefined)?.platforms;

  const toggleEnabled = async (m: ModuleDef, on: boolean) => {
    try {
      await va.saveAssistantConfig({ platforms: { [settingsKeyOf(m)]: { enabled: on } } });
      await cfg.reload();
      showSnackbar(on ? (bn ? `${m.bn} চালু হয়েছে` : `${m.en} turned on`) : (bn ? `${m.bn} বন্ধ হয়েছে` : `${m.en} turned off`), 'success');
    } catch (e) {
      showSnackbar(e instanceof Error ? e.message : (bn ? 'বদলানো যায়নি। আবার চেষ্টা করুন।' : 'Could not change it. Please try again.'), errTone(e));
    }
  };

  const knownPkgs = useMemo(() => new Set(modules.flatMap((m) => (m.apps ?? []).map((a) => a.pkg))), [modules]);
  const phoneApps = useMemo(() => {
    if (!addOpen) return [];
    const q = appQ.trim().toLowerCase();
    return installedApps()
      .filter((a) => a.pkg && a.label && !knownPkgs.has(a.pkg))
      .filter((a) => !q || a.label.toLowerCase().includes(q))
      .slice(0, 30);
  }, [addOpen, appQ, knownPkgs]);

  const addCustomApp = async (app: { pkg: string; label: string }) => {
    if (adding) return;
    setAdding(app.pkg);
    try {
      const entry: CustomApp = { key: `custom-${app.pkg.replace(/[^a-z0-9]+/gi, '-')}`, name: app.label, packages: [app.pkg] };
      const next = [...customApps.filter((x) => x.key !== entry.key), entry];
      await va.saveAssistantConfig({ custom_platforms: next });
      setCustomApps(next);
      const watched = new Set(getStatus().packages);
      watched.add(app.pkg);
      setPackages([...watched]);
      showSnackbar(bn ? `${app.label} যোগ হয়েছে` : `${app.label} added`, 'success');
      setAddOpen(false);
      setAppQ('');
    } catch (e) {
      showSnackbar(e instanceof Error ? e.message : (bn ? 'যোগ করা যায়নি। আবার চেষ্টা করুন।' : 'Could not add it. Please try again.'), errTone(e));
    } finally {
      setAdding(null);
    }
  };

  const rows = modules.map((m) => {
    const c = by.get(m.key);
    const vd = verdict(computeChecks(m, { bridge: getStatus(), channels: chans.data ?? null, received: c ? c.total : 0, installed: isInstalled }));
    return { m, c, vd, enabled: platforms?.[settingsKeyOf(m)]?.enabled !== false };
  });
  const on = rows.filter((r) => r.vd !== 'off');
  const activeRows = on.filter((r) => r.enabled);
  const paused = on.filter((r) => !r.enabled);
  const off = rows.filter((r) => r.vd === 'off').sort((a, b) => Number(missing.has(a.m.key)) - Number(missing.has(b.m.key)));
  // M021: only a channel that is ON and verdict 'ok' counts as active — a
  // merely-connected channel with no message yet is not "সচল".
  const liveCount = activeRows.filter((r) => r.vd === 'ok').length;

  const statusText = (r: (typeof rows)[number]) => {
    if (!counts.data && !counts.error) return bn ? 'দেখছি…' : 'Checking…';
    if (counts.error) return bn ? 'হিসাব আনা যায়নি' : 'Could not load';
    if (!r.enabled) return bn ? 'বন্ধ' : 'Off';
    if (r.vd === 'ok') return bn ? 'সচল' : 'Active';
    return bn ? 'যুক্ত, এখনো বার্তা আসেনি' : 'Connected, no message yet';
  };

  const ink = { color: pal.textPrimary };
  const muted = { color: pal.textMuted };
  const loadingCounts = !counts.data && !counts.error;

  const stateTone = (r: (typeof rows)[number]) => (!r.enabled ? pal.textMuted : r.vd === 'ok' ? ctx.emerald.base : ctx.gold.base);

  const row = (r: (typeof rows)[number]) => {
    const { m, c } = r;
    return (
      <View key={m.key} style={[st.card, { backgroundColor: pal.glass, borderColor: r.enabled ? ctx.emerald.border : pal.glassBorder }]}>
        <View style={st.rowHead}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={bn ? m.bn : m.en}
            onPress={() => router.push({ pathname: '/m/[key]', params: { key: m.key } } as never)}
            style={({ pressed }) => [st.rowHead, { flex: 1, minWidth: 0 }, pressed && { opacity: 0.85 }]}
          >
            <View style={[st.logo, { backgroundColor: ctx.emerald.soft, borderColor: pal.glassBorder }]}>
              <BrandLogo brand={m.brand} size={30} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={[st.name, ink]}>{bn ? m.bn : m.en}</Text>
              <View style={st.stateRow}>
                <View style={[st.dot, { backgroundColor: stateTone(r) }]} />
                <Text numberOfLines={1} style={[st.small, { color: stateTone(r) }]}>{statusText(r)}</Text>
              </View>
            </View>
          </Pressable>
          <NocturneSwitch value={r.enabled} onChange={(v) => void toggleEnabled(m, v)} accessibilityLabel={bn ? `${m.bn} চালু বা বন্ধ করুন` : `Turn ${m.en} on or off`} />
        </View>
        <Text numberOfLines={2} style={[st.small, muted]}>{m.custom ? (bn ? 'নিজের যোগ করা অ্যাপ' : 'App you added') : (bn ? m.hintBn : m.hintEn)}</Text>
        {c && (c.waiting || c.urgent) ? (
          <View style={st.stateRow}>
            {c.waiting ? (
              <Tag tone="gold" icon="clock-outline" label={bn ? `${n(c.waiting)} উত্তর বাকি` : `${c.waiting} waiting`} />
            ) : null}
            {c.urgent ? (
              <Tag tone="danger" icon="alert-circle-outline" label={bn ? `${n(c.urgent)} জরুরি` : `${c.urgent} urgent`} />
            ) : null}
          </View>
        ) : null}
      </View>
    );
  };

  return (
    <Page title={bn ? 'সংযোগ' : 'Connections'} subtitle={bn ? 'কোন অ্যাপের বার্তা সহকারী দেখবে' : 'Which apps the assistant watches'} onRefresh={() => { void counts.reload(); void overview.reload(); void chans.reload(); void cfg.reload(); }} refreshing={counts.loading && !!counts.data}>
      <View style={{ gap: 12 }}>
        <View style={[st.summary, { backgroundColor: ctx.emerald.soft, borderColor: ctx.emerald.border }]}>
          <View style={[st.logo, { backgroundColor: pal.glass, borderColor: ctx.emerald.border }]}>
            <AppIcon name="link-variant" size={24} color={ctx.emerald.base} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[st.big, ink]}>{loadingCounts /* never "০টি সচল" while the counts are still coming */ ? (bn ? 'দেখছি…' : 'Checking…') : bn ? `${n(liveCount)}টি সচল` : `${liveCount} active`}</Text>
            <Text style={[st.small, muted]}>{bn ? 'যেটা বন্ধ, সেটার নতুন বার্তা আর আসবে না।' : 'A way that is off stops receiving new messages.'}</Text>
          </View>
        </View>

        {counts.error && !counts.data ? (
          <Section tone="danger" icon="wifi-off" hint={bn ? 'হিসাব আনা যায়নি। ইন্টারনেট দেখে আবার চেষ্টা করুন।' : 'Could not load the counts. Check the internet and try again.'}>
            <Pill tone="neutral" icon="refresh" label={bn ? 'আবার চেষ্টা করুন' : 'Try again'} onPress={() => void counts.reload()} />
          </Section>
        ) : null}

        {activeRows.length ? activeRows.map((r) => row(r)) : (
          <Section icon="link-off" hint={bn ? 'এখনো কোনো সংযোগ সচল নয়। নিচ থেকে একটা যুক্ত করুন।' : 'Nothing is active yet. Connect one below.'} />
        )}

        {paused.length ? (
          <>
            <View style={st.headRow}>
              <AppIcon name="pause-circle-outline" size={17} color={pal.textMuted} />
              <Text style={[st.head, ink]}>{bn ? 'বন্ধ আছে' : 'Turned off'}</Text>
            </View>
            {paused.map((r) => row(r))}
          </>
        ) : null}

        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: moreOpen }}
          onPress={() => setMoreOpen((v) => !v)}
          style={({ pressed }) => [st.more, { backgroundColor: pal.glass, borderColor: pal.glassBorder }, pressed && { opacity: 0.85 }]}
        >
          <AppIcon name="plus-circle-outline" size={20} color={ctx.emerald.base} />
          <Text style={[st.name, ink, { flex: 1 }]}>{bn ? `নতুন সংযোগ ও নিজের অ্যাপ${off.length ? ` · ${n(off.length)}টি বাকি` : ''}` : 'New connections & your own apps'}</Text>
          <AppIcon name={moreOpen ? 'chevron-up' : 'chevron-down'} size={20} color={pal.textMuted} />
        </Pressable>

        {moreOpen ? (
          <>
            {off.length ? (
              <Section icon="link-plus" title={bn ? 'যুক্ত করা বাকি' : 'Not connected yet'} hint={bn ? 'একটা বাছুন, তারপর ধাপগুলো একে একে করুন। যুক্ত হলে ওপরের তালিকায় চলে যাবে।' : 'Pick one and follow the steps. Once connected it moves up.'}>
                {off.map((r) => (
                  <Pressable
                    key={r.m.key}
                    accessibilityRole="button"
                    accessibilityLabel={(bn ? r.m.bn : r.m.en) + (bn ? ', যুক্ত করুন' : ', connect')}
                    onPress={() => router.push({ pathname: '/m/[key]', params: { key: r.m.key } } as never)}
                    style={({ pressed }) => [st.rowHead, { minHeight: 56 }, pressed && { opacity: 0.85 }]}
                  >
                    <View style={[st.logo, { backgroundColor: pal.glass, borderColor: pal.glassBorder }]}>
                      <BrandLogo brand={r.m.brand} size={28} />
                    </View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={[st.name, ink]}>{bn ? r.m.bn : r.m.en}</Text>
                      <Text style={[st.small, muted]}>{missing.has(r.m.key) ? (bn ? 'এই ফোনে অ্যাপটি নেই' : 'Not on this phone') : (bn ? 'চাপুন, ধাপে ধাপে দেখানো হবে' : 'Tap for step-by-step help')}</Text>
                    </View>
                    <AppIcon name="chevron-right" size={20} color={pal.textMuted} />
                  </Pressable>
                ))}
                <Choices<string> options={off.map((r) => r.m.key)} value={pick} labelOf={(k) => { const m = modules.find((x) => x.key === k); return (m ? (bn ? m.bn : m.en) : k) + (missing.has(k) ? (bn ? ' (ফোনে নেই)' : ' (not on phone)') : ''); }} onChange={(k) => setPick((cur) => (cur === k ? null : k))} />
                {(() => {
                  const r = off.find((x) => x.m.key === pick);
                  return r ? (
                    <View style={{ gap: 10 }}>
                      <ConnectGuide mod={r.m} channels={chans.data ?? null} received={r.c ? r.c.total : 0} onTested={() => { void counts.reload(); void chans.reload(); }} />
                      <Pill tone="neutral" icon="open-in-new" label={bn ? `${r.m.bn} পাতা খুলুন` : `Open the ${r.m.en} page`} onPress={() => router.push({ pathname: '/m/[key]', params: { key: r.m.key } } as never)} />
                    </View>
                  ) : null;
                })()}
              </Section>
            ) : null}

            <Section icon="cellphone-message" title={bn ? 'নিজের অ্যাপ যোগ করুন' : 'Add your own app'} hint={bn ? 'তালিকায় নেই এমন অ্যাপের বার্তাও সহকারী দেখতে পারবে।' : 'The assistant can also watch an app that is not in the list.'}>
              <Pill tone={addOpen ? 'neutral' : 'primary'} icon={addOpen ? 'chevron-up' : 'plus'} label={addOpen ? (bn ? 'বন্ধ করুন' : 'Close') : (bn ? 'ফোনের অ্যাপ থেকে বাছুন' : 'Pick from phone apps')} onPress={() => setAddOpen((v) => !v)} />
              {addOpen ? (
                <View style={{ gap: 8 }}>
                  <GlassInput value={appQ} onChangeText={setAppQ} placeholder={bn ? 'অ্যাপের নাম খুঁজুন' : 'Search app name'} accessibilityLabel={bn ? 'অ্যাপের নাম খুঁজুন' : 'Search app name'} />
                  {phoneApps.length === 0 ? (
                    <Text style={[st.small, muted]}>{bn ? 'এই নামে কোনো অ্যাপ পাওয়া যায়নি।' : 'No app found with that name.'}</Text>
                  ) : phoneApps.map((a) => (
                    <Pressable
                      key={a.pkg}
                      accessibilityRole="button"
                      accessibilityLabel={bn ? `${a.label} যোগ করুন` : `Add ${a.label}`}
                      disabled={adding !== null}
                      onPress={() => void addCustomApp(a)}
                      style={({ pressed }) => [st.appRow, { backgroundColor: pal.glass, borderColor: pal.glassBorder }, pressed && { opacity: 0.85 }]}
                    >
                      <AppIcon name="cellphone-message" size={22} color={ctx.emerald.base} />
                      <Text style={[st.name, ink, { flex: 1 }]} numberOfLines={1}>{a.label}</Text>
                      <AppIcon name={adding === a.pkg ? 'progress-clock' : 'plus-circle'} size={22} color={ctx.emerald.base} />
                    </Pressable>
                  ))}
                </View>
              ) : null}
            </Section>
          </>
        ) : null}
      </View>
    </Page>
  );
}

const st = StyleSheet.create({
  card: { borderRadius: 18, borderWidth: 1, padding: 14, gap: 8 },
  rowHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  logo: { width: 46, height: 46, borderRadius: 16, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 15.5, lineHeight: 22, fontFamily: fonts.bold },
  big: { fontSize: 18, lineHeight: 25, fontFamily: fonts.displayBold },
  small: { fontSize: 12.5, lineHeight: 19, fontFamily: fonts.medium },
  stateRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  summary: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 20, borderWidth: 1 },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  head: { fontSize: 15, lineHeight: 21, fontFamily: fonts.displayBold },
  more: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 54, paddingHorizontal: 14, borderRadius: 18, borderWidth: 1 },
  appRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 54, paddingHorizontal: 14, borderRadius: 16, borderWidth: 1 },
});
