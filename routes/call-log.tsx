import { View } from 'react-native';
import { AppText as Text } from '../src/ui/AppText';
import { Card, EmptyNote, useKit } from '../src/ui/AppKit';
import { formatBangladeshDateTime, formatBangladeshNumber } from '../src/i18n/date-time';
import { va } from '../src/va/api';
import { useLoad } from '../src/va/hooks';
import { Page, Status } from '../src/va/Page';

const CH_BN: Record<string, string> = {
  notif: 'ফোন অ্যাপ',
  sms: 'সিম কল',
  whatsapp: 'WhatsApp',
  telegram: 'Telegram',
  call: 'সিম কল',
};

/** Master Plan §6.3 — missed-call verification and the call-duration log: who called, who was missed, and how long each answered call lasted. */
export default function CallLogScreen() {
  const { bn, language } = useKit();
  const st = useLoad(() => va.callLog(30), 'call-log', 20000);
  const d = st.data;
  const totalTxt = formatBangladeshNumber(d?.total ?? 0, language);
  return (
    <Page title={bn ? 'কল ও মিসড কল' : 'Calls & missed calls'} subtitle={bn ? 'শেষ ৩০ দিন: কে কল করেছে, কারটা মিস হয়েছে, কতক্ষণ কথা হয়েছে' : 'Last 30 days: who called, who was missed, how long you talked'} back={bn ? 'আরও সেটিং' : 'More settings'} onRefresh={st.reload} refreshing={st.loading && !!d} bottomPadding={40}>
      <Status loading={st.loading && !d} error={d ? null : st.error} onRetry={st.reload} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />
      {d ? (
        <Card title={bn ? `মোট ${totalTxt}টি কল` : `${d.total} calls`}>
          {d.items.length === 0 ? <EmptyNote icon="phone-outline" text={bn ? 'এই সময়ে কোনো কলের রেকর্ড নেই' : 'No call records in this period'} /> : (
            <View style={{ gap: 10 }}>
              {d.items.map((it, i) => {
                let when = it.at;
                try { if (it.at) when = formatBangladeshDateTime(it.at, language); } catch { /* keep raw */ }
                const ch = bn ? (CH_BN[it.channel] ?? it.channel) : it.channel;
                return (
                  <View key={`${it.at}-${i}`}>
                    <Text style={{ fontWeight: '600', lineHeight: 22 }}>{it.name} · {it.missed ? (bn ? 'মিসড কল' : 'Missed call') : (bn ? 'কল' : 'Call')}</Text>
                    {it.duration_text ? <Text style={{ opacity: 0.75, lineHeight: 21 }}>{it.duration_text}</Text> : null}
                    <Text style={{ opacity: 0.55, fontSize: 12 }}>{when || it.at} · {ch}</Text>
                  </View>
                );
              })}
            </View>
          )}
        </Card>
      ) : null}
    </Page>
  );
}
