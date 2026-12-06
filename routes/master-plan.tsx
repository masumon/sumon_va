import { View } from 'react-native';
import { AppText as Text } from '../src/ui/AppText';
import { Card, useKit } from '../src/ui/AppKit';
import { va } from '../src/va/api';
import { useLoad } from '../src/va/hooks';
import { Page, Status } from '../src/va/Page';

/**
 * Master Plan (2026-12-04) status: which of the plan's pieces are on,
 * and which are built and ready but waiting for the owner to activate an
 * outside service (live calls, Soniox/Sarvam, Mission Control). Read-only —
 * switches live in the server config / env, never in this screen.
 */
export default function MasterPlanScreen() {
  const { bn } = useKit();
  const st = useLoad(() => va.masterPlanStatus(), 'master-plan-status', 30000);
  const d = st.data;
  const on = (d?.switches ?? []).filter((s) => s.on);
  const off = (d?.switches ?? []).filter((s) => !s.on);
  return (
    <Page title={bn ? 'মাস্টার প্ল্যান' : 'Master Plan'} subtitle={bn ? 'কোন অংশ চালু, কোনটা তৈরি কিন্তু বন্ধ' : 'What is on, and what is ready but off'} back={bn ? 'আরও সেটিং' : 'More settings'} onRefresh={st.reload} refreshing={st.loading && !!d} bottomPadding={40}>
      <Status loading={st.loading && !d} error={d ? null : st.error} onRetry={st.reload} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />
      {d ? (
        <>
          <Card title={bn ? 'সেক্রেটারির পরিচয়' : 'Secretary identity'}>
            <Text style={{ lineHeight: 24 }}>{d.identity}</Text>
          </Card>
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
          <Card title={bn ? 'আজকের নামাজ (ঢাকা/সিলেট, অফলাইন হিসাব)' : "Today's prayers (offline)"}>
            <View style={{ gap: 6 }}>
              {Object.entries(d.prayer_today.times).map(([k, v]) => (
                <Text key={k} style={{ lineHeight: 22 }}>{k}: {v}</Text>
              ))}
              {d.prayer_today.in_prayer ? <Text style={{ lineHeight: 22 }}>{bn ? `এখন নামাজের সময় (${d.prayer_today.in_prayer})` : `Prayer time now (${d.prayer_today.in_prayer})`}</Text> : null}
            </View>
          </Card>
        </>
      ) : null}
    </Page>
  );
}
