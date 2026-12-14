import { File } from "expo-file-system";
import { Video } from "react-native-compressor";

import type { ListingVideo } from "../types/listing";
import { NOTION_VIDEO_TARGET_BYTES, videoMimeType, videoShrinkPlan } from "../utils/listingVideo";

export function localFileSize(uri: string): number | undefined {
  try {
    const size = new File(uri).size;
    return typeof size === "number" && size > 0 ? size : undefined;
  } catch {
    return undefined;
  }
}

async function compressWith(video: ListingVideo, plan: { bitrate: number; maxSize: number }): Promise<ListingVideo> {
  const uri = await Video.compress(video.uri, {
    compressionMethod: "manual",
    bitrate: plan.bitrate,
    maxSize: plan.maxSize,
    minimumFileSizeForCompress: 0,
    // Drops the clip's GPS location and other capture metadata.
    preserveMetadata: false,
  });
  const fileUri = uri.startsWith("file://") ? uri : `file://${uri}`;
  return {
    ...video,
    uri: fileUri,
    mimeType: videoMimeType(fileUri),
    sizeBytes: localFileSize(fileUri),
  };
}

/**
 * Re-encode a local video so it fits Notion's per-file upload limit (5 MB on free
 * workspaces), using the phone's hardware encoder. Clips already small enough are
 * returned as they are. If compression fails, the original is returned: the video
 * still works in the app, only the Notion copy is skipped.
 */
export async function shrinkVideoForNotion(video: ListingVideo): Promise<ListingVideo> {
  const plan = videoShrinkPlan(video.durationSeconds, video.sizeBytes);
  if (!plan) return video;
  try {
    const first = await compressWith(video, plan);
    if (first.sizeBytes === undefined || first.sizeBytes <= NOTION_VIDEO_TARGET_BYTES) return first;
    const retryPlan = videoShrinkPlan(video.durationSeconds, first.sizeBytes, 2);
    if (!retryPlan) return first;
    const second = await compressWith(video, retryPlan);
    return (second.sizeBytes ?? Infinity) < first.sizeBytes ? second : first;
  } catch (error) {
    console.warn("Video compression failed; keeping the original video", error);
    return video;
  }
}
