import { router } from 'expo-router';
import { type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import Animated, { FadeIn, FadeInDown, FadeOut, LinearTransition, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AccountButton, AccountSheet } from '@/components/account-sheet';
import { BookCover, BookSheet, MemberAvatar, ShelfSheet, useMembers } from '@/components/books';
import { NewRecipeSheet } from '@/components/new-recipe-sheet';
import { FolderSheet } from '@/components/sheets';
import { Brut, BrutBox, Chip, Display, Icon, popIn, StatusShade, STICKER_LAG, tap, Txt } from '@/components/ui';
import { Sticker } from '@/components/sticker';
import { useAccount } from '@/lib/account';
import { canCook, firstName } from '@/lib/books';
import { CATALOG, type Folder, type Kind, KIND_LABEL, type Recipe, addedLabel, folderSwatch, photoOf } from '@/lib/data';
import { activeCount, live, selectResults, useBook, useHydrated, useRole, useStore } from '@/lib/store';
import { C, FOLDER_SWATCHES, type Swatch, TILE_SWATCHES, fg, hardShadow, shade } from '@/lib/theme';

type Tab = 'home' | 'folders';
type Slot = 'w' | 't' | 'n' | 'ws';

/**
 * Each slot reserves a sticker zone: the sticker overhangs its tile a little (it's stuck on, not floating
 * beside it) and the text/tags are laid out so the sticker never covers them.
 */
const SLOT_HEIGHT: Record<Slot, number> = { w: 176, t: 264, n: 140, ws: 124 };
const STICKER_AT: Record<Slot, { size: number; rotate: number; pos: object }> = {
  w: { size: 150, rotate: -10, pos: { right: -12, top: -20 } },
  t: { size: 124, rotate: -6, pos: { right: -12, bottom: -14 } },
  n: { size: 86, rotate: 10, pos: { right: -12, top: -24 } },
  ws: { size: 112, rotate: -8, pos: { right: -8, top: -22 } },
};
const KIND_SWATCH: Record<Kind, Swatch> = { type: 'pink', diet: 'olive', tool: 'amber' };

export default function Home() {
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<Tab>('home');
  const [filterOpen, setFilterOpen] = useState(false);
  // Sheets live here, at the screen's root, so they cover the whole screen instead of scrolling with a tab.
  const [accountOpen, setAccountOpen] = useState(false);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [shelfOpen, setShelfOpen] = useState(false);
  const [newBookOpen, setNewBookOpen] = useState(false);
  const [newRecipeOpen, setNewRecipeOpen] = useState(false);
  const foldersScroll = useRef<ScrollView>(null);
  const folderCount = useStore((s) => s.folders.length);

  return (
    <View style={{ flex: 1, backgroundColor: C.paper }}>
      {tab === 'home' ? (
        <View key="home" style={{ flex: 1 }}>
          <HomeView
            top={insets.top}
            onOpenFilters={() => setFilterOpen(true)}
            onOpenAccount={() => setAccountOpen(true)}
            onOpenShelf={() => setShelfOpen(true)}
          />
        </View>
      ) : (
        <View key="folders" style={{ flex: 1 }}>
          <FoldersView top={insets.top} scroll={foldersScroll} onNewFolder={() => setNewFolderOpen(true)} />
        </View>
      )}
      <StatusShade height={insets.top} />
      <NavBar tab={tab} onTab={setTab} bottom={insets.bottom} onNew={() => setNewRecipeOpen(true)} />
      {filterOpen ? <FilterPanel top={insets.top} onClose={() => setFilterOpen(false)} /> : null}
      <AccountSheet visible={accountOpen} onClose={() => setAccountOpen(false)} />
      <ShelfSheet visible={shelfOpen} onClose={() => setShelfOpen(false)} onNewBook={() => setNewBookOpen(true)} onAccount={() => setAccountOpen(true)} />
      <BookSheet visible={newBookOpen} onClose={() => setNewBookOpen(false)} />
      <NewRecipeSheet visible={newRecipeOpen} onClose={() => setNewRecipeOpen(false)} onAccount={() => setAccountOpen(true)} />
      <FolderSheet
        visible={newFolderOpen}
        onClose={() => setNewFolderOpen(false)}
        defaultColor={FOLDER_SWATCHES[folderCount % FOLDER_SWATCHES.length]}
        onCreated={() => setTimeout(() => foldersScroll.current?.scrollToEnd({ animated: true }), 250)}
      />
    </View>
  );
}

/* ------------------------------------------------------------------ home */

type HomeViewProps = { top: number; onOpenFilters: () => void; onOpenAccount: () => void; onOpenShelf: () => void };

function HomeView({ top, onOpenFilters, onOpenAccount, onOpenShelf }: HomeViewProps) {
  const { recipes, groups, query, sort, setQuery, setSort } = useStore();
  const results = useMemo(() => selectResults(recipes, groups, query, sort), [recipes, groups, query, sort]);
  const book = useBook();
  const members = useMembers(book.id);

  return (
    <ScrollView contentContainerStyle={{ paddingTop: top + 8, paddingBottom: 140 }} keyboardShouldPersistTaps="handled">
      <View style={styles.header}>
        <Brut radius={14} style={styles.shelfBtn} onPress={onOpenShelf} accessibilityLabel="Bibliothèque : changer de livre">
          <Icon name="shelves" />
          <Txt font="semi" size={14}>Bibliothèque</Txt>
        </Brut>
        <AccountButton onPress={onOpenAccount} />
      </View>

      <BookCover book={book} members={members} />
      <News bookId={book.id} />

      <View style={{ flexDirection: 'row', gap: 10, marginHorizontal: 16, marginTop: 18 }}>
        <BrutBox radius={14} style={styles.search}>
          <Icon name="search" color={C.muted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Recette, ingrédient, ustensile…"
            placeholderTextColor={C.muted}
            style={styles.searchInput}
            returnKeyType="search"
          />
          {query ? (
            <Pressable onPress={() => setQuery('')} hitSlop={10}>
              <Icon name="close" size={18} color={C.muted} />
            </Pressable>
          ) : null}
        </BrutBox>
        <Brut color={C.amber} radius={14} style={styles.tune} onPress={onOpenFilters}>
          <Icon name="tune" />
          {activeCount(groups) ? (
            <View style={styles.badge}>
              <Txt font="bold" size={11} color={C.onDark} style={{ lineHeight: 14 }}>
                {activeCount(groups)}
              </Txt>
            </View>
          ) : null}
        </Brut>
      </View>

      <QueryRow />

      <View style={styles.section}>
        <View>
          <Display size={22}>{sort === 'az' ? 'De A à Z' : 'Derniers ajouts'}</Display>
          <Txt size={12} font="semi" color={C.muted} style={{ marginTop: 4 }}>
            {results.length} recette{results.length > 1 ? 's' : ''}
          </Txt>
        </View>
        <SortSwitch value={sort} onChange={setSort} />
      </View>

      <Bento list={results} />
    </ScrollView>
  );
}

/** "Léa a ajouté 2 recettes · hier": what the brigade added since I last looked. Tap to dismiss. */
function News({ bookId }: { bookId: string }) {
  const myUid = useAccount((s) => s.account?.uid);
  const recipes = useStore((s) => s.recipes);
  const seenAt = useStore((s) => s.seenAt[bookId]);
  const markSeen = useStore((s) => s.markSeen);
  const hydrated = useHydrated();
  // A book opened for the first time has no news: everything in it is new.
  useEffect(() => {
    if (hydrated && seenAt === undefined) markSeen(bookId);
  }, [hydrated, bookId, seenAt, markSeen]);
  const fresh = live(recipes).filter((r) => r.byUid && r.byUid !== myUid && r.addedAt > (seenAt ?? Infinity));
  if (!myUid || !fresh.length) return null;
  const people = [...new Map(fresh.map((r) => [r.byUid, r])).values()];
  const latest = Math.max(...fresh.map((r) => r.addedAt));
  const who = people.length === 1 ? firstName(people[0].byName) : `${firstName(people[0].byName)} et ${people.length - 1 === 1 ? firstName(people[1].byName) : `${people.length - 1} autres`}`;
  const what = fresh.length === 1 ? `« ${fresh[0].name} »` : `${fresh.length} recettes`;
  return (
    <Animated.View entering={FadeIn.duration(220)} exiting={FadeOut.duration(160)} style={{ marginHorizontal: 16, marginTop: 24, flexDirection: 'row' }}>
      <Pressable onPress={() => { tap(); markSeen(bookId); }} style={styles.news} accessibilityRole="button" accessibilityLabel={`${who} a ajouté ${what}. Masquer`}>
        <MemberAvatar uid={people[0].byUid ?? ''} name={people[0].byName ?? null} photo={null} size={24} />
        <Txt font="semi" size={13} numberOfLines={1} style={{ flexShrink: 1 }}>{who} {people.length > 1 ? 'ont' : 'a'} ajouté {what}</Txt>
        <Txt size={12} font="medium" color={C.muted}>· {addedLabel(latest).toLowerCase()}</Txt>
        <Icon name="close" size={16} color={C.muted} />
      </Pressable>
    </Animated.View>
  );
}

function QueryRow() {
  const { groups, toggleTag, toggleOp } = useStore();
  const kinds = (Object.keys(groups) as Kind[]).filter((k) => groups[k].on.length);
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.query}>
      {kinds.length === 0 ? (
        <Txt size={13} font="semi" color={C.muted}>
          Aucun filtre : toutes tes recettes
        </Txt>
      ) : null}
      {kinds.map((kind, i) => {
        const g = groups[kind];
        const sw = KIND_SWATCH[kind];
        const chips = g.on.map((label, j) => (
          <View key={label} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            {j > 0 ? (
              <Pressable onPress={() => { tap(); toggleOp(kind); }} hitSlop={6}>
                <Animated.View key={g.op} entering={FadeIn.duration(150)} style={styles.op}>
                  <Txt font="bold" size={11} color={C.onDark} style={{ lineHeight: 13 }}>{g.op}</Txt>
                </Animated.View>
              </Pressable>
            ) : null}
            <Animated.View entering={FadeIn.duration(150)}>
              <Chip label={label} color={C[sw]} textColor={fg(sw)} trailing="close" onPress={() => toggleTag(kind, label)} />
            </Animated.View>
          </View>
        ));
        return (
          <View key={kind} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            {i > 0 ? <Txt font="bold" size={11} style={{ marginHorizontal: 2 }}>ET</Txt> : null}
            {g.on.length > 1 ? <View style={styles.group}>{chips}</View> : chips}
          </View>
        );
      })}
    </ScrollView>
  );
}

