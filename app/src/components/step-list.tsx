/**
 * The recipe editor's steps. Tap a step to edit it (Enter adds the next one, Backspace on an empty one
 * removes it); long-press a step to lift it and drag it to another place. While a step is dragged the
 * others make room for it, the numbers follow, and the screen scrolls when it nears an edge.
 */
import * as Haptics from 'expo-haptics';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  type AnimatedRef,
  FadeOut,
  runOnJS,
  scrollTo,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedStyle,
  useFrameCallback,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { Chip, Display, Icon } from '@/components/ui';
import { C, F, hardShadow } from '@/lib/theme';

const LIFT_AFTER_MS = 280;
/** How close to the top or bottom of the screen the finger must be for the list to scroll by itself. */
const EDGE_TOP = 130;
const EDGE_BOTTOM = 150;
const MAX_SCROLL_SPEED = 14;

let keySeed = 0;
const newKey = (): string => `s${Date.now().toString(36)}${(keySeed++).toString(36)}`;

/** "Enfourne 10 min" → 10: the same rule the editor uses to give a step its timer. */
const timerOf = (text: string): number => Number(text.match(/(\d+)\s*min/)?.[1] ?? 0);

type Props = {
  lines: string[];
  onChange: (lines: string[]) => void;
  placeholder: string;
  scrollRef: AnimatedRef<Animated.ScrollView>;
  scrollY: SharedValue<number>;
  /** The page must not scroll under the finger while a step is lifted. */
  onDragging: (dragging: boolean) => void;
};

