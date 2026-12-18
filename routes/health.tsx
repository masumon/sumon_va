import { useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { AppText as Text } from '../src/ui/AppText';
import { AppIcon } from '../src/ui/AppIcon';
import { useAppPreferences } from '../src/app/AppPreferences';
import { formatBangladeshDateTime, formatBangladeshNumber } from '../src/i18n/date-time';
import { useHealth } from '../src/va/useHealth';
import type { Issue } from '../src/va/health';
import { Page } from '../src/va/Page';
import { Pill, Section, Tag, useKitColors } from '../src/va/ui/Kit';
import { startService } from '../modules/va-bridge';

const SEV = {
  critical: { tone: 'danger' as const, bn: 'গুরুতর', en: 'Serious', icon: 'alert-circle' as const },
  warn: { tone: 'gold' as const, bn: 'সতর্কতা', en: 'Warning', icon: 'alert' as const },
  info: { tone: 'ocean' as const, bn: 'তথ্য', en: 'Info', icon: 'information-outline' as const },
};

/** Everything the app notices, live: what happened, why, and the button that fixes it (Nocturne Kit). */
export default function HealthScreen() {
  const { language } = useAppPreferences();
  const bn = language === 'bn';
  const { pal, ctx } = useKitColors();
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
    } else if (f.action === 'restart-sync') {
      startService();
      setTimeout(reload, 1500);
    } else {
      reload();
    }
  };

  const heroTone = serious ? 'danger' : warn ? 'gold' : 'emerald';
  const heroTitle = serious
    ? (bn ? `${formatBangladeshNumber(serious, language)}টি জিনিস এখনই ঠিক করুন` : `${serious} things to fix now`)
    : warn
      ? (bn ? `${formatBangladeshNumber(warn, language)}টি জিনিস দেখে নিন` : `${warn} things to check`)
      : loading && issues.length === 0
        ? (bn ? 'দেখছি…' : 'Checking…')
        : (bn ? 'সব ঠিকঠাক চলছে' : 'Everything is working');
  const heroSub = serious || warn
    ? (bn ? 'নিচের বোতাম চাপলেই ঠিক করার জায়গায় নিয়ে যাবে।' : 'The button below takes you straight to the fix.')
    : (bn
      ? `বার্তা আসছে, সহকারী চলছে। শেষ দেখা: ${bridge.lastOk ? formatBangladeshDateTime(new Date(bridge.lastOk), language) : 'এইমাত্র'}`
      : 'Messages arrive and the assistant is working.');

  return (
    <Page title={bn ? 'সব ঠিক আছে কি না' : 'Is everything OK?'} subtitle={bn ? 'সমস্যা থাকলে এক চাপে ঠিক করুন' : 'Fix any problem in one tap'} onRefresh={onPull} refreshing={pull}>
      <View style={{ gap: 12 }}>
        <Section tone={heroTone} icon={serious ? 'alert-circle-outline' : warn ? 'alert-outline' : 'check-decagram-outline'} title={heroTitle}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Text style={{ flex: 1, color: pal.textSecondary, lineHeight: 20 }}>{heroSub}</Text>
            {loading ? <ActivityIndicator color={ctx[heroTone].base} accessibilityLabel={bn ? 'দেখা হচ্ছে' : 'Checking'} /> : null}
          </View>
        </Section>

        {issues.length === 0 ? (
          <Section tone="emerald" icon={loading ? 'timer-sand' : 'check-circle-outline'} title={bn ? 'সিস্টেম অবস্থা' : 'System status'}>
            <Text style={{ color: pal.textSecondary, lineHeight: 21 }}>
              {loading
                ? (bn ? 'ফোন ও সহকারীর অবস্থা দেখে নিচ্ছি…' : 'Checking phone and assistant system status…')
                : (bn ? 'কোনো জরুরি সমস্যা নেই। বার্তা আসছে, সংযোগ ঠিক আছে, দরকারি অনুমতিগুলো দেওয়া আছে, সহকারীর বুদ্ধি চলছে।' : 'No urgent problems. Messages arrive, the connection is fine, permissions are set, and AI works.')}
            </Text>
          </Section>
        ) : issues.map((i) => {
          const sv = SEV[i.severity];
          return (
            <Pressable key={i.key} disabled={!i.fix} accessibilityRole={i.fix ? 'button' : undefined}
              accessibilityLabel={i.fix ? `${bn ? i.bn : i.en}. ${bn ? i.fix.bn : i.fix.en}` : undefined}
              onPress={() => fix(i)} style={({ pressed }) => ({ opacity: pressed ? 0.88 : 1 })}>
              <Section tone={sv.tone} icon={sv.icon} title={bn ? i.bn : i.en}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Tag tone={sv.tone} label={bn ? sv.bn : sv.en} />
                </View>
                <Text style={{ color: pal.textSecondary, lineHeight: 21 }}>{bn ? i.whyBn : i.whyEn}</Text>
                {i.fix ? <Pill tone="primary" icon="wrench-outline" label={bn ? i.fix.bn : i.fix.en} onPress={() => fix(i)} /> : null}
              </Section>
            </Pressable>
          );
        })}

        <Section tone="ocean" icon="connection" title={bn ? 'সংযোগের বিবরণ' : 'Connection details'}>
          <Pressable accessibilityRole="button" onPress={() => router.push('/setup' as never)} style={{ gap: 6 }}>
            <Text style={{ color: pal.textPrimary }}>{bn ? 'পেছনে চলা সংযোগ: ' : 'Updating in background: '}{bridge.serviceAlive ? (bn ? 'চালু' : 'running') : (bn ? 'বন্ধ' : 'stopped')}</Text>
            <Text style={{ color: pal.textSecondary }}>{bn ? 'শেষবার সংযোগ হয়েছে: ' : 'Last updated: '}{bridge.lastOk ? formatBangladeshDateTime(new Date(bridge.lastOk), language) : (bn ? 'এখনও হয়নি' : 'not yet')}</Text>
            <Text style={{ color: pal.textSecondary }}>{bn ? 'পাঠাতে বাকি: ' : 'Waiting to upload: '}{formatBangladeshNumber(bridge.queued, language)}</Text>
            <Text style={{ color: pal.textSecondary }}>{bn ? 'অ্যাকাউন্ট: ' : 'Account: '}{bridge.accountEmail || (bridge.accountName ? `${bridge.accountName} · ${bn ? 'Telegram/ফোন দিয়ে ঢোকা' : 'Telegram/phone login'}` : (bn ? 'এই ফোন জোড়া আছে' : 'This phone is connected'))}</Text>
            {bridge.lastError ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <AppIcon name="alert-outline" size={16} color={ctx.danger.base} />
                <Text style={{ color: ctx.danger.base, flex: 1 }}>{bn ? 'সংযোগে সমস্যা হয়েছে — একটু পরে আবার চেষ্টা হবে' : 'Could not connect — it will try again shortly'}</Text>
              </View>
            ) : null}
          </Pressable>
          <Pill tone="neutral" icon="refresh" label={bn ? 'আবার পরীক্ষা করুন' : 'Check again'} onPress={reload} />
        </Section>
      </View>
    </Page>
  );
}
