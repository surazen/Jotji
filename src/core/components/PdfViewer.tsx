import React, { useEffect, useState } from 'react';
import { ActivityIndicator, BackHandler, StyleSheet, View } from 'react-native';
import Pdf from 'react-native-pdf';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@core/theme/useTheme';

import { Icon } from './Icon';
import { Portal } from './Overlay';
import { PressableScale } from './PressableScale';
import { AppText } from './Text';

type PdfViewerProps = {
  /** file:// URI of the PDF in the app sandbox. */
  uri: string | null;
  title?: string;
  visible: boolean;
  onClose: () => void;
  /** When set, a share button appears in the header (OS share sheet). */
  onShare?: () => void;
};

/**
 * Full-screen, in-app PDF viewer over a scrim (no RN Modal, no external app).
 * The document never leaves Jotji — important for the sensitive scans this
 * library holds (IDs, statements, …). Uses react-native-pdf (native renderer).
 */
export function PdfViewer({ uri, title, visible, onClose, onShare }: PdfViewerProps) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [page, setPage] = useState(1);
  const [pageCount, setPageCount] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (visible) {
      setPage(1);
      setPageCount(0);
      setFailed(false);
    }
  }, [visible, uri]);

  useEffect(() => {
    if (!visible) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => back.remove();
  }, [visible, onClose]);

  if (!visible || !uri) return null;

  return (
    <Portal>
      <View style={[styles.backdrop, { backgroundColor: theme.colors.scrim }]}>
        <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
          <PressableScale onPress={onClose} hitSlop={12} accessibilityLabel="Close preview">
            <View style={styles.iconChip}>
              <Icon name="x" size={22} color="onScrim" />
            </View>
          </PressableScale>
          {title ? (
            <AppText variant="titleSm" color="onScrim" numberOfLines={1} style={styles.title}>
              {title}
            </AppText>
          ) : (
            <View style={styles.title} />
          )}
          {onShare ? (
            <PressableScale onPress={onShare} hitSlop={12} accessibilityLabel="Share PDF">
              <View style={styles.iconChip}>
                <Icon name="share-2" size={20} color="onScrim" />
              </View>
            </PressableScale>
          ) : null}
          {pageCount > 0 ? (
            <AppText variant="labelMd" color="onScrim">
              {page} / {pageCount}
            </AppText>
          ) : (
            <View style={styles.counterSpacer} />
          )}
        </View>

        {failed ? (
          <View style={styles.center}>
            <Icon name="alert-triangle" size={32} color="onScrim" />
            <AppText variant="bodyLg" color="onScrim" style={styles.errorText}>
              This PDF couldn’t be displayed.
            </AppText>
          </View>
        ) : (
          <Pdf
            source={{ uri }}
            trustAllCerts={false}
            // Must be OPAQUE: with no background drawable (which is what
            // 'transparent' gives) the native PDFView paints its own WHITE
            // background, so a white scanned page — centred vertically when
            // shorter than the view — blends in and reads as blank space.
            style={[styles.pdf, { backgroundColor: theme.colors.scrim }]}
            onLoadComplete={(numberOfPages) => setPageCount(numberOfPages)}
            onPageChanged={(current) => setPage(current)}
            onError={() => setFailed(true)}
            renderActivityIndicator={() => <ActivityIndicator color={theme.colors.onScrim} />}
          />
        )}
      </View>
    </Portal>
  );
}

const styles = StyleSheet.create({
  backdrop: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  title: { flex: 1 },
  // A translucent dark disc keeps the header icons legible over any PDF page.
  iconChip: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(0,0,0,0.5)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  counterSpacer: { width: 1 },
  pdf: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  errorText: { textAlign: 'center' },
});
