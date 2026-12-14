import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { api, type Schemas } from '@/api/client';
import { errorMessage, toApiError } from '@/api/errors';
import { Button } from '@/components/button';
import { Icon } from '@/components/icon';
import { FieldError } from '@/components/text-field';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Colors, Fonts, Radius, Spacing } from '@/constants/theme';

type Preview = Schemas['GoodreadsPreview'];

// Bringing a library over from Goodreads.
//
// The reason this screen exists: the only way onto a shelf used to be scanning each book, and
// nobody scans three hundred barcodes to try something. A Goodreads export is the file people
// switching already have.
//
// Three steps, and the middle one is the point. The file is read, then *previewed* — how many
// are new, how many are already here, how many fit the plan — before anything is written. A free
// reader with three hundred books sees what will happen instead of meeting a limit as an error.
export default function ImportGoodreadsScreen() {
  const [busy, setBusy] = useState<'reading' | 'importing' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [csv, setCsv] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [done, setDone] = useState<Schemas['GoodreadsImport'] | null>(null);

  const choose = async () => {
    setError(null);
    const picked = await DocumentPicker.getDocumentAsync({
      // Android reports a CSV as any of these depending on where it came from, and a file picked
      // from Gmail often arrives as octet-stream. Narrowing further rejects valid exports.
      type: ['text/csv', 'text/comma-separated-values', 'application/csv', 'text/plain', 'application/octet-stream'],
      copyToCacheDirectory: true
    });
    if (picked.canceled || !picked.assets?.length) return;

    const asset = picked.assets[0];
    setBusy('reading');
    try {
      const text = await FileSystem.readAsStringAsync(asset.uri);
      const { data, error: apiError } = await api.POST('/books/import/goodreads/preview', {
        body: { csv: text }
      });
      if (!data) throw toApiError(apiError);
      setCsv(text);
      setFileName(asset.name ?? 'export.csv');
      setPreview(data.data);
    } catch (err) {
      setError(errorMessage(err));
      setCsv(null);
      setPreview(null);
    } finally {
      setBusy(null);
    }
  };

  const run = async () => {
    if (!csv) return;
    setBusy('importing');
    setError(null);
    try {
      const { data, error: apiError } = await api.POST('/books/import/goodreads', { body: { csv } });
      if (!data) throw toApiError(apiError);
      setDone(data.data);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  if (done) {
    return (
      <ThemedView style={styles.flex}>
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.doneMark}>
            <Icon name="check" color={Colors.text} size={28} />
          </View>
          <ThemedText style={styles.headline}>
            {done.imported === 1 ? '1 book added' : `${done.imported} books added`}
          </ThemedText>
          <View style={styles.card}>
            <Row label="Already on your shelf" value={String(done.alreadyOnShelf)} />
            {done.notImported > 0 ? (
              <Row
                label={`Not added — ${done.plan === 'free' ? 'your plan is full' : 'no room'}`}
                value={String(done.notImported)}
              />
            ) : null}
            {done.limit !== null ? <Row label="Books used" value={`${done.used} of ${done.limit}`} /> : null}
          </View>
          {done.notImported > 0 ? (
            <ThemedText style={styles.note}>
              {`The first ${done.imported} books in your export were added. Premium removes the limit, and the rest of the file is still on your device — import it again after upgrading.`}
            </ThemedText>
          ) : null}
          <Button title="See your library" onPress={() => router.replace('/')} style={styles.action} />
        </ScrollView>
      </ThemedView>
    );
  }

  return (
    <ThemedView style={styles.flex}>
      <ScrollView contentContainerStyle={styles.content}>
        <ThemedText style={styles.headline}>Bring your library from Goodreads</ThemedText>
        <ThemedText style={styles.body}>
          On Goodreads, open <ThemedText style={styles.strong}>My Books</ThemedText>, then{' '}
          <ThemedText style={styles.strong}>Import and export</ThemedText>, then{' '}
          <ThemedText style={styles.strong}>Export Library</ThemedText>. Goodreads emails you a CSV file. Save
          it to this phone and choose it below.
        </ThemedText>

        {error ? <FieldError message={error} /> : null}

        {preview ? (
          <>
            <View style={styles.file}>
              <Icon name="check" color={Colors.brand} size={18} />
              <ThemedText numberOfLines={1} style={styles.fileName}>
                {fileName}
              </ThemedText>
            </View>

            <View style={styles.card}>
              <Row label="Books in the file" value={String(preview.total)} />
              <Row label="New to your shelf" value={String(preview.newBooks)} />
              <Row label="Already here" value={String(preview.alreadyOnShelf)} />
              {preview.overLimit > 0 ? (
                <Row label="Won’t fit your plan" value={String(preview.overLimit)} warn />
              ) : null}
              {preview.skipped.length > 0 ? (
                <Row label="Rows we couldn’t read" value={String(preview.skipped.length)} warn />
              ) : null}
            </View>

            {preview.overLimit > 0 ? (
              <ThemedText style={styles.note}>
                {`Your plan holds ${preview.limit} books and ${preview.used} are in use. The first ${preview.fits} of the new ones will be added; the rest need Premium.`}
              </ThemedText>
            ) : null}

            <Button
              title={preview.fits === 0 ? 'Nothing to add' : `Add ${preview.fits} ${preview.fits === 1 ? 'book' : 'books'}`}
              disabled={preview.fits === 0 || busy !== null}
              onPress={run}
              style={styles.action}
            />
            <Pressable accessibilityRole="button" onPress={choose} style={styles.again}>
              <ThemedText style={styles.link}>Choose a different file</ThemedText>
            </Pressable>
          </>
        ) : (
          <Button
            title={busy === 'reading' ? 'Reading…' : 'Choose your Goodreads file'}
            disabled={busy !== null}
            onPress={choose}
            style={styles.action}
          />
        )}

        {busy === 'importing' ? (
          <View style={styles.working}>
            <ActivityIndicator color={Colors.brand} />
            <ThemedText style={styles.body}>Adding your books…</ThemedText>
          </View>
        ) : null}
      </ScrollView>
    </ThemedView>
  );
}

function Row({ label, value, warn = false }: { label: string; value: string; warn?: boolean }) {
  return (
    <View style={styles.row}>
      <ThemedText style={styles.rowLabel}>{label}</ThemedText>
      <ThemedText style={[styles.rowValue, warn && styles.rowWarn]}>{value}</ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: Spacing.three + 4, paddingBottom: 96, gap: Spacing.three },
  headline: { fontFamily: Fonts.display, fontSize: 28, lineHeight: 34, letterSpacing: -0.5, color: Colors.text },
  body: { fontFamily: Fonts.body, fontSize: 15.5, lineHeight: 23, color: Colors.textSecondary },
  strong: { fontFamily: Fonts.bodyBold, color: Colors.text },
  note: { fontFamily: Fonts.body, fontSize: 14, lineHeight: 21, color: Colors.textSecondary },
  link: { fontFamily: Fonts.bodyBold, fontSize: 14.5, color: Colors.brand },

  file: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  fileName: { flex: 1, fontFamily: Fonts.bodySemiBold, fontSize: 14.5, color: Colors.text },

  card: {
    padding: Spacing.three,
    borderRadius: Radius.card,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: Colors.surface
  },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 9, gap: Spacing.three },
  rowLabel: { flex: 1, fontFamily: Fonts.body, fontSize: 14.5, color: Colors.textSecondary },
  rowValue: { fontFamily: Fonts.bodyBold, fontSize: 16, color: Colors.text },
  rowWarn: { color: Colors.danger },

  action: { marginTop: Spacing.one },
  again: { alignSelf: 'center', paddingVertical: Spacing.two },
  working: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  doneMark: {
    width: 56,
    height: 56,
    borderRadius: Radius.pill,
    backgroundColor: Colors.brandTint,
    alignItems: 'center',
    justifyContent: 'center'
  }
});
