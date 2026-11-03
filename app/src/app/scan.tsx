/**
 * Photo of a recipe → recipe. Opens the camera (or the photo library) straight away, lets the person
 * add more pages, then plays the reading scenes while the `recipe` function reads them, and ends in
 * the editor, prefilled. `?resume=1` reopens a reading already in progress (from the banner).
 */
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ReadingStage, SceneProgress, SceneTitle, useScene } from '@/components/reading-stage';
import { Brut, Display, Icon, tap, Txt } from '@/components/ui';
import { MAX_PAGES, readRecipe, resetReader, useReader } from '@/lib/reader';
import { C } from '@/lib/theme';

type Source = 'camera' | 'library';

/** How long "C'est prêt !" stays before the editor opens by itself. */
const READY_MS = 1900;

export default function ScanScreen() {
  const { source = 'camera', resume } = useLocalSearchParams<{ source?: Source; resume?: string }>();
  const resuming = resume === '1' && useReader.getState().phase !== 'idle';
  const [pages, setPages] = useState<string[]>(() => (resuming ? useReader.getState().pages : []));
  const [reading, setReading] = useState(resuming);
  const asked = useRef(false);

  const pick = async (from: Source): Promise<boolean> => {
    if (from === 'camera') {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) return false;
    }
    const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.9 };
    const res =
      from === 'camera'
        ? await ImagePicker.launchCameraAsync({ ...options, allowsEditing: true })
        : await ImagePicker.launchImageLibraryAsync({ ...options, allowsMultipleSelection: true, selectionLimit: MAX_PAGES });
    if (res.canceled || !res.assets.length) return false;
    setPages((cur) => [...cur, ...res.assets.map((a) => a.uri)].slice(0, MAX_PAGES));
    return true;
  };

  // Straight to the camera (or the library): no screen to read first.
  useEffect(() => {
    if (asked.current || resuming) return;
    asked.current = true;
    pick(source).then((got) => {
      if (!got) router.back();
    });
  }, []);

  const start = () => {
    tap();
    setReading(true);
    readRecipe(pages);
  };

  if (reading) return <Reading />;
  if (!pages.length) return <View style={{ flex: 1, backgroundColor: C.ink }} />;
  return <Tray pages={pages} onMore={() => pick('camera')} onRemove={(i) => setPages((p) => p.filter((_, k) => k !== i))} onRead={start} />;
}

/* ------------------------------------------------------------- the tray */

function Tray({ pages, onMore, onRemove, onRead }: { pages: string[]; onMore: () => void; onRemove: (i: number) => void; onRead: () => void }) {
  const insets = useSafeAreaInsets();
  const last = pages[pages.length - 1];
  return (
    <View style={[styles.dark, { paddingTop: insets.top + 8 }]}>
      <View style={styles.darkBar}>
        <Pressable onPress={() => router.back()} style={styles.darkBtn} accessibilityLabel="Fermer"><Icon name="close" color={C.onDark} /></Pressable>
        <View style={styles.hint}>
          <Icon name="crop-free" size={18} color={C.amber} />
          <Txt font="bold" size={13} color={C.onDark}>{pages.length} page{pages.length > 1 ? 's' : ''} prête{pages.length > 1 ? 's' : ''}</Txt>
        </View>
        <View style={{ width: 44 }} />
      </View>
      <View style={styles.preview}>
        <Animated.View key={last} entering={FadeIn.duration(250)} style={StyleSheet.absoluteFill}>
          <Image source={{ uri: last }} style={StyleSheet.absoluteFill} contentFit="contain" />
        </Animated.View>
      </View>
      <View style={[styles.trayBottom, { paddingBottom: insets.bottom + 16 }]}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 12, alignItems: 'center', paddingVertical: 10 }}>
          {pages.map((uri, i) => (
            <Pressable key={uri} onPress={() => onRemove(i)} style={styles.thumb} accessibilityLabel={`Retirer la page ${i + 1}`}>
              <Image source={{ uri }} style={StyleSheet.absoluteFill} contentFit="cover" />
              <View style={styles.thumbX}><Icon name="close" size={14} color={C.ink} /></View>
            </Pressable>
          ))}
          {pages.length < MAX_PAGES ? (
            <Pressable onPress={onMore} style={styles.thumbAdd} accessibilityLabel="Ajouter une page">
              <Icon name="add" color="#CFC6D2" />
            </Pressable>
          ) : null}
          <Txt font="semi" size={13} color="#CFC6D2">{pages.length < MAX_PAGES ? 'Une autre page ?' : `${MAX_PAGES} pages au plus`}</Txt>
        </ScrollView>
        <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center', marginTop: 8 }}>
          {pages.length < MAX_PAGES ? (
            <Pressable onPress={onMore} style={styles.shutter} accessibilityLabel="Prendre une autre page"><View style={styles.shutterIn} /></Pressable>
          ) : null}
          <Brut color={C.pink} shadow={C.amber} radius={16} style={styles.read} onPress={onRead}>
            <Icon name="auto-awesome" color={C.onDark} />
            <Display size={18} color={C.onDark}>Lire la recette</Display>
          </Brut>
        </View>
      </View>
    </View>
  );
}

