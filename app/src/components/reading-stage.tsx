/**
 * The show while Wow Miam reads a recipe photo: the commis reads the page (a highlighter sweeps
 * it), peels the ingredients (they fly off the page into a pot), hangs the steps on the ticket
 * rail, then the recipe card lands with a "Lue !" stamp. The scenes follow the real progress:
 * the first lasts as long as the OCR, the pot and the rail fill the wait for the recipe, and each
 * scene stays up long enough to be seen. Ingredients and verbs are the ones read on the photo.
 */
import { Image } from 'expo-image';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  FadeInDown,
  FadeOut,
  FadeOutUp,
  Keyframe,
  SlideInDown,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { Chip, Display, Txt, stampIn } from '@/components/ui';
import { type ReaderPhase, previewOf, type ReadRecipe } from '@/lib/reader';
import { C, hardShadow, shade } from '@/lib/theme';

export type Scene = 0 | 1 | 2 | 3;

/** How long each scene stays up at least, so a fast answer still shows the whole story. */
const MIN_MS: Record<Scene, number> = { 0: 1800, 1: 2600, 2: 2000, 3: 0 };

export const SCENE_TITLES: Record<Scene, [string, string]> = {
  0: ['Je lis ta recette…', 'Le commis déchiffre la page, ligne par ligne.'],
  1: ['J’épluche les ingrédients', 'Quantités comprises.'],
  2: ['J’accroche les étapes', 'Dans l’ordre, comme en cuisine.'],
  3: ['C’est prêt !', 'Jette un œil, puis enregistre.'],
};

const PAGE_W = 250;
const PAGE_H = 320;
const STAGE_H = 470;

/** The scene to show for the real phase, never skipping one nor leaving one too early. */
export function useScene(phase: ReaderPhase, text: string | null, recipe: ReadRecipe | null): Scene {
  const [scene, setScene] = useState<Scene>(0);
  const since = useRef(Date.now());
  useEffect(() => {
    since.current = Date.now();
  }, [scene]);
  useEffect(() => {
    if (phase === 'reading' && scene !== 0 && !text) setScene(0);
    const ready = scene === 0 ? !!text : scene === 1 ? phase === 'structuring' || phase === 'done' : scene === 2 ? !!recipe : false;
    if (!ready) return undefined;
    const wait = Math.max(0, MIN_MS[scene] - (Date.now() - since.current));
    const t = setTimeout(() => setScene((s) => (s === scene ? ((s + 1) as Scene) : s)), wait);
    return () => clearTimeout(t);
  }, [scene, phase, text, recipe]);
  return scene;
}

type Props = { scene: Scene; pages: string[]; text: string | null; recipe: ReadRecipe | null };

export function ReadingStage({ scene, pages, text, recipe }: Props) {
  const preview = useMemo(() => previewOf(text ?? ''), [text]);
  const chips = (preview.ingredients.length ? preview.ingredients : (recipe?.ingredients ?? []).map(([q, u, l]) => [q, u, l].filter(Boolean).join(' '))).slice(0, 6);
  const verbs = (preview.verbs.length ? preview.verbs : (recipe?.steps ?? []).map(([t]) => t.split(' ')[0])).slice(0, 6);
  return (
    <View style={styles.stage} pointerEvents="none">
      <Page uri={pages[0]} extra={pages.length - 1} shrunk={scene >= 1} hidden={scene >= 2} reading={scene === 0} />
      {scene === 1 ? <PotScene chips={chips.length ? chips : ['…']} /> : null}
      {scene === 2 ? <RailScene verbs={verbs.length ? verbs : ['Préparez']} /> : null}
      {scene === 3 && recipe ? <ReadyCard recipe={recipe} photo={pages[0]} /> : null}
    </View>
  );
}

/* ------------------------------------------------------------ the page */

