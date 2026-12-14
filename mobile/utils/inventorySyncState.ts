import { normalizeListingCondition } from "./descriptionFormatter";

/**
 * A snapshot of the 5 key listing fields, plus the photos and video, used to detect
 * whether an already-synced listing has been edited locally.
 */
export interface ListingSnapshot {
  title: string;
  description: string;
  category: string;
  condition: string;
  activePrice: number;
  /** Photo order and video identity; missing in snapshots saved before media was tracked. */
  media?: string;
}

/**
 * Identity of the listing's media: the photos in order (the first is the cover) and the
 * video. A saved video is identified by its id, since its playback link changes.
 */
export function mediaFingerprint(
  imageUris: string[] | null | undefined,
  video: { uri: string; videoId?: string } | null | undefined,
): string {
  return JSON.stringify({ photos: imageUris ?? [], video: video ? video.videoId ?? video.uri : null });
}

/**
 * Creates a normalized snapshot from a listing-like object.
 * Strings are trimmed and condition is run through normalizeListingCondition
 * to avoid false positives from casing or whitespace mismatches.
 */
export function snapshotFromListing(listing: {
  title: string;
  description: string;
  category: string;
  condition: string;
  activePrice: number;
  imageUris?: string[] | null;
  video?: { uri: string; videoId?: string } | null;
}): ListingSnapshot {
  const hasMedia = listing.imageUris !== undefined || listing.video !== undefined;
  return {
    title: listing.title.trim(),
    description: listing.description.trim(),
    category: listing.category.trim(),
    condition: (normalizeListingCondition(listing.condition) || listing.condition).trim(),
    activePrice: listing.activePrice,
    ...(hasMedia ? { media: mediaFingerprint(listing.imageUris, listing.video) } : {}),
  };
}

/** A snapshot saved before media was tracked takes the loaded listing's media as its baseline. */
export function withMediaBaseline(saved: ListingSnapshot, loaded: ListingSnapshot): ListingSnapshot {
  return saved.media !== undefined ? saved : { ...saved, media: loaded.media };
}

/**
 * Returns true if two snapshots represent the same listing data.
 */
export function snapshotsEqual(a: ListingSnapshot, b: ListingSnapshot): boolean {
  return (
    a.title === b.title &&
    a.description === b.description &&
    a.category === b.category &&
    a.condition === b.condition &&
    a.activePrice === b.activePrice &&
    (a.media === undefined || b.media === undefined || a.media === b.media)
  );
}

export type InventorySyncState = "unsaved" | "saved" | "dirty";
