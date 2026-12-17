import { useEffect, useState } from 'react';
import { AppState, View } from 'react-native';
import { router } from 'expo-router';
import { AppText as Text } from '../src/ui/AppText';
import { AppBadge, AppButton } from '../src/ui/AppSurface';
import { AppIcon } from '../src/ui/AppIcon';
import { Card, useKit } from '../src/ui/AppKit';
import { useAppFeedback } from '../src/ui/AppFeedback';
import { formatBangladeshDateTime, formatBangladeshNumber } from '../src/i18n/date-time';
import { Page } from '../src/va/Page';
import { Hero } from '../src/va/Hero';
import { InfoHint } from '../src/va/InfoHint';
import { useLoad } from '../src/va/hooks';
import { bd } from '../src/va/bd';
import { GROUPS, PERMISSIONS, reasonFor, requestRuntime, specialDefs, type Outcome, type PermDef } from '../src/va/permissions';
import { PhoneSwitchesCard } from '../src/va/PhoneSwitchesCard';
import { getStatus, openAppNotificationSettings, openAppSettings, startService, testAlert } from '../modules/va-bridge';

/** Permission centre: every permission with the phone's own real answer — a tick when it works, and the exact reason when it does not. */
export default function SetupScreen() {
  const { bn, colors, language, pal } = useKit();
  const { showSnackbar } = useAppFeedback();
  const status = useLoad(async () => getStatus(), 'bridge', 2000);
  const [busy, setBusy] = useState<string | null>(null);
  const [last, setLast] = useState<Record<string, Outcome>>({});
  const s = status.data ?? getStatus();

  const must = PERMISSIONS.filter((p) => p.grade === 'must');
  const mustOk = must.filter((p) => p.ok(s)).length;
  const allOk = PERMISSIONS.filter((p) => p.ok(s)).length;

  const grant = async (def: PermDef) => {
    setBusy(def.key);
    try {
      if (def.runtime) {
        const out = await requestRuntime(def.runtime, def.runtimeAny ? { any: true } : undefined);
        setLast((m) => ({ ...m, [def.key]: out }));
      } else {
        if (def.blockedBy?.(getStatus())) {
          // ধূসর সুইচের পাতা খুলে লাভ নেই — আগে অ্যাপের তথ্য, সেখানে ⋮ → সীমাবদ্ধ সেটিংসের অনুমতি।
          openAppSettings();
          showSnackbar(bn ? 'উপরে ডানে ⋮ চাপুন → “সীমাবদ্ধ সেটিংসের অনুমতি দিন”। তারপর ফিরে এসে আবার চাপুন।' : 'Tap ⋮ top right → “Allow restricted settings”, then come back and tap again.', 'info');
        } else def.open?.();
        setLast((m) => ({ ...m, [def.key]: { ok: false, reasonBn: '', reasonEn: '' } })); // checked again when the owner comes back
      }
      await status.reload();
    } finally { setBusy(null); }
  };

  // After the system dialogs, the special-access screens are walked through one by one; coming back to the app re-checks them.
  const [walking, setWalking] = useState(false);
  const [skipped, setSkipped] = useState<string[]>([]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') void status.reload(); });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const special = specialDefs();
  const nextSpecial = walking ? special.find((d) => !d.ok(s) && !skipped.includes(d.key)) : undefined;
  const specialDone = special.filter((d) => d.ok(s)).length;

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
    <Page title={bn ? 'অনুমতি' : 'Permissions'} subtitle={bn ? `জরুরি ${formatBangladeshNumber(mustOk, language)}/${formatBangladeshNumber(must.length, language)} ✓ · মোট ${formatBangladeshNumber(allOk, language)}/${formatBangladeshNumber(PERMISSIONS.length, language)}` : `Essential ${mustOk}/${must.length} ✓ · all ${allOk}/${PERMISSIONS.length}`} onRefresh={status.reload} bottomPadding={48}>
      <Hero icon="shield-check-outline" eyebrow={bn ? 'অনুমতি' : 'Permissions'} title={mustOk === must.length ? (bn ? 'সব জরুরি অনুমতি ঠিক আছে' : 'All essential permissions are fine') : (bn ? 'কিছু অনুমতি বাকি আছে' : 'Some permissions are missing')} subtitle={mustOk === must.length ? (bn ? 'জরুরিগুলো সব চালু। নিচে ঐচ্ছিক যেগুলো বাকি, চাইলে চালু করুন — সুবিধা আরও বাড়বে।' : 'All essentials are on. Turn on the optional ones below for extra comfort.') : (bn ? 'কী করবেন: নিচে লাল চিহ্ন দেওয়াগুলো একটা একটা করে চালু করুন। সহকারী ঠিকমতো কাজ করতে এগুলো লাগবে।' : 'Turn on the red ones below, one by one. The assistant needs them to work well.')} />
      <Card>
        <View style={{ height: 10, borderRadius: 5, backgroundColor: pal.glass, overflow: 'hidden' }}>
          <View style={{ width: `${Math.round((mustOk / must.length) * 100)}%`, height: 10, backgroundColor: mustOk === must.length ? colors.success : colors.warning }} />
        </View>
        <Text style={{ marginTop: 8 }}>{mustOk === must.length ? (bn ? 'সব জরুরি অনুমতি ঠিক আছে।' : 'All essential permissions are fine.') : (bn ? 'কিছু জরুরি অনুমতি বাকি আছে। নিচে লাল চিহ্ন দেওয়াগুলো ঠিক করুন।' : 'Some essential permissions are missing — fix the red ones below.')}</Text>
        <Text style={{ marginTop: 8, opacity: 0.75, fontSize: 13, lineHeight: 19 }}>{bn ? 'এই অ্যাপ শুধু আপনার নিজের ফোনেই চলে, তাই সব অনুমতি দিলে সবচেয়ে ভালো কাজ করবে।' : 'This app runs only on your own phone, so it works best when you allow everything'}</Text>
        <View style={{ marginTop: 10 }}><AppButton label={bn ? 'সব অনুমতি একসাথে দিন' : 'Ask for all at once'} icon="shield-check-outline" accessibilityLabel={bn ? 'সব অনুমতি একসাথে দিন' : 'Ask for all permissions at once'} loading={busy === 'all'} onPress={() => void grantAllRuntime()} /></View>
      </Card>

      <PhoneSwitchesCard onChanged={() => void status.reload()} />

      {walking ? (
        <Card icon="stairs" title={bn ? `বিশেষ অনুমতি (${bd(specialDone)}/${bd(special.length)})` : `Special access (${specialDone}/${special.length})`}>
          {nextSpecial ? (
            <>
              <Text style={{ fontWeight: '700' }}>{bn ? nextSpecial.bn : nextSpecial.en}</Text>
              <Text style={{ opacity: 0.75, fontSize: 13, lineHeight: 19, marginTop: 4 }}>{bn ? nextSpecial.whyBn : nextSpecial.whyEn}</Text>
              <Text style={{ opacity: 0.75, fontSize: 13, marginTop: 6 }}>{bn ? 'সেটিংস খুলবে। চালু করে পিছনের তীর চাপলে এখানে ফিরে আসবেন।' : 'Settings will open. Switch it on, then press back to return here.'}</Text>
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                <AppButton label={bn ? 'সেটিংস খুলুন' : 'Open settings'} icon="open-in-new" accessibilityLabel={bn ? `${nextSpecial.bn} চালু করতে সেটিংস খুলুন` : `Open settings for ${nextSpecial.en}`} onPress={() => { try { nextSpecial.open?.(); } catch { openAppSettings(); } }} />
                <AppButton variant="secondary" label={bn ? 'এটা বাদ দিন' : 'Skip this'} accessibilityLabel={bn ? 'এই ধাপ বাদ দিন' : 'Skip this step'} onPress={() => setSkipped((k) => [...k, nextSpecial.key])} />
              </View>
            </>
          ) : (
            <Text style={{ lineHeight: 22 }}>{special.every((d) => d.ok(s)) ? (bn ? 'সব বিশেষ অনুমতি চালু আছে।' : 'All special accesses are on.') : (bn ? 'বাদ দেওয়াগুলো নিচের তালিকা থেকে যেকোনো সময় চালু করা যাবে।' : 'The skipped ones can be switched on from the list below any time.')}</Text>
          )}
        </Card>
      ) : null}

      {GROUPS.map((g) => (
        <View key={g.key} style={{ gap: 10 }}>
          <View style={{ marginTop: 6 }}>
            <Text style={{ fontWeight: '800', fontSize: 17, color: colors.textPrimary }}>{bn ? g.bn : g.en}</Text>
            {(bn ? g.hintBn : g.hintEn).length > 90 ? <InfoHint text={bn ? g.hintBn : g.hintEn} /> : <Text style={{ opacity: 0.65, fontSize: 12 }}>{bn ? g.hintBn : g.hintEn}</Text>}
          </View>
          {PERMISSIONS.filter((p) => p.group === g.key).map((def) => {
            const ok = def.ok(s);
            const reason = reasonFor(def, s, last[def.key], bn);
            const openPerm = () => {
              if (!ok) { void grant(def); return; }
              if (def.open) { def.open(); return; }
              if (def.key === 'notifications') { openAppNotificationSettings(); return; }
              openAppSettings();
            };
            return (
              <Card key={def.key} onPress={openPerm}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <View style={{ width: 48, height: 48, borderRadius: 16, backgroundColor: pal.glass, alignItems: 'center', justifyContent: 'center' }}>
                    <AppIcon name={ok ? 'check-circle' : def.grade === 'optional' ? 'minus-circle-outline' : def.grade === 'good' ? 'alert-circle' : 'close-circle'} size={26} color={ok ? colors.success : def.grade === 'optional' ? colors.textMuted : def.grade === 'good' ? colors.warning : colors.danger} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontWeight: '700' }}>{bn ? def.bn : def.en}</Text>
                    {(bn ? def.whyBn : def.whyEn).length > 90 ? <InfoHint text={bn ? def.whyBn : def.whyEn} /> : <Text style={{ opacity: 0.7, fontSize: 13, lineHeight: 19 }}>{bn ? def.whyBn : def.whyEn}</Text>}
                  </View>
                  <AppBadge tone={ok ? 'success' : def.grade === 'optional' ? 'neutral' : def.grade === 'good' ? 'warning' : 'danger'} label={ok ? (bn ? 'চালু' : 'On') : def.grade === 'optional' ? (bn ? 'ঐচ্ছিক' : 'Optional') : def.grade === 'good' ? (bn ? 'দিলে ভালো' : 'Recommended') : (bn ? 'বাকি' : 'Missing')} />
                </View>
                {reason ? (
                  <View style={{ marginTop: 8, padding: 10, borderRadius: 18, backgroundColor: pal.glass }}>
                    <Text style={{ color: colors.danger, fontWeight: '700', fontSize: 12 }}>{bn ? 'কেন হয়নি' : 'Why it failed'}</Text>
                    <Text style={{ fontSize: 13, lineHeight: 19 }}>{reason}</Text>
                  </View>
                ) : null}
                {!ok ? (
                  <View style={{ flexDirection: 'row', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                    <AppButton
                      accessibilityLabel={bn ? `${def.bn}: ${def.runtime ? 'অনুমতি দিন' : def.key === 'service' ? 'এখনই চালু করুন' : 'সেটিংসে চালু করুন'}` : `${def.en}: ${def.runtime ? 'Allow' : def.key === 'service' ? 'Start now' : 'Turn on in Settings'}`}
                      label={def.runtime ? (bn ? 'অনুমতি দিন' : 'Allow') : def.key === 'service' ? (bn ? 'এখনই চালু করুন' : 'Start now') : (bn ? 'সেটিংসে চালু করুন' : 'Turn on in Settings')}
                      loading={busy === def.key}
                      onPress={() => void grant(def)}
                    />
                    {def.key === 'notifications' && reason ? <AppButton variant="secondary" label={bn ? 'জানানোর সেটিংস খুলুন' : 'Open notification settings'} onPress={() => { if (!openAppNotificationSettings()) showSnackbar(bn ? 'জানানোর সেটিংস খোলা যায়নি' : 'Could not open notification settings', 'danger'); }} /> : null}
                    {(!def.runtime && def.key !== 'service') || reason ? <AppButton variant="secondary" label={bn ? 'অ্যাপের তথ্য খুলুন' : 'Open app info'} onPress={() => { if (!openAppSettings()) showSnackbar(bn ? 'অ্যাপের তথ্যের পাতা খোলা যায়নি' : 'Could not open app info', 'danger'); }} /> : null}
                  </View>
                ) : null}
              </Card>
            );
          })}
        </View>
      ))}

      <Card icon="connection" title={bn ? 'সংযোগের অবস্থা' : 'Connection health'}>
        <Text>{bn ? 'পেছনে চলা সংযোগ: ' : 'Updating in background: '}{s.serviceAlive ? (bn ? 'চালু' : 'running') : (bn ? 'বন্ধ' : 'stopped')}</Text>
        <Text>{bn ? 'শেষবার সংযোগ হয়েছে: ' : 'Last updated: '}{s.lastOk ? formatBangladeshDateTime(new Date(s.lastOk), language) : (bn ? 'এখনও হয়নি' : 'not yet')}</Text>
        <Text>{bn ? 'পাঠাতে বাকি (ইন্টারনেট ছাড়া): ' : 'Waiting to send (no internet): '}{formatBangladeshNumber(s.queued, language)}</Text>
        {s.lastError ? <Text style={{ color: colors.danger }}>{bn ? 'সংযোগে সমস্যা হয়েছে — একটু পরে আবার চেষ্টা হবে' : 'Could not connect — it will try again shortly'}</Text> : null}
        <View style={{ gap: 8, marginTop: 10 }}>
          <AppButton variant="secondary" icon="sync" label={bn ? 'সংযোগ আবার চালু করুন' : 'Start updating again'} onPress={() => { startService(); void status.reload(); }} />
          <AppButton variant="secondary" icon="bell-ring-outline" label={bn ? 'জরুরি অ্যালার্ম পরীক্ষা (ফোন সাইলেন্টে রেখে চাপুন)' : 'Test urgent alarm (press while on silent)'} onPress={() => { testAlert(); showSnackbar(bn ? 'অ্যালার্ম বাজানো হয়েছে' : 'Alarm sent', 'info'); }} />
        </View>
      </Card>
      <AppButton label={bn ? 'হয়ে গেছে, হোমে যান' : 'Done — go Home'} icon="home-variant" onPress={() => { startService(); router.replace('/' as never); }} />
    </Page>
  );
}