function Page({ uri, extra, shrunk, hidden, reading }: { uri?: string; extra: number; shrunk: boolean; hidden: boolean; reading: boolean }) {
  const reduced = useReducedMotion();
  const small = useSharedValue(0);
  const sweep = useSharedValue(0);
  useEffect(() => {
    small.value = withTiming(shrunk ? 1 : 0, { duration: 600, easing: Easing.out(Easing.cubic) });
  }, [shrunk, small]);
  useEffect(() => {
    sweep.value = reading && !reduced ? withRepeat(withTiming(1, { duration: 1700, easing: Easing.linear }), -1, false) : 0;
  }, [reading, reduced, sweep]);
  const place = useAnimatedStyle(() => ({
    opacity: withTiming(hidden ? 0 : 1, { duration: 300 }),
    transform: [
      { translateX: -112 * small.value },
      { translateY: -120 * small.value },
      { rotate: `${-3 - 4 * small.value}deg` },
      { scale: 1 - 0.6 * small.value },
    ],
  }));
  const bar = useAnimatedStyle(() => ({ opacity: reading ? 1 : 0, transform: [{ translateY: sweep.value * (PAGE_H - 26) }] }));
  return (
    <Animated.View entering={FadeInDown.duration(400)} style={[styles.page, place]}>
      {extra > 0 ? <View style={[styles.pageFrame, styles.pageBehind]} /> : null}
      <View style={styles.pageFrame}>
        {uri ? <Image source={{ uri }} style={StyleSheet.absoluteFill} contentFit="cover" /> : null}
        <Animated.View style={[styles.scan, bar]} />
      </View>
      {extra > 0 ? (
        <View style={styles.pageCount}><Txt font="bold" size={12} color={C.paper}>+{extra}</Txt></View>
      ) : null}
    </Animated.View>
  );
}

/* ------------------------------------------------------- pot and chips */

const CHIP_COLORS = [C.tile, C.olive, C.amber, C.tile, C.pink, C.tile];
const ARCS = [
  { x: -40, y: 70, r: -12 },
  { x: 70, y: 50, r: 10 },
  { x: -80, y: 40, r: 14 },
  { x: 50, y: 80, r: -8 },
  { x: -50, y: 60, r: 6 },
  { x: 60, y: 40, r: -14 },
];
const FLIGHT_MS = 1100;
const CHIP_GAP_MS = 380;

/** From the shrunk page, up over an arc, down into the pot. */
const flight = (i: number) => {
  const a = ARCS[i % ARCS.length];
  return new Keyframe({
    0: { opacity: 0, transform: [{ translateX: -70 }, { translateY: -150 }, { scale: 0.5 }, { rotate: '0deg' }] },
    12: { opacity: 1, transform: [{ translateX: -70 }, { translateY: -150 }, { scale: 1 }, { rotate: '0deg' }] },
    55: { opacity: 1, transform: [{ translateX: a.x }, { translateY: a.y - 160 }, { scale: 1 }, { rotate: `${a.r}deg` }], easing: Easing.out(Easing.quad) },
    92: { opacity: 1, transform: [{ translateX: 0 }, { translateY: 40 }, { scale: 0.55 }, { rotate: `${a.r}deg` }], easing: Easing.in(Easing.quad) },
    100: { opacity: 0, transform: [{ translateX: 0 }, { translateY: 50 }, { scale: 0.4 }, { rotate: `${a.r}deg` }] },
  })
    .duration(FLIGHT_MS)
    .delay(i * CHIP_GAP_MS);
};

function PotScene({ chips }: { chips: string[] }) {
  const reduced = useReducedMotion();
  const [landed, setLanded] = useState(0);
  useEffect(() => {
    const timers = chips.map((_, i) => setTimeout(() => setLanded(i + 1), i * CHIP_GAP_MS + FLIGHT_MS));
    return () => timers.forEach(clearTimeout);
  }, [chips]);
  return (
    <Animated.View exiting={FadeOut.duration(250)} style={StyleSheet.absoluteFill}>
      <View style={styles.flightOrigin}>
        {reduced
          ? null
          : chips.map((label, i) => (
              <Animated.View key={`${label}-${i}`} entering={flight(i)} style={[styles.flyer, { opacity: 0 }]}>
                <Chip label={label} color={CHIP_COLORS[i % CHIP_COLORS.length]} textColor={CHIP_COLORS[i % CHIP_COLORS.length] === C.pink ? C.onDark : C.ink} />
              </Animated.View>
            ))}
      </View>
      <Pot count={reduced ? chips.length : landed} total={chips.length} />
    </Animated.View>
  );
}