export function StepList({ lines, onChange, placeholder, scrollRef, scrollY, onDragging }: Props) {
  const { height: screenH } = useWindowDimensions();
  // Stable identities, so a moved step keeps its row (and its layout) instead of being re-rendered elsewhere.
  const keys = useRef<string[]>([]);
  while (keys.current.length < lines.length) keys.current.push(newKey());
  if (keys.current.length > lines.length) keys.current.length = lines.length;

  const inputs = useRef<(TextInput | null)[]>([]);
  const [editing, setEditing] = useState<number | null>(null);
  const [lifted, setLifted] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [justMoved, setJustMoved] = useState<string | null>(null);
  const prevLength = useRef(lines.length);

  const tops = useSharedValue<number[]>([]);
  const heights = useSharedValue<number[]>([]);
  const from = useSharedValue(-1);
  const to = useSharedValue(-1);
  const translation = useSharedValue(0);
  const startScroll = useSharedValue(0);
  const fingerY = useSharedValue(0);
  const offset = useSharedValue(0);
  /** Released: the step glides into its slot, so the frame loop must stop steering it. */
  const dropping = useSharedValue(false);
  const pendingReset = useRef(false);
  /** The release that ends a drag must not also count as a tap that opens the step for editing. */
  const droppedAt = useRef(0);

  // A step added from the "Étape" button or with Enter gets the keyboard.
  useEffect(() => {
    const grew = lines.length > prevLength.current;
    prevLength.current = lines.length;
    if (grew && editing === null) setEditing(lines.length - 1);
  }, [lines.length, editing]);

  useEffect(() => {
    if (editing === null) return undefined;
    const t = setTimeout(() => inputs.current[editing]?.focus(), 0);
    return () => clearTimeout(t);
  }, [editing]);

  // The reorder has been drawn: only now drop the drag offsets, so the moved row doesn't flash back.
  useLayoutEffect(() => {
    if (!pendingReset.current) return;
    pendingReset.current = false;
    from.value = -1;
    to.value = -1;
    offset.value = 0;
  }, [lines, from, to, offset]);

  useEffect(() => {
    if (!justMoved) return undefined;
    const t = setTimeout(() => setJustMoved(null), 900);
    return () => clearTimeout(t);
  }, [justMoved]);

  useAnimatedReaction(
    () => to.value,
    (now, before) => {
      if (now !== before && from.value >= 0) runOnJS(setHover)(now);
    },
  );

  const measure = (index: number, y: number, h: number) => {
    const t = [...tops.value];
    const hs = [...heights.value];
    t[index] = y;
    hs[index] = h;
    tops.value = t;
    heights.value = hs;
  };

  const begin = (index: number) => {
    Keyboard.dismiss();
    setEditing(null);
    setLifted(index);
    setHover(index);
    onDragging(true);
    frames.setActive(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
  };

  const finish = (f: number, t: number) => {
    frames.setActive(false);
    droppedAt.current = Date.now();
    setLifted(null);
    setHover(null);
    onDragging(false);
    if (f === t || f < 0 || t < 0) {
      from.value = -1;
      to.value = -1;
      offset.value = 0;
      return;
    }
    const moveIn = <T,>(xs: T[]): T[] => {
      const out = [...xs];
      const [item] = out.splice(f, 1);
      out.splice(t, 0, item);
      return out;
    };
    keys.current = moveIn(keys.current);
    setJustMoved(keys.current[t]);
    pendingReset.current = true;
    onChange(moveIn(lines));
    Haptics.selectionAsync().catch(() => undefined);
  };

  /** Where the lifted step would land, from where its middle is now. */
  const targetFor = (f: number, dy: number): number => {
    'worklet';
    const t = tops.value;
    const h = heights.value;
    const middle = (t[f] ?? 0) + (h[f] ?? 0) / 2 + dy;
    let count = 0;
    for (let i = 0; i < t.length; i++) {
      if (i !== f && (t[i] ?? 0) + (h[i] ?? 0) / 2 < middle) count++;
    }
    return count;
  };

  /** How far the lifted step must travel to sit in slot `target`. */
  const slotOffset = (f: number, target: number): number => {
    'worklet';
    const t = tops.value;
    const h = heights.value;
    let y = 0;
    let seen = 0;
    for (let i = 0; i < t.length && seen < target; i++) {
      if (i === f) continue;
      y += h[i] ?? 0;
      seen++;
    }
    return y + (t[0] ?? 0) - (t[f] ?? 0);
  };

  // Near an edge, scroll a little every frame and keep the lifted step under the finger. Runs only during a drag.
  const frames = useFrameCallback(() => {
    if (from.value < 0 || dropping.value) return;
    const y = fingerY.value;
    let speed = 0;
    if (y < EDGE_TOP) speed = -MAX_SCROLL_SPEED * Math.min(1, (EDGE_TOP - y) / EDGE_TOP);
    else if (y > screenH - EDGE_BOTTOM) speed = MAX_SCROLL_SPEED * Math.min(1, (y - (screenH - EDGE_BOTTOM)) / EDGE_BOTTOM);
    if (speed !== 0) scrollTo(scrollRef, 0, Math.max(0, scrollY.value + speed), false);
    offset.value = translation.value + scrollY.value - startScroll.value;
    to.value = targetFor(from.value, offset.value);
  }, false);

  const gestureFor = (index: number) =>
    Gesture.Pan()
      .activateAfterLongPress(LIFT_AFTER_MS)
      .enabled(editing !== index && lines.length > 1)
      .onStart((e) => {
        dropping.value = false;
        from.value = index;
        to.value = index;
        translation.value = 0;
        offset.value = 0;
        startScroll.value = scrollY.value;
        fingerY.value = e.absoluteY;
        runOnJS(begin)(index);
      })
      .onUpdate((e) => {
        translation.value = e.translationY;
        fingerY.value = e.absoluteY;
      })
      .onEnd(() => {
        const f = from.value;
        const t = to.value;
        dropping.value = true;
        offset.value = withTiming(slotOffset(f, t), { duration: 160 }, (done) => {
          if (done) runOnJS(finish)(f, t);
        });
      })
      .onFinalize((_e, success) => {
        if (!success && from.value >= 0) runOnJS(finish)(-1, -1);
      });

  const insertAfter = (i: number) => {
    if (!lines[i].trim()) {
      inputs.current[i]?.blur();
      return;
    }
    keys.current.splice(i + 1, 0, newKey());
    prevLength.current = lines.length + 1;
    onChange([...lines.slice(0, i + 1), '', ...lines.slice(i + 1)]);
    setEditing(i + 1);
  };

  const removeAt = (i: number) => {
    if (lines.length <= 1) return;
    keys.current.splice(i, 1);
    prevLength.current = lines.length - 1;
    onChange(lines.filter((_, k) => k !== i));
    setEditing(Math.max(0, i - 1));
  };

  /** The number a row shows: during a drag, the place it will have once the lifted step lands. */
  const numberOf = (i: number): number => {
    if (lifted === null || hover === null) return i + 1;
    if (i === lifted) return hover + 1;
    if (lifted < hover && i > lifted && i <= hover) return i;
    if (hover < lifted && i >= hover && i < lifted) return i + 2;
    return i + 1;
  };

  return (
    <View>
      {lifted !== null ? <Slot from={from} to={to} tops={tops} heights={heights} slotOffset={slotOffset} /> : null}
      {lines.map((text, i) => (
        <GestureDetector key={keys.current[i]} gesture={gestureFor(i)}>
          <Row
            index={i}
            from={from}
            to={to}
            offset={offset}
            heights={heights}
            lifted={lifted === i}
            flash={justMoved === keys.current[i]}
            onLayout={(y, h) => measure(i, y, h)}>
            <Display size={16} color={lifted === i ? C.pink : C.ink} style={{ width: 22 }}>{numberOf(i)}</Display>
            <Pressable style={{ flex: 1 }} onPress={() => Date.now() - droppedAt.current > 400 && setEditing(i)} disabled={editing === i} accessibilityHint="Appui long pour déplacer l’étape">
              <View pointerEvents={editing === i ? 'auto' : 'none'}>
                <TextInput
                  ref={(el) => {
                    inputs.current[i] = el;
                  }}
                  value={text}
                  editable={editing === i}
                  onChangeText={(t) => onChange(lines.map((x, k) => (k === i ? t : x)))}
                  onSubmitEditing={() => insertAfter(i)}
                  onKeyPress={({ nativeEvent }) => {
                    if (nativeEvent.key === 'Backspace' && !text) removeAt(i);
                  }}
                  onBlur={() => setEditing((cur) => (cur === i ? null : cur))}
                  placeholder={placeholder}
                  placeholderTextColor={C.muted}
                  style={[styles.input, lifted === i && { fontFamily: F.semi }]}
                  multiline
                  submitBehavior="submit"
                  returnKeyType="next"
                  accessibilityLabel={`Étape ${i + 1}`}
                />
              </View>
            </Pressable>
            {timerOf(text) ? <Chip label={`${timerOf(text)} min`} icon="timer" /> : null}
            <Icon name="drag-indicator" color={lifted === i ? C.ink : C.muted} />
          </Row>
        </GestureDetector>
      ))}
    </View>
  );
}

type RowProps = {
  index: number;
  from: SharedValue<number>;
  to: SharedValue<number>;
  offset: SharedValue<number>;
  heights: SharedValue<number[]>;
  lifted: boolean;
  flash: boolean;
  onLayout: (y: number, h: number) => void;
  children: ReactNode;
};

function Row({ index, from, to, offset, heights, lifted, flash, onLayout, children }: RowProps) {
  const style = useAnimatedStyle(() => {
    const f = from.value;
    if (f < 0) return { transform: [{ translateY: 0 }, { scale: 1 }, { rotate: '0deg' }], zIndex: 0 };
    if (f === index) return { transform: [{ translateY: offset.value }, { scale: 1.03 }, { rotate: '-1.5deg' }], zIndex: 10 };
    const t = to.value;
    const room = heights.value[f] ?? 0;
    let shift = 0;
    if (f < t && index > f && index <= t) shift = -room;
    if (t < f && index >= t && index < f) shift = room;
    return { transform: [{ translateY: withTiming(shift, { duration: 150 }) }, { scale: 1 }, { rotate: '0deg' }], zIndex: 0 };
  });
  return (
    <Animated.View style={style} onLayout={(e) => onLayout(e.nativeEvent.layout.y, e.nativeEvent.layout.height)}>
      <View style={[styles.row, lifted && styles.rowLifted]}>
        {flash ? <Animated.View exiting={FadeOut.duration(500)} style={[StyleSheet.absoluteFill, styles.flash]} /> : null}
        {children}
      </View>
    </Animated.View>
  );
}

/** The dashed place where the lifted step will land. */
function Slot({ from, to, tops, heights, slotOffset }: {
  from: SharedValue<number>;
  to: SharedValue<number>;
  tops: SharedValue<number[]>;
  heights: SharedValue<number[]>;
  slotOffset: (f: number, t: number) => number;
}) {
  const style = useAnimatedStyle(() => {
    const f = from.value;
    if (f < 0) return { opacity: 0, top: 0, height: 0 };
    return { opacity: 1, top: (tops.value[f] ?? 0) + slotOffset(f, to.value), height: heights.value[f] ?? 0 };
  });
  return <Animated.View pointerEvents="none" style={[styles.slot, style]} />;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, paddingHorizontal: 6, marginHorizontal: -6, borderBottomWidth: 1, borderColor: 'rgba(42,21,48,0.12)', borderRadius: 10 },
  rowLifted: { backgroundColor: C.tile, borderWidth: 2, borderBottomWidth: 2, borderColor: C.ink, borderRadius: 14, boxShadow: hardShadow(6, C.pink) },
  flash: { backgroundColor: 'rgba(224,150,42,0.22)', borderRadius: 10 },
  input: { flex: 1, fontFamily: F.medium, fontSize: 15, color: C.ink, paddingVertical: 10 },
  slot: { position: 'absolute', left: -6, right: -6, borderWidth: 2, borderStyle: 'dashed', borderColor: C.pink, borderRadius: 14, backgroundColor: 'rgba(214,59,136,0.08)' },
});