function SortSwitch({ value, onChange }: { value: 'recent' | 'az'; onChange: (v: 'recent' | 'az') => void }) {
  const x = useSharedValue(value === 'az' ? 1 : 0);
  useEffect(() => {
    x.value = withTiming(value === 'az' ? 1 : 0, { duration: 180 });
  }, [value, x]);
  const thumb = useAnimatedStyle(() => ({ transform: [{ translateX: x.value * 72 }] }));
  return (
    <View style={styles.seg}>
      <Animated.View style={[styles.segThumb, thumb]} />
      {(['recent', 'az'] as const).map((v) => (
        <Pressable key={v} onPress={() => { tap(); onChange(v); }} style={styles.segBtn}>
          <Txt font="bold" size={12} color={value === v ? C.paper : C.ink}>
            {v === 'recent' ? 'Récents' : 'A–Z'}
          </Txt>
        </Pressable>
      ))}
    </View>
  );
}

function Bento({ list }: { list: Recipe[] }) {
  if (!list.length) {
    return (
      <Animated.View entering={FadeIn} style={styles.empty}>
        <Display size={20}>Aucune recette</Display>
        <Txt style={{ textAlign: 'center', marginTop: 6 }}>Rien ne coche toutes ces cases. Passe un ET en OU, ou retire un filtre.</Txt>
      </Animated.View>
    );
  }
  const [first, second, third, fourth, ...rest] = list;
  const pairs: Recipe[][] = [];
  for (let i = 0; i < rest.length; i += 2) pairs.push(rest.slice(i, i + 2));
  let idx = 0;
  const next = () => idx++;
  return (
    <View style={{ marginTop: 32, marginHorizontal: 16, gap: 16 }}>
      <Tile r={first} slot="w" index={next()} />
      {second ? (
        <View style={{ flexDirection: 'row', gap: 14 }}>
          <Tile r={second} slot="t" index={next()} inRow />
          <View style={{ gap: 28, flex: 1 }}>
            {third ? <Tile r={third} slot="n" index={next()} /> : null}
            {fourth ? <Tile r={fourth} slot="n" index={next()} /> : null}
          </View>
        </View>
      ) : null}
      {pairs.map((pair) =>
        pair.length === 2 ? (
          <View key={pair[0].id} style={{ flexDirection: 'row', gap: 14, marginTop: 14 }}>
            <Tile r={pair[0]} slot="n" index={next()} inRow />
            <Tile r={pair[1]} slot="n" index={next()} inRow />
          </View>
        ) : (
          <View key={pair[0].id} style={{ marginTop: 14 }}>
            <Tile r={pair[0]} slot="ws" index={next()} />
          </View>
        ),
      )}
    </View>
  );
}

