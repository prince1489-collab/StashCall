import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import type { ReactNode } from 'react';

import type { Item, Owner } from '../domain/types';
import { colors, space } from './theme';

export const MOMENT_LABEL: Record<Item['moment'], string> = {
  home: 'Leaving home',
  checkout: 'Hotel checkout',
  both: 'Home and checkout',
};

/** A picture for an item with no photo, from words in its name. */
const ICONS: [RegExp, string][] = [
  [/passport/i, '🛂'],
  [/glasses|specs|sunglass/i, '👓'],
  [/lens/i, '👁️'],
  [/medic|pill|tablet|inhaler/i, '💊'],
  [/laptop/i, '💻'],
  [/charger|cable|adaptor|adapter|plug/i, '🔌'],
  [/headphone|earphone|airpod|earbud/i, '🎧'],
  [/wallet|card|purse|cash|money/i, '👛'],
  [/key/i, '🔑'],
  [/toy|teddy|blank/i, '🧸'],
  [/phone/i, '📱'],
  [/ticket|boarding/i, '🎫'],
  [/watch/i, '⌚'],
  [/book|kindle/i, '📖'],
  [/camera/i, '📷'],
  [/jewel|ring|necklace/i, '💍'],
  [/tooth|wash|toiletr/i, '🪥'],
  [/gift|present/i, '🎁'],
];

/** "You pack" or "Priya packs", when someone packs it. */
export function packerText(item: Item, people: Owner[], meId?: string): string | undefined {
  if (!item.packerId) return undefined;
  if (item.packerId === meId) return 'You pack';
  const p = people.find((o) => o.id === item.packerId);
  return p ? `${p.name} packs` : undefined;
}

export function itemIcon(name: string): string | undefined {
  return ICONS.find(([re]) => re.test(name))?.[1];
}

export function ItemThumb({ item, size = 40 }: { item: Item; size?: number }) {
  if (item.photoUri) {
    return <Image source={{ uri: item.photoUri }} style={{ width: size, height: size, borderRadius: 10 }} />;
  }
  const icon = itemIcon(item.name);
  return (
    <View style={[styles.initial, { width: size, height: size }]}>
      <Text style={icon ? { fontSize: size * 0.5 } : styles.initialText}>{icon ?? item.name.charAt(0).toUpperCase()}</Text>
    </View>
  );
}

export function ItemRow(props: { item: Item; owner?: Owner; packer?: string; onPress: () => void; right?: ReactNode }) {
  const { item, owner, packer } = props;
  return (
    <Pressable onPress={props.onPress} style={styles.row} accessibilityRole="button" accessibilityLabel={`Edit ${item.name}`}>
      <ItemThumb item={item} />
      <View style={styles.text}>
        <Text style={styles.name}>{item.name}</Text>
        {/* Most items go at both moments: say so only when it's one of them. */}
        {item.moment !== 'both' || owner || packer ? (
          <Text style={styles.meta}>{[item.moment !== 'both' && MOMENT_LABEL[item.moment], owner?.name, packer].filter(Boolean).join(' · ')}</Text>
        ) : null}
      </View>
      {props.right}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.m,
    paddingHorizontal: space.l,
    paddingVertical: space.m,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  text: { flex: 1 },
  name: { fontSize: 16, color: colors.text },
  meta: { fontSize: 14, color: colors.muted, marginTop: 2 },
  initial: { borderRadius: 10, backgroundColor: colors.amberSoft, alignItems: 'center', justifyContent: 'center' },
  initialText: { color: colors.warn, fontWeight: '700', fontSize: 16 },
});
