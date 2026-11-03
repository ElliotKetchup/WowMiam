/** While a recipe photo is read in the background: a pill saying how it goes, tap to see it (or review it). */
import { router, usePathname } from 'expo-router';
import { ActivityIndicator, Pressable, StyleSheet } from 'react-native';
import Animated, { FadeInDown, FadeOutUp } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, tap, Txt } from '@/components/ui';
import { useReader } from '@/lib/reader';
import { C, hardShadow } from '@/lib/theme';

export function ReaderBanner() {
  const phase = useReader((s) => s.phase);
  const path = usePathname();
  const insets = useSafeAreaInsets();
  // The reading and editor screens already show it all.
  if (phase === 'idle' || path === '/scan' || path === '/create') return null;
  const done = phase === 'done';
  const failed = phase === 'failed';
  const open = () => {
    tap();
    if (done) router.push({ pathname: '/create', params: { draft: '1' } });
    else router.push({ pathname: '/scan', params: { resume: '1' } });
  };
  return (
    <Animated.View entering={FadeInDown.duration(240)} exiting={FadeOutUp.duration(180)} style={[styles.wrap, { top: insets.top + 8 }]} pointerEvents="box-none">
      <Pressable onPress={open} style={[styles.pill, done && { boxShadow: hardShadow(3, C.amber) }]} accessibilityRole="button">
        {done ? <Icon name="auto-awesome" size={18} color={C.amber} /> : failed ? <Icon name="error-outline" size={18} color={C.coral} /> : <ActivityIndicator size="small" color={C.amber} />}
        <Txt font="bold" size={13} color={C.paper}>
          {done ? 'Ta recette est prête · Vérifier' : failed ? 'La lecture a échoué · Voir' : 'Je lis ta recette…'}
        </Txt>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 40, paddingHorizontal: 16, borderRadius: 999, backgroundColor: C.ink, borderWidth: 2, borderColor: C.ink, boxShadow: hardShadow(3, C.pink) },
});
