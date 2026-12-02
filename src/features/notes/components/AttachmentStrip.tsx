import React, { useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Icon } from '@core/components/Icon';
import { ImageViewer } from '@core/components/ImageViewer';
import { PdfViewer } from '@core/components/PdfViewer';
import { AppText } from '@core/components/Text';
import { useTheme } from '@core/theme/useTheme';
import { fileLabelFromMime, mediaKindFromMime } from '@core/utils/files';
import type { Attachment } from '@core/db/types';
import { shareFile } from '@core/utils/shareFile';
import { sharePdf } from '@features/scanner/scanActions';

import { openFile } from '../utils/openFile';

const PDF_MIME = 'application/pdf';

type Props = {
  attachments: Attachment[];
  /** When omitted, the strip is view-only (no remove button). */
  onRemove?: (id: string) => void;
};

/**
 * Horizontal strip of a note's attachments. Images show as thumbnails (tap for a
 * full-screen, swipeable viewer); PDFs open in the in-app PdfViewer (stays inside
 * Jotji); other docs (XLS/DOC) show as file tiles that open in a system viewer.
 */
export function AttachmentStrip({ attachments, onRemove }: Props) {
  const theme = useTheme();
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [pdfUri, setPdfUri] = useState<string | null>(null);

  if (attachments.length === 0) return null;

  // Image attachments and a map from attachment id -> index within that list,
  // so tapping an image opens the viewer at the right page.
  const images: Attachment[] = [];
  const imageIndexById = new Map<string, number>();
  for (const a of attachments) {
    if (mediaKindFromMime(a.mime) === 'image') {
      imageIndexById.set(a.id, images.length);
      images.push(a);
    }
  }
  const imageUris = images.map((a) => a.localUri);

  const shareImage = (i: number) => {
    const img = images[i];
    if (img) void shareFile(img.localUri, { mimeType: img.mime, dialogTitle: 'Share image' });
  };

  return (
    <>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
        {attachments.map((a) => {
          const isImage = mediaKindFromMime(a.mime) === 'image';
          return (
            <View key={a.id} style={[styles.tile, { borderRadius: theme.radius.md }]}>
              {isImage ? (
                <Pressable onPress={() => setViewerIndex(imageIndexById.get(a.id) ?? 0)} style={styles.fill}>
                  <Image source={{ uri: a.localUri }} style={styles.thumb} resizeMode="cover" />
                </Pressable>
              ) : (
                <Pressable
                  onPress={() =>
                    a.mime === PDF_MIME ? setPdfUri(a.localUri) : openFile(a.localUri, a.mime)
                  }
                  style={[styles.fileTile, { backgroundColor: theme.colors.surfaceContainerHigh }]}
                >
                  <Icon name="file-text" size={22} color="onSurfaceVariant" />
                  <AppText variant="labelMd" color="onSurfaceVariant">
                    {fileLabelFromMime(a.mime)}
                  </AppText>
                </Pressable>
              )}
              {onRemove ? (
                <Pressable
                  onPress={() => onRemove(a.id)}
                  hitSlop={8}
                  style={[
                    styles.remove,
                    {
                      backgroundColor: theme.colors.onSurface,
                      borderColor: theme.colors.surface,
                      shadowColor: theme.colors.shadow,
                    },
                  ]}
                >
                  <Icon name="x" size={16} color="surface" />
                </Pressable>
              ) : null}
            </View>
          );
        })}
      </ScrollView>

      <ImageViewer
        images={imageUris}
        initialIndex={viewerIndex ?? 0}
        visible={viewerIndex !== null}
        onClose={() => setViewerIndex(null)}
        onShare={shareImage}
      />

      <PdfViewer
        visible={pdfUri !== null}
        uri={pdfUri}
        title="PDF"
        onClose={() => setPdfUri(null)}
        onShare={pdfUri ? () => void sharePdf(pdfUri) : undefined}
      />
    </>
  );
}

const styles = StyleSheet.create({
  row: { gap: 10, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 4 },
  tile: { overflow: 'hidden', width: 88, height: 88 },
  fill: { width: '100%', height: '100%' },
  thumb: { width: '100%', height: '100%' },
  fileTile: { width: '100%', height: '100%', alignItems: 'center', justifyContent: 'center', gap: 6 },
  remove: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    // A surface-coloured halo ring + elevation lift the chip off busy photo
    // thumbnails; the onSurface/surface fill guarantees contrast in both themes.
    borderWidth: 1.5,
    elevation: 3,
    shadowOpacity: 0.3,
    shadowRadius: 2,
    shadowOffset: { width: 0, height: 1 },
  },
});
