import { View } from 'react-native';
import { AppText as Text } from '../src/ui/AppText';
import { Card, EmptyNote, useKit } from '../src/ui/AppKit';
import { va } from '../src/va/api';
import { useLoad } from '../src/va/hooks';
import { Page, Status } from '../src/va/Page';

/** Master Plan §6.1 — "কী পাঠিয়েছে (৳০)": what the secretary sent, to whom, and whether it arrived. Every channel is free, so the cost is always ৳০. */
export default function SentAuditScreen() {
  const { bn } = useKit();
  const st = useLoad(() => va.sentAudit(7), 'sent-audit', 20000);
  const d = st.data;
  return (
    <Page title={bn ? 'কী পাঠিয়েছে (৳০)' : 'What was sent (৳0)'} subtitle={bn ? 'শেষ ৭ দিনে সহকারীর পাঠানো সব বার্তা ও তার অবস্থা' : "Everything the secretary sent in the last 7 days"} back={bn ? 'আরও সেটিং' : 'More settings'} onRefresh={st.reload} refreshing={st.loading && !!d} bottomPadding={40}>
      <Status loading={st.loading && !d} error={d ? null : st.error} onRetry={st.reload} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />
      {d ? (
        <Card title={bn ? `মোট ${d.total}টি · খরচ ৳০` : `${d.total} sent · cost ৳0`}>
          {d.items.length === 0 ? <EmptyNote icon="send-outline" text={bn ? 'এই সময়ে কিছু পাঠানো হয়নি' : 'Nothing sent in this period'} /> : (
            <View style={{ gap: 10 }}>
              {d.items.map((it, i) => (
                <View key={`${it.at}-${i}`}>
                  <Text style={{ fontWeight: '600', lineHeight: 22 }}>{it.to} · {it.channel} · {it.status}</Text>
                  {it.preview ? <Text style={{ opacity: 0.75, lineHeight: 21 }}>{it.preview}</Text> : null}
                  <Text style={{ opacity: 0.55, fontSize: 12 }}>{it.at} · ৳{it.cost_taka}</Text>
                </View>
              ))}
            </View>
          )}
        </Card>
      ) : null}
    </Page>
  );
}
