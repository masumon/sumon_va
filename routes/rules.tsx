import { useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { AppText as Text } from '../src/ui/AppText';
import { AppButton } from '../src/ui/AppSurface';
import { Card, ChipGroup, Field, MoreBox, ToggleRow, useKit } from '../src/ui/AppKit';
import { AppConfirmDialog, useAppFeedback } from '../src/ui/AppFeedback';
import { va, clearApiCache, errTone, type CustomRole } from '../src/va/api';
import { useLoad } from '../src/va/hooks';
import { useShell } from '../src/va/shell';
import { Hero } from '../src/va/Hero';
import { CATEGORY, CATEGORY_KEYS, assistantPower } from '../src/va/labels';
import { Page, Status } from '../src/va/Page';
import { InfoHint } from '../src/va/InfoHint';
import { num } from '../src/va/bd';
import { SegmentedTabs } from '../src/va/SegmentedTabs';
import { TeachAndSylhetiCards, VoiceSettingsCard } from '../src/va/VoiceAndTeachCards';
import { activeRoleIds, rolePatch, toggleRole } from '../src/va/roles';
import { fonts, typography } from '../src/theme';

type RulesTab = 'main' | 'categories' | 'speed' | 'spam';
const SECS = ['10', '20', '40', '60', '120'] as const;
const PER_HOUR = ['3', '5', '10', '20'] as const;
const HOLD = ['2', '6', '12', '24'] as const;
const KEEP = ['30', '60', '90', '180'] as const;
const GROUP = ['0', '3', '5', '7'] as const;
const REMIND = ['0', '10', '15', '20', '30'] as const;
const LEAD = ['0', '30', '60', '120'] as const;
const BURST = ['5', '10', '15'] as const;
const URGENT_PER_DAY = ['3', '5', '10', '20'] as const;

/** 4-Tab Rules & Control Center: Main & Calls · Categories & Names · Speed & Reminders · Spam & Limits. */
export default function RulesScreen() {
  const { bn, colors } = useKit();
  const { showSnackbar } = useAppFeedback();
  const [tab, setTab] = useState<RulesTab>('main');
  const cfg = useLoad(() => va.assistantConfig(), 'assistant-config');
  const c = cfg.data?.config;
  const [names, setNames] = useState<{ given?: string; assistant?: string; owner?: string; replyBy?: string }>({});
  const [lists, setLists] = useState<{ allow?: string; block?: string }>({});
  const [ownerWa, setOwnerWa] = useState<string | undefined>(undefined);
  const [newRoleName, setNewRoleName] = useState('');
  const [newRoleInstr, setNewRoleInstr] = useState('');
  const [dropRole, setDropRole] = useState<CustomRole | null>(null);
  const [sendingReport, setSendingReport] = useState(false);
  const [showAllCats, setShowAllCats] = useState(false);
  const saveChain = useRef<Promise<boolean>>(Promise.resolve(true));

  const save = async (patch: Record<string, unknown>): Promise<boolean> => {
    const next = saveChain.current.then(async () => {
      try {
        await va.saveAssistantConfig(patch);
        clearApiCache();
        useShell.getState().refresh();
        await cfg.reload();
        showSnackbar(bn ? 'সংরক্ষণ হয়েছে' : 'Saved', 'success');
        return true;
      }
      catch (e) { showSnackbar(e instanceof Error ? e.message : '', errTone(e)); return false; }
    });
    saveChain.current = next;
    return next;
  };

  // The emergency stop sits above the main switch: same words as the header, home and health
  // ("থামানো আছে"), never "সচল আছে" while nothing is going out.
  const overview = useLoad(() => va.overview(), 'overview', 30000);
  const stopped = assistantPower(overview.data) === 'stopped';

  return (
    <Page
      title={bn ? 'সহকারীর অবস্থা ও নিয়ম' : 'Assistant status & rules'}
      hideHeader
      onRefresh={cfg.reload}
      refreshing={cfg.loading && !!c}
    >
      <Status loading={cfg.loading && !c} error={c ? null : cfg.error} onRetry={cfg.reload} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />
      {c ? (
        <>
          <Hero
            icon="robot-outline"
            eyebrow={bn ? 'আমার অবস্থা ও নিয়ম' : 'My status & rules'}
            title={stopped ? (bn ? 'সহকারী থামানো আছে' : 'Assistant is paused') : c.enabled ? (bn ? 'সহকারী সচল আছে' : 'Assistant is on') : (bn ? 'সহকারী বন্ধ আছে' : 'Assistant is off')}
            subtitle={stopped ? (bn ? 'জরুরি থামানো চালু — কাউকে উত্তর যাচ্ছে না, বার্তা শুধু জমা হচ্ছে' : 'Emergency stop is on — nothing goes out') : c.enabled ? (c.mode === 'auto' ? (bn ? `এখন সহকারী: নিজে উত্তর দেবে${c.ai.family_ai ? ' (পরিবারেও)' : ''}` : `Mode: replies by itself${c.ai.family_ai ? ' (family too)' : ''}`) : (bn ? 'এখন সহকারী: শুধু খসড়া বানাবে' : 'Mode: drafts only')) : (bn ? 'বার্তা শুধু বার্তার বাক্সে জমা হবে' : 'Messages only collect in your messages')}
          >
            {stopped ? (
              <Pressable accessibilityRole="button" onPress={() => router.push('/master-plan' as never)}
                style={({ pressed }) => [{ minHeight: 44, borderRadius: 12, borderWidth: 1, borderColor: 'rgba(52, 211, 153, 0.54)', alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(16, 185, 129, 0.34)' }, pressed && { opacity: 0.85 }]}>
                <Text style={{ fontSize: 13, fontFamily: fonts.bold, color: '#ECFDF5' }}>{bn ? '▶ আবার চালান' : '▶ Resume'}</Text>
              </Pressable>
            ) : (
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Pressable
                accessibilityRole="switch"
                accessibilityState={{ checked: c.enabled }}
                accessibilityLabel={bn ? 'সহকারী চালু বা বন্ধ করুন' : 'Turn assistant on or off'}
                onPress={() => void save({ enabled: !c.enabled })}
                style={({ pressed }) => [{ flex: 1, minHeight: 44, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14, borderColor: c.enabled ? 'rgba(52, 211, 153, 0.54)' : 'rgba(148, 163, 184, 0.20)', backgroundColor: c.enabled ? 'rgba(16, 185, 129, 0.34)' : 'rgba(17, 27, 41, 0.62)' }, pressed && { opacity: 0.85 }]}
              >
                <Text style={{ fontSize: 13, fontFamily: fonts.bold, color: '#ECFDF5' }}>{c.enabled ? (bn ? 'সচল আছে' : 'On') : (bn ? 'চালু করুন' : 'Turn on')}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="switch"
                accessibilityState={{ checked: c.mode === 'auto' }}
                accessibilityLabel={bn ? 'নিজে উত্তর দেবে, নাকি শুধু খসড়া বানাবে' : 'Reply by itself or drafts only'}
                onPress={() => void save({ ...(c.mode !== 'auto' && !c.enabled ? { enabled: true } : {}), mode: c.mode === 'auto' ? 'shadow' : 'auto' })}
                style={({ pressed }) => [{ flex: 1, minHeight: 44, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14, borderColor: 'rgba(56, 189, 248, 0.34)', backgroundColor: 'rgba(14, 58, 77, 0.48)' }, pressed && { opacity: 0.85 }]}
              >
                <Text style={{ fontSize: 13, fontFamily: fonts.bold, color: '#7DD3FC' }}>{c.mode === 'auto' ? (bn ? 'নিজে উত্তর দেবে' : 'Replies itself') : (bn ? 'শুধু খসড়া' : 'Drafts only')}</Text>
              </Pressable>
            </View>
            )}
          </Hero>

          {/* 4 Unified Tabs: Main · Categories & Teach · Voice & Timing · Spam */}
          <SegmentedTabs<RulesTab>
            value={tab}
            onChange={setTab}
            items={[
              { key: 'main', label: bn ? 'মূল ও কল' : 'Main' },
              { key: 'categories', label: bn ? 'শেখানো' : 'Teach' },
              { key: 'speed', label: bn ? 'কণ্ঠ ও সময়' : 'Voice & time' },
              { key: 'spam', label: bn ? 'স্প্যাম' : 'Spam' },
            ]}
          />

          {tab === 'main' ? (
            <>
              <Card icon="toggle-switch-outline" title={bn ? 'কীভাবে উত্তর যাবে' : 'How it replies'}>
                {!c.enabled ? (
                  <InfoHint text={bn ? 'সহকারী এখন বন্ধ — তাই নিজে উত্তর, সহকারীর বুদ্ধি ও ভয়েস কোনোটিই কাজ করবে না। তবে আপনার সব বার্তা বার্তার বাক্সে নিরাপদে জমা হতে থাকবে।' : 'Assistant is off — messages still arrive safely.'} />
                ) : null}
                <ToggleRow icon="power" label={bn ? 'সহকারী চালু (সব চালু/বন্ধ সুইচ)' : 'Assistant on (all on/off switch)'} hint={bn ? 'চালু: সহকারী বার্তা বুঝবে ও উত্তর/খসড়া বানাবে। বন্ধ: শুধু বার্তার বাক্সে জমা হবে, কোনো উত্তর যাবে না।' : 'Off: messages still collect.'} value={c.enabled} onChange={(v) => void save({ enabled: v })} />
                <ToggleRow icon="robot-outline" label={bn ? 'নিজে নিজে উত্তর' : 'Reply by itself'} hint={bn ? 'চালু: সহকারী নিজেই উত্তর পাঠাবে। বন্ধ: শুধু খসড়া বানাবে, আপনি অনুমোদন দিলে যাবে।' : 'Off = drafts, sent when you approve.'} value={c.mode === 'auto'} onChange={(v) => void save({ ...(v && !c.enabled ? { enabled: true } : {}), mode: v ? 'auto' : 'shadow' })} />
                <ToggleRow icon="brain" label={bn ? 'সহকারীর বুদ্ধি দিয়ে বুঝে নেওয়া' : 'Understand with AI'} hint={bn ? 'চালু: ছবি, লেখা ও অর্থ বুঝে কথা বলবে। বন্ধ: শুধু আপনার বাঁধা নিয়মে চলবে।' : 'Off = rules only.'} value={c.ai.enabled} onChange={(v) => void save({ ai: { enabled: v } })} />
                <ToggleRow icon="microphone-outline" label={bn ? 'ভয়েস বার্তা লিখে ফেলা' : 'Write down voice notes'} hint={bn ? 'চালু থাকলে বাংলা ও সিলেটি ভয়েস লিখে বোঝে (ওপরের বুদ্ধি চালু থাকতে হবে)।' : 'Requires AI above to be on.'} value={c.ai.voice} onChange={(v) => void save({ ai: { voice: v } })} />
                <ToggleRow icon="shield-lock-outline" label={bn ? 'পরিবার ও ব্যক্তিগত ভয়েস-ছবি বুঝে লিখে রাখা' : 'Understand family & private voice/photos'} hint={bn ? 'চালু: আলাদা সুরক্ষিত ভল্ট ও মাস্ক ব্যবহার করে কোড/গোপন নম্বর ঢেকে শুধু অর্থটুকু বুঝে লক করে রাখবে (নিজে উত্তর পাঠাবে না)। বন্ধ: পরিবারের ভয়েস ও ছবি সহকারী একদমই খুলবে না।' : 'On: understands family/private voice & photos with codes/IDs masked and sealed (never auto-replies). Off: family media stays untouched.'} value={c.ai.private_voice ?? true} onChange={(v) => void save({ ai: { private_voice: v } })} />
                <ToggleRow icon="account-group-outline" label={bn ? 'পরিবারের চ্যাটেও সহকারী নিজে উত্তর দেবে' : 'Reply by itself in family chats too'} hint={bn ? 'চালু: পরিবারের লেখার চ্যাটও সহকারী পড়ে উত্তর লিখবে ও পাঠাবে। বন্ধ: পরিবারের লেখার চ্যাট অনলাইনে পড়ানো বা নিজে উত্তর পাঠানো বন্ধ থাকবে — শুধু জরুরি হলে আপনাকে জানাবে।' : 'On = family text chats also get smart reading and auto-replies. Off = family text stays local and never gets unapproved replies.'} value={c.ai.family_ai ?? false} onChange={(v) => void save({ ai: { family_ai: v } })} />
                <ToggleRow icon="phone-ring-outline" label={bn ? 'মিসড কল ও কলের কৌশলী নিজে উত্তর' : 'Tactful reply by itself on missed calls'} hint={bn ? 'মিসড কলে ভদ্র উত্তর দেবে ও কলব্যাকের কাজ বানাবে।' : 'Crafts a polite status-aware reply on missed calls + callback task.'} value={c.call_tactical_reply ?? true} onChange={(v) => void save({ call_tactical_reply: v, calls: { ...(c.calls || { burst_min: 10, escalate_after: 0, reply: v }), reply: v } })} />
                <ToggleRow icon="cellphone-check" label={bn ? 'ফোন হাতে সচল থাকলে নিজে উত্তরের বদলে খসড়া' : 'Draft instead of replying by itself while holding phone'} hint={bn ? 'ফোন হাতে থাকলে নিজে উত্তরের বদলে খসড়া বানাবে।' : 'Prepares a draft instead of auto-sending while phone is active.'} value={c.presence_draft_when_active ?? true} onChange={(v) => void save({ presence_draft_when_active: v })} />
              </Card>

              <MoreBox
                title={bn ? 'আরও বিস্তারিত দেখুন (দ্বিতীয় WhatsApp, ভূমিকা ও সময়সূচি)' : 'Show more details (second WhatsApp, roles & routine)'}
              >
                <Card icon="whatsapp" title={bn ? 'আমার দ্বিতীয় WhatsApp নম্বর (সব খবর)' : 'My second WhatsApp number'}>
                  <ToggleRow icon="bell-ring-outline" label={bn ? 'নম্বরে alert পাঠান' : 'Send alerts to the number'} hint={bn ? 'চালু থাকলে জরুরি জানান, সারাংশ ও রিপোর্ট এই নম্বরে যাবে (আগে WhatsApp, না গেলে SMS)। বন্ধ থাকলে নম্বরে কিছুই যাবে না — WhatsApp-ও নয়, SMS-ও নয়। একই জানান বারবার যাবে না।' : 'On: alerts, summaries and reports go to this number (WhatsApp first, SMS only if that fails). Off: nothing goes to the number at all. The same alert is never repeated.'} value={c.owner_alert_to_number ?? true} onChange={(v) => void save({ owner_alert_to_number: v })} />
                  <Field label={bn ? 'খবর পাওয়ার WhatsApp নম্বর' : 'Second WhatsApp number'} value={ownerWa ?? (c.owner_whatsapp ?? '')} onChangeText={setOwnerWa} placeholder={bn ? 'যেমন: 017XXXXXXXX' : 'e.g. 017XXXXXXXX'} hint={bn ? 'বট দেখার সময় না পেলেও জরুরি জানান, খসড়া ও সারাংশ আপনার এই আলাদা WhatsApp নম্বরে যাবে।' : 'Urgent alerts & summaries also go to this number.'} />
                  <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                    <View style={{ flex: 1 }}>
                      <AppButton variant="secondary" label={bn ? 'নম্বর সংরক্ষণ' : 'Save number'} disabled={ownerWa === undefined}
                        onPress={() => void save({ owner_whatsapp: (ownerWa ?? '').trim() }).then((ok) => { if (ok) setOwnerWa(undefined); })} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <AppButton
                        icon="send-check-outline"
                        label={bn ? 'টেস্ট রিপোর্ট পাঠান' : 'Send test report'}
                        loading={sendingReport}
                        onPress={() => {
                          setSendingReport(true);
                          void va.sendOwnerReport()
                            .then((r) => showSnackbar(r.whatsapp_queued ? (bn ? '✓ রিপোর্ট WhatsApp-এ পাঠানোর জন্য দেওয়া হয়েছে' : 'Report queued for WhatsApp') : (bn && r.note_bn ? r.note_bn : r.telegram ? (bn ? '✓ রিপোর্ট Telegram-এ পাঠানো হয়েছে' : 'Report sent to Telegram') : (bn ? 'রিপোর্ট নম্বরে যায়নি' : 'Report not sent to the number')), r.whatsapp_queued || r.telegram ? 'success' : 'info'))
                            .catch((e: unknown) => showSnackbar(e instanceof Error ? e.message : '', errTone(e)))
                            .finally(() => setSendingReport(false));
                        }}
                      />
                    </View>
                  </View>
                </Card>

                <Card icon="account-tie-outline" title={bn ? 'সহকারীর ভূমিকা' : 'Assistant roles'}>
                  <InfoHint text={bn ? 'একসঙ্গে দুটি, তিনটি বা সবগুলো ভূমিকাই চালু রাখতে পারবেন — একটা চালু করলে বাকিগুলো বন্ধ হবে না। চালু সব ভূমিকা মিলেই সহকারী উত্তর দেবে। কোনো নির্দেশে সংঘর্ষ হলে নিরাপদ নিয়ম চলবে: ব্যক্তিগত তথ্যের সুরক্ষা সবার উপরে, আর “শুধু জরুরি ফিল্টার” চালু থাকলে অজরুরি উত্তর নিজে না গিয়ে আপনার কাছে ধরা থাকবে। অন্তত একটি ভূমিকা চালু রাখতে হবে।' : 'Keep two, three or all roles on together — turning one on never turns another off. If instructions conflict, the safe rule wins: private information is protected first, and with the urgent-only filter on, non-urgent replies wait for you. At least one role stays on.'} />
                  {(c.custom_roles ?? []).length > 1 && activeRoleIds(c).length < (c.custom_roles ?? []).length ? (
                    <AppButton variant="secondary" icon="check-all" label={bn ? 'সবগুলো ভূমিকা একসঙ্গে চালু করুন' : 'Turn all roles on together'}
                      onPress={() => void save(rolePatch((c.custom_roles ?? []).map((r) => r.id)))} />
                  ) : null}
                  {(c.custom_roles ?? []).map((r) => {
                    const active = activeRoleIds(c).includes(r.id);
                    return (
                      <View key={r.id} style={{ padding: 14, borderRadius: 18, borderWidth: 1, borderColor: active ? colors.primary : colors.border, backgroundColor: active ? colors.primaryTint : colors.surfaceMuted, gap: 4 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                          <Text style={[typography.callout, { color: active ? colors.primary : colors.textPrimary, flex: 1 }]}>{r.name}{active ? (bn ? ' (চালু আছে ✓)' : ' (On ✓)') : ''}</Text>
                          <View style={{ flexDirection: 'row', gap: 6 }}>
                            <Pressable
                              accessibilityRole="switch"
                              accessibilityState={{ checked: active }}
                              accessibilityLabel={bn ? `${r.name} ভূমিকা ${active ? 'বন্ধ' : 'চালু'} করুন` : `Turn ${r.name} ${active ? 'off' : 'on'}`}
                              onPress={() => {
                                const next = toggleRole(activeRoleIds(c), r.id);
                                if (next.blockedLast) { showSnackbar(bn ? 'অন্তত একটি ভূমিকা চালু রাখুন' : 'Keep at least one role on', 'info'); return; }
                                void save(rolePatch(next.ids));
                              }}
                              style={{ minHeight: 48, justifyContent: 'center', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, backgroundColor: active ? colors.surface : colors.primary, borderWidth: active ? 1 : 0, borderColor: colors.primary }}
                            >
                              <Text style={[typography.label, { color: active ? colors.primary : colors.onPrimary }]}>{active ? (bn ? 'বন্ধ করুন' : 'Turn off') : (bn ? 'চালু করুন' : 'Turn on')}</Text>
                            </Pressable>
                            {!r.builtin ? (
                              <Pressable accessibilityRole="button" onPress={() => setDropRole(r)} style={{ minHeight: 48, justifyContent: 'center', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: colors.danger }}>
                                <Text style={[typography.label, { color: colors.danger }]}>{bn ? 'মুছুন' : 'Delete'}</Text>
                              </Pressable>
                            ) : null}
                          </View>
                        </View>
                        <Text style={{ fontSize: 12, color: colors.textSecondary }}>{r.instruction}</Text>
                      </View>
                    );
                  })}
                  <Field label={bn ? 'নতুন ভূমিকার নাম' : 'New role name'} value={newRoleName} onChangeText={setNewRoleName} placeholder={bn ? 'যেমন: অফিস ম্যানেজার' : 'e.g. Office Manager'} />
                  <Field label={bn ? 'এই ভূমিকায় সহকারী কীভাবে কথা বলবে?' : 'How should it speak in this role?'} value={newRoleInstr} onChangeText={setNewRoleInstr} placeholder={bn ? 'যেমন: ভদ্রভাবে অর্ডার ও সময় জেনে নেবে' : 'e.g. Politely ask for order & time'} />
                  <AppButton
                    variant="secondary"
                    icon="plus"
                    label={bn ? 'নতুন ভূমিকা যোগ করুন' : 'Add a role'}
                    disabled={!newRoleName.trim() || !newRoleInstr.trim()}
                    onPress={() => {
                      const id = `role_${Date.now()}`;
                      const next: CustomRole[] = [...(c.custom_roles ?? []), { id, name: newRoleName.trim(), tone: 'warm', auto_level: 'balanced', instruction: newRoleInstr.trim(), builtin: false }];
                      // নতুন ভূমিকা আগের চালুগুলোর সঙ্গে একসঙ্গে চালু হয় — আগেরগুলো বন্ধ হয় না।
                      void save({ custom_roles: next, ...rolePatch([...activeRoleIds(c), id]) }).then((ok) => { if (ok) { setNewRoleName(''); setNewRoleInstr(''); } });
                    }}
                  />
                </Card>

                <Card icon="calendar-clock" title={bn ? 'সময়সূচি, অবস্থা ও জায়গা' : 'Routine, status and places'}>
                  <AppButton variant="secondary" icon="calendar-clock" label={bn ? 'সময়সূচি ও স্থান খুলুন' : 'Open routine & places'} onPress={() => router.push('/routine' as never)} />
                </Card>
              </MoreBox>
              <AppConfirmDialog
                visible={!!dropRole}
                danger
                icon="trash-can-outline"
                title={bn ? 'এই ভূমিকাটি মুছবেন?' : 'Delete this role?'}
                description={dropRole?.name}
                confirmLabel={bn ? 'মুছুন' : 'Delete'}
                cancelLabel={bn ? 'না' : 'No'}
                onCancel={() => setDropRole(null)}
                onConfirm={() => {
                  const target = dropRole;
                  setDropRole(null);
                  if (!target) return;
                  const next = (c.custom_roles ?? []).filter((x) => x.id !== target.id);
                  const remaining = activeRoleIds(c).filter((id) => id !== target.id);
                  void save({ custom_roles: next, ...rolePatch(remaining.length ? remaining : [next[0]?.id ?? 'personal_secretary']) });
                }}
              />
            </>
          ) : null}

          {tab === 'categories' ? (
            <>
              <Card icon="shape-outline" title={bn ? 'কাদের উত্তর যাবে — ১৫টি ভাগের নিয়ম' : 'Who gets replies — 15 categories'}>
                <InfoHint text={bn ? 'সহকারী প্রতিটি বার্তা পড়ে ১৫টি বিভাগে আলাদা করে। কোনগুলোতে নিজে উত্তর দেবে তা এখানে ঠিক করুন।' : 'Choose where the assistant may answer by itself.'} />
                {(showAllCats ? CATEGORY_KEYS.filter((k) => k !== 'spam') : CATEGORY_KEYS.slice(0, 4)).map((k) => (
                  <ToggleRow key={k} icon={CATEGORY[k].icon} label={`${bn ? CATEGORY[k].bn : CATEGORY[k].en}: ${(c.categories?.[k]?.auto ?? k === 'business') ? (bn ? 'নিজে উত্তর দেবে' : 'replies by itself') : (bn ? 'শুধু খসড়া' : 'drafts only')}`}
                    hint={bn ? CATEGORY[k].hintBn : CATEGORY[k].hintEn} value={c.categories?.[k]?.auto ?? k === 'business'} onChange={(v) => void save({ categories: { [k]: { auto: v } } })} />
                ))}
                <AppButton
                  variant="ghost"
                  icon={showAllCats ? 'chevron-up' : 'chevron-down'}
                  label={showAllCats ? (bn ? 'কম বিভাগ দেখুন' : 'Show fewer categories') : (bn ? 'আরও ১০টি বিভাগ দেখুন (পরিবার, প্রবাসী, মেডিকেল…)' : 'Show 10 more categories')}
                  onPress={() => setShowAllCats((v) => !v)}
                />
                <InfoHint text={c.ai.family_ai ? (bn ? 'পরিবারেও সহকারীর নিজে উত্তর চালু আছে — বদলাতে “মূল ও কল” অংশের পরিবারের সুইচ দেখুন। স্প্যাম আলাদা হয়ে যায়।' : 'Family replies by itself are on — change it with the family switch on the Main tab. Spam is still separated.') : (bn ? 'পরিবার সব সময় ব্যক্তিগত, সেখানে সহকারী কখনও নিজে উত্তর দেয় না। স্প্যাম আলাদা হয়ে যায়।' : 'Family never gets unapproved auto-replies.')} />
              </Card>

              <Card icon="account-edit-outline" title={bn ? 'নাম ও কথার ধরন' : 'Names and wording'}>
                <Field label={bn ? 'সহকারীর নিজের নাম (ঐচ্ছিক)' : "Assistant's own name (optional)"} value={names.given ?? c.assistant_given_name ?? ''} onChangeText={(v) => setNames((s) => ({ ...s, given: v }))}
                  hint={bn ? `যেমন: রিয়া — তখন পরিচয় দেবে “${(names.given ?? c.assistant_given_name ?? '') || 'রিয়া'}, ${names.assistant ?? c.assistant_name}”। খালি রাখলে শুধু ভূমিকার নাম।` : 'e.g. Ria — it then introduces itself by that name. Leave empty for the role name only.'} />
                <Field label={bn ? 'সহকারীর নাম' : 'Assistant name'} value={names.assistant ?? c.assistant_name} onChangeText={(v) => setNames((s) => ({ ...s, assistant: v }))} />
                <Field label={bn ? 'আপনার নাম (সহকারী যা বলবে)' : 'Your name (as the assistant says it)'} value={names.owner ?? c.owner_name} onChangeText={(v) => setNames((s) => ({ ...s, owner: v }))} />
                <Field label={bn ? '“কখন উত্তর পাবেন” বলার ধরন' : 'How it says when you will reply'} value={names.replyBy ?? c.reply_by} onChangeText={(v) => setNames((s) => ({ ...s, replyBy: v }))} hint={bn ? 'যেমন: পরে সুযোগ পেলেই' : 'e.g. as soon as he can'} />
                <AppButton label={bn ? 'নাম ও কথা সংরক্ষণ' : 'Save names and wording'} disabled={names.given === undefined && names.assistant === undefined && names.owner === undefined && names.replyBy === undefined}
                  onPress={() => void save({ assistant_given_name: (names.given ?? c.assistant_given_name ?? '').trim(), assistant_name: names.assistant ?? c.assistant_name, owner_name: names.owner ?? c.owner_name, reply_by: names.replyBy ?? c.reply_by }).then((ok) => { if (ok) setNames({}); })} />
              </Card>

              <Card icon="text-box-edit-outline" title={bn ? 'বাঁধা উত্তর ও পরীক্ষা' : 'Ready answers and testing'}>
                <AppButton variant="secondary" icon="text-box-edit-outline" label={bn ? 'সহকারীর বাঁধা উত্তর বদলান' : 'Edit ready answers'} onPress={() => router.push('/scripts' as never)} />
                <AppButton variant="secondary" icon="flask-outline" label={bn ? 'সহকারীকে পরখ করুন' : 'Try the assistant'} onPress={() => router.push('/simulate' as never)} />
              </Card>

              <TeachAndSylhetiCards />
            </>
          ) : null}

          {tab === 'speed' ? (
            <>
              <VoiceSettingsCard voice={c.voice} onSave={save} />

              <Card icon="speedometer" title={bn ? 'গতি ও সীমা' : 'Speed and limits'}>
                <ChipGroup<(typeof SECS)[number]> label={bn ? 'উত্তরের আগে অপেক্ষা (সর্বোচ্চ সেকেন্ড)' : 'Wait before replying (max seconds)'} options={SECS} value={String(c.delay.max) as (typeof SECS)[number]} labelOf={(s) => num(s, bn)} onChange={(s) => { if (s) void save({ delay: { min: Math.min(20, Number(s)), max: Number(s) } }); }} />
                <ChipGroup<(typeof PER_HOUR)[number]> label={bn ? 'একজনকে ঘণ্টায় সর্বোচ্চ নিজে উত্তর' : 'Max replies by itself to one person per hour'} options={PER_HOUR} value={String(c.per_sender_hour) as (typeof PER_HOUR)[number]} labelOf={(s) => num(s, bn)} onChange={(s) => { if (s) void save({ per_sender_hour: Number(s) }); }} />
                <ChipGroup<(typeof HOLD)[number]> label={bn ? 'আমি নিজে উত্তর দিলে সহকারী চুপ থাকবে (ঘণ্টা)' : 'Stay quiet after I answer (hours)'} options={HOLD} value={String(c.hold_hours) as (typeof HOLD)[number]} labelOf={(s) => num(s, bn)} onChange={(s) => { if (s) void save({ hold_hours: Number(s) }); }} />
              </Card>

              <MoreBox title={bn ? 'আরও বিস্তারিত দেখুন (দল বাঁধা ও মনে করিয়ে দেওয়া)' : 'Show more details (putting together & reminders)'}>
                <Card icon="brain" title={bn ? 'দল বাঁধা ও মনে করিয়ে দেওয়া' : 'Putting together & reminders'}>
                  <ChipGroup<(typeof GROUP)[number]> label={bn ? 'একই মানুষের কয়েকটি বার্তা একসঙ্গে ধরে একটি উত্তর (মিনিট)' : 'Group messages (minutes)'} options={GROUP} value={String(c.grouping?.window_min ?? 5) as (typeof GROUP)[number]} labelOf={(s) => (s === '0' ? (bn ? 'বন্ধ' : 'Off') : num(s, bn))}
                    onChange={(s) => { if (s) void save({ grouping: { window_min: Number(s) } }); }} hint={bn ? 'জরুরি বার্তা অপেক্ষা করে না।' : 'Urgent messages never wait.'} />
                  <ChipGroup<(typeof REMIND)[number]> label={bn ? '“উত্তর বাকি” মনে করানো (মিনিট পর)' : '“Still unanswered” reminder (minutes)'} options={REMIND} value={String(c.reminders?.unanswered_min ?? 0) as (typeof REMIND)[number]} labelOf={(s) => (s === '0' ? (bn ? 'বন্ধ' : 'Off') : num(s, bn))}
                    onChange={(s) => { if (s) void save({ reminders: { unanswered_min: Number(s) } }); }} hint={bn ? 'শুধু বলে “উত্তর দেওয়ার প্রমাণ পাইনি”।' : 'Only says no answer was found.'} />
                  <ToggleRow icon="star-outline" label={bn ? 'শুধু গুরুত্বপূর্ণ মানুষের জন্য মনে করানো' : 'Remind only for important people'} value={c.reminders?.only_important ?? true} onChange={(v) => void save({ reminders: { only_important: v } })} />
                  <ChipGroup<(typeof LEAD)[number]> label={bn ? 'কাজের সময়ের আগে মনে করানো (মিনিট)' : 'Remind before task due (minutes)'} options={LEAD} value={String(c.reminders?.task_lead_min ?? 0) as (typeof LEAD)[number]} labelOf={(s) => (s === '0' ? (bn ? 'বন্ধ' : 'Off') : num(s, bn))}
                    onChange={(s) => { if (s) void save({ reminders: { task_lead_min: Number(s) } }); }} />
                  <ChipGroup<(typeof BURST)[number]> label={bn ? 'বারবার মিসড কল: এই সময়ের মধ্যে একটাই জানান (মিনিট)' : 'Repeated missed calls window (minutes)'} options={BURST} value={String(c.calls?.burst_min ?? 10) as (typeof BURST)[number]} labelOf={(s) => num(s, bn)}
                    onChange={(s) => { if (s) void save({ calls: { burst_min: Number(s) } }); }} />
                </Card>
              </MoreBox>
            </>
          ) : null}

          {tab === 'spam' ? (
            <>
              <Card icon="email-off-outline" title={bn ? 'স্প্যাম ও প্রচার' : 'Spam and promotions'}>
                <ToggleRow icon="filter-remove-outline" label={bn ? 'অপারেটর ও দোকানের অফার স্প্যামে পাঠাও' : 'Send operator and shop offers to spam'} hint={bn ? 'GP, Robi, Banglalink, Airtel, Teletalk, Circle ও অ্যাপের বিজ্ঞাপন। bKash, ব্যাংক বা কোডের SMS কখনো নয়।' : 'Never bKash, bank or code SMS.'}
                  value={c.promo?.enabled ?? true} onChange={(v) => void save({ promo: { enabled: v } })} />
                <Field label={bn ? 'কখনো স্প্যাম নয় (নাম/নম্বর, কমা দিয়ে)' : 'Never spam (comma separated)'} value={lists.allow ?? (c.promo?.allow ?? []).join(', ')} onChangeText={(v) => setLists((s) => ({ ...s, allow: v }))} />
                <Field label={bn ? 'সব সময় স্প্যাম (নাম/নম্বর, কমা দিয়ে)' : 'Always spam (comma separated)'} value={lists.block ?? (c.promo?.block ?? []).join(', ')} onChangeText={(v) => setLists((s) => ({ ...s, block: v }))} />
                <AppButton variant="secondary" label={bn ? 'তালিকা সংরক্ষণ' : 'Save lists'} disabled={lists.allow === undefined && lists.block === undefined}
                  onPress={() => { const split = (t?: string, d: string[] = []) => (t === undefined ? d : t.split(',').map((x) => x.trim()).filter(Boolean)); void save({ promo: { allow: split(lists.allow, c.promo?.allow), block: split(lists.block, c.promo?.block) } }).then((ok) => { if (ok) setLists({}); }); }} />
              </Card>

              <Card icon="bell-outline" title={bn ? 'জানানোর সীমা, সারাংশ ও সংরক্ষণ' : 'Alert limits, morning summary & how long kept'}>
                <ToggleRow icon="bell-alert-outline" label={bn ? 'জরুরি হলে আমাকে জানান' : 'Tell me when urgent'} value={c.notify.urgent} onChange={(v) => void save({ notify: { urgent: v } })} />
                <ToggleRow icon="calendar-today" label={bn ? 'প্রতিদিন সারাংশ' : 'Daily summary'} hint={c.notify.digest ? (bn ? `প্রতিদিন ${num(c.notify.digest_time, true)}-এ` : `Every day at ${c.notify.digest_time}`) : undefined} value={c.notify.digest} onChange={(v) => void save({ notify: { digest: v } })} />
                <ChipGroup<(typeof URGENT_PER_DAY)[number]> label={bn ? 'দিনে সর্বোচ্চ জরুরি জানান' : 'Max urgent alerts per day'} options={URGENT_PER_DAY} value={String(c.limits?.urgent_per_day ?? 5) as (typeof URGENT_PER_DAY)[number]} labelOf={(s) => num(s, bn)}
                  onChange={(s) => { if (s) void save({ limits: { urgent_per_day: Number(s) } }); }} hint={bn ? 'সীমা বা নীরব সময়ে আটকে গেলে জানান হারায় না: আপনি পরে সারাংশ পাবেন।' : 'Waiting messages are summarized later.'} />
                <ChipGroup<(typeof KEEP)[number]> label={bn ? 'বার্তা কত দিন রাখবে' : 'Keep messages for (days)'} options={KEEP} value={String(c.retention_days) as (typeof KEEP)[number]} labelOf={(s) => num(s, bn)} onChange={(s) => { if (s) void save({ retention_days: Number(s) }); }} />
              </Card>
            </>
          ) : null}
        </>
      ) : null}
    </Page>
  );
}
