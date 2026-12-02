/**
 * Post-scan actions for a standalone scan (launched from the home FAB, not from
 * a note). Both consume the same cache PDF that {@link scanDocument} produces.
 * "Attach to a note" lives with the caller instead — it needs navigation.
 */
import { File, Paths } from 'expo-file-system';
import {
  getContentUriAsync,
  readAsStringAsync,
  StorageAccessFramework as SAF,
} from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';
import { toast } from '@core/components/Toast';
import { runProtected } from '@core/security/appLockController';
import { shareFile } from '@core/utils/shareFile';

const PDF_MIME = 'application/pdf';

/**
 * Menu hint for the "save to device" actions: Jotji holds no storage permission,
 * so Android's folder picker (SAF) appears on every save. "A copy" also signals
 * that the scan itself stays in Scanned files as a PDF (a JPG export isn't kept).
 */
export const SAVE_TO_DEVICE_HINT = 'Saves a copy to a folder you choose';

/**
 * Fallback preview: open the PDF in the device's default reader via an Android
 * VIEW intent. Used only if the in-app {@link PdfViewer} is unavailable. Hands a
 * temporary content:// grant to the external app; if none can open PDFs we tell
 * the user to install one.
 */
export async function openPdfExternal(uri: string): Promise<void> {
  try {
    const contentUri = await getContentUriAsync(uri);
    await runProtected(() =>
      IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
        data: contentUri,
        flags: 1, // FLAG_GRANT_READ_URI_PERMISSION
        type: PDF_MIME,
      }),
    );
  } catch {
    toast.error('No PDF reader found. Install one to preview.');
  }
}

/**
 * A share sheet sends the file under its on-disk name, which is the opaque
 * `<id>.pdf` we store scans as. When the user has given the scan a friendly
 * name, copy it into the cache under `<name>.pdf` first so the recipient sees
 * that name. Falls back to the original file if the copy fails. The cache copy
 * is short-lived and cleaned up by the OS.
 */
function scanShareUri(uri: string, displayName?: string): string {
  if (!displayName) return uri;
  const base = displayName.replace(/\.pdf$/i, '').replace(/[/\\:*?"<>|]+/g, '_').trim();
  if (!base) return uri;
  try {
    const dest = new File(Paths.cache, `${base}.pdf`);
    if (dest.exists) dest.delete();
    new File(uri).copySync(dest);
    return dest.uri;
  } catch {
    return uri;
  }
}

/** Share the scanned PDF via the OS share sheet (WhatsApp, Gmail, Drive, …). */
export async function sharePdf(uri: string, displayName?: string): Promise<void> {
  return shareScan(uri, 'Share scan', displayName);
}

/**
 * Hand the PDF to whatever AI app the user picks from the share sheet (Claude,
 * Gemini, …) so they can OCR / summarize / extract from it. Same mechanism as
 * {@link sharePdf} — the file itself is sent (a share intent can't carry a text
 * prompt with it, so the user asks their question in the AI app). Only the one
 * document the user chose ever leaves the device, and only when they pick a target.
 */
export async function sharePdfToAi(uri: string, displayName?: string): Promise<void> {
  return shareScan(uri, 'Ask AI about this PDF', displayName);
}

function shareScan(uri: string, dialogTitle: string, displayName?: string): Promise<void> {
  return shareFile(scanShareUri(uri, displayName), {
    mimeType: PDF_MIME,
    dialogTitle,
    UTI: 'com.adobe.pdf',
    errorMessage: 'Could not share the scan',
  });
}

/**
 * Save the scanned PDF to a user-picked folder via the Storage Access Framework.
 * This is a deliberate export out of the app sandbox (the file leaves Jotji's
 * encrypted store), so we let the user choose exactly where it lands.
 */
export async function savePdfToDevice(
  uri: string,
  fileName = `Scan-${Date.now()}`,
): Promise<void> {
  try {
    const perm = await runProtected(() => SAF.requestDirectoryPermissionsAsync());
    if (!perm.granted) return; // user dismissed the folder picker
    const base64 = await readAsStringAsync(uri, { encoding: 'base64' });
    const destUri = await SAF.createFileAsync(perm.directoryUri, fileName, PDF_MIME);
    await SAF.writeAsStringAsync(destUri, base64, { encoding: 'base64' });
    toast.success('Scan saved to device');
  } catch {
    toast.error('Could not save the scan');
  }
}

const JPEG_MIME = 'image/jpeg';

/** expo-file-system reads only file:// URIs; normalise a bare path if we get one. */
function toFileUri(uri: string): string {
  return uri.startsWith('file://') || uri.startsWith('content://') ? uri : `file://${uri}`;
}

/**
 * Save the scan's page images as JPGs to a user-picked folder (SAF). One folder
 * pick covers every page: a multi-page scan writes `<name>-1.jpg`, `<name>-2.jpg`,
 * … while a single page writes `<name>.jpg`. Like {@link savePdfToDevice} this is
 * a deliberate export out of the app sandbox. The page images come straight from
 * the scanner, so this is only offered in the post-scan flow (not the library).
 */
export async function saveImagesToDevice(
  uris: string[],
  baseName = `Scan-${Date.now()}`,
): Promise<void> {
  if (uris.length === 0) return;
  try {
    const perm = await runProtected(() => SAF.requestDirectoryPermissionsAsync());
    if (!perm.granted) return; // user dismissed the folder picker
    const multi = uris.length > 1;
    for (let i = 0; i < uris.length; i++) {
      const base64 = await readAsStringAsync(toFileUri(uris[i]), { encoding: 'base64' });
      const name = multi ? `${baseName}-${i + 1}` : baseName;
      const destUri = await SAF.createFileAsync(perm.directoryUri, name, JPEG_MIME);
      await SAF.writeAsStringAsync(destUri, base64, { encoding: 'base64' });
    }
    toast.success(multi ? `Saved ${uris.length} images to device` : 'Image saved to device');
  } catch {
    toast.error('Could not save the images');
  }
}