function Pot({ count, total }: { count: number; total: number }) {
  const lid = useSharedValue(-18);
  useEffect(() => {
    lid.value = withRepeat(withSequence(withTiming(-24, { duration: 220 }), withTiming(-12, { duration: 260 })), -1, true);
  }, [lid]);
  const lidStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${lid.value}deg` }] }));
  return (
    <Animated.View entering={SlideInDown.duration(450)} style={styles.pot}>
      {[0, 1, 2].map((i) => <Steam key={i} index={i} />)}
      <Animated.View style={[styles.lid, lidStyle]}><View style={styles.knob} /></Animated.View>
      <View style={[styles.handle, { left: -14 }]} />
      <View style={[styles.handle, { right: -14 }]} />
      <View style={styles.potBody}>
        <Display size={30}>{count} / {total}</Display>
      </View>
      <View style={styles.rim} />
    </Animated.View>
  );
}

function Steam({ index }: { index: number }) {
  const rise = useSharedValue(0);
  useEffect(() => {
    rise.value = withDelay(index * 380, withRepeat(withTiming(1, { duration: 1300, easing: Easing.out(Easing.quad) }), -1, false));
  }, [index, rise]);
  const style = useAnimatedStyle(() => ({
    opacity: rise.value < 0.15 ? rise.value / 0.15 : 1 - (rise.value - 0.15) / 0.85,
    transform: [{ translateY: -30 * rise.value }, { scaleY: 0.7 + 0.5 * rise.value }],
  }));
  return <Animated.View style={[styles.steam, { left: 52 + index * 34, height: index === 1 ? 40 : 32 }, style]} />;
}

/* ---------------------------------------------------- rail and tickets */

const TICKET_GAP_MS = 380;
const ROTATIONS = [-4, 3, -2, 5, -3, 2];
const HEIGHTS = [150, 168, 156, 172, 150, 162];

const drop = (i: number) =>
  new Keyframe({
    0: { opacity: 0, transform: [{ translateY: -70 }, { rotate: '-10deg' }] },
    45: { opacity: 1, transform: [{ translateY: 8 }, { rotate: '6deg' }], easing: Easing.out(Easing.quad) },
    70: { transform: [{ translateY: 0 }, { rotate: `${ROTATIONS[i % 6] - 3}deg` }] },
    100: { opacity: 1, transform: [{ translateY: 0 }, { rotate: `${ROTATIONS[i % 6]}deg` }], easing: Easing.inOut(Easing.quad) },
  })
    .duration(650)
    .delay(i * TICKET_GAP_MS);

function RailScene({ verbs }: { verbs: string[] }) {
  const sway = useSharedValue(0);
  useEffect(() => {
    sway.value = withDelay(verbs.length * TICKET_GAP_MS + 700, withRepeat(withTiming(1, { duration: 900, easing: Easing.inOut(Easing.sin) }), -1, true));
  }, [sway, verbs.length]);
  const swaying = useAnimatedStyle(() => ({ transform: [{ rotate: `${(sway.value - 0.5) * 2.4}deg` }] }));
  return (
    <Animated.View exiting={FadeOutUp.duration(250)} style={StyleSheet.absoluteFill}>
      <Animated.View entering={FadeInDown.duration(300)} style={styles.rail} />
      {verbs.map((verb, i) => (
        <Animated.View key={`${verb}-${i}`} entering={drop(i)} style={[styles.ticketWrap, { left: 16 + i * 52 }]}>
          <Animated.View style={[styles.ticket, { height: HEIGHTS[i % 6] }, swaying]}>
            <Display size={22} color={C.pink}>{i + 1}</Display>
            <Txt font="bold" size={12} style={{ marginTop: 4 }} numberOfLines={1}>{verb}</Txt>
            {[0.9, 0.7, 0.8].map((w, k) => <View key={k} style={[styles.inkLine, { width: `${w * 100}%` }]} />)}
          </Animated.View>
        </Animated.View>
      ))}
    </Animated.View>
  );
}

/* ---------------------------------------------------------- the card */

export const durationLabel = (minutes: number): string =>
  minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${String(minutes % 60).padStart(2, '0')}` : ''}`;

const landing = new Keyframe({
  0: { opacity: 0, transform: [{ translateX: -30 }, { translateY: -40 }, { scale: 1.2 }, { rotate: '18deg' }] },
  100: { opacity: 1, transform: [{ translateX: 0 }, { translateY: 0 }, { scale: 1 }, { rotate: '9deg' }], easing: Easing.in(Easing.cubic) },
})
  .duration(420)
  .delay(380);

const cardIn = new Keyframe({
  0: { opacity: 0, transform: [{ translateY: 40 }, { scale: 0.85 }] },
  60: { opacity: 1, transform: [{ translateY: 0 }, { scale: 1.03 }], easing: Easing.out(Easing.cubic) },
  100: { opacity: 1, transform: [{ translateY: 0 }, { scale: 1 }], easing: Easing.inOut(Easing.quad) },
}).duration(420);

function ReadyCard({ recipe, photo }: { recipe: ReadRecipe; photo?: string }) {
  return (
    <View style={StyleSheet.absoluteFill}>
      <Animated.View entering={cardIn} style={styles.card}>
        <Txt font="semi" size={12} color={C.onDark}>À l’instant · lue sur ta photo</Txt>
        <Display size={27} color={C.onDark} style={{ marginTop: 8, maxWidth: 200 }} numberOfLines={4}>{recipe.title}</Display>
        <View style={{ flexDirection: 'row', gap: 6, marginTop: 16, flexWrap: 'wrap' }}>
          <Chip label={recipe.type} />
          <Chip label={durationLabel(recipe.time)} />
          <Chip label={`${recipe.serves} pers.`} />
        </View>
        {photo ? (
          <Animated.View entering={landing} style={styles.cardSticker}>
            <Image source={{ uri: photo }} style={StyleSheet.absoluteFill} contentFit="cover" />
          </Animated.View>
        ) : null}
      </Animated.View>
      <Animated.View entering={stampIn.delay(900)} style={styles.stamp}>
        <Display size={26}>Lue !</Display>
      </Animated.View>
    </View>
  );
}

/* ------------------------------------------------------------- chrome */

export function SceneProgress({ scene }: { scene: Scene }) {
  return (
    <View style={{ flex: 1, flexDirection: 'row', gap: 6 }}>
      {[0, 1, 2, 3].map((i) => (
        <View key={i} style={styles.segment}>
          <Segment filling={scene === i} full={scene > i} />
        </View>
      ))}
    </View>
  );
}

function Segment({ filling, full }: { filling: boolean; full: boolean }) {
  const fill = useSharedValue(full ? 1 : 0);
  useEffect(() => {
    // The current scene creeps towards the end without reaching it: the real end decides.
    fill.value = full ? withTiming(1, { duration: 250 }) : filling ? withTiming(0.85, { duration: 6000, easing: Easing.out(Easing.cubic) }) : 0;
  }, [filling, full, fill]);
  const style = useAnimatedStyle(() => ({ width: `${fill.value * 100}%` }));
  return <Animated.View style={[styles.segmentFill, style]} />;
}

export function SceneTitle({ scene }: { scene: Scene }): ReactNode {
  const [title, sub] = SCENE_TITLES[scene];
  return (
    <Animated.View key={scene} entering={FadeInDown.duration(300)} exiting={FadeOutUp.duration(200)} style={{ position: 'absolute', left: 0, right: 0, top: 0 }}>
      <Display size={30}>{title}</Display>
      <Txt size={14} font="medium" color={C.muted} style={{ marginTop: 8 }}>{sub}</Txt>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  stage: { height: STAGE_H },
  page: { position: 'absolute', left: '50%', marginLeft: -PAGE_W / 2, top: 30, width: PAGE_W, height: PAGE_H },
  pageFrame: { position: 'absolute', inset: 0, borderWidth: 2, borderColor: C.ink, borderRadius: 6, backgroundColor: '#FFFDF7', boxShadow: hardShadow(6), overflow: 'hidden' },
  pageBehind: { transform: [{ translateX: 10 }, { translateY: 8 }, { rotate: '3deg' }], backgroundColor: '#EDE6D8' },
  pageCount: { position: 'absolute', right: -10, top: -10, height: 26, minWidth: 26, paddingHorizontal: 6, borderRadius: 13, backgroundColor: C.ink, alignItems: 'center', justifyContent: 'center' },
  scan: { position: 'absolute', left: -2, right: -2, top: 0, height: 22, backgroundColor: 'rgba(224,150,42,0.38)', borderTopWidth: 3, borderColor: C.amber },
  flightOrigin: { position: 'absolute', left: '50%', top: 290, width: 0, height: 0, alignItems: 'center' },
  flyer: { position: 'absolute', top: 0 },
  pot: { position: 'absolute', left: '50%', marginLeft: -90, top: 290, width: 180, height: 150 },
  lid: { position: 'absolute', left: 6, top: 2, width: 168, height: 24, borderWidth: 2, borderColor: C.ink, borderTopLeftRadius: 40, borderTopRightRadius: 40, borderBottomLeftRadius: 6, borderBottomRightRadius: 6, backgroundColor: shade(C.amber, 0.2), boxShadow: hardShadow(3), transformOrigin: '20% 100%', zIndex: 2 },
  knob: { position: 'absolute', left: 70, top: -12, width: 24, height: 12, borderTopLeftRadius: 8, borderTopRightRadius: 8, backgroundColor: C.ink },
  handle: { position: 'absolute', top: 46, width: 22, height: 16, borderRadius: 6, backgroundColor: C.ink },
  potBody: { position: 'absolute', left: 0, top: 34, width: 180, height: 104, borderWidth: 2, borderColor: C.ink, borderTopLeftRadius: 6, borderTopRightRadius: 6, borderBottomLeftRadius: 44, borderBottomRightRadius: 44, backgroundColor: C.amber, boxShadow: hardShadow(5), alignItems: 'center', justifyContent: 'center' },
  rim: { position: 'absolute', left: -6, top: 30, width: 192, height: 14, borderWidth: 2, borderColor: C.ink, borderRadius: 7, backgroundColor: shade(C.amber, 0.2) },
  steam: { position: 'absolute', top: -40, width: 10, borderWidth: 2, borderColor: C.ink, borderRadius: 6, backgroundColor: C.tile },
  rail: { position: 'absolute', left: 16, right: 16, top: 20, height: 20, borderWidth: 2, borderColor: C.ink, borderRadius: 999, backgroundColor: '#DCD3DB', boxShadow: '0px 4px 0px #2A1530', zIndex: 2 },
  ticketWrap: { position: 'absolute', top: 30, width: 92 },
  ticket: { borderWidth: 2, borderTopWidth: 0, borderColor: C.ink, backgroundColor: C.tile, boxShadow: hardShadow(3), padding: 9, paddingTop: 12, transformOrigin: '50% 0%' },
  inkLine: { height: 3, backgroundColor: '#DCD3DB', marginTop: 6 },
  card: { position: 'absolute', left: 16, right: 16, top: 80, minHeight: 236, borderWidth: 2, borderColor: C.ink, borderRadius: 22, backgroundColor: C.pink, boxShadow: hardShadow(5), padding: 18 },
  cardSticker: { position: 'absolute', right: -10, top: -30, width: 104, height: 132, borderWidth: 5, borderColor: C.tile, borderRadius: 8, overflow: 'hidden', backgroundColor: '#FFFDF7', boxShadow: '0px 6px 10px rgba(42,21,48,0.3)' },
  stamp: { position: 'absolute', left: 190, top: 270, borderWidth: 4, borderColor: C.ink, borderRadius: 12, backgroundColor: C.amber, paddingVertical: 6, paddingHorizontal: 14, boxShadow: hardShadow(4) },
  segment: { flex: 1, height: 8, borderWidth: 2, borderColor: C.ink, borderRadius: 4, backgroundColor: C.tile, overflow: 'hidden' },
  segmentFill: { height: '100%', backgroundColor: C.amber },
});
