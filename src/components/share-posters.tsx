import { Image } from 'expo-image';
import { Image as RNImage, StyleSheet, TextInput, View } from 'react-native';
import Svg, { Defs, Path, Rect, RadialGradient, Stop } from 'react-native-svg';

import { ThemedText } from '@/components/themed-text';
import { BRAND_MARK } from '@/constants/brand-mark';
import { Fonts } from '@/constants/theme';

// The three share posters, from "BookMack share posters.html", drawn at their real size.
//
// Every measurement here is the design's: 1080 x 1350, a 72px margin, the grid search in Gallery,
// the fan's 420 x 630 covers and 16-degree spread, Spotlight's 468 x 702 lead and its list at
// x=586. The preview in the sheet is this same component scaled down, so what you see is what
// gets captured.
//
// Three places the web original cannot be copied literally, all marked where they happen:
// the grain's `mix-blend-mode`, the fan's radial background, and the cover's highlight edge.

export const POSTER_WIDTH = 1080;
export const POSTER_HEIGHT = 1350;
const MARGIN = 72;
const CONTENT = POSTER_WIDTH - MARGIN * 2;

export type PosterBook = {
  id: string;
  title: string;
  author: string;
  thumbnail: string | null;
  pageCount: number | null;
};

export type PosterData = {
  books: PosterBook[];
  /** Every book in the selection, which can be more than the poster shows. */
  count: number;
  pages: number;
};

export const LOOKS = ['Gallery', 'Fan', 'Spotlight'] as const;
export type Look = (typeof LOOKS)[number];

const fmt = (n: number) => Math.round(n).toLocaleString('en-GB');
const subtitle = (data: PosterData) => `${data.count} book${data.count === 1 ? '' : 's'} · ${fmt(data.pages)} pages`;

// The headline is typed by the person sharing and capped at 24 characters, so the longest string
// still has to fit the 936px between the margins. Measured against Bricolage ExtraBold.
const CHAR_WIDTH = 0.5;
export const TITLE_LIMIT = 24;
const titleSize = (text: string, max: number) => {
  const size = Math.min(max, Math.max(42, CONTENT / (Math.max(1, text.trim().length) * CHAR_WIDTH)));
  return { fontSize: size, lineHeight: size * 0.95 };
};

/**
 * The cover to draw, which is the one the rest of the app already draws.
 *
 * **This used to ask Google Books for `zoom=3`**, because the design wants covers about 600px
 * wide and the thumbnail is about 128. Google answers a request for a size it does not hold with
 * a grey "Image not available" plate — and answers it with HTTP 200 and a valid image, so nothing
 * errors and nothing can be caught. Some books on a real shelf came back as that plate.
 *
 * Two things are safe and are kept: `edge=curl` adds a fake page-curl down the side of the
 * thumbnail, which is cosmetic and never changes what is available, and http is upgraded so the
 * image is not blocked outright. The size is left alone.
 *
 * Getting genuinely larger covers needs the available sizes established per book rather than
 * assumed — the right place for that is the API, which already talks to Google Books when it
 * catalogues one, not a string rewrite in the poster.
 */
export const largeCover = (url: string | null) => {
  if (!url) return null;
  return url.replace(/([?&])edge=curl&?/, '$1').replace(/^http:/, 'https:');
};

// The design's feTurbulence tile, baked to a PNG so it needs no filter support at runtime.
// `mixBlendMode` is the one part of this that is not guaranteed: React Native supports it from
// 0.76, and where it is ignored the tile degrades to plain grain at the same opacity rather than
// to nothing.
function Grain({ opacity }: { opacity: number }) {
  return (
    // `mixBlendMode` lives on the View: React Native types and ships it for both platforms, but
    // expo-image's own style type does not carry it. The tile is drawn with React Native's Image
    // because `resizeMode="repeat"` is what makes a 240px tile cover 1080 x 1350; expo-image has
    // no equivalent contentFit.
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity, mixBlendMode: 'overlay' }]}>
      <RNImage
        source={require('../../assets/images/grain.png')}
        style={styles.grain}
        resizeMode="repeat"
        accessibilityIgnoresInvertColors
      />
    </View>
  );
}

function Mark({ tile, label }: { tile: string; label: string }) {
  return (
    <View style={styles.markRow}>
      <Svg width={60} height={60} viewBox={BRAND_MARK.canvas}>
        <Rect width={512} height={512} rx={BRAND_MARK.cornerRadius} fill={tile} />
        <Path d={BRAND_MARK.top} fill={BRAND_MARK.colors.top} />
        <Path d={BRAND_MARK.bottom} fill={BRAND_MARK.colors.bottom} />
      </Svg>
      <ThemedText style={[styles.markText, { color: label }]}>BookMack</ThemedText>
    </View>
  );
}