/** Tiles grow with their text (min height per slot), and text is clamped so they never grow forever. */
function Tile({ r, slot, index, inRow = false }: { r: Recipe; slot: Slot; index: number; inRow?: boolean }) {
  const myUid = useAccount((s) => s.account?.uid);
  const sw = TILE_SWATCHES[index % TILE_SWATCHES.length];
  const tc = fg(sw);
  const at = STICKER_AT[slot];
  const delay = index * 60;
  const tags = (
    <View style={styles.tags}>
      <Chip label={r.type} />
      {slot !== 'n' && r.diets[0] ? <Chip label={r.diets[0]} /> : null}
      {slot === 'w' ? <Chip label={`${r.time} min`} icon="timer" /> : null}
    </View>
  );
  const date = (
    <Txt size={12} font="semi" color={tc} style={{ opacity: 0.85, marginBottom: 6 }}>
      {addedLabel(r.addedAt)}
      {r.byUid && r.byUid !== myUid ? ` · ${firstName(r.byName)}` : ''}
    </Txt>
  );
  let body: ReactNode;
  if (slot === 'n') {
    // Tag up top (left of the sticker), title along the bottom edge (below it).
    body = (
      <>
        <View style={{ flexDirection: 'row' }}><Chip label={r.type} /></View>
        <Display size={19} color={tc} style={{ marginTop: 'auto', paddingTop: 12 }} numberOfLines={3}>{r.name}</Display>
      </>
    );
  } else if (slot === 't') {
    // Title and tags on top, the sticker gets the bottom of the tall tile.
    body = (
      <View style={{ paddingBottom: 104 }}>
        {date}
        <Display size={19} color={tc} numberOfLines={4}>{r.name}</Display>
        <View style={{ marginTop: 10 }}>{tags}</View>
      </View>
    );
  } else {
    body = (
      <>
        <View style={{ maxWidth: slot === 'w' ? '56%' : '60%' }}>
          {date}
          <Display size={slot === 'w' ? 28 : 19} color={tc} numberOfLines={3}>{r.name}</Display>
          {slot === 'w' && r.note ? (
            <Txt size={13} color={tc} style={{ marginTop: 8, opacity: 0.92 }} numberOfLines={3}>{r.note}</Txt>
          ) : null}
        </View>
        <View style={{ marginTop: 'auto', paddingTop: 12 }}>{tags}</View>
      </>
    );
  }
  return (
    <Animated.View
      key={`${r.id}-${slot}`}
      entering={popIn(delay)}
      layout={LinearTransition.duration(220)}
      style={[{ minHeight: SLOT_HEIGHT[slot], zIndex: index }, inRow ? { flex: 1 } : null]}>
      <Brut
        color={C[sw]}
        radius={20}
        style={{ flexGrow: 1, padding: slot === 'w' ? 16 : 14, overflow: 'visible' }}
        onPress={() => router.push({ pathname: '/recipe/[id]', params: { id: r.id, color: sw } })}>
        {body}
        <Sticker recipe={r} size={at.size} rotate={at.rotate} style={at.pos} delay={delay + STICKER_LAG} />
      </Brut>
    </Animated.View>
  );
}

