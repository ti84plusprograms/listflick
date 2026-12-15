(globalThis as any).__DEV__ = false;

import Module from "node:module";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const events: string[] = [];
const downloads: { url: string; dest: string; headers?: Record<string, string> }[] = [];
const copies: { from: string; to: string }[] = [];
const opened: Record<string, unknown>[] = [];
const clipboard: string[] = [];
let platform = "ios";
let shareDirectoryExists = false;
let failingUris: string[] = [];
let openError: Error | null = null;

const join = (parts: any[]) => parts.map((part) => (typeof part === "string" ? part : part.uri)).join("/");

class MockDirectory {
  uri: string;
  constructor(...parts: any[]) {
    this.uri = join(parts);
  }
  get exists() {
    return shareDirectoryExists;
  }
  delete() {
    if (!shareDirectoryExists) throw new Error("Directory does not exist");
    shareDirectoryExists = false;
    events.push("delete directory");
  }
  create() {
    shareDirectoryExists = true;
    events.push("create directory");
  }
}

class MockFile {
  uri: string;
  constructor(...parts: any[]) {
    this.uri = join(parts);
  }
  async copy(destination: MockFile) {
    if (failingUris.includes(this.uri)) throw new Error("File is missing");
    copies.push({ from: this.uri, to: destination.uri });
  }
  static async downloadFileAsync(url: string, file: MockFile, options?: { headers?: Record<string, string> }) {
    if (failingUris.includes(url)) throw new Error("Network request failed");
    downloads.push({ url, dest: file.uri, headers: options?.headers });
  }
}

const originalLoad = (Module as any)._load;
(Module as any)._load = function (request: string, parent: any, isMain: boolean) {
  if (request === "react-native-share") {
    return {
      __esModule: true,
      default: {
        open: async (options: Record<string, unknown>) => {
          events.push("open");
          if (openError) throw openError;
          opened.push(options);
          return { success: false, dismissedAction: true };
        },
      },
    };
  }
  if (request === "expo-clipboard") {
    return {
      setStringAsync: async (text: string) => {
        events.push("copy text");
        clipboard.push(text);
      },
    };
  }
  if (request === "expo-file-system") {
    return { Paths: { cache: "file:///cache" }, File: MockFile, Directory: MockDirectory };
  }
  if (request.includes("imageRetrieval")) {
    return {
      resolveAuthenticatedImageUri: async (uri: string) =>
        uri.startsWith("https://api.test/")
          ? { uri: `${uri}?token=aaa.bbb`, headers: { Authorization: "Bearer test" } }
          : { uri },
    };
  }
  if (request === "react-native") {
    return {
      Platform: { get OS() { return platform; } },
      Share: { share: async (options: Record<string, unknown>) => { opened.push({ web: true, ...options }); } },
    };
  }
  return originalLoad.apply(this, arguments as any);
};

const { openListingShare, openVideoShare, prepareShareFiles, unloadedPhotosMessage } =
  require("../services/listingShare") as typeof import("../services/listingShare");

function equal<T>(actual: T, expected: T, message: string): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${message}: expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

function reset(): void {
  for (const list of [events, downloads, copies, opened, clipboard]) list.length = 0;
  platform = "ios";
  shareDirectoryExists = false;
  failingUris = [];
  openError = null;
}

async function rejects(action: Promise<unknown>): Promise<boolean> {
  try {
    await action;
    return false;
  } catch {
    return true;
  }
}