function Top({ handle, tile, label, quiet }: { handle: string; tile: string; label: string; quiet: string }) {
  return (
    <View style={styles.top}>
      <Mark tile={tile} label={label} />
      <ThemedText style={[styles.handle, { color: quiet }]}>{handle}</ThemedText>
    </View>
  );
}

// A cover, whole and at book shape — never cropped to fill a cell, which is what cut the bottom
// row off mid-title before. The highlight down the spine edge is the design's ::after gradient,
// drawn as two hairlines because React Native has no gradient without another dependency.
function Cover({ book, style, radius = 8 }: { book: PosterBook; style: object; radius?: number }) {
  const source = largeCover(book.thumbnail);
  return (
    <View style={[styles.cover, { borderRadius: radius }, style]}>
      {source ? (
        <Image source={source} style={styles.coverImage} contentFit="cover" accessibilityIgnoresInvertColors />
      ) : (
        <View style={[styles.coverImage, styles.coverBlank]}>
          <ThemedText numberOfLines={4} style={styles.coverBlankTitle}>
            {book.title}
          </ThemedText>
          <ThemedText numberOfLines={1} style={styles.coverBlankAuthor}>
            {book.author}
          </ThemedText>
        </View>
      )}
      <View pointerEvents="none" style={[styles.coverEdge, { borderRadius: radius }]} />
      <View pointerEvents="none" style={styles.coverSheen} />
    </View>
  );
}

type PosterProps = {
  data: PosterData;
  handle: string;
  title: string;
  /** Present only on the preview: the poster that gets captured renders plain text. */
  onTitleChange?: (text: string) => void;
};

/**
 * The headline. Tap it on the preview and type — the design puts the rename on the poster rather
 * than in a field above it, so you are editing the thing you are looking at. The off-screen copy
 * that gets captured is given no handler and renders as text, because a TextInput would take the
 * caret and the selection highlight into the image.
 */
function Title({ title, onTitleChange, max, style }: { title: string; onTitleChange?: (t: string) => void; max: number; style: object }) {
  const sized = [styles.title, style, titleSize(title, max)];
  if (!onTitleChange) {
    return (
      <ThemedText numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5} style={sized}>
        {title}
      </ThemedText>
    );
  }
  return (
    <TextInput
      value={title}
      onChangeText={(text) => onTitleChange(text.slice(0, TITLE_LIMIT).replace(/\n/g, ''))}
      maxLength={TITLE_LIMIT}
      multiline={false}
      returnKeyType="done"
      selectionColor="#9FE870"
      accessibilityLabel="Poster title"
      style={[...sized, styles.titleInput]}
    />
  );
}

/**
 * Gallery — every cover on ink, in the grid that makes them as large as the space allows.
 *
 * The column count is searched rather than fixed: for one to six columns, take the width a cover
 * could have and keep the best. That is what lets six books and twelve books both fill the plate.
 */
export function GalleryPoster({ data, handle, title, onTitleChange }: PosterProps) {
  const books = data.books;
  const n = books.length;
  const gap = 28;
  const top0 = 460;
  const available = POSTER_HEIGHT - top0 - MARGIN;

  let best = { columns: 1, rows: n, width: 0 };
  for (let columns = 1; columns <= 6; columns += 1) {
    const rows = Math.ceil(n / columns);
    const width = Math.min(
      (CONTENT - (columns - 1) * gap) / columns,
      (available - (rows - 1) * gap) / rows / 1.5
    );
    if (width > best.width) best = { columns, rows, width };
  }

  const { columns, rows, width } = best;
  const height = width * 1.5;
  const gridWidth = columns * width + (columns - 1) * gap;
  const gridHeight = rows * height + (rows - 1) * gap;
  const x0 = (POSTER_WIDTH - gridWidth) / 2;
  const y0 = top0 + (available - gridHeight) / 2;

  return (
    <View style={[styles.poster, styles.gallery]}>
      <Grain opacity={0.5} />
      <Top handle={handle} tile={BRAND_MARK.colors.background} label="#E7F1E0" quiet="#9DB88B" />
      <View style={[styles.head, { top: 200 }]}>
        <Title title={title} onTitleChange={onTitleChange} max={136} style={styles.galleryTitle} />
        <ThemedText style={[styles.sub, styles.gallerySub]}>{subtitle(data)}</ThemedText>
      </View>
      {books.map((book, i) => (
        <Cover
          key={book.id}
          book={book}
          style={{
            left: x0 + (i % columns) * (width + gap),
            top: y0 + Math.floor(i / columns) * (height + gap),
            width,
            height,
            ...styles.galleryCover
          }}
        />
      ))}
    </View>
  );
}

