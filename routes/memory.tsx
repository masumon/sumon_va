import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { AppText as Text } from '../src/ui/AppText';
import { AppBadge, AppButton, AppIconButton } from '../src/ui/AppSurface';
import { Card, EmptyNote, Field, useKit } from '../src/ui/AppKit';
import { useAppFeedback } from '../src/ui/AppFeedback';
import { va, errTone } from '../src/va/api';
import { useLoad } from '../src/va/hooks';
import { Page, Status } from '../src/va/Page';
import { num } from '../src/va/bd';
import { memoryTracking } from '../src/va/memoryTracking';

/**
 * স্মৃতি — প্রতিটি মানুষের সম্পর্ক, পছন্দ, আগের কথা আর সিদ্ধান্ত এক জায়গায়।
 * id ছাড়া খুললে মানুষ খুঁজে নেওয়া যায়; id থাকলে তার স্মৃতি দেখায়।
 * নিয়মটা স্ক্রিনেই লেখা থাকে: এই স্মৃতি শুধু এই মানুষের প্রসঙ্গে ব্যবহার
 * হয়, AI-কে শেখানো হয় না। তথ্য যোগ/সংশোধন আগের facts/profile স্ক্রিনেই।
 */
export default function MemoryScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { bn } = useKit();
  const cid = typeof id === 'string' ? id : '';

  return (
    <Page
      title={bn ? 'স্মৃতি' : 'Memory'}
      subtitle={bn ? 'প্রতিটি মানুষের কথা মনে রাখা' : 'What to remember about each person'}
    >
      {cid ? <MemoryBody key={cid} cid={cid} /> : <PickPerson />}
    </Page>
  );
}

function PickPerson() {
  const { bn } = useKit();
  const [q, setQ] = useState('');
  const [searched, setSearched] = useState(false);
  const found = useLoad(() => (q.trim() ? va.contacts('all', q.trim(), 1) : Promise.resolve({ items: [], total: 0, page: 1 })), 'contacts:memory', 0);
  // Phone audit 2026-12-16: the page no longer opens empty — recent people are shown to tap straight away.
  const recent = useLoad(() => va.contacts('all', '', 1), 'contacts:memory-recent', 0);
  const items = found.data?.items ?? [];
  const search = () => { setSearched(true); void found.reload(); };
  return (
    <>
      <Field
        label={bn ? 'কার স্মৃতি দেখবেন' : 'Whose memory do you want to see'}
        value={q}
        onChangeText={setQ}
        placeholder={bn ? 'নাম বা নম্বর লিখুন' : 'Type a name or number'}
      />
      <AppButton label={bn ? 'খুঁজুন' : 'Search'} disabled={q.trim().length < 2} onPress={search} />
      {!searched ? (
        (recent.data?.items ?? []).length ? (
          <>
            <EmptyNote icon="brain" text={bn ? 'সাম্প্রতিক মানুষ — চাপলেই তাঁর স্মৃতি খুলবে' : 'Recent people — tap one'} />
            {(recent.data?.items ?? []).filter((c) => !c.is_family).slice(0, 12).map((c) => (
              <Card key={c.id} title={c.name ?? c.phone} onPress={() => router.push(`/memory?id=${c.id}`)}>
                <Text>{bn ? 'স্মৃতি দেখুন' : 'Open memory'}</Text>
              </Card>
            ))}
          </>
        ) : (
          <EmptyNote icon="brain" text={bn ? 'নাম বা নম্বর লিখে মানুষটি বেছে নিন' : 'Type a name or number, then pick the person'} />
        )
      ) : found.loading && items.length === 0 ? (
        <Status loading error={null} />
      ) : items.length === 0 ? (
        <EmptyNote icon="account-search-outline" text={bn ? 'এই নামে কাউকে পাওয়া যায়নি' : 'Nobody matches that name'} />
      ) : (
        items.slice(0, 20).map((c) => (
          <Pressable key={c.id} onPress={() => router.push(`/memory?id=${c.id}`)}>
            <Card title={c.name ?? c.phone}>
              <Text>{c.phone}</Text>
            </Card>
          </Pressable>
        ))
      )}
    </>
  );
}

