import { Directory, File, Paths } from 'expo-file-system';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import { router, useLocalSearchParams } from 'expo-router';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, Pressable, StyleSheet, TextInput, View } from 'react-native';
import Animated, { FadeIn, useAnimatedRef, useAnimatedStyle, useScrollViewOffset, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Brut, BrutBox, Chip, Display, Icon, type IconName, stampIn, tap, Txt } from '@/components/ui';
import { StepList } from '@/components/step-list';
import { Sticker } from '@/components/sticker';
import { useAccount } from '@/lib/account';
import { canCook } from '@/lib/books';
import { canCutOut, cutOutDish } from '@/lib/cutout';
import { CATALOG, ingredientLine, type Kind, parseIngredient, photoOf, type Recipe, type Step } from '@/lib/data';
import { resetReader, useReader } from '@/lib/reader';
import { useRole, useStore } from '@/lib/store';
import { C, F } from '@/lib/theme';

const newId = (): string => `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

async function keepPhoto(uri: string, id: string): Promise<string> {
  const dir = new Directory(Paths.document, 'photos');
  dir.create({ idempotent: true });
  const ext = uri.split('?')[0].split('.').pop() || 'jpg';
  // Unique name: re-picking a photo while editing must not collide with (or be cached as) the old one.
  const dest = new File(dir, `${id}-${Date.now().toString(36)}.${ext}`);
  await new File(uri).copy(dest);
  return dest.uri;
}

/** "Écris 10 min" gives a timer; otherwise an unchanged step keeps the timer it had. */
function toSteps(lines: readonly string[], previous: readonly Step[]): Step[] {
  const known = new Map(previous);
  return lines
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => [s, Number(s.match(/(\d+)\s*min/)?.[1] ?? known.get(s) ?? 0)]);
}

/** Creates a recipe, edits one when opened with `?id=`, or reviews one read from a photo with `?draft=1`. */
export default function EditorScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ id?: string; draft?: string }>();
  // Read once: the draft seeds the fields, then the person edits them freely.
  const [draft] = useState(() => (params.draft && !params.id ? useReader.getState().recipe : null));
  const existing = useStore((s) => (params.id ? s.recipes.find((r) => r.id === params.id) : undefined));
  const folders = useStore((s) => s.folders);
  const saveRecipe = useStore((s) => s.saveRecipe);
  const deleteRecipe = useStore((s) => s.deleteRecipe);
  const account = useAccount((s) => s.account);
  const cooks = canCook(useRole());
  const editing = !!existing;
  const [id] = useState(() => existing?.id ?? newId());
  const [photo, setPhoto] = useState<string | null>(existing ? photoOf(existing) ?? null : null);
  const [freshPhoto, setFreshPhoto] = useState(false);
  // The picked photo stays in `photo`; its die-cut version, when the phone could make one, in `cut`.
  const [cut, setCut] = useState<string | null>(existing?.cutout ? photoOf(existing) ?? null : null);
  const [useCut, setUseCut] = useState(!!existing?.cutout);
  const [cutting, setCutting] = useState(false);
  const [cutNote, setCutNote] = useState<string | null>(null);
  const shown = useCut && cut ? cut : photo;
  const latestPhoto = useRef(photo);
  latestPhoto.current = photo;
  const [name, setName] = useState(existing?.name ?? draft?.title ?? '');
  const [note, setNote] = useState(existing?.note ?? draft?.note ?? '');
  const [type, setType] = useState(existing?.type ?? draft?.type ?? 'Plat');
  const [picked, setPicked] = useState<Record<Exclude<Kind, 'type'>, string[]>>({
    diet: existing?.diets ?? draft?.diets ?? [],
    tool: existing?.tools ?? draft?.tools ?? [],
  });
  const [folderIds, setFolderIds] = useState<string[]>(() => folders.filter((f) => existing && f.ids.includes(existing.id)).map((f) => f.id));
  const [time, setTime] = useState(String(existing?.time ?? draft?.time ?? 20));
  const source = existing ?? draft;
  const [ings, setIngs] = useState<string[]>(() => (source?.ingredients.length ? source.ingredients.map(ingredientLine) : ['']));
  const [steps, setSteps] = useState<string[]>(() => (source?.steps.length ? source.steps.map(([t]) => t) : ['']));
  const [serves, setServes] = useState(existing?.serves ?? draft?.serves ?? 2);
  /** A field the reader inferred and the person hasn't changed yet: tagged "deviné". */
  const guess = {
    type: !!draft?.guessed.type && type === draft.type,
    diets: !!draft?.guessed.diets && sameSet(picked.diet, draft.diets),
    tools: !!draft?.guessed.tools && sameSet(picked.tool, draft.tools),
    time: !!draft?.guessed.time && time === String(draft.time),
    serves: !!draft?.guessed.serves && serves === draft.serves,
  };
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState(false);
  const [saved, setSaved] = useState(false);
  const scroll = useAnimatedRef<Animated.ScrollView>();
  const scrollY = useScrollViewOffset(scroll);
  const shakeX = useSharedValue(0);
  const shake = useAnimatedStyle(() => ({ transform: [{ translateX: shakeX.value }] }));

  const pick = async (camera: boolean) => {
    tap();
    const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.8, allowsEditing: true, aspect: [1, 1] };
    if (camera) {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) return;
    }
    const res = camera ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
    if (res.canceled || !res.assets[0]) return;
    let kept = res.assets[0].uri;
    try {
      kept = await keepPhoto(kept, id);
    } catch {
      // The picker's own copy still works for this session.
    }
    setPhoto(kept);
    setCut(null);
    setUseCut(false);
    setCutNote(null);
    setFreshPhoto(true);
    if (canCutOut) cutOut(kept);
  };

  const cutOut = async (uri: string) => {
    setCutting(true);
    const outcome = await cutOutDish(uri, id);
    // Another photo was picked meanwhile: this cut-out is for the old one.
    if (latestPhoto.current !== uri) return;
    setCutting(false);
    if (outcome.kind === 'sticker') {
      setCut(outcome.uri);
      setUseCut(true);
    } else {
      setCutNote(outcome.kind === 'no-subject' ? 'Pas de plat assez net pour le détourer : la photo reste ronde.' : outcome.reason);
    }
  };

  const toggle = (kind: 'diet' | 'tool', label: string) =>
    setPicked((p) => ({ ...p, [kind]: p[kind].includes(label) ? p[kind].filter((t) => t !== label) : [...p[kind], label] }));

  const save = () => {
    if (!name.trim()) {
      setError(true);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined);
      shakeX.value = withSequence(withTiming(-10, { duration: 50 }), withTiming(9, { duration: 60 }), withTiming(-6, { duration: 60 }), withTiming(0, { duration: 60 }));
      scroll.current?.scrollTo({ y: 0, animated: true });
      return;
    }
    const recipe: Recipe = {
      id,
      name: name.trim(),
      sticker: existing?.sticker,
      // A synced photo shown as-is stays remote; a newly picked one becomes the local file (and is uploaded again).
      photoUri: shown && shown !== existing?.photoUrl ? shown : existing?.photoUri,
      cutout: shown === existing?.photoUrl ? existing?.cutout : useCut && !!cut,
      photoUrl: existing?.photoUrl,
      photoKey: existing?.photoKey,
      type,
      diets: picked.diet,
      tools: picked.tool,
      time: Math.max(1, Number.parseInt(time, 10) || 20),
      serves,
      addedAt: existing?.addedAt ?? Date.now(),
      // Credit goes to whoever first put it in the book.
      byUid: existing ? existing.byUid : account?.uid,
      byName: existing ? existing.byName : account?.name ?? undefined,
      sourceUrl: existing?.sourceUrl,
      note: note.trim(),
      ingredients: ings.map((l) => l.trim()).filter(Boolean).map(parseIngredient),
      steps: toSteps(steps, existing?.steps ?? draft?.steps ?? []),
    };
    saveRecipe(recipe, folderIds);
    if (draft) resetReader();
    setSaved(true);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    setTimeout(() => router.back(), 900);
  };

  const remove = () => {
    Alert.alert('Mettre à la corbeille ?', 'Tu pourras la récupérer pendant 30 jours depuis la corbeille (Brigade → Corbeille).', [
      { text: 'Annuler', style: 'cancel' },
      {
        text: 'Mettre à la corbeille',
        style: 'destructive',
        onPress: () => {
          router.dismissAll();
          setTimeout(() => deleteRecipe(id), 400);
        },
      },
    ]);
  };

  const blocks: { label: string; icon: IconName; color: string; textColor?: string; onPress: () => void }[] = [
    { label: 'Ingrédient', icon: 'local-grocery-store', color: C.olive, onPress: () => { setIngs((v) => [...v, '']); setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 80); } },
    { label: 'Étape', icon: 'format-list-numbered', color: C.amber, onPress: () => { setSteps((v) => [...v, '']); setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 80); } },
    { label: 'Galerie', icon: 'image', color: C.tile, onPress: () => pick(false) },
    { label: 'Photo', icon: 'add-a-photo', color: C.pink, textColor: C.onDark, onPress: () => pick(true) },
  ];

  if (!cooks) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: C.paper }}>
        <Display size={22} style={{ textAlign: 'center' }}>Lecture seule</Display>
        <Txt style={{ textAlign: 'center', marginTop: 8 }}>En Commis, tu lis les recettes de ce livre sans les modifier.</Txt>
        <Brut style={{ marginTop: 16, paddingHorizontal: 16, height: 44, justifyContent: 'center' }} onPress={() => router.back()}>
          <Txt font="bold">Retour</Txt>
        </Brut>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: C.paper }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <View style={[styles.bar, { marginTop: insets.top }]}>
        <Brut radius={12} style={styles.sq} onPress={() => router.back()} accessibilityLabel="Fermer">
          <Icon name="close" />
        </Brut>
        <Txt font="semi" color={C.muted}>{editing ? 'Modifier la recette' : 'Nouvelle recette'}</Txt>
        <Brut color={C.ink} shadow={C.pink} radius={12} style={styles.save} onPress={save}>
          <Txt font="bold" color={C.paper}>Enregistrer</Txt>
        </Brut>
      </View>

      <Animated.ScrollView ref={scroll} style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 32 }} keyboardShouldPersistTaps="handled" scrollEnabled={!dragging}>
        {draft ? (
          <Animated.View entering={FadeIn.duration(300)} style={styles.readBanner}>
            <Icon name="auto-awesome" color={C.amber} />
            <Txt size={13} font="semi" style={{ flex: 1, lineHeight: 18 }}>
              Lue sur ta photo. Ce qui porte l’étiquette <Txt size={13} font="bold">deviné</Txt> est à vérifier.
            </Txt>
          </Animated.View>
        ) : null}
        <BrutBox color={C.teal} radius={22} style={styles.photo}>
          {photo || existing?.sticker ? (
            <>
              <Sticker
                key={shown ?? 'sticker'}
                recipe={{ photoUri: shown ?? undefined, sticker: existing?.sticker, name, cutout: useCut && !!cut }}
                size={190}
                rotate={-10}
                style={{ right: 4, top: -40 }}
              />
              {cutting ? (
                <Animated.View entering={FadeIn.duration(200)} style={styles.badge}>
                  <ActivityIndicator size="small" color={C.amber} />
                  <Txt font="bold" size={12} color={C.amber} style={{ lineHeight: 16 }}>Détourage…</Txt>
                </Animated.View>
              ) : cut && photo && cut !== photo ? (
                <View style={styles.cutSwitch}>
                  {([true, false] as const).map((on) => (
                    <Pressable
                      key={String(on)}
                      onPress={() => { tap(); setUseCut(on); }}
                      style={[styles.cutBtn, useCut === on && { backgroundColor: C.ink }]}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: useCut === on }}>
                      <Txt font="bold" size={12} color={useCut === on ? C.paper : C.ink} style={{ lineHeight: 16 }}>{on ? 'Détouré' : 'Rond'}</Txt>
                    </Pressable>
                  ))}
                </View>
              ) : freshPhoto ? (
                <Animated.View entering={FadeIn.delay(450).duration(200)} style={styles.badge}>
                  <Icon name="auto-awesome" size={16} color={C.amber} />
                  <Txt font="bold" size={12} color={C.amber} style={{ lineHeight: 16 }}>Sticker prêt</Txt>
                </Animated.View>
              ) : null}
            </>
          ) : (
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Brut radius={12} style={styles.pickBtn} onPress={() => pick(true)}>
                <Icon name="photo-camera" />
                <Txt font="bold" size={13}>Prendre une photo</Txt>
              </Brut>
              <Brut radius={12} style={styles.pickBtn} onPress={() => pick(false)}>
                <Icon name="image" />
                <Txt font="bold" size={13}>Galerie</Txt>
              </Brut>
            </View>
          )}
        </BrutBox>

        {cutNote ? (
          <View style={styles.cutNote}>
            <Txt size={13} font="medium" color={C.muted} style={{ flex: 1 }}>{cutNote}</Txt>
            {photo && canCutOut ? (
              <Pressable onPress={() => { tap(); setCutNote(null); cutOut(photo); }} hitSlop={8}>
                <Txt font="semi" size={13} style={{ textDecorationLine: 'underline' }}>Réessayer</Txt>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        <Animated.View style={shake}>
          <TextInput
            value={name}
            onChangeText={(v) => { setName(v); if (v.trim()) setError(false); }}
            placeholder="Nom de la recette"
            placeholderTextColor="rgba(42,21,48,0.3)"
            style={styles.title}
            accessibilityLabel="Nom de la recette"
          />
        </Animated.View>
        <Txt size={14} font={error ? 'bold' : 'body'} color={error ? C.coral : C.muted} style={{ marginHorizontal: 16, marginTop: 4 }}>
          {error ? 'Donne un nom à ta recette pour l’enregistrer.' : 'Seul le nom est obligatoire.'}
        </Txt>
        <TextInput value={note} onChangeText={setNote} placeholder="Une petite note (facultatif)" placeholderTextColor={C.muted} style={styles.note} multiline />

        <View style={styles.types}>
          {CATALOG.type.map((t) => {
            const on = type === t;
            return (
              <Brut key={t} color={on ? C.pink : C.tile} radius={14} style={styles.typeBtn} onPress={() => setType(t)}>
                {on ? <Animated.View entering={FadeIn.duration(120)}><Icon name="check-circle" size={20} color={C.onDark} /></Animated.View> : null}
                <Display size={15} color={on ? C.onDark : C.ink}>{t}</Display>
                {on && guess.type ? <Guess style={styles.guessCorner} /> : null}
              </Brut>
            );
          })}
        </View>

        <Prop icon="eco" label="Régime">
          {CATALOG.diet.map((d) => <Chip key={d} label={d} color={picked.diet.includes(d) ? C.olive : C.tile} onPress={() => toggle('diet', d)} />)}
          {guess.diets ? <Guess /> : null}
        </Prop>
        <Prop icon="soup-kitchen" label="Ustensiles">
          {CATALOG.tool.map((d) => <Chip key={d} label={d} color={picked.tool.includes(d) ? C.amber : C.tile} onPress={() => toggle('tool', d)} />)}
          {guess.tools ? <Guess /> : null}
        </Prop>
        <Prop icon="timer" label="Temps">
          <View style={styles.timeBox}>
            <TextInput value={time} onChangeText={(v) => setTime(v.replace(/\D/g, ''))} keyboardType="number-pad" style={styles.timeInput} maxLength={3} />
            <Txt font="semi">min</Txt>
          </View>
          {guess.time ? <Guess /> : null}
        </Prop>
        <Prop icon="folder" label="Dossier">
          {folders.map((f) => {
            const on = folderIds.includes(f.id);
            return <Chip key={f.id} label={f.name} color={on ? C.plum : C.tile} textColor={on ? C.onDark : C.ink} onPress={() => setFolderIds((cur) => (on ? cur.filter((x) => x !== f.id) : [...cur, f.id]))} />;
          })}
        </Prop>

        <View style={styles.section}>
          <View style={styles.ingHead}>
            <Display size={22}>Ingrédients</Display>
            <View style={styles.servesRow}>
              {guess.serves ? <Guess /> : null}
              <Txt font="semi" size={14} color={C.muted}>pour</Txt>
              <BrutBox radius={12} offset={3} style={styles.stepper}>
                <Pressable onPress={() => { tap(); setServes((n) => Math.max(1, n - 1)); }} style={styles.stepBtn} accessibilityLabel="Une personne de moins">
                  <Icon name="remove" />
                </Pressable>
                <View style={styles.stepVal}>
                  <Txt font="bold" size={14} style={{ fontVariant: ['tabular-nums'] }}>{serves} pers.</Txt>
                </View>
                <Pressable onPress={() => { tap(); setServes((n) => Math.min(24, n + 1)); }} style={styles.stepBtn} accessibilityLabel="Une personne de plus">
                  <Icon name="add" />
                </Pressable>
              </BrutBox>
            </View>
          </View>
          <Txt size={13} color={C.muted} style={{ marginTop: 10 }}>
            Les quantités pour {serves} personne{serves > 1 ? 's' : ''}. Par exemple « 200 g lentilles corail ». Entrée pour passer au suivant.
          </Txt>
          <LineList lines={ings} onChange={setIngs} placeholder="Quantité et ingrédient" bullet={() => <View style={styles.dot} />} />
        </View>

        <View style={styles.section}>
          <Display size={22}>Étapes</Display>
          <Txt size={13} color={C.muted} style={{ marginTop: 4 }}>
            Entrée pour l’étape suivante. Écris « 10 min » pour avoir un minuteur.
            {steps.length > 1 ? <Txt size={13} font="semi"> Appui long sur une étape pour la déplacer.</Txt> : null}
          </Txt>
          <StepList lines={steps} onChange={setSteps} placeholder="Ce qu’il faut faire" scrollRef={scroll} scrollY={scrollY} onDragging={setDragging} />
        </View>

        {editing ? (
          <Pressable onPress={remove} style={styles.danger} hitSlop={6}>
            <Icon name="delete-outline" size={20} color={C.coral} />
            <Txt font="semi" color={C.coral}>Mettre à la corbeille</Txt>
          </Pressable>
        ) : null}
      </Animated.ScrollView>

      {/* In the layout flow (not floating), so it can never cover the end of the form. */}
      <View style={[styles.blocks, { paddingBottom: insets.bottom + 10 }]}>
        {blocks.map((b) => (
          <Brut key={b.label} color={b.color} radius={12} offset={3} style={styles.blk} onPress={b.onPress} accessibilityLabel={`Ajouter : ${b.label}`}>
            <Icon name={b.icon} size={20} color={b.textColor ?? C.ink} />
            <Txt font="bold" size={11} color={b.textColor ?? C.ink} style={{ lineHeight: 13 }}>{b.label}</Txt>
          </Brut>
        ))}
      </View>

      {saved ? (
        <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]} pointerEvents="none">
          <Animated.View entering={stampIn} style={styles.stamp}>
            <Display size={38}>{editing ? 'Modifié !' : 'Enregistré !'}</Display>
          </Animated.View>
        </View>
      ) : null}
    </KeyboardAvoidingView>
  );
}

type LineListProps = {
  lines: string[];
  onChange: (lines: string[]) => void;
  placeholder: string;
  bullet: (index: number) => ReactNode;
};

/**
 * Notion-style list: Enter adds a new item right after the current one and moves the cursor there,
 * Enter on an empty item closes the keyboard, Backspace on an empty item removes it.
 */
function LineList({ lines, onChange, placeholder, bullet }: LineListProps) {
  const refs = useRef<(TextInput | null)[]>([]);
  const focusAt = useRef<number | null>(null);
  const prevLength = useRef(lines.length);

  useEffect(() => {
    const grew = lines.length > prevLength.current;
    prevLength.current = lines.length;
    const target = focusAt.current ?? (grew ? lines.length - 1 : null);
    focusAt.current = null;
    if (target === null) return undefined;
    // After the key event finishes, so the Backspace that removed a line doesn't also hit the one we focus.
    const t = setTimeout(() => refs.current[target]?.focus(), 0);
    return () => clearTimeout(t);
  }, [lines]);

  const insertAfter = (i: number) => {
    if (!lines[i].trim()) {
      refs.current[i]?.blur();
      return;
    }
    focusAt.current = i + 1;
    onChange([...lines.slice(0, i + 1), '', ...lines.slice(i + 1)]);
  };
  const removeAt = (i: number) => {
    if (lines.length <= 1) return;
    focusAt.current = Math.max(0, i - 1);
    onChange(lines.filter((_, k) => k !== i));
  };

  return lines.map((v, i) => (
    <View key={i} style={styles.line}>
      {bullet(i)}
      <TextInput
        ref={(el) => { refs.current[i] = el; }}
        value={v}
        onChangeText={(t) => onChange(lines.map((x, k) => (k === i ? t : x)))}
        onSubmitEditing={() => insertAfter(i)}
        onKeyPress={({ nativeEvent }) => { if (nativeEvent.key === 'Backspace' && v === '') removeAt(i); }}
        submitBehavior="submit"
        returnKeyType="next"
        placeholder={placeholder}
        placeholderTextColor={C.muted}
        style={styles.lineInput}
      />
    </View>
  ));
}

const sameSet = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x) => b.includes(x));

/** The amber "deviné" tag on what the photo reader inferred rather than read. */
function Guess({ style }: { style?: object }) {
  return (
    <View style={[styles.guess, style]} accessibilityLabel="Deviné, à vérifier">
      <Txt font="bold" size={10} style={{ lineHeight: 13 }}>deviné</Txt>
    </View>
  );
}

function Prop({ icon, label, children }: { icon: IconName; label: string; children: ReactNode }) {
  return (
    <View style={styles.prop}>
      <View style={styles.propKey}>
        <Icon name={icon} size={20} color={C.muted} />
        <Txt color={C.muted} size={14}>{label}</Txt>
      </View>
      <View style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { height: 60, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sq: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  save: { height: 44, paddingHorizontal: 16, justifyContent: 'center' },
  photo: { marginTop: 34, marginHorizontal: 16, height: 140, padding: 12, justifyContent: 'flex-end', overflow: 'visible' },
  pickBtn: { flex: 1, height: 64, alignItems: 'center', justifyContent: 'center', gap: 4 },
  badge: { position: 'absolute', left: 12, bottom: 12, height: 32, paddingHorizontal: 11, borderRadius: 10, backgroundColor: C.ink, flexDirection: 'row', alignItems: 'center', gap: 5 },
  ingHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  servesRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stepper: { flexDirection: 'row', alignItems: 'center', overflow: 'hidden' },
  stepBtn: { width: 38, height: 36, alignItems: 'center', justifyContent: 'center' },
  // Fixed width so − and + never move when the count goes from 9 to 10.
  stepVal: { width: 72, height: 36, alignItems: 'center', justifyContent: 'center', borderLeftWidth: 2, borderRightWidth: 2, borderColor: C.ink },
  guess: { alignSelf: 'center', paddingHorizontal: 6, paddingVertical: 1, borderWidth: 2, borderColor: C.ink, borderRadius: 6, backgroundColor: C.amber },
  guessCorner: { position: 'absolute', right: -6, top: -12 },
  readBanner: { marginHorizontal: 16, marginTop: 8, flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 2, borderStyle: 'dashed', borderColor: C.ink, borderRadius: 14, backgroundColor: 'rgba(224,150,42,0.16)', padding: 10, paddingHorizontal: 12 },
  cutSwitch: { position: 'absolute', left: 12, bottom: 12, flexDirection: 'row', borderWidth: 2, borderColor: C.ink, borderRadius: 10, overflow: 'hidden', backgroundColor: C.tile },
  cutBtn: { height: 30, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center' },
  cutNote: { marginHorizontal: 16, marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { marginTop: 22, marginHorizontal: 16, fontFamily: F.display, fontSize: 28, color: C.ink, paddingVertical: 4 },
  note: { marginHorizontal: 16, marginTop: 8, fontFamily: F.body, fontSize: 15, color: C.ink, paddingVertical: 4 },
  types: { marginTop: 18, marginHorizontal: 16, flexDirection: 'row', gap: 10 },
  typeBtn: { flex: 1, height: 58, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  prop: { marginHorizontal: 16, marginTop: 14, flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  propKey: { width: 104, height: 28, flexDirection: 'row', alignItems: 'center', gap: 8 },
  timeBox: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 32, paddingHorizontal: 10, borderWidth: 2, borderColor: C.ink, borderRadius: 10, backgroundColor: C.tile },
  timeInput: { width: 40, fontFamily: F.bold, fontSize: 15, color: C.ink, paddingVertical: 0, textAlign: 'center' },
  section: { marginHorizontal: 16, marginTop: 26 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, borderBottomWidth: 1, borderColor: 'rgba(42,21,48,0.12)' },
  dot: { width: 12, height: 12, borderWidth: 2, borderColor: C.ink, borderRadius: 3 },
  lineInput: { flex: 1, fontFamily: F.medium, fontSize: 15, color: C.ink, paddingVertical: 8 },
  danger: { marginTop: 36, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 6, padding: 8 },
  blocks: { flexDirection: 'row', gap: 8, paddingTop: 10, paddingHorizontal: 16, backgroundColor: C.paper, borderTopWidth: 2, borderColor: C.ink },
  blk: { flex: 1, height: 50, alignItems: 'center', justifyContent: 'center', gap: 2 },
  stamp: { paddingHorizontal: 34, paddingVertical: 20, borderRadius: 26, backgroundColor: C.amber, borderWidth: 3, borderColor: C.ink, boxShadow: '0px 0px 0px 8px #FFFFFF, 0px 14px 24px rgba(42,21,48,0.3)' },
});
