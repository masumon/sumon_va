import { useRef, useState } from 'react';
import { View } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { AppText as Text } from '../ui/AppText';
import { Pill, SubBlock } from './chat/ChatKit';
import { AppConfirmDialog, useAppFeedback } from '../ui/AppFeedback';
import { ChipGroup, useKit } from '../ui/AppKit';
import { errTone, va } from './api';
import { readChatFile } from '../../modules/va-bridge';
import { num } from './bd';

const MAX_CHARS = 400_000;
const MIN_CHARS = 20;

/** Keep only safe characters of a file name (any script's letters, digits, - _ .); never a path. */
function safeFileName(name: unknown): string {
  const cleaned = String(name ?? '').replace(/\.\.+/g, '.').replace(/[^\p{L}\p{N}\-_.]/gu, '').replace(/^\.+/, '').slice(0, 80);
  return cleaned || 'chat.txt';
}

/**
 * Import a saved chat (WhatsApp "Export chat" .txt) so the assistant learns who this person is and how to talk to them, and
 * export this person's chat as a text file. Only a short summary of the person is kept; the imported text itself is not stored.
 */
export function ChatTransfer({ contactId, isPrivate, onLearned }: { contactId: string; isPrivate: boolean; onLearned: () => void }) {
  const { bn, colors } = useKit();
  const { showSnackbar } = useAppFeedback();
  const [busy, setBusy] = useState<'import' | 'export' | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [speakers, setSpeakers] = useState<string[]>([]);
  const [consent, setConsent] = useState(false);
  const [ask, setAsk] = useState(false);
  const [tooLong, setTooLong] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);
  const [shareAsk, setShareAsk] = useState<((ok: boolean) => void) | null>(null);  // waiting for 'share a private chat?'
  const running = useRef(false);
  const fail = (e: unknown) => {
    // A timeout on the free server does not mean it failed: it may still be reading. Say so, so the owner does not press again at once.
    if (errTone(e) === 'info') { showSnackbar(bn ? 'সহকারী এখনও কাজ করতে পারে। একটু অপেক্ষা করুন, তারপর কিছুক্ষণ বাদে দেখুন। সঙ্গে সঙ্গে আবার চাপবেন না' : 'The assistant system may still be working. Wait a bit and check again later; do not press again right away', 'info'); return; }
    showSnackbar(e instanceof Error ? e.message : (bn ? 'কাজটি হয়নি' : 'That did not work'), errTone(e));
  };

  const learn = async (chat: string, speaker?: string, allow = consent) => {
    if (running.current) return;
    running.current = true;
    setBusy('import'); setSlow(true);
    try {
      const r = await va.learnChat(contactId, chat, speaker, allow);
      if (r.need_consent) { setAsk(true); return; }
      if (r.need_owner) { setSpeakers(r.speakers ?? []); return; }
      setText(null); setSpeakers([]);
      showSnackbar(bn ? (r.messages ? `চেনা হয়েছে, ${num(r.messages, true)}টি বার্তা পড়া হয়েছে ✓` : 'চেনা হয়েছে') : (r.messages ? `Learned (${r.messages} messages read) ✓` : 'Learned'), 'success');
      onLearned();
    } catch (e) { fail(e); } finally { running.current = false; setBusy(null); setSlow(false); }
  };

  const pick = async () => {
    if (busy) return;
    setBusy('import');
    try {
      const res = await DocumentPicker.getDocumentAsync({ type: ['text/plain', 'application/zip', '*/*'], copyToCacheDirectory: true });
      if (res.canceled || !res.assets?.[0]) return;
      const asset = res.assets[0];
      let chat = '';
      if (/\.zip$/i.test(asset.name ?? '') || asset.mimeType === 'application/zip') {
        const r = await readChatFile(asset.uri);
        if (!r.ok || !r.text) { showSnackbar(r.error || (bn ? 'ZIP ফাইল থেকে চ্যাট পড়া যায়নি' : 'Could not read chat from ZIP'), 'info'); return; }
        chat = r.text;
      } else {
        if ((asset.size ?? 0) > 4_000_000) { showSnackbar(bn ? 'ফাইলটি অনেক বড় (৪ MB-র বেশি)। ছোট অংশ বেছে নিন' : 'The file is too large (over 4 MB). Pick a smaller part', 'info'); return; }
        try { chat = await FileSystem.readAsStringAsync(asset.uri); }
        catch {
          const r = await readChatFile(asset.uri);
          if (!r.ok || !r.text) { showSnackbar(r.error || (bn ? 'ফাইলটি পড়া যায়নি' : 'Could not read file'), 'info'); return; }
          chat = r.text;
        }
      }
      void FileSystem.deleteAsync(asset.uri, { idempotent: true });
      if (chat.trim().length < MIN_CHARS) { showSnackbar(bn ? 'এই ফাইলে পড়ার মতো যথেষ্ট লেখা নেই। WhatsApp থেকে এক্সপোর্ট করা চ্যাটের .txt ফাইল বেছে নিন' : 'This file has too little text to read. Pick the .txt file exported from WhatsApp', 'info'); return; }
      if (chat.length > MAX_CHARS) { setTooLong(chat); return; }
      setText(chat);
      setBusy(null);
      await learn(chat);
    } catch (e) { fail(e); } finally { setBusy(null); }
  };

  const useLast = () => {
    const chat = tooLong; setTooLong(null);
    if (!chat) return;
    let cut = chat.slice(chat.length - MAX_CHARS);
    const nl = cut.search(/\n/);
    if (nl >= 0 && nl < cut.length - MIN_CHARS) cut = cut.slice(nl + 1);
    setText(cut);
    void learn(cut);
  };

  const exportIt = async () => {
    setBusy('export');
    try {
      const r = await va.exportChat(contactId);
      if (!r.messages) { showSnackbar(bn ? 'এই ব্যক্তির সাথে এখনও কোনো চ্যাট জমা হয়নি' : 'No chat saved with this person yet', 'info'); return; }
      if (isPrivate) {
        // the app's own dialog (the phone's grey system box was the old look)
        const go = await new Promise<boolean>((resolve) => setShareAsk(() => resolve));
        setShareAsk(null);
        if (!go) return;
      }
      const path = `${FileSystem.cacheDirectory}${safeFileName(r.filename)}`;
      await FileSystem.writeAsStringAsync(path, r.text);
      try {
        if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(path, { mimeType: 'text/plain', dialogTitle: bn ? 'চ্যাট এক্সপোর্ট' : 'Export chat' });
        else showSnackbar(bn ? 'এই ফোনে শেয়ার করা যাচ্ছে না' : 'Sharing is not available on this phone', 'danger');
      } finally { void FileSystem.deleteAsync(path, { idempotent: true }); }
    } catch (e) { fail(e); } finally { setBusy(null); }
  };

  return (
    <SubBlock title={bn ? 'পুরোনো চ্যাট আনা ও পাঠানো' : 'Bring in or send out old chats'}>
      <Text style={{ fontSize: 14, lineHeight: 21, color: colors.textSecondary, marginBottom: 8 }}>{bn ? 'কী করবেন: হোয়াটসঅ্যাপ থেকে আগের চ্যাটের ফাইলটি এনে দিন। সহকারী পড়ে বুঝবে এই ব্যক্তি কে এবং কীভাবে কথা বলতে হবে। শুধু ছোট একটি পরিচিতি রাখা হয়, চ্যাটের লেখা রাখা হয় না।' : 'Bring in an earlier chat file from WhatsApp. The assistant learns who this person is and how to talk to them. Only short details are kept, never the chat text.'}</Text>
      {speakers.length > 0 && text ? (
        <View style={{ marginBottom: 8 }}>
          <Text style={{ fontWeight: '700', marginBottom: 6 }}>{bn ? 'এই চ্যাটে কোনটি আপনার নাম?' : 'Which name in this chat is you?'}</Text>
          <ChipGroup<string> options={speakers} value={null} labelOf={(s) => s} onChange={(s) => { if (s) void learn(text, s); }} />
        </View>
      ) : null}
      <View style={{ gap: 8 }}>
        <Pill tone="primary" icon="file-import-outline" label={bn ? 'পুরোনো চ্যাটের ফাইল বাছুন' : 'Pick an old chat file'} loading={busy === 'import'} disabled={busy !== null} onPress={() => void pick()} />
        <Pill tone="soft" icon="file-export-outline" label={bn ? 'এই ব্যক্তির চ্যাট পাঠান' : 'Send out this chat'} loading={busy === 'export'} disabled={busy !== null} onPress={() => void exportIt()} />
      </View>
      {slow ? <Text style={{ fontSize: 13.5, lineHeight: 20, color: colors.textSecondary, marginTop: 8 }}>{bn ? 'সহকারী পড়ছে। এক মিনিট পর্যন্ত লাগতে পারে, অ্যাপটি বন্ধ করবেন না।' : 'The assistant is reading. This can take up to a minute; please do not close the app.'}</Text> : null}
      {isPrivate ? <Text style={{ fontSize: 13, lineHeight: 19, color: colors.textMuted, marginTop: 8 }}>{bn ? 'এটি ব্যক্তিগত বা পরিবারের চ্যাট। পড়তে দেওয়ার আগে প্রতিবার আপনার অনুমতি চাওয়া হবে।' : 'This is a private or family chat. You will be asked each time before it is read.'}</Text> : null}
      <AppConfirmDialog visible={ask} icon="shield-account-outline" title={bn ? 'সহকারীকে এই চ্যাট পড়তে দেবেন?' : 'Let the assistant read this chat?'}
        description={bn ? 'এটি ব্যক্তিগত বা পরিবারের চ্যাট। ফোন নম্বর ও ইমেইল মুছে শুধু শেখার জন্য পাঠানো হবে, চ্যাট রাখা হবে না। আপনি কি রাজি?' : 'This is a private or family chat. Numbers and e-mails are removed and the text is used only for learning; it is not saved. Do you agree?'}
        cancelLabel={bn ? 'না, থাক' : 'No'} confirmLabel={bn ? 'হ্যাঁ, পড়ুক' : 'Yes, read it'}
        onCancel={() => { setAsk(false); setText(null); }} onConfirm={() => { setAsk(false); setConsent(true); if (text) void learn(text, undefined, true); }} />
      <AppConfirmDialog visible={tooLong !== null} icon="file-alert-outline" title={bn ? 'চ্যাটটি অনেক লম্বা' : 'This chat is too long'}
        description={bn ? 'একবারে এত লম্বা চ্যাট পড়ানো যায় না (সর্বোচ্চ ৪ লক্ষ অক্ষর)। শেষের দিকের ৪ লক্ষ অক্ষর (সবচেয়ে নতুন কথা) পড়াবেন?' : 'A chat this long cannot be read in one go (max 400,000 characters). Use the last 400,000 characters (the newest messages)?'}
        cancelLabel={bn ? 'না, থাক' : 'No'} confirmLabel={bn ? 'হ্যাঁ, শেষের অংশ নিন' : 'Yes, use the last part'}
        onCancel={() => setTooLong(null)} onConfirm={useLast} />
      <AppConfirmDialog visible={shareAsk !== null} icon="shield-alert-outline" title={bn ? 'ব্যক্তিগত চ্যাট পাঠাবেন?' : 'Share a private chat?'}
        description={bn ? 'এটি ব্যক্তিগত বা পরিবারের চ্যাট। শেয়ার মেনুতে ভুল মানুষকে চাপলে চ্যাটটি তার কাছে চলে যাবে।' : 'This is a private or family chat. Tapping the wrong person in the share menu sends it to them.'}
        cancelLabel={bn ? 'বাতিল' : 'Cancel'} confirmLabel={bn ? 'চালিয়ে যান' : 'Continue'}
        onCancel={() => shareAsk?.(false)} onConfirm={() => shareAsk?.(true)} />
    </SubBlock>
  );
}
