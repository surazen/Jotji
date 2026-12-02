import * as Sharing from 'expo-sharing';

import { toast } from '@core/components/Toast';
import { runProtected } from '@core/security/appLockController';

type ShareFileOptions = {
  mimeType: string;
  /** Title of the Android share sheet. */
  dialogTitle: string;
  /** iOS uniform type identifier (ignored on Android). */
  UTI?: string;
  /** Toast shown if sharing fails. */
  errorMessage?: string;
};

/**
 * Hand one file to the OS share sheet (WhatsApp, Gmail, Drive, an AI app, …).
 * The file only leaves Jotji when the user picks a target. Wrapped in
 * `runProtected` so the app-lock gate doesn't fire on return from the share sheet.
 */
export async function shareFile(
  uri: string,
  { mimeType, dialogTitle, UTI, errorMessage = 'Could not share the file' }: ShareFileOptions,
): Promise<void> {
  try {
    if (!(await Sharing.isAvailableAsync())) {
      toast.error('Sharing is not available on this device');
      return;
    }
    await runProtected(() => Sharing.shareAsync(uri, { mimeType, dialogTitle, UTI }));
  } catch {
    toast.error(errorMessage);
  }
}
