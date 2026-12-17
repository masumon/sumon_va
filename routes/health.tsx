import { useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { AppText as Text } from '../src/ui/AppText';
import { AppBadge, AppButton } from '../src/ui/AppSurface';
import { AppIcon } from '../src/ui/AppIcon';
import { Card, EmptyNote, useKit } from '../src/ui/AppKit';
import { formatBangladeshDateTime, formatBangladeshNumber } from '../src/i18n/date-time';
import { useHealth } from '../src/va/useHealth';
import type { Issue } from '../src/va/health';
import { Hero } from '../src/va/Hero';
import { Page } from '../src/va/Page';
import { HERO_BAD, HERO_OK, HERO_WARN } from '../src/va/bd';
import { startService } from '../modules/va-bridge';
import { PhoneSwitchesCard } from '../src/va/PhoneSwitchesCard';

const SEV = { critical: { tone: 'danger' as const, bn: 'গুরুতর', en: 'Serious', icon: 'alert-circle' as const }, warn: { tone: 'warning' as const, bn: 'সতর্কতা', en: 'Warning', icon: 'alert' as const }, info: { tone: 'neutral' as const, bn: 'তথ্য', en: 'Info', icon: 'information-outline' as const } };

/** Everything the app notices, live: what happened, why, and the button that fixes it. */
export default function HealthScreen() {
  const { bn, colors, language } = useKit();
  const { issues, reload, bridge, loading } = useHealth();
  const [pull, setPull] = useState(false);
  const onPull = () => { setPull(true); reload(); setTimeout(() => setPull(false), 900); };
  const serious = issues.filter((i) => i.severity === 'critical').length;
  const warn = issues.filter((i) => i.severity === 'warn').length;

  const fix = (i: Issue) => {
    const f = i.fix;
    if (!f) return;
    if (f.route) {
      const [path, query] = f.route.split('?');
      const params = Object.fromEntries(new URLSearchParams(query ?? '').entries());
      router.push((query ? { pathname: path, params } : path) as never);
    }
    else if (f.action === 'restart-sync') { startService(); setTimeout(reload, 1500); }
    else reload();
  };

  return (
    <Page title={bn ? 'সব ঠিক আছে কি না' : 'Is everything OK?'} subtitle={bn ? 'সমস্যা থাকলে এক চাপে ঠিক করুন' : 'Fix any problem in one tap'} onRefresh={onPull} refreshing={pull}>
      {/* UX 2026-12-16: one big answer on top. All good = only that; a problem = each card below
          says what happened, why, and has one button that goes straight to the fix. */}
      <Hero grad={serious ? HERO_BAD : warn ? HERO_WARN : HERO_OK} right={loading ? <ActivityIndicator color="#FFFFFF" accessibilityLabel={bn ? 'দেখা হচ্ছে' : 'Checking'} /> : undefined} icon={serious ? 'alert-circle-outline' : warn ? 'alert-outline' : 'check-decagram-outline'} title={serious ? (bn ? `${formatBangladeshNumber(serious, language)}টি জিনিস এখনই ঠিক করুন` : `${serious} things to fix now`) : warn ? (bn ? `${formatBangladeshNumber(warn, language)}টি জিনিস দেখে নিন` : `${warn} things to check`) : loading && issues.length === 0 ? (bn ? 'দেখছি…' : 'Checking…') : (bn ? 'সব ঠিকঠাক চলছে ✓' : 'Everything is working ✓')}
        subtitle={serious || warn
          ? (bn ? 'নিচের বোতাম চাপলেই ঠিক করার জায়গায় নিয়ে যাবে।' : 'The button below takes you straight to the fix.')
          : (bn ? `বার্তা আসছে, সহকারী চলছে। শেষ দেখা: ${bridge.lastOk ? formatBangladeshDateTime(new Date(bridge.lastOk), language) : 'এইমাত্র'}` : 'Messages arrive and the assistant is working.')} />

      {issues.length === 0 ? <EmptyNote icon={loading ? 'timer-sand' : 'check-circle-outline'} text={loading ? (bn ? 'ফোন ও সহকারীর অবস্থা দেখে নিচ্ছি…' : 'Checking phone and assistant system status…') : (bn ? 'কোনো জরুরি সমস্যা নেই। বার্তা আসছে, সংযোগ ঠিক আছে, দরকারি অনুমতিগুলো দেওয়া আছে, সহকারীর বুদ্ধি চলছে। নিচের ঐচ্ছিক সুইচ বন্ধ থাকলেও সহকারী চলবে।' : 'No urgent problems. Messages arrive, the connection is fine, the needed permissions are given, the AI works. The optional switches below may stay off.')} /> : null}
      {issues.map((i) => {
        const s = SEV[i.severity];
        return (
          <Pressable key={i.key} disabled={!i.fix} accessibilityRole={i.fix ? 'button' : undefined} accessibilityLabel={i.fix ? `${bn ? i.bn : i.en}. ${bn ? i.fix.bn : i.fix.en}` : undefined} onPress={() => fix(i)} style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}>
          <Card>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={{ width: 48, height: 48, borderRadius: 16, backgroundColor: colors.surfaceMuted, alignItems: 'center', justifyContent: 'center' }}>
                <AppIcon name={s.icon} size={26} color={i.severity === 'critical' ? colors.danger : i.severity === 'warn' ? colors.warning : colors.textMuted} />
              </View>
              <Text style={{ flex: 1, fontWeight: '800', fontSize: 15.5, lineHeight: 22, color: colors.textPrimary }}>{bn ? i.bn : i.en}</Text>
              <AppBadge tone={s.tone} label={bn ? s.bn : s.en} />
            </View>
            <Text style={{ marginTop: 8, opacity: 0.85, lineHeight: 21 }}>{bn ? i.whyBn : i.whyEn}</Text>
            {i.fix ? <View style={{ marginTop: 10 }}><AppButton label={bn ? i.fix.bn : i.fix.en} onPress={() => fix(i)} /></View> : null}
          </Card>
          </Pressable>
        );
      })}

      <PhoneSwitchesCard onChanged={reload} />

      <Card icon="connection" title={bn ? 'সংযোগের বিবরণ' : 'Connection details'} onPress={() => router.push('/setup' as never)}>
        <Text>{bn ? 'পেছনে চলা সংযোগ: ' : 'Updating in background: '}{bridge.serviceAlive ? (bn ? 'চালু ✓' : 'running ✓') : (bn ? 'বন্ধ' : 'stopped')}</Text>
        <Text>{bn ? 'শেষবার সংযোগ হয়েছে: ' : 'Last updated: '}{bridge.lastOk ? formatBangladeshDateTime(new Date(bridge.lastOk), language) : (bn ? 'এখনও হয়নি' : 'not yet')}</Text>
        <Text>{bn ? 'পাঠাতে বাকি: ' : 'Waiting to upload: '}{formatBangladeshNumber(bridge.queued, language)}</Text>
        <Text>{bn ? 'অ্যাকাউন্ট: ' : 'Account: '}{bridge.accountEmail || (bridge.accountName ? `${bridge.accountName} · ${bn ? 'Telegram/ফোন দিয়ে ঢোকা' : 'Telegram/phone login'}` : (bn ? 'এই ফোন জোড়া আছে' : 'This phone is connected'))}</Text>
        {bridge.lastError ? <Text style={{ color: colors.danger }}>{bn ? 'সংযোগে সমস্যা হয়েছে — একটু পরে আবার চেষ্টা হবে' : 'Could not connect — it will try again shortly'}</Text> : null}
        <View style={{ marginTop: 10 }}><AppButton variant="secondary" icon="refresh" label={bn ? 'আবার পরীক্ষা করুন' : 'Check again'} onPress={reload} /></View>
      </Card>
    </Page>
  );
}