function MemoryBody({ cid }: { cid: string }) {
  const { bn } = useKit();
  const { showSnackbar } = useAppFeedback();
  const [decision, setDecision] = useState('');
  const [busy, setBusy] = useState(false);
  const mem = useLoad(() => memoryTracking.memory(cid), `memory:${cid}`, 30000);
  const m = mem.data;

  const act = async (fn: () => Promise<unknown>, okBn: string, okEn: string) => {
    setBusy(true);
    try {
      await fn();
      await mem.reload();
      showSnackbar(bn ? okBn : okEn, 'success');
    } catch (e) {
      showSnackbar(e instanceof Error ? e.message : '', errTone(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Status loading={mem.loading && !m} error={m ? null : mem.error} onRetry={mem.reload} retryLabel={bn ? 'আবার চেষ্টা করুন' : 'Try again'} />
      {m ? (
        <>
          <Card title={m.name}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <AppBadge label={`${bn ? 'তথ্য' : 'Facts'} ${num(m.counts.facts, bn)}`} tone="neutral" />
              <AppBadge label={`${bn ? 'সিদ্ধান্ত বাকি' : 'Decisions open'} ${num(m.counts.decisions_open, bn)}`} tone="primary" />
              <AppBadge label={`${bn ? 'কাজ বাকি' : 'Tasks open'} ${num(m.counts.tasks_open, bn)}`} tone="warning" />
              <AppBadge label={`${bn ? 'কাজ শেষ' : 'Tasks done'} ${num(m.counts.tasks_done, bn)}`} tone="success" />
              {m.is_family ? <AppBadge label={bn ? 'পরিবার' : 'Family'} tone="primary" /> : null}
              {m.is_private ? <AppBadge label={bn ? 'ব্যক্তিগত' : 'Private'} tone="warning" /> : null}
            </View>
            <Text>{m.ai_note}</Text>
          </Card>

          {m.facts.filter((f) => f.status === 'active').length > 0 ? (
            <Card title={bn ? 'মনে রাখা তথ্য' : 'Remembered facts'}>
              {m.facts.filter((f) => f.status === 'active').map((f) => (
                <View key={f.id} style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                  <Text style={{ flex: 1 }}>{f.text}</Text>
                  {f.inferred ? <AppBadge label={bn ? 'অনুমান' : 'Inferred'} tone="neutral" /> : null}
                </View>
              ))}
            </Card>
          ) : null}

          {Object.keys(m.person_profile).filter((k) => k !== 'updated_at').length > 0 ? (
            <Card title={bn ? 'পছন্দ ও ধরন' : 'Preferences and style'}>
              {Object.entries(m.person_profile).filter(([k]) => k !== 'updated_at').map(([k, v]) => (
                <Text key={k}>{k}: {Array.isArray(v) ? v.join(', ') : String(v ?? '')}</Text>
              ))}
            </Card>
          ) : null}

          <Card title={bn ? 'সিদ্ধান্ত' : 'Decisions'}>
            {m.decisions.length === 0 ? (
              <EmptyNote icon="clipboard-text-outline" text={bn ? 'এখনো কোনো সিদ্ধান্ত লেখা হয়নি' : 'No decisions recorded yet'} />
            ) : (
              m.decisions.map((d) => (
                <View key={d.id} style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                  <Text style={{ flex: 1 }}>{d.text}</Text>
                  {d.status === 'open' ? (
                    <AppIconButton
                      icon="check-circle-outline"
                      label={bn ? 'শেষ করুন' : 'Mark done'}
                      onPress={() => void act(() => memoryTracking.completeDecision(cid, d.id), 'সিদ্ধান্ত শেষ হলো', 'Decision marked done')}
                      loading={busy}
                    />
                  ) : (
                    <AppBadge label={bn ? 'শেষ' : 'Done'} tone="success" />
                  )}
                  <AppIconButton
                    icon="trash-can-outline"
                    label={bn ? 'মুছুন' : 'Delete'}
                    onPress={() => void act(() => memoryTracking.deleteDecision(cid, d.id), 'সিদ্ধান্ত মুছে ফেলা হলো', 'Decision deleted')}
                    loading={busy}
                  />
                </View>
              ))
            )}
            <Field
              label={bn ? 'নতুন সিদ্ধান্ত' : 'New decision'}
              value={decision}
              onChangeText={setDecision}
              placeholder={bn ? 'যেমন: দাম নিয়ে পরে কথা হবে' : 'e.g. We will talk about the price later'}
            />
            <AppButton
              label={bn ? 'মনে রাখুন' : 'Remember it'}
              disabled={decision.trim().length < 3}
              loading={busy}
              onPress={() => void act(async () => { await memoryTracking.addDecision(cid, decision.trim()); setDecision(''); }, 'সিদ্ধান্ত মনে রাখা হলো', 'Decision remembered')}
            />
          </Card>

          <AppButton
            label={bn ? 'স্মৃতি গুছিয়ে নিন' : 'Tidy up memory'}
            variant="secondary"
            loading={busy}
            onPress={() => void act(() => memoryTracking.consolidate(cid), 'স্মৃতি গুছিয়ে নেওয়া হলো', 'Memory tidied up')}
          />
          <Pressable onPress={() => router.push(`/profile?id=${cid}`)}>
            <Text>{bn ? 'পছন্দ ও তথ্য বদলাতে তথ্য দেখুন' : 'Open the person’s details to change preferences and facts'}</Text>
          </Pressable>
        </>
      ) : null}
    </>
  );
}