/** Fan — up to seven covers spread from a point below the poster, over a soft lime glow. */
export function FanPoster({ data, handle, title, onTitleChange }: PosterProps) {
  const show = data.books.slice(0, 7);
  const n = show.length;
  const width = 420;
  const height = 630;
  const spread = Math.min(16, (n - 1) * 3.4);
  const extra = data.count > 7 ? ` · and ${data.count - 7} more` : '';

  return (
    <View style={[styles.poster, styles.fan]}>
      {/* The design's radial-gradient, which React Native has no style for — drawn in SVG, which
          is already a dependency, rather than adding expo-linear-gradient for one background. */}
      <Svg style={StyleSheet.absoluteFill} width={POSTER_WIDTH} height={POSTER_HEIGHT}>
        <Defs>
          <RadialGradient id="glow" cx="50%" cy="44%" rx="50%" ry="36%">
            <Stop offset="0" stopColor="#9FE870" stopOpacity={0.2} />
            <Stop offset="0.7" stopColor="#9FE870" stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect width={POSTER_WIDTH} height={POSTER_HEIGHT} fill="url(#glow)" />
      </Svg>
      <Grain opacity={0.5} />
      <Top handle={handle} tile={BRAND_MARK.colors.background} label="#163300" quiet="#5E6B58" />
      {show.map((book, i) => {
        const k = n > 1 ? (i / (n - 1)) * 2 - 1 : 0;
        return (
          <Cover
            key={book.id}
            book={book}
            radius={10}
            style={{
              left: POSTER_WIDTH / 2 - width / 2,
              top: 236,
              width,
              height,
              zIndex: i,
              transform: [{ rotate: `${k * spread}deg` }],
              transformOrigin: '50% 170%',
              ...styles.fanCover
            }}
          />
        );
      })}
      <View style={[styles.head, styles.fanHead]}>
        <Title title={title} onTitleChange={onTitleChange} max={128} style={styles.fanTitle} />
        <ThemedText style={[styles.sub, styles.fanSub]}>{`${subtitle(data)}${extra}`}</ThemedText>
      </View>
    </View>
  );
}

/** Spotlight — the first book big, the next five listed beside it, on lime. */
export function SpotlightPoster({ data, handle, title, onTitleChange }: PosterProps) {
  const [lead, ...rest] = data.books;
  const list = rest.slice(0, 5);
  if (!lead) return null;

  return (
    <View style={[styles.poster, styles.spotlight]}>
      <Grain opacity={0.35} />
      <Top handle={handle} tile="#FFFFFF" label="#163300" quiet="#2C5612" />
      <View style={[styles.head, { top: 190 }]}>
        <Title title={title} onTitleChange={onTitleChange} max={120} style={styles.spotlightTitle} />
        <ThemedText style={[styles.sub, styles.spotlightSub]}>{subtitle(data)}</ThemedText>
      </View>
      <Cover book={lead} radius={10} style={{ left: 72, top: 420, width: 468, height: 702, ...styles.spotlightCover }} />
      <View style={styles.list}>
        <ThemedText style={styles.listNo}>NO. 01</ThemedText>
        <ThemedText numberOfLines={3} style={styles.listLead}>
          {lead.title}
        </ThemedText>
        <ThemedText numberOfLines={1} style={styles.listLeadAuthor}>
          {lead.author}
        </ThemedText>
        <View style={styles.listRows}>
          {list.map((book, i) => (
            <View key={book.id} style={styles.listRow}>
              <ThemedText style={styles.listIndex}>{String(i + 2).padStart(2, '0')}</ThemedText>
              <View style={styles.listText}>
                <ThemedText numberOfLines={2} style={styles.listTitle}>
                  {book.title}
                </ThemedText>
                <ThemedText numberOfLines={1} style={styles.listAuthor}>
                  {book.author}
                </ThemedText>
              </View>
            </View>
          ))}
        </View>
      </View>
      <View style={styles.foot}>
        <ThemedText style={styles.footText}>Ask me to borrow one</ThemedText>
        <ThemedText style={styles.footText}>→</ThemedText>
      </View>
    </View>
  );
}

export const POSTERS: Record<Look, (props: PosterProps) => React.ReactElement | null> = {
  Gallery: GalleryPoster,
  Fan: FanPoster,
  Spotlight: SpotlightPoster
};