async function runTests() {
  // 1. Server photos are downloaded with sign-in, in listing order, as .jpg files in the cache.
  // The cache is the only app folder react-native-share can read on Android.
  reset();
  const remote = await prepareShareFiles(
    ["https://api.test/items/1/image/0", "https://storage.test/b.PNG?sig=x.y"],
    "photo",
  );
  equal(remote.files.length, 2, "both photos are ready");
  equal(remote.failedUris, [], "nothing failed");
  equal(remote.files.every((uri) => uri.startsWith("file:///cache/listing-share/")), true, "files are in the cache");
  equal(remote.files[0].endsWith("-1.jpg"), true, "a server photo without a file name becomes .jpg, not the token's .bbb");
  equal(remote.files[1].endsWith("-2.png"), true, "a known photo extension is kept");
  equal(downloads[0].headers, { Authorization: "Bearer test" }, "the download is signed in");
  equal(downloads.map((item) => item.dest), remote.files, "returned files are the downloaded files");

  // 2. Photos still on the phone are copied, never downloaded.
  reset();
  const local = await prepareShareFiles(["file:///documents/a.heic", "content://media/7"], "photo");
  equal(downloads.length, 0, "local photos are not downloaded");
  equal(copies.map((item) => item.from), ["file:///documents/a.heic", "content://media/7"], "local photos are copied");
  equal(local.files.map((uri) => uri.split(".").pop()), ["heic", "jpg"], "copied files keep a usable extension");

  // 3. Files from the last share are removed first; a first-ever share has nothing to remove.
  reset();
  shareDirectoryExists = true;
  await prepareShareFiles(["file:///documents/a.jpg"], "photo");
  equal(events, ["delete directory", "create directory"], "the last share's files are cleared");
  reset();
  await prepareShareFiles(["file:///documents/a.jpg"], "photo");
  equal(events, ["create directory"], "no cleanup needed on the first share");

  // 4. One bad photo doesn't stop the others, and the caller learns which one failed.
  reset();
  failingUris = ["https://api.test/items/1/image/1?token=aaa.bbb"];
  const partial = await prepareShareFiles(
    [0, 1, 2].map((index) => `https://api.test/items/1/image/${index}`),
    "photo",
  );
  equal(partial.files.length, 2, "the other photos are still shared");
  equal(partial.failedUris, ["https://api.test/items/1/image/1"], "the failed photo is reported by its original link");

  // 5. Text and every photo go in one share, and the text is copied before the sheet opens.
  reset();
  await openListingShare({ title: "Lamp", text: "Lamp\n\nBrass", files: ["file:///cache/1.jpg", "file:///cache/2.jpg"] });
  equal(events, ["copy text", "open"], "text is on the clipboard before an app can drop it");
  equal(clipboard, ["Lamp\n\nBrass"], "the full listing text is copied");
  equal(
    opened,
    [{ message: "Lamp\n\nBrass", subject: "Lamp", urls: ["file:///cache/1.jpg", "file:///cache/2.jpg"], failOnCancel: false }],
    "one share has the text and both photos, and closing the sheet is not an error",
  );

  // 6. One photo uses `url`: on Android `urls` always means "several files", which some apps refuse.
  reset();
  await openListingShare({ title: "Lamp", text: "Lamp", files: ["file:///cache/1.jpg"] });
  equal(opened[0].url, "file:///cache/1.jpg", "a single photo is sent as url");
  equal("urls" in opened[0], false, "a single photo is not sent as a list");

  // 7. No photos: text only.
  reset();
  await openListingShare({ title: "Lamp", text: "Lamp", files: [] });
  equal(opened, [{ message: "Lamp", subject: "Lamp", failOnCancel: false }], "text-only share");

  // 8. The video goes alone and leaves the clipboard as it was.
  reset();
  const video = await prepareShareFiles(["https://api.test/items/1/video"], "video");
  equal(video.files[0].endsWith("-1.mp4"), true, "video keeps a video extension");
  await openVideoShare(video.files[0]);
  equal(opened, [{ url: video.files[0], failOnCancel: false }], "video is shared without text");
  equal(clipboard, [], "sharing the video does not touch the clipboard");

  // 9. A sheet that can't open is an error for the screen to show; the text is still copied.
  reset();
  openError = new Error("No activity");
  equal(await rejects(openListingShare({ title: "Lamp", text: "Lamp", files: [] })), true, "open errors reach the screen");
  equal(clipboard, ["Lamp"], "text is copied even when the sheet fails");

  // 10. Web has no native share module, so it keeps the text share.
  reset();
  platform = "web";
  await openListingShare({ title: "Lamp", text: "Lamp", files: [] });
  equal(opened, [{ web: true, message: "Lamp" }], "web shares text with the built-in share");

  // 11. Plain wording for photos that could not be loaded.
  equal(unloadedPhotosMessage(1, 1), "The photo could not be loaded.", "only photo failed");
  equal(unloadedPhotosMessage(3, 3), "The photos could not be loaded.", "every photo failed");
  equal(unloadedPhotosMessage(1, 3), "1 of 3 photos could not be loaded.", "some photos failed");

  // 12. The review screen uses the new share and no longer has the text-only one.
  const review = readFileSync(resolve(__dirname, "../app/review.tsx"), "utf8");
  for (const expected of ["prepareShareFiles(", "openListingShare(", "openVideoShare(", "Share Listing", "Share Video"]) {
    equal(review.includes(expected), true, `review screen includes ${expected}`);
  }
  for (const removed of ["Share to Chat", "Share.share("]) {
    equal(review.includes(removed), false, `review screen no longer includes ${removed}`);
  }

  console.log("Listing share tests passed.");
}

runTests().catch((error) => {
  console.error(error);
  process.exit(1);
});
