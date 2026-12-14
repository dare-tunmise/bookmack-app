import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Drawer } from 'expo-router/drawer';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { api, type Schemas } from '@/api/client';
import { useSession } from '@/auth/session';
import { errorMessage, toApiError } from '@/api/errors';
import { useAppActions } from '@/components/app-actions';
import { AppBar } from '@/components/app-bar';
import { BookDetailsSheet } from '@/components/book-details-sheet';
import { Bookshelf } from '@/components/bookshelf';
import { Button } from '@/components/button';
import { Chip } from '@/components/chip';
import { EmptyState } from '@/components/empty-state';
import { usePendingRequests } from '@/components/pending-requests';
import { ShareSheet } from '@/components/share-sheet';
import { ReadingList } from '@/components/reading-list';
import { ReadingSheet } from '@/components/reading-sheet';
import { useSnackbar } from '@/components/snackbar';
import { Tabs } from '@/components/tabs';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Colors, Fonts, Radius, Spacing } from '@/constants/theme';

type Book = Schemas['Book'];
type ReadingBook = Schemas['ReadingBook'];
type BookRequest = Schemas['BookRequest'];
// 'background' reloads without a spinner, e.g. when returning after adding a book.
type LoadMode = 'initial' | 'refresh' | 'background' | 'more';

const PAGE_SIZE = 24;
const SEARCH_DEBOUNCE_MS = 300;

const LIBRARY_TABS = [
  { key: 'recent', label: 'Recent' },
  { key: 'all', label: 'My books' },
  { key: 'reading', label: 'Reading' },
  { key: 'lent', label: 'Lent out' }
] as const;

type LibraryTab = (typeof LIBRARY_TABS)[number]['key'];
// Every tab but Reading is a slice of the shelf, fetched from /books. Reading has its own
// endpoint, because a row there needs the note left last time and who is waiting, neither of
// which the book list carries.
type ShelfTab = Exclude<LibraryTab, 'reading'>;

const TAB_QUERIES = {
  recent: { sort: '-createdAt' },
  all: { sort: 'title' },
  lent: { sort: '-createdAt', status: 'Loaned' }
} as const satisfies Record<ShelfTab, { sort: string; status?: string }>;