const styles = StyleSheet.create({
  poster: { width: POSTER_WIDTH, height: POSTER_HEIGHT, overflow: 'hidden' },
  grain: { width: '100%', height: '100%' },
  gallery: { backgroundColor: '#163300' },
  fan: { backgroundColor: '#F6F7F4' },
  spotlight: { backgroundColor: '#9FE870' },

  top: {
    position: 'absolute',
    left: MARGIN,
    right: MARGIN,
    top: MARGIN,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center'
  },
  markRow: { flexDirection: 'row', alignItems: 'center', gap: 18 },
  markText: { fontFamily: Fonts.display, fontSize: 40, lineHeight: 50, letterSpacing: -0.5 },
  handle: { fontFamily: Fonts.bodySemiBold, fontSize: 30, lineHeight: 38 },

  head: { position: 'absolute', left: MARGIN, right: MARGIN },
  // fontSize and lineHeight come from titleSize(), which fits them to the text.
  title: { fontFamily: Fonts.display, letterSpacing: -4 },
  sub: { fontFamily: Fonts.bodySemiBold },
  // A TextInput brings its own padding and vertical centring; strip both so the editable headline
  // sits exactly where the rendered one does.
  titleInput: { padding: 0, margin: 0, textAlignVertical: 'top', includeFontPadding: false },

  galleryTitle: { color: '#FFFFFF' },
  gallerySub: { fontSize: 34, lineHeight: 42, color: '#9FE870', marginTop: 22, letterSpacing: 0.3 },
  galleryCover: { shadowColor: '#000000', shadowOpacity: 0.42, shadowRadius: 23, shadowOffset: { width: 0, height: 26 }, elevation: 18 },

  fanHead: { bottom: 96, alignItems: 'center' },
  fanTitle: { color: '#163300', textAlign: 'center' },
  fanSub: { fontSize: 34, lineHeight: 42, color: '#5E6B58', marginTop: 20, textAlign: 'center' },
  fanCover: { shadowColor: '#163300', shadowOpacity: 0.28, shadowRadius: 25, shadowOffset: { width: 0, height: 30 }, elevation: 20 },

  spotlightTitle: { color: '#163300' },
  spotlightSub: { fontSize: 32, lineHeight: 40, color: '#2C5612', marginTop: 16 },
  spotlightCover: { shadowColor: '#163300', shadowOpacity: 0.32, shadowRadius: 35, shadowOffset: { width: 0, height: 40 }, elevation: 24 },

  list: { position: 'absolute', left: 586, right: MARGIN, top: 420 },
  listNo: { fontFamily: Fonts.bodyBold, fontSize: 24, lineHeight: 30, letterSpacing: 3.4, color: '#2C5612' },
  listLead: { fontFamily: Fonts.display, fontSize: 50, lineHeight: 51, letterSpacing: -1, color: '#163300', marginTop: 14 },
  listLeadAuthor: { fontFamily: Fonts.bodySemiBold, fontSize: 28, lineHeight: 36, color: '#2C5612', marginTop: 12 },
  listRows: { marginTop: 44, borderTopWidth: 2, borderTopColor: 'rgba(22,51,0,0.18)' },
  listRow: { flexDirection: 'row', gap: 18, paddingVertical: 20, borderBottomWidth: 2, borderBottomColor: 'rgba(22,51,0,0.12)' },
  listIndex: { fontFamily: Fonts.bodyBold, fontSize: 22, lineHeight: 28, color: '#2C5612', width: 40, paddingTop: 5 },
  listText: { flex: 1, minWidth: 0 },
  listTitle: { fontFamily: Fonts.bodySemiBold, fontSize: 28, lineHeight: 34, color: '#163300' },
  listAuthor: { fontFamily: Fonts.body, fontSize: 22, lineHeight: 28, color: '#2C5612', marginTop: 3 },

  foot: {
    position: 'absolute',
    left: MARGIN,
    right: MARGIN,
    bottom: MARGIN,
    flexDirection: 'row',
    justifyContent: 'space-between'
  },
  footText: { fontFamily: Fonts.bodyBold, fontSize: 28, lineHeight: 36, color: '#163300' },

  cover: { position: 'absolute', overflow: 'hidden', backgroundColor: '#DDDDDD' },
  coverImage: { width: '100%', height: '100%' },
  coverBlank: { backgroundColor: '#2F3E2F', padding: '9%', justifyContent: 'flex-start' },
  coverBlankTitle: { fontFamily: Fonts.display, fontSize: 34, lineHeight: 37, color: '#F2EEDC' },
  coverBlankAuthor: { fontFamily: Fonts.bodySemiBold, fontSize: 20, lineHeight: 26, color: '#F2EEDC', opacity: 0.8, marginTop: 14 },
  coverEdge: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, borderWidth: 1, borderColor: 'rgba(0,0,0,0.06)' },
  // The design's ::after is a 3.5%-wide gradient down the spine edge; two hairlines read the same
  // at this size and need no gradient library.
  coverSheen: { position: 'absolute', left: 0, top: 0, bottom: 0, width: '1.2%', backgroundColor: 'rgba(255,255,255,0.12)' }
});
