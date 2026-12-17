import { useEffect, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { AppText as Text } from '../src/ui/AppText';
import { AppBadge, AppButton } from '../src/ui/AppSurface';
import { AppIcon } from '../src/ui/AppIcon';
import { Card, ChipGroup, Field, MoreBox, useKit } from '../src/ui/AppKit';
import { useAppFeedback } from '../src/ui/AppFeedback';
import { ConnectGuide } from '../src/va/ConnectGuide';
import { formatBangladeshNumber } from '../src/i18n/date-time';
import { va, errTone } from '../src/va/api';
import { useLoad, useAppActive } from '../src/va/hooks';
import { Hero } from '../src/va/Hero';
import { Page } from '../src/va/Page';
import { MODULES, customToModule, notOnPhone, settingsKeyOf, type CustomApp, type ModuleDef } from '../src/va/modules';
import { BrandLogo } from '../src/va/BrandLogo';
import { useShell } from '../src/va/shell';
import { getStatus, installedApps, isInstalled, setPackages } from '../modules/va-bridge';
import { computeChecks, verdict } from '../src/va/connect';

/** মাধ্যম ও অ্যাপ: কোন মাধ্যম সচল, কোনটি যুক্ত করা বাকি — সচলগুলো সবার ওপরে। */
const KEEP_CHANNELS = ['whatsapp-business', 'telegram'];

export default function ModulesScreen() {
  const { bn, colors, accents, language } = useKit();
  const { showSnackbar } = useAppFeedback();
  const n = (v: number) => formatBangladeshNumber(v, language);
  const customApps = useShell((st) => st.customApps);
  const setCustomApps = useShell((st) => st.setCustomApps);
  // Owner 2026-12-17: only WhatsApp Business (+ the Telegram bot for login & urgent alerts). Every other app is gone.
  const modules = useMemo<ModuleDef[]>(() => MODULES.filter((m) => KEEP_CHANNELS.includes(m.key)), []);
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

  const row = (r: (typeof rows)[number], last: boolean) => {
    const { m, c } = r;
    const small = [
      m.custom ? (bn ? 'নিজের যোগ করা অ্যাপ' : 'App you added') : (bn ? m.hintBn : m.hintEn),  // was the English name again in Bangla
      statusText(r),
      c && c.waiting ? (bn ? `${n(c.waiting)}টি অপেক্ষমাণ` : `${c.waiting} waiting`) : null,
      c && c.urgent ? (bn ? `${n(c.urgent)}টি জরুরি` : `${c.urgent} urgent`) : null,
    ].filter(Boolean).join(' · ');
    return (
      <View key={m.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 13, padding: 15, minHeight: 74, borderBottomWidth: last ? 0 : 1, borderBottomColor: colors.border }}>
        <View style={{ width: 46, height: 46, borderRadius: 16, backgroundColor: accents[m.tone].soft, alignItems: 'center', justifyContent: 'center' }}>
          <BrandLogo brand={m.brand} size={30} />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={bn ? m.bn : m.en}
          onPress={() => router.push({ pathname: '/m/[key]', params: { key: m.key } } as never)}
          style={({ pressed }) => [{ flex: 1, minWidth: 0, minHeight: 48, justifyContent: 'center' }, pressed && { opacity: 0.85 }]}
        >
          <Text numberOfLines={2} style={{ fontSize: 16, lineHeight: 22, fontWeight: '700', color: colors.textPrimary }}>{bn ? m.bn : m.en}</Text>
          <Text numberOfLines={2} style={{ fontSize: 13.5, lineHeight: 20, color: colors.textMuted }}>{small}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="switch"
          accessibilityState={{ checked: r.enabled }}
          accessibilityLabel={bn ? `${m.bn} চালু বা বন্ধ করুন` : `Turn ${m.en} on or off`}
          onPress={() => void toggleEnabled(m, !r.enabled)}
          style={{ width: 60, height: 48, alignItems: 'center', justifyContent: 'center' }}
        >
          <View style={{ width: 60, height: 34, borderRadius: 999, backgroundColor: r.enabled ? colors.primary : colors.surfaceSunken, justifyContent: 'center' }}>
            <View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: r.enabled ? colors.onPrimary : colors.surface, borderWidth: 1, borderColor: colors.borderStrong, marginLeft: r.enabled ? 30 : 4 }} />
          </View>
        </Pressable>
      </View>
    );
  };

  return (
    <Page title={bn ? 'মাধ্যম ও অ্যাপ' : 'Ways and apps'} subtitle={bn ? 'সংযোগ চালু বা বন্ধ করুন' : 'Turn connections on or off'} onRefresh={() => { void counts.reload(); void overview.reload(); void chans.reload(); void cfg.reload(); }} refreshing={counts.loading && !!counts.data}>
      <Hero icon="apps" title={!counts.data && !counts.error ?  /* never "০টি সচল" while the counts are still coming */ (bn ? 'মাধ্যম দেখছি…' : 'Checking ways…') : bn ? `${n(liveCount)}টি মাধ্যম সচল` : `${liveCount} ways active`} subtitle={bn ? 'যেটা বন্ধ, সেটার নতুন বার্তা আর আসবে না।' : 'A way that is off stops receiving new messages.'} />

      {counts.error && !counts.data ? (
        <Card>
          <Text style={{ fontSize: 14.5, lineHeight: 21, color: colors.textPrimary }}>{bn ? 'মাধ্যমের হিসাব আনা যায়নি। ইন্টারনেট ঠিক আছে কি না দেখে আবার চেষ্টা করুন।' : 'Could not load the counts. Check the internet and try again.'}</Text>
          <AppButton variant="secondary" label={bn ? 'আবার চেষ্টা করুন' : 'Try again'} onPress={() => void counts.reload()} />
        </Card>
      ) : null}

      <Text style={{ fontSize: 17, fontWeight: '800', color: colors.textPrimary, marginTop: 6 }}>{bn ? 'সব মাধ্যম' : 'All ways'}</Text>
      {activeRows.length ? (
        <View style={{ backgroundColor: colors.surface, borderRadius: 18, overflow: 'hidden' }}>
          {activeRows.map((r, i) => row(r, i === activeRows.length - 1))}
        </View>
      ) : (
        <Card>
          <Text style={{ fontSize: 14.5, lineHeight: 21, color: colors.textSecondary }}>{bn ? 'এখনো কোনো মাধ্যম সচল নয়। নিচ থেকে একটা যুক্ত করুন।' : 'No way is active yet. Connect one below.'}</Text>
        </Card>
      )}

      {paused.length ? (
        <>
          <Text style={{ fontSize: 17, fontWeight: '800', color: colors.textPrimary, marginTop: 6 }}>{bn ? 'বন্ধ আছে' : 'Turned off'}</Text>
          <View style={{ backgroundColor: colors.surface, borderRadius: 18, overflow: 'hidden' }}>
            {paused.map((r, i) => row(r, i === paused.length - 1))}
          </View>
        </>
      ) : null}

      <MoreBox title={bn ? `আরও বিস্তারিত দেখুন (নতুন মাধ্যম ও নিজের অ্যাপ${off.length ? ` · ${n(off.length)}টি বাকি` : ''})` : 'Show more details (connect new ways & your own apps)'}>
        {off.length ? (
          <>
            <Text style={{ fontSize: 17, fontWeight: '800', color: colors.textPrimary, marginTop: 2 }}>{bn ? 'যুক্ত করা বাকি' : 'Not connected yet'}</Text>
            <View style={{ backgroundColor: colors.surface, borderRadius: 18, overflow: 'hidden' }}>
              {off.map((r, i) => (
                <Pressable
                  key={r.m.key}
                  accessibilityRole="button"
                  accessibilityLabel={(bn ? r.m.bn : r.m.en) + (bn ? ', যুক্ত করুন' : ', connect')}
                  onPress={() => router.push({ pathname: '/m/[key]', params: { key: r.m.key } } as never)}
                  style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 13, padding: 15, minHeight: 74, borderBottomWidth: i === off.length - 1 ? 0 : 1, borderBottomColor: colors.border }, pressed && { opacity: 0.85 }]}
                >
                  <View style={{ width: 46, height: 46, borderRadius: 16, backgroundColor: accents[r.m.tone].soft, alignItems: 'center', justifyContent: 'center' }}>
                    <BrandLogo brand={r.m.brand} size={30} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={{ fontSize: 16, lineHeight: 22, fontWeight: '700', color: colors.textPrimary }}>{bn ? r.m.bn : r.m.en}</Text>
                    <Text style={{ fontSize: 13.5, lineHeight: 20, color: colors.textMuted }}>
                      {missing.has(r.m.key) ? (bn ? 'এই ফোনে অ্যাপটি নেই' : 'Not on this phone') : (bn ? 'যুক্ত নয় · চাপুন, ধাপে ধাপে দেখানো হবে' : 'Not connected · tap for step-by-step help')}
                    </Text>
                  </View>
                  <AppBadge tone="neutral" label={bn ? 'যুক্ত করুন' : 'Connect'} />
                </Pressable>
              ))}
            </View>
            <Card icon="plus-circle-outline" title={bn ? 'নতুন মাধ্যম যুক্ত করুন' : 'Connect a new way'}>
              <Text style={{ fontSize: 14.5, lineHeight: 21, color: colors.textSecondary }}>
                {bn ? 'কী করবেন: মাধ্যমটি বাছুন, তারপর ধাপগুলো একে একে করুন। যুক্ত হয়ে গেলে সেটি ওপরের তালিকায় চলে যাবে।' : 'Pick a way and follow the steps. Once connected it moves to the list above.'}
              </Text>
              <ChipGroup<string> options={off.map((r) => r.m.key)} value={pick} labelOf={(k) => { const m = modules.find((x) => x.key === k); return (m ? (bn ? m.bn : m.en) : k) + (missing.has(k) ? (bn ? ' (ফোনে নেই)' : ' (not on phone)') : ''); }} onChange={(k) => setPick(k ?? null)} />
              {(() => {
                const r = off.find((x) => x.m.key === pick);
                return r ? (
                  <View style={{ marginTop: 4, gap: 10 }}>
                    <ConnectGuide mod={r.m} channels={chans.data ?? null} received={r.c ? r.c.total : 0} onTested={() => { void counts.reload(); void chans.reload(); }} />
                    <AppButton variant="secondary" label={bn ? `${r.m.bn} পেজ খুলুন` : `Open the ${r.m.en} page`} onPress={() => router.push({ pathname: '/m/[key]', params: { key: r.m.key } } as never)} />
                  </View>
                ) : null;
              })()}
            </Card>
          </>
        ) : null}

        <Card icon="cellphone-message" title={bn ? 'নিজের অ্যাপ যোগ করুন' : 'Add your own app'}>
          <Text style={{ fontSize: 14.5, lineHeight: 21, color: colors.textSecondary }}>
            {bn ? 'তালিকায় নেই এমন অ্যাপের বার্তাও সহকারী দেখতে পারবে। অ্যাপটি বাছলেই সেটি মাধ্যমের তালিকায় যোগ হবে।' : 'The assistant can also watch an app that is not in the list. Pick it and it joins the ways above.'}
          </Text>
          <AppButton variant="secondary" icon={addOpen ? 'chevron-up' : 'plus'} label={addOpen ? (bn ? 'বন্ধ করুন' : 'Close') : (bn ? 'ফোনের অ্যাপ থেকে বাছুন' : 'Pick from phone apps')} onPress={() => setAddOpen((v) => !v)} />
          {addOpen ? (
            <View style={{ gap: 8 }}>
              <Field label={bn ? 'অ্যাপের নাম খুঁজুন' : 'Search app name'} value={appQ} onChangeText={setAppQ} placeholder={bn ? 'যেমন: দোকানের অ্যাপ' : 'e.g. shop app'} />
              {phoneApps.length === 0 ? (
                <Text style={{ fontSize: 14, lineHeight: 20, color: colors.textMuted }}>{bn ? 'এই নামে কোনো অ্যাপ পাওয়া যায়নি।' : 'No app found with that name.'}</Text>
              ) : phoneApps.map((a) => (
                <Pressable
                  key={a.pkg}
                  accessibilityRole="button"
                  disabled={adding !== null}
                  onPress={() => void addCustomApp(a)}
                  style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 20, backgroundColor: colors.surfaceMuted }, pressed && { opacity: 0.85 }]}
                >
                  <AppIcon name="cellphone-message" size={22} color={colors.primary} />
                  <Text style={{ flex: 1, fontSize: 15, fontWeight: '700', color: colors.textPrimary }}>{a.label}</Text>
                  <Text style={{ fontSize: 13, fontWeight: '700', color: colors.primary }}>{adding === a.pkg ? (bn ? 'যোগ হচ্ছে…' : 'Adding…') : (bn ? 'যোগ করুন' : 'Add')}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
        </Card>
      </MoreBox>
    </Page>
  );
}
