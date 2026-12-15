import * as Clipboard from "expo-clipboard";
import { Directory, File, Paths } from "expo-file-system";
import { Platform, Share } from "react-native";

import { resolveAuthenticatedImageUri } from "./imageRetrieval";
import { videoExtension } from "../utils/listingVideo";

const PHOTO_EXTENSIONS = ["jpg", "jpeg", "png", "webp", "heic", "heif", "gif"];

export type PreparedShareFiles = { files: string[]; failedUris: string[] };

function shareExtension(uri: string, kind: "photo" | "video"): string {
  if (kind === "video") return videoExtension(uri);
  const extension = /\.([a-z0-9]+)$/i.exec(uri.split(/[?#]/)[0])?.[1]?.toLowerCase();
  return extension && PHOTO_EXTENSIONS.includes(extension) ? extension : "jpg";
}

/**
 * Put a listing's photos (or its video) in the cache as files other apps can read,
 * in the given order. Android can only share files from the cache, and takes each
 * file's type from its extension.
 *
 * The files stay after sharing, because the other app may still be reading them.
 * The next share clears them.
 */
export async function prepareShareFiles(uris: string[], kind: "photo" | "video"): Promise<PreparedShareFiles> {
  const directory = new Directory(Paths.cache, "listing-share");
  if (directory.exists) directory.delete();
  directory.create({ intermediates: true, idempotent: true });

  const batch = Date.now();
  const result: PreparedShareFiles = { files: [], failedUris: [] };
  for (const [index, uri] of uris.entries()) {
    const fileName = (source: string) => `listing-${batch}-${index + 1}.${shareExtension(source, kind)}`;
    try {
      if (/^https?:/i.test(uri)) {
        const resolved = await resolveAuthenticatedImageUri(uri);
        const file = new File(directory, fileName(resolved.uri));
        await File.downloadFileAsync(resolved.uri, file, { headers: resolved.headers, idempotent: true });
        result.files.push(file.uri);
      } else {
        const file = new File(directory, fileName(uri));
        await new File(uri).copy(file);
        result.files.push(file.uri);
      }
    } catch {
      result.failedUris.push(uri);
    }
  }
  return result;
}

export function unloadedPhotosMessage(failed: number, total: number): string {
  if (failed < total) return `${failed} of ${total} photos could not be loaded.`;
  return total === 1 ? "The photo could not be loaded." : "The photos could not be loaded.";
}

/**
 * Loaded on use, so a build without the native module (or web) fails here and not
 * when the screen loads. `require` rather than `import()`: Node 22 loads a dynamic
 * import through its ESM loader, which skips the tests' module stubs.
 */
async function openShareSheet(options: Record<string, unknown>): Promise<void> {
  const { default: NativeShare } = require("react-native-share") as typeof import("react-native-share");
  // Closing the sheet is not an error. The result is ignored because Android can
  // report "cancelled" after a successful share.
  await NativeShare.open({ ...options, failOnCancel: false });
}

/**
 * Share the listing text and photos together. Some apps drop the text when photos
 * come with it, so the text is copied first and can always be pasted.
 */
export async function openListingShare(listing: { title: string; text: string; files: string[] }): Promise<void> {
  const { title, text, files } = listing;
  await Clipboard.setStringAsync(text);
  if (Platform.OS === "web") {
    await Share.share({ message: text });
    return;
  }
  await openShareSheet({
    message: text,
    subject: title,
    // `urls` always means "several files" on Android, which some apps don't accept.
    ...(files.length === 1 ? { url: files[0] } : files.length > 1 ? { urls: files } : {}),
  });
}

/** The video goes on its own: sent with photos, fewer apps accept the share. */
export async function openVideoShare(file: string): Promise<void> {
  await openShareSheet({ url: file });
}
