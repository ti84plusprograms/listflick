import {
  snapshotFromListing,
  snapshotsEqual,
  withMediaBaseline,
  type ListingSnapshot,
} from "../utils/inventorySyncState";

function equal<T>(actual: T, expected: T, message: string): void {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

const snap = snapshotFromListing({
  title: "Widget",
  description: "A fine widget.",
  category: "Electronics",
  condition: "good",
  activePrice: 50,
});
equal(snap.title, "Widget", "extracts title");
equal(snap.description, "A fine widget.", "extracts description");
equal(snap.category, "Electronics", "extracts category");
equal(snap.condition, "Good", "normalizes condition");
equal(snap.activePrice, 50, "extracts activePrice");

const snapTrimmed = snapshotFromListing({
  title: "  Widget  ",
  description: "  A fine widget.  ",
  category: " Electronics ",
  condition: " like new ",
  activePrice: 50,
});
equal(snapTrimmed.title, "Widget", "trims title");
equal(snapTrimmed.description, "A fine widget.", "trims description");
equal(snapTrimmed.category, "Electronics", "trims category");
equal(snapTrimmed.condition, "Like New", "normalizes and trims condition");

const snapUnknown = snapshotFromListing({
  title: "Widget",
  description: "Desc",
  category: "Cat",
  condition: "refurbished",
  activePrice: 10,
});
equal(snapUnknown.condition, "refurbished", "uses an unknown raw condition");

const a: ListingSnapshot = {
  title: "A",
  description: "D",
  category: "C",
  condition: "Good",
  activePrice: 10,
};
const b: ListingSnapshot = { ...a };
equal(snapshotsEqual(a, b), true, "identical snapshots are equal");
equal(snapshotsEqual(a, { ...b, title: "B" }), false, "detects a changed title");
equal(snapshotsEqual(a, { ...b, description: "X" }), false, "detects a changed description");
equal(snapshotsEqual(a, { ...b, category: "X" }), false, "detects a changed category");
equal(snapshotsEqual(a, { ...b, condition: "Fair" }), false, "detects a changed condition");
equal(snapshotsEqual(a, { ...b, activePrice: 99 }), false, "detects a changed price");

// Photo and video changes count as unsynced changes, so Sync Changes appears for them.
const base = {
  title: "Widget",
  description: "A fine widget.",
  category: "Electronics",
  condition: "good",
  activePrice: 50,
};
const withMedia = (imageUris: string[], video: { uri: string; videoId?: string } | null) =>
  snapshotFromListing({ ...base, imageUris, video });
const savedMedia = withMedia(["a.jpg", "b.jpg"], { uri: "/api/items/1/video/v1", videoId: "v1" });
equal(snapshotsEqual(savedMedia, withMedia(["a.jpg", "b.jpg"], { uri: "/api/items/1/video/v1", videoId: "v1" })), true, "same photos and video are not a change");
equal(snapshotsEqual(savedMedia, withMedia(["a.jpg", "b.jpg", "c.jpg"], { uri: "/api/items/1/video/v1", videoId: "v1" })), false, "an added photo is a change");
equal(snapshotsEqual(savedMedia, withMedia(["a.jpg"], { uri: "/api/items/1/video/v1", videoId: "v1" })), false, "a removed photo is a change");
equal(snapshotsEqual(savedMedia, withMedia(["b.jpg", "a.jpg"], { uri: "/api/items/1/video/v1", videoId: "v1" })), false, "reordered photos (a new cover) are a change");
equal(snapshotsEqual(savedMedia, withMedia(["a-edited.jpg", "b.jpg"], { uri: "/api/items/1/video/v1", videoId: "v1" })), false, "an edited photo is a change");
equal(snapshotsEqual(savedMedia, withMedia(["a.jpg", "b.jpg"], { uri: "/api/items/1/video/v2", videoId: "v2" })), false, "a replaced video is a change");
equal(snapshotsEqual(savedMedia, withMedia(["a.jpg", "b.jpg"], { uri: "file:///shrunk.mp4" })), false, "a new local video is a change");
equal(snapshotsEqual(savedMedia, withMedia(["a.jpg", "b.jpg"], null)), false, "a removed video is a change");
equal(
  snapshotsEqual(savedMedia, withMedia(["a.jpg", "b.jpg"], { uri: "https://signed.example/v1?token=new", videoId: "v1" })),
  true,
  "a refreshed link to the same saved video is not a change",
);

// Snapshots saved before media was tracked get the listing's current media as their baseline.
const legacy = snapshotFromListing(base);
equal(legacy.media, undefined, "a listing without media fields has no media fingerprint");
const upgraded = withMediaBaseline(legacy, savedMedia);
equal(snapshotsEqual(upgraded, savedMedia), true, "the upgraded snapshot matches the media it was loaded with");
equal(snapshotsEqual(upgraded, withMedia(["a.jpg", "b.jpg"], null)), false, "a media change after loading is still a change");
equal(withMediaBaseline(savedMedia, withMedia(["z.jpg"], null)).media, savedMedia.media, "a snapshot with media keeps its own");

// The Review screen re-checks for changes when the photos or video change.
const reviewSource = require("node:fs").readFileSync(require("node:path").resolve(__dirname, "../app/review.tsx"), "utf8") as string;
equal(reviewSource.includes("listing.activePrice, listing.imageUris, listing.video, inventoryStatus"), true, "dirty check watches photos and video");
equal(reviewSource.includes("withMediaBaseline(\n              storedItem.lastSyncedSnapshot"), true, "stored snapshots get a media baseline");

console.log("Inventory sync state tests passed.");