export default function LibraryScreen() {
  const [tab, setTab] = useState<LibraryTab>('recent');
  // The sidebar's Library tree opens a tab by route param. Held as state and compared during
  // render — React's own "adjust state when a prop changes" pattern — rather than in an effect:
  // an effect would render the old tab first and then correct it, which is a visible flash of
  // the wrong shelf.
  const { tab: tabParam } = useLocalSearchParams<{ tab?: string }>();
  const [lastTabParam, setLastTabParam] = useState<string | undefined>(undefined);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [query, setQuery] = useState('');
  const [books, setBooks] = useState<Book[]>([]);
  const [readingRows, setReadingRows] = useState<ReadingBook[]>([]);
  // Who is waiting, fetched once for the whole tab rather than per card. ReadingBook carries a
  // count, which is enough to say "someone asked" but not enough to answer them: saying yes needs
  // the request's id and the borrower.
  const [pendingRequests, setPendingRequests] = useState<BookRequest[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState<LoadMode | null>('initial');
  const [error, setError] = useState<string | null>(null);
  const [selectedBook, setSelectedBook] = useState<Book | null>(null);
  // Adding a book and "what should I read?" both live in the bottom bar now, so this screen asks
  // for them rather than owning them.
  const { openAdd, libraryVersion } = useAppActions();
  const snackbar = useSnackbar();
  const { user } = useSession();
  // The drawer's request badge is counted locally, so answering a request here has to take it off
  // the badge as well — otherwise it keeps claiming someone is still waiting.
  const { decrement: decrementPending } = usePendingRequests();
  const [tags, setTags] = useState<{ name: string; count: number }[]>([]);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  // Set by tapping a theme on a book: the catalog's account of what it is about, filtered server
  // side. Unlike tags there is no list of them to browse — a theme arrives from a book you were
  // already looking at — so it appears as a single chip at the head of the bar until it is cleared.
  const [selectedTheme, setSelectedTheme] = useState<string | null>(null);
  // How many books share each theme. Keyed lowercase deliberately: the API matches themes ignoring
  // case, and the same theme can be capitalised on one book and not another, so a lookup by a book's
  // own spelling has to ignore case too or it would disagree with the filter it feeds.
  const [themeCounts, setThemeCounts] = useState<Map<string, number>>(new Map());
  const loadedOnce = useRef(false);
  // Responses from a previous tab or search are ignored once a newer request starts.
  const latestRequest = useRef(0);

  useEffect(() => {
    const timer = setTimeout(() => setQuery(searchText.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchText]);

  const load = useCallback(async (mode: LoadMode, cursor?: string) => {
    const requestId = ++latestRequest.current;
    const isCurrent = () => requestId === latestRequest.current;

    setLoading(mode);
    setError(null);
    try {
      if (tab === 'reading') {
        // Its own endpoint, unpaged and unfiltered: this is the handful of books on the go, and
        // each row needs the last entry and the waiting count alongside the book. The pending
        // requests come with it, in parallel, so a card can name whoever is waiting.
        const [reading, requests] = await Promise.all([
          api.GET('/books/reading'),
          api.GET('/requests', { params: { query: { status: 'pending', limit: 100 } } })
        ]);
        if (!isCurrent()) return;
        if (!reading.data) throw toApiError(reading.error);

        setReadingRows(reading.data.data);
        // A failure here costs the name on a card, not the list, so it is not worth failing over.
        setPendingRequests(requests.data?.data ?? []);
        setNextCursor(null);
        return;
      }

      const { data, error: apiError } = await api.GET('/books', {
        params: {
          query: {
            limit: PAGE_SIZE,
            cursor,
            q: query || undefined,
            tags: selectedTag ?? undefined,
            themes: selectedTheme ?? undefined,
            ...TAB_QUERIES[tab]
          }
        }
      });
      if (!isCurrent()) return;
      if (!data) throw toApiError(apiError);

      setBooks((current) => (mode === 'more' ? [...current, ...data.data] : data.data));
      setNextCursor(data.meta.nextCursor);
    } catch (err) {
      if (isCurrent()) setError(errorMessage(err));
    } finally {
      if (isCurrent()) setLoading(null);
    }
  }, [tab, query, selectedTag, selectedTheme]);

  // Load when the screen first appears; refresh quietly when it comes back into view or the
  // tab or search changes.
  useFocusEffect(
    useCallback(() => {
      load(loadedOnce.current ? 'background' : 'initial');
      loadedOnce.current = true;
    }, [load])
  );

  // Tags change as books are edited, so refresh the filter chips whenever the library comes into view.
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      api
        .GET('/books/facets')
        .then(({ data }) => {
          if (cancelled || !data) return;
          const available = data.data.tags;
          setTags([...available].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)));
          setThemeCounts(new Map(data.data.themes.map((theme) => [theme.name.toLowerCase(), theme.count])));
          // Drop a filter for a tag that no book has any more.
          setSelectedTag((current) => (current && !available.some((tag) => tag.name === current) ? null : current));
        })
        // The shelf still works without filter chips.
        .catch(() => {});
      return () => {
        cancelled = true;
      };
    }, [])
  );

  const chooseTag = (name: string) => {
    setSelectedTag((current) => (current === name ? null : name));
    setBooks([]);
    setNextCursor(null);
    setError(null);
    setLoading('initial');
  };

  // Tapping a theme on a book means "show me the rest of the shelf about this". It moves to the All
  // tab on the way: Recent and Lent out are slices, and /books/reading takes no theme filter at all,
  // so filtering from there would look live and do nothing.
  const filterByTheme = (theme: string) => {
    setSelectedBook(null);
    setSelectedTheme(theme);
    setSelectedTag(null);
    setTab('all');
    setBooks([]);
    setNextCursor(null);
    setError(null);
    setLoading('initial');
  };

  const clearTheme = () => {
    setSelectedTheme(null);
    setBooks([]);
    setNextCursor(null);
    setError(null);
    setLoading('initial');
  };

  const changeTab = (next: LibraryTab) => {
    if (next === tab) return;
    setTab(next);
    setBooks([]);
    setReadingRows([]);
    setNextCursor(null);
    setError(null);
    setLoading('initial');
  };

  const closeSearch = () => {
    setSearchOpen(false);
    setSearchText('');
  };

  const loadMore = () => {
    if (nextCursor && !loading && !error) load('more', nextCursor);
  };

  // The page is typed on the keypad and saved once. The sheet owns the save and the undo; this
  // screen only needs to know which book to open it for, and to reload when it changes.
  const [pageBook, setPageBook] = useState<Book | null>(null);

  // Choosing books for a poster. Null means not selecting at all — the mode only exists after a
  // long press, which is the gesture Android people already use for this everywhere else.
  const [picking, setPicking] = useState<Set<string> | null>(null);
  // The books a selection ended with, kept while the share sheet is open: `picking` is cleared
  // the moment Share is pressed so the selection bar goes away with it.
  const [sharing, setSharing] = useState<Book[] | null>(null);

  const togglePick = (book: Book) => {
    setPicking((current) => {
      const next = new Set(current ?? []);
      if (next.has(book.id)) next.delete(book.id);
      else next.add(book.id);
      return next;
    });
  };

  const startPicking = (book: Book) => setPicking(new Set([book.id]));

  if (tabParam !== lastTabParam) {
    setLastTabParam(tabParam);
    if (tabParam && tabParam !== tab && LIBRARY_TABS.some((entry) => entry.key === tabParam)) {
      changeTab(tabParam as LibraryTab);
    }
  }

  // The oldest pending request for a book, which is whoever has been waiting longest. /requests
  // comes back newest first, so the last match is the one to answer.
  const requestFor = (bookId: string) =>
    pendingRequests.filter((entry) => entry.book?.id === bookId).at(-1) ?? null;

  // Finishing a book is when it becomes free, and when someone waiting can finally be told. Say
  // yes, then go straight to lending it to them — approving is not the same as handing it over,
  // so the loan is still made when the book actually moves.
  const handOver = async (request: BookRequest) => {
    try {
      const { data, error: apiError } = await api.POST('/requests/{id}/decision', {
        params: { path: { id: request.id } },
        body: { approve: true }
      });
      if (!data) throw toApiError(apiError);

      // Only a request that was actually waiting comes off the badge.
      if (request.status === 'pending') decrementPending();
      setPendingRequests((current) => current.filter((entry) => entry.id !== request.id));
      snackbar.show(`${request.borrower?.name ?? 'They'} will hear that you said yes`);

      if (request.book) {
        router.push({
          pathname: '/lend',
          params: {
            bookId: request.book.id,
            ...(request.borrower ? { borrowerId: request.borrower.id } : {})
          }
        });
      }
    } catch (err) {
      snackbar.show(errorMessage(err));
    }
  };

  // Starting a book from the bar happens while this screen is already on top, so there is no
  // focus change to hang a reload on. The version is what says something changed.
  const handledVersion = useRef(0);
  useEffect(() => {
    if (libraryVersion === handledVersion.current) return;
    handledVersion.current = libraryVersion;
    load('background');
  }, [libraryVersion, load]);

  const emptyShelf = error ? (
    <LoadError message={error} onRetry={() => load('initial')} />
  ) : selectedTheme ? (
    <EmptyState
      seed="no-theme-matches"
      title="Nothing else about this"
      message={`No other book on your shelf is about "${selectedTheme}".`}
    />
  ) : selectedTag ? (
    <EmptyState
      seed="no-tag-matches"
      title="No books with this tag"
      message={`No books in this list are tagged "${selectedTag}".`}
    />
  ) : query ? (
    <EmptyState seed="no-matches" title="No matches" message={`No books match "${query}".`} />
  ) : tab === 'lent' ? (
    <EmptyState seed="nothing-lent" title="Nothing lent out" message="Books you lend to someone show up here." />
  ) : tab === 'reading' ? (
    <EmptyState
      seed="nothing-reading"
      title="Nothing on the go"
      message="Start a book and it turns up here, with the page you're on."
    />
  ) : (
    <EmptyState
      seed="empty-library"
      title="Your library is empty"
      message="Scan a barcode or snap a cover to add your first book"
      action={{ label: 'Add a book', onPress: openAdd }}
      // Nobody scans three hundred barcodes to try something. If they already have a library
      // somewhere else, this is the moment to say so.
      secondary={{ label: 'Import from Goodreads', onPress: () => router.push('/import-goodreads') }}
    />
  );

  return (
    <ThemedView style={styles.container}>
      <Drawer.Screen
        options={{
          header: ({ options, navigation }) =>
            // Selecting takes over the bar, the way it does in a gallery: a count, and a way out.
            picking ? (
              <AppBar
                title={`${picking.size} selected`}
                left={{ icon: 'close', label: 'Stop selecting', onPress: () => setPicking(null) }}
              />
            ) : searchOpen ? (
              <AppBar
                left={{ icon: 'arrowLeft', label: 'Close search', onPress: closeSearch }}
                right={[
                  {
                    icon: 'close',
                    label: searchText ? 'Clear search' : 'Close search',
                    onPress: () => (searchText ? setSearchText('') : closeSearch())
                  }
                ]}>
                <TextInput
                  autoFocus
                  value={searchText}
                  onChangeText={setSearchText}
                  placeholder="Search your books"
                  placeholderTextColor={Colors.textSecondary}
                  accessibilityLabel="Search your books"
                  returnKeyType="search"
                  autoCorrect={false}
                  selectionColor={Colors.brand}
                  cursorColor={Colors.brand}
                  style={styles.searchInput}
                />
              </AppBar>
            ) : (
              <AppBar
                title={options.title}
                left={{ icon: 'menu', label: 'Open menu', onPress: () => navigation.openDrawer() }}
                right={[
                  // "What should I read?" moved to the bottom bar, where it is reachable from
                  // every section instead of only from the shelf.
                  { icon: 'search', label: 'Search your books', onPress: () => setSearchOpen(true) }
                ]}
              />
            )
        }}
      />

      <Tabs tabs={LIBRARY_TABS} value={tab} onChange={changeTab} />

      {/* Hidden on the Reading tab: /books/reading takes neither filter, so the chips would look
          live and do nothing.

          The condition includes selectedTheme deliberately. A shelf with no tags at all would
          otherwise render no bar, and a theme filter would then be applied with nothing on screen
          saying so and no way to clear it. */}
      {(tags.length > 0 || selectedTheme) && tab !== 'reading' ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.tagBar}
          contentContainerStyle={styles.tagBarContent}>
          {/* First, and removable: it is the filter you arrived with rather than one of a set you
              can browse, so it reads as a thing to dismiss. */}
          {selectedTheme ? (
            <Chip label={selectedTheme} selected leadingIcon="tag" onRemove={clearTheme} />
          ) : null}
          {tags.map((tag) => (
            <Chip
              key={tag.name}
              label={tag.name}
              selected={tag.name === selectedTag}
              leadingIcon="tag"
              onPress={() => chooseTag(tag.name)}
            />
          ))}
        </ScrollView>
      ) : null}

      {tab === 'reading' ? (
        <ReadingList
          // The endpoint takes no search term, so the box filters the list it already has. It is
          // a handful of books, and a search control that quietly does nothing is worse.
          rows={
            query
              ? readingRows.filter((row) =>
                `${row.book.title} ${row.book.author}`.toLowerCase().includes(query.toLowerCase()))
              : readingRows
          }
          requestFor={requestFor}
          onPressBook={setSelectedBook}
          onUpdatePage={setPageBook}
          onHandOver={handOver}
          refreshing={loading === 'refresh'}
          onRefresh={() => load('refresh')}
          // Same trap as the shelf below: without this the first load shows "nothing on the go"
          // until the response lands.
          empty={readingRows.length === 0 && loading !== null ? null : emptyShelf}
          bottomInset={Spacing.four}
        />
      ) : (
      <Bookshelf
        books={books}
        selected={picking}
        onLongPressBook={startPicking}
        onPressBook={picking ? togglePick : setSelectedBook}
        refreshing={loading === 'refresh'}
        onRefresh={() => load('refresh')}
        onEndReached={loadMore}
        // Not `loading === 'initial'`: switching tabs re-fires the focus effect, which loads in
        // 'background' mode and overwrites the 'initial' that changeTab just set. The shelf then
        // had no books and no initial load, so it showed "your library is empty" until the
        // response arrived. What matters is simply that there is nothing to show yet and
        // something is in flight.
        loading={books.length === 0 && loading !== null}
        empty={emptyShelf}
        footer={
          loading === 'more' ? (
            <ActivityIndicator color={Colors.brand} style={styles.footer} />
          ) : error && books.length > 0 ? (
            <LoadError message={error} onRetry={loadMore} />
          ) : null
        }
        // The bar takes its own strip of the screen, so the shelf only needs breathing room.
        bottomInset={Spacing.four}
      />
      )}

      {picking ? (
        <View style={styles.pickBar}>
          <Button
            title={picking.size < 2 ? 'Pick at least two books' : `Share ${picking.size} books`}
            disabled={picking.size < 2}
            onPress={() => {
              // The books themselves rather than their ids: the sheet draws them, and the old
              // poster screen's round trip through the route only existed to fetch them again.
              setSharing(books.filter((book) => picking.has(book.id)));
              setPicking(null);
            }}
          />
        </View>
      ) : null}

      <BookDetailsSheet
        book={selectedBook}
        onClose={() => setSelectedBook(null)}
        onChanged={(book) => {
          setSelectedBook(book);
          load('background');
        }}
        onDeleted={() => {
          setSelectedBook(null);
          load('background');
        }}
        onFilterByTheme={filterByTheme}
        countForTheme={(theme) => themeCounts.get(theme.toLowerCase()) ?? 0}
        // Tapping "more like this" swaps the sheet to that book rather than closing it: the
        // keyed remount inside starts it fresh, and the back gesture still closes the sheet.
        onOpenBook={setSelectedBook}
      />

      {/* One tap from a Reading card to the keypad, without going through the book first. */}
      {pageBook ? (
        <ReadingSheet
          visible
          book={pageBook}
          onClose={() => setPageBook(null)}
          onChanged={(book) => {
            setPageBook(book);
            load('background');
          }}
          onEditBook={() => {
            setPageBook(null);
            router.push({ pathname: '/edit-book', params: { id: pageBook.id } });
          }}
        />
      ) : null}

      {/* The only way to a card. Picking books is what makes one, so the gesture that picks them
          is the gesture that offers it — the title is pre-filled and editable in the sheet. */}
      {sharing ? (
        <ShareSheet
          visible
          onClose={() => setSharing(null)}
          data={{
            books: sharing,
            count: sharing.length,
            pages: sharing.reduce((total, book) => total + (book.pageCount ?? 0), 0)
          }}
          handle="bookmack.com"
          heading={`Share ${sharing.length} books`}
          title={`${(user?.name ?? '').trim().split(/\s+/)[0] || 'My'}\u2019s picks`}
        />
      ) : null}
    </ThemedView>
  );
}

function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <View style={styles.message}>
      <ThemedText type="small" themeColor="textSecondary" style={styles.messageText}>
        {message}
      </ThemedText>
      <Button title="Try again" variant="secondary" onPress={onRetry} />
    </View>
  );
}

const styles = StyleSheet.create({
  // Sits over the bottom bar while choosing, so the action is where the thumb already is.
  pickBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    padding: Spacing.three,
    backgroundColor: Colors.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: Colors.border
  },
  container: {
    flex: 1
  },
  tagBar: {
    flexGrow: 0
  },
  tagBarContent: {
    gap: 8,
    paddingHorizontal: Spacing.three,
    paddingTop: 12
  },
  searchInput: {
    flex: 1,
    height: 44,
    borderRadius: Radius.pill,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: Colors.surface,
    paddingHorizontal: 16,
    color: Colors.text,
    fontFamily: Fonts.body,
    fontSize: 15
  },
  message: {
    alignItems: 'center',
    gap: Spacing.three
  },
  messageText: {
    textAlign: 'center'
  },
  footer: {
    paddingVertical: Spacing.three
  }
});
