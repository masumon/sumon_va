/**
 * Full PC keyboard for the live screen: sticky Shift/Ctrl/Alt/Win (they go with the next key, then let go),
 * F1–F12, Del, Home/End, PgUp/PgDn, arrow pad and the common Windows shortcuts.
 */
import { View } from 'react-native';
import { AppText as Text } from '../ui/AppText';
import { Pill } from './ui/Kit';
import type { Mod } from './pc';

const MODS: { k: Mod; label: string }[] = [
  { k: 'shift', label: 'Shift' }, { k: 'ctrl', label: 'Ctrl' }, { k: 'alt', label: 'Alt' }, { k: 'win', label: 'Win' },
];
const FKEYS = Array.from({ length: 12 }, (_, i) => `f${i + 1}`);
const NAV: { k: string; label: string }[] = [
  { k: 'delete', label: 'Del' }, { k: 'home', label: 'Home' }, { k: 'end', label: 'End' }, { k: 'pageup', label: 'PgUp' }, { k: 'pagedown', label: 'PgDn' },
  { k: 'insert', label: 'Ins' }, { k: 'printscreen', label: 'PrtSc' },
];
const SHORTCUTS: { keys: string[]; label: string; bn: string }[] = [
  { keys: ['win', 'd'], label: 'Win+D', bn: 'ডেস্কটপ' },
  { keys: ['win', 'e'], label: 'Win+E', bn: 'ফাইল' },
  { keys: ['ctrl', 's'], label: 'Ctrl+S', bn: 'সেভ' },
  { keys: ['ctrl', 'shift', 'esc'], label: 'Ctrl+Shift+Esc', bn: 'টাস্ক ম্যানেজার' },
  { keys: ['win', 'l'], label: 'Win+L', bn: 'লক' },
  { keys: ['alt', 'f4'], label: 'Alt+F4', bn: 'জানালা বন্ধ' },
];

export function PcKeyboard({ bn, mods, onToggleMod, onKey, onHotkey, dark }: {
  bn: boolean; mods: readonly Mod[]; onToggleMod: (m: Mod) => void; onKey: (k: string) => void; onHotkey: (keys: string[]) => void; dark?: boolean;
}) {
  const row = { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 6 };
  return (
    <View style={{ gap: 8, padding: dark ? 8 : 0, borderRadius: 12, backgroundColor: dark ? 'rgba(15,23,42,0.88)' : 'transparent' }}>
      <View style={row}>
        {MODS.map((m) => (
          <Pill key={m.k} tone="neutral" selected={mods.includes(m.k)} label={m.label}
            accessibilityLabel={`${m.label} ${mods.includes(m.k) ? (bn ? 'চাপা আছে' : 'held') : ''}`} onPress={() => onToggleMod(m.k)} />
        ))}
        {mods.length ? <Text style={{ color: dark ? '#cbd5e1' : undefined, alignSelf: 'center' }}>{bn ? 'পরের কী-র সাথে যাবে' : 'goes with the next key'}</Text> : null}
      </View>
      <View style={row}>
        {FKEYS.map((k) => <Pill key={k} tone="neutral" label={k.toUpperCase()} onPress={() => onKey(k)} />)}
      </View>
      <View style={row}>
        {NAV.map((n) => <Pill key={n.k} tone="neutral" label={n.label} onPress={() => onKey(n.k)} />)}
      </View>
      <View style={{ alignItems: 'center', gap: 6 }}>
        <Pill tone="neutral" icon="arrow-up" label="" accessibilityLabel={bn ? 'উপরে' : 'Up'} onPress={() => onKey('up')} />
        <View style={{ flexDirection: 'row', gap: 6 }}>
          <Pill tone="neutral" icon="arrow-left" label="" accessibilityLabel={bn ? 'বামে' : 'Left'} onPress={() => onKey('left')} />
          <Pill tone="neutral" icon="arrow-down" label="" accessibilityLabel={bn ? 'নিচে' : 'Down'} onPress={() => onKey('down')} />
          <Pill tone="neutral" icon="arrow-right" label="" accessibilityLabel={bn ? 'ডানে' : 'Right'} onPress={() => onKey('right')} />
        </View>
      </View>
      <View style={row}>
        {SHORTCUTS.map((s) => (
          <Pill key={s.label} tone={s.label === 'Win+L' ? 'gold' : 'soft'} label={bn ? `${s.bn} (${s.label})` : s.label} onPress={() => onHotkey(s.keys)} />
        ))}
      </View>
    </View>
  );
}