/* ---------------------------------------------------------- the reading */

function Reading() {
  const insets = useSafeAreaInsets();
  const { phase, pages, text, recipe, error } = useReader();
  const scene = useScene(phase, text, recipe);

  useEffect(() => {
    if (scene !== 3) return undefined;
    const t = setTimeout(() => router.replace({ pathname: '/create', params: { draft: '1' } }), READY_MS);
    return () => clearTimeout(t);
  }, [scene]);

  const stop = () => {
    resetReader();
    router.back();
  };

  if (phase === 'failed') {
    return (
      <View style={[styles.light, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 24 }]}>
        <Brut radius={12} style={styles.sq} onPress={stop} accessibilityLabel="Fermer"><Icon name="close" /></Brut>
        <Animated.View entering={FadeInDown.duration(260)} style={{ flex: 1, justifyContent: 'center' }}>
          <Display size={30}>Oups.</Display>
          <Txt size={16} style={{ marginTop: 10, lineHeight: 23 }}>{error}</Txt>
        </Animated.View>
        <Brut color={C.ink} shadow={C.pink} radius={14} style={styles.cta} onPress={() => { resetReader(); router.replace({ pathname: '/scan', params: { source: 'camera' } }); }}>
          <Display size={17} color={C.paper}>Reprendre une photo</Display>
        </Brut>
        <Brut radius={14} style={[styles.cta, { marginTop: 12 }]} onPress={() => { resetReader(); router.replace('/create'); }}>
          <Display size={17}>Écrire moi-même</Display>
        </Brut>
      </View>
    );
  }

  return (
    <View style={[styles.light, { paddingTop: insets.top + 8 }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Brut radius={12} style={styles.sq} onPress={stop} accessibilityLabel="Arrêter la lecture"><Icon name="close" /></Brut>
        <SceneProgress scene={scene} />
      </View>
      <View style={{ height: 82, marginTop: 22 }} accessibilityLiveRegion="polite">
        <SceneTitle scene={scene} />
      </View>
      <ReadingStage scene={scene} pages={pages} text={text} recipe={recipe} />
      <View style={[styles.readingBottom, { paddingBottom: insets.bottom + 24 }]}>
        {scene === 3 ? (
          <Brut color={C.ink} shadow={C.pink} radius={14} style={styles.cta} onPress={() => router.replace({ pathname: '/create', params: { draft: '1' } })}>
            <Display size={18} color={C.paper}>Vérifier la recette</Display>
            <Icon name="arrow-forward" color={C.paper} />
          </Brut>
        ) : (
          <>
            <Txt size={13} font="medium" color={C.muted} style={{ textAlign: 'center', marginBottom: 12 }}>
              Tu peux continuer ailleurs : un bandeau te préviendra quand c’est prêt.
            </Txt>
            <Brut radius={14} style={styles.cta} onPress={() => router.back()}>
              <Txt font="bold" size={15}>Continuer en arrière-plan</Txt>
            </Brut>
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  dark: { flex: 1, backgroundColor: C.ink },
  darkBar: { paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  darkBtn: { width: 44, height: 44, borderRadius: 12, borderWidth: 2, borderColor: C.onDark, alignItems: 'center', justifyContent: 'center' },
  hint: { height: 36, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, borderRadius: 999, borderWidth: 2, borderColor: C.amber },
  preview: { flex: 1, margin: 16 },
  trayBottom: { borderTopWidth: 2, borderColor: C.onDark, paddingHorizontal: 16, paddingTop: 6 },
  thumb: { width: 44, height: 58, borderRadius: 6, borderWidth: 2, borderColor: C.onDark, overflow: 'hidden', backgroundColor: '#FFFDF7' },
  thumbX: { position: 'absolute', right: 2, top: 2, width: 18, height: 18, borderRadius: 9, backgroundColor: C.onDark, alignItems: 'center', justifyContent: 'center' },
  thumbAdd: { width: 44, height: 58, borderRadius: 6, borderWidth: 2, borderStyle: 'dashed', borderColor: '#CFC6D2', alignItems: 'center', justifyContent: 'center' },
  shutter: { width: 72, height: 72, borderRadius: 36, borderWidth: 3, borderColor: C.onDark, padding: 5 },
  shutterIn: { flex: 1, borderRadius: 30, backgroundColor: C.onDark },
  read: { flex: 1, height: 62, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  light: { flex: 1, backgroundColor: C.paper, paddingHorizontal: 16 },
  sq: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  readingBottom: { position: 'absolute', left: 16, right: 16, bottom: 0 },
  cta: { height: 56, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
});