/* --------------------------------------------------------------- filters */

function FilterPanel({ top, onClose }: { top: number; onClose: () => void }) {
  const { recipes, groups, query, sort, toggleTag, clearFilters } = useStore();
  const n = selectResults(recipes, groups, query, sort).length;
  return (
    <View style={StyleSheet.absoluteFill}>
      <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(150)} style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(42,21,48,0.4)' }]}>
        <Pressable style={{ flex: 1 }} onPress={onClose} />
      </Animated.View>
      <Animated.View entering={FadeInDown.duration(220)} style={{ position: 'absolute', left: 16, right: 16, top: top + 120 }}>
        <BrutBox color={C.paper} radius={22} style={{ padding: 16 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Display size={22}>Filtrer</Display>
            <Pressable onPress={() => { tap(); clearFilters(); }} hitSlop={8}>
              <Txt font="semi" size={14} style={{ textDecorationLine: 'underline' }}>Tout effacer</Txt>
            </Pressable>
          </View>
          {(Object.keys(CATALOG) as Kind[]).map((kind) => (
            <View key={kind} style={{ marginTop: 14 }}>
              <Txt font="semi" size={13} color={C.muted} style={{ marginBottom: 8 }}>{KIND_LABEL[kind]}</Txt>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {CATALOG[kind].map((label) => {
                  const on = groups[kind].on.includes(label);
                  const sw = KIND_SWATCH[kind];
                  return <Chip key={label} big label={label} color={on ? C[sw] : C.tile} textColor={on ? fg(sw) : C.ink} onPress={() => toggleTag(kind, label)} />;
                })}
              </View>
            </View>
          ))}
          <Brut color={C.ink} radius={14} offset={4} shadow={C.pink} style={{ marginTop: 18, height: 54, alignItems: 'center', justifyContent: 'center' }} onPress={onClose}>
            <Display size={17} color={C.paper}>{n ? `Voir ${n} recette${n > 1 ? 's' : ''}` : 'Aucune recette'}</Display>
          </Brut>
        </BrutBox>
      </Animated.View>
    </View>
  );
}

/* --------------------------------------------------------------- folders */

function FoldersView({ top, scroll, onNewFolder }: { top: number; scroll: RefObject<ScrollView | null>; onNewFolder: () => void }) {
  const { folders, recipes } = useStore();
  const cooks = canCook(useRole());
  const [first, ...rest] = folders;
  const cells: (Folder | 'new')[] = first ? (cooks ? [...rest, 'new'] : rest) : [];
  const rows: (Folder | 'new')[][] = [];
  for (let i = 0; i < cells.length; i += 2) rows.push(cells.slice(i, i + 2));
  const byId = new Map(live(recipes).map((r) => [r.id, r]));
  let idx = 0;
  const open = onNewFolder;
  return (
    <ScrollView ref={scroll} contentContainerStyle={{ paddingTop: top + 14, paddingBottom: 140 }}>
      <View style={{ marginHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Display size={44} style={{ flex: 1 }}>Dossiers</Display>
        {cooks ? (
          <Brut color={C.amber} radius={14} style={styles.addFolder} onPress={open} accessibilityLabel="Nouveau dossier">
            <Icon name="create-new-folder" />
          </Brut>
        ) : null}
      </View>
      <View style={{ marginTop: 40, marginHorizontal: 16, gap: 22 }}>
        {first ? <FolderTile f={first} index={idx++} wide byId={byId} /> : cooks ? <NewFolderTile index={0} onPress={open} /> : null}
        {rows.map((row) => (
          <View key={row[0] === 'new' ? 'new' : row[0].id} style={{ flexDirection: 'row', gap: 14 }}>
            {row.map((f) => (f === 'new' ? <NewFolderTile key="new" index={idx++} onPress={open} /> : <FolderTile key={f.id} f={f} index={idx++} byId={byId} />))}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

/** Space above the folder the pocket keeps for stickers that stick out of it. */
const HEADROOM = 140;
const POCKET = {
  wide: { height: 200, lip: 74, stickers: [{ size: 132, right: 108, top: -18, rotate: -10 }, { size: 140, right: 2, top: -10, rotate: 9 }] },
  small: { height: 176, lip: 66, stickers: [{ size: 108, right: 2, top: -10, rotate: 10 }] },
} as const;

/**
 * A folder is a pocket: back panel with its tab, then the stickers, then the front panel carrying the name.
 * Stickers rise out from behind the front; below its rim they are clipped to the pocket.
 */
function FolderTile({ f, index, wide = false, byId }: { f: Folder; index: number; wide?: boolean; byId: Map<string, Recipe> }) {
  const sw = folderSwatch(f, index);
  const color = C[sw];
  const back = shade(color, 0.2);
  const tc = fg(sw);
  const spec = wide ? POCKET.wide : POCKET.small;
  const covers = f.ids.map((id) => byId.get(id)).filter((r): r is Recipe => !!r && !!(r.sticker || photoOf(r))).slice(0, spec.stickers.length);
  const count = f.ids.filter((id) => byId.has(id)).length;
  const delay = index * 70;
  return (
    <Animated.View entering={popIn(delay)} style={[{ zIndex: index }, wide ? null : { flex: 1 }]}>
      <Pressable
        onPress={() => { tap(); router.push({ pathname: '/folder/[id]', params: { id: f.id, color: sw } }); }}
        accessibilityRole="button"
        accessibilityLabel={`${f.name}, ${count} recette${count > 1 ? 's' : ''}`}>
        {({ pressed }) => (
          <View style={{ minHeight: spec.height, transform: pressed ? [{ translateX: 3 }, { translateY: 3 }] : [] }}>
            <View style={[styles.pocketBack, { backgroundColor: back, boxShadow: hardShadow(pressed ? 1 : 4) }]}>
              <View style={[styles.folderTab, { backgroundColor: back }]} />
              <View style={[styles.folderTabCover, { backgroundColor: back }]} />
            </View>
            <View pointerEvents="none" style={[styles.pocket, { top: -HEADROOM }]}>
              {covers.map((r, i) => {
                const at = spec.stickers[i];
                return (
                  <Sticker
                    key={r.id}
                    recipe={r}
                    size={at.size}
                    rotate={at.rotate}
                    style={{ right: at.right + 6, top: HEADROOM + at.top }}
                    enter="rise"
                    delay={delay + STICKER_LAG + i * 120}
                  />
                );
              })}
            </View>
            <View style={[styles.pocketFront, { marginTop: spec.lip, minHeight: spec.height - spec.lip, backgroundColor: color }]}>
              <Display size={wide ? 28 : 20} color={tc} numberOfLines={wide ? 2 : 3}>{f.name}</Display>
              <View style={{ marginTop: 'auto', paddingTop: 8, flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
                <Display size={22} color={tc}>{count}</Display>
                <Txt font="semi" size={13} color={tc}>recette{count > 1 ? 's' : ''}</Txt>
              </View>
            </View>
          </View>
        )}
      </Pressable>
    </Animated.View>
  );
}

function NewFolderTile({ index, onPress }: { index: number; onPress: () => void }) {
  return (
    <Animated.View entering={popIn(index * 70)} style={{ flex: 1, minHeight: POCKET.small.height }}>
      <Pressable onPress={() => { tap(); onPress(); }} style={({ pressed }) => [styles.newFolder, pressed && { backgroundColor: 'rgba(42,21,48,0.06)' }]}>
        <Icon name="add" size={30} />
        <Display size={18}>Nouveau dossier</Display>
      </Pressable>
    </Animated.View>
  );
}

/* ---------------------------------------------------------------- navbar */

function NavBar({ tab, onTab, bottom, onNew }: { tab: Tab; onTab: (t: Tab) => void; bottom: number; onNew: () => void }) {
  // A Commis reads only: no new recipe button.
  const cooks = canCook(useRole());
  return (
    <View style={[styles.nav, { paddingBottom: bottom + 10 }]}>
      <NavTab label="Accueil" icon="home" on={tab === 'home'} onPress={() => onTab('home')} />
      {cooks ? (
        <View style={styles.plusWrap}>
          <Brut color={C.pink} radius={20} offset={6} style={styles.plus} onPress={onNew} accessibilityLabel="Nouvelle recette">
            <Icon name="add" size={38} color={C.onDark} />
          </Brut>
        </View>
      ) : (
        <View style={{ width: 66 }} />
      )}
      <NavTab label="Dossiers" icon="folder" on={tab === 'folders'} onPress={() => onTab('folders')} />
    </View>
  );
}

function NavTab({ label, icon, on, onPress }: { label: string; icon: 'home' | 'folder'; on: boolean; onPress: () => void }) {
  const s = useSharedValue(on ? 1 : 0);
  useEffect(() => {
    s.value = withTiming(on ? 1 : 0, { duration: 180 });
  }, [on, s]);
  const pill = useAnimatedStyle(() => ({ transform: [{ scaleX: s.value }], opacity: s.value }));
  return (
    <Pressable onPress={() => { tap(); onPress(); }} style={{ flex: 1, alignItems: 'center', gap: 3 }}>
      <View style={{ width: 60, height: 30, alignItems: 'center', justifyContent: 'center' }}>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: C.ink, borderRadius: 999 }, pill]} />
        <Icon name={icon} color={on ? C.paper : C.muted} />
      </View>
      <Txt font="semi" size={12} color={on ? C.ink : C.muted}>{label}</Txt>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  header: { height: 56, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  shelfBtn: { height: 44, paddingLeft: 10, paddingRight: 14, flexDirection: 'row', alignItems: 'center', gap: 6 },
  news: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 8, height: 38, paddingLeft: 6, paddingRight: 10, borderWidth: 2, borderStyle: 'dashed', borderColor: C.ink, borderRadius: 999, backgroundColor: 'rgba(0,125,114,0.10)' },
  search: { flex: 1, height: 54, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14 },
  searchInput: { flex: 1, fontFamily: 'Onest_500Medium', fontSize: 15, color: C.ink, paddingVertical: 0 },
  tune: { width: 54, height: 54, alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', top: -10, right: -10, width: 22, height: 22, borderRadius: 11, backgroundColor: C.coral, borderWidth: 2, borderColor: C.ink, alignItems: 'center', justifyContent: 'center' },
  query: { paddingHorizontal: 16, paddingVertical: 14, alignItems: 'center', gap: 6, minHeight: 60 },
  op: { height: 24, paddingHorizontal: 8, borderRadius: 7, backgroundColor: C.ink, alignItems: 'center', justifyContent: 'center' },
  group: { flexDirection: 'row', alignItems: 'center', gap: 6, padding: 4, borderWidth: 2, borderStyle: 'dashed', borderColor: C.ink, borderRadius: 999, backgroundColor: 'rgba(214,59,136,0.12)' },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  section: { marginHorizontal: 16, marginTop: 4, flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' },
  seg: { flexDirection: 'row', borderWidth: 2, borderColor: C.ink, borderRadius: 10, overflow: 'hidden', backgroundColor: C.tile },
  segThumb: { position: 'absolute', top: 0, bottom: 0, left: 0, width: 72, backgroundColor: C.ink },
  segBtn: { width: 72, height: 32, alignItems: 'center', justifyContent: 'center' },
  empty: { margin: 16, marginTop: 30, padding: 24, borderRadius: 20, borderWidth: 2, borderStyle: 'dashed', borderColor: C.ink, alignItems: 'center' },
  pocketBack: { position: 'absolute', top: 18, left: 0, right: 0, bottom: 0, borderWidth: 2, borderColor: C.ink, borderRadius: 20, borderTopLeftRadius: 4 },
  // Overhang allowed above the rim; clipped at the sides and above the front's rounded bottom corners.
  pocket: { position: 'absolute', left: -6, right: -6, bottom: 22, overflow: 'hidden' },
  pocketFront: { borderWidth: 2, borderColor: C.ink, borderTopLeftRadius: 16, borderTopRightRadius: 16, borderBottomLeftRadius: 20, borderBottomRightRadius: 20, padding: 14, paddingTop: 12 },
  folderTab: { position: 'absolute', left: -2, top: -18, width: 78, height: 18, borderWidth: 2, borderBottomWidth: 0, borderColor: C.ink, borderTopLeftRadius: 10, borderTopRightRadius: 14 },
  folderTabCover: { position: 'absolute', left: 0, top: -2, width: 74, height: 4 },
  nav: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingTop: 10, paddingHorizontal: 28, backgroundColor: C.paper, borderTopWidth: 2, borderColor: C.ink, flexDirection: 'row', alignItems: 'center' },
  addFolder: { width: 52, height: 52, alignItems: 'center', justifyContent: 'center' },
  newFolder: { flex: 1, borderRadius: 20, borderTopLeftRadius: 4, borderWidth: 2, borderStyle: 'dashed', borderColor: C.ink, alignItems: 'center', justifyContent: 'center', gap: 6, padding: 14 },
  plusWrap: { marginTop: -40, transform: [{ rotate: '-4deg' }] },
  plus: { width: 66, height: 66, alignItems: 'center', justifyContent: 'center' },
});
