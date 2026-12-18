import { useEffect, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { AppText as Text } from '../src/ui/AppText';
import { AppIcon } from '../src/ui/AppIcon';
import { useKit } from '../src/ui/AppKit';
import { ContextBadge, GlassCard, HeroBento } from '../src/ui/nocturne/NocturnePrimitives';
import { Pill, Section, useKitColors } from '../src/va/ui/Kit';
import { fonts } from '../src/theme';
import { useAppFeedback } from '../src/ui/AppFeedback';
import { formatBangladeshDateTime, formatBangladeshNumber } from '../src/i18n/date-time';
import { Page } from '../src/va/Page';
import { InfoHint } from '../src/va/InfoHint';
import { useLoad } from '../src/va/hooks';
import { bd } from '../src/va/bd';
import { GROUPS, PERMISSIONS, reasonFor, requestRuntime, specialDefs, type Outcome, type PermDef } from '../src/va/permissions';
import { PhoneSwitchesCard } from '../src/va/PhoneSwitchesCard';
import { getStatus, openAppNotificationSettings, openAppSettings, startService } from '../modules/va-bridge';

/** Permission centre (Nocturne Kit): every permission with the phone's real answer and direct tap-to-settings. */
export default function SetupScreen() {
  const { bn, language } = useKit();
  const { pal, ctx } = useKitColors();
  const { showSnackbar } = useAppFeedback();
  const status = useLoad(async () => getStatus(), 'bridge', 2000);
  const [busy, setBusy] = useState<string | null>(null);
  const [last, setLast] = useState<Record<string, Outcome>>({});
  const st = status.data ?? getStatus();

  const must = PERMISSIONS.filter((p) => p.grade === 'must');
  const mustOk = must.filter((p) => p.ok(st)).length;
  const allOk = PERMISSIONS.filter((p) => p.ok(st)).length;
  const mustPct = Math.round((mustOk / must.length) * 100);

  const grant = async (def: PermDef) => {
    setBusy(def.key);
    try {
      if (def.runtime) {
        const out = await requestRuntime(def.runtime, def.runtimeAny ? { any: true } : undefined);
        setLast((m) => ({ ...m, [def.key]: out }));
      } else {
        if (def.blockedBy?.(getStatus())) {
          openAppSettings();
          showSnackbar(bn ? 'উপরে ডানে ⋮ চাপুন → “সীমাবদ্ধ সেটিংসের অনুমতি দিন”। তারপর ফিরে এসে আবার চাপুন।' : 'Tap ⋮ top right → “Allow restricted settings”, then come back and tap again.', 'info');
        } else def.open?.();
        setLast((m) => ({ ...m, [def.key]: { ok: false, reasonBn: '', reasonEn: '' } }));
      }
      await status.reload();
    } finally { setBusy(null); }
  };

  const [walking, setWalking] = useState(false);
  const [skipped, setSkipped] = useState<string[]>([]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => { if (state === 'active') void status.reload(); });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const special = specialDefs();
  const nextSpecial = walking ? special.find((d) => !d.ok(st) && !skipped.includes(d.key)) : undefined;
  const specialDone = special.filter((d) => d.ok(st)).length;

  const grantAllRuntime = async () => {
    setBusy('all');
    try {
      for (const def of PERMISSIONS.filter((p) => p.runtime && !p.ok(getStatus()))) {
        const out = await requestRuntime(def.runtime!, def.runtimeAny ? { any: true } : undefined);
        setLast((m) => ({ ...m, [def.key]: out }));
      }
      await status.reload();
      setSkipped([]); setWalking(true);
      showSnackbar(bn ? 'এবার বিশেষ অনুমতিগুলো একটা একটা করে চালু করুন' : 'Now switch on the special accesses one by one', 'info');
    } catch {
      showSnackbar(bn ? 'অনুমতি চাওয়া যায়নি, নিচে একটা একটা করে চেষ্টা করুন' : 'Could not ask; try them one by one below', 'danger');
    } finally { setBusy(null); }
  };

  return (
    <Page
      title={bn ? 'অনুমতি' : 'Permissions'}
      subtitle={bn ? `জরুরি ${formatBangladeshNumber(mustOk, language)}/${formatBangladeshNumber(must.length, language)} · মোট ${formatBangladeshNumber(allOk, language)}/${formatBangladeshNumber(PERMISSIONS.length, language)}` : `Essential ${mustOk}/${must.length} · all ${allOk}/${PERMISSIONS.length}`}
      onRefresh={status.reload}
      bottomPadding={48}
    >
      <HeroBento style={{ gap: 10 }}>
        <View style={s.row}>
          <View style={[s.heroIcon, { backgroundColor: mustOk === must.length ? ctx.emerald.soft : ctx.gold.soft, borderColor: mustOk === must.length ? ctx.emerald.border : ctx.gold.border }]}>
            <AppIcon name="shield-check-outline" size={22} color={mustOk === must.length ? ctx.emerald.hi : ctx.gold.hi} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[s.heroTitle, { color: pal.textPrimary }]}>
              {mustOk === must.length ? (bn ? 'সব জরুরি অনুমতি ঠিক আছে' : 'All essential permissions are fine') : (bn ? 'কিছু অনুমতি বাকি আছে' : 'Some permissions are missing')}
            </Text>
            <Text style={[s.hint, { color: pal.textSecondary }]}>
              {bn ? `চালু আছে ${formatBangladeshNumber(allOk, language)}টি / মোট ${formatBangladeshNumber(PERMISSIONS.length, language)}টি` : `${allOk} of ${PERMISSIONS.length} enabled`}
            </Text>
          </View>
          <ContextBadge tone={mustOk === must.length ? 'emerald' : 'gold'} label={`${mustPct}%`} />
        </View>
        <View style={[s.barTrack, { backgroundColor: pal.glass }]}>
          <View style={[s.barFill, { width: `${mustPct}%`, backgroundColor: mustOk === must.length ? ctx.emerald.base : ctx.gold.base }]} />
        </View>
        <Text style={[s.hint, { color: pal.textSecondary }]}>
          {bn ? 'এই অ্যাপ শুধু আপনার নিজের ফোনেই চলে। যেকোনো কার্ডে চাপ দিলে সরাসরি সেই অনুমতির সেটিংস খুলবে।' : 'This app runs only on your phone. Tap any card to open its exact Android setting.'}
        </Text>
        <Pill tone="primary" icon="shield-check-outline" label={bn ? 'সব অনুমতি একসাথে দিন' : 'Ask for all at once'} loading={busy === 'all'} onPress={() => void grantAllRuntime()} />
      </HeroBento>

      <PhoneSwitchesCard onChanged={() => void status.reload()} />

      {walking ? (
        <Section tone="ocean" icon="stairs" title={bn ? `বিশেষ অনুমতি (${bd(specialDone)}/${bd(special.length)})` : `Special access (${specialDone}/${special.length})`}>
          {nextSpecial ? (
            <>
              <Text style={[s.itemTitle, { color: pal.textPrimary }]}>{bn ? nextSpecial.bn : nextSpecial.en}</Text>
              <Text style={[s.body, { color: pal.textSecondary }]}>{bn ? nextSpecial.whyBn : nextSpecial.whyEn}</Text>
              <Text style={[s.hint, { color: pal.textMuted }]}>{bn ? 'সেটিংস খুলবে। চালু করে পিছনের তীর চাপলে এখানে ফিরে আসবেন।' : 'Settings will open. Switch it on, then press back.'}</Text>
              <View style={s.btnRow}>
                <Pill tone="primary" icon="open-in-new" label={bn ? 'সেটিংস খুলুন' : 'Open settings'} onPress={() => { try { nextSpecial.open?.(); } catch { openAppSettings(); } }} />
                <Pill tone="neutral" label={bn ? 'এটা বাদ দিন' : 'Skip'} onPress={() => setSkipped((k) => [...k, nextSpecial.key])} />
              </View>
            </>
          ) : (
            <Text style={[s.body, { color: pal.textPrimary }]}>
              {special.every((d) => d.ok(st)) ? (bn ? 'সব বিশেষ অনুমতি চালু আছে।' : 'All special accesses are on.') : (bn ? 'বাদ দেওয়াগুলো নিচের তালিকা থেকে যেকোনো সময় চালু করা যাবে।' : 'Skipped items can be switched on below anytime.')}
            </Text>
          )}
        </Section>
      ) : null}

      {GROUPS.map((g) => (
        <View key={g.key} style={{ gap: 9 }}>
          <View style={{ marginTop: 4 }}>
            <Text style={[s.groupTitle, { color: pal.textPrimary }]}>{bn ? g.bn : g.en}</Text>
            {(bn ? g.hintBn : g.hintEn).length > 90 ? <InfoHint text={bn ? g.hintBn : g.hintEn} /> : <Text style={[s.hint, { color: pal.textMuted }]}>{bn ? g.hintBn : g.hintEn}</Text>}
          </View>
          {PERMISSIONS.filter((p) => p.group === g.key).map((def) => {
            const ok = def.ok(st);
            const reason = reasonFor(def, st, last[def.key], bn);
            const openPerm = () => {
              if (!ok) { void grant(def); return; }
              if (def.open) { def.open(); return; }
              if (def.key === 'notifications') { openAppNotificationSettings(); return; }
              openAppSettings();
            };
            const tone = ok ? 'emerald' : def.grade === 'optional' ? 'muted' : def.grade === 'good' ? 'gold' : 'danger';
            const icColor = ok ? ctx.emerald.hi : def.grade === 'optional' ? pal.textMuted : def.grade === 'good' ? ctx.gold.hi : ctx.danger.hi;
            return (
              <GlassCard key={def.key} tone={ok ? 'emerald' : def.grade === 'must' ? 'danger' : 'default'} onPress={openPerm} style={{ gap: 8 }}>
                <View style={s.row}>
                  <View style={[s.permIcon, { backgroundColor: ok ? ctx.emerald.soft : pal.glass, borderColor: ok ? ctx.emerald.border : pal.glassBorder }]}>
                    <AppIcon name={ok ? 'check-circle' : def.grade === 'optional' ? 'minus-circle-outline' : def.grade === 'good' ? 'alert-circle' : 'close-circle'} size={22} color={icColor} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={[s.itemTitle, { color: pal.textPrimary }]}>{bn ? def.bn : def.en}</Text>
                    {(bn ? def.whyBn : def.whyEn).length > 90 ? <InfoHint text={bn ? def.whyBn : def.whyEn} /> : <Text style={[s.hint, { color: pal.textSecondary }]}>{bn ? def.whyBn : def.whyEn}</Text>}
                  </View>
                  <ContextBadge tone={tone} label={ok ? (bn ? 'চালু' : 'On') : def.grade === 'optional' ? (bn ? 'ঐচ্ছিক' : 'Optional') : def.grade === 'good' ? (bn ? 'দিলে ভালো' : 'Good') : (bn ? 'বাকি' : 'Missing')} />
                </View>
                {reason ? (
                  <View style={[s.reasonBox, { backgroundColor: ctx.danger.soft, borderColor: ctx.danger.border }]}>
                    <Text style={[s.hint, { color: ctx.danger.hi, fontFamily: fonts.bold }]}>{bn ? 'কেন হয়নি' : 'Why it failed'}</Text>
                    <Text style={[s.body, { color: pal.textPrimary }]}>{reason}</Text>
                  </View>
                ) : null}
                {!ok ? (
                  <View style={s.btnRow}>
                    <Pill
                      tone="primary"
                      icon={def.runtime ? 'check-circle-outline' : 'open-in-new'}
                      label={def.runtime ? (bn ? 'অনুমতি দিন' : 'Allow') : def.key === 'service' ? (bn ? 'এখনই চালু করুন' : 'Start now') : (bn ? 'সেটিংসে চালু করুন' : 'Turn on in Settings')}
                      loading={busy === def.key}
                      onPress={() => void grant(def)}
                    />
                    {def.key === 'notifications' && reason ? <Pill tone="neutral" label={bn ? 'জানানোর সেটিংস' : 'Notification settings'} onPress={() => { if (!openAppNotificationSettings()) showSnackbar(bn ? 'খোলা যায়নি' : 'Could not open', 'danger'); }} /> : null}
                    {(!def.runtime && def.key !== 'service') || reason ? <Pill tone="neutral" label={bn ? 'অ্যাপের তথ্য' : 'App info'} onPress={() => { if (!openAppSettings()) showSnackbar(bn ? 'খোলা যায়নি' : 'Could not open', 'danger'); }} /> : null}
                  </View>
                ) : null}
              </GlassCard>
            );
          })}
        </View>
      ))}

      <Section fold="open" icon="connection" title={bn ? 'সংযোগের অবস্থা' : 'Connection health'}>
        <Text style={[s.body, { color: pal.textPrimary }]}>{bn ? 'পেছনে চলা সংযোগ: ' : 'Background sync: '}{st.serviceAlive ? (bn ? 'চালু' : 'running') : (bn ? 'বন্ধ' : 'stopped')}</Text>
        <Text style={[s.body, { color: pal.textSecondary }]}>{bn ? 'শেষবার সংযোগ হয়েছে: ' : 'Last updated: '}{st.lastOk ? formatBangladeshDateTime(new Date(st.lastOk), language) : (bn ? 'এখনও হয়নি' : 'not yet')}</Text>
        <Text style={[s.body, { color: pal.textSecondary }]}>{bn ? 'পাঠাতে বাকি (ইন্টারনেট ছাড়া): ' : 'Queued offline: '}{formatBangladeshNumber(st.queued, language)}</Text>
        {st.lastError ? <Text style={[s.hint, { color: ctx.danger.hi }]}>{bn ? 'সংযোগে সমস্যা হয়েছে — একটু পরে আবার চেষ্টা হবে' : 'Connection issue — retrying shortly'}</Text> : null}
        <Pill tone="neutral" icon="sync" label={bn ? 'সংযোগ আবার চালু করুন' : 'Restart background sync'} onPress={() => { startService(); void status.reload(); }} />
      </Section>
    </Page>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  heroIcon: { width: 42, height: 42, borderRadius: 13, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  heroTitle: { fontSize: 16.5, lineHeight: 22, fontFamily: fonts.displayBold },
  groupTitle: { fontSize: 16, lineHeight: 22, fontFamily: fonts.displayBold },
  itemTitle: { fontSize: 14, lineHeight: 20, fontFamily: fonts.bold },
  body: { fontSize: 13, lineHeight: 19, fontFamily: fonts.medium },
  hint: { fontSize: 12, lineHeight: 17, fontFamily: fonts.medium },
  barTrack: { height: 8, borderRadius: 999, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 999 },
  permIcon: { width: 42, height: 42, borderRadius: 13, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  reasonBox: { borderRadius: 12, borderWidth: 1, padding: 10, gap: 3 },
  btnRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2 },
});
