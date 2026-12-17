// SUMONIX AI — the helper pages of one group, as icon tiles on the group's main page
// (owner 2026-12-18: "কিছু কিছু জায়গায় আইকন দিও"). Built from the one menu list, so a page
// added to a group shows up here by itself and a removed one disappears — never a dead tile.
import { StyleSheet, View } from 'react-native';
import { AppText as Text } from '../../ui/AppText';
import { useKit } from '../../ui/AppKit';
import { fonts } from '../../theme';
import { MENU } from '../menu';
import { TileGrid, type Tile } from './TileGrid';

const GROUP_TONE: Record<string, Tile['tone']> = {
  home: 'emerald', inbox: 'emerald', talk: 'ocean', people: 'gold', tasks: 'ocean', shop: 'gold', alerts: 'danger', settings: 'emerald',
};

/** Tiles for every page in `group` except `here`. Renders nothing when the group has no other page. */
export function HelperLinks({ group, here, title }: { group: string; here: string; title?: string }) {
  const { bn, pal } = useKit();
  const sec = MENU.find((s) => s.key === group);
  const tiles: Tile[] = (sec?.items ?? [])
    .filter((i) => i.href !== here)
    .map((i) => ({ href: i.href, icon: i.icon, label: bn ? i.bn : i.en, hint: bn ? i.hintBn : i.hintEn, tone: GROUP_TONE[group] }));
  if (!tiles.length) return null;
  return (
    <View style={s.wrap}>
      <Text style={[s.title, { color: pal.textSecondary }]}>{title ?? (bn ? 'এই ভাগের আরও পাতা' : 'More in this group')}</Text>
      <TileGrid tiles={tiles} columns={4} />
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { gap: 8, marginTop: 6 },
  title: { fontSize: 13, lineHeight: 19, fontFamily: fonts.bold },
});
