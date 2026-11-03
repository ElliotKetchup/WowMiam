/** What the + opens: photograph a recipe (Wow Miam reads it), pick photos of one, or write it by hand. */
import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { Sheet } from '@/components/sheets';
import { Brut, Display, Icon, Txt } from '@/components/ui';
import { useAccount } from '@/lib/account';
import { C } from '@/lib/theme';

type Props = { visible: boolean; onClose: () => void; onAccount: () => void };

export function NewRecipeSheet({ visible, onClose, onAccount }: Props) {
  const signedIn = useAccount((s) => !!s.account);
  const go = (to: () => void) => {
    onClose();
    setTimeout(to, 180);
  };
  const scan = (source: 'camera' | 'library') =>
    go(() => (signedIn ? router.push({ pathname: '/scan', params: { source } }) : onAccount()));

  return (
    <Sheet visible={visible} onClose={onClose} title="Nouvelle recette">
      <Brut color={C.pink} radius={22} offset={5} style={styles.hero} onPress={() => scan('camera')} accessibilityLabel="Photographier une recette">
        <PageDoodle />
        <View style={styles.camera}><Icon name="photo-camera" size={28} /></View>
        <Display size={26} color={C.onDark} style={{ marginTop: 18, maxWidth: 220 }}>Photographier une recette</Display>
        <Txt size={14} color={C.onDark} style={{ marginTop: 8, maxWidth: 250, lineHeight: 20 }}>
          {signedIn ? 'Un livre, une fiche, l’écran d’un ami. Wow Miam la recopie pour toi.' : 'Connecte-toi avec Google, et Wow Miam recopiera tes recettes en photo.'}
        </Txt>
      </Brut>
      <View style={styles.row}>
        <Brut color={C.amber} radius={18} style={styles.small} onPress={() => scan('library')} accessibilityLabel="Depuis mes photos">
          <Icon name="photo-library" size={26} />
          <View>
            <Display size={17}>Depuis mes photos</Display>
            <Txt size={12} font="semi" style={{ marginTop: 4 }}>Photo ou capture d’écran</Txt>
          </View>
        </Brut>
        <Brut radius={18} style={styles.small} onPress={() => go(() => router.push('/create'))} accessibilityLabel="Écrire moi-même">
          <Icon name="edit-note" size={26} />
          <View>
            <Display size={17}>Écrire moi-même</Display>
            <Txt size={12} font="semi" color={C.muted} style={{ marginTop: 4 }}>Comme avant</Txt>
          </View>
        </Brut>
      </View>
      <Txt size={12} font="medium" color={C.muted} style={{ textAlign: 'center', marginTop: 16, marginBottom: 6 }}>
        Une recette sur deux pages ? Prends-les l’une après l’autre.
      </Txt>
    </Sheet>
  );
}

/** A printed recipe page with a line being highlighted, sticking out of the card. */
function PageDoodle() {
  const widths = ['70%', '85%', '60%', '78%', '90%', '66%', '82%'] as const;
  return (
    <View pointerEvents="none" style={styles.doodle}>
      <View style={[styles.sheet, { left: 10, top: 8, backgroundColor: '#EDE6D8' }]} />
      <View style={[styles.sheet, { left: 0, top: 0, padding: 10, gap: 6 }]}>
        <Txt font="bold" size={11} style={{ lineHeight: 12 }}>Tarte aux pommes</Txt>
        {widths.map((w, i) => (
          <View key={i} style={{ height: 3, width: w, backgroundColor: '#CFC6D2', marginTop: i === 3 ? 6 : 0 }} />
        ))}
      </View>
      <View style={styles.highlight} />
    </View>
  );
}

const styles = StyleSheet.create({
  hero: { height: 222, padding: 18, overflow: 'visible' },
  camera: { width: 52, height: 52, borderRadius: 16, borderWidth: 2, borderColor: C.ink, backgroundColor: C.onDark, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', gap: 12, marginTop: 16 },
  small: { flex: 1, height: 112, padding: 14, justifyContent: 'space-between' },
  doodle: { position: 'absolute', right: 18, top: -26, width: 118, height: 150, transform: [{ rotate: '8deg' }] },
  sheet: { position: 'absolute', width: 108, height: 142, borderWidth: 2, borderColor: C.ink, borderRadius: 6, backgroundColor: '#FFFDF7' },
  highlight: {
    position: 'absolute',
    left: -8,
    right: -18,
    top: 58,
    height: 16,
    backgroundColor: 'rgba(224,150,42,0.55)',
    borderTopWidth: 2,
    borderBottomWidth: 2,
    borderColor: C.ink,
    transform: [{ rotate: '-8deg' }],
  },
});
