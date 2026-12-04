import * as Sharing from 'expo-sharing';
import { Image } from 'expo-image';
import { useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, withTiming } from 'react-native-reanimated';
import { captureRef } from 'react-native-view-shot';

import { BottomSheet } from '@/components/bottom-sheet';
import { Icon } from '@/components/icon';
import { SegmentedControl } from '@/components/segmented-control';
import {
  LOOKS,
  POSTERS,
  POSTER_HEIGHT,
  POSTER_WIDTH,
  largeCover,
  type Look,
  type PosterData
} from '@/components/share-posters';
import { FieldError } from '@/components/text-field';
import { ThemedText } from '@/components/themed-text';
import { Colors, Fonts, Radius, Spacing } from '@/constants/theme';

// Share a poster of the books you picked.
//
// From "BookMack share posters.html": the poster fills the sheet rather than floating in it,
// three looks instead of one grid, the title renamed on the poster itself, and one bordered Share
// button — Android's share sheet already offers Save to Photos, so a separate Save was doing the
// same job twice.
const GUTTER = Spacing.four;

type ShareSheetProps = {
  visible: boolean;
  onClose: () => void;
  data: PosterData;
  handle: string;
  /** Pre-filled and editable, on the poster. */
  title: string;
  heading?: string;
};

export function ShareSheet({ visible, onClose, data, handle, title, heading }: ShareSheetProps) {
  const shotRef = useRef<View>(null);
  const { width } = useWindowDimensions();
  const [look, setLook] = useState<Look>('Gallery');
  const [cardTitle, setCardTitle] = useState(title);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Edge to edge, less the sheet's own gutters, at the poster's own 4:5.
  const previewWidth = Math.max(0, width - GUTTER * 2);
  const previewHeight = Math.round((previewWidth / POSTER_WIDTH) * POSTER_HEIGHT);
  const scale = previewWidth / POSTER_WIDTH;

  const printed = cardTitle.trim() || title;
  const Poster = POSTERS[look];

  // Google Books hands back a thumbnail about 128px wide; a poster wants 600. Warming the large
  // one here means the capture finds it in cache rather than drawing the small one and producing
  // a soft image — the design calls this out as the thing that makes posters look cheap.
  useMemo(() => {
    const urls = data.books.map((book) => largeCover(book.thumbnail)).filter(Boolean) as string[];
    if (urls.length) Image.prefetch(urls, { cachePolicy: 'disk' }).catch(() => {});
  }, [data.books]);

  // Derived from `busy` rather than written by hand: the button fills over about 700ms while the
  // image is prepared, so the wait reads as progress, and empties quickly when it is done.
  const fillStyle = useAnimatedStyle(() => ({
    transform: [{ scaleX: withTiming(busy ? 1 : 0, { duration: busy ? 750 : 200 }) }]
  }));

  // Swipe the poster sideways to change look, as well as the control under it.
  const index = LOOKS.indexOf(look);
  const swipe = Gesture.Pan()
    .activeOffsetX([-20, 20])
    .failOffsetY([-24, 24])
    .onEnd((event) => {
      // Gesture callbacks run on the UI thread, so the React setter has to be hopped across.
      if (Math.abs(event.translationX) < 40) return;
      const next = event.translationX < 0 ? index + 1 : index - 1;
      if (next >= 0 && next < LOOKS.length) runOnJS(setLook)(LOOKS[next]);
    });

  const share = async () => {
    setBusy(true);
    setError(null);
    try {
      if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device.');
      if (!shotRef.current) throw new Error('The poster could not be rendered.');
      const uri = await captureRef(shotRef, {
        format: 'png',
        quality: 1,
        width: POSTER_WIDTH,
        height: POSTER_HEIGHT
      });
      await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: 'Share your books' });
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'That did not work. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <View style={styles.header}>
        <ThemedText accessibilityRole="header" style={styles.heading}>
          {heading ?? `Share ${data.count} books`}
        </ThemedText>
        <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={styles.close}>
          <Icon name="close" color={Colors.text} size={22} />
        </Pressable>
      </View>

      <GestureDetector gesture={swipe}>
        <View style={[styles.view, { width: previewWidth, height: previewHeight }]}>
          {/* Drawn at its real 1080 x 1350 and scaled, so the preview and the captured image are
              the same component rather than two that can drift apart. */}
          <View style={{ width: POSTER_WIDTH, height: POSTER_HEIGHT, transform: [{ scale }], transformOrigin: 'top left' }}>
            <Poster data={data} handle={handle} title={printed} onTitleChange={setCardTitle} />
          </View>
        </View>
      </GestureDetector>

      <View style={styles.segment}>
        <SegmentedControl
          options={LOOKS.map((name) => ({ key: name, label: name }))}
          value={look}
          onChange={setLook}
          accessibilityLabel="Poster look"
        />
      </View>

      {error ? <FieldError message={error} /> : null}

      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Share this poster"
          disabled={busy}
          onPress={share}
          style={({ pressed }) => [styles.share, pressed && styles.pressed]}>
          <Animated.View pointerEvents="none" style={[styles.fill, fillStyle]} />
          <View style={styles.shareLabel}>
            <Icon name="share" color={Colors.text} size={21} />
            <ThemedText style={styles.shareText}>Share</ThemedText>
          </View>
        </Pressable>
      </View>

      {/* Mounted whenever the sheet is open, not only while sharing: it used to mount on the busy
          flag and captureRef ran in the same tick, before the view had been laid out, so shotRef
          was null and every capture failed. Off screen and inert, so it costs only a layout. */}
      <View style={styles.offscreen} pointerEvents="none" collapsable={false}>
        <View ref={shotRef} collapsable={false}>
          <Poster data={data} handle={handle} title={printed} />
        </View>
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: GUTTER,
    paddingRight: Spacing.two,
    height: 56
  },
  heading: { fontFamily: Fonts.display, fontSize: 22, lineHeight: 28, letterSpacing: -0.3, color: Colors.text },
  close: { width: 48, height: 48, borderRadius: Radius.pill, alignItems: 'center', justifyContent: 'center' },

  view: {
    alignSelf: 'center',
    marginTop: Spacing.one,
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: Colors.background,
    shadowColor: Colors.text,
    shadowOpacity: 0.22,
    shadowRadius: 22,
    shadowOffset: { width: 0, height: 22 },
    elevation: 12
  },

  segment: { paddingHorizontal: GUTTER, marginTop: 20 },

  actions: { paddingHorizontal: GUTTER, paddingTop: 18 },
  // Bordered rather than filled: the fill is the progress, so the button cannot start full.
  share: {
    position: 'relative',
    overflow: 'hidden',
    height: 58,
    borderRadius: Radius.pill,
    borderWidth: 1.5,
    borderColor: Colors.text,
    alignItems: 'center',
    justifyContent: 'center'
  },
  fill: { position: 'absolute', left: 0, top: 0, bottom: 0, right: 0, backgroundColor: Colors.accent, transformOrigin: 'left center' },
  shareLabel: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  shareText: { fontFamily: Fonts.bodyBold, fontSize: 16.5, lineHeight: 22, color: Colors.text },
  pressed: { transform: [{ scale: 0.985 }] },

  offscreen: { position: 'absolute', left: -4000, top: 0, opacity: 0 }
});
