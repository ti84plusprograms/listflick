import { File, Paths } from "expo-file-system";

import { imageUrl } from "./api";
import { resolveAuthenticatedImageUri } from "./imageRetrieval";
import { photoUploadSources } from "../utils/managePhotos";

function localFileExists(uri: string): boolean {
  if (!uri.startsWith("file://")) return true;
  try {
    return new File(uri).exists;
  } catch {
    return false;
  }
}

/**
 * Local file URIs for re-uploading a listing's photos. Server photos are downloaded
 * to the cache with the user's sign-in first: uploading a server link directly makes
 * iOS fetch it without sign-in and send the error response as the "photo".
 */
export async function uploadableImageUris(uris: string[], itemId: string, openedUris: string[]): Promise<string[]> {
  const sources = photoUploadSources(uris, openedUris, itemId, localFileExists);
  const result: string[] = [];
  for (const [index, source] of sources.entries()) {
    if ("uri" in source) {
      result.push(source.uri);
      continue;
    }
    const resolved = await resolveAuthenticatedImageUri(imageUrl(source.download));
    const file = new File(
      Paths.cache,
      `listflick-upload-${Date.now()}-${index}-${Math.random().toString(36).slice(2)}.jpg`,
    );
    await File.downloadFileAsync(resolved.uri, file, {
      headers: resolved.headers,
      idempotent: true,
    });
    result.push(file.uri);
  }
  return result;
}
