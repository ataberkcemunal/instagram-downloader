// ==UserScript==
// @name         Instagram Downloader
// @version      1.2.20
// @description  Instagram’da fotoğraf, video, hikâye ve profil fotoğrafı indirme düğmeleri ve takip takibi.
// @match        https://www.instagram.com/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_listValues
// @grant        GM_registerMenuCommand
// @sandbox      raw
// @inject-into  page
// @run-at       document-start
// @updateURL    https://raw.githubusercontent.com/ataberkcemunal/instagram-downloader/main/instagram-downloader.user.js
// @downloadURL  https://raw.githubusercontent.com/ataberkcemunal/instagram-downloader/main/instagram-downloader.user.js
// ==/UserScript==
/*
 * Instagram Downloader
 *
 * Adds buttons to every photo, video (posts, Reels, stories) and profile picture on Instagram:
 * next to Save in posts, in the right-hand column in Reels, beside the controls at the top right of
 * stories, and on a small floating bar elsewhere. The buttons are attached to Instagram's
 * elements with CSS anchor positioning, so they scroll and swipe with the media. Floating bars
 * over grid tiles, media in messages and the profile picture appear while the pointer is over
 * them; the others are always shown.
 *
 *   Download     Saves the photo at its largest size, or the video with its audio track,
 *                named after the account.
 *   First frame  Story videos only (stories, highlights, stories shared in messages): saves
 *                the first frame at the video's own resolution.
 *   Cover        Reel previews (profile grid, Reels tab, Explore, Reels shared in messages)
 *                and the posts gallery: saves the cover picture Instagram shows before the
 *                video plays.
 *   Open         Opens the media in its own tab. Click a photo to zoom; in a video tab,
 *                S saves the video and, for a story, F saves the first frame.
 *   Posts        On a profile, a round button beside the Posts tab's icon: opens a tab with
 *                its posts as cards, each holding every photo and video of the post (all photos
 *                of a multi-photo post side by side) at full resolution. More load as the tab is
 *                scrolled, even after the profile's own tab is closed; a switch shows only
 *                multi-photo posts, and a link leads back to the profile.
 *   Highlights   A circle ("All") first in the row of highlights: opens a tab with every
 *                highlight, named after it, holding its uncropped cover and all its photos and
 *                videos at full resolution, each with open and download buttons (and first
 *                frame for videos). Like Posts, it works without the profile's tab.
 *   Follows      On accessible profiles, a round button beside the following/followers counts
 *                (and in Tampermonkey's menu): opens a standalone tab that records follower
 *                and following snapshots per profile, compares any two snapshots across all
 *                12 relationship transitions (including new non-followers-back, mutual breaks,
 *                username changes and reappearances), and exports JSON backups and CSV lists.
 *                The profile's counts show how much they changed since the last record.
 *
 * As a bookmarklet, each click turns the toolbars on or off. As a userscript (AUTO_START),
 * they appear on their own when Instagram loads.
 *
 * Every comment is a block comment and every statement ends with a semicolon, so the code
 * still runs when a browser collapses the bookmarklet onto a single line.
 */
(() => {
  "use strict";

  const AUTO_START = true;
  const APP_ID = "936619743392459";
  const HOST_TAG = "instagram-downloader";

  /* ---------- What was downloaded ---------- */

  /* Downloads are remembered, so their Download buttons turn Instagram's red (as a liked heart
     does) and still download again when clicked: "m:<media id>" a photo or video (each photo of
     a multi-photo post has its own), "f:<file>" a photo whose media id isn't known, "u:<username>"
     a profile picture, "h:<highlight id>" a highlight's cover. A story is remembered for a day
     (it is gone after that), anything else for good. They are kept in Tampermonkey's storage
     when it is granted (it survives clearing Instagram's site data), one value per download,
     "d:<key>", each the time it is forgotten or null for never; otherwise in IndexedDB. */
  const DAY = 24 * 60 * 60 * 1000;
  const STORE = "downloaded";
  const downloaded = new Map();
  const isDownloaded = key => {
    if (!key || !downloaded.has(key)) return false;
    const until = downloaded.get(key);
    return until === null || until > Date.now();
  };
  const gm = typeof GM_getValue === "function" && typeof GM_setValue === "function" &&
    typeof GM_listValues === "function" && typeof GM_deleteValue === "function";

  /* Buttons that change colour once downloaded, painted again on every scan (a carousel's
     button follows the photo shown) and once the saved downloads have been read. */
  const paintable = new Set();
  const repaintAll = () => {
    for (const button of paintable) {
      if (!button.isConnected && button.painted) paintable.delete(button);
      else button.repaint();
    }
  };

  const request = r => new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

  /* Reads every saved download, dropping those whose time is up; with Tampermonkey's storage,
     anything left in IndexedDB is moved there and the database deleted. */
  const database = (async () => {
    const now = Date.now();
    const keep = (key, until) => {
      if (until !== null && until <= now) return false;
      if (!downloaded.has(key)) downloaded.set(key, until);
      return true;
    };
    let db = null;
    try {
      if (gm) {
        for (const name of GM_listValues()) {
          if (name.startsWith("d:") && !keep(name.slice(2), GM_getValue(name, null))) GM_deleteValue(name);
        }
        /* Details of downloads that are forgotten (a story after a day) go with them. */
        for (const name of GM_listValues()) {
          if (name.startsWith("i:") && !downloaded.has(name.slice(2))) GM_deleteValue(name);
        }
      }
      const open = indexedDB.open("instagramDownloader", 1);
      open.onupgradeneeded = () => open.result.createObjectStore(STORE);
      db = await request(open);
      const store = db.transaction(STORE, "readwrite").objectStore(STORE);
      const keys = await request(store.getAllKeys());
      const values = await request(store.getAll());
      keys.forEach((key, index) => {
        if (!keep(key, values[index])) store.delete(key);
        else if (gm) GM_setValue("d:" + key, values[index]);
      });
      if (gm) {
        db.close();
        indexedDB.deleteDatabase("instagramDownloader");
        db = null;
      }
    } catch (error) {
      console.warn("[Instagram Downloader] couldn't read the list of downloads", error);
    } finally {
      repaintAll();
    }
    return db;
  })();

  /* Tells the other Instagram tabs what was downloaded or forgotten, so their buttons change too
     (a gallery runs on its own, apart from the profile it was opened from). */
  const otherTabs = typeof BroadcastChannel === "function" ? new BroadcastChannel("instagramDownloader") : null;
  otherTabs?.addEventListener("message", ({ data }) => {
    if (data.forgotten) downloaded.delete(data.key);
    else downloaded.set(data.key, data.until);
    repaintAll();
  });

  /* details (optional): what was downloaded, for the list of downloads; see rememberDetails. */
  function markDownloaded(key, story, details) {
    if (!key) return;
    const until = story ? Date.now() + DAY : null;
    downloaded.set(key, until);
    otherTabs?.postMessage({ key, until });
    if (gm) {
      GM_setValue("d:" + key, until);
      if (details) rememberDetails(key, details);
      return;
    }
    database.then(db => {
      if (db) db.transaction(STORE, "readwrite").objectStore(STORE).put(until, key);
    }).catch(error => console.warn("[Instagram Downloader] couldn't remember the download", error));
  }

  /* Forgets a download: its button is no longer red, and it leaves the list of downloads. */
  function forgetDownload(key) {
    downloaded.delete(key);
    otherTabs?.postMessage({ key, forgotten: true });
    if (gm) {
      GM_deleteValue("d:" + key);
      GM_deleteValue("i:" + key);
    } else {
      database.then(db => {
        if (db) db.transaction(STORE, "readwrite").objectStore(STORE).delete(key);
      }).catch(() => {});
    }
    repaintAll();
  }

  /* What a download was, kept beside it in Tampermonkey's storage as "i:<key>": whose it is
     (owner, name), its caption (text), a link to it, what was saved (kind), when (at), and a small
     picture (thumb, kept as a file: Instagram's picture addresses stop working after a while),
     made from details.picture. */
  function rememberDetails(key, details) {
    const { picture, ...kept } = details;
    const record = { ...kept, at: Date.now() };
    GM_setValue("i:" + key, record);
    if (!picture || picture.startsWith("blob:")) return;
    fetchBlob(picture)
      .then(smallPicture)
      .then(thumb => {
        if (downloaded.has(key)) GM_setValue("i:" + key, { ...record, thumb });
      })
      .catch(error => console.warn("[Instagram Downloader] couldn't keep a small picture", error));
  }

  /* A picture at most 128 px on its longer side, as a JPEG data address (a few kB). */
  async function smallPicture(blob) {
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, 128 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return canvas.toDataURL("image/jpeg", 0.7);
  }
  const LAYER_TAG = "instagram-downloader-layer";
  const RESERVED_PATHS = ["explore", "reels", "direct", "stories", "accounts", "p", "reel", "tv", "about", "legal"];

  /* ---------- General helpers ---------- */

  const pathOf = url => {
    try {
      return new URL(url, location.href).pathname;
    } catch (error) {
      return null;
    }
  };

  const fileOf = url => pathOf(url)?.split("/").pop() || null;

  const widest = list => [...list].sort((a, b) => (b.width || 0) - (a.width || 0))[0];

  /* Local date and time, now or of a given date, such as "2026-11-12 14.05.30". */
  const fileStamp = (now = new Date()) => {
    const pad = number => String(number).padStart(2, "0");
    return now.getFullYear() + "-" + pad(now.getMonth() + 1) + "-" + pad(now.getDate()) + " " +
      pad(now.getHours()) + "." + pad(now.getMinutes()) + "." + pad(now.getSeconds());
  };

  const extensionOf = type =>
    ({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic" })[type] || "jpg";

  const isStoryPage = () => /^\/stories\//.test(location.pathname);

  /* Whether a media object is a story (only stories get a first frame button): it is marked
     "story", has a time it expires at, or its picture links to a story. Reels never are. */
  const isStoryItem = (item, element) => item?.product_type !== "clips" && !element?.closest('a[href*="/reel/"]') &&
    (item?.product_type === "story" || !!item?.expiring_at || !!element?.closest('a[href*="/stories/"]'));

  /* Text made safe for a file name: no characters file systems refuse, at most 60 characters. */
  const cleanName = text => (text || "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);

  /* Waits in whichever window runs its timers sooner: this one or a tab of ours (a gallery).
     Chrome slows down the timers of a tab in the background (after five minutes, to once a
     minute), and the gallery and the Instagram tab it was opened from take turns being in front;
     a gallery that waited on Instagram's timers alone stalled while it was being looked at. */
  const waitIn = (tab, ms) => new Promise(resolve => {
    setTimeout(resolve, ms);
    try {
      if (tab && !tab.closed) tab.setTimeout(resolve, ms);
    } catch (ignored) {}
  });

  function fetchBlob(url) {
    return fetch(url).then(response => {
      if (!response.ok) throw new Error("İndirilemedi (" + response.status + ").");
      return response.blob();
    });
  }

  /* Instagram is built with React, and React attaches its own data (a "fiber") to each element.
     Details such as video addresses are not in the page but can be found there. */
  function getReactFiber(element) {
    if (!element) return null;
    const key = Object.keys(element).find(name => name.includes("Instance") || name.includes("Fiber"));
    return key ? element[key] || null : null;
  }

  /* Looks for a named prop on the React components above an element. */
  function findProp(element, name, levels = 12) {
    let fiber = getReactFiber(element);
    for (let level = 0; fiber && level < levels; level++, fiber = fiber.return) {
      const value = fiber.memoizedProps?.[name];
      if (value) return value;
    }
    return null;
  }

  /* The part of an element inside the viewport, or null when none of it is. */
  function visibleRect(element) {
    const rect = element.getBoundingClientRect();
    const left = Math.max(rect.left, 0);
    const right = Math.min(rect.right, innerWidth);
    const top = Math.max(rect.top, 0);
    const bottom = Math.min(rect.bottom, innerHeight);
    return right > left && bottom > top ? { left, right, top, bottom } : null;
  }

  /* The part of an element left after clipping by ancestors that hide overflow, such as profile
     grid tiles and carousel frames. */
  function clippedBox(element) {
    const rect = element.getBoundingClientRect();
    let box = { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
    for (let node = element.parentElement; node && node !== document.documentElement; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.overflowX === "visible" && style.overflowY === "visible") continue;
      const clip = node.getBoundingClientRect();
      box = {
        left: Math.max(box.left, clip.left),
        right: Math.min(box.right, clip.right),
        top: Math.max(box.top, clip.top),
        bottom: Math.min(box.bottom, clip.bottom),
      };
      if (box.right <= box.left || box.bottom <= box.top) return null;
    }
    return box;
  }

  /* Instagram keeps the previous and next stories, and other carousel items, in the page while
     hiding them (hidden, transparent or hidden from screen readers). With "strict" off, the
     screen reader flag is ignored. */
  function isShown(element, strict) {
    if (element.checkVisibility && !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
      return false;
    }
    for (let node = element; node && node !== document.documentElement; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) < 0.5) return false;
      if (strict && node.getAttribute("aria-hidden") === "true") return false;
    }
    return true;
  }

  /* Avatars and small images are not content: tiny images, images directly inside a span or link,
     and images in a header. */
  function isProfileImage(image) {
    return image.getAttribute("data-testid") === "user-avatar" ||
      image.width < 48 ||
      image.parentElement?.localName === "span" ||
      image.parentElement?.localName === "a" ||
      !!image.closest("header");
  }

  /* Whether an element is a visible photo or video worth downloading. isProfileImage is not used
     for videos because video.width is usually 0. */
  function isUsableMedia(element, strict) {
    if (element.getBoundingClientRect().height < 150) return false;
    if (element.tagName === "VIDEO") return isShown(element, strict);
    if (element.tagName !== "IMG") return false;
    const src = element.currentSrc || element.src;
    return !!src && !src.startsWith("data:") && element.complete && element.naturalWidth > 0 &&
      !isProfileImage(element) && isShown(element, strict);
  }

  /* Usable media stacked at a point, topmost first. The browser leaves out clipped elements. */
  function mediaAtPoint(x, y) {
    return document.elementsFromPoint(x, y).filter(element => isUsableMedia(element, false));
  }

  /* ---------- Media data ---------- */

  /* Instagram media objects (those with image_versions2) in the React props above an element,
     nearest first, with the component level they were found at. */
  function collectMediaItems(element, maxLevels = 40, includeCarousels = false) {
    const skippedKeys = new Set(["_owner", "return", "child", "sibling", "stateNode", "alternate"]);
    const found = [];
    const seen = new Set();
    let level = 0;
    const visit = (value, depth) => {
      if (!value || typeof value !== "object" || depth > 5 || seen.has(value) || seen.size > 8000) return;
      if (value instanceof Node) return;
      seen.add(value);
      if (value.image_versions2?.candidates?.length || (includeCarousels && Array.isArray(value.carousel_media))) {
        found.push({ item: value, level });
      }
      for (const key in value) {
        if (skippedKeys.has(key)) continue;
        try {
          visit(value[key], depth + 1);
        } catch (error) {}
      }
    };
    try {
      let fiber = getReactFiber(element);
      for (; fiber && level < maxLevels; level++, fiber = fiber.return) visit(fiber.memoizedProps, 0);
    } catch (error) {}
    return found;
  }

  const codeOfPath = path => path?.match(/\/(?:p|reels?|tv)\/([A-Za-z0-9_-]+)/)?.[1] || null;

  /* The code (/p/CODE/) of the post a media belongs to. In a post window it is the page address,
     which always names the open post. In the feed it is the first post link in the media's
     article: the post's own link (its timestamp) comes before the caption and comments.
     Elsewhere (a post page, Reels) it is the page address. */
  function postCodeOf(element) {
    if (element.closest('[role="dialog"]')) {
      const fromPage = codeOfPath(location.pathname);
      if (fromPage) return fromPage;
    }
    const link = element.closest("article")?.querySelector('a[href*="/p/"], a[href*="/reel/"]');
    return codeOfPath(link?.getAttribute("href")) || codeOfPath(location.pathname);
  }

  /* The media object of a video: one matching its manifest or address exactly, otherwise the
     object of the video's own post, found by the post's code. Nothing else is guessed: in the
     feed, the nearest media object may belong to a neighbouring post. Null when it can't be told. */
  function findVideoItem(video) {
    const found = collectMediaItems(video);
    const manifest = findProp(video, "manifest");
    const knownPaths = [video.currentSrc, video.src, findProp(video, "fallbackSrc")]
      .filter(url => url && !url.startsWith("blob:"))
      .map(pathOf);
    const exact = found.find(({ item }) =>
      (manifest && item.video_dash_manifest === manifest) ||
      (item.video_versions || []).some(version => knownPaths.includes(pathOf(version.url))));
    if (exact) return exact.item;
    const code = postCodeOf(video);
    const post = code && found.find(({ item }) => item.code === code);
    return post ? pickMatchingVideo([post.item], manifest) : null;
  }

  /* The media object of a photo: one whose size candidates include this photo's file. A
     carousel post carries its first photo's sizes as well, so the photo's own item (one without
     carousel_media) is preferred: otherwise the first photo would be remembered under the post's
     id. */
  function findImageItem(image) {
    const file = fileOf(image.currentSrc || image.src);
    const matches = ({ item }) => item.image_versions2.candidates.some(candidate => fileOf(candidate.url) === file);
    const found = collectMediaItems(image).filter(matches);
    return (found.find(({ item }) => !item.carousel_media?.length) || found[0])?.item || null;
  }

  /* The address of a photo's largest size. The page loads photos at the size they are drawn;
     every size of the same file (srcset and Instagram's data) is gathered and the widest wins. */
  function largestImageUrl(image, item) {
    const url = image.currentSrc || image.src;
    const file = fileOf(url);
    const options = [{ url, width: image.naturalWidth }];
    for (const part of (image.srcset || "").split(",")) {
      const [source, descriptor] = part.trim().split(/\s+/);
      if (source) options.push({ url: source, width: parseInt(descriptor) || 0 });
    }
    for (const candidate of item?.image_versions2?.candidates || []) {
      if (fileOf(candidate.url) === file) options.push(candidate);
    }
    return widest(options.filter(option => fileOf(option.url) === file)).url;
  }

  function parseManifest(manifest) {
    return new DOMParser().parseFromString(manifest, "text/xml");
  }

  /* The best video file in the DASH manifest. These files carry picture only (audio is a
     separate file), so this is the last resort. */
  function bestDashUrl(manifest) {
    const representations = [...parseManifest(manifest).querySelectorAll('Representation[mimeType="video/mp4"]')]
      .map(representation => ({
        hd: representation.getAttribute("FBQualityClass") === "hd",
        bandwidth: parseInt(representation.getAttribute("bandwidth")) || 0,
        url: representation.querySelector("BaseURL")?.textContent?.trim(),
      }))
      .filter(representation => representation.url)
      .sort((a, b) => (b.hd - a.hd) || (b.bandwidth - a.bandwidth));
    return representations[0]?.url || null;
  }

  /* The separate audio file in the DASH manifest. */
  function dashAudioUrl(manifest) {
    const xml = parseManifest(manifest);
    const audio = xml.querySelector('Representation[mimeType="audio/mp4"]') ||
      xml.querySelector('AdaptationSet[mimeType="audio/mp4"] Representation');
    return audio?.querySelector("BaseURL")?.textContent?.trim() || null;
  }

  /* File paths in a manifest. Signatures in the addresses change on every request but the paths
     stay the same, so paths tell whether two manifests describe the same video. */
  function manifestPaths(manifest) {
    return [...parseManifest(manifest).querySelectorAll("BaseURL")]
      .map(node => pathOf(node.textContent.trim()))
      .filter(Boolean);
  }

  /* The media object (or carousel item) that belongs to a video. Without a manifest match, the
     only video item is used when there is exactly one, but only if allowSingle says the items
     all come from the video's own post. */
  function pickMatchingVideo(items, manifest, allowSingle = true) {
    const parts = items.flatMap(item => [item, ...(item.carousel_media || [])])
      .filter(part => part.video_versions?.length);
    if (manifest) {
      const paths = manifestPaths(manifest);
      const match = parts.find(part => part.video_dash_manifest === manifest ||
        paths.some(path => (part.video_dash_manifest || "").includes(path)));
      if (match) return match;
    }
    return allowSingle && parts.length === 1 ? parts[0] : null;
  }

  /* Media data embedded in the page (script type="application/json") when a page is opened
     directly. The home page embeds other posts too, so only an exact manifest match or the
     video's own post (by its code) counts. */
  function findItemInPageData(manifest, code) {
    const items = [];
    const walk = (value, depth) => {
      if (!value || typeof value !== "object" || depth > 60) return;
      if ((Array.isArray(value.video_versions) && value.video_versions.length) || Array.isArray(value.carousel_media)) items.push(value);
      for (const key in value) walk(value[key], depth + 1);
    };
    for (const script of document.querySelectorAll('script[type="application/json"]')) {
      if (!script.textContent.includes("video_versions")) continue;
      try {
        walk(JSON.parse(script.textContent), 0);
      } catch (error) {}
    }
    const exact = manifest && pickMatchingVideo(items, manifest, false);
    if (exact) return exact;
    const post = code && items.find(item => item.code === code);
    return post ? pickMatchingVideo([post], manifest) : null;
  }

  /* Converts a post code (/p/CODE/) to Instagram's numeric media id. */
  function shortcodeToPk(code) {
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let pk = 0n;
    for (const char of code.slice(0, 11)) pk = pk * 64n + BigInt(alphabet.indexOf(char));
    return pk.toString();
  }

  /* A video's media id: from the story address (/stories/name/ID/) or its post's code. */
  function findMediaPk(video) {
    const story = location.pathname.match(/^\/stories\/(?!highlights\/)[^/]+\/(\d+)/);
    if (story) return story[1];
    const code = postCodeOf(video);
    return code ? shortcodeToPk(code) : null;
  }

  /* The media info endpoint used by Instagram's own web app. It works with the signed-in session
     and includes the video file with audio. */
  function fetchMediaInfo(pk) {
    return fetch("/api/v1/media/" + pk + "/info/", { credentials: "include", headers: { "X-IG-App-ID": APP_ID } })
      .then(response => response.ok ? response.json() : null)
      .then(data => data?.items || [])
      .catch(() => []);
  }

  function fetchItemInfo(video, manifest) {
    const pk = findMediaPk(video);
    if (!pk) return Promise.resolve(null);
    return fetchMediaInfo(pk).then(items => pickMatchingVideo(items, manifest));
  }

  /* For story videos, the address is in the React data of the outermost <section> around it. */
  function storyVideoUrl(video) {
    try {
      const sections = [];
      for (let node = video.parentElement; node; node = node.parentElement) {
        if (node.nodeName === "SECTION") sections.push(node);
      }
      const fiber = getReactFiber(sections[sections.length - 1]);
      return fiber?.return?.return?.return?.memoizedProps?.post?.videoUrl || null;
    } catch (error) {
      return null;
    }
  }

  /* A downloadable video address with audio. The video in the page usually plays from a "blob:"
     address that can't be downloaded, and the files in its manifest have no audio. In order:
     the video's real address, React data, embedded page data, the media info endpoint, the story
     data and the player's fallback address. If none is found, the best picture-only file is
     returned together with the separate audio file. */
  async function resolveVideo(video, item) {
    if (video.src && !video.src.startsWith("blob:")) return { url: video.src, item };
    const manifest = findProp(video, "manifest");
    if (!item?.video_versions?.length) item = findItemInPageData(manifest, postCodeOf(video)) || item;
    if (!item?.video_versions?.length) item = (await fetchItemInfo(video, manifest)) || item;
    if (item?.video_versions?.length) return { url: widest(item.video_versions).url, item };
    const fallback = storyVideoUrl(video) || findProp(video, "fallbackSrc");
    if (fallback) return { url: fallback, item };
    if (manifest) return { url: bestDashUrl(manifest), audioUrl: dashAudioUrl(manifest), item };
    return { url: null, item };
  }

  /* ---------- Joining picture and sound ---------- */

  /* When Instagram only offers a video as DASH, picture and sound are two separate fragmented
     MP4 files. They are joined here into one MP4 without re-encoding: the sound's track is added
     to the picture's header (moov) with its own track number, and the fragments (moof + mdat) of
     both are laid out together in time order. Only box headers and a few numbers change. */

  const boxType = (bytes, at) => String.fromCharCode(bytes[at + 4], bytes[at + 5], bytes[at + 6], bytes[at + 7]);

  /* The boxes between start and end: type, where it starts, its size and header size. */
  function readBoxes(bytes, start = 0, end = bytes.length) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const boxes = [];
    for (let at = start; at + 8 <= end;) {
      let size = view.getUint32(at);
      let header = 8;
      if (size === 1) {
        size = Number(view.getBigUint64(at + 8));
        header = 16;
      } else if (size === 0) {
        size = end - at;
      }
      if (size < header || at + size > end) break;
      boxes.push({ type: boxType(bytes, at), start: at, size, header });
      at += size;
    }
    return boxes;
  }

  const childBoxes = (bytes, box) => readBoxes(bytes, box.start + box.header, box.start + box.size);
  const findBox = (boxes, type) => boxes.find(box => box.type === type);
  const boxBytes = (bytes, box) => bytes.slice(box.start, box.start + box.size);

  /* A box path such as ["mdia", "mdhd"] below a box. */
  function boxAt(bytes, box, path) {
    for (const type of path) {
      box = box && findBox(childBoxes(bytes, box), type);
    }
    return box || null;
  }

  function makeBox(type, parts) {
    const size = 8 + parts.reduce((sum, part) => sum + part.length, 0);
    const out = new Uint8Array(size);
    new DataView(out.buffer).setUint32(0, size);
    for (let index = 0; index < 4; index++) out[4 + index] = type.charCodeAt(index);
    let at = 8;
    for (const part of parts) {
      out.set(part, at);
      at += part.length;
    }
    return out;
  }

  const view32 = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  /* A file's track: its number (in tkhd), its time scale (in mdhd) and its fragments, each a moof
     box with the mdat after it, and the time it starts at in seconds. */
  function readTrackFile(bytes) {
    const top = readBoxes(bytes);
    const moov = findBox(top, "moov");
    const trak = moov && findBox(childBoxes(bytes, moov), "trak");
    const tkhd = trak && boxAt(bytes, trak, ["tkhd"]);
    const mdhd = trak && boxAt(bytes, trak, ["mdia", "mdhd"]);
    if (!tkhd || !mdhd) throw new Error("Dosya bir MP4 parçası değil.");
    const view = view32(bytes);
    const tkhdVersion = bytes[tkhd.start + 8];
    const trackIdAt = tkhd.start + 12 + (tkhdVersion === 1 ? 16 : 8);
    const mdhdVersion = bytes[mdhd.start + 8];
    const timescale = view.getUint32(mdhd.start + 12 + (mdhdVersion === 1 ? 16 : 8)) || 1;
    const fragments = [];
    top.forEach((box, index) => {
      if (box.type !== "moof") return;
      const mdat = top.slice(index + 1).find(next => next.type === "mdat" || next.type === "moof");
      if (!mdat || mdat.type !== "mdat") return;
      const tfdt = boxAt(bytes, box, ["traf", "tfdt"]);
      let time = 0;
      if (tfdt) {
        time = bytes[tfdt.start + 8] === 1 ? Number(view.getBigUint64(tfdt.start + 12)) : view.getUint32(tfdt.start + 12);
      }
      fragments.push({ bytes, moof: box, mdat, time: time / timescale });
    });
    if (!fragments.length) throw new Error("Dosya parçalı bir MP4 değil.");
    return { bytes, top, moov, trak, trackId: view.getUint32(trackIdAt), trackIdAt: trackIdAt - trak.start, fragments };
  }

  /* One MP4 with the picture's track and the sound's track. */
  function joinVideoAndAudio(videoBuffer, audioBuffer) {
    const video = readTrackFile(new Uint8Array(videoBuffer));
    const audio = readTrackFile(new Uint8Array(audioBuffer));
    const videoId = video.trackId;
    const audioId = videoId + 1;

    /* The sound's track, renumbered. */
    const audioTrak = boxBytes(audio.bytes, audio.trak);
    view32(audioTrak).setUint32(audio.trackIdAt, audioId);

    /* mvhd: the next free track number comes after the sound's. */
    const moovChildren = childBoxes(video.bytes, video.moov);
    const mvhdBox = findBox(moovChildren, "mvhd");
    const mvhd = boxBytes(video.bytes, mvhdBox);
    view32(mvhd).setUint32(mvhd.length - 4, audioId + 1);

    /* mvex: the picture's defaults (and duration) plus the sound's, renumbered. */
    const videoMvex = findBox(moovChildren, "mvex");
    const audioMvex = findBox(childBoxes(audio.bytes, audio.moov), "mvex");
    const mvexParts = videoMvex ? childBoxes(video.bytes, videoMvex).map(box => boxBytes(video.bytes, box)) : [];
    for (const box of audioMvex ? childBoxes(audio.bytes, audioMvex) : []) {
      if (box.type !== "trex") continue;
      const trex = boxBytes(audio.bytes, box);
      view32(trex).setUint32(12, audioId);
      mvexParts.push(trex);
    }
    const moov = makeBox("moov", [
      mvhd,
      ...moovChildren.filter(box => box.type === "trak").map(box => boxBytes(video.bytes, box)),
      audioTrak,
      makeBox("mvex", mvexParts),
      ...moovChildren.filter(box => !["mvhd", "trak", "mvex"].includes(box.type)).map(box => boxBytes(video.bytes, box)),
    ]);
    const ftypBox = findBox(video.top, "ftyp");
    const ftyp = ftypBox ? boxBytes(video.bytes, ftypBox) : new Uint8Array(0);

    /* Fragments in time order (picture first when they start together), renumbered; the sound's
       carry the sound's track number. A fragment that names its data's position in the file
       (base_data_offset) is moved by as much as its moof moves. */
    const fragments = [
      ...video.fragments.map(fragment => ({ ...fragment, audio: false })),
      ...audio.fragments.map(fragment => ({ ...fragment, audio: true })),
    ].sort((a, b) => a.time - b.time || a.audio - b.audio);
    const parts = [ftyp, moov];
    let at = ftyp.length + moov.length;
    fragments.forEach((fragment, index) => {
      const { bytes } = fragment;
      const moof = boxBytes(bytes, fragment.moof);
      const view = view32(moof);
      const shift = at - fragment.moof.start;
      for (const box of readBoxes(moof, 8, moof.length)) {
        if (box.type === "mfhd") view.setUint32(box.start + 12, index + 1);
        if (box.type !== "traf") continue;
        const tfhd = findBox(readBoxes(moof, box.start + 8, box.start + box.size), "tfhd");
        if (!tfhd) continue;
        if (fragment.audio) view.setUint32(tfhd.start + 12, audioId);
        if (view.getUint32(tfhd.start + 8) & 0x000001) {
          view.setBigUint64(tfhd.start + 16, view.getBigUint64(tfhd.start + 16) + BigInt(shift));
        }
      }
      const mdat = bytes.subarray(fragment.mdat.start, fragment.mdat.start + fragment.mdat.size);
      /* The data must follow its moof directly, as in the original file. */
      if (fragment.mdat.start !== fragment.moof.start + fragment.moof.size) {
        throw new Error("MP4 dosyasının yapısı beklenenden farklı.");
      }
      parts.push(moof, mdat);
      at += moof.length + mdat.length;
    });
    return new Blob(parts, { type: "video/mp4" });
  }

  /* The video as one file: as it is, or picture and sound joined. Null for audio when they were
     joined; if joining fails, the two files are returned separately so that nothing is lost. */
  async function fetchVideoFile(url, audioUrl) {
    if (!audioUrl) return { video: await fetchBlob(url), audio: null };
    const [video, audio] = await Promise.all([fetchBlob(url), fetchBlob(audioUrl)]);
    try {
      return { video: joinVideoAndAudio(await video.arrayBuffer(), await audio.arrayBuffer()), audio: null };
    } catch (error) {
      console.warn("[Instagram Downloader] Couldn't join picture and sound:", error);
      return { video, audio };
    }
  }

  const profileNameOf = href => {
    const name = href?.match(/^\/([A-Za-z0-9._]+)\/?$/)?.[1];
    return name && !RESERVED_PATHS.includes(name) ? name : null;
  };

  /* The account whose profile is open, on any of its tabs: posts (/name/), Reels (/name/reels/),
     reposts, tagged and saved. Null on other pages. */
  const PROFILE_TABS = ["reels", "reposts", "tagged", "saved", "feed", "igtv", "guides", "channel"];
  const profileOfPage = () => {
    const [, name, tab] = location.pathname.match(/^\/([A-Za-z0-9._]+)(?:\/([a-z_]+))?\/?$/) || [];
    return name && !RESERVED_PATHS.includes(name) && (!tab || PROFILE_TABS.includes(tab)) ? name : null;
  };

  /* The outermost element around a media that is about the media's own size: the box that
     holds the media and anything drawn over it, such as the labels of people tagged in it. */
  function mediaBoxOf(element) {
    const rect = element.getBoundingClientRect();
    let box = element;
    for (let node = element.parentElement; node && node !== document.body; node = node.parentElement) {
      const outer = node.getBoundingClientRect();
      if (Math.abs(outer.width - rect.width) > 8 || Math.abs(outer.height - rect.height) > 8) break;
      box = node;
    }
    return box;
  }

  /* The first profile link in a scope, skipping links on the media itself: those are the people
     tagged in the photo, not its owner. */
  function firstProfileName(scope, media) {
    const box = media ? mediaBoxOf(media) : null;
    const area = media ? media.getBoundingClientRect() : null;
    for (const link of scope.querySelectorAll('a[href^="/"]')) {
      const name = profileNameOf(link.getAttribute("href"));
      if (!name) continue;
      if (box?.contains(link)) continue;
      const rect = link.getBoundingClientRect();
      const onMedia = area && rect.width > 0 && rect.left < area.right && rect.right > area.left && rect.top < area.bottom && rect.bottom > area.top;
      if (!onMedia) return name;
    }
    return null;
  }

  /* The owner in React data: the media's own user, or, for one slide of a carousel (whose items
     carry no user), the user of the post that holds it. */
  function ownerFromItem(element, item) {
    const own = item?.user?.username || item?.owner?.username;
    if (own || !item || !element) return own || null;
    for (const { item: post } of collectMediaItems(element)) {
      const slides = post.carousel_media || [];
      const holds = slides.some(slide => slide === item || (slide.pk && slide.pk === item.pk) || (slide.id && slide.id === item.id));
      if (holds) return post.user?.username || post.owner?.username || null;
    }
    return null;
  }

  /* The account name for file names: from Instagram's data for the media, the story address, or
     the profile links around the media. In a post or post window, the first profile link that is
     not on the media is the owner's; links on the media are people tagged in it. A carousel's
     slides are list items too, so a list item counts as a comment only when it holds a profile
     link of its own away from the media. Elsewhere, the nearest ancestor holding a profile link
     is used. */
  function findUsername(element, item) {
    const fromItem = ownerFromItem(element, item);
    if (fromItem) return fromItem;
    const story = location.pathname.match(/^\/stories\/([^/]+)\//);
    if (story && story[1] !== "highlights") return story[1];
    const post = element?.closest('article, [role="dialog"]');
    /* Media posted in a comment belongs to the comment's author. */
    const comment = element?.closest("li");
    const fromComment = post && comment && post.contains(comment) && firstProfileName(comment, element);
    if (fromComment) return fromComment;
    const fromPost = post && firstProfileName(post, element);
    if (fromPost) return fromPost;
    for (let node = element?.parentElement; node && node !== document.body; node = node.parentElement) {
      const name = firstProfileName(node, element);
      if (name) return name;
      if (node.matches("main")) break;
    }
    return profileOfPage() || "instagram";
  }

  /* An account's profile page, fetched once and shared by the name and profile picture lookups. */
  const profilePages = new Map();
  function fetchProfilePage(username) {
    if (!profilePages.has(username)) {
      profilePages.set(username, fetch("/" + username + "/", { credentials: "include" })
        .then(response => response.ok ? response.text() : "")
        .catch(() => ""));
    }
    return profilePages.get(username);
  }

  /* A page title like "Display Name (@username) • Instagram photos and videos". */
  const titleMatch = title => title?.match(/^(.*?) \(@([A-Za-z0-9._]+)\)/);

  /* An account's display name: from the media object, the current profile page's title, or the
     title of the account's profile page. Empty when the account has none. */
  const displayNames = new Map();
  async function displayNameOf(username, item) {
    for (const user of [item?.user, item?.owner]) {
      if (user?.username === username && typeof user.full_name === "string") return user.full_name;
    }
    if (!displayNames.has(username)) {
      let match = titleMatch(document.title);
      if (match?.[2] !== username) {
        const html = await fetchProfilePage(username);
        const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/)?.[1] || "";
        match = titleMatch(new DOMParser().parseFromString(title, "text/html").documentElement.textContent.trim());
      }
      displayNames.set(username, match?.[2] === username ? match[1] : "");
    }
    return displayNames.get(username);
  }

  /* The start of a file name: "username (Display Name)", without characters that file systems
     don't allow. */
  async function fileBase(username, item) {
    const fullName = cleanName(await displayNameOf(username, item));
    return fullName && fullName.toLowerCase() !== username.toLowerCase() ? username + " (" + fullName + ")" : username;
  }

  /* ---------- Icons and buttons ---------- */

  /* Line icons on a 24 px grid, drawn like Instagram's own: 2 px rounded strokes in the current
     text colour. */
  const ICONS = {
    download: ["M12 3.5v11", "m7.5 10.5 4.5 4.5 4.5-4.5", "M4 16.5v2A2.5 2.5 0 0 0 6.5 21h11a2.5 2.5 0 0 0 2.5-2.5v-2"],
    frame: ["M5 3.5h14A1.5 1.5 0 0 1 20.5 5v14a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19V5A1.5 1.5 0 0 1 5 3.5z", "M9 7.5a1.75 1.75 0 1 1 0 3.5 1.75 1.75 0 0 1 0-3.5z", "m20.5 15.5-4.8-4.8a1.5 1.5 0 0 0-2.1 0L4 20.3"],
    /* A picture with a play sign: a Reel's or video's cover image. */
    cover: ["M5 3.5h14A1.5 1.5 0 0 1 20.5 5v14a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19V5A1.5 1.5 0 0 1 5 3.5z", "M10 8.6v6.8l5.4-3.4z"],
    /* A box with an arrow leaving its top right corner: open in a new tab. */
    open: ["M11 4.5H6.5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V13", "M14.5 3.5h6v6", "m20.5 3.5-9 9"],
    /* A bare arrow pointing up and right: the same, for the round All posts button. */
    arrow: ["M6.5 17.5 17.5 6.5", "M8.5 6.5h9v9"],
    /* A highlight circle: all highlights. */
    ring: ["M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17z", "M12 7.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9z"],
    /* Two people: follower and following tracker. */
    follows: ["M9.5 11a3.25 3.25 0 1 0 0-6.5 3.25 3.25 0 0 0 0 6.5z", "M3.5 19.5c.4-3 2.8-5 6-5s5.6 2 6 5", "M16 5.2a2.75 2.75 0 1 1 0 5.3", "M16.5 14.8c2.3.4 4 2 4.5 4.7"],
    busy: ["M12 3a9 9 0 1 0 9 9"],
    done: ["m5 12.5 4.5 4.5L19 7"],
  };

  function icon(doc, name) {
    const namespace = "http://www.w3.org/2000/svg";
    const svg = doc.createElementNS(namespace, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    for (const data of ICONS[name]) {
      const path = doc.createElementNS(namespace, "path");
      path.setAttribute("d", data);
      svg.append(path);
    }
    return svg;
  }

  const BUTTON_CSS = [
    "button{all:unset;box-sizing:border-box;display:grid;place-items:center;cursor:pointer;color:inherit;",
    "transition:opacity .15s,background .15s,transform .1s}",
    "button:active{transform:scale(.88)}",
    /* Downloaded already: Instagram's red, as a liked heart. */
    "button.downloaded{color:#ff3040}",
    "button:focus-visible{outline:2px solid currentColor;outline-offset:2px}",
    "svg{width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}",
    "button.busy svg{animation:spin .8s linear infinite}",
    "@keyframes spin{to{transform:rotate(360deg)}}",
  ].join("");

  const CAROUSEL_MENU_CSS = [
    ".carousel-download{position:relative;display:flex}",
    ".carousel-menu{position:absolute;right:0;bottom:100%;width:max-content;max-width:calc(100vw - 16px);",
    "padding-bottom:5px;transform:translateX(var(--menu-shift,0px));z-index:1;pointer-events:auto}",
    ".carousel-menu[data-below]{bottom:auto;top:100%;padding:5px 0 0}",
    ".carousel-options{display:grid;padding:3px;background:#262626;color:#fff;border-radius:8px;",
    "box-shadow:0 3px 12px rgba(0,0,0,.3);font:600 13px/1.3 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif}",
    ".carousel-options button{display:block;width:auto;height:auto;padding:7px 10px;border-radius:5px;text-align:left}",
    ".carousel-options button[hidden]{display:none}",
    ".carousel-options button:hover{opacity:1;background:rgba(255,255,255,.15)}",
    ".carousel-options button:disabled{opacity:.6;cursor:wait}",
  ].join("");

  /* Buttons placed among Instagram's own (next to Save): no background, same size and colour. */
  const ACTION_CSS = BUTTON_CSS + CAROUSEL_MENU_CSS + [
    ":host{all:initial;display:flex;align-items:center}",
    ".bar{display:flex;align-items:center;gap:var(--gap)}",
    ".bar.column{flex-direction:column}",
    "button{width:var(--size);height:var(--size)}",
    "button:hover{opacity:.5}",
    "svg{width:var(--icon,24px);height:var(--icon,24px)}",
    ".bar.story svg{filter:drop-shadow(0 1px 2px rgba(0,0,0,.35))}",
  ].join("");

  /* Floating bar over media that has no action row: profile grid, comments, stories, profile
     pictures, and the opened tab. */
  const PILL_CSS = BUTTON_CSS + CAROUSEL_MENU_CSS + [
    ":host{all:initial}",
    ".bar{position:absolute;display:flex;gap:2px;padding:3px;border-radius:999px;pointer-events:auto;color:#fff;",
    "background:rgba(22,22,22,.55);-webkit-backdrop-filter:blur(14px) saturate(1.6);backdrop-filter:blur(14px) saturate(1.6);",
    "box-shadow:0 2px 12px rgba(0,0,0,.22),inset 0 0 0 .5px rgba(255,255,255,.18)}",
    ".bar.column{flex-direction:column}",
    /* --dx, --dy, --dr and --db move a hover-only bar into the visible part of media that is
       partly off screen or cut off (set by startButtons). */
    ".bar.post{left:calc(10px + var(--dx,0px));top:calc(10px + var(--dy,0px))}",
    /* Bars over tiles, messages and the profile picture show only while the pointer is over the
       media (data-hover, set by startButtons) or a button has keyboard focus. */
    ":host([data-hover-only]) .bar{opacity:0;pointer-events:none;transition:opacity .15s}",
    ":host([data-hover-only][data-hover]) .bar,:host([data-hover-only]) .bar:has(:focus-visible,.carousel-menu:not([hidden])){opacity:1;pointer-events:auto}",
    ".bar.story{right:10px;top:50%;transform:translateY(-50%)}",
    ".bar.avatar-left{left:var(--dx,0px);bottom:var(--db,0px)}",
    ".bar.avatar-right{right:var(--dr,0px);bottom:var(--db,0px)}",
    /* A highlight's circle: one small button centred on its bottom edge, half below it, so the
       cover stays in sight. */
    ".bar.highlight{left:50%;bottom:0;transform:translate(-50%,50%);padding:2px}",
    ".bar.highlight button{width:28px;height:28px}",
    ".bar.highlight svg{width:16px;height:16px}",
    ".bar.tab{position:static}",
    ".bar.profile button{width:30px;height:30px}",
    ".bar.profile svg{width:17px;height:17px}",
    "button{width:34px;height:34px;border-radius:999px}",
    "button:hover{background:rgba(255,255,255,.16)}",
    "svg{width:19px;height:19px;stroke-width:1.9}",
  ].join("");

  /* A button that runs an action. While a returned promise is pending a spinner shows, then a
     check mark; an error is reported. Actions that return nothing (opening a tab) run inside
     the click, so popup blockers allow them. A download button gets done: { key, story }, two
     functions naming what it saves (looked up each time: a carousel's button follows the photo
     shown) and whether that is a story; once saved, the button turns red and stays so. */
  function makeButton(win, iconName, label, action, done) {
    const doc = win.document;
    const button = doc.createElement("button");
    button.type = "button";
    button.title = label;
    button.setAttribute("aria-label", label);
    button.append(icon(doc, iconName));
    const setIcon = name => button.replaceChildren(icon(doc, name));
    button.repaint = () => {
      button.painted = true;
      if (!done || button.classList.contains("busy")) return;
      let key = null;
      try {
        key = done.key();
      } catch (ignored) {}
      const downloadedAlready = isDownloaded(key);
      button.classList.toggle("downloaded", downloadedAlready);
      button.title = downloadedAlready ? label + " · İndirildi, yeniden indirmek için tıkla" : label;
      button.setAttribute("aria-label", button.title);
    };
    if (done) {
      paintable.add(button);
      button.repaint();
    }
    button.addEventListener("click", event => {
      event.preventDefault();
      if (button.classList.contains("busy")) return;
      let result;
      try {
        result = action();
      } catch (error) {
        result = Promise.reject(error);
      }
      if (!(result instanceof Promise)) return;
      /* What is being saved, named now: a carousel may have moved on by the time it is done. */
      let key = null;
      let story = false;
      let details = null;
      try {
        key = done?.key();
        story = !!done?.story?.();
        details = done?.details?.() || null;
      } catch (error) {
        console.warn("[Instagram Downloader] couldn't describe the download", error);
      }
      button.classList.add("busy");
      setIcon("busy");
      result.then(
        () => {
          /* Remembered, then painted at once, so the check mark already shows in red. */
          markDownloaded(key, story, details);
          button.classList.remove("busy");
          button.repaint();
          setIcon("done");
          setTimeout(() => {
            setIcon(iconName);
            button.repaint();
          }, 1200);
        },
        error => {
          button.classList.remove("busy");
          setIcon(iconName);
          console.error("[Instagram Downloader]", error);
          win.alert(error?.message || "İndirilemedi.");
        });
    });
    return button;
  }

  /* A shadow-root host holding bars of buttons, so Instagram's styles can't change them.
     bars: [[bar class, [[icon, label, action, done], …]], …]. */
  function makeHost(win, css, bars) {
    const doc = win.document;
    const host = doc.createElement(HOST_TAG);
    const root = host.attachShadow({ mode: "open" });
    const style = doc.createElement("style");
    style.textContent = css;
    root.append(style);
    for (const [barClass, buttons] of bars) {
      const bar = doc.createElement("div");
      bar.className = "bar " + barClass;
      for (const [iconName, label, action, done] of buttons) bar.append(makeButton(win, iconName, label, action, done));
      root.append(bar);
    }
    return host;
  }

  /* Pointer and click events stop at our buttons: tapping them doesn't pause or advance a story,
     open a post or follow a grid tile's link. */
  function isolateEvents(host) {
    for (const type of ["pointerdown", "pointerup", "mousedown", "mouseup", "touchstart", "touchend", "click", "dblclick", "contextmenu"]) {
      host.addEventListener(type, event => {
        event.stopPropagation();
        if (type === "click" || type === "dblclick") event.preventDefault();
      });
    }
  }

  /* ---------- Opening in a tab ---------- */

  const POPUPS_BLOCKED = "Yeni sekmede açmak için instagram.com'un açılır pencerelerine izin ver.";

  /* Opened at once, before any waiting, so popup blockers allow it; filled in later. A tab can be
     opened from another tab of ours (from) as well. */
  function openLoadingTab(from = window) {
    const tab = from.open("about:blank", "_blank");
    if (!tab) {
      from.alert(POPUPS_BLOCKED);
      return null;
    }
    showLoading(tab);
    return tab;
  }

  /* themed: a page that follows Instagram's light or dark mode; a photo or video tab is always
     dark. */
  function showLoading(tab, themed = false) {
    const light = themed && ftApplyTheme(tab.document).effective === "light";
    tab.document.title = "Yükleniyor…";
    tab.document.body.style.cssText =
      "margin:0;min-height:100vh;background:" + (light ? "#fafafa" : "#111") + ";color:" + (light ? "#5b6472" : "#888") +
      ";font:14px -apple-system,sans-serif;display:flex;align-items:center;justify-content:center";
    tab.document.body.textContent = "Yükleniyor…";
  }

  /* Runs the handler when a plain letter key is pressed (no Command, Ctrl or Alt). */
  function onKey(doc, letter, handler) {
    doc.addEventListener("keydown", event => {
      if (!event.metaKey && !event.ctrlKey && !event.altKey && event.key.toLowerCase() === letter) {
        event.preventDefault();
        handler();
      }
    });
  }

  /* Saves a blob from a window. The file is fetched first so the given name applies: a link to
     another site's address ignores the download name. */
  function saveBlob(win, blob, name) {
    const doc = win.document;
    const url = win.URL.createObjectURL(blob);
    const link = doc.createElement("a");
    link.href = url;
    link.download = name;
    doc.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => win.URL.revokeObjectURL(url), 60000);
  }

  /* The bottom 80 px are kept free for the tab's buttons. */
  function prepareTab(doc, title) {
    doc.title = title;
    doc.body.textContent = "";
    doc.body.style.cssText =
      "margin:0;min-height:100vh;box-sizing:border-box;padding-bottom:80px;background:#111;color:#ccc;" +
      "font:14px -apple-system,sans-serif;display:flex;align-items:center;justify-content:center";
  }

  /* The tab's buttons, fixed at the bottom centre so they stay in reach while a photo is zoomed.
     Returns the buttons so keys can press them. */
  function addTabButtons(tab, buttons) {
    const host = makeHost(tab, PILL_CSS, [["tab", buttons]]);
    host.style.cssText = "position:fixed;left:50%;bottom:20px;transform:translateX(-50%);z-index:1";
    tab.document.body.append(host);
    return [...host.shadowRoot.querySelectorAll("button")];
  }

  const extensionFromUrl = url => (pathOf(url)?.match(/\.(jpe?g|png|webp|gif|heic)$/i)?.[1] || "jpg").toLowerCase().replace("jpeg", "jpg");

  /* Shows a photo or frame in the tab, from a blob or, when the file couldn't be fetched, from
     its address. The button or S saves it. Clicking zooms to full size (twice the size for small
     photos) keeping the clicked point under the pointer; clicking again fits it. */
  function showImage(tab, { blob, url }, namePrefix) {
    if (tab.closed) return;
    const name = namePrefix + " " + fileStamp() + "." + (blob ? extensionOf(blob.type) : extensionFromUrl(url));
    const doc = tab.document;
    prepareTab(doc, name);
    const image = doc.createElement("img");
    image.src = blob ? tab.URL.createObjectURL(blob) : url;
    const fitStyle = "max-width:100vw;max-height:calc(100vh - 80px);object-fit:contain;cursor:zoom-in";
    image.style.cssText = fitStyle;
    doc.body.append(image);

    let zoomed = false;
    image.addEventListener("click", event => {
      const rect = image.getBoundingClientRect();
      const ratioX = (event.clientX - rect.left) / rect.width;
      const ratioY = (event.clientY - rect.top) / rect.height;
      zoomed = !zoomed;
      if (!zoomed) {
        doc.body.style.alignItems = doc.body.style.justifyContent = "center";
        image.style.cssText = fitStyle;
        return;
      }
      const width = Math.max(image.naturalWidth, rect.width * 2);
      /* margin:auto in the flex body keeps a zoomed photo that still fits the window centred (a
         small photo stayed where it was instead of jumping to the top), while one larger than the
         window starts at the edge and can be scrolled to every side; centring it with
         justify-content would cut off its top and left. */
      doc.body.style.alignItems = doc.body.style.justifyContent = "flex-start";
      image.style.cssText = "flex:none;margin:auto;max-width:none;max-height:none;cursor:zoom-out;width:" + width + "px";
      const zoomedRect = image.getBoundingClientRect();
      const scroller = doc.scrollingElement;
      scroller.scrollLeft = ratioX * zoomedRect.width - event.clientX;
      scroller.scrollTop = ratioY * zoomedRect.height - event.clientY;
    });

    const save = async () => {
      const file = blob || await fetchBlob(url).catch(() => {
        throw new Error("Dosya indirilemedi. Resme sağ tıklayıp \"Resmi farklı kaydet\"i seç.");
      });
      saveBlob(tab, file, name);
    };
    const [downloadButton] = addTabButtons(tab, [["download", "İndir (S)", save]]);
    onKey(doc, "s", () => downloadButton.click());
    tab.focus();
  }

  /* Fetches a photo and shows it; if it can't be fetched, it is shown from its address. The tab
     never navigates to the file itself, which some files would turn into a download. */
  function showImageUrl(tab, url, namePrefix) {
    fetchBlob(url)
      .then(blob => showImage(tab, { blob }, namePrefix))
      .catch(() => showImage(tab, { url }, namePrefix));
  }

  /* Captures a video's first frame as a PNG at the video's own resolution, waiting for the video
     to load if needed. Afterwards the video continues from where it was. A video loaded from
     another site without permission (CORS) can't be captured, which rejects. */
  function captureFirstFrame(video) {
    return new Promise((resolve, reject) => {
      const wasPlaying = !video.paused;
      const startTime = video.currentTime;
      let timer;
      const finish = (error, blob) => {
        clearTimeout(timer);
        video.removeEventListener("seeked", drawWhenReady);
        video.removeEventListener("loadeddata", start);
        try {
          video.currentTime = startTime;
          if (wasPlaying) video.play().catch(() => {});
        } catch (ignored) {}
        if (error) reject(error);
        else resolve(blob);
      };
      /* A video that has never played can draw as an empty (transparent) image; if the centre
         pixel is empty, the capture counts as failed. */
      const draw = () => {
        try {
          const canvas = document.createElement("canvas");
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          const context = canvas.getContext("2d");
          context.drawImage(video, 0, 0);
          const alpha = context.getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data[3];
          if (!alpha) throw new Error("Kare boş çıktı.");
          canvas.toBlob(blob => finish(blob ? null : new Error("Resim oluşturulamadı."), blob), "image/png");
        } catch (error) {
          finish(error);
        }
      };
      /* Seeking to 0 even when already there makes the browser prepare the first frame. It is
         drawn once ready, or after 300 ms at the latest. */
      const drawWhenReady = () => {
        let drawn = false;
        const once = () => {
          if (!drawn) {
            drawn = true;
            draw();
          }
        };
        if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(once);
        setTimeout(once, 300);
      };
      const start = () => {
        video.pause();
        video.addEventListener("seeked", drawWhenReady, { once: true });
        video.currentTime = 0;
      };
      timer = setTimeout(() => finish(new Error("Videonun ilk karesine ulaşılamadı.")), 10000);
      if (video.readyState >= 2 && video.videoWidth) start();
      else video.addEventListener("loadeddata", start, { once: true });
    });
  }

  /* Plays the video in the tab. Download (or S) saves the video; first frame (or F) saves its
     first frame, taken from the tab's player, then the video on the Instagram page, then
     Instagram's full-size cover image. */
  function showVideo(tab, url, base, source) {
    if (tab.closed) return;
    const stamp = fileStamp();
    const name = base + " " + stamp + ".mp4";
    const doc = tab.document;
    prepareTab(doc, name);

    const player = doc.createElement("video");
    /* Loaded with CORS so frames can be captured. If the server refuses, it reloads without CORS;
       if it still won't play, a message says so (the buttons keep working). */
    player.crossOrigin = "anonymous";
    player.src = url;
    player.controls = true;
    player.autoplay = true;
    player.style.cssText = "max-width:100vw;max-height:calc(100vh - 80px)";
    player.addEventListener("error", () => {
      if (player.crossOrigin) {
        player.removeAttribute("crossorigin");
        player.src = url;
      } else {
        player.replaceWith(doc.createTextNode("Bu video burada oynatılamıyor ama yine de indirilebilir."));
      }
    });
    doc.body.append(player);

    /* Browsers start a video with sound on their own only after the person has interacted with
       the page, and this tab is new. So playing is first tried with sound; if that is refused,
       the video plays muted and the sound comes on at the first click or key press in the tab. */
    const unmute = () => {
      player.muted = false;
      doc.removeEventListener("pointerdown", unmute, true);
      doc.removeEventListener("keydown", unmute, true);
    };
    const startPlaying = () => {
      player.play().catch(() => {
        player.muted = true;
        player.play().catch(() => {});
        doc.addEventListener("pointerdown", unmute, true);
        doc.addEventListener("keydown", unmute, true);
      });
    };
    player.addEventListener("loadeddata", startPlaying);

    /* Without a file that has audio, picture and audio are separate: the audio plays in sync, and
       saving joins them into one file. */
    if (source.audioUrl) {
      const audio = doc.createElement("audio");
      audio.src = source.audioUrl;
      const sync = () => {
        if (Math.abs(audio.currentTime - player.currentTime) > 0.3) audio.currentTime = player.currentTime;
      };
      player.addEventListener("play", () => {
        sync();
        audio.play().catch(() => {});
      });
      player.addEventListener("pause", () => audio.pause());
      player.addEventListener("seeked", sync);
      player.addEventListener("ratechange", () => { audio.playbackRate = player.playbackRate; });
      player.addEventListener("volumechange", () => {
        audio.volume = player.volume;
        audio.muted = player.muted;
        if (!player.paused && audio.paused) audio.play().catch(() => {});
      });
      if (!player.paused) audio.play().catch(() => {});
      doc.body.append(audio);
    }

    let file = null;
    const saveVideo = async () => {
      file = file || await fetchVideoFile(url, source.audioUrl).catch(() => {
        throw new Error("Video indirilemedi. Videoya sağ tıklayıp \"Videoyu farklı kaydet\"i seç.");
      });
      saveBlob(tab, file.video, name);
      if (file.audio) saveBlob(tab, file.audio, base + " " + stamp + " ses.m4a");
    };
    const saveFrame = () => {
      const attempts = [
        () => captureFirstFrame(player),
        () => source.video?.isConnected ? captureFirstFrame(source.video) : Promise.reject(),
        () => source.cover ? fetchBlob(source.cover) : Promise.reject(),
      ];
      return attempts.reduce((previous, attempt) => previous.catch(attempt), Promise.reject())
        .catch(() => { throw new Error("İlk kare alınamadı."); })
        .then(blob => saveBlob(tab, blob, base + " " + stamp + " ilk kare." + extensionOf(blob.type)));
    };

    /* The first frame only for stories (source.story). */
    const [downloadButton, frameButton] = addTabButtons(tab, [
      ["download", "Videoyu indir (S)", saveVideo],
      ...(source.story ? [["frame", "İlk kareyi fotoğraf olarak indir (F)", saveFrame]] : []),
    ]);
    onKey(doc, "s", () => downloadButton.click());
    if (frameButton) onKey(doc, "f", () => frameButton.click());
    tab.focus();
  }

  /* Opens a photo or video in its own tab. Must run inside the click, with no waiting first, or
     the popup blocker stops the tab. */
  function openMedia(media) {
    const tab = openLoadingTab();
    if (!tab) return;
    if (media.tagName !== "VIDEO") {
      const item = findImageItem(media);
      /* A video's cover (a story shared in messages) opens the video. */
      imageVideoSource(media).then(async source => {
        if (source) {
          return showVideo(tab, source.url, await fileBase(findUsername(media, source.item), source.item),
            { cover: source.cover, story: isStoryItem(source.item, media) });
        }
        showImageUrl(tab, largestImageUrl(media, item), await fileBase(findUsername(media, item), item));
      });
      return;
    }
    resolveVideo(media, findVideoItem(media)).then(async ({ url, audioUrl, item }) => {
      const base = await fileBase(findUsername(media, item), item);
      const candidates = item?.image_versions2?.candidates || [];
      const cover = candidates.length ? widest(candidates).url : null;
      if (url) return showVideo(tab, url, base, { video: media, cover, audioUrl, story: isStoryPage() || isStoryItem(item, media) });
      /* Without a video address, at least the first frame is shown. */
      captureFirstFrame(media)
        .catch(() => cover ? fetchBlob(cover) : Promise.reject())
        .then(blob => showImage(tab, { blob }, base + " ilk kare"))
        .catch(() => {
          if (!tab.closed) tab.close();
          alert("Video veya ilk karesi alınamadı. Video oynamaya başlayınca yeniden dene.");
        });
    });
  }

  /* ---------- Downloading ---------- */

  async function downloadMedia(media) {
    const stamp = fileStamp();
    if (media.tagName === "VIDEO") {
      const { url, audioUrl, item } = await resolveVideo(media, findVideoItem(media));
      if (!url) throw new Error("Videonun adresi bulunamadı. Video oynamaya başlayınca yeniden dene.");
      const base = await fileBase(findUsername(media, item), item);
      /* Picture and sound in separate files are joined into one. */
      const file = await fetchVideoFile(url, audioUrl);
      saveBlob(window, file.video, base + " " + stamp + ".mp4");
      if (file.audio) saveBlob(window, file.audio, base + " " + stamp + " ses.m4a");
      return;
    }
    /* A video's cover saves the video. */
    const source = await imageVideoSource(media);
    if (source) {
      const base = await fileBase(findUsername(media, source.item), source.item);
      saveBlob(window, await fetchBlob(source.url), base + " " + stamp + ".mp4");
      return;
    }
    const item = findImageItem(media);
    const blob = await fetchBlob(largestImageUrl(media, item));
    const base = await fileBase(findUsername(media, item), item);
    saveBlob(window, blob, base + " " + stamp + "." + extensionOf(blob.type));
  }

  const activeCarouselDownloads = new Set();

  async function downloadCarousel({ code, pk, post }, onProgress) {
    if (activeCarouselDownloads.has(code)) return;
    activeCarouselDownloads.add(code);
    const isComplete = candidate => candidate?.carousel_media?.length > 1 &&
      candidate.carousel_media.length >= (candidate.carousel_media_count || 0);
    const isVideo = item => item.media_type === 2 || !!(item.video_versions?.length || item.video_dash_manifest);
    try {
      if (!isComplete(post) || post.carousel_media.some(item =>
        isVideo(item) ? !item.video_versions?.length : !item.image_versions2?.candidates?.length)) {
        const fetched = (await fetchMediaInfo(pk)).find(item => item.code === code || keyOfItem(item) === "m:" + pk);
        if (isComplete(fetched)) post = fetched;
      }
      if (!isComplete(post)) throw new Error("Bu gönderinin tüm slaytları yüklenemedi.");
      const items = post.carousel_media;
      const user = post.user || post.owner;
      const owner = user?.username || "";
      const stamp = post.taken_at ? fileStamp(new Date(post.taken_at * 1000)) : code;
      const base = [owner, stamp].filter(Boolean).join(" ");
      const link = "https://www.instagram.com/p/" + code + "/";
      let failed = 0;
      onProgress(0, items.length);
      for (const [index, item] of items.entries()) {
        const name = base + " " + String(index + 1).padStart(2, "0");
        const media = storyMedia(item);
        const video = isVideo(item);
        try {
          if (video) {
            const manifest = item.video_dash_manifest;
            const url = media.video || (manifest && bestDashUrl(manifest));
            if (!url) throw new Error("Videonun adresi bulunamadı.");
            const file = await fetchVideoFile(url, !media.video && dashAudioUrl(manifest));
            saveBlob(window, file.video, name + ".mp4");
            if (file.audio) saveBlob(window, file.audio, name + " ses.m4a");
          } else {
            if (!media.image) throw new Error("Fotoğrafın adresi bulunamadı.");
            const blob = await fetchBlob(media.image);
            saveBlob(window, blob, name + "." + extensionOf(blob.type));
          }
          markDownloaded(media.key || (!video && "f:" + fileOf(media.image)), false, {
            owner, name: user?.full_name || "", text: (post.caption?.text || "").trim(), link,
            kind: (video ? "Video " : "Fotoğraf ") + (index + 1) + "/" + items.length, picture: media.image,
          });
        } catch (error) {
          failed++;
          console.warn("[Instagram Downloader] Couldn't download slide " + (index + 1), error);
        }
        onProgress(index + 1, items.length);
        if (index + 1 < items.length) await waitIn(window, 400);
      }
      repaintAll();
      toast(failed ? items.length + " slayttan " + failed + " tanesi indirilemedi." :
        items.length + " slayt indirilmek üzere tarayıcıya gönderildi.");
    } finally {
      activeCarouselDownloads.delete(code);
    }
  }

  /* The cover of a video shown as a preview (a tile linking to its post, such as Explore's
     playing Reel tiles): the picture Instagram shows for it before it plays. */
  async function downloadVideoCover(video) {
    let item = findVideoItem(video);
    if (!item?.image_versions2?.candidates?.length) item = (await resolveVideo(video, item)).item || item;
    const candidates = item?.image_versions2?.candidates || [];
    const url = candidates.length ? widest(candidates).url : video.poster || null;
    if (!url) throw new Error("Bu videonun kapağı bulunamadı.");
    const blob = await fetchBlob(url);
    const base = await fileBase(findUsername(video, item), item);
    saveBlob(window, blob, base + " " + fileStamp() + " kapak." + extensionOf(blob.type));
  }

  /* A preview: media inside a link to its post or Reel (grid and Explore tiles). */
  const isPreview = media => !!media.closest('a[href*="/p/"], a[href*="/reel/"]');

  /* The first frame of a video from its address, through a copy of the video loaded with
     permission to read its pixels (CORS). */
  async function firstFrameOfUrl(url) {
    const probe = document.createElement("video");
    probe.crossOrigin = "anonymous";
    probe.muted = true;
    probe.preload = "auto";
    probe.src = url;
    try {
      return await captureFirstFrame(probe).catch(() => {
        throw new Error("İlk kare alınamadı.");
      });
    } finally {
      probe.removeAttribute("src");
      probe.load();
    }
  }

  /* The first frame of the video an image stands for. */
  async function downloadImageVideoFrame(image) {
    const source = await imageVideoSource(image);
    if (!source) throw new Error("Bu bir video değil.");
    const blob = await firstFrameOfUrl(source.url);
    const base = await fileBase(findUsername(image, source.item), source.item);
    saveBlob(window, blob, base + " " + fileStamp() + " ilk kare." + extensionOf(blob.type));
  }

  /* The cover of the video an image stands for (a Reel shared in messages): the full-size
     picture Instagram shows before the video plays. */
  async function downloadImageVideoCover(image) {
    const source = await imageVideoSource(image);
    if (!source?.cover) throw new Error("Bu videonun kapağı bulunamadı.");
    const blob = await fetchBlob(source.cover);
    const base = await fileBase(findUsername(image, source.item), source.item);
    saveBlob(window, blob, base + " " + fileStamp() + " kapak." + extensionOf(blob.type));
  }

  /* The video an image stands for, when the image is a video's cover: a story video shared in
     messages shows only its cover. Found in Instagram's data for the image, or else, for an
     image linking to a story (/stories/name/ID/), from the media info endpoint. Null for a
     photo. Worked out once per image. */
  /* The code of a Reel or post an image stands for, from a link around it or from Instagram's
     data for it and the elements around it: a shared Reel in messages carries the Reel's
     address (/reel/CODE/) or its code there, not the Reel itself. */
  function linkedPostCode(image) {
    const fromLink = codeOfPath(image.closest('a[href*="/reel/"], a[href*="/p/"]')?.getAttribute("href"));
    if (fromLink) return fromLink;
    const pattern = /(?:instagram\.com)?\/(?:reels?|p)\/([A-Za-z0-9_-]{6,})/;
    const skippedKeys = new Set(["_owner", "return", "child", "sibling", "stateNode", "alternate", "children"]);
    const seen = new Set();
    let found = null;
    const visit = (value, depth) => {
      if (found || value == null || depth > 5) return;
      if (typeof value === "string") {
        found = value.match(pattern)?.[1] || null;
        return;
      }
      if (typeof value !== "object" || value instanceof Node || seen.has(value) || seen.size > 4000) return;
      seen.add(value);
      if (typeof value.code === "string" && /^[A-Za-z0-9_-]{6,}$/.test(value.code) && (value.media_type || value.product_type || value.image_versions2)) {
        found = value.code;
        return;
      }
      for (const key in value) {
        if (skippedKeys.has(key)) continue;
        try {
          visit(value[key], depth + 1);
        } catch (error) {}
        if (found) return;
      }
    };
    try {
      let fiber = getReactFiber(image);
      for (let level = 0; fiber && level < 15 && !found; level++, fiber = fiber.return) visit(fiber.memoizedProps, 0);
    } catch (error) {}
    return found;
  }

  const imageVideoSources = new WeakMap();
  function imageVideoSource(image) {
    if (!imageVideoSources.has(image)) {
      imageVideoSources.set(image, (async () => {
        let item = findImageItem(image);
        if (!item?.video_versions?.length) {
          /* The media id: a story link's, or that of a video or Reel known from the data without
             its video address (a Reel shared in messages). */
          const isVideo = item && (item.media_type === 2 || item.product_type === "clips");
          const storyLink = image.closest('a[href*="/stories/"]');
          let id = storyLink?.getAttribute("href").match(/\/stories\/[^/]+\/(\d+)/)?.[1] ||
            (isVideo ? String(item.pk || String(item.id || "").split("_")[0] || (item.code ? shortcodeToPk(item.code) : "")) : "");
          /* Otherwise the Reel or post the image stands for, by its code. As that code is looked
             for around the image, it is only used if the Reel's cover is the image's own file. */
          let mustMatch = false;
          if (!id && !storyLink) {
            const code = linkedPostCode(image);
            if (code) {
              id = shortcodeToPk(code);
              mustMatch = true;
            }
          }
          if (id && /^\d+$/.test(id)) {
            const data = await fetch("/api/v1/media/" + id + "/info/", { credentials: "include", headers: { "X-IG-App-ID": APP_ID } })
              .then(response => response.ok ? response.json() : null)
              .catch(() => null);
            const fetched = data?.items?.[0];
            const file = fileOf(image.currentSrc || image.src);
            const sameCover = candidate => fileOf(candidate.url) === file;
            if (fetched && (!mustMatch || [fetched, ...(fetched.carousel_media || [])]
              .some(part => (part.image_versions2?.candidates || []).some(sameCover)))) item = fetched;
          }
        }
        if (!item?.video_versions?.length) return null;
        const covers = item.image_versions2?.candidates || [];
        return { item, url: widest(item.video_versions).url, cover: covers.length ? widest(covers).url : null };
      })().catch(() => null));
    }
    return imageVideoSources.get(image);
  }

  /* A story video's first frame; failing that, Instagram's full-size cover image for the story. */
  async function downloadFirstFrame(video) {
    const stamp = fileStamp();
    let item = findVideoItem(video);
    let blob;
    try {
      blob = await captureFirstFrame(video);
    } catch (error) {
      item = (await resolveVideo(video, item)).item || item;
      const candidates = item?.image_versions2?.candidates || [];
      if (!candidates.length) throw new Error("İlk kare alınamadı.");
      blob = await fetchBlob(widest(candidates).url);
    }
    const base = await fileBase(findUsername(video, item), item);
    saveBlob(window, blob, base + " " + stamp + " ilk kare." + extensionOf(blob.type));
  }

  /* ---------- Reel tiles ---------- */

  /* A profile's Reels tab shows each Reel as a link whose cover is a background picture: there
     is no photo or video in the page to take. Each Reel's details are fetched by its code, once,
     when one of its buttons is used. */
  const REEL_TILE = 'a[href*="/reel/"]';

  /* The Reel tile a photo or video belongs to: a link to a Reel that it fills (at least half of
     it), such as a tile of a profile's posts grid or of Explore. Null for anything else. */
  function reelTileOf(media) {
    const link = media.closest(REEL_TILE);
    if (!link) return null;
    const box = link.getBoundingClientRect();
    const rect = media.getBoundingClientRect();
    return box.width >= 80 && box.height >= 80 && rect.width * rect.height >= box.width * box.height * 0.5 ? link : null;
  }
  const reelInfos = new Map();
  function reelTileSource(link) {
    const code = link.getAttribute("href").match(/\/reel\/([A-Za-z0-9_-]+)/)?.[1];
    if (!code) return Promise.reject(new Error("Bu Reels videosu bulunamadı."));
    if (!reelInfos.has(code)) {
      reelInfos.set(code, fetch("/api/v1/media/" + shortcodeToPk(code) + "/info/", { credentials: "include", headers: { "X-IG-App-ID": APP_ID } })
        .then(response => response.ok ? response.json() : null)
        .then(async data => {
          const item = data?.items?.[0];
          if (!item) throw new Error("Instagram bu Reels videosunu vermedi. Biraz sonra yeniden dene.");
          const videos = item.video_versions || [];
          const covers = item.image_versions2?.candidates || [];
          const username = item.user?.username || profileOfPage() || "instagram";
          return {
            item,
            video: videos.length ? widest(videos).url : null,
            cover: covers.length ? widest(covers).url : null,
            base: await fileBase(username, item),
          };
        })
        .catch(error => {
          reelInfos.delete(code);
          throw error;
        }));
    }
    return reelInfos.get(code);
  }

  function openReelTile(link) {
    const tab = openLoadingTab();
    if (!tab) return;
    reelTileSource(link).then(({ video, cover, base }) => {
      if (video) showVideo(tab, video, base, { cover, story: false });
      else if (cover) showImageUrl(tab, cover, base + " kapak");
      else throw new Error("Bu Reels'in videosu bulunamadı.");
    }).catch(error => {
      if (!tab.closed) tab.close();
      alert(error.message);
    });
  }

  async function downloadReelTile(link) {
    const { video, base } = await reelTileSource(link);
    if (!video) throw new Error("Bu Reels'in videosu bulunamadı.");
    saveBlob(window, await fetchBlob(video), base + " " + fileStamp() + ".mp4");
  }

  async function downloadReelTileCover(link) {
    const { cover, base } = await reelTileSource(link);
    if (!cover) throw new Error("Bu Reels'in kapağı bulunamadı.");
    const blob = await fetchBlob(cover);
    saveBlob(window, blob, base + " " + fileStamp() + " kapak." + extensionOf(blob.type));
  }

  /* ---------- Profile pictures ---------- */

  /* The large profile picture on a profile page ("…'s profile picture", or its translation; on
     the viewer's own profile "Change profile photo", or its translation). */
  function isAvatar(image) {
    return /profile (picture|photo)|profil (resmi|fotoğraf)|foto (del|de|do) perfil|photo de profil|profilbild|profilfoto|(immagine|foto) del profilo/i.test(image.alt || "") &&
      image.getBoundingClientRect().width >= 80 &&
      !!image.closest("header") && !image.closest(HIGHLIGHT_LINK);
  }

  /* The largest profile picture (up to 1080 px). The account id comes from the profile page and
     the picture from Instagram's profile query; null if it doesn't answer. */
  async function fetchHdAvatarUrl(username) {
    try {
      const html = await fetchProfilePage(username);
      const pk = html.match(/"profile_id":"(\d+)"/)?.[1];
      if (!pk) return null;
      const { user } = await fetchProfileById(pk);
      if (user?.username !== username) return null;
      return user.hd_profile_pic_url_info?.url || user.profile_pic_url_hd || null;
    } catch (error) {
      return null;
    }
  }

  /* This account's 320 px profile picture from the data embedded in the page, if present. */
  function pageDataAvatarUrl(username) {
    let found = null;
    const walk = (value, depth) => {
      if (found || !value || typeof value !== "object" || depth > 60) return;
      if (value.username === username && value.profile_pic_url_hd) found = value.profile_pic_url_hd;
      for (const key in value) walk(value[key], depth + 1);
    };
    for (const script of document.querySelectorAll('script[type="application/json"]')) {
      if (!script.textContent.includes("profile_pic_url_hd")) continue;
      try {
        walk(JSON.parse(script.textContent), 0);
      } catch (error) {}
    }
    return found;
  }

  async function avatarSource(image) {
    const username = profileOfPage() || "instagram";
    const url = (await fetchHdAvatarUrl(username)) || pageDataAvatarUrl(username) || largestImageUrl(image, null);
    return { username, url };
  }

  async function downloadAvatar(image) {
    const { username, url } = await avatarSource(image);
    const blob = await fetchBlob(url);
    const base = await fileBase(username, null);
    saveBlob(window, blob, base + " profil fotoğrafı " + fileStamp() + "." + extensionOf(blob.type));
  }

  function openAvatar(image) {
    const tab = openLoadingTab();
    if (!tab) return;
    avatarSource(image).then(async ({ username, url }) => showImageUrl(tab, url, (await fileBase(username, null)) + " profil fotoğrafı"));
  }

  /* ---------- Highlight covers ---------- */

  /* The circles of a profile's highlights link to /stories/highlights/ID/. */
  const HIGHLIGHT_LINK = 'a[href*="/stories/highlights/"]';

  /* A highlight's cover at full size. The circle shows a 150 px crop, but the highlight's own page
     names the same file, uncropped and at full size, as its preview image (og:image). That is
     used when it is the same file as the circle's; otherwise the circle's own picture. */
  const highlightCovers = new Map();
  const highlightIdOf = link => link.getAttribute("href")?.match(/highlights\/(\d+)/)?.[1] || null;
  function highlightCoverUrl(id, shown) {
    if (!id) return Promise.resolve(shown);
    if (!highlightCovers.has(id)) {
      highlightCovers.set(id, fetch("/stories/highlights/" + id + "/", { credentials: "include" })
        .then(response => response.ok ? response.text() : "")
        .then(html => {
          const preview = new DOMParser().parseFromString(html, "text/html").querySelector('meta[property="og:image"]')?.content;
          return preview && shown && fileOf(preview) === fileOf(shown) ? preview : shown;
        })
        .catch(() => shown));
    }
    return highlightCovers.get(id);
  }

  /* "username (Display Name) highlight Title". */
  async function highlightFileBase(link) {
    const username = profileOfPage() || "instagram";
    const title = cleanName(link.textContent);
    return (await fileBase(username, null)) + " öne çıkan" + (title ? " " + title : "");
  }

  function openHighlightCover(link) {
    const tab = openLoadingTab();
    if (!tab) return;
    const image = link.querySelector("img");
    Promise.all([highlightCoverUrl(highlightIdOf(link), image ? largestImageUrl(image, null) : null), highlightFileBase(link)])
      .then(([url, base]) => showImageUrl(tab, url, base + " kapak"));
  }

  /* ---------- All highlights in one tab ---------- */

  /* The request Instagram's own story viewer sends for highlights: a GraphQL query identified by
     its doc_id. It needs the page's session tokens (fb_dtsg and lsd) and the query's name in both
     the body and a header; without them Instagram answers "Not Found" or with an HTML page. */
  const HIGHLIGHTS_QUERY = {
    docId: "39990577387253622",
    name: "PolarisStoriesV3HighlightsPageQuery",
    root: "xdt_api__v1__feed__reels_media__connection",
  };

  /* Highlights asked for per request, and the pause between requests: few and slow enough that
     Instagram doesn't refuse with "too many requests" (429). */
  const HIGHLIGHTS_PER_REQUEST = 3;
  const HIGHLIGHTS_PAUSE = 1500;

  /* The session tokens, from the page's own scripts or, failing that, from a fresh copy of the
     home page. */
  let sessionTokens = null;
  async function pageTokens(fresh = false) {
    const find = text => ({
      dtsg: text.match(/"DTSGInitialData",\[\],\{"token":"([^"]+)"/)?.[1] || null,
      lsd: text.match(/"LSD",\[\],\{"token":"([^"]+)"/)?.[1] || null,
    });
    if (fresh || !sessionTokens?.dtsg) {
      let tokens = fresh ? { dtsg: null } : find([...document.scripts].map(script => script.textContent).join("\n"));
      if (!tokens.dtsg) tokens = find(await fetch("/", { credentials: "include" }).then(response => response.text()).catch(() => ""));
      sessionTokens = tokens;
    }
    return sessionTokens;
  }

  /* Runs one of Instagram's GraphQL queries and returns its connection (edges and page_info).
     Busy answers (429, server errors) are retried twice after a longer pause (waiting in tab as
     well, see waitIn). Any other failure is retried once with fresh session tokens, as the ones
     read earlier may have expired while the page stayed open. what names the content in error
     messages. */
  async function graphqlConnection(query, variables, what, tab = null) {
    let refreshed = false;
    for (let attempt = 0; ; attempt++) {
      const { dtsg, lsd } = await pageTokens(refreshed);
      if (!dtsg) throw new Error("Instagram oturumu okunamadı. Sayfayı yenileyip yeniden dene.");
      const response = await graphqlRequest(query, variables, dtsg, lsd).catch(() => null);
      let data = null;
      try {
        data = response ? JSON.parse(await response.text()) : null;
      } catch (error) {}
      const connection = data?.data?.[query.root];
      if (connection?.edges) return connection;
      const status = response?.status || 0;
      if (attempt < 2 && (status === 429 || status >= 500)) {
        await waitIn(tab, 10000 * (attempt + 1));
        continue;
      }
      if (!refreshed && status !== 429) {
        refreshed = true;
        continue;
      }
      throw new Error(status === 429
        ? "Instagram çok fazla istek nedeniyle bir süre yanıt vermiyor. Birkaç dakika sonra yeniden dene."
        : "Instagram " + what + " vermedi" + (data?.errors?.[0]?.summary ? " (" + data.errors[0].summary + ")" : "") + ".");
    }
  }

  function graphqlRequest(query, variables, dtsg, lsd) {
    const body = new URLSearchParams({
      fb_dtsg: dtsg,
      lsd: lsd || "",
      fb_api_caller_class: "RelayModern",
      fb_api_req_friendly_name: query.name,
      server_timestamps: "true",
      doc_id: query.docId,
      variables: JSON.stringify(variables),
    });
    const headers = {
      "Content-Type": "application/x-www-form-urlencoded",
      "X-CSRFToken": document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/)?.[1] || "",
      "X-IG-App-ID": APP_ID,
      "X-FB-Friendly-Name": query.name,
      ...(lsd ? { "X-FB-LSD": lsd } : {}),
    };
    return fetch("/graphql/query", { method: "POST", credentials: "include", headers, body });
  }

  /* The request Instagram's profile page sends for an account, by its ID. The older addresses for
     this (web_profile_info, /users/<id>/info/) no longer answer (December 2026). */
  const PROFILE_QUERY = { docId: "29442174885450179", name: "PolarisProfilePageContentQuery" };
  const PROFILE_VARIABLES = {
    enable_integrity_filters: true,
    __relay_internal__pv__PolarisCannesGuardianExperienceEnabledrelayprovider: true,
    __relay_internal__pv__PolarisCASB976ProfileEnabledrelayprovider: false,
    __relay_internal__pv__PolarisProfileInformTreatmentBannerEnabledrelayprovider: false,
    __relay_internal__pv__PolarisWebSchoolsEnabledrelayprovider: false,
    __relay_internal__pv__PolarisProfileRingsGradientEnabledrelayprovider: true,
    __relay_internal__pv__PolarisLegalReportEnabledrelayprovider: false,
    __relay_internal__pv__PolarisRepostsConsumptionEnabledrelayprovider: true,
    __relay_internal__pv__PolarisShortDramaEnabledrelayprovider: true,
  };
  /* Instagram's error codes: an ID it has no account for, and too many requests. */
  const NO_SUCH_ACCOUNT = 1675030;
  const TOO_MANY_QUERIES = 1675004;

  /* An account by its ID: { user }, { missing: true } (Instagram has no such account to show; see
     profileQueryWorks) or { errorKind }: "auth", "rate_limit", "server" or "changed" (an answer
     that isn't understood, as when Instagram retires the query). */
  async function fetchProfileById(id) {
    for (const fresh of [false, true]) {
      const { dtsg, lsd } = await pageTokens(fresh);
      if (!dtsg) return { errorKind: "auth" };
      const response = await graphqlRequest(PROFILE_QUERY, { ...PROFILE_VARIABLES, id: String(id) }, dtsg, lsd).catch(() => null);
      if (!response || response.status >= 500) return { errorKind: "server" };
      if (response.status === 429) return { errorKind: "rate_limit" };
      let answer = null;
      try {
        answer = JSON.parse(await response.text());
      } catch (error) {}
      const user = answer?.data?.user;
      if (user) return String(user.pk ?? user.id) === String(id) ? { user } : { errorKind: "changed" };
      const codes = (answer?.errors || []).map(error => error.code);
      if (codes.includes(TOO_MANY_QUERIES)) return { errorKind: "rate_limit" };
      if (codes.includes(NO_SUCH_ACCOUNT) || answer?.data?.user === null) return { missing: true };
      /* Expired tokens look like any other refusal: once more with new ones. */
    }
    return { errorKind: "changed" };
  }

  /* "No such account" is a general error, so it only counts while the same query does find an
     account that certainly exists: the viewer's own. Remembered for five minutes. */
  let profileQuerySeenAt = 0;
  async function profileQueryWorks() {
    if (Date.now() - profileQuerySeenAt < 5 * 60 * 1000) return true;
    const viewer = await ftEnsureViewerId();
    if (!viewer || !(await fetchProfileById(viewer)).user) return false;
    profileQuerySeenAt = Date.now();
    return true;
  }

  /* The highlights with these ids, each with its title and stories, in the order asked. */
  async function fetchHighlightReels(ids, tab) {
    const reelIds = ids.map(id => "highlight:" + id);
    const connection = await graphqlConnection(HIGHLIGHTS_QUERY, {
      initial_reel_id: reelIds[0],
      reel_ids: reelIds,
      first: reelIds.length,
      __relay_internal__pv__PolarisCommunityNoteStoriesLabelEnabledrelayprovider: true,
    }, "öne çıkanları", tab);
    return connection.edges.map(edge => edge.node);
  }

  /* A story's or post's photo and, for a video, its video: the largest files Instagram has. */
  function storyMedia(item) {
    const image = widest(item.image_versions2?.candidates || []);
    const video = item.video_versions?.length ? widest(item.video_versions) : null;
    return {
      image: image?.url || null,
      video: video?.url || null,
      width: item.original_width || image?.width || 0,
      height: item.original_height || image?.height || 0,
      taken: item.taken_at ? new Date(item.taken_at * 1000) : null,
      key: keyOfItem(item),
    };
  }

  const HIGHLIGHT_LIST_QUERY = {
    docId: "29801247896135976",
    name: "PolarisProfileStoryHighlightsTrayContentQuery",
    root: "highlights",
  };
  /* Every highlight of the profile, as Instagram lists them: id, title and cropped cover, in the
     profile's order. The row on the page can't be relied on for this: it holds only the circles
     in sight and a few around them. null if Instagram doesn't answer. */
  async function fetchHighlightList(username) {
    const id = (await profileInfo(username))?.id;
    if (!id) return null;
    const { edges } = await graphqlConnection(HIGHLIGHT_LIST_QUERY, { first: "100", user_id: id }, "öne çıkanların listesini");
    return edges.map(({ node }) => ({
      id: String(node?.id || "").replace(/^highlight:/, ""),
      title: node?.title || "",
      picture: node?.cover_media?.cropped_image_version?.url || null,
    })).filter(reel => /^\d+$/.test(reel.id));
  }

  /* The profile's highlight circles, one per highlight, in the order shown. */
  function highlightLinksIn(tray) {
    const seen = new Set();
    return [...tray.querySelectorAll(HIGHLIGHT_LINK)].filter(link => {
      const id = link.getAttribute("href").match(/highlights\/(\d+)/)?.[1];
      if (!id || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  }

  const GALLERY_CSS = [
    ":root{--g-bg:#111;--g-text:#ddd;--g-strong:#fff;--g-muted:#888;--g-link:#8ab4f8;--g-tile:#1d1d1d;--g-thumb:#222;--g-card:#181818;",
    "--g-multi:#161a22;--g-multi-line:rgba(138,180,248,.4);--g-count:#a8c7fa;--g-count-bg:rgba(138,180,248,.18);--g-media:#0b0b0b;--g-btn:#222;--g-line:#333}",
    ":root[data-ft-theme='light']{--g-bg:#fafafa;--g-text:#262626;--g-strong:#111;--g-muted:#5b6472;--g-link:#0064e0;--g-tile:#fff;--g-thumb:#e5e7eb;--g-card:#fff;",
    "--g-multi:#eff6ff;--g-multi-line:rgba(0,100,224,.35);--g-count:#0052b8;--g-count-bg:rgba(0,100,224,.12);--g-media:#f0f1f3;--g-btn:#fff;--g-line:#d5dae2}",
    "body{margin:0;background:var(--g-bg);color:var(--g-text);font:14px -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif}",
    "main{max-width:1600px;margin:0 auto;padding:28px 28px 80px}",
    "h1{margin:0 0 4px;font-size:22px;font-weight:600;color:var(--g-strong)}",
    ".ft-btn{margin-left:12px;padding:6px 12px;border:1px solid var(--g-line);border-radius:999px;background:var(--g-btn);color:var(--g-text);font:600 12px/1.2 inherit;font-family:inherit;cursor:pointer;vertical-align:middle}",
    ".ft-btn:hover{border-color:var(--g-muted)}",
    "h1 a{margin-left:12px;font-size:14px;color:var(--g-link);text-decoration:none;white-space:nowrap}",
    "h1 a:hover{text-decoration:underline}",
    ".status{color:var(--g-muted);margin-bottom:24px}",
    "section{margin:0 0 40px}",
    ".head{display:flex;align-items:center;gap:14px;margin:0 0 12px;position:sticky;top:0;z-index:2;padding:10px 0;background:var(--g-bg)}",
    ".head img{width:44px;height:44px;border-radius:50%;object-fit:cover;background:var(--g-thumb)}",
    "h2{margin:0;font-size:17px;font-weight:600;color:var(--g-strong)}",
    ".count{color:var(--g-muted);font-size:13px}",
    ".grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:12px;align-items:start}",
    ".tile{position:relative;border-radius:10px;overflow:hidden;background:var(--g-tile)}",
    ".tile img,.tile video{display:block;width:100%;height:auto;background:var(--g-tile)}",
    ".tile img{cursor:zoom-in}",
    ".tile instagram-downloader{position:absolute;inset:0;pointer-events:none;opacity:0;transition:opacity .15s}",
    ".tile:hover instagram-downloader,.tile:has(:focus-visible) instagram-downloader{opacity:1}",
    ".label{position:absolute;right:8px;top:8px;padding:2px 8px;border-radius:999px;background:rgba(0,0,0,.55);color:#fff;font-size:12px;pointer-events:none}",
    ".info{padding:6px 10px 8px;color:var(--g-muted);font-size:12px;display:flex;justify-content:space-between;gap:8px}",
    ".note{color:var(--g-muted);padding:8px 0}",
    ".filter{display:inline-flex;align-items:center;gap:6px;margin:-12px 0 24px;color:var(--g-text);cursor:pointer;user-select:none}",
    "main.only-multi .post.single{display:none}",
    /* Posts: a dense grid of cards, each as many cells wide as it has photos (set by layoutPosts);
       every photo in a 4:5 box like Instagram's grid, shown whole. */
    ".posts{--cell:190px;display:grid;grid-template-columns:repeat(var(--columns,4),minmax(0,1fr));grid-auto-flow:row dense;gap:14px}",
    ".post{min-width:0;padding:8px;border-radius:12px;background:var(--g-card)}",
    ".post.multi{background:var(--g-multi);box-shadow:inset 0 0 0 1px var(--g-multi-line)}",
    ".post-head{display:flex;align-items:center;gap:8px;min-height:30px;margin:0 2px 8px;font-size:12px;color:var(--g-muted)}",
    ".post-head .date{color:var(--g-strong);font-weight:600;white-space:nowrap}",
    ".post-head .items-count{padding:1px 7px;border-radius:999px;background:var(--g-count-bg);color:var(--g-count);font-weight:600}",
    ".post-head .spacer{flex:1}",
    ".post-head a{color:var(--g-link);text-decoration:none;white-space:nowrap}",
    ".post-head instagram-downloader{margin-left:0!important}",
    ".post .grid{grid-template-columns:repeat(var(--span,1),minmax(0,1fr));gap:8px}",
    ".post .tile img,.post .tile video{aspect-ratio:4/5!important;object-fit:contain;background:var(--g-media)}",
    ".post .info{display:none}",
    ".titles{min-width:0}",
    ".count{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:70vw}",
  ].join("");

  /* One photo or video in a gallery tab (highlights or posts), at its full resolution, with open
     and download buttons on hover. Clicking a photo opens it in its own tab, where it can be zoomed. */
  function mediaTile(tab, media, name, label, { withCover = false, story = false } = {}) {
    const doc = tab.document;
    const tile = doc.createElement("div");
    tile.className = "tile";
    let element;
    if (media.video) {
      element = doc.createElement("video");
      element.controls = true;
      element.preload = "none";
      element.playsInline = true;
      if (media.image) element.poster = media.image;
      element.src = media.video;
    } else {
      element = doc.createElement("img");
      element.loading = "lazy";
      element.decoding = "async";
      element.src = media.image;
      element.addEventListener("click", () => openOne());
    }
    if (media.width && media.height) element.style.aspectRatio = media.width + " / " + media.height;
    tile.append(element);

    const openOne = () => {
      const opened = openLoadingTab(tab);
      if (!opened) return;
      if (media.video) showVideo(opened, media.video, name, { cover: media.image, story });
      else showImageUrl(opened, media.image, name);
    };
    const save = async () => {
      if (media.video) return saveBlob(tab, await fetchBlob(media.video), name + ".mp4");
      const blob = await fetchBlob(media.image);
      saveBlob(tab, blob, name + "." + extensionOf(blob.type));
    };
    /* Saving from the tile's button or a "download all" button remembers it the same way. */
    tile.save = async () => {
      await save();
      markDownloaded(media.key, story, media.details ? { ...media.details, picture: media.image } : null);
      tile.querySelector(HOST_TAG)?.shadowRoot?.querySelectorAll("button").forEach(button => button.repaint?.());
    };
    /* A video's first frame at the video's own resolution, from a copy of the video loaded with
       permission to read its pixels (CORS); failing that, Instagram's full-size cover image for
       the story. */
    const saveFrame = async () => {
      const probe = document.createElement("video");
      probe.crossOrigin = "anonymous";
      probe.muted = true;
      probe.preload = "auto";
      probe.src = media.video;
      let blob;
      try {
        blob = await captureFirstFrame(probe);
      } catch (error) {
        if (!media.image) throw new Error("İlk kare alınamadı.");
        blob = await fetchBlob(media.image);
      } finally {
        probe.removeAttribute("src");
        probe.load();
      }
      saveBlob(tab, blob, name + " ilk kare." + extensionOf(blob.type));
    };
    /* A post video's cover (Reels): the picture shown before it plays. */
    const saveCover = async () => {
      const blob = await fetchBlob(media.image);
      saveBlob(tab, blob, name + " kapak." + extensionOf(blob.type));
    };
    const host = makeHost(tab, PILL_CSS, [["post", [
      ["open", "Yeni sekmede aç", openOne],
      ...(media.video && story ? [["frame", "İlk kareyi fotoğraf olarak indir", saveFrame]] : []),
      ...(media.video && media.image && withCover ? [["cover", "Kapağı indir", saveCover]] : []),
      ["download", media.video ? "Videoyu indir" : "Fotoğrafı indir", save, media.key ? {
        key: () => media.key, story: () => story, details: () => media.details ? { ...media.details, picture: media.image } : null,
      } : null],
    ]]]);
    tile.append(host);

    if (label) {
      const badge = doc.createElement("span");
      badge.className = "label";
      badge.textContent = label;
      tile.append(badge);
    }
    const info = doc.createElement("div");
    info.className = "info";
    const when = doc.createElement("span");
    when.textContent = media.taken ? media.taken.toLocaleString("tr-TR") : "";
    const size = doc.createElement("span");
    size.textContent = media.width && media.height ? media.width + "×" + media.height : "";
    info.append(when, size);
    /* Where the line below is hidden (post cards), the size shows on hover. */
    if (size.textContent) tile.title = size.textContent;
    if (when.textContent || size.textContent) tile.append(info);
    return tile;
  }

  /* ---------- Gallery tabs: shared parts ---------- */

  /* The userscript opens a gallery at an address of its own and runs in that tab (see
     galleryOfPage), so it keeps loading after the profile's tab is closed or moves on, and can be
     reloaded or bookmarked. A bookmarklet isn't there in a new tab, so it fills an empty tab from
     this one. The address is on Instagram's own site, which the gallery's requests need, but
     answers with an empty page, so nothing shows before the gallery. Earlier versions used
     robots.txt, whose text flashed; those addresses still work. */
  const GALLERY_PAGE = "/ajax/bz#instagram-downloader/";
  const onGalleryPath = () => typeof location !== "undefined" && /^\/(?:ajax\/bz|robots\.txt)$/.test(location.pathname);
  function openGalleryPage(kind, username) {
    ftSyncInstagramTheme();
    if (!window.open(GALLERY_PAGE + kind + "/" + username, "_blank")) alert(POPUPS_BLOCKED);
  }

  /* The gallery or tracker this tab's address asks for: { kind: "posts" | "highlights" | "follows",
     username }, or null. */
  function galleryOfPage() {
    if (!onGalleryPath()) return null;
    const full = location.hash;
    const [, kind, username] = full.match(/^#instagram-downloader\/(posts|highlights)\/([A-Za-z0-9._]+)$/) || [];
    if (kind) return { kind, username };
    const followsMatch = full.match(/^#instagram-downloader\/follows(?:\/(id:\d+|[A-Za-z0-9._]+))?$/);
    if (followsMatch) return { kind: "follows", username: followsMatch[1] || null };
    return null;
  }

  function showGalleryOfPage({ kind, username }) {
    showLoading(window, true);
    if (kind === "follows") {
      if (!window.__ftHashBound) {
        window.__ftHashBound = true;
        window.addEventListener("hashchange", () => {
          const next = galleryOfPage();
          if (next?.kind === "follows") showFollowTracker(window, next.username);
        });
      }
      showFollowTracker(window, username);
      return;
    }
    const shown = kind === "posts" ? showAllPosts(window, username)
      : showAllHighlights(window, username, savedCircles(username));
    shown.catch(error => reportInTab(window, error, kind === "posts" ? "Gönderiler yüklenemedi." : "Öne çıkanlar yüklenemedi."));
  }

  /* Turns a loading tab into an empty gallery page with a heading (whose content it is, base, then
     what it holds), a link to the profile and a status line. */
  function galleryPage(tab, username, base, what) {
    const doc = tab.document;
    doc.title = username + " · " + what;
    doc.body.removeAttribute("style");
    doc.body.textContent = "";
    const style = doc.createElement("style");
    style.textContent = GALLERY_CSS;
    doc.head.append(style);
    ftApplyTheme(doc);
    ftBindThemeLiveSync(tab);
    const main = doc.createElement("main");
    const h1 = doc.createElement("h1");
    h1.textContent = base + " · " + what;
    const profile = doc.createElement("a");
    profile.href = "https://www.instagram.com/" + username + "/";
    profile.target = "_blank";
    profile.rel = "noopener";
    profile.title = "Profili Instagram'da aç";
    profile.textContent = "Profil ↗";
    h1.append(profile, ftMakeThemeButton(doc));
    const status = doc.createElement("div");
    status.className = "status";
    main.append(h1, status);
    doc.body.append(main);
    return { doc, main, status };
  }

  /* A section of a gallery: a heading that stays at the top while scrolling (an optional round
     picture, a title and a line below it) above a grid of tiles. */
  function gallerySection(doc, parent, { picture, title, sub }) {
    const section = doc.createElement("section");
    const head = doc.createElement("div");
    head.className = "head";
    if (picture) {
      const thumb = doc.createElement("img");
      thumb.src = picture;
      head.append(thumb);
    }
    const titles = doc.createElement("div");
    titles.className = "titles";
    const heading = doc.createElement("h2");
    heading.textContent = title;
    const count = doc.createElement("div");
    count.className = "count";
    count.textContent = sub || "";
    titles.append(heading, count);
    head.append(titles);
    const grid = doc.createElement("div");
    grid.className = "grid";
    section.append(head, grid);
    parent.append(section);
    return { section, head, title: heading, count, grid };
  }

  /* A button in a section's heading that downloads every tile of the section, one after another;
     one that fails doesn't stop the rest. */
  function addDownloadAll(tab, entry, label, barClass = "tab") {
    const host = makeHost(tab, PILL_CSS, [[barClass, [["download", label, async () => {
      const all = [...entry.grid.querySelectorAll(".tile")];
      let failed = 0;
      for (const tile of all) {
        try {
          await tile.save();
        } catch (error) {
          failed++;
        }
        await waitIn(tab, 400);
      }
      if (failed) throw new Error(all.length + " dosyadan " + failed + " tanesi indirilemedi.");
    }]]]]);
    host.style.marginLeft = "auto";
    entry.head.append(host);
  }

  /* Shows why a gallery couldn't be (fully) loaded, in its status line. */
  function reportInTab(tab, error, fallback) {
    console.error("[Instagram Downloader]", error);
    if (tab.closed) return;
    const status = tab.document.querySelector(".status");
    if (status) status.textContent = error.message || fallback;
    else tab.document.body.textContent = error.message || fallback;
  }

  /* ---------- All highlights in one tab (continued) ---------- */

  /* Opens a tab with every highlight of the profile: a section per highlight, named after it,
     holding its cover (uncropped) and all its photos and videos at full resolution. Highlights
     are loaded a few at a time, in order, so Instagram isn't flooded with requests. */
  function openAllHighlights(tray) {
    const username = profileOfPage();
    if (!username) return;
    const circles = highlightCircles(tray);
    if (AUTO_START) {
      saveCircles(username, circles);
      openGalleryPage("highlights", username);
      return;
    }
    const tab = openLoadingTab();
    if (!tab) return;
    showLoading(tab, true);
    showAllHighlights(tab, username, circles).catch(error => reportInTab(tab, error, "Öne çıkanlar yüklenemedi."));
  }

  /* The highlights whose circles are on the page: id, title and picture. */
  function highlightCircles(tray) {
    return highlightLinksIn(tray).map(link => {
      const circle = link.querySelector("img");
      return {
        id: highlightIdOf(link),
        title: (link.textContent || "").trim(),
        picture: circle ? largestImageUrl(circle, null) || circle.currentSrc || circle.src : null,
      };
    }).filter(reel => reel.id);
  }

  /* The circles are handed to the gallery's own tab in sessionStorage, which a tab opened from
     this one starts with a copy of. Without them the gallery relies on Instagram's list alone. */
  const CIRCLES = "instagramDownloader.highlights.";
  function saveCircles(username, circles) {
    try {
      sessionStorage.setItem(CIRCLES + username, JSON.stringify(circles));
    } catch (error) {
      console.warn("[Instagram Downloader] couldn't hand over the highlights shown", error);
    }
  }
  function savedCircles(username) {
    try {
      return JSON.parse(sessionStorage.getItem(CIRCLES + username)) || [];
    } catch (error) {
      return [];
    }
  }

  /* shown: the highlights whose circles were on the profile (highlightCircles). */
  async function showAllHighlights(tab, username, shown) {
    const base = await fileBase(username, null);
    if (tab.closed) return;
    const { doc, main, status } = galleryPage(tab, username, base, "Öne Çıkanlar");
    status.textContent = "Öne çıkanların listesi yükleniyor…";

    /* The highlights Instagram lists, then any circle on the page it didn't list; only the
       circles on the page if it doesn't answer. */
    const listed = await fetchHighlightList(username).catch(() => null);
    if (tab.closed) return;
    const reels = listed?.length ? [...listed, ...shown.filter(reel => !listed.some(item => item.id === reel.id))] : shown;
    if (!reels.length) {
      status.textContent = "Bu profilin öne çıkanları bulunamadı. Sayfayı yenileyip yeniden dene.";
      return;
    }

    /* Every section is laid out at once, in the profile's order, and filled in as its highlight
       arrives. */
    const sections = reels.map(reel => {
      const entry = gallerySection(doc, main, { picture: reel.picture, title: reel.title || "Öne çıkan", sub: "Sırada…" });
      return { ...entry, id: reel.id, picture: reel.picture };
    });

    let stories = 0;
    for (let start = 0; start < sections.length; start += HIGHLIGHTS_PER_REQUEST) {
      if (tab.closed) return;
      const batch = sections.slice(start, start + HIGHLIGHTS_PER_REQUEST);
      status.textContent = "Öne çıkanlar yükleniyor… " + start + " / " + sections.length;
      for (const entry of batch) entry.count.textContent = "Yükleniyor…";
      let nodes;
      try {
        nodes = await fetchHighlightReels(batch.map(entry => entry.id), tab);
      } catch (error) {
        for (const entry of sections.slice(start)) entry.count.textContent = "Yüklenmedi";
        throw error;
      }
      for (const entry of batch) {
        const node = nodes.find(reel => reel.id === "highlight:" + entry.id);
        if (!node) {
          entry.count.textContent = "Bu öne çıkan yüklenemedi.";
          continue;
        }
        stories += fillHighlightSection(tab, entry, node, base);
        /* The uncropped cover comes from the highlight's own page: one more request each. */
        const coverName = base + " öne çıkan" + (cleanName(node.title) ? " " + cleanName(node.title) : "") + " kapak";
        const fallback = node.cover_media?.cropped_image_version?.url || null;
        const coverUrl = (await highlightCoverUrl(entry.id, entry.picture || fallback)) || fallback;
        if (coverUrl && !tab.closed) entry.grid.prepend(mediaTile(tab, { image: coverUrl }, coverName, "Kapak"));
      }
      if (start + HIGHLIGHTS_PER_REQUEST < sections.length) await waitIn(tab, HIGHLIGHTS_PAUSE);
    }
    status.textContent = sections.length + " öne çıkan · " + stories +
      " hikâye. Fotoğrafı açmak için tıkla; indirme düğmeleri için üzerine gel.";
  }

  /* Fills a highlight's section with its stories and a button that downloads them all. Returns
     the number of stories. */
  function fillHighlightSection(tab, entry, node, base) {
    const title = cleanName(node.title);
    if (node.title) entry.title.textContent = node.title;
    const items = node.items || [];
    entry.count.textContent = items.length + " hikâye";
    const prefix = base + " öne çıkan" + (title ? " " + title : "");
    const used = new Map();
    const tiles = items.map(item => {
      const media = storyMedia(item);
      /* Named after when the story was posted; stories posted in the same second get a number. */
      let name = prefix + " " + (media.taken ? fileStamp(media.taken) : item.pk);
      const repeat = (used.get(name) || 0) + 1;
      used.set(name, repeat);
      if (repeat > 1) name += " " + repeat;
      const details = { owner: node.user?.username || "", name: node.user?.full_name || "",
        text: node.title ? "Öne çıkan · " + node.title : "", kind: media.video ? "Hikâye videosu" : "Hikâye fotoğrafı",
        link: "https://www.instagram.com/stories/highlights/" + entry.id + "/" };
      return mediaTile(tab, { ...media, details }, name, media.video ? "Video" : "", { story: true });
    });
    entry.grid.append(...tiles);
    if (tiles.length) addDownloadAll(tab, entry, "Bu öne çıkanın kapağını ve tüm hikâyelerini indir");
    return items.length;
  }

  /* ---------- All posts in one tab ---------- */

  /* The request Instagram's profile grid sends for the next posts, 12 at a time. Each post comes
     with every photo and video of a multi-photo post (carousel_media). */
  const POSTS_QUERY = {
    docId: "29290744380560118",
    name: "PolarisProfilePostsTabContentQuery_connection",
    root: "xdt_api__v1__feed__user_timeline_graphql_connection",
  };
  const POSTS_PAUSE = 1200;

  function fetchPostsPage(username, after, tab) {
    return graphqlConnection(POSTS_QUERY, {
      after,
      before: null,
      data: {
        count: 12,
        include_reel_media_seen_timestamp: true,
        include_relationship_info: true,
        latest_besties_reel_media: true,
        latest_reel_media: true,
      },
      first: 12,
      include_multi_captions: true,
      last: null,
      username,
      __relay_internal__pv__PolarisMultiCaptionCarouselEnabledrelayprovider: true,
      __relay_internal__pv__PolarisShortDramaEnabledrelayprovider: true,
      __relay_internal__pv__PolarisSEOIsCrawlerrelayprovider: false,
      __relay_internal__pv__PolarisThreadsStyleCommentsEnabledrelayprovider: false,
      __relay_internal__pv__PolarisReelsRecoDebugOverlayEnabledrelayprovider: false,
    }, "bu profilin gönderilerini", tab);
  }

  /* Opens a tab with the profile's posts, newest first (pinned posts first, as on the profile): a
     section per post with every one of its photos and videos at full resolution, so a
     multi-photo post shows all its photos side by side. More posts load as the tab is scrolled
     down; a switch hides posts with a single photo or video. */
  function openAllPosts() {
    const username = profileOfPage();
    if (!username) return;
    if (AUTO_START) {
      openGalleryPage("posts", username);
      return;
    }
    const tab = openLoadingTab();
    if (!tab) return;
    showLoading(tab, true);
    showAllPosts(tab, username).catch(error => reportInTab(tab, error, "Gönderiler yüklenemedi."));
  }

  async function showAllPosts(tab, username) {
    const base = await fileBase(username, null);
    if (tab.closed) return;
    const { doc, main, status } = galleryPage(tab, username, base, "Gönderiler");

    const filter = doc.createElement("label");
    filter.className = "filter";
    const onlyMulti = doc.createElement("input");
    onlyMulti.type = "checkbox";
    onlyMulti.addEventListener("change", () => main.classList.toggle("only-multi", onlyMulti.checked));
    filter.append(onlyMulti, doc.createTextNode(" Yalnızca birden fazla fotoğraf veya video içeren gönderiler"));
    status.after(filter);
    const list = doc.createElement("div");
    list.className = "posts";
    main.append(list);
    tab.addEventListener("resize", () => layoutPosts(list));
    const end = doc.createElement("div");
    end.className = "note";
    main.append(end);

    /* The next page is asked for once the end of the list comes within a few screens. */
    const nearEnd = () => end.getBoundingClientRect().top < tab.innerHeight * 3;
    let posts = 0;
    let multi = 0;
    let after = null;
    for (let page = 0; ; page++) {
      if (tab.closed) return;
      while (page > 0 && !nearEnd()) {
        await waitIn(tab, 300);
        if (tab.closed) return;
      }
      end.textContent = "Daha fazla gönderi yükleniyor…";
      let connection;
      try {
        connection = await fetchPostsPage(username, after, tab);
      } catch (error) {
        end.textContent = "";
        if (!posts) throw error;
        reportInTab(tab, new Error(posts + " gönderi yüklendi. " + error.message), "");
        return;
      }
      for (const { node } of connection.edges) {
        if (!node) continue;
        posts++;
        if (addPostCard(tab, list, node, base) > 1) multi++;
      }
      layoutPosts(list);
      status.textContent = posts + " gönderi yüklendi, " + multi + " tanesinde birden fazla fotoğraf veya video var." +
        " Fotoğrafı açmak için tıkla; indirme düğmeleri için üzerine gel.";
      after = connection.page_info?.end_cursor || null;
      if (!connection.page_info?.has_next_page || !after) break;
      end.textContent = "";
      await waitIn(tab, POSTS_PAUSE);
    }
    end.textContent = posts ? "Tüm gönderiler bu kadar." : "Bu profilde gösterilebilecek gönderi yok.";
  }

  /* A post's card: one line with its date, how many photos and videos it has, a link to it and
     a button that downloads them all (the caption shows on hover), then each photo and video.
     Returns the number of photos and videos. */
  function addPostCard(tab, parent, node, base) {
    const doc = tab.document;
    const items = node.carousel_media?.length ? node.carousel_media : [node];
    const taken = node.taken_at ? new Date(node.taken_at * 1000) : null;
    const caption = (node.caption?.text || "").trim();
    const card = doc.createElement("article");
    card.className = "post " + (items.length > 1 ? "multi" : "single");
    card.dataset.count = items.length;
    const head = doc.createElement("div");
    head.className = "post-head";
    if (caption) head.title = caption;
    const date = doc.createElement("span");
    date.className = "date";
    date.textContent = taken ? taken.toLocaleDateString("tr-TR") : "Gönderi";
    if (taken) date.title = taken.toLocaleString("tr-TR");
    head.append(date);
    if (items.length > 1) {
      const count = doc.createElement("span");
      count.className = "items-count";
      count.textContent = items.length;
      count.title = items.length + " fotoğraf ve video";
      head.append(count);
    }
    const spacer = doc.createElement("span");
    spacer.className = "spacer";
    head.append(spacer);
    if (node.code) {
      const link = doc.createElement("a");
      link.href = "https://www.instagram.com/p/" + node.code + "/";
      link.target = "_blank";
      link.rel = "noopener";
      link.title = "Gönderiyi Instagram'da aç";
      link.textContent = "Gönderi ↗";
      head.append(link);
    }
    const grid = doc.createElement("div");
    grid.className = "grid";
    card.append(head, grid);
    parent.append(card);

    /* Named after when the post was published; the photos of a multi-photo post are numbered. */
    const stamp = taken ? fileStamp(taken) : node.code || node.pk;
    items.forEach((item, index) => {
      const media = storyMedia(item);
      const name = base + " " + stamp + (items.length > 1 ? " " + (index + 1) : "");
      const label = (items.length > 1 ? index + 1 + "/" + items.length : "") +
        (media.video ? (items.length > 1 ? " · " : "") + "Video" : "");
      const user = node.user || node.owner;
      const details = { owner: user?.username || "", name: user?.full_name || "", text: caption,
        kind: (media.video ? "Video" : "Fotoğraf") + (items.length > 1 ? " " + (index + 1) + "/" + items.length : ""),
        link: node.code ? "https://www.instagram.com/p/" + node.code + "/" : "" };
      grid.append(mediaTile(tab, { ...media, taken, details }, name, label, { withCover: true }));
    });
    addDownloadAll(tab, { head, grid }, items.length > 1 ? "Bu gönderinin tüm fotoğraf ve videolarını indir" : "İndir", "tab small");
    return items.length;
  }

  /* Lays the post cards out on the grid: as many columns as fit, and each card as wide as its
     photos, up to the whole row; a card with more photos than fit in a row wraps them inside. */
  function layoutPosts(list) {
    const style = list.ownerDocument.defaultView.getComputedStyle(list);
    const gap = parseFloat(style.columnGap) || 0;
    const cell = parseFloat(style.getPropertyValue("--cell")) || 190;
    const columns = Math.max(1, Math.floor((list.clientWidth + gap) / (cell + gap)));
    list.style.setProperty("--columns", columns);
    for (const card of list.children) {
      const span = Math.min(columns, Number(card.dataset.count) || 1);
      if (card.style.getPropertyValue("--span") !== String(span)) {
        card.style.setProperty("--span", span);
        card.style.gridColumn = "span " + span;
      }
    }
  }

  /* ---------- The row of highlights ---------- */

  /* The row of highlight circles on a profile page: the nearest element holding all of them that
     scrolls or clips sideways, or else the nearest holding them all. */
  function highlightTray() {
    if (isStoryPage() || !profileOfPage()) return null;
    const links = [...document.querySelectorAll(HIGHLIGHT_LINK)];
    if (!links.length) return null;
    let common = links[0].parentElement;
    while (common && !links.every(link => common.contains(link))) common = common.parentElement;
    if (!common || common === document.body) return null;
    for (let node = common, level = 0; node && node !== document.body && level < 5; node = node.parentElement, level++) {
      if (getComputedStyle(node).overflowX !== "visible") return node;
    }
    return common;
  }

  /* ---------- The profile's Posts and Highlights buttons ---------- */

  /* Whether a box of the page holds nothing but background: no text, picture or control. */
  function isEmptyArea(left, top, right, bottom) {
    if (left < 0 || top < 0 || right > innerWidth || bottom > innerHeight) return false;
    for (let x = left; x <= right; x += 8) {
      for (let y = top; y <= bottom; y += 8) {
        const element = document.elementsFromPoint(x, y).find(item => !item.closest(LAYER_TAG));
        if (!element || element.closest('img, video, a, button, [role="button"], svg, input, textarea, span, h1, h2, h3')) return false;
      }
    }
    return true;
  }

  /* The profile's header (picture, name, counts), for a profile without highlights. */
  function profileHeader() {
    if (isStoryPage() || !profileOfPage()) return null;
    return [...document.querySelectorAll("header")].find(header =>
      header.querySelector("img") && header.getBoundingClientRect().width >= 200) || null;
  }

  /* Whether the profile has posts the viewer can see: false for an account without posts and for
     a private account they don't follow (their own account always counts as open), null until
     Instagram has answered. When the answer
     comes, done() is called so the page is looked at again. If Instagram doesn't answer, the
     profile counts as open. */
  const profileAccess = new Map();
  function canSeePosts(username, done) {
    if (!username) return true;
    if (profileAccess.has(username)) return profileAccess.get(username);
    profileAccess.set(username, null);
    profileInfo(username).then(user => {
      const viewer = document.cookie.match(/(?:^|;\s*)ds_user_id=(\d+)/)?.[1];
      const open = !user || !user.is_private || !!user.followed_by_viewer || user.id === viewer;
      profileAccess.set(username, open && user?.edge_owner_to_timeline_media?.count !== 0);
      done();
    });
    return null;
  }

  /* Whether the viewer can open the profile's follower/following lists (even when it has 0 posts). */
  const profileFollowAccess = new Map();
  function canSeeFollows(username, done) {
    if (!username) return false;
    if (profileFollowAccess.has(username)) return profileFollowAccess.get(username);
    profileFollowAccess.set(username, null);
    profileInfo(username).then(user => {
      const viewer = ftViewerId();
      let open = !user || !user.is_private || !!user.followed_by_viewer || (!!viewer && String(user.id) === viewer);
      /* When ds_user_id is HttpOnly, own private profile still exposes clickable follow stats or tabs. */
      if (!open && !viewer) {
        const anchor = followButtonAnchor();
        open = !!postsTabIcon() || !!anchor?.matches?.('a, button, [role="button"]') || !!anchor?.querySelector?.('a, button, [role="button"]');
      }
      profileFollowAccess.set(username, open);
      done();
    });
    return null;
  }

  /* What Instagram says about a profile (its id, whether it is private...), asked once per
     profile; null if it doesn't answer. A failed answer isn't kept, so it is asked again later. */
  const profileInfos = new Map();
  function profileInfo(username) {
    if (!profileInfos.has(username)) {
      const answer = readProfileInfo(username).catch(() => null);
      profileInfos.set(username, answer);
      answer.then(user => {
        if (!user) profileInfos.delete(username);
      });
    }
    return profileInfos.get(username);
  }
  async function readProfileInfo(username) {
    const same = user => user?.username?.toLowerCase() === username.toLowerCase();
    /* The ID in this page's own data may belong to the profile it was first opened on. */
    const scripts = [...document.scripts].map(script => script.textContent || "").join("\n");
    let user = null;
    const here = scripts.match(/"profile_id":"(\d+)"/)?.[1];
    if (here) user = (await fetchProfileById(here)).user;
    if (!same(user)) {
      const id = (await fetchProfilePage(username)).match(/"profile_id":"(\d+)"/)?.[1];
      user = id && id !== here ? (await fetchProfileById(id)).user : null;
    }
    if (!same(user)) return null;
    const count = value => typeof value === "number" ? { count: value } : undefined;
    return {
      ...user,
      id: String(user.pk ?? user.id),
      followed_by_viewer: !!user.friendship_status?.following,
      edge_followed_by: count(user.follower_count),
      edge_follow: count(user.following_count),
      edge_owner_to_timeline_media: count(user.media_count),
    };
  }

  /* Whether the profile's header shows a post count of 0 ("0 posts", "0 gönderi"): the first line
     of the header that is a number followed by a word. Whatever the language, the posts come first. */
  function headerSaysNoPosts() {
    const header = profileHeader();
    if (!header) return false;
    const line = header.innerText.split("\n").map(text => text.trim()).find(text => /^[\d.,]+\s+\p{L}/u.test(text));
    return !!line && /^0\s/.test(line);
  }

  /* The first (leftmost) of the profile's tabs (posts, reels, tagged...), found through the
     nearest element holding the tab links outside the header (the posts tab and at least one
     other; an account may have only Posts and Tagged). The row of tabs itself can be as wide as
     the grid, far wider than the tabs. */
  function firstProfileTab() {
    const username = profileOfPage();
    if (isStoryPage() || !username) return null;
    const prefix = "/" + username.toLowerCase() + "/";
    const links = [...document.querySelectorAll("main a[href]")].filter(link => {
      const path = link.pathname.toLowerCase();
      return path.startsWith(prefix) && !link.closest("header") && link.getBoundingClientRect().width > 0 &&
        ["", ...PROFILE_TABS].includes(path.slice(prefix.length).replace(/\/$/, ""));
    });
    if (links.length < 2) return null;
    let common = links[0].parentElement;
    while (common && !links.every(link => common.contains(link))) common = common.parentElement;
    if (!common || common === document.body || common.getBoundingClientRect().height >= 120) return null;
    const tabs = [...common.querySelectorAll("a[href]")].filter(link => link.pathname.toLowerCase().startsWith(prefix) &&
      link.getBoundingClientRect().width > 0);
    return tabs.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)[0] || null;
  }

  /* Where the bar goes beside its anchor (the row of highlight circles, or else the profile's first
     tab, or else the profile's header): left of it if there is room, otherwise at its right end if that is free, otherwise
     above its right end if that is free, otherwise below it. */
  const PROFILE_BAR = { button: 30, height: 36, gap: 12 };
  function profileBarPlacement(anchor, count) {
    const rect = anchor.getBoundingClientRect();
    const { height, gap } = PROFILE_BAR;
    const width = count * PROFILE_BAR.button + (count - 1) * 2 + 6;
    const middle = rect.top + rect.height / 2;
    if (isEmptyArea(rect.left - gap - width, middle - height / 2, rect.left - gap, middle + height / 2)) return "before";
    if (isEmptyArea(rect.right - gap - width, middle - height / 2, rect.right - gap, middle + height / 2)) return "end";
    if (isEmptyArea(rect.right - width, rect.top - gap - height, rect.right, rect.top - gap)) return "above-end";
    return "below-end";
  }

  /* A one-button bar, on the same frosted pill as the other floating bars: all highlights of the
     profile with that row of highlights (tray), where the circle can't be put in the row. */
  function buildProfileBarHost(tray) {
    const button = ["ring", "Tüm öne çıkanları yeni sekmede aç", () => openAllHighlights(tray)];
    const host = makeHost(window, PILL_CSS, [["tab profile", [button]]]);
    isolateEvents(host);
    return host;
  }

  /* All highlights: a circle like a highlight's, first in the row of highlights. Its size,
     colours and title's font are read from the first highlight (allHighlightsLook), so it looks
     like one. Its title follows the page's language. */
  const ALL_HIGHLIGHTS_CSS = BUTTON_CSS + [
    ":host{all:initial;position:absolute;left:0;top:0;bottom:0;width:var(--w,125px)}",
    "button{display:flex;flex-direction:column;align-items:center;width:100%;padding-top:var(--top,10px);gap:var(--gap,15px);color:var(--fg,#000)}",
    "button:active{transform:scale(.94)}",
    ".circle{display:grid;place-items:center;width:var(--size,77px);height:var(--size,77px);border-radius:50%;",
    "background:var(--bg,rgba(128,128,128,.12));transition:opacity .15s}",
    "button:hover .circle{opacity:.7}",
    ".circle svg{width:calc(var(--size,77px) * .36);height:calc(var(--size,77px) * .36);stroke-width:1.7}",
    ".title{font:var(--font,600 12px/16px -apple-system,system-ui,sans-serif);white-space:nowrap}",
  ].join("");
  function buildAllHighlightsHost() {
    const host = document.createElement(HOST_TAG);
    const root = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = ALL_HIGHLIGHTS_CSS;
    const button = document.createElement("button");
    button.type = "button";
    button.title = "Tüm öne çıkanları yeni sekmede aç";
    button.setAttribute("aria-label", button.title);
    const circle = document.createElement("span");
    circle.className = "circle";
    circle.append(icon(document, "open"));
    const title = document.createElement("span");
    title.className = "title";
    title.textContent = "Tümü";
    button.append(circle, title);
    button.addEventListener("click", event => {
      event.preventDefault();
      const tray = highlightTray();
      if (tray) openAllHighlights(tray);
    });
    root.append(style, button);
    isolateEvents(host);
    return host;
  }

  /* The first highlight's measures and colours, as the circle's custom properties: the width of
     its place in the row, the circle's size (with the ring Instagram draws a little outside the
     cover), its distance from the top of the frame and from the title, its background, and the
     title's colour and font. */
  function allHighlightsLook(link, frame) {
    const cover = link.querySelector("img");
    const item = link.closest("li");
    if (!cover || !item) return null;
    const coverRect = cover.getBoundingClientRect();
    const itemRect = item.getBoundingClientRect();
    if (!coverRect.width || !itemRect.width) return null;
    const ring = Math.max(0, Math.min(8, Math.round(coverRect.left - link.getBoundingClientRect().left)));
    let background = null;
    for (let node = cover.parentElement; node && node !== link && !background; node = node.parentElement) {
      const color = getComputedStyle(node).backgroundColor;
      if (color !== "transparent" && !/^rgba\(.*,\s*0\)$/.test(color)) background = color;
    }
    const parts = [
      "--w:" + Math.round(itemRect.width) + "px",
      "--top:" + Math.max(0, Math.round(coverRect.top - ring - frame.getBoundingClientRect().top)) + "px",
      "--size:" + Math.round(coverRect.width + 2 * ring) + "px",
    ];
    if (background) parts.push("--bg:" + background);
    const title = [...link.querySelectorAll("span")].find(span => !span.children.length && span.textContent.trim());
    if (title) {
      const style = getComputedStyle(title);
      parts.push("--gap:" + Math.max(0, Math.round(title.getBoundingClientRect().top - coverRect.bottom - ring)) + "px",
        "--fg:" + style.color, "--font:" + style.fontWeight + " " + style.fontSize + "/" + style.lineHeight + " " + style.fontFamily);
    }
    return { width: Math.round(itemRect.width), style: ";" + parts.join(";") };
  }

  /* Where the circle goes: the frame around the row of highlights and its arrows, the nearest
     element above the scrolling row that holds nothing else and is as wide as it. The frame gets
     room on its left and the circle is put there, so the row and its arrows become narrower by
     one place: the circle stays put while the highlights scroll, and Instagram's arrows, which
     work out how far the row scrolls from its width, still reach its end. */
  function allHighlightsFrame(tray) {
    const width = tray.getBoundingClientRect().width;
    let node = tray.parentElement;
    for (let level = 0; node && node !== document.body && level < 4; node = node.parentElement, level++) {
      const children = [...node.children].filter(child => child.tagName.toLowerCase() !== HOST_TAG);
      const style = getComputedStyle(node);
      /* Its width without the room already made for the circle. */
      const inner = node.getBoundingClientRect().width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      if (children.length === 1 && style.display === "block" && Math.abs(inner - width) <= 2) return node;
    }
    return null;
  }

  /* All posts: a round button with an arrow just right of the Posts tab's icon, in its colour on
     a light shade of it (so it suits the dark theme as well). */
  const POSTS_BUTTON_CSS = BUTTON_CSS + [
    ":host{all:initial}",
    ".bar{display:flex;pointer-events:auto}",
    "button{width:30px;height:30px;border-radius:50%;background:color-mix(in srgb,currentColor 10%,transparent)}",
    "button:hover{background:color-mix(in srgb,currentColor 18%,transparent)}",
    "svg{width:16px;height:16px;stroke-width:2.2}",
  ].join("");
  function buildPostsButtonHost() {
    const host = makeHost(window, POSTS_BUTTON_CSS,
      [["", [["arrow", "Tüm gönderileri bütün fotoğraflarıyla yeni sekmede aç", () => openAllPosts()]]]]);
    isolateEvents(host);
    return host;
  }

  /* The Posts tab's icon: the first tab, if it is the one leading to the profile's own address. */
  function postsTabIcon() {
    const tab = firstProfileTab();
    const username = profileOfPage();
    if (!tab || !username) return null;
    if (tab.pathname.toLowerCase().replace(/\/$/, "") !== "/" + username.toLowerCase()) return null;
    return tab.querySelector("svg") || tab;
  }

  /* Follow tracker button beside the profile header's following/followers count. */
  function buildFollowsButtonHost() {
    const host = makeHost(window, POSTS_BUTTON_CSS,
      [["", [["follows", "Takip ve takip\u00e7i takibi (yeni sekmede a\u00e7)", () => openFollowTracker(profileOfPage())]]]]);
    isolateEvents(host);
    return host;
  }

  const FT_FOLLOWING_WORD = /(following|takip(\s+edilen)?|seguidos|suivi\(e\)s?|abonnements|gefolgt|seguiti|seguindo|volgend|obserwowani|\u043f\u043e\u0434\u043f\u0438\u0441\u043a\u0438|\u30d5\u30a9\u30ed\u30fc\u4e2d|\ud314\ub85c\uc6b0|\u5df2\u5173\u6ce8)/i;
  const FT_FOLLOWER_WORD = /(followers?|takip\u00e7i|seguidores|abonn\u00e9s|abonnenten|seguaci|volgers|obserwuj\u0105cy|\u043f\u043e\u0434\u043f\u0438\u0441\u0447\u0438\u043a\u0438|\u30d5\u30a9\u30ed\u30ef\u30fc|\ud314\ub85c\uc6cc|\u7c89\u4e1d)/i;
  const FT_STAT_TEXT = /^(?:[\d.,\s]+[KMBkmbB]?\s*\p{L}[\p{L}\s().-]{0,24}|\p{L}[\p{L}\s().-]{0,24}\s*[\d.,\s]+[KMBkmbB]?)$/u;

  /* The profile's following (or followers) counter element to anchor the Follow Tracker button
     beside. Supports both <a> links and newer <button>/<div>/<ul><li> stat layouts across languages. */
  function followButtonAnchor() {
    const username = profileOfPage();
    if (!username) return null;
    const header = profileHeader();
    const main = document.querySelector("main");
    const roots = [header, main].filter((node, idx, arr) => node && arr.indexOf(node) === idx);
    if (!roots.length) return null;
    const prefix = "/" + username.toLowerCase() + "/";
    const isUsable = el => {
      if (!el || el.closest('[role="dialog"]') || el.closest(HOST_TAG)) return false;
      const r = el.getBoundingClientRect();
      return r.width >= 20 && r.width <= 300 && r.height >= 12 && r.height <= 80;
    };

    /* 1. Direct /following or /followers link */
    for (const root of roots) {
      const links = [...root.querySelectorAll("a[href]")].filter(isUsable);
      const exact = links.find(link => link.pathname.toLowerCase().replace(/\/$/, "") === prefix + "following") ||
        links.find(link => link.pathname.toLowerCase().replace(/\/$/, "") === prefix + "followers");
      if (exact) return exact;
    }

    /* 2. Horizontal <ul> stats list (2-4 <li> items with numbers, excluding highlight trays) */
    for (const root of roots) {
      for (const ul of root.querySelectorAll("ul")) {
        if (ul.closest('[role="dialog"]') || ul.querySelector(HIGHLIGHT_LINK)) continue;
        const ulRect = ul.getBoundingClientRect();
        if (!ulRect.width || ulRect.height > 120) continue;
        const lis = [...ul.querySelectorAll("li")].filter(isUsable);
        if (lis.length < 2 || lis.length > 4) continue;
        const withDigits = lis.filter(li => /\d/.test(li.textContent || ""));
        if (withDigits.length < 2) continue;
        const tops = withDigits.map(li => li.getBoundingClientRect().top);
        if (Math.max(...tops) - Math.min(...tops) > 24) continue;
        const rightmost = withDigits.sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right)[0];
        const inner = rightmost.querySelector('a, button, [role="button"]');
        return inner && isUsable(inner) ? inner : rightmost;
      }
    }

    /* 3. Keyword-matched following/followers counter (<button>, [role="button"], <a>, <li>, <div>, <span>) */
    const pickByPattern = (root, regex) => {
      const candidates = [...root.querySelectorAll('a, button, [role="button"], li, div, span')].filter(el => {
        if (!isUsable(el) || el.querySelector("img, svg, video")) return false;
        const text = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
        return text.length > 0 && text.length <= 42 && /\d/.test(text) && regex.test(text);
      });
      if (!candidates.length) return null;
      const leaves = candidates.filter(el => !candidates.some(other => other !== el && el.contains(other)));
      leaves.sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right);
      const best = leaves[0];
      const interactive = best.closest('a, button, [role="button"]');
      return interactive && isUsable(interactive) ? interactive : best;
    };
    for (const root of roots) {
      const found = pickByPattern(root, FT_FOLLOWING_WORD) || pickByPattern(root, FT_FOLLOWER_WORD);
      if (found) return found;
    }

    /* 4. Language-agnostic fallback: horizontal row of >= 2 "number + word" stat elements in header */
    if (header) {
      const stats = [...header.querySelectorAll('a, button, [role="button"], li, div, span')].filter(el => {
        if (!isUsable(el) || el.querySelector("img, svg, video")) return false;
        const text = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
        return text.length > 0 && text.length <= 36 && FT_STAT_TEXT.test(text);
      });
      const leaves = stats.filter(el => !stats.some(other => other !== el && el.contains(other)));
      for (const item of leaves) {
        const top = item.getBoundingClientRect().top;
        const row = leaves.filter(other => Math.abs(other.getBoundingClientRect().top - top) <= 18);
        if (row.length >= 2) {
          row.sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right);
          const right = row[0];
          const interactive = right.closest('a, button, [role="button"]');
          return interactive && isUsable(interactive) ? interactive : right;
        }
      }
    }
    return null;
  }

  /* ---------- Changes since the last record, on the profile ---------- */

  /* The profile's last record in the follow tracker: the follower and following counts its page
     showed then (or the lists' lengths when they weren't known), and the counts Instagram gave
     when this page opened (now). Read again every 15 seconds and when a record is saved; null
     without a record. done() is called when it changes. */
  const followRecords = new Map();
  function followRecord(username, done) {
    const key = username.toLowerCase();
    const cached = followRecords.get(key);
    if (cached && Date.now() - cached.readAt < 15000) return cached.value;
    const entry = { readAt: Date.now(), value: cached ? cached.value : null };
    followRecords.set(key, entry);
    readFollowRecord(username).then(value => {
      const changed = JSON.stringify(value) !== JSON.stringify(entry.value);
      entry.value = value;
      if (changed) done();
    }).catch(error => console.warn("[Instagram Downloader] couldn't read the last record", error));
    return entry.value;
  }
  async function readFollowRecord(username) {
    const user = profileInfos.has(username) ? await profileInfos.get(username) : null;
    const profiles = await ftStore.getProfiles();
    const profile = user ? profiles[String(user.id)]
      : Object.values(profiles).find(item => item.username?.toLowerCase() === username.toLowerCase());
    const summary = profile?.lastSummary;
    if (!summary) return null;
    let { reportedFollowers, reportedFollowing } = summary;
    /* Summaries saved before these counts were kept there. */
    if (reportedFollowers === undefined) {
      const snap = await ftStore.getSnapshot(profile.id, summary.snapId);
      reportedFollowers = snap?.reported?.followers;
      reportedFollowing = snap?.reported?.following;
    }
    return {
      at: summary.at,
      followers: reportedFollowers ?? summary.followers,
      following: reportedFollowing ?? summary.following,
      now: { followers: user?.edge_followed_by?.count ?? null, following: user?.edge_follow?.count ?? null },
    };
  }

  /* The follower and following counters in the profile's header: their links, or else the
     smallest elements holding the number and the word, or else the 2nd and 3rd of three items. */
  function followCounters() {
    const username = profileOfPage();
    const header = profileHeader();
    if (!username || !header) return {};
    const prefix = "/" + username.toLowerCase() + "/";
    const shown = element => element.getBoundingClientRect().width > 0 && !element.closest(HOST_TAG);
    const links = [...header.querySelectorAll("a[href]")].filter(shown);
    const linkTo = kind => links.find(link => link.pathname?.toLowerCase().replace(/\/$/, "") === prefix + kind) || null;
    let followers = linkTo("followers");
    let following = linkTo("following");
    if (!followers || !following) {
      const counters = [...header.querySelectorAll('a, button, [role="button"], li, div, span')].filter(element => {
        const text = textOf(element);
        return text.length <= 42 && /\d/.test(text) && shown(element);
      });
      const smallest = test => {
        const found = counters.filter(element => test(textOf(element)));
        return found.find(element => !found.some(other => other !== element && element.contains(other))) || null;
      };
      followers = followers || smallest(text => FT_FOLLOWER_WORD.test(text) && !/\d.*\d\s+\p{L}.*\d/u.test(text));
      following = following || smallest(text => FT_FOLLOWING_WORD.test(text) && !FT_FOLLOWER_WORD.test(text));
    }
    if (!followers || !following) {
      const list = [...header.querySelectorAll("ul")].map(ul => [...ul.querySelectorAll("li")].filter(shown))
        .find(items => items.length === 3 && items.every(item => /\d/.test(textOf(item))));
      if (list) {
        followers = followers || list[1];
        following = following || list[2];
      }
    }
    return { followers, following };
  }
  const textOf = element => (element.innerText || element.textContent || "").replace(/\s+/g, " ").trim();

  /* The exact number a counter shows ("1.234 takipçi", or the full number Instagram keeps in a
     title), or null for a shortened one ("12,5 B"). */
  function exactCount(counter, word) {
    const full = /^(\d{1,3}(?:[.,\s']\d{3})+|\d+)$/;
    const number = text => Number(text.replace(/\D/g, ""));
    const title = counter.querySelector("[title]")?.getAttribute("title")?.trim() || "";
    if (full.test(title)) return number(title);
    const match = textOf(counter).match(/^(\d{1,3}(?:[.,\s']\d{3})+|\d+)\s*(\p{L}.*)$/u);
    return match && new RegExp("^(?:" + word.source + ")", "i").test(match[2]) ? number(match[1]) : null;
  }

  /* +3 or -2 after each counter whose number has changed since the last record. It goes into
     Instagram's own element, so it moves with it. */
  const countDeltas = { followers: null, following: null };
  function showCountDelta(kind, counter, current, saved, at) {
    const delta = counter && typeof current === "number" && typeof saved === "number" ? current - saved : 0;
    if (!delta) {
      countDeltas[kind]?.host.remove();
      countDeltas[kind] = null;
      return;
    }
    if (!countDeltas[kind]) {
      const host = document.createElement(HOST_TAG);
      host.style.cssText = "display:inline-block;margin-left:5px;vertical-align:baseline";
      const root = host.attachShadow({ mode: "open" });
      const label = document.createElement("span");
      root.append(label);
      countDeltas[kind] = { host, label };
    }
    const { host, label } = countDeltas[kind];
    const number = value => value.toLocaleString("tr-TR");
    const text = (delta > 0 ? "+" : "-") + number(Math.abs(delta));
    const title = "Son kayda göre (" + ftFormatDateTime(at) + "): " + number(saved) + " → " + number(current);
    if (label.textContent !== text || label.title !== title) {
      label.textContent = text;
      label.title = title;
      label.style.cssText = "font:700 12px/1 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;white-space:nowrap;color:" + (delta > 0 ? "#1fa35b" : "#ed4956");
    }
    if (host.parentElement !== counter) counter.append(host);
  }
  function updateCountDeltas(username, done) {
    const record = username ? followRecord(username, done) : null;
    const counters = record ? followCounters() : {};
    for (const [kind, word] of [["followers", FT_FOLLOWER_WORD], ["following", FT_FOLLOWING_WORD]]) {
      const counter = counters[kind] || null;
      const current = counter ? exactCount(counter, word) ?? record.now[kind] : null;
      showCountDelta(kind, counter, current, record?.[kind], record?.at);
    }
  }

  /* ---------- Buttons next to Save ---------- */

  /* Save's label in common languages, saved or not; its unsaved icon is also recognised by shape,
     whatever the language. */
  const SAVE_LABEL = /^(save|remove|kaydet|kaldır|guardar|quitar|enregistrer|retirer|speichern|entfernen|salva|rimuovi|salvar|remover|opslaan|verwijderen|zapisz|usuń|сохранить|удалить|保存|저장)$/i;

  const childOf = (container, node) => {
    while (node && node.parentElement !== container) node = node.parentElement;
    return node;
  };

  /* The action row a Save icon belongs to. Posts have a short <section> row (like, comment,
     share … save); Reels have a narrow column on the right (like, comment, share, save, more …).
     Save is already recognised for certain, and a post can lack some of the other buttons
     (sharing or comments turned off), so one other button next to it is enough. */
  function actionBarOf(svg) {
    const section = svg.closest("section");
    if (section && section.getBoundingClientRect().height <= 120 && section.querySelectorAll("svg").length >= 2) {
      return { layout: "row", container: section, item: childOf(section, svg) };
    }
    for (let node = svg.parentElement, level = 0; node && node !== document.body && level < 8; node = node.parentElement, level++) {
      const style = getComputedStyle(node);
      if (style.display.includes("flex") && style.flexDirection === "column" && node.children.length >= 3 &&
        node.getBoundingClientRect().width <= 120) {
        return { layout: "column", container: node, item: childOf(node, svg) };
      }
    }
    return null;
  }

  function findActionBars() {
    const icons = new Set();
    for (const svg of document.querySelectorAll("svg[aria-label]")) {
      if (SAVE_LABEL.test(svg.getAttribute("aria-label").trim())) icons.add(svg);
    }
    for (const polygon of document.querySelectorAll('svg polygon[points^="20 21 12 13.44"]')) icons.add(polygon.ownerSVGElement);
    const bars = [];
    for (const svg of icons) {
      const bar = svg && actionBarOf(svg);
      if (bar?.item) bars.push(bar);
    }
    return bars;
  }

  /* The post an action row belongs to: its article or post window, or for Reels the nearest
     ancestor holding media. */
  function mediaScopeOf(container) {
    const post = container.closest('article, [role="dialog"]');
    if (post) return post;
    for (let node = container.parentElement, level = 0; node && node !== document.body && level < 6; node = node.parentElement, level++) {
      if ([...node.querySelectorAll("video, img")].some(element => isUsableMedia(element, false))) return node;
    }
    return null;
  }

  /* The post's main photo or video: the largest one that isn't clipped away (so in a carousel,
     the item shown), preferring a video over its cover image. Comment images are smaller. */
  function mainMediaOf(container) {
    const scope = mediaScopeOf(container);
    if (!scope) return null;
    const area = box => (box.right - box.left) * (box.bottom - box.top);
    const candidates = [...scope.querySelectorAll("video, img")]
      .filter(element => isUsableMedia(element, false))
      .map(element => ({ element, box: clippedBox(element) }))
      .filter(candidate => candidate.box)
      .map(candidate => ({ element: candidate.element, area: area(candidate.box) }))
      .sort((a, b) => b.area - a.area);
    if (!candidates.length) return null;
    /* In a carousel the items beside the one shown may not count as clipped away (when the frame
       isn't clipped with overflow), so they would tie with it and the first item would always
       win. Those the browser actually paints at the middle of their visible part come first. */
    const painted = candidates.filter(({ element }) => {
      const box = clippedBox(element);
      const x = (Math.max(box.left, 0) + Math.min(box.right, innerWidth)) / 2;
      const y = (Math.max(box.top, 0) + Math.min(box.bottom, innerHeight)) / 2;
      return x > 0 && x < innerWidth && y > 0 && y < innerHeight && mediaAtPoint(x, y).includes(element);
    });
    const pool = painted.length ? painted : candidates;
    const largest = pool.filter(candidate => candidate.area >= pool[0].area * 0.95);
    return (largest.find(candidate => candidate.element.tagName === "VIDEO") || largest[0]).element;
  }

  /* Open and download, in Instagram's style, next to Save. The media is looked up on each
     click, so in a carousel it is always the item shown. */
  function buildActionHost(bar) {
    const withMedia = action => () => {
      const media = mainMediaOf(bar.container);
      if (!media) throw new Error("Bu gönderinin fotoğrafı veya videosu bulunamadı.");
      return action(media);
    };
    const host = makeHost(window, ACTION_CSS, [[bar.layout === "column" ? "column" : "row", [
      ["open", "Yeni sekmede aç", withMedia(openMedia)],
      ["download", "İndir", withMedia(downloadMedia), {
        key: () => mediaKey(mainMediaOf(bar.container)),
        story: () => mediaIsStory(mainMediaOf(bar.container)),
        details: () => {
          const media = mainMediaOf(bar.container);
          return media ? mediaDetails(media) : null;
        },
      }],
    ]]]);
    if (bar.layout !== "column") {
      addCarouselMenu(host, host.shadowRoot.querySelector(".bar").lastElementChild, () => mainMediaOf(bar.container));
    }
    isolateEvents(host);
    return host;
  }

  /* ---------- Floating bars ---------- */

  /* Whether an element is visible: it is the topmost media at the centre of its visible part;
     where a video and its cover image overlap, the video counts. */
  function isVisibleMedia(element) {
    if (!visibleRect(element) || !isUsableMedia(element, false)) return false;
    const box = clippedBox(element);
    if (!box) return false;
    const x = (Math.max(box.left, 0) + Math.min(box.right, innerWidth)) / 2;
    const y = (Math.max(box.top, 0) + Math.min(box.bottom, innerHeight)) / 2;
    const stack = mediaAtPoint(x, y);
    return (stack.find(item => item.tagName === "VIDEO") || stack[0]) === element;
  }

  /* Whether nothing else covers a point of a container: the topmost element there (ignoring our
     own buttons) is inside the container or holds it. A post window opened over a profile grid
     covers the grid's tiles, so their bars hide. */
  function isUncovered(container, x, y) {
    const top = document.elementsFromPoint(x, y).find(element => !element.closest(LAYER_TAG));
    return !!top && (container.contains(top) || top.contains(container));
  }

  function centreOf(rect) {
    return [(Math.max(rect.left, 0) + Math.min(rect.right, innerWidth)) / 2, (Math.max(rect.top, 0) + Math.min(rect.bottom, innerHeight)) / 2];
  }

  /* Whether an element lies within a screen above or two screens below the visible area (feeds
     are scrolled down). Buttons are put on such elements in advance, so they are already in place
     when the element scrolls into view; until then the browser hides them (position-visibility). */
  function isNearScreen(element) {
    const rect = element.getBoundingClientRect();
    return rect.height > 0 && rect.bottom > -innerHeight && rect.top < innerHeight * 3 &&
      rect.right > 0 && rect.left < innerWidth;
  }

  /* Media that get a floating bar, and the profile picture, each with the element its bar is
     attached to. On screen, media must be the visible, uncovered one at its spot; just off screen
     (not on story pages), being shown is enough, as there is nothing to look at there yet. */
  function findFloatingTargets(hoveredHighlight) {
    const story = isStoryPage();
    const targets = [];
    /* The highlight circle under the pointer: a row of circles each with buttons would crowd the
       profile, so only the one being pointed at shows them. */
    const cover = hoveredHighlight?.isConnected && hoveredHighlight.querySelector("img");
    if (cover && visibleRect(cover) && isShown(cover, false)) {
      targets.push({ element: cover, kind: "highlight", anchor: cover, link: hoveredHighlight });
    }
    for (const element of document.querySelectorAll("video, img")) {
      if (!isNearScreen(element)) continue;
      const onScreen = !!visibleRect(element);
      let kind = null;
      if (element.closest(HIGHLIGHT_LINK) || reelTileOf(element)) continue;
      if (element.tagName === "IMG" && isAvatar(element)) {
        if (onScreen && isShown(element, false)) kind = "avatar";
      } else if (onScreen ? isVisibleMedia(element) : !story && isUsableMedia(element, false)) {
        kind = story ? (element.tagName === "VIDEO" ? "storyVideo" : "storyImage") : "post";
      }
      if (!kind) continue;
      /* Media cut off by a scrolling area (a message list) has no element matching its visible
         part; its bar is attached to the media itself and shown, on hover, in its visible part. */
      const frame = kind === "post" ? carouselFrameOf(element) : null;
      const anchor = frame || coverAnchorOf(element) || (kind === "post" && onScreen && canHover ? element : null);
      if (!anchor) continue;
      /* Stories are already the topmost layer, and their tap areas for moving between stories
         lie over the media, so they aren't checked for covering. */
      if (story || !onScreen || isUncovered(anchor, ...centreOf(visibleRect(anchor) || element.getBoundingClientRect()))) {
        /* While a carousel slides, the outgoing and incoming slides share its frame: only the
           one showing more of itself gets the bar. */
        const shared = kind === "post" ? targets.findIndex(other => other.anchor === anchor) : -1;
        const target = { element, kind, anchor, slides: !!frame };
        if (shared < 0) targets.push(target);
        else if (shownArea(element) > shownArea(targets[shared].element)) targets[shared] = target;
      }
    }
    /* Reel tiles: the link itself, whether its cover is a background picture (a profile's Reels
       tab) or a photo filling it (the posts grid, Explore). */
    if (!story) {
      for (const link of document.querySelectorAll(REEL_TILE)) {
        if (!isNearScreen(link)) continue;
        const media = [...link.querySelectorAll("img, video")];
        if (media.length && !media.some(item => reelTileOf(item) === link)) continue;
        const rect = link.getBoundingClientRect();
        if (rect.width < 80 || rect.height < 80 || !isShown(link, false)) continue;
        const shown = visibleRect(link);
        if (shown && !isUncovered(link, ...centreOf(shown))) continue;
        targets.push({ element: link, kind: "reelTile", anchor: link });
      }
    }
    return targets;
  }

  /* What a photo or video on the page is, for remembering its download: its media id; for a
     video whose data isn't found (a story's often isn't), the id in the story's address or its
     post's code, as the download itself uses; for such a photo, its file name. Kept per
     element, address and page (a story's video element is reused for the next story), since
     looking it up walks Instagram's data and buttons are painted on every scan. */
  const keyOfItem = item => {
    const pk = item?.pk || String(item?.id || "").split("_")[0];
    return pk ? "m:" + pk : null;
  };
  /* Whether a photo or video is one item of a carousel: Instagram lays them out as a list. */
  const inCarousel = media => {
    const item = media.closest("li");
    return !!item?.parentElement && [...item.parentElement.children]
      .filter(child => child.localName === "li" && child.querySelector("img, video")).length > 1;
  };

  function carouselOf(media) {
    if (!media?.isConnected) return null;
    const code = postCodeOf(media);
    if (!code) return null;
    const pk = shortcodeToPk(code);
    const post = collectMediaItems(media, 40, true).find(({ item }) =>
      (item.carousel_media?.length > 1 || item.carousel_media_count > 1) &&
      (item.code === code || keyOfItem(item) === "m:" + pk))?.item;
    return post || inCarousel(media) ? { code, pk, post } : null;
  }

  let closeOpenCarouselMenu;

  function addCarouselMenu(host, download, getMedia) {
    const control = document.createElement("div");
    control.className = "carousel-download";
    const menu = document.createElement("div");
    menu.className = "carousel-menu";
    menu.id = "carousel-download-options";
    menu.hidden = true;
    const options = document.createElement("div");
    options.className = "carousel-options";
    const single = document.createElement("button");
    single.type = "button";
    single.textContent = "Bu slaytı indir";
    const all = document.createElement("button");
    all.type = "button";
    options.append(single, all);
    menu.append(options);
    download.before(control);
    control.append(download, menu);

    let hoverTimer;
    let touch = false;
    let openedCode;
    const close = () => {
      clearTimeout(hoverTimer);
      if (menu.hidden) return;
      menu.hidden = true;
      download.setAttribute("aria-expanded", "false");
      document.removeEventListener("pointerdown", outside, true);
      if (closeOpenCarouselMenu === close) closeOpenCarouselMenu = null;
    };
    const outside = event => {
      if (!event.composedPath().includes(control)) close();
    };
    const open = (carousel, withSingle = false) => {
      if (!carousel || !host.isConnected) return false;
      if (closeOpenCarouselMenu !== close) closeOpenCarouselMenu?.();
      closeOpenCarouselMenu = close;
      openedCode = carousel.code;
      const count = carousel.post?.carousel_media_count || carousel.post?.carousel_media?.length;
      single.hidden = !withSingle;
      if (!all.disabled) all.textContent = count > 1 ? "Tümünü indir (" + count + ")" : "Tümünü indir";
      menu.hidden = false;
      menu.removeAttribute("data-below");
      menu.style.removeProperty("--menu-shift");
      const rect = menu.getBoundingClientRect();
      menu.toggleAttribute("data-below", rect.top < 8);
      const shift = Math.max(8 - rect.left, 0) - Math.max(rect.right - innerWidth + 8, 0);
      menu.style.setProperty("--menu-shift", shift + "px");
      download.setAttribute("aria-controls", menu.id);
      download.setAttribute("aria-expanded", "true");
      document.addEventListener("pointerdown", outside, true);
      return true;
    };

    control.addEventListener("pointerenter", event => {
      if (event.pointerType !== "touch") hoverTimer = setTimeout(() => open(carouselOf(getMedia())), 450);
    });
    control.addEventListener("pointerleave", () => {
      clearTimeout(hoverTimer);
      if (!control.matches(":focus-within:has(:focus-visible)")) close();
    });
    download.addEventListener("focus", () => {
      if (download.matches(":focus-visible")) open(carouselOf(getMedia()));
    });
    control.addEventListener("focusout", event => {
      if (!control.contains(event.relatedTarget) && !control.matches(":hover")) close();
    });
    control.addEventListener("keydown", event => {
      if (event.key === "Escape" && !menu.hidden) {
        event.stopPropagation();
        download.focus();
        close();
      }
    });
    download.addEventListener("pointerdown", event => { touch = event.pointerType === "touch"; });
    download.addEventListener("click", event => {
      const wasTouch = touch || event.pointerType === "touch";
      touch = false;
      if (wasTouch && open(carouselOf(getMedia()), true)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      } else {
        close();
      }
    }, true);
    single.addEventListener("click", () => download.click());
    all.addEventListener("click", async () => {
      const carousel = carouselOf(getMedia());
      if (!carousel || carousel.code !== openedCode || activeCarouselDownloads.has(carousel.code)) {
        close();
        return;
      }
      const label = all.textContent;
      all.disabled = true;
      all.textContent = "Slaytlar yükleniyor…";
      try {
        await downloadCarousel(carousel, (attempted, total) => { all.textContent = "İndiriliyor " + attempted + "/" + total + "…"; });
      } catch (error) {
        toast(error.message || "Bu gönderinin slaytları indirilemedi.");
      } finally {
        all.disabled = false;
        all.textContent = label;
      }
    });
    host.closeCarouselMenu = close;
    return control;
  }

  const mediaKeys = new WeakMap();
  function mediaKey(media) {
    if (!media) return null;
    const source = media.currentSrc || media.src || media.poster || "";
    const address = source + " " + location.pathname;
    const known = mediaKeys.get(media);
    if (known && known.address === address) return known.key;
    const video = media.tagName === "VIDEO";
    const item = video ? findVideoItem(media) : findImageItem(media);
    let key = keyOfItem(item);
    /* A video whose data isn't found is named by its story or post; not inside a carousel, where
       the post's id would stand for every item of it at once. */
    if (!key && video && !inCarousel(media)) {
      const pk = findMediaPk(media);
      if (pk) key = "m:" + pk;
    }
    if (!key && !video && source && !source.startsWith("blob:")) key = "f:" + fileOf(source);
    mediaKeys.set(media, { address, key, story: isStoryPage() || isStoryItem(item, media) });
    return key;
  }
  const mediaIsStory = media => {
    mediaKey(media);
    return !!mediaKeys.get(media)?.story;
  };
  const mediaDone = media => ({ key: () => mediaKey(media), story: () => mediaIsStory(media), details: () => mediaDetails(media) });

  /* What a photo or video on the page is, for the list of downloads: its post (the nearest media
     object with the post's code, or with an owner), whose it is, its caption, which photo of a
     multi-photo post, and a link (the post, or the story's address). */
  function mediaDetails(media) {
    const video = media.tagName === "VIDEO";
    const item = video ? findVideoItem(media) : findImageItem(media);
    const around = collectMediaItems(media, 30).map(found => found.item);
    const code = item?.code || postCodeOf(media);
    const post = around.find(other => code && other.code === code) || around.find(other => other.carousel_media?.some(child => child.pk === item?.pk)) || item;
    const user = post?.user || post?.owner || item?.user || item?.owner;
    const story = mediaIsStory(media);
    const owner = user?.username || location.pathname.match(/^\/stories\/(?!highlights\/)([^/]+)\//)?.[1] || profileOfPage() || "";
    const children = post?.carousel_media || [];
    const index = item ? children.findIndex(child => child.pk === item.pk) : -1;
    const kind = (story ? (video ? "Hikâye videosu" : "Hikâye fotoğrafı") : video ? "Video" : "Fotoğraf") +
      (index >= 0 && children.length > 1 ? " " + (index + 1) + "/" + children.length : "");
    const smallest = item?.image_versions2?.candidates?.slice(-1)[0]?.url;
    return {
      owner, name: user?.full_name || "", text: (post?.caption?.text || "").trim(), kind,
      link: !story && code ? "https://www.instagram.com/p/" + code + "/" : location.href,
      picture: smallest || (video ? media.poster : media.currentSrc || media.src) || "",
    };
  }

  /* Open, first frame (story videos only) and download, for one photo or video. A cover button
     is only on previews: tiles linking to their post, Reel tiles and the posts gallery. */
  function mediaButtons(media, kind) {
    const video = media.tagName === "VIDEO";
    return [
      ["open", "Yeni sekmede aç", () => openMedia(media)],
      /* The first frame only for story videos: on a story page, or a story elsewhere (messages). */
      ...(video && (kind.startsWith("story") || isStoryItem(findVideoItem(media), media))
        ? [["frame", "İlk kareyi fotoğraf olarak indir", () => downloadFirstFrame(media)]] : []),
      ...(video && kind === "post" && isPreview(media) ? [["cover", "Kapağı indir", () => downloadVideoCover(media)]] : []),
      ["download", media.tagName === "VIDEO" ? "Videoyu indir" : "Fotoğrafı indir", () => downloadMedia(media), mediaDone(media)],
    ];
  }

  /* The profile picture gets open in the bottom left corner and download in the bottom right; a
     highlight's circle gets only open, on its bottom edge, as its cover is best looked at before
     it is saved (the tab has a download button); other media get one bar. */
  function buildFloatingHost(media, kind, link) {
    const bars = kind === "avatar"
      ? [
        ["avatar-left", [["open", "Yeni sekmede aç", () => openAvatar(media)]]],
        ["avatar-right", [["download", "Profil fotoğrafını indir", () => downloadAvatar(media), {
          key: () => "u:" + (profileOfPage() || ""),
          details: () => ({ owner: profileOfPage() || "", kind: "Profil fotoğrafı",
            link: "https://www.instagram.com/" + (profileOfPage() || "") + "/", picture: media.currentSrc || media.src }),
        }]]],
      ]
      : kind === "reelTile"
        ? [["post", [
          ["open", "Yeni sekmede aç", () => openReelTile(media)],
          ["cover", "Kapağı indir", () => downloadReelTileCover(media)],
          ["download", "Videoyu indir", () => downloadReelTile(media), {
            key: () => {
              const code = media.getAttribute("href")?.match(/\/reel\/([A-Za-z0-9_-]+)/)?.[1];
              return code ? "m:" + shortcodeToPk(code) : null;
            },
            details: () => {
              const code = media.getAttribute("href")?.match(/\/reel\/([A-Za-z0-9_-]+)/)?.[1];
              const cover = media.querySelector("img");
              return { owner: profileOfPage() || "", kind: "Reels", link: code ? "https://www.instagram.com/reel/" + code + "/" : "",
                picture: cover ? cover.currentSrc || cover.src : "" };
            },
          }],
        ]]]
        : kind === "highlight"
        ? [["highlight", [["open", "Kapağı yeni sekmede aç (oradan indirilir)", () => openHighlightCover(link)]]]]
        : [[kind.startsWith("story") ? "story column" : "post", mediaButtons(media, kind)]];
    const host = makeHost(window, PILL_CSS, bars);
    isolateEvents(host);
    const bar = host.shadowRoot.querySelector(".bar");
    const download = bar.lastElementChild;
    const control = kind === "post" ? addCarouselMenu(host, download, () => media) : null;
    /* An image that turns out to be a video's cover (a preview, such as a story or Reel shared in
       messages) gets video buttons: first frame for a story, cover for a Reel. */
    if (kind === "post" && media.tagName === "IMG") {
      imageVideoSource(media).then(source => {
        if (!source || !bar || bar.dataset.video) return;
        bar.dataset.video = "true";
        /* A shared Reel's data doesn't always say "clips", so anything that isn't plainly a story
           counts as a Reel: a story links to /stories/, is marked "story" or has a time it expires
           at. */
        const item = source.item;
        const isStory = !media.closest(REEL_TILE) && item.product_type !== "clips" &&
          (!!media.closest('a[href*="/stories/"]') || item.product_type === "story" || !!item.expiring_at);
        if (isStory) {
          bar.insertBefore(makeButton(window, "frame", "İlk kareyi fotoğraf olarak indir", () => downloadImageVideoFrame(media)), control);
        }
        if (source.cover && !isStory) {
          bar.insertBefore(makeButton(window, "cover", "Kapağı indir", () => downloadImageVideoCover(media)), control);
        }
        download.title = "Videoyu indir";
        download.setAttribute("aria-label", "Videoyu indir");
      });
    }
    return host;
  }

  /* A story's buttons in its top row, styled like the story's own pause and more buttons. */
  function buildStoryHeaderHost(media, kind) {
    /* Top to bottom: download, open, first frame. */
    const [open, ...rest] = mediaButtons(media, kind);
    const download = rest.pop();
    const host = makeHost(window, ACTION_CSS, [["column story", [download, open, ...rest]]]);
    isolateEvents(host);
    return host;
  }

  /* ---------- Story header ---------- */

  /* The story card a story's photo or video fills: its outermost ancestor of the same width. */
  function storyCardOf(media) {
    const width = media.getBoundingClientRect().width;
    let card = media;
    for (let node = media.parentElement, level = 0; node && node !== document.body && level < 12; node = node.parentElement, level++) {
      if (Math.abs(node.getBoundingClientRect().width - width) > 4) break;
      card = node;
    }
    return card;
  }

  /* Where a story's buttons go. The story's own controls (sound, pause, more) sit in its top right
     corner; they are found by position, so any language works: icons in the card's top band, in
     its right half. The buttons go in a column just outside the card, to the right of those
     controls and starting at their height, where the page is empty: nothing in the story is covered, whatever its top
     row holds (a song title, a Reels link), and it is away from the story's tap areas and the
     like button. When the window is too narrow for that, they go inside the card, in a column
     just below the last control. Null when the story has no such controls; it then
     keeps its floating bar. */
  function storyHeaderSpot(media, count) {
    const box = storyCardOf(media).getBoundingClientRect();
    const bandBottom = box.top + Math.min(110, box.height * 0.15);
    const middle = (box.left + box.right) / 2;
    const controls = [];
    for (const svg of document.querySelectorAll("svg")) {
      const rect = svg.getBoundingClientRect();
      if (rect.width < 10 || rect.width > 40 || rect.top < box.top - 1 || rect.bottom > bandBottom ||
        rect.left < middle || rect.right > box.right + 1) continue;
      /* Not an icon cut off by its container, such as one in a scrolling song title. */
      const visible = clippedBox(svg);
      if (!visible || visible.right - visible.left < rect.width - 1 || visible.bottom - visible.top < rect.height - 1) continue;
      const button = svg.closest('[role="button"], button');
      const buttonRect = button?.getBoundingClientRect();
      const control = button && buttonRect.width <= 64 && buttonRect.height <= 64 ? button : svg;
      if (isShown(control, false)) controls.push({ control, rect: control.getBoundingClientRect(), icon: rect });
    }
    if (!controls.length) return null;
    controls.sort((a, b) => a.rect.left - b.rect.left);
    const last = controls[controls.length - 1];
    /* The card: the nearest element holding both the media and its controls. */
    let card = last.control.parentElement;
    while (card && card !== document.body && !card.contains(media)) card = card.parentElement;
    if (!card || card === document.body || card.getBoundingClientRect().width > box.width * 1.5) card = storyCardOf(media);
    const cardRect = card.getBoundingClientRect();
    /* The same box and icon size as the story's own controls, and the spacing between them. */
    const spacings = controls.slice(1).map((item, index) => item.rect.left - controls[index].rect.right).filter(space => space > 0);
    const spacing = spacings.length ? Math.max(...spacings) : 12;
    const gap = Math.round(Math.min(16, Math.max(6, spacing)));
    const icon = Math.round(Math.min(32, Math.max(12, last.icon.width)));
    const size = Math.round(Math.min(48, Math.max(icon, last.rect.height)));
    /* White like Instagram's own story controls, whose text colour can be dark (a story opened
       from messages) even though they are drawn white. */
    const spot = { control: last.control, card, size, gap, icon, color: "#fff" };
    /* Outside: the column right of the card must lie on screen and hold nothing but background. */
    const x = cardRect.right + 12 + size / 2;
    const end = last.rect.top + count * size + (count - 1) * gap;
    let empty = x + size / 2 <= innerWidth - 8 && end <= innerHeight - 8;
    for (let y = last.rect.top; empty && y <= end; y += 8) {
      const top = document.elementsFromPoint(x, y).find(element => !element.closest(LAYER_TAG));
      if (!top || card.contains(top) || top.closest('img, video, a, button, [role="button"], svg, input, textarea')) empty = false;
    }
    return { ...spot, placement: empty ? "outside" : "below" };
  }


  /* ---------- The overlay layer ---------- */

  /* Every button lives in our own layer, a sibling of <body>, never inside Instagram's elements.
     Instagram is a React app: React expects the elements it renders to hold exactly what it put
     there, and a foreign element inside them can stop it from updating or loading that part of
     the page (posts not loading on profiles). Only a CSS "anchor-name" is set on Instagram's
     elements; the browser then keeps each bar attached to its anchor while scrolling. Browsers
     without CSS anchor positioning get fixed positions recalculated as the page scrolls. */
  const ANCHOR_SUPPORT = typeof CSS !== "undefined" && CSS.supports("anchor-name: --a") &&
    CSS.supports("left: anchor(left)");
  const anchorNames = new WeakMap();
  let anchorCount = 0;

  function anchorNameOf(element) {
    let name = anchorNames.get(element);
    if (!name) {
      name = "--instagram-downloader-" + ++anchorCount;
      anchorNames.set(element, name);
    }
    if (element.style.getPropertyValue("anchor-name") !== name) element.style.setProperty("anchor-name", name);
    return name;
  }

  /* The element a floating bar is attached to: the outermost ancestor (within a few levels) with
     the same box as the media's visible area, such as a profile grid tile or a carousel frame,
     otherwise the media itself. Null for media that is only partly shown by a frame with nothing
     matching its visible part: a carousel photo halfway through sliding in. A bar attached to the
     photo itself would then sit outside the post. */
  const shownArea = element => {
    const box = clippedBox(element);
    return box ? (box.right - box.left) * (box.bottom - box.top) : 0;
  };

  /* A carousel's frame: the nearest ancestor of its list that clips the slides (it scrolls
     sideways), if it is about one slide wide. The slides move inside it while it stays put, so
     a bar attached to it doesn't slide out of the post with the outgoing slide. */
  function carouselFrameOf(media) {
    if (!inCarousel(media)) return null;
    const slide = media.closest("li");
    const width = slide.getBoundingClientRect().width;
    for (let node = slide.parentElement, level = 0; node && node !== document.body && level < 5; node = node.parentElement, level++) {
      if (getComputedStyle(node).overflowX === "visible") continue;
      const frame = node.getBoundingClientRect();
      return frame.height > 0 && Math.abs(frame.width - width) <= 2 ? node : null;
    }
    return null;
  }

  function coverAnchorOf(media) {
    const rect = media.getBoundingClientRect();
    const box = clippedBox(media) || rect;
    const same = other => Math.abs(other.left - box.left) <= 2 && Math.abs(other.right - box.right) <= 2 &&
      Math.abs(other.top - box.top) <= 2 && Math.abs(other.bottom - box.bottom) <= 2;
    let anchor = null;
    let node = media.parentElement;
    for (let level = 0; node && node !== document.body && level < 8; level++, node = node.parentElement) {
      if (same(node.getBoundingClientRect())) anchor = node;
    }
    return anchor || (same(rect) ? media : null);
  }

  /* The frame a post's main media is shown in: its nearest ancestor that hides overflow, if that
     is not much bigger than the media (a carousel's frame, not a whole post window). Other photos
     in the same frame are the carousel's other slides. */
  function slideFrameOf(media) {
    const rect = media.getBoundingClientRect();
    for (let node = media.parentElement, level = 0; node && node !== document.body && level < 10; node = node.parentElement, level++) {
      const style = getComputedStyle(node);
      if (style.overflowX === "visible" && style.overflowY === "visible") continue;
      const frame = node.getBoundingClientRect();
      return frame.width * frame.height <= rect.width * rect.height * 1.5 ? node : null;
    }
    return null;
  }

  /* How the open and download buttons fit in the free space left of Save in a row: from the right
     edge of the nearest button or count before Save to Save's left edge. Save's own size and
     spacing are tried first, then smaller ones. Null when even the smallest doesn't fit (a post
     page whose counts fill the row); the post's media then gets a floating bar instead, rather
     than buttons drawn over Instagram's. */
  function rowFit(bar) {
    const itemRect = bar.item.getBoundingClientRect();
    let used = bar.container.getBoundingClientRect().left;
    for (const node of bar.container.querySelectorAll("svg, span")) {
      if (bar.item.contains(node)) continue;
      const rect = node.getBoundingClientRect();
      if (rect.width > 0 && rect.right <= itemRect.left + 1) used = Math.max(used, rect.right);
    }
    const free = itemRect.left - used;
    const height = Math.round(itemRect.height) || 24;
    const options = height >= 40 ? [[height, 0], [40, 0], [32, 0], [28, 0]] : [[height, 16], [height, 10], [height, 6]];
    for (const [size, gap] of options) {
      if (2 * size + 2 * gap <= free) return { size, gap };
    }
    return null;
  }

  /* Placement of a host relative to its anchor:
       cover   over the whole anchor (floating bars draw their own position inside it);
       before  just left of it, as tall as it (buttons before Save);
       above   just above it, centred (buttons at the top of the Reels column);
       below   just below it, centred (a story's buttons under its last control);
       outside from its top, 12 px right of a second element (a story's buttons beside its card);
       side    just right of it, centred on it (All posts beside the Posts tab's icon);
       end     inside its right end, as tall as it (the profile's Posts and Highlights bar);
       above-end / below-end  just above or below it, lined up with its right edge.
     gap is the space between the host and the anchor. */
  function anchoredStyle(name, placement, gap, secondName) {
    const far = "-100000px";
    /* Fixed, not absolute: an absolutely positioned bar attached to something far down the page
       makes the page longer, so a page Instagram has locked while a post window is open could
       still be scrolled. A fixed bar never changes the page's size. */
    const common = "position:fixed;margin:0;z-index:2147483646;position-anchor:" + name + ";position-visibility:anchors-visible;";
    if (placement === "cover") {
      return common + "left:anchor(left," + far + ");top:anchor(top," + far + ");" +
        "width:anchor-size(width,0px);height:anchor-size(height,0px);pointer-events:none";
    }
    if (placement === "before") {
      return common + "right:anchor(left," + far + ");top:anchor(top," + far + ");height:anchor-size(height,0px);" +
        "margin-right:" + gap + "px";
    }
    if (placement === "below") {
      return common + "top:anchor(bottom," + far + ");left:anchor(center," + far + ");transform:translateX(-50%);" +
        "margin-top:" + gap + "px";
    }
    if (placement === "outside") {
      return common + "left:anchor(" + secondName + " right," + far + ");top:anchor(top," + far + ");margin-left:12px";
    }
    if (placement === "side") {
      return common + "left:anchor(right," + far + ");top:anchor(center," + far + ");transform:translateY(-50%);" +
        "margin-left:" + gap + "px";
    }
    if (placement === "end") {
      return common + "right:anchor(right," + far + ");top:anchor(top," + far + ");height:anchor-size(height,0px);" +
        "margin-right:" + gap + "px";
    }
    if (placement === "above-end") {
      return common + "bottom:anchor(top," + far + ");right:anchor(right," + far + ");margin-bottom:" + gap + "px";
    }
    if (placement === "below-end") {
      return common + "top:anchor(bottom," + far + ");right:anchor(right," + far + ");margin-top:" + gap + "px";
    }
    return common + "bottom:anchor(top," + far + ");left:anchor(center," + far + ");transform:translateX(-50%);" +
      "margin-bottom:" + gap + "px";
  }

  /* The same placements as fixed positions, for browsers without anchor positioning. */
  function fixedStyle(anchor, placement, gap, second) {
    const rect = anchor.getBoundingClientRect();
    const common = "position:fixed;margin:0;z-index:2147483646;";
    if (placement === "cover") {
      return common + "left:" + rect.left + "px;top:" + rect.top + "px;width:" + rect.width + "px;height:" +
        rect.height + "px;pointer-events:none";
    }
    if (placement === "before") {
      return common + "right:" + (innerWidth - rect.left + gap) + "px;top:" + rect.top + "px;height:" + rect.height + "px";
    }
    if (placement === "below") {
      return common + "top:" + (rect.bottom + gap) + "px;left:" + (rect.left + rect.width / 2) + "px;transform:translateX(-50%)";
    }
    if (placement === "outside") {
      return common + "left:" + (second.getBoundingClientRect().right + 12) + "px;top:" + rect.top + "px";
    }
    if (placement === "side") {
      return common + "left:" + (rect.right + gap) + "px;top:" + (rect.top + rect.height / 2) + "px;transform:translateY(-50%)";
    }
    if (placement === "end") {
      return common + "right:" + (innerWidth - rect.right + gap) + "px;top:" + rect.top + "px;height:" + rect.height + "px";
    }
    if (placement === "above-end") {
      return common + "bottom:" + (innerHeight - rect.top + gap) + "px;right:" + (innerWidth - rect.right) + "px";
    }
    if (placement === "below-end") {
      return common + "top:" + (rect.bottom + gap) + "px;right:" + (innerWidth - rect.right) + "px";
    }
    return common + "bottom:" + (innerHeight - rect.top + gap) + "px;left:" + (rect.left + rect.width / 2) +
      "px;transform:translateX(-50%)";
  }

  /* ---------- Keeping the buttons in place ---------- */

  /* Buttons go next to each Save, and every other visible media gets a floating bar; a post's
     main media gets no floating bar. A scan runs every 400 ms and shortly after Instagram adds or
     removes elements (so bars hide at once when a post window opens over them). Each scan first
     only reads the page, then changes only what differs from last time. A bar whose media is no
     longer visible is hidden. */
  /* Floating bars shown only on hover, where many appear at once. Devices without a pointer that
     can hover (touch screens) always show them. */
  const HOVER_KINDS = ["post", "reelTile", "avatar"];
  const canHover = typeof matchMedia === "function" && matchMedia("(hover: hover)").matches;

  function startButtons() {
    const layer = document.createElement(LAYER_TAG);
    layer.style.cssText = "display:contents";
    document.documentElement.append(layer);
    const entries = new Map();

    const actionAnchorOf = bar => bar.layout === "column" ? bar.container.firstElementChild : bar.item;

    const show = (entry, anchor, placement, gap, extra, second = null) => {
      const style = (ANCHOR_SUPPORT
        ? anchoredStyle(anchorNameOf(anchor), placement, gap, second && anchorNameOf(second))
        : fixedStyle(anchor, placement, gap, second)) + extra;
      entry.anchor = anchor;
      entry.second = second;
      entry.placement = placement;
      entry.gap = gap;
      entry.extra = extra;
      if (entry.style !== style) {
        entry.host.style.cssText = style;
        entry.style = style;
        /* The hover offsets were part of the old style; they are set again on the next hover
           check (after every scan). */
        entry.offsets = null;
      }
    };

    /* When the story changes, Instagram slides and zooms the next story's card into place, and
       its controls appear a moment later. Measured during that animation, the buttons would come
       out small and in the wrong place and then jump. So a story's buttons are shown only once
       its card and controls have kept their size and place for a scan; until then they are
       hidden (undefined). Once shown, the placement is kept as long as the card keeps its size:
       the buttons follow the card on their own, and measuring again on every scan made them
       blink whenever something small changed, such as a scrolling song title. A story that has
       no controls at all gets its floating bar (null) after a second. */
    const settled = new WeakMap();
    const storySpot = (media, kind, now) => {
      const state = settled.get(media);
      if (state?.shown && state.spot.control.isConnected && state.spot.card.isConnected) {
        const rect = state.spot.card.getBoundingClientRect();
        if (Math.abs(rect.width - state.width) <= 2 && Math.abs(rect.height - state.height) <= 2) return state.spot;
      }
      const spot = storyHeaderSpot(media, kind === "storyVideo" ? 3 : 2);
      const card = spot?.card.getBoundingClientRect();
      const control = spot?.control.getBoundingClientRect();
      const key = spot
        ? spot.placement + "|" + [spot.size, spot.gap, spot.icon, card.width, card.height, control.left, control.top].map(Math.round).join("|")
        : "none";
      if (!state || state.key !== key) {
        settled.set(media, { key, since: now });
        soon();
        return undefined;
      }
      if (!spot) {
        if (now - state.since >= 1000) return null;
        soon();
        return undefined;
      }
      settled.set(media, { key, since: state.since, shown: true, spot, width: card.width, height: card.height });
      return spot;
    };

    const scan = () => {
      const bars = findActionBars();
      const actions = [];
      const mainAnchors = new Set();
      for (const bar of bars) {
        /* A post's main media is known from its action row even while the row itself is still
           below the screen (a tall photo in the feed); otherwise the photo would get a floating
           bar until the row scrolled into view. */
        if (!isNearScreen(bar.container)) continue;
        const fit = bar.layout === "column" ? { size: 24, gap: 20 } : rowFit(bar);
        if (!fit) continue;
        const main = mainMediaOf(bar.container);
        if (main) {
          const anchor = coverAnchorOf(main);
          if (anchor) mainAnchors.add(anchor);
          const frame = slideFrameOf(main);
          if (frame) mainAnchors.add(frame);
          const carousel = carouselFrameOf(main);
          if (carousel) mainAnchors.add(carousel);
        }
        /* Rows just off screen get their buttons in advance; rows on screen only when nothing
           (a post window) covers them. */
        const anchor = actionAnchorOf(bar);
        if (!anchor || !isNearScreen(anchor) || !isShown(bar.container, false)) continue;
        const anchorRect = visibleRect(anchor);
        if (anchorRect && !isUncovered(bar.container, ...centreOf(anchorRect))) continue;
        const save = bar.item.querySelector("svg");
        actions.push({ bar, anchor, ...fit, color: getComputedStyle(save || bar.item).color });
      }
      /* Nothing in a post's main media box gets a floating bar: not the photo or video, nor a
         video's cover image, which can be told apart from the video differently. */
      const isMainMedia = target => [...mainAnchors].some(anchor => anchor === target.anchor || anchor.contains(target.element));
      const targets = findFloatingTargets(hoveredHighlight);
      const floats = targets.filter(target => !(target.kind === "post" && isMainMedia(target)));

      const current = new Set();
      for (const { bar, anchor, size, gap, color } of actions) {
        const key = bar.container;
        current.add(key);
        let entry = entries.get(key);
        if (!entry) {
          entry = { host: buildActionHost(bar), style: null };
          entries.set(key, entry);
          layer.append(entry.host);
        }
        show(entry, anchor, bar.layout === "column" ? "above" : "before", gap,
          ";color:" + color + ";--size:" + size + "px;--gap:" + gap + "px");
      }
      const now = performance.now();
      for (const { element, kind, anchor, link, slides } of floats) {
        /* A story's buttons go beside its controls; a story without them gets a floating bar. */
        const spot = kind.startsWith("story") ? storySpot(element, kind, now) : null;
        if (spot === undefined) continue;
        /* A carousel has one bar, kept by its frame: when the slide changes, the bar is rebuilt
           for the new slide in place, still shown if the pointer is over it, so it doesn't blink. */
        const key = slides ? anchor : element;
        current.add(key);
        const hostKind = spot ? kind + " header" : kind;
        let entry = entries.get(key);
        if (!entry || entry.kind !== hostKind || entry.media !== element) {
          const hovered = !!entry?.host.hasAttribute("data-hover");
          entry?.host.closeCarouselMenu?.();
          entry?.host.remove();
          entry = { kind: hostKind, media: element, host: spot ? buildStoryHeaderHost(element, kind) : buildFloatingHost(element, kind, link), style: null };
          if (hovered) entry.host.setAttribute("data-hover", "");
          entries.set(key, entry);
          layer.append(entry.host);
        }
        /* Grid tiles, media in messages and the profile picture: on hover. */
        const hoverOnly = !spot && canHover && HOVER_KINDS.includes(kind);
        if (entry.hoverOnly !== hoverOnly) {
          entry.hoverOnly = hoverOnly;
          entry.host.toggleAttribute("data-hover-only", hoverOnly);
        }
        if (spot) {
          show(entry, spot.control, spot.placement, spot.placement === "below" ? 8 : spot.gap,
            ";color:" + spot.color + ";--size:" + spot.size + "px;--gap:" + spot.gap + "px;--icon:" + spot.icon + "px", spot.card);
        } else {
          show(entry, anchor, "cover", 0, "");
        }
      }
      /* The profile's All highlights and All posts buttons, each on what it opens: a circle
         first in the row of highlights, and a round button beside the Posts tab's icon. Where
         the circle can't be put in the row (Instagram's layout has changed), a small bar beside
         the row instead. All posts is shown only beside the Posts tab: a private account the
         viewer doesn't follow and an account without posts have no tabs, so they get no button
         (asking Instagram whether an account is private can fail). It also waits for that answer,
         so it doesn't appear and then go away. A bar is shown while nothing (a story or post
         window) covers its anchor, and where it goes is worked out once per anchor and width, so
         it doesn't move about. */
      const placeProfileBar = (anchor, tray, extraStyle) => {
        const rect = isNearScreen(anchor) && isShown(anchor, false) ? visibleRect(anchor) : null;
        if (!isNearScreen(anchor) || !isShown(anchor, false) || (rect && !isUncovered(anchor, ...centreOf(rect)))) return null;
        current.add(anchor);
        let entry = entries.get(anchor);
        if (!entry) {
          entry = { kind: "profile", host: buildProfileBarHost(tray), style: null };
          entries.set(anchor, entry);
          layer.append(entry.host);
        }
        const width = Math.round(anchor.getBoundingClientRect().width);
        if (entry.anchorWidth !== width && rect) {
          entry.anchorWidth = width;
          entry.profilePlacement = profileBarPlacement(anchor, 1);
        }
        const placement = entry.profilePlacement || "below-end";
        /* Beside the row of highlights, the bar is lined up with the middle of the circles, not of
           the circles and their titles together. */
        const circle = tray && (placement === "before" || placement === "end") ? tray.querySelector(HIGHLIGHT_LINK + " img") : null;
        const circleRect = circle?.getBoundingClientRect();
        const offset = circleRect?.height
          ? Math.max(0, Math.round((circleRect.top + circleRect.bottom) / 2 - tray.getBoundingClientRect().top - PROFILE_BAR.height / 2))
          : null;
        show(entry, anchor, placement, PROFILE_BAR.gap, (offset === null
          ? ";display:flex;align-items:center"
          : ";display:flex;align-items:flex-start;box-sizing:border-box;padding-top:" + offset + "px") + (extraStyle || ""));
        return placement;
      };
      const tray = highlightTray();
      const onProfile = !!(tray || profileHeader());
      const access = onProfile ? canSeePosts(profileOfPage(), soon) : null;
      const withPosts = !!access && !headerSaysNoPosts();

      /* The circle goes into Instagram's own page, in the frame around the row of highlights, so
         it is covered by whatever covers them. It is put back only when it isn't in place, as
         moving it is a change of the page that starts another scan. It is measured again only
         while no highlight is pointed at, as Instagram may enlarge that one. The frame's own
         style is put back when the circle goes. */
      const frame = tray ? allHighlightsFrame(tray) : null;
      const firstHighlight = tray?.querySelector(HIGHLIGHT_LINK);
      if (frame && firstHighlight) {
        current.add(frame);
        let entry = entries.get(frame);
        if (!entry) {
          const host = buildAllHighlightsHost();
          const saved = { paddingLeft: frame.style.paddingLeft, position: frame.style.position };
          entry = {
            kind: "allHighlights", host, style: null, restore: () => {
              host.remove();
              frame.style.paddingLeft = saved.paddingLeft;
              frame.style.position = saved.position;
            },
          };
          entries.set(frame, entry);
        }
        if (frame.firstElementChild !== entry.host) frame.prepend(entry.host);
        if (!hoveredHighlight || !entry.look) entry.look = allHighlightsLook(firstHighlight, frame) || entry.look;
        const look = entry.look;
        if (look) {
          if (frame.style.paddingLeft !== look.width + "px") frame.style.paddingLeft = look.width + "px";
          if (getComputedStyle(frame).position === "static") frame.style.position = "relative";
          if (entry.style !== look.style) {
            entry.host.style.cssText = look.style;
            entry.style = look.style;
          }
        }
      } else if (tray) {
        placeProfileBar(tray, tray, "");
      }

      if (withPosts) {
        const postsIcon = postsTabIcon();
        const rect = postsIcon && isNearScreen(postsIcon) && isShown(postsIcon, false) ? visibleRect(postsIcon) : null;
        if (postsIcon && (!rect || isUncovered(postsIcon, ...centreOf(rect)))) {
          current.add(postsIcon);
          let entry = entries.get(postsIcon);
          if (!entry) {
            entry = { kind: "postsButton", host: buildPostsButtonHost(), style: null };
            entries.set(postsIcon, entry);
            layer.append(entry.host);
          }
          show(entry, postsIcon, "side", 8, ";color:" + getComputedStyle(postsIcon).color);
        }
      }

      if (onProfile && canSeeFollows(profileOfPage(), soon)) {
        const followsAnchor = followButtonAnchor();
        const rect = followsAnchor && isNearScreen(followsAnchor) && isShown(followsAnchor, false) ? visibleRect(followsAnchor) : null;
        if (followsAnchor && (!rect || isUncovered(followsAnchor, ...centreOf(rect)))) {
          current.add(followsAnchor);
          let entry = entries.get(followsAnchor);
          if (!entry) {
            entry = { kind: "followsButton", host: buildFollowsButtonHost(), style: null };
            entries.set(followsAnchor, entry);
            layer.append(entry.host);
          }
          const colorNode = followsAnchor.querySelector("span") || followsAnchor;
          const anchorColor = getComputedStyle(colorNode).color || getComputedStyle(document.body).color;
          const anchorRect = followsAnchor.getBoundingClientRect();
          const placement = anchorRect.right + 46 <= innerWidth ? "side" : "below-end";
          show(entry, followsAnchor, placement, placement === "side" ? 10 : 6, ";color:" + anchorColor);
        }
      }

      updateCountDeltas(onProfile ? profileOfPage() : null, soon);

      for (const [key, entry] of entries) {
        if (!key.isConnected || (entry.restore && !current.has(key))) {
          entry.host.closeCarouselMenu?.();
          if (entry.restore) entry.restore();
          else entry.host.remove();
          entries.delete(key);
        } else if (!current.has(key) && entry.style) {
          entry.host.closeCarouselMenu?.();
          entry.host.style.display = "none";
          entry.style = null;
        }
      }
    };

    /* The highlight circle under the pointer. Moving onto its buttons keeps it. While anything
       scrolls (the row of highlights itself, with Shift and the wheel), circles pass under a
       still pointer one after another; a scan for each of them made scrolling stutter, so then
       none is pointed at until the scrolling stops (onScrollForHighlight). */
    let hoveredHighlight = null;
    let scrollEnd = null;
    let rowScrolling = false;
    const onPointerOver = event => {
      if (scrollEnd || event.target.closest?.(HOST_TAG)) return;
      const link = event.target.closest?.(HIGHLIGHT_LINK) || null;
      if (link === hoveredHighlight) return;
      hoveredHighlight = link;
      safeScan();
    };
    addEventListener("pointerover", onPointerOver, true);

    /* Which hover-only bar's media the pointer is over. Instagram's own elements are under the
       pointer, not our bars, so this is worked out from the pointer's position and each bar's
       anchor; again after scrolling and after each scan, as things move under a still pointer. */
    let pointer = null;
    /* The bar goes into the visible part of its media: the part not cut off by the window or a
       scrolling area. */
    const updateHover = () => {
      for (const entry of entries.values()) {
        if (!entry.hoverOnly) continue;
        let inside = false;
        if (pointer && entry.style && entry.anchor?.isConnected) {
          const rect = entry.anchor.getBoundingClientRect();
          if (pointer.x >= rect.left && pointer.x <= rect.right && pointer.y >= rect.top && pointer.y <= rect.bottom) {
            const clip = clippedBox(entry.anchor);
            const box = clip && {
              left: Math.max(clip.left, 0),
              top: Math.max(clip.top, 0),
              right: Math.min(clip.right, innerWidth),
              bottom: Math.min(clip.bottom, innerHeight),
            };
            inside = !!box && pointer.x >= box.left && pointer.x <= box.right && pointer.y >= box.top && pointer.y <= box.bottom;
            if (inside) {
              const offsets = "--dx:" + Math.round(box.left - rect.left) + "px;--dy:" + Math.round(box.top - rect.top) +
                "px;--dr:" + Math.round(rect.right - box.right) + "px;--db:" + Math.round(rect.bottom - box.bottom) + "px";
              if (entry.offsets !== offsets) {
                entry.offsets = offsets;
                for (const part of offsets.split(";")) {
                  const [name, value] = part.split(":");
                  entry.host.style.setProperty(name, value);
                }
              }
            }
          }
        }
        if (entry.host.hasAttribute("data-hover") !== inside) entry.host.toggleAttribute("data-hover", inside);
      }
    };
    /* Worked out at once (only the bars on screen are checked), not in an animation frame,
       which a background tab never runs. */
    const hoverSoon = () => {
      if (!rowScrolling) updateHover();
    };
    const onPointerMove = event => {
      pointer = event.pointerType === "touch" ? null : { x: event.clientX, y: event.clientY };
      hoverSoon();
    };
    const onPointerOut = event => {
      if (!event.relatedTarget) {
        pointer = null;
        hoverSoon();
      }
    };
    /* Leaving the page (opening a picture in a new tab, switching windows) hides the bars: the
       pointer is no longer over the page, and it may be elsewhere when the user comes back. */
    const onLeave = () => {
      pointer = null;
      hoverSoon();
    };
    addEventListener("pointermove", onPointerMove, { capture: true, passive: true });
    document.addEventListener("pointerout", onPointerOut, true);
    addEventListener("blur", onLeave);
    addEventListener("scroll", hoverSoon, { capture: true, passive: true });
    /* Scrolling hides a highlight's buttons; 200 ms after it stops, the circle under the pointer
       gets them again. While the row of highlights itself scrolls, nothing is scanned: Instagram
       adds and removes circles as the row moves, and a scan after each change (or every 400 ms)
       made the row stutter. One scan follows when it stops. */
    const onScrollForHighlight = event => {
      if (hoveredHighlight) {
        hoveredHighlight = null;
        safeScan();
      }
      const target = event.target;
      if (target?.nodeType === 1 && target.querySelector(HIGHLIGHT_LINK)) rowScrolling = true;
      clearTimeout(scrollEnd);
      scrollEnd = setTimeout(() => {
        scrollEnd = null;
        const wasRow = rowScrolling;
        rowScrolling = false;
        const under = pointer && document.elementFromPoint(pointer.x, pointer.y);
        const link = under && !under.closest(HOST_TAG) ? under.closest(HIGHLIGHT_LINK) : null;
        const changed = !!link && link !== hoveredHighlight;
        if (changed) hoveredHighlight = link;
        if (changed || wasRow) safeScan();
      }, 200);
    };
    addEventListener("scroll", onScrollForHighlight, { capture: true, passive: true });

    const safeScan = () => {
      try {
        scan();
      } catch (error) {
        console.error("[Instagram Downloader]", error);
      }
      hoverSoon();
    };

    /* A scan soon after Instagram changes the page or the page scrolls, at most every 150 ms. */
    let pending = null;
    const soon = () => {
      if (!pending && !rowScrolling) pending = setTimeout(() => {
        pending = null;
        safeScan();
      }, 150);
    };
    const observer = new MutationObserver(soon);
    observer.observe(document.body, { childList: true, subtree: true });
    addEventListener("scroll", soon, { capture: true, passive: true });

    /* Without anchor positioning, fixed positions follow the page as it scrolls. */
    let frame = 0;
    const follow = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        for (const entry of entries.values()) {
          if (entry.style && entry.anchor?.isConnected) show(entry, entry.anchor, entry.placement, entry.gap, entry.extra, entry.second);
        }
      });
    };
    if (!ANCHOR_SUPPORT) {
      addEventListener("scroll", follow, true);
      addEventListener("resize", follow);
    }

    /* A scan saved or deleted in the tracker's tab changes what the profile is compared with. */
    const onRecords = ({ data }) => {
      if (data?.type === "theme" || data?.type === "themeMode") return;
      followRecords.clear();
      soon();
    };
    ftChannel?.addEventListener("message", onRecords);

    safeScan();
    const timer = setInterval(() => {
      if (rowScrolling) return;
      safeScan();
      repaintAll();
    }, 400);
    return {
      stop() {
        clearInterval(timer);
        clearTimeout(pending);
        observer.disconnect();
        ftChannel?.removeEventListener("message", onRecords);
        updateCountDeltas(null, soon);
        removeEventListener("scroll", soon, true);
        removeEventListener("scroll", follow, true);
        removeEventListener("resize", follow);
        removeEventListener("pointerover", onPointerOver, true);
        removeEventListener("pointermove", onPointerMove, true);
        document.removeEventListener("pointerout", onPointerOut, true);
        removeEventListener("blur", onLeave);
        removeEventListener("scroll", hoverSoon, true);
        removeEventListener("scroll", onScrollForHighlight, true);
        clearTimeout(scrollEnd);
        closeOpenCarouselMenu?.();
        layer.remove();
        for (const entry of entries.values()) entry.restore ? entry.restore() : entry.host.remove();
        for (const node of document.querySelectorAll("[style*='--instagram-downloader-']")) node.style.removeProperty("anchor-name");
      },
    };
  }

  function toast(message) {
    const note = document.createElement("div");
    note.textContent = message;
    note.setAttribute("role", "status");
    note.style.cssText =
      "position:fixed;left:50%;bottom:32px;transform:translateX(-50%);z-index:2147483647;padding:10px 16px;" +
      "border-radius:999px;background:rgba(22,22,22,.85);color:#fff;font:14px -apple-system,sans-serif;pointer-events:none";
    document.documentElement.append(note);
    setTimeout(() => note.remove(), 2500);
  }

  /* ---------- The list of downloads ---------- */

  /* A panel over the page (opened from Tampermonkey's menu) listing what was downloaded, newest
     first: a small picture, whose it is, what was saved, the caption, when, a link to it and a
     button that forgets it (its button is no longer red). A search box filters the list.
     Downloads from before details were kept show what their key tells: what kind, and a link
     when one can be made. Several downloads of one post (its photos) share one line. */
  const PANEL_CSS = [
    ":host{all:initial;position:fixed;inset:0;z-index:2147483647;display:grid;place-items:center;background:rgba(0,0,0,.6);",
    "font:14px -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#e8e8e8}",
    ".panel{width:min(880px,calc(100vw - 32px));height:min(82vh,920px);display:flex;flex-direction:column;background:#161616;",
    "border-radius:16px;box-shadow:0 24px 70px rgba(0,0,0,.55),inset 0 0 0 1px rgba(255,255,255,.06);overflow:hidden}",
    "header{display:flex;align-items:center;gap:12px;padding:16px 18px;border-bottom:1px solid #262626}",
    "h2{margin:0;font-size:17px;font-weight:600;color:#fff;white-space:nowrap}",
    ".count{color:#888;font-size:13px;white-space:nowrap}",
    "input{flex:1;min-width:0;box-sizing:border-box;background:#222;border:1px solid #2e2e2e;border-radius:999px;padding:8px 14px;",
    "color:#eee;font:inherit;outline:none}",
    "input:focus{border-color:#555}",
    "button{all:unset;box-sizing:border-box;cursor:pointer;display:grid;place-items:center;border-radius:50%;flex:none}",
    "button:focus-visible{outline:2px solid currentColor;outline-offset:1px}",
    ".close{width:32px;height:32px;color:#aaa}",
    ".close:hover{background:#262626;color:#fff}",
    "svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}",
    ".list{flex:1;overflow:auto;padding:4px 8px 14px}",
    ".section{padding:16px 10px 6px;color:#888;font-size:12px;font-weight:600;letter-spacing:.03em}",
    ".row{display:flex;align-items:center;gap:12px;padding:8px 10px;border-radius:10px}",
    ".row:hover{background:#1f1f1f}",
    ".thumb{width:48px;height:64px;flex:none;border-radius:8px;background:#262626 center/cover no-repeat;display:grid;place-items:center;color:#555}",
    ".thumb.round{height:48px;border-radius:50%}",
    ".main{flex:1;min-width:0}",
    ".top{display:flex;align-items:center;gap:8px;min-width:0}",
    ".owner{font-weight:600;color:#fff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
    ".kind{flex:none;padding:1px 8px;border-radius:999px;font-size:12px;font-weight:600;color:var(--accent);background:var(--accent-bg)}",
    ".text{color:#999;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:3px}",
    ".when{flex:none;color:#777;font-size:12px;text-align:right;white-space:nowrap}",
    "a{flex:none;color:#8ab4f8;text-decoration:none;font-size:13px;white-space:nowrap}",
    "a:hover{text-decoration:underline}",
    ".remove{width:30px;height:30px;color:#666}",
    ".remove:hover{background:#2a2a2a;color:#ff6b6b}",
    ".remove svg{width:16px;height:16px}",
    ".more{margin:12px auto 0;padding:8px 16px;border-radius:999px;background:#222;color:#ddd;display:block;width:max-content}",
    ".more:hover{background:#2a2a2a}",
    ".empty{padding:48px 16px;text-align:center;color:#777}",
  ].join("");

  const PANEL_ICONS = {
    close: ["M6 6l12 12", "M18 6 6 18"],
    remove: ["M4.5 7h15", "M9.5 7V5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v2", "M6.5 7l1 12a1.5 1.5 0 0 0 1.5 1.5h6a1.5 1.5 0 0 0 1.5-1.5l1-12"],
    picture: ["M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z", "m20 15-5-5L5 20"],
  };
  function panelIcon(name) {
    const namespace = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(namespace, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    for (const data of PANEL_ICONS[name]) {
      const path = document.createElementNS(namespace, "path");
      path.setAttribute("d", data);
      svg.append(path);
    }
    return svg;
  }

  const PAGE_SIZE = 150;

  /* Labels saved by earlier, English versions, in Turkish. */
  const trKind = kind => String(kind || "")
    .replace(/^Photo(?= \d|$)/, "Fotoğraf")
    .replace(/^Story video$/, "Hikâye videosu")
    .replace(/^Story photo$/, "Hikâye fotoğrafı")
    .replace(/^Profile picture$/, "Profil fotoğrafı")
    .replace(/^Highlight cover$/, "Öne çıkan kapağı")
    .replace(/^Reel$/, "Reels");

  /* site: { title, accent, accentBg, groupOf(key, details), describeKey(key) → { kind, link, round, id },
     kindOf(kinds) }. */
  function openDownloads(site) {
    if (document.querySelector(HOST_TAG + "[data-panel]")) return;
    const records = [...downloaded.keys()].filter(isDownloaded).map(key => ({
      key,
      info: gm ? GM_getValue("i:" + key, null) : null,
    }));
    /* One line per post: the newest download of it leads, the others add what they saved. */
    const groups = new Map();
    for (const record of records) {
      const id = site.groupOf(record.key, record.info);
      const group = groups.get(id) || { keys: [], records: [] };
      group.keys.push(record.key);
      group.records.push(record);
      groups.set(id, group);
    }
    const lines = [...groups.values()].map(group => {
      group.records.sort((a, b) => (b.info?.at || 0) - (a.info?.at || 0));
      const lead = group.records.find(record => record.info) || group.records[0];
      const fallback = site.describeKey(lead.key);
      const info = lead.info || {};
      const kinds = [...new Set(group.records.map(record => trKind(record.info?.kind) || site.describeKey(record.key).kind))];
      const owner = info.owner ? (info.name && info.name.toLowerCase() !== info.owner.toLowerCase() ? info.owner + " (" + info.name + ")" : info.owner) : "";
      return {
        keys: group.keys,
        at: info.at || 0,
        owner,
        text: (info.text || "").replace(/^Highlight · /, "Öne çıkan · "),
        kind: site.kindOf ? site.kindOf(kinds) : kinds.join(", "),
        link: info.link || fallback.link || "",
        thumb: group.records.map(record => record.info?.thumb).find(Boolean) || "",
        round: fallback.round,
        id: fallback.id || "",
      };
    }).sort((a, b) => b.at - a.at);

    const host = document.createElement(HOST_TAG);
    host.dataset.panel = "";
    host.style.setProperty("--accent", site.accent);
    host.style.setProperty("--accent-bg", site.accentBg);
    const root = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = PANEL_CSS;
    const panel = document.createElement("div");
    panel.className = "panel";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", site.title);
    const header = document.createElement("header");
    const title = document.createElement("h2");
    title.textContent = site.title;
    const count = document.createElement("span");
    count.className = "count";
    const search = document.createElement("input");
    search.type = "search";
    search.placeholder = "Hesap, açıklama veya türe göre ara";
    const close = document.createElement("button");
    close.className = "close";
    close.title = "Kapat (Esc)";
    close.setAttribute("aria-label", "Kapat");
    close.append(panelIcon("close"));
    header.append(title, count, search, close);
    const list = document.createElement("div");
    list.className = "list";
    panel.append(header, list);
    root.append(style, panel);

    let shown = PAGE_SIZE;
    const matching = () => {
      const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
      return lines.filter(line => {
        const text = (line.owner + " " + line.text + " " + line.kind + " " + line.id).toLowerCase();
        return words.every(word => text.includes(word));
      });
    };
    const render = () => {
      const found = matching();
      count.textContent = found.length === lines.length ? lines.length + "" : found.length + " / " + lines.length;
      list.textContent = "";
      if (!found.length) {
        const empty = document.createElement("div");
        empty.className = "empty";
        empty.textContent = lines.length ? "Aramayla eşleşen bir şey yok." : "Henüz bir şey indirilmedi.";
        list.append(empty);
        return;
      }
      let section = null;
      for (const line of found.slice(0, shown)) {
        const name = line.at ? new Date(line.at).toLocaleDateString("tr-TR", { year: "numeric", month: "long", day: "numeric" })
          : "Daha önce (ayrıntıları saklanmamış)";
        if (name !== section) {
          section = name;
          const heading = document.createElement("div");
          heading.className = "section";
          heading.textContent = name;
          list.append(heading);
        }
        list.append(renderLine(line));
      }
      if (found.length > shown) {
        const more = document.createElement("button");
        more.className = "more";
        more.textContent = Math.min(PAGE_SIZE, found.length - shown) + " tane daha göster";
        more.addEventListener("click", () => {
          shown += PAGE_SIZE;
          render();
        });
        list.append(more);
      }
    };
    const renderLine = line => {
      const row = document.createElement("div");
      row.className = "row";
      const thumb = document.createElement("div");
      thumb.className = "thumb" + (line.round ? " round" : "");
      if (line.thumb) thumb.style.backgroundImage = "url(\"" + line.thumb + "\")";
      else thumb.append(panelIcon("picture"));
      const main = document.createElement("div");
      main.className = "main";
      const top = document.createElement("div");
      top.className = "top";
      const owner = document.createElement("span");
      owner.className = "owner";
      owner.textContent = line.owner || line.id;
      const kind = document.createElement("span");
      kind.className = "kind";
      kind.textContent = line.kind;
      top.append(owner, kind);
      main.append(top);
      if (line.text) {
        const text = document.createElement("div");
        text.className = "text";
        text.textContent = line.text;
        text.title = line.text;
        main.append(text);
      }
      const when = document.createElement("span");
      when.className = "when";
      if (line.at) {
        when.textContent = new Date(line.at).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
        when.title = new Date(line.at).toLocaleString("tr-TR");
      }
      row.append(thumb, main, when);
      if (line.link) {
        const link = document.createElement("a");
        link.href = line.link;
        link.target = "_blank";
        link.rel = "noopener";
        link.textContent = "Aç ↗";
        row.append(link);
      }
      const remove = document.createElement("button");
      remove.className = "remove";
      remove.title = "Bu indirmeyi unut (düğmesi artık kırmızı olmaz; dosya silinmez)";
      remove.setAttribute("aria-label", remove.title);
      remove.append(panelIcon("remove"));
      remove.addEventListener("click", () => {
        for (const key of line.keys) forgetDownload(key);
        lines.splice(lines.indexOf(line), 1);
        row.remove();
        const found = matching().length;
        count.textContent = found === lines.length ? lines.length + "" : found + " / " + lines.length;
      });
      row.append(remove);
      return row;
    };

    const shut = () => {
      host.remove();
      document.removeEventListener("keydown", onKey, true);
    };
    const onKey = event => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        shut();
      }
    };
    document.addEventListener("keydown", onKey, true);
    close.addEventListener("click", shut);
    host.addEventListener("click", event => {
      if (event.composedPath()[0] === host) shut();
    });
    /* Keys typed in the search box don't reach the site (which would pause a video or scroll). */
    for (const type of ["keydown", "keyup", "keypress"]) host.addEventListener(type, event => event.stopPropagation());
    search.addEventListener("input", () => {
      shown = PAGE_SIZE;
      render();
    });
    render();
    document.documentElement.append(host);
    search.focus();
  }

  /* Converts Instagram's numeric media id back to a post code (/p/CODE/). */
  function pkToShortcode(pk) {
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let number = BigInt(pk);
    let code = "";
    while (number > 0n) {
      code = alphabet[Number(number % 64n)] + code;
      number /= 64n;
    }
    return code;
  }

  /* How Instagram's downloads are listed: the photos and videos of one post share a line. */
  const DOWNLOADS_SITE = {
    title: "Instagram indirmeleri",
    accent: "#ff3040",
    accentBg: "rgba(255,48,64,.16)",
    groupOf: (key, details) => /\/p\//.test(details?.link || "") ? details.link : key,
    describeKey: key => {
      const [type, ...rest] = key.split(":");
      const id = rest.join(":");
      if (type === "u") return { kind: "Profil fotoğrafı", link: "https://www.instagram.com/" + id + "/", round: true, id: "@" + id };
      if (type === "h") return { kind: "Öne çıkan kapağı", link: "https://www.instagram.com/stories/highlights/" + id + "/", round: true, id };
      if (type === "f") return { kind: "Fotoğraf", link: "", id: id.split("?")[0].slice(0, 40) };
      let code = "";
      try {
        code = pkToShortcode(id);
      } catch (ignored) {}
      return { kind: "Fotoğraf veya video", link: code ? "https://www.instagram.com/p/" + code + "/" : "", id: code || id };
    },
    /* Many photos of one post are counted. */
    kindOf: kinds => kinds.length > 3 ? kinds.length + " fotoğraf ve video" : kinds.join(", "),
  };

  /* ---------- Follow tracker: analysis engine ---------- */

  /* Every account X has a 2-bit relationship with a tracked profile P at any snapshot:
     M = mutual (P follows X and X follows P), O = P follows X only (not following back),
     I = X follows P only (profile does not follow back), N = neither. Comparing two snapshots
     classifies every change into one of 12 disjoint transitions. */
  const FT_STATE_LABEL = {
    M: "Kar\u015f\u0131l\u0131kl\u0131",
    O: "Geri takip etmiyor",
    I: "Profil takip etmiyor",
    N: "\u0130li\u015fki yok",
  };

  const FT_TRANSITIONS = {
    "M->N": {
      key: "M->N", from: "M", to: "N", priority: 1, tone: "critical", canCheckAccount: true,
      label: "\u00c7ift y\u00f6nl\u00fc kopma",
      shortLabel: "Kar\u015f\u0131l\u0131kl\u0131 \u2192 \u0130li\u015fki yok",
      detail: "Hem takibi b\u0131rakt\u0131 hem profilin onu takibi d\u00fc\u015ft\u00fc (takipten \u00e7\u0131karma / engel / hesap dondurma).",
    },
    "M->O": {
      key: "M->O", from: "M", to: "O", priority: 2, tone: "danger", canCheckAccount: false,
      label: "Takibi b\u0131rakt\u0131 (yeni geri takip etmeyen)",
      shortLabel: "Kar\u015f\u0131l\u0131kl\u0131 \u2192 Geri takip etmiyor",
      detail: "Kar\u015f\u0131 taraf takibi b\u0131rakt\u0131, profil h\u00e2l\u00e2 takip ediyor.",
    },
    "N->O": {
      key: "N->O", from: "N", to: "O", priority: 3, tone: "warn", canCheckAccount: false,
      label: "Yeni takip edildi (geri takip yok)",
      shortLabel: "Yeni takip \u2192 Geri takip etmiyor",
      detail: "Profil bu hesab\u0131 yeni takip etti, kar\u015f\u0131 taraf hen\u00fcz geri takip etmiyor.",
    },
    "I->O": {
      key: "I->O", from: "I", to: "O", priority: 4, tone: "warn", canCheckAccount: false,
      label: "Rol de\u011fi\u015fti (Takip\u00e7i \u2192 Geri takip etmeyen)",
      shortLabel: "Takip\u00e7iydi \u2192 Geri takip etmiyor",
      detail: "Profil bu hesab\u0131 takip etti ancak kar\u015f\u0131 taraf ayn\u0131 arada takibi b\u0131rakt\u0131.",
    },
    "M->I": {
      key: "M->I", from: "M", to: "I", priority: 5, tone: "info", canCheckAccount: false,
      label: "Profil takibi d\u00fc\u015ft\u00fc (o h\u00e2l\u00e2 takip ediyor)",
      shortLabel: "Kar\u015f\u0131l\u0131kl\u0131 \u2192 Sadece o takip ediyor",
      detail: "Profil takibi b\u0131rakt\u0131 veya kar\u015f\u0131 taraf profili takip\u00e7ilerinden \u00e7\u0131kard\u0131.",
    },
    "O->N": {
      key: "O->N", from: "O", to: "N", priority: 6, tone: "muted", canCheckAccount: true,
      label: "Tek tarafl\u0131 takip bitti",
      shortLabel: "Geri takip etmiyordu \u2192 \u0130li\u015fki yok",
      detail: "Profil takibi b\u0131rakt\u0131, kar\u015f\u0131 taraf takip\u00e7iden \u00e7\u0131kard\u0131/engelledi veya hesap donduruldu.",
    },
    "I->N": {
      key: "I->N", from: "I", to: "N", priority: 7, tone: "muted", canCheckAccount: true,
      label: "Tek tarafl\u0131 takip\u00e7i gitti",
      shortLabel: "Sadece o takip ediyordu \u2192 \u0130li\u015fki yok",
      detail: "Takip\u00e7i takibi b\u0131rakt\u0131, takip\u00e7ilerden \u00e7\u0131kar\u0131ld\u0131 veya hesap donduruldu.",
    },
    "O->I": {
      key: "O->I", from: "O", to: "I", priority: 8, tone: "info", canCheckAccount: false,
      label: "Rol de\u011fi\u015fti (Geri takip etmeyen \u2192 Takip\u00e7i)",
      shortLabel: "Profil takip ediyordu \u2192 Sadece o takip ediyor",
      detail: "Kar\u015f\u0131 taraf profili takip etti, profilin onu takibi d\u00fc\u015ft\u00fc.",
    },
    "O->M": {
      key: "O->M", from: "O", to: "M", priority: 9, tone: "good", canCheckAccount: false,
      label: "Geri takip geldi (Kar\u015f\u0131l\u0131kl\u0131 oldu)",
      shortLabel: "Geri takip etmiyordu \u2192 Kar\u015f\u0131l\u0131kl\u0131",
      detail: "Profil zaten takip ediyordu, kar\u015f\u0131 taraf da geri takip etti.",
    },
    "I->M": {
      key: "I->M", from: "I", to: "M", priority: 10, tone: "good", canCheckAccount: false,
      label: "Profil geri takip etti (Kar\u015f\u0131l\u0131kl\u0131 oldu)",
      shortLabel: "Takip\u00e7iydi \u2192 Kar\u015f\u0131l\u0131kl\u0131",
      detail: "Kar\u015f\u0131 taraf takip ediyordu, profil de geri takip etti.",
    },
    "N->M": {
      key: "N->M", from: "N", to: "M", priority: 11, tone: "good", canCheckAccount: false,
      label: "Yeni kar\u015f\u0131l\u0131kl\u0131 takip",
      shortLabel: "\u0130li\u015fki yok \u2192 Kar\u015f\u0131l\u0131kl\u0131",
      detail: "\u0130ki taraf da birbirini takip etti (veya dondurulmu\u015f hesap geri a\u00e7\u0131ld\u0131).",
    },
    "N->I": {
      key: "N->I", from: "N", to: "I", priority: 12, tone: "good", canCheckAccount: false,
      label: "Yeni takip\u00e7i (profil geri takip etmiyor)",
      shortLabel: "\u0130li\u015fki yok \u2192 Yeni takip\u00e7i",
      detail: "Profili yeni takip etmeye ba\u015flad\u0131, profil hen\u00fcz geri takip etmiyor.",
    },
  };

  function ftRelState(isFollowing, isFollower) {
    if (isFollowing && isFollower) return "M";
    if (isFollowing) return "O";
    if (isFollower) return "I";
    return "N";
  }

  function ftUniqueIds(list) {
    const out = [];
    const seen = new Set();
    for (const raw of list || []) {
      const id = String(raw || "").trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
    return out;
  }

  /* Partitions one snapshot into deduplicated follower/following sets and disjoint M/O/I lists. */
  function ftComputeSnapshotSets(snap) {
    const followers = ftUniqueIds(snap?.followers);
    const following = ftUniqueIds(snap?.following);
    const followersSet = new Set(followers);
    const followingSet = new Set(following);
    const mutual = [];
    const notFollowingBack = [];
    const notFollowedBack = [];
    for (const id of following) {
      if (followersSet.has(id)) mutual.push(id);
      else notFollowingBack.push(id);
    }
    for (const id of followers) {
      if (!followingSet.has(id)) notFollowedBack.push(id);
    }
    return { followers, following, followersSet, followingSet, mutual, notFollowingBack, notFollowedBack };
  }

  /* Checks if an account returned from N after previously dropping to N in earlier snapshots
     (a strong sign of temporary account deactivation/reactivation). */
  function ftFindPriorDrop(id, snapshotsUpToPrev) {
    let lastNonN = null;
    let dropped = null;
    for (const snap of snapshotsUpToPrev) {
      const sets = snap._sets || (snap._sets = ftComputeSnapshotSets(snap));
      const state = ftRelState(sets.followingSet.has(id), sets.followersSet.has(id));
      if (state !== "N") {
        lastNonN = state;
        dropped = null;
      } else if (lastNonN && !dropped) {
        dropped = { lostAt: snap.at, lostFrom: lastNonN };
      }
    }
    return dropped;
  }

  /* Collects net username changes across snapshots strictly after prevSnap up to currSnap. */
  function ftCollectUsernameChanges(prevSnap, currSnap, allSnapshots) {
    if (!currSnap) return [];
    if (!prevSnap) return [...(currSnap.usernameChanges || [])];
    const between = Array.isArray(allSnapshots) && allSnapshots.length
      ? allSnapshots.filter(s => s.at > prevSnap.at && s.at <= currSnap.at).sort((a, b) => a.at - b.at)
      : [currSnap];
    const chain = new Map();
    for (const snap of between) {
      for (const change of snap.usernameChanges || []) {
        const id = String(change.id || "");
        if (!id || !change.from || !change.to) continue;
        const existing = chain.get(id);
        if (existing) existing.to = change.to;
        else chain.set(id, { id, from: change.from, to: change.to, at: snap.at });
      }
    }
    return [...chain.values()].filter(change => change.from !== change.to);
  }

  /* Compares prevSnap (or null for baseline) against currSnap. allSnapshots (optional, oldest
     first) enables reappearance detection and cumulative username change tracking across A->B. */
  function ftComputeDiff(prevSnap, currSnap, allSnapshots = []) {
    const curr = currSnap._sets || (currSnap._sets = ftComputeSnapshotSets(currSnap));
    if (!prevSnap) {
      return {
        isBaseline: true,
        prevSnap: null,
        currSnap,
        prev: null,
        curr,
        transitions: [],
        byKey: Object.fromEntries(Object.keys(FT_TRANSITIONS).map(key => [key, []])),
        transitionById: new Map(),
        mutualBreaks: [],
        newNotFollowingBack: [],
        leftNotFollowingBack: [],
        newNotFollowedBack: [],
        leftNotFollowedBack: [],
        followersGained: [],
        followersLost: [],
        followingGained: [],
        followingLost: [],
        reappeared: [],
        usernameChanges: ftCollectUsernameChanges(null, currSnap, allSnapshots),
        counts: {
          prevFollowers: null, currFollowers: curr.followers.length, deltaFollowers: 0,
          prevFollowing: null, currFollowing: curr.following.length, deltaFollowing: 0,
          prevMutual: null, currMutual: curr.mutual.length, deltaMutual: 0,
          prevO: null, currO: curr.notFollowingBack.length, deltaO: 0,
          prevI: null, currI: curr.notFollowedBack.length, deltaI: 0,
        },
      };
    }

    const prev = prevSnap._sets || (prevSnap._sets = ftComputeSnapshotSets(prevSnap));
    const allIds = new Set([...prev.followers, ...prev.following, ...curr.followers, ...curr.following]);
    const historyUpToPrev = Array.isArray(allSnapshots)
      ? allSnapshots.filter(s => s.at <= prevSnap.at).sort((a, b) => a.at - b.at)
      : [];

    const byKey = Object.fromEntries(Object.keys(FT_TRANSITIONS).map(key => [key, []]));
    const transitions = [];
    const transitionById = new Map();
    const reappeared = [];

    for (const id of allIds) {
      const from = ftRelState(prev.followingSet.has(id), prev.followersSet.has(id));
      const to = ftRelState(curr.followingSet.has(id), curr.followersSet.has(id));
      if (from === to) continue;
      const key = from + "->" + to;
      const entry = { id, from, to, key, meta: FT_TRANSITIONS[key], reappeared: null };
      if (from === "N" && historyUpToPrev.length > 1) {
        const drop = ftFindPriorDrop(id, historyUpToPrev);
        if (drop) {
          entry.reappeared = { ...drop, returnedTo: to };
          reappeared.push(entry);
        }
      }
      transitions.push(entry);
      transitionById.set(id, entry);
      if (byKey[key]) byKey[key].push(entry);
    }

    transitions.sort((a, b) => (a.meta.priority - b.meta.priority) || a.id.localeCompare(b.id));

    const newNotFollowingBack = [...byKey["M->O"], ...byKey["N->O"], ...byKey["I->O"]];
    const leftNotFollowingBack = [...byKey["O->M"], ...byKey["O->N"], ...byKey["O->I"]];
    const newNotFollowedBack = [...byKey["M->I"], ...byKey["N->I"], ...byKey["O->I"]];
    const leftNotFollowedBack = [...byKey["I->M"], ...byKey["I->N"], ...byKey["I->O"]];
    const followersGained = [...byKey["O->M"], ...byKey["N->M"], ...byKey["N->I"], ...byKey["O->I"]];
    const followersLost = [...byKey["M->N"], ...byKey["M->O"], ...byKey["I->O"], ...byKey["I->N"]];
    const followingGained = [...byKey["N->O"], ...byKey["I->O"], ...byKey["I->M"], ...byKey["N->M"]];
    const followingLost = [...byKey["M->N"], ...byKey["M->I"], ...byKey["O->N"], ...byKey["O->I"]];
    const usernameChanges = ftCollectUsernameChanges(prevSnap, currSnap, allSnapshots);

    return {
      isBaseline: false,
      prevSnap,
      currSnap,
      prev,
      curr,
      transitions,
      byKey,
      transitionById,
      mutualBreaks: byKey["M->N"],
      newNotFollowingBack,
      leftNotFollowingBack,
      newNotFollowedBack,
      leftNotFollowedBack,
      followersGained,
      followersLost,
      followingGained,
      followingLost,
      reappeared,
      usernameChanges,
      counts: {
        prevFollowers: prev.followers.length,
        currFollowers: curr.followers.length,
        deltaFollowers: curr.followers.length - prev.followers.length,
        prevFollowing: prev.following.length,
        currFollowing: curr.following.length,
        deltaFollowing: curr.following.length - prev.following.length,
        prevMutual: prev.mutual.length,
        currMutual: curr.mutual.length,
        deltaMutual: curr.mutual.length - prev.mutual.length,
        prevO: prev.notFollowingBack.length,
        currO: curr.notFollowingBack.length,
        deltaO: curr.notFollowingBack.length - prev.notFollowingBack.length,
        prevI: prev.notFollowedBack.length,
        currI: curr.notFollowedBack.length,
        deltaI: curr.notFollowedBack.length - prev.notFollowedBack.length,
      },
    };
  }

  /* Computes how long each account currently in targetState (M, O or I) at the latest snapshot
     of snapshotsUpToCurr has continuously stayed in that state, and which state it entered from. */
  function ftComputeStreaks(targetState, snapshotsUpToCurr) {
    const streaks = new Map();
    if (!snapshotsUpToCurr?.length) return streaks;
    const last = snapshotsUpToCurr[snapshotsUpToCurr.length - 1];
    const lastSets = last._sets || (last._sets = ftComputeSnapshotSets(last));
    const list = targetState === "O" ? lastSets.notFollowingBack
      : targetState === "I" ? lastSets.notFollowedBack
      : lastSets.mutual;
    for (const snap of snapshotsUpToCurr) {
      if (!snap._sets) snap._sets = ftComputeSnapshotSets(snap);
    }
    for (const id of list) {
      let scans = 1;
      let sinceAt = last.at;
      let enteredFrom = null;
      for (let i = snapshotsUpToCurr.length - 2; i >= 0; i--) {
        const snap = snapshotsUpToCurr[i];
        const state = ftRelState(snap._sets.followingSet.has(id), snap._sets.followersSet.has(id));
        if (state === targetState) {
          scans++;
          sinceAt = snap.at;
        } else {
          enteredFrom = state;
          break;
        }
      }
      streaks.set(id, { scans, sinceAt, enteredFrom, sinceFirst: enteredFrom === null });
    }
    return streaks;
  }

  /* Builds the full chronological history of one account across all snapshots of a profile. */
  function ftBuildUserTimeline(userId, snapshots, userRecord) {
    const id = String(userId);
    const ordered = [...(snapshots || [])].sort((a, b) => a.at - b.at);
    const events = [];
    let prevState = null;
    let everSeen = false;
    for (const snap of ordered) {
      const sets = snap._sets || (snap._sets = ftComputeSnapshotSets(snap));
      const state = ftRelState(sets.followingSet.has(id), sets.followersSet.has(id));
      for (const change of snap.usernameChanges || []) {
        if (String(change.id) === id) {
          events.push({ type: "username", at: snap.at, snapId: snap.id, from: change.from, to: change.to });
        }
      }
      if (!everSeen) {
        if (state !== "N") {
          everSeen = true;
          events.push({
            type: prevState === null ? "initial" : "transition",
            at: snap.at,
            snapId: snap.id,
            from: prevState,
            to: state,
            key: prevState ? prevState + "->" + state : null,
            meta: prevState ? FT_TRANSITIONS[prevState + "->" + state] : null,
          });
        }
      } else if (state !== prevState) {
        const key = prevState + "->" + state;
        events.push({
          type: "transition",
          at: snap.at,
          snapId: snap.id,
          from: prevState,
          to: state,
          key,
          meta: FT_TRANSITIONS[key] || null,
        });
      }
      prevState = state;
    }
    return {
      id,
      user: userRecord || { u: id, n: "" },
      currentState: prevState || "N",
      events,
    };
  }

  /* Evaluates whether a fetched snapshot appears complete or was capped/interrupted. */
  function ftDetectSnapshotQuality(reported, fetched, aborted = false, error = null) {
    const warnings = [];
    const checkSide = (rep, got, label) => {
      if (aborted) return false;
      if (error) return false;
      if (typeof rep === "number" && rep >= 10 && got === 0) {
        warnings.push("Instagram " + label + " listesini bo\u015f d\u00f6nd\u00fcrd\u00fc (beklenen ~" + rep + ").");
        return false;
      }
      if (typeof rep === "number" && rep > 30 && got < rep - Math.max(3, Math.ceil(rep * 0.05))) {
        warnings.push("Instagram " + label + " listesini eksik verdi (" + got + " / ~" + rep + " al\u0131nd\u0131).");
        return false;
      }
      return true;
    };
    if (aborted) warnings.push("Tarama tamamlanmadan durduruldu.");
    if (error) warnings.push("Tarama hatayla kesildi: " + error);
    const followers = checkSide(reported?.followers, fetched?.followers ?? 0, "takip\u00e7i");
    const following = checkSide(reported?.following, fetched?.following ?? 0, "takip edilen");
    return { followers, following, allComplete: followers && following, warnings };
  }

  /* Finds the latest complete snapshot strictly before targetIndex, falling back to targetIndex - 1
     if none is complete so the user can still inspect a diff with a warning. */
  function ftFindPreviousComplete(snapshots, targetIndex) {
    if (!snapshots || targetIndex <= 0) return null;
    for (let i = targetIndex - 1; i >= 0; i--) {
      const c = snapshots[i].complete;
      if (!c || (c.followers !== false && c.following !== false)) return snapshots[i];
    }
    return snapshots[targetIndex - 1];
  }

  /* Merges fetched user records into the profile's shared dictionary and records username changes. */
  function ftMergeUsers(existingDict, fetchedUsers, timestamp) {
    const userDict = { ...(existingDict || {}) };
    const usernameChanges = [];
    const seenChange = new Set();
    for (const raw of fetchedUsers || []) {
      const id = String(raw?.pk ?? raw?.id ?? "").trim();
      if (!id) continue;
      const username = String(raw.username || "").trim();
      const fullName = String(raw.full_name ?? raw.fullName ?? "").trim();
      const isPrivate = raw.is_private ?? raw.isPrivate;
      const isVerified = raw.is_verified ?? raw.isVerified;
      const prev = userDict[id];
      const next = prev ? { ...prev } : { u: username, n: fullName };
      if (prev && prev.u && username && prev.u !== username) {
        if (!seenChange.has(id)) {
          seenChange.add(id);
          usernameChanges.push({ id, from: prev.u, to: username });
        }
        const history = Array.isArray(prev.h) ? [...prev.h] : [];
        history.push([timestamp, prev.u]);
        next.h = history.slice(-20);
      }
      delete next.s;
      delete next.sa;
      if (username) next.u = username;
      if (fullName || !prev) next.n = fullName;
      if (typeof isPrivate === "boolean") {
        if (isPrivate) next.p = 1;
        else delete next.p;
      }
      if (typeof isVerified === "boolean") {
        if (isVerified) next.v = 1;
        else delete next.v;
      }
      userDict[id] = next;
    }
    return { userDict, usernameChanges };
  }

  /* Formats an RFC 4180 CSV string with UTF-8 BOM (for Excel Turkish characters) and neutralizes
     spreadsheet formula-injection prefixes (=, +, -, @, tab, CR) with a leading apostrophe. */
  function ftBuildCsv(headers, rows) {
    const cell = value => {
      const raw = String(value ?? "");
      const safe = /^[=+\-@\t\r]/.test(raw) ? "'" + raw : raw;
      return /[",\r\n]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
    };
    return "\uFEFF" + [headers, ...rows].map(row => row.map(cell).join(",")).join("\r\n");
  }

  /* ---------- Follow tracker: storage and backup ---------- */

  /* Uses Tampermonkey storage under the "ft:" prefix (isolated from download keys "d:" and "i:"),
     or a dedicated IndexedDB database when running as a bookmarklet without GM_* APIs. */
  const FT_PREFIX = "ft:";
  const FT_PROFILES_KEY = FT_PREFIX + "profiles";
  const ftChannel = typeof BroadcastChannel === "function" ? new BroadcastChannel("instagramFollowTracker") : null;

  let ftIdbPromise = null;
  function ftOpenIdb() {
    if (!ftIdbPromise) {
      ftIdbPromise = new Promise((resolve, reject) => {
        try {
          const open = indexedDB.open("instagramFollowTracker", 1);
          open.onupgradeneeded = () => {
            if (!open.result.objectStoreNames?.contains?.("kv")) open.result.createObjectStore("kv");
          };
          open.onsuccess = () => resolve(open.result);
          open.onerror = () => reject(open.error);
        } catch (error) {
          reject(error);
        }
      });
    }
    return ftIdbPromise;
  }

  async function ftKvGet(key, fallback = null) {
    if (gm) {
      const value = GM_getValue(key, undefined);
      return value === undefined ? fallback : value;
    }
    try {
      const db = await ftOpenIdb();
      const store = db.transaction("kv", "readonly").objectStore("kv");
      if (typeof store.get === "function") {
        const value = await request(store.get(key));
        return value === undefined ? fallback : value;
      }
      const keys = await request(store.getAllKeys());
      const values = await request(store.getAll());
      const index = keys.indexOf(key);
      return index >= 0 ? values[index] : fallback;
    } catch (error) {
      return fallback;
    }
  }

  async function ftKvSet(key, value) {
    if (gm) {
      GM_setValue(key, value);
      return;
    }
    const db = await ftOpenIdb();
    await request(db.transaction("kv", "readwrite").objectStore("kv").put(value, key));
  }

  async function ftKvDelete(key) {
    if (gm) {
      GM_deleteValue(key);
      return;
    }
    const db = await ftOpenIdb();
    await request(db.transaction("kv", "readwrite").objectStore("kv").delete(key));
  }

  function ftStripSnapshot(snap) {
    return {
      id: String(snap.id),
      at: Number(snap.at) || Date.now(),
      username: String(snap.username || ""),
      fullName: String(snap.fullName || ""),
      reported: {
        followers: typeof snap.reported?.followers === "number" ? snap.reported.followers : null,
        following: typeof snap.reported?.following === "number" ? snap.reported.following : null,
      },
      followers: ftUniqueIds(snap.followers),
      following: ftUniqueIds(snap.following),
      complete: {
        followers: snap.complete?.followers !== false,
        following: snap.complete?.following !== false,
      },
      warnings: Array.isArray(snap.warnings) ? snap.warnings.map(String) : [],
      usernameChanges: Array.isArray(snap.usernameChanges) ? snap.usernameChanges.map(change => ({
        id: String(change.id),
        from: String(change.from || ""),
        to: String(change.to || ""),
      })) : [],
      note: String(snap.note || ""),
    };
  }

  function ftSummarizeSnapshots(snapshots) {
    if (!snapshots.length) return null;
    const ordered = [...snapshots].sort((a, b) => a.at - b.at);
    const latest = ordered[ordered.length - 1];
    const prev = ftFindPreviousComplete(ordered, ordered.length - 1);
    const diff = ftComputeDiff(prev, latest, ordered);
    return {
      snapId: latest.id,
      at: latest.at,
      followers: diff.counts.currFollowers,
      following: diff.counts.currFollowing,
      reportedFollowers: latest.reported?.followers ?? null,
      reportedFollowing: latest.reported?.following ?? null,
      mutual: diff.counts.currMutual,
      notFollowingBack: diff.counts.currO,
      notFollowedBack: diff.counts.currI,
      deltaFollowers: diff.isBaseline ? null : diff.counts.deltaFollowers,
      deltaFollowing: diff.isBaseline ? null : diff.counts.deltaFollowing,
      newNotFollowingBack: diff.isBaseline ? 0 : diff.newNotFollowingBack.length,
      unfollowedStillFollowing: diff.isBaseline ? 0 : diff.byKey["M->O"].length,
      mutualBreaks: diff.isBaseline ? 0 : diff.mutualBreaks.length,
      complete: latest.complete?.followers !== false && latest.complete?.following !== false,
      totalScans: ordered.length,
    };
  }

  const ftStore = {
    async getProfiles() {
      const data = await ftKvGet(FT_PROFILES_KEY, null);
      return data && typeof data === "object" ? data : {};
    },

    async saveProfiles(profiles) {
      await ftKvSet(FT_PROFILES_KEY, profiles);
    },

    async findProfileByUsername(username) {
      if (!username) return null;
      const needle = String(username).trim().toLowerCase();
      const profiles = await ftStore.getProfiles();
      for (const profile of Object.values(profiles)) {
        if (profile.username?.toLowerCase() === needle) return profile;
      }
      for (const profile of Object.values(profiles)) {
        if ((profile.prevUsernames || []).some(old => old.toLowerCase() === needle)) return profile;
      }
      return null;
    },

    async getUsers(profileId) {
      const data = await ftKvGet(FT_PREFIX + "users:" + profileId, null);
      return data && typeof data === "object" ? data : {};
    },

    async saveUsers(profileId, users) {
      await ftKvSet(FT_PREFIX + "users:" + profileId, users);
    },

    /* Adds looked-up follower counts (a number, or null when the account is gone) to the latest
       stored records: f is the count, fa when it was asked for. */
    async saveFollowerCounts(profileId, results, at = Date.now()) {
      const users = await ftStore.getUsers(profileId);
      for (const [id, followers] of results) {
        if (!users[id]) continue;
        const next = { ...users[id], fa: at };
        if (typeof followers === "number") next.f = followers;
        else delete next.f;
        users[id] = next;
      }
      await ftStore.saveUsers(profileId, users);
      return users;
    },

    /* Whether an account that left the lists still exists: s is "gone" or "active", sa when it
       was checked. Cleared once the account is seen in a list again (ftMergeUsers). */
    async saveAccountStatus(profileId, id, status, at = Date.now()) {
      const users = await ftStore.getUsers(profileId);
      if (users[id]) {
        users[id] = { ...users[id], s: status, sa: at };
        await ftStore.saveUsers(profileId, users);
      }
      return users;
    },

    async getSnapshot(profileId, snapId) {
      return await ftKvGet(FT_PREFIX + "snap:" + profileId + ":" + snapId, null);
    },

    async getAllSnapshots(profileId) {
      const profiles = await ftStore.getProfiles();
      const meta = profiles[profileId];
      if (!meta || !Array.isArray(meta.snapshotIds)) return [];
      const list = [];
      for (const snapId of meta.snapshotIds) {
        const snap = await ftStore.getSnapshot(profileId, snapId);
        if (snap) list.push(snap);
      }
      return list.sort((a, b) => a.at - b.at);
    },

    async saveScanResult({ meta, followersUsers, followingUsers, quality, at = Date.now() }) {
      const profileId = String(meta.id);
      const profiles = await ftStore.getProfiles();
      const existingProfile = profiles[profileId] || {
        id: profileId,
        username: meta.username,
        fullName: meta.fullName || "",
        prevUsernames: [],
        snapshotIds: [],
        updatedAt: at,
        lastSummary: null,
      };
      const existingUsers = await ftStore.getUsers(profileId);
      const { userDict, usernameChanges } = ftMergeUsers(existingUsers, [...followersUsers, ...followingUsers], at);
      const snapId = String(at) + (existingProfile.snapshotIds.includes(String(at)) ? "_" + Math.random().toString(36).slice(2, 6) : "");
      const snap = ftStripSnapshot({
        id: snapId,
        at,
        username: meta.username,
        fullName: meta.fullName || "",
        reported: { followers: meta.reportedFollowers, following: meta.reportedFollowing },
        followers: followersUsers.map(user => user.pk ?? user.id),
        following: followingUsers.map(user => user.pk ?? user.id),
        complete: { followers: quality.followers, following: quality.following },
        warnings: quality.warnings || [],
        usernameChanges,
        note: "",
      });

      await ftStore.saveUsers(profileId, userDict);
      await ftKvSet(FT_PREFIX + "snap:" + profileId + ":" + snapId, snap);

      const prevUsernames = Array.isArray(existingProfile.prevUsernames) ? [...existingProfile.prevUsernames] : [];
      if (existingProfile.username && meta.username && existingProfile.username.toLowerCase() !== meta.username.toLowerCase()) {
        if (!prevUsernames.includes(existingProfile.username)) prevUsernames.push(existingProfile.username);
      }
      const existingSnaps = await ftStore.getAllSnapshots(profileId);
      const allSnaps = [...existingSnaps, snap].sort((a, b) => a.at - b.at);
      const updatedProfile = {
        ...existingProfile,
        username: meta.username || existingProfile.username,
        fullName: meta.fullName || existingProfile.fullName,
        prevUsernames,
        snapshotIds: allSnaps.map(item => item.id),
        updatedAt: at,
        lastSummary: ftSummarizeSnapshots(allSnaps),
      };
      profiles[profileId] = updatedProfile;
      await ftStore.saveProfiles(profiles);
      ftChannel?.postMessage({ type: "updated", profileId });
      return { snap, userDict, profile: updatedProfile, snapshots: allSnaps };
    },

    async updateSnapshotNote(profileId, snapId, note) {
      const snap = await ftStore.getSnapshot(profileId, snapId);
      if (!snap) return null;
      const updated = ftStripSnapshot({ ...snap, note: String(note || "").trim().slice(0, 200) });
      await ftKvSet(FT_PREFIX + "snap:" + profileId + ":" + snapId, updated);
      ftChannel?.postMessage({ type: "updated", profileId });
      return updated;
    },

    async deleteSnapshot(profileId, snapId) {
      return await ftStore.deleteSnapshots(profileId, [snapId]);
    },

    async deleteSnapshots(profileId, snapIds) {
      const profiles = await ftStore.getProfiles();
      const profile = profiles[profileId];
      if (!profile) return { deletedCount: 0, remainingCount: 0 };
      const removeSet = new Set((snapIds || []).map(String));
      if (!removeSet.size) return { deletedCount: 0, remainingCount: (profile.snapshotIds || []).length };
      let deletedCount = 0;
      for (const sid of profile.snapshotIds || []) {
        if (removeSet.has(sid)) {
          await ftKvDelete(FT_PREFIX + "snap:" + profileId + ":" + sid);
          deletedCount++;
        }
      }
      const remainingIds = (profile.snapshotIds || []).filter(id => !removeSet.has(id));
      const remaining = [];
      for (const id of remainingIds) {
        const snap = await ftStore.getSnapshot(profileId, id);
        if (snap) remaining.push(snap);
      }
      remaining.sort((a, b) => a.at - b.at);
      if (!remaining.length) {
        await ftKvDelete(FT_PREFIX + "users:" + profileId);
      }
      profile.snapshotIds = remaining.map(item => item.id);
      profile.lastSummary = ftSummarizeSnapshots(remaining);
      profile.updatedAt = remaining.length ? remaining[remaining.length - 1].at : profile.updatedAt;
      profiles[profileId] = profile;
      await ftStore.saveProfiles(profiles);
      ftChannel?.postMessage({ type: "updated", profileId });
      return { deletedCount, remainingCount: remaining.length };
    },

    async pruneOldSnapshots(profileId, { keepLast = null, olderThanMs = null, beforeAt = null, now = Date.now() } = {}) {
      const snaps = await ftStore.getAllSnapshots(profileId);
      if (!snaps.length) return { deletedCount: 0, remainingCount: 0 };
      let toDelete = [];
      if (keepLast === 0) {
        toDelete = snaps.map(s => s.id);
      } else if (typeof keepLast === "number" && keepLast > 0) {
        if (snaps.length > keepLast) toDelete = snaps.slice(0, snaps.length - keepLast).map(s => s.id);
      } else if (typeof beforeAt === "number") {
        toDelete = snaps.filter(s => s.at < beforeAt).map(s => s.id);
      } else if (typeof olderThanMs === "number" && olderThanMs > 0) {
        const cutoff = now - olderThanMs;
        const latestId = snaps[snaps.length - 1].id;
        toDelete = snaps.filter(s => s.id !== latestId && s.at < cutoff).map(s => s.id);
      }
      if (!toDelete.length) return { deletedCount: 0, remainingCount: snaps.length };
      return await ftStore.deleteSnapshots(profileId, toDelete);
    },

    async pruneAllProfiles(options) {
      const profiles = await ftStore.getProfiles();
      let deletedCount = 0;
      let profilesAffected = 0;
      for (const profile of Object.values(profiles)) {
        const res = await ftStore.pruneOldSnapshots(profile.id, options);
        if (res.deletedCount > 0) {
          deletedCount += res.deletedCount;
          profilesAffected++;
        }
      }
      return { deletedCount, profilesAffected };
    },

    async clearAllData() {
      const profiles = await ftStore.getProfiles();
      for (const profile of Object.values(profiles)) {
        for (const snapId of profile.snapshotIds || []) {
          await ftKvDelete(FT_PREFIX + "snap:" + profile.id + ":" + snapId);
        }
        await ftKvDelete(FT_PREFIX + "users:" + profile.id);
      }
      await ftStore.saveProfiles({});
      ftChannel?.postMessage({ type: "cleared" });
    },

    async deleteProfile(profileId) {
      const profiles = await ftStore.getProfiles();
      const profile = profiles[profileId];
      if (!profile) return;
      for (const snapId of profile.snapshotIds || []) {
        await ftKvDelete(FT_PREFIX + "snap:" + profileId + ":" + snapId);
      }
      await ftKvDelete(FT_PREFIX + "users:" + profileId);
      delete profiles[profileId];
      await ftStore.saveProfiles(profiles);
      ftChannel?.postMessage({ type: "deleted", profileId });
    },

    async exportBackup(profileId = null) {
      const profiles = await ftStore.getProfiles();
      const selected = profileId ? (profiles[profileId] ? [profiles[profileId]] : []) : Object.values(profiles);
      const data = {};
      for (const profile of selected) {
        const users = await ftStore.getUsers(profile.id);
        const snapshots = (await ftStore.getAllSnapshots(profile.id)).map(ftStripSnapshot);
        data[profile.id] = { users, snapshots };
      }
      return {
        format: "instagram-follow-tracker",
        version: 1,
        exportedAt: Date.now(),
        profiles: selected,
        data,
      };
    },

    async importBackup(payload) {
      if (!payload || payload.format !== "instagram-follow-tracker" || payload.version !== 1 || !Array.isArray(payload.profiles)) {
        throw new Error("Ge\u00e7ersiz yedek dosyas\u0131 bi\u00e7imi.");
      }
      const profiles = await ftStore.getProfiles();
      let profilesAdded = 0;
      let profilesUpdated = 0;
      let snapshotsAdded = 0;
      let snapshotsSkipped = 0;

      for (const incoming of payload.profiles) {
        const pid = String(incoming?.id || "").trim();
        if (!pid) continue;
        const bundle = payload.data?.[pid] || {};
        const hadProfile = !!profiles[pid];
        if (hadProfile) profilesUpdated++;
        else profilesAdded++;

        const existingUsers = await ftStore.getUsers(pid);
        const mergedUsers = { ...existingUsers };
        for (const [uid, record] of Object.entries(bundle.users || {})) {
          if (!record || typeof record !== "object") continue;
          const prev = mergedUsers[uid];
          if (!prev) {
            mergedUsers[uid] = { ...record };
          } else {
            const history = [...(Array.isArray(prev.h) ? prev.h : []), ...(Array.isArray(record.h) ? record.h : [])];
            const uniqH = [];
            const seenH = new Set();
            for (const pair of history.sort((a, b) => (a[0] || 0) - (b[0] || 0))) {
              const key = pair[0] + "|" + pair[1];
              if (!seenH.has(key)) {
                seenH.add(key);
                uniqH.push(pair);
              }
            }
            mergedUsers[uid] = {
              ...prev,
              ...record,
              ...(uniqH.length ? { h: uniqH.slice(-20) } : {}),
            };
            /* The newer follower count wins, whichever side it is on. */
            if ((prev.fa || 0) > (record.fa || 0)) {
              mergedUsers[uid].fa = prev.fa;
              if (typeof prev.f === "number") mergedUsers[uid].f = prev.f;
              else delete mergedUsers[uid].f;
            }
            if ((prev.sa || 0) > (record.sa || 0)) {
              mergedUsers[uid].s = prev.s;
              mergedUsers[uid].sa = prev.sa;
            }
          }
        }
        await ftStore.saveUsers(pid, mergedUsers);

        const existingIds = new Set(profiles[pid]?.snapshotIds || []);
        for (const rawSnap of bundle.snapshots || []) {
          if (!rawSnap?.id) continue;
          const snap = ftStripSnapshot(rawSnap);
          if (existingIds.has(snap.id)) {
            snapshotsSkipped++;
            continue;
          }
          await ftKvSet(FT_PREFIX + "snap:" + pid + ":" + snap.id, snap);
          existingIds.add(snap.id);
          snapshotsAdded++;
        }

        const allSnaps = [];
        for (const sid of existingIds) {
          const snap = await ftStore.getSnapshot(pid, sid);
          if (snap) allSnaps.push(snap);
        }
        allSnaps.sort((a, b) => a.at - b.at);
        const prevNames = new Set([
          ...(profiles[pid]?.prevUsernames || []),
          ...(incoming.prevUsernames || []),
        ]);
        const latestName = allSnaps.length ? allSnaps[allSnaps.length - 1].username : (incoming.username || profiles[pid]?.username || "");
        prevNames.delete(latestName);
        profiles[pid] = {
          id: pid,
          username: latestName,
          fullName: (allSnaps.length ? allSnaps[allSnaps.length - 1].fullName : "") || incoming.fullName || profiles[pid]?.fullName || "",
          prevUsernames: [...prevNames],
          snapshotIds: allSnaps.map(item => item.id),
          updatedAt: allSnaps.length ? allSnaps[allSnaps.length - 1].at : (incoming.updatedAt || Date.now()),
          lastSummary: ftSummarizeSnapshots(allSnaps),
        };
      }

      await ftStore.saveProfiles(profiles);
      ftChannel?.postMessage({ type: "imported" });
      return { profilesAdded, profilesUpdated, snapshotsAdded, snapshotsSkipped };
    },
  };

  /* ---------- Follow tracker: Instagram API client ---------- */

  const FT_SPEED_MODES = {
    fast: { key: "fast", label: "H\u0131zl\u0131", pageSize: 200, delayRange: [250, 450], breatherEvery: 15, breatherRange: [2000, 3500], estSecPerPage: 1.7 },
    balanced: { key: "balanced", label: "Dengeli", pageSize: 200, delayRange: [700, 1100], breatherEvery: 15, breatherRange: [5000, 8000], estSecPerPage: 2.5 },
    safe: { key: "safe", label: "G\u00fcvenli", pageSize: 200, delayRange: [1400, 2200], breatherEvery: 15, breatherRange: [8000, 14000], estSecPerPage: 3.7 },
  };
  const FT_SPEED_KEY = "instagramDownloader.ftSpeed";
  /* Instagram gives up to 200 followed accounts per page (more is refused), but never more than
     about 25 followers. */
  const FT_PAGE_SIZE = 200;
  const FT_FOLLOWERS_PER_PAGE = 25;
  /* Instagram orders the lists anew for every page, so in one reading some accounts come twice and
     as many are skipped: up to a quarter on other people's profiles. A list with repeats is read
     again, and the readings are put together, until it is whole. Measured: 1 reading 74-90 %,
     3 readings 97-99 %, 5 or 6 readings all. No new reading starts past the page budget, which keeps
     very large accounts from taking hours. */
  const FT_MAX_READINGS = 7;
  const FT_READING_PAGE_BUDGET = 400;
  /* Accounts that seem to have left since the last record, looked up one by one per list. */
  const FT_RECHECK_MAX = 60;
  const FT_PAGE_SAFETY_LIMIT = 2000;
  const FT_BACKOFF_MS = [15000, 30000, 60000];
  const FT_LARGE_ACCOUNT_THRESHOLD = 4000;
  const FT_VERIFY_BATCH = 25;
  const FT_VERIFY_MAX_PER_SIDE = 1500;
  const FT_INDIVIDUAL_VERIFY_MAX = 60;
  const FT_QUERY_VERIFY_MAX = 30;
  /* The same when the list searched in is known to be short, so that some of them must be in it. */
  const FT_QUERY_VERIFY_SHORT_MAX = 100;
  const FT_ASBD_ID = "359341";
  const FT_WWW_CLAIM_SESSION_KEY = "www-claim-v2";
  const FT_WWW_CLAIM_LOCAL_KEY = "instagramDownloader.igWwwClaim";
  const FT_WEB_SESSION_ID = [0, 0, 0]
    .map(() => Math.random().toString(36).slice(2, 8).padEnd(6, "0"))
    .join(":");
  let ftWwwClaim = null;

  function ftGetSpeedMode() {
    try {
      const saved = localStorage.getItem(FT_SPEED_KEY);
      if (saved && FT_SPEED_MODES[saved]) return FT_SPEED_MODES[saved];
    } catch (ignored) {}
    return FT_SPEED_MODES.fast;
  }

  function ftSetSpeedMode(key) {
    if (!FT_SPEED_MODES[key]) return;
    try {
      localStorage.setItem(FT_SPEED_KEY, key);
    } catch (ignored) {}
  }

  function ftReadCookie(name) {
    const cookie = typeof document !== "undefined" && typeof document.cookie === "string" ? document.cookie : "";
    if (!cookie) return null;
    const parts = ("; " + cookie).split("; " + name + "=");
    if (parts.length < 2) return null;
    return parts.pop().split(";").shift() || null;
  }

  function ftGetWwwClaim() {
    if (ftWwwClaim !== null) return ftWwwClaim;
    try {
      const fromSession = typeof sessionStorage !== "undefined" ? sessionStorage.getItem(FT_WWW_CLAIM_SESSION_KEY) : null;
      if (fromSession) {
        ftWwwClaim = fromSession;
        return ftWwwClaim;
      }
    } catch (ignored) {}
    try {
      const fromLocal = typeof localStorage !== "undefined" ? localStorage.getItem(FT_WWW_CLAIM_LOCAL_KEY) : null;
      if (fromLocal) {
        ftWwwClaim = fromLocal;
        return ftWwwClaim;
      }
    } catch (ignored) {}
    ftWwwClaim = "0";
    return ftWwwClaim;
  }

  function ftRememberWwwClaim(response) {
    try {
      const claim = response?.headers?.get?.("x-ig-set-www-claim");
      if (!claim) return;
      ftWwwClaim = claim;
      try {
        if (typeof sessionStorage !== "undefined") sessionStorage.setItem(FT_WWW_CLAIM_SESSION_KEY, claim);
      } catch (ignored) {}
      try {
        if (typeof localStorage !== "undefined") localStorage.setItem(FT_WWW_CLAIM_LOCAL_KEY, claim);
      } catch (ignored) {}
    } catch (ignored) {}
  }

  function ftSyncWwwClaim() {
    if (onGalleryPath()) return;
    try {
      const claim = typeof sessionStorage !== "undefined" ? sessionStorage.getItem(FT_WWW_CLAIM_SESSION_KEY) : null;
      if (claim) {
        ftWwwClaim = claim;
        if (typeof localStorage !== "undefined") localStorage.setItem(FT_WWW_CLAIM_LOCAL_KEY, claim);
      }
    } catch (ignored) {}
  }

  /* Mirrors instagram.com's own web client headers on /api/v1 calls so long paginated scans
     and verification probes aren't downgraded or soft-throttled as unrecognised clients. */
  function ftApiHeaders(extra = {}) {
    const csrf = ftReadCookie("csrftoken") || "";
    return {
      "X-IG-App-ID": APP_ID,
      "X-ASBD-ID": FT_ASBD_ID,
      "X-IG-WWW-Claim": ftGetWwwClaim(),
      "X-Web-Session-ID": FT_WEB_SESSION_ID,
      "X-Requested-With": "XMLHttpRequest",
      "Accept": "*/*",
      ...(csrf ? { "X-CSRFToken": csrf } : {}),
      ...extra,
    };
  }

  /* Defensively parses an Instagram /api/v1 response: refreshes X-IG-WWW-Claim, strips Meta's
     "for (;;);" anti-XSSI prefix, and distinguishes auth failures from soft rate-limits (such as
     HTTP 200 HTML pages, redirects to "/", spam flags, or "please wait" JSON failures). */
  async function ftParseApiResponse(response) {
    ftRememberWwwClaim(response);
    let redirectPath = "";
    if (response?.redirected && response?.url) {
      try {
        redirectPath = new URL(response.url, "https://www.instagram.com").pathname;
      } catch (ignored) {
        redirectPath = "";
      }
    }
    const contentType = String(response?.headers?.get?.("content-type") || "");
    let data = null;
    let notJson = false;
    if (typeof response?.text === "function") {
      const text = await response.text().catch(() => "");
      if (contentType && !/json/i.test(contentType)) {
        notJson = true;
      } else {
        try {
          data = JSON.parse(text.replace(/^for \(;;\);/, ""));
        } catch (ignored) {
          notJson = true;
        }
      }
    } else if (typeof response?.json === "function") {
      try {
        data = await response.json();
      } catch (ignored) {
        notJson = true;
      }
    } else {
      notJson = true;
    }

    const msg = typeof data?.message === "string" ? data.message : "";
    const status = response?.status || 0;
    let errorKind = null;
    if (status === 401 || status === 403 || redirectPath.startsWith("/accounts/login") ||
        data?.require_login === true || /login_required/i.test(msg)) {
      errorKind = "auth";
    } else if (status === 429 || redirectPath === "/" || (response?.ok && notJson) ||
        data?.spam === true || /feedback_required|checkpoint|action_blocked|rate limit|please wait/i.test(msg)) {
      errorKind = "rate_limit";
    } else if (status >= 500) {
      errorKind = "server";
    } else if (!response?.ok || data?.status === "fail") {
      errorKind = "http";
    }
    return { ok: !errorKind && data !== null, status, data, notJson, errorKind, message: msg };
  }

  /* Collects every ID representation (pk_id, id, pk) plus lowercase username from a raw friendship
     entry so followers/following lists still reconcile even if Instagram mixes pk/pk_id fields. */
  function ftExtractUserIdentities(user) {
    const ids = [];
    for (const raw of [user?.pk_id, user?.id, user?.pk]) {
      if (raw !== undefined && raw !== null) {
        const s = String(raw).trim();
        if (s && !ids.includes(s)) ids.push(s);
      }
    }
    const username = String(user?.username || "").trim().toLowerCase();
    return { ids, username };
  }

  /* Aligns followersMap and followingMap keys within the same scan when an account appears under
     different ID fields (e.g. numeric pk vs string pk_id) or the same exact lowercase username. */
  function ftReconcileUserIdentities(followersMap, followingMap) {
    const byId = new Map();
    const byUsername = new Map();
    for (const [key, user] of followersMap.entries()) {
      const { ids, username } = ftExtractUserIdentities(user);
      byId.set(key, key);
      for (const cid of ids) {
        if (!byId.has(cid)) byId.set(cid, key);
      }
      for (const cid of (user.allIds || [])) {
        if (!byId.has(cid)) byId.set(cid, key);
      }
      if (username && !byUsername.has(username)) byUsername.set(username, key);
    }
    let merged = 0;
    for (const [key, user] of [...followingMap.entries()]) {
      if (followersMap.has(key)) continue;
      const { ids, username } = ftExtractUserIdentities(user);
      const candidates = [...new Set([key, ...ids, ...(user.allIds || [])])];
      let matchedKey = null;
      for (const cid of candidates) {
        if (byId.has(cid)) {
          matchedKey = byId.get(cid);
          break;
        }
      }
      if (!matchedKey && username && byUsername.has(username)) {
        matchedKey = byUsername.get(username);
      }
      if (matchedKey && matchedKey !== key) {
        followingMap.delete(key);
        if (!followingMap.has(matchedKey)) {
          followingMap.set(matchedKey, { ...user, pk: matchedKey });
        }
        merged++;
      }
    }
    return merged;
  }

  let ftCachedViewerId = null;
  let ftVerifiedViewerInTab = false;
  function ftExtractViewerIdFromText(text) {
    if (!text) return null;
    const regex = /"(?:viewerId|USER_ID|ACCOUNT_ID|actorID|ds_user_id)"\s*:\s*"(\d+)"/g;
    for (const m of text.matchAll(regex)) {
      if (m[1] && m[1] !== "0") return m[1];
    }
    return null;
  }

  async function ftEnsureViewerId() {
    const cookie = typeof document !== "undefined" && typeof document.cookie === "string" ? document.cookie : "";
    const fromCookie = cookie.match(/(?:^|;\s*)ds_user_id=(\d+)/)?.[1];
    if (fromCookie) {
      ftVerifiedViewerInTab = true;
      ftSaveViewerId(fromCookie);
      return fromCookie;
    }
    if (ftVerifiedViewerInTab && ftCachedViewerId) return ftCachedViewerId;
    try {
      const cu = await fetch("/api/v1/accounts/current_user/?edit=true", {
        credentials: "same-origin",
        headers: ftApiHeaders(),
      }).catch(() => null);
      if (cu) {
        const parsed = await ftParseApiResponse(cu);
        const pk = parsed.ok ? (parsed.data?.user?.pk_id ?? parsed.data?.user?.pk ?? parsed.data?.user?.id) : null;
        if (pk && String(pk) !== "0") {
          ftVerifiedViewerInTab = true;
          ftSaveViewerId(String(pk));
          return String(pk);
        }
      }
    } catch (ignored) {}
    try {
      const res = await fetch("/", { credentials: "same-origin" });
      if (res.ok) {
        const found = ftExtractViewerIdFromText(await res.text());
        if (found) {
          ftVerifiedViewerInTab = true;
          ftSaveViewerId(found);
          return found;
        }
      }
    } catch (ignored) {}
    return ftViewerId();
  }

  const FT_VIEWER_KEY = "instagramDownloader.igViewerId";
  const FT_IG_THEME_KEY = "instagramDownloader.igTheme";
  const FT_THEME_MODE_KEY = "instagramDownloader.ftThemeMode";

  function ftSaveViewerId(id) {
    if (!id) return;
    ftCachedViewerId = String(id);
    try {
      localStorage.setItem(FT_VIEWER_KEY, ftCachedViewerId);
    } catch (ignored) {}
  }

  function ftViewerId() {
    const cookie = typeof document !== "undefined" && typeof document.cookie === "string" ? document.cookie : "";
    const fromCookie = cookie.match(/(?:^|;\s*)ds_user_id=(\d+)/)?.[1];
    if (fromCookie) {
      ftSaveViewerId(fromCookie);
      return fromCookie;
    }
    if (ftCachedViewerId) return ftCachedViewerId;
    try {
      const scripts = typeof document !== "undefined" && document.scripts ? [...document.scripts] : [];
      for (const script of scripts) {
        const found = ftExtractViewerIdFromText(script.textContent || "");
        if (found) {
          ftSaveViewerId(found);
          return found;
        }
      }
    } catch (ignored) {}
    try {
      const stored = localStorage.getItem(FT_VIEWER_KEY);
      if (stored && /^\d+$/.test(stored)) {
        ftCachedViewerId = stored;
        return stored;
      }
    } catch (ignored) {}
    return null;
  }

  /* Detects Instagram's active Light/Dark mode on a live Instagram page (class names first, then
     computed background luminance, then OS color-scheme). */
  function ftDetectInstagramTheme() {
    try {
      const root = document.documentElement;
      if (root?.classList?.contains("__fb-dark-mode")) return "dark";
      if (root?.classList?.contains("__fb-light-mode")) return "light";
      const candidates = [document.body, root].filter(Boolean);
      for (const el of candidates) {
        const bg = getComputedStyle(el)?.backgroundColor || "";
        const m = bg.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/);
        if (m && (m[4] === undefined || parseFloat(m[4]) > 0.1)) {
          const lum = 0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3]);
          return lum < 128 ? "dark" : "light";
        }
      }
    } catch (ignored) {}
    try {
      if (typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: light)").matches) return "light";
    } catch (ignored) {}
    return "dark";
  }

  function ftSyncInstagramTheme() {
    if (onGalleryPath()) return null;
    const theme = ftDetectInstagramTheme();
    try {
      const prev = localStorage.getItem(FT_IG_THEME_KEY);
      if (prev !== theme) {
        localStorage.setItem(FT_IG_THEME_KEY, theme);
        ftChannel?.postMessage({ type: "theme", theme });
      }
    } catch (ignored) {}
    return theme;
  }

  function ftWatchInstagramTheme() {
    if (onGalleryPath()) return () => {};
    ftSyncInstagramTheme();
    ftSyncWwwClaim();
    ftViewerId();
    const onCheck = () => ftSyncInstagramTheme();
    const obs = typeof MutationObserver === "function" ? new MutationObserver(onCheck) : null;
    try {
      if (obs && document.documentElement) obs.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style"] });
      if (obs && document.body) obs.observe(document.body, { attributes: true, attributeFilter: ["class", "style"] });
    } catch (ignored) {}
    let mq = null;
    try {
      mq = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
      mq?.addEventListener?.("change", onCheck);
    } catch (ignored) {}
    return () => {
      obs?.disconnect();
      mq?.removeEventListener?.("change", onCheck);
    };
  }

  function ftGetThemeMode() {
    try {
      const mode = localStorage.getItem(FT_THEME_MODE_KEY);
      if (mode === "light" || mode === "dark" || mode === "auto") return mode;
    } catch (ignored) {}
    return "auto";
  }

  function ftSetThemeMode(mode) {
    if (mode !== "auto" && mode !== "light" && mode !== "dark") return;
    try {
      localStorage.setItem(FT_THEME_MODE_KEY, mode);
    } catch (ignored) {}
    ftChannel?.postMessage({ type: "themeMode", mode });
  }

  function ftResolveEffectiveTheme(mode = ftGetThemeMode()) {
    if (mode === "light" || mode === "dark") return mode;
    try {
      const ig = localStorage.getItem(FT_IG_THEME_KEY);
      if (ig === "light" || ig === "dark") return ig;
    } catch (ignored) {}
    try {
      if (typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: light)").matches) return "light";
    } catch (ignored) {}
    return "dark";
  }

  function ftApplyTheme(doc) {
    const mode = ftGetThemeMode();
    const effective = ftResolveEffectiveTheme(mode);
    if (doc?.documentElement) {
      doc.documentElement.dataset.ftTheme = effective;
      doc.documentElement.style.colorScheme = effective;
    }
    return { mode, effective };
  }

  function ftThemeButtonLabel(mode, effective) {
    if (mode === "light") return "Tema: A\u00e7\u0131k";
    if (mode === "dark") return "Tema: Koyu";
    return "Tema: Oto (" + (effective === "light" ? "A\u00e7\u0131k" : "Koyu") + ")";
  }

  function ftMakeThemeButton(doc) {
    const btn = doc.createElement("button");
    btn.type = "button";
    btn.className = "ft-btn";
    btn.dataset.ftThemeBtn = "1";
    const refresh = () => {
      const { mode, effective } = ftApplyTheme(doc);
      btn.textContent = ftThemeButtonLabel(mode, effective);
      btn.title = "Tema de\u011fi\u015ftir: Oto (Instagram ile ayn\u0131) / A\u00e7\u0131k / Koyu";
    };
    btn.addEventListener("click", () => {
      const cur = ftGetThemeMode();
      const next = cur === "auto" ? "light" : cur === "light" ? "dark" : "auto";
      ftSetThemeMode(next);
      refresh();
    });
    refresh();
    return btn;
  }

  function ftNormalizeUsernameInput(raw) {
    let text = String(raw || "").trim();
    const urlMatch = text.match(/instagram\.com\/([A-Za-z0-9._]+)/i);
    if (urlMatch) text = urlMatch[1];
    return text.replace(/^@+/, "").replace(/\/+$/, "").trim();
  }

  const FT_HINT_PREFIX = "instagramDownloader.ftHint.";
  function ftSaveProfileHint(username, extraId = null) {
    const clean = ftNormalizeUsernameInput(username);
    if (!clean) return;
    try {
      let id = extraId ? String(extraId) : null;
      if (!id && typeof document !== "undefined" && document.scripts) {
        const joined = [...document.scripts].map(script => script.textContent || "").join("\n");
        id = ftExtractProfileIdFromHtml(joined, clean);
      }
      const viewerId = ftViewerId();
      if (id || viewerId) {
        localStorage.setItem(FT_HINT_PREFIX + clean.toLowerCase(), JSON.stringify({ id, viewerId, at: Date.now() }));
      }
    } catch (ignored) {}
  }

  function ftLoadProfileHint(username) {
    const clean = ftNormalizeUsernameInput(username);
    if (!clean) return null;
    try {
      const parsed = JSON.parse(localStorage.getItem(FT_HINT_PREFIX + clean.toLowerCase()) || "null");
      if (!parsed || Date.now() - (parsed.at || 0) > 6 * 3600 * 1000) return null;
      if (parsed.viewerId && !ftCachedViewerId) ftCachedViewerId = String(parsed.viewerId);
      return parsed;
    } catch (ignored) {
      return null;
    }
  }

  /* Instagram answers 200 for an account that isn't there, with its error page. */
  const ftIsErrorPage = html => /PolarisErrorRoot\.react/.test(html) && !/"profile_id"\s*:|PolarisProfileRoot\.react/.test(html);
  function ftExtractProfileIdFromHtml(html, username) {
    if (!html || ftIsErrorPage(html)) return null;
    const direct = html.match(/"profile_id"\s*:\s*"(\d+)"/)?.[1] ||
      html.match(/"page_id"\s*:\s*"profilePage_(\d+)"/)?.[1] ||
      html.match(/profilePage_(\d+)/)?.[1] ||
      html.match(/"target_id"\s*:\s*"(\d+)"/)?.[1] ||
      html.match(/"props"\s*:\s*\{\s*"id"\s*:\s*"(\d+)"/)?.[1];
    if (direct) return direct;
    if (username) {
      const escaped = username.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const before = new RegExp('"(?:pk|pk_id|id)"\\s*:\\s*"?(\\d{3,})"?[^]{0,180}"username"\\s*:\\s*"' + escaped + '"', "i").exec(html);
      if (before) return before[1];
      const after = new RegExp('"username"\\s*:\\s*"' + escaped + '"[^]{0,600}?"(?:pk|pk_id|id)"\\s*:\\s*"?(\\d{3,})"?', "i").exec(html);
      if (after) return after[1];
    }
    return null;
  }

  function ftDecodeHtmlEntities(text) {
    return String(text || "")
      .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
      .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
      .replace(/&quot;/g, '"')
      .replace(/&#0?39;|&apos;/g, "'")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&");
  }

  function ftExtractFullNameFromHtml(html, username) {
    if (!html) return "";
    const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "";
    const decoded = ftDecodeHtmlEntities(title).trim();
    const match = titleMatch(decoded);
    if (match && (!username || match[2].toLowerCase() === username.toLowerCase())) return match[1].trim();
    return "";
  }

  function ftExtractCountsFromHtml(html) {
    if (!html) return { followers: null, following: null };
    let followers = html.match(/"edge_followed_by"\s*:\s*\{\s*"count"\s*:\s*(\d+)/)?.[1] ??
      html.match(/"follower_count"\s*:\s*(\d+)/)?.[1] ?? null;
    let following = html.match(/"edge_follow"\s*:\s*\{\s*"count"\s*:\s*(\d+)/)?.[1] ??
      html.match(/"following_count"\s*:\s*(\d+)/)?.[1] ?? null;
    if (followers === null || following === null) {
      const meta = html.match(/<meta[^>]+(?:name|property)=["'](?:description|og:description)["'][^>]+content=["']([^"']+)["']/i)?.[1] || "";
      const parseNum = raw => {
        if (!raw) return null;
        const clean = raw.replace(/[.,\s]/g, "");
        return /^\d+$/.test(clean) ? Number(clean) : null;
      };
      if (followers === null) {
        const mFol = meta.match(/([\d.,]+)\s+(?:Followers|Takip\u00e7i)/i)?.[1];
        if (mFol) followers = parseNum(mFol);
      }
      if (following === null) {
        const mFing = meta.match(/([\d.,]+)\s+(?:Following|Takip(?:\s+edilen)?)(?!\u00e7)/i)?.[1];
        if (mFing) following = parseNum(mFing);
      }
    }
    return {
      followers: followers !== null ? Number(followers) : null,
      following: following !== null ? Number(following) : null,
    };
  }

  function ftBuildMetaFromUserInfo(user, fallbackUsername, fallbackFullName, viewerId, friendship = null) {
    const id = String(user.pk ?? user.id);
    const isPrivate = !!user.is_private;
    const isOwn = !!viewerId && id === String(viewerId);
    const followedByViewer = friendship ? !!friendship.following
      : typeof user.friendship_status?.following === "boolean" ? user.friendship_status.following
      : !!user.followed_by_viewer;
    const followsViewer = friendship ? !!friendship.followed_by
      : typeof user.friendship_status?.followed_by === "boolean" ? user.friendship_status.followed_by
      : !!user.follows_viewer;
    const blockedByViewer = friendship ? !!friendship.blocking
      : typeof user.friendship_status?.blocking === "boolean" ? user.friendship_status.blocking
      : !!user.blocked_by_viewer;
    const canAccess = !isPrivate || followedByViewer || isOwn || !viewerId;
    return {
      id,
      username: user.username || fallbackUsername,
      fullName: user.full_name || fallbackFullName || "",
      isPrivate,
      followedByViewer,
      followsViewer,
      blockedByViewer,
      isOwn,
      canAccess,
      reportedFollowers: typeof user.follower_count === "number" ? user.follower_count
        : typeof user.edge_followed_by?.count === "number" ? user.edge_followed_by.count : null,
      reportedFollowing: typeof user.following_count === "number" ? user.following_count
        : typeof user.edge_follow?.count === "number" ? user.edge_follow.count : null,
      pic: user.hd_profile_pic_url_info?.url || user.profile_pic_url_hd || user.profile_pic_url || "",
    };
  }

  async function ftFetchUserInfoById(userId, fallbackUsername, fallbackFullName, viewerId) {
    const answer = await fetchProfileById(userId);
    if (answer.user) return ftBuildMetaFromUserInfo(answer.user, fallbackUsername, fallbackFullName, viewerId);
    if (answer.missing) return null;
    const headers = ftApiHeaders();
    const response = await fetch("/api/v1/users/" + encodeURIComponent(userId) + "/info/", {
      credentials: "same-origin",
      headers,
    }).catch(() => null);
    if (!response) return null;
    const parsed = await ftParseApiResponse(response);
    if (!parsed.ok) return null;
    const user = parsed.data?.user;
    if (!user?.pk && !user?.id) return null;
    let friendship = null;
    const isOwn = !!viewerId && String(user.pk_id ?? user.pk ?? user.id) === String(viewerId);
    if (user.is_private && !isOwn && typeof user.friendship_status?.following !== "boolean") {
      const fRes = await fetch("/api/v1/friendships/show/" + encodeURIComponent(userId) + "/", {
        credentials: "same-origin",
        headers: ftApiHeaders(),
      }).catch(() => null);
      if (fRes) {
        const fParsed = await ftParseApiResponse(fRes);
        if (fParsed.ok) friendship = fParsed.data;
      }
    }
    return ftBuildMetaFromUserInfo(user, fallbackUsername, fallbackFullName, viewerId, friendship);
  }

  /* Resolves a profile's numeric ID and metadata via multiple same-origin fallbacks:
     1) web_profile_info, 2) profile HTML + /users/<id>/info, 3) topsearch, 4) known/hint/viewer ID. */
  async function ftFetchProfileMeta(username, knownId = null) {
    const clean = ftNormalizeUsernameInput(username);
    if (!clean) throw new Error("Ge\u00e7erli bir kullan\u0131c\u0131 ad\u0131 gir.");
    const hint = ftLoadProfileHint(clean);
    let viewerId = (await ftEnsureViewerId()) || hint?.viewerId || null;
    const headers = ftApiHeaders();
    const diag = [];
    let authFailures = 0;

    /* Stage 1: web_profile_info */
    const webRes = await fetch("/api/v1/users/web_profile_info/?username=" + encodeURIComponent(clean), {
      credentials: "same-origin",
      headers,
    }).catch(() => null);
    if (webRes) {
      const parsed = await ftParseApiResponse(webRes);
      if (parsed.errorKind === "rate_limit" && webRes.status === 429) {
        throw new Error("Instagram ge\u00e7ici h\u0131z s\u0131n\u0131r\u0131 uygulad\u0131 (429). Birka\u00e7 dakika sonra tekrar dene.");
      }
      if (parsed.errorKind === "auth") authFailures++;
      if (parsed.ok) {
        const user = parsed.data?.data?.user;
        if (user?.id) return ftBuildMetaFromUserInfo(user, clean, "", viewerId);
        diag.push("web_profile_info:empty");
      } else {
        diag.push("web_profile_info:" + (parsed.notJson && webRes.ok ? "non_json" : webRes.status));
      }
    } else {
      diag.push("web_profile_info:net");
    }

    /* Stage 2: Known stored ID or profile-page hint */
    const candidateId = knownId || hint?.id || null;
    if (candidateId) {
      const byKnown = await ftFetchUserInfoById(candidateId, clean, "", viewerId);
      if (byKnown && (knownId || byKnown.username.toLowerCase() === clean.toLowerCase())) return byKnown;
    }

    /* Stage 3: Profile HTML page -> profile_id -> /api/v1/users/<id>/info/ */
    const pageRes = await fetch("/" + encodeURIComponent(clean) + "/", {
      credentials: "same-origin",
      headers: { Accept: "text/html" },
    }).catch(() => null);
    if (pageRes) {
      if (pageRes.status === 429) {
        throw new Error("Instagram ge\u00e7ici h\u0131z s\u0131n\u0131r\u0131 uygulad\u0131 (429). Birka\u00e7 dakika sonra tekrar dene.");
      }
      if (pageRes.ok) {
        const html = await pageRes.text().catch(() => "");
        const htmlViewer = ftExtractViewerIdFromText(html);
        if (htmlViewer) {
          viewerId = htmlViewer;
          ftSaveViewerId(htmlViewer);
        }
        const pk = ftExtractProfileIdFromHtml(html, clean);
        const fullName = ftExtractFullNameFromHtml(html, clean);
        const htmlCounts = ftExtractCountsFromHtml(html);
        if (pk) {
          const enriched = await ftFetchUserInfoById(pk, clean, fullName, viewerId);
          if (enriched) {
            if (enriched.reportedFollowers === null && htmlCounts.followers !== null) enriched.reportedFollowers = htmlCounts.followers;
            if (enriched.reportedFollowing === null && htmlCounts.following !== null) enriched.reportedFollowing = htmlCounts.following;
            return enriched;
          }
          return {
            id: String(pk),
            username: clean,
            fullName,
            isPrivate: false,
            followedByViewer: false,
            followsViewer: false,
            blockedByViewer: false,
            isOwn: !!viewerId && String(pk) === String(viewerId),
            canAccess: true,
            reportedFollowers: htmlCounts.followers,
            reportedFollowing: htmlCounts.following,
            pic: "",
          };
        }
        diag.push("html:no_id");
      } else {
        diag.push("html:" + pageRes.status);
      }
    } else {
      diag.push("html:net");
    }

    /* Stage 4: TopSearch exact username match */
    const searchRes = await fetch("/api/v1/web/search/topsearch/?context=blended&query=" + encodeURIComponent(clean) + "&include_reel=false", {
      credentials: "same-origin",
      headers: ftApiHeaders(),
    }).catch(() => null);
    if (searchRes) {
      const sParsed = await ftParseApiResponse(searchRes);
      if (sParsed.ok) {
        const match = (sParsed.data?.users || []).map(item => item?.user || item).find(user =>
          user?.username?.toLowerCase() === clean.toLowerCase() && (user.pk_id || user.pk || user.id));
        if (match) {
          const pk = String(match.pk_id ?? match.pk ?? match.id);
          const enriched = await ftFetchUserInfoById(pk, match.username, match.full_name || "", viewerId);
          if (enriched) return enriched;
          return ftBuildMetaFromUserInfo(match, clean, "", viewerId);
        }
        diag.push("search:no_match");
      } else {
        if (sParsed.errorKind === "auth") authFailures++;
        diag.push("search:" + (sParsed.notJson && searchRes.ok ? "non_json" : searchRes.status));
      }
    }

    /* Stage 5: Own viewer ID fallback */
    if (viewerId && viewerId !== candidateId) {
      const own = await ftFetchUserInfoById(viewerId, clean, "", viewerId);
      if (own && own.username.toLowerCase() === clean.toLowerCase()) return own;
    }

    /* Fallback if we at least had a hint ID even though /users/<id>/info/ didn't answer */
    if (candidateId) {
      return {
        id: String(candidateId),
        username: clean,
        fullName: "",
        isPrivate: false,
        followedByViewer: false,
        followsViewer: false,
        blockedByViewer: false,
        isOwn: !!viewerId && String(candidateId) === String(viewerId),
        canAccess: true,
        reportedFollowers: null,
        reportedFollowing: null,
        pic: "",
      };
    }

    if (authFailures > 0) {
      throw new Error("Instagram oturumu do\u011frulanamad\u0131. Giri\u015f yapt\u0131\u011f\u0131ndan emin olup sayfay\u0131 yenile.");
    }
    throw new Error("Profil bulunamad\u0131 (@" + clean + "). Hesap dondurulmuş, silinmiş, adını değiştirmiş veya seni engellemiş olabilir. (" + diag.join(", ") + ")");
  }

  /* How far a scan is as a whole, 0-99: the two lists share the first 90 % by their sizes and the
     verification steps the rest. Without a scan (context), the share of the one job shown. */
  const FT_VERIFY_SPANS = [[90, 94], [94, 97], [97, 99]];
  function ftScanPercent(info, context) {
    const share = info.expected > 0 ? Math.min(1, (info.fetched || 0) / info.expected) : 0;
    if (info.phase === "meta") return 0;
    if (!context?.meta) return Math.min(99, Math.round(share * 100));
    if (info.phase === "verify") {
      const [from, to] = FT_VERIFY_SPANS[info.step || 0];
      return Math.round(from + (to - from) * share);
    }
    let total = 0;
    let done = 0;
    for (const [list, reported] of [[context.followers, context.meta.reportedFollowers], [context.following, context.meta.reportedFollowing]]) {
      const size = list.usersMap.size;
      const known = typeof reported === "number";
      const weight = Math.max(1, known ? reported : 200);
      total += weight;
      done += weight * (list.done ? 1 : known ? Math.min(0.98, size / weight) : size / (size + 200));
    }
    return Math.round(90 * done / total);
  }

  function ftCreateScanController(tab, onProgress, options = {}) {
    let paused = false;
    let cancelled = false;
    let resumeResolvers = [];
    const notify = info => {
      try {
        onProgress?.({ ...info, percent: ftScanPercent(info, controller.scanContext) });
      } catch (ignored) {}
    };
    const waitTick = ms => options.fast ? Promise.resolve() : waitIn(tab, ms);
    const speed = options.speed && FT_SPEED_MODES[options.speed] ? FT_SPEED_MODES[options.speed] : ftGetSpeedMode();
    const controller = {
      get paused() { return paused; },
      get cancelled() { return cancelled; },
      pageSize: options.pageSize || speed.pageSize || FT_PAGE_SIZE,
      delayRange: options.delayRange ? [...options.delayRange] : [...speed.delayRange],
      breatherEvery: options.breatherEvery ?? speed.breatherEvery ?? 15,
      breatherRange: options.breatherRange ? [...options.breatherRange] : [...(speed.breatherRange || [2000, 3500])],
      backoffSchedule: options.backoffSchedule || FT_BACKOFF_MS,
      requestCount: 0,
      breathersTaken: 0,
      startCookieUid: ftReadCookie("ds_user_id"),
      notify,
      scanContext: null,
      assertSameAccount() {
        if (!controller.startCookieUid) return;
        const current = ftReadCookie("ds_user_id");
        if (current && current !== controller.startCookieUid) {
          const err = new Error("Tarama s\u0131ras\u0131nda Instagram hesab\u0131 de\u011fi\u015fti; kar\u0131\u015f\u0131k veri kaydedilmemesi i\u00e7in tarama durduruldu.");
          err.accountChanged = true;
          throw err;
        }
      },
      slowDown() {
        const [minD, maxD] = controller.delayRange;
        controller.delayRange = [
          Math.min(2000, Math.max(1000, Math.round(minD * 2.5))),
          Math.min(3000, Math.max(1800, Math.round(maxD * 2.5))),
        ];
      },
      pause() {
        paused = true;
      },
      resume() {
        if (!paused) return;
        paused = false;
        const waiting = resumeResolvers;
        resumeResolvers = [];
        for (const resolve of waiting) resolve();
      },
      cancel() {
        cancelled = true;
        controller.resume();
      },
      async waitIfPaused(contextInfo) {
        if (cancelled) throw new Error("Tarama kullan\u0131c\u0131 taraf\u0131ndan iptal edildi.");
        if (!paused) return;
        notify({ ...contextInfo, paused: true, message: "Tarama duraklat\u0131ld\u0131. Devam etmek i\u00e7in Devam Et'e t\u0131kla." });
        await new Promise(resolve => resumeResolvers.push(resolve));
        if (cancelled) throw new Error("Tarama kullan\u0131c\u0131 taraf\u0131ndan iptal edildi.");
      },
      async sleep(ms, contextInfo, countdownLabel) {
        const total = Math.max(0, Math.round(ms));
        if (!total) return;
        if (options.fast) {
          if (cancelled) throw new Error("Tarama kullan\u0131c\u0131 taraf\u0131ndan iptal edildi.");
          return;
        }
        const step = 250;
        let remaining = total;
        let lastSec = -1;
        while (remaining > 0) {
          await controller.waitIfPaused(contextInfo);
          if (countdownLabel) {
            const sec = Math.ceil(remaining / 1000);
            if (sec !== lastSec) {
              lastSec = sec;
              notify({ ...contextInfo, message: countdownLabel + " (" + sec + " sn bekleniyor...)" });
            }
          }
          const chunk = Math.min(step, remaining);
          await waitTick(chunk);
          remaining -= chunk;
          if (cancelled) throw new Error("Tarama kullan\u0131c\u0131 taraf\u0131ndan iptal edildi.");
        }
      },
    };
    return controller;
  }

  /* Instagram's follower/following lists don't say how many followers each account has, so the
     "large accounts" filter looks that up one account at a time, only when asked to, slower than
     a list scan (these requests are limited more strictly), and keeps the answer for a while. */
  const FT_LARGE_FOLLOWERS = 5000;
  const FT_COUNT_MAX_AGE = 30 * 24 * 60 * 60 * 1000;
  const FT_COUNT_SAVE_EVERY = 20;
  /* At most this many accounts that left are checked by themselves after a scan; the rest on a click. */
  const FT_AUTO_STATUS_CHECKS = 40;
  const FT_COUNT_DELAYS = { fast: [900, 1500], balanced: [1800, 2800], safe: [3000, 4500] };

  const ftNeedsFollowerCount = (record, now = Date.now()) => !!record && !(now - (record.fa || 0) < FT_COUNT_MAX_AGE);

  function ftEstimateCountMinutes(total, speedKey) {
    const speed = FT_SPEED_MODES[speedKey] || FT_SPEED_MODES.fast;
    const middle = range => (range[0] + range[1]) / 2;
    const ms = total * (middle(FT_COUNT_DELAYS[speed.key]) + 400) + Math.floor(total / speed.breatherEvery) * middle(speed.breatherRange);
    return Math.max(1, Math.round(ms / 60000));
  }

  /* One account's follower count: { count }, { missing: true } (no such account any more),
     { unreadable: true } (an answer without a count) or { errorKind }. */
  async function ftFetchFollowerCount(id, username) {
    const answer = await fetchProfileById(id);
    if (answer.user) return typeof answer.user.follower_count === "number" ? { count: answer.user.follower_count } : { unreadable: true };
    if (answer.missing) return await profileQueryWorks() ? { missing: true } : { errorKind: "server" };
    if (["rate_limit", "server"].includes(answer.errorKind)) return { errorKind: answer.errorKind };
    const urls = ["/api/v1/users/" + encodeURIComponent(id) + "/info/"];
    if (username) urls.push("/api/v1/users/web_profile_info/?username=" + encodeURIComponent(username));
    for (const url of urls) {
      const response = await fetch(url, { credentials: "same-origin", headers: ftApiHeaders() }).catch(() => null);
      if (!response) return { errorKind: "server" };
      const parsed = await ftParseApiResponse(response);
      if (["auth", "rate_limit", "server"].includes(parsed.errorKind)) return { errorKind: parsed.errorKind };
      if (parsed.status === 404 && !parsed.notJson) return { missing: true };
      if (!parsed.ok) continue;
      const user = parsed.data?.user || parsed.data?.data?.user;
      /* A username may belong to someone else by now; the ID is what was asked for. */
      if (!user || ![user.pk_id, user.pk, user.id].some(value => String(value) === String(id))) continue;
      const count = user.follower_count ?? user.edge_followed_by?.count;
      if (typeof count === "number") return { count };
    }
    return { unreadable: true };
  }

  /* Looks up the follower counts of targets ([{ id, username }]) one by one. save(results) gets
     them in batches, and also when the run is cancelled or fails, so no answer is lost. */
  async function ftLookUpFollowerCounts(targets, controller, save) {
    let pending = new Map();
    let done = 0;
    let unreadable = 0;
    let unreadableInRow = 0;
    const flush = async () => {
      if (!pending.size) return;
      const batch = pending;
      pending = new Map();
      await save(batch);
    };
    try {
      for (const { id, username } of targets) {
        const progress = { phase: "counts", fetched: done, expected: targets.length, page: done + 1 };
        let result = null;
        for (let attempt = 0; ; attempt++) {
          controller.assertSameAccount();
          await controller.waitIfPaused(progress);
          controller.notify({ ...progress, message: "Takip\u00e7i say\u0131lar\u0131 al\u0131n\u0131yor: " + done + " / " + targets.length + " (@" + username + ")" });
          result = await ftFetchFollowerCount(id, username);
          controller.assertSameAccount();
          if (!result.errorKind) break;
          if (result.errorKind === "auth") throw new Error("Instagram oturumu do\u011frulanamad\u0131. Giri\u015f yap\u0131p sayfay\u0131 yeniledikten sonra tekrar dene.");
          const limited = result.errorKind === "rate_limit";
          if (attempt >= controller.backoffSchedule.length) {
            throw new Error((limited ? "Instagram h\u0131z s\u0131n\u0131r\u0131na tak\u0131ld\u0131." : "Instagram yan\u0131t vermedi.") + " Al\u0131nan say\u0131lar kaydedildi; kalanlar\u0131 daha sonra alabilirsin.");
          }
          if (limited) controller.delayRange = controller.delayRange.map(ms => Math.min(8000, ms * 2));
          await controller.sleep(controller.backoffSchedule[attempt], progress, limited ? "Instagram h\u0131z s\u0131n\u0131r\u0131, yava\u015flat\u0131ld\u0131" : "Instagram yan\u0131t vermedi");
        }
        /* An answer without a count isn't stored, so it is asked again next time. Many in a row
           mean Instagram changed its answers: going on would be pointless. */
        if (result.unreadable) {
          unreadable++;
          if (++unreadableInRow >= 10) throw new Error("Instagram yan\u0131tlar\u0131nda takip\u00e7i say\u0131s\u0131 bulunamad\u0131; Instagram bir \u015fey de\u011fi\u015ftirmi\u015f olabilir.");
        } else {
          unreadableInRow = 0;
          pending.set(id, typeof result.count === "number" ? result.count : null);
        }
        done++;
        if (pending.size >= FT_COUNT_SAVE_EVERY) await flush();
        if (done < targets.length) {
          const after = { ...progress, fetched: done };
          const [minDelay, maxDelay] = controller.delayRange;
          await controller.sleep(minDelay + Math.random() * (maxDelay - minDelay), after);
          if (controller.breatherEvery > 0 && done % controller.breatherEvery === 0) {
            const [minPause, maxPause] = controller.breatherRange;
            await controller.sleep(minPause + Math.random() * (maxPause - minPause), after, "H\u0131z s\u0131n\u0131r\u0131ndan ka\u00e7\u0131nmak i\u00e7in k\u0131sa mola");
          }
        }
      }
    } finally {
      await flush();
    }
    return { done, unreadable };
  }

  function ftListEntry(user) {
    const { ids } = ftExtractUserIdentities(user);
    return ids[0] ? {
      pk: ids[0],
      allIds: ids,
      username: user.username || "",
      full_name: user.full_name || "",
      is_private: !!user.is_private,
      is_verified: !!user.is_verified,
      profile_pic_url: user.profile_pic_url || "",
    } : null;
  }

  /* Whether a finished reading of a list skipped accounts. The rows it gave, repeats included, say
     how many accounts the list holds; the profile's number can be higher, as it counts accounts
     that aren't shown. A further reading that finds nobody new ends it. */
  function ftNeedsAnotherReading(listState, expected) {
    const target = typeof expected === "number" ? Math.min(expected, listState.readingRows || 0) : listState.readingRows || 0;
    const reading = listState.reading || 1;
    return !listState.cutOff && listState.usersMap.size < target && reading < FT_MAX_READINGS &&
      (reading === 1 || listState.readingNew > 0) && listState.page + (listState.readingPages || 0) <= FT_READING_PAGE_BUDGET;
  }

  /* Accounts in the profile's last record that a scan didn't find may only have been skipped:
     each is searched for in the list by name before it counts as gone. */
  async function ftRecheckLost(meta, followersMap, followingMap, controller) {
    const result = { asked: 0, found: 0 };
    const profile = (await ftStore.getProfiles())[meta.id];
    const last = profile?.lastSummary ? await ftStore.getSnapshot(meta.id, profile.lastSummary.snapId) : null;
    if (!last) return result;
    const users = await ftStore.getUsers(meta.id);
    const lost = [["followers", followersMap], ["following", followingMap]].flatMap(([kind, map]) =>
      (last[kind] || []).filter(id => !map.has(id) && users[id]?.u).slice(0, FT_RECHECK_MAX).map(id => ({ kind, map, id, username: users[id].u })));
    for (const [index, { kind, map, id, username }] of lost.entries()) {
      const progress = { phase: "verify", step: 2, fetched: index, expected: lost.length, page: index + 1 };
      controller.assertSameAccount?.();
      await controller.waitIfPaused(progress);
      controller.notify({ ...progress, message: "Listeden \u00e7\u0131km\u0131\u015f g\u00f6r\u00fcnenler do\u011frulan\u0131yor: " + (index + 1) + " / " + lost.length });
      const response = await fetch("/api/v1/friendships/" + encodeURIComponent(meta.id) + "/" + kind +
        "/?count=12&query=" + encodeURIComponent(username) + "&search_surface=follow_list_page",
        { credentials: "same-origin", headers: ftApiHeaders() }).catch(() => null);
      const parsed = response ? await ftParseApiResponse(response) : null;
      if (!parsed || parsed.errorKind === "rate_limit" || parsed.errorKind === "auth") break;
      result.asked++;
      const user = (parsed.data?.users || []).find(item => ftExtractUserIdentities(item).ids.includes(id));
      if (user) {
        map.set(id, { ...ftListEntry(user), pk: id });
        result.found++;
      }
      await controller.sleep(250, progress);
    }
    return result;
  }

  async function ftFetchFriendshipList(userId, kind, expected, controller, state) {
    const label = kind === "followers" ? "Takip\u00e7iler" : "Takip edilenler";
    const listState = state || {
      usersMap: new Map(),
      nextMaxId: null,
      page: 0,
      seenCursors: new Set(),
      emptyPages: 0,
      pageLimitHit: false,
      done: false,
    };
    if (typeof listState.emptyPages !== "number") listState.emptyPages = 0;

    while (!listState.done) {
      controller.assertSameAccount?.();
      const progressBase = { phase: kind, fetched: listState.usersMap.size, expected, page: listState.page + 1 };
      await controller.waitIfPaused(progressBase);
      controller.notify({
        ...progressBase,
        message: label + " al\u0131n\u0131yor: " + listState.usersMap.size +
          (typeof expected === "number" ? " / ~" + expected : "") + " (Sayfa " + (listState.page + 1) + ")...",
      });

      const pageCount = controller.pageSize || FT_PAGE_SIZE;
      const url = "/api/v1/friendships/" + encodeURIComponent(userId) + "/" + kind + "/?count=" + pageCount +
        "&search_surface=follow_list_page" +
        (listState.nextMaxId ? "&max_id=" + encodeURIComponent(listState.nextMaxId) : "");

      let data = null;
      let lastError = null;
      for (let attempt = 0; attempt <= controller.backoffSchedule.length; attempt++) {
        controller.assertSameAccount?.();
        await controller.waitIfPaused(progressBase);
        let response = null;
        try {
          response = await fetch(url, { credentials: "same-origin", headers: ftApiHeaders() });
        } catch (networkError) {
          lastError = new Error("A\u011f hatas\u0131: Instagram'a ula\u015f\u0131lamad\u0131.");
          if (attempt < controller.backoffSchedule.length) {
            await controller.sleep(controller.backoffSchedule[attempt], progressBase, "A\u011f hatas\u0131, yeniden deneniyor");
            continue;
          }
          break;
        }

        const parsed = await ftParseApiResponse(response);
        controller.assertSameAccount?.();

        if (parsed.errorKind === "auth") {
          throw new Error("Instagram oturumu do\u011frulanamad\u0131 (HTTP " + parsed.status + "). Giri\u015f yap\u0131p sayfay\u0131 yeniledikten sonra tekrar dene.");
        }
        if (parsed.errorKind === "rate_limit" || parsed.errorKind === "server") {
          if (parsed.errorKind === "rate_limit") controller.slowDown?.();
          const softNote = parsed.status === 200 && parsed.notJson ? "yumu\u015fak k\u0131s\u0131tlama / HTML yan\u0131t"
            : parsed.status === 429 ? "429"
            : parsed.message ? parsed.message.slice(0, 60)
            : "HTTP " + parsed.status;
          lastError = new Error(parsed.errorKind === "rate_limit"
            ? "Instagram h\u0131z s\u0131n\u0131r\u0131na tak\u0131ld\u0131 (" + softNote + "). Biraz bekleyip kald\u0131\u011f\u0131 yerden devam edebilirsin."
            : "Instagram sunucu hatas\u0131 (HTTP " + parsed.status + ").");
          if (attempt < controller.backoffSchedule.length) {
            const reason = parsed.errorKind === "rate_limit"
              ? "Instagram h\u0131z s\u0131n\u0131r\u0131 (" + softNote + "), h\u0131z d\u00fc\u015f\u00fcr\u00fcld\u00fc"
              : "Sunucu hatas\u0131 (" + parsed.status + ")";
            await controller.sleep(controller.backoffSchedule[attempt], progressBase, reason);
            continue;
          }
          break;
        }
        if (!parsed.ok) {
          throw new Error(label + " listesi al\u0131namad\u0131 (HTTP " + parsed.status + (parsed.message ? ": " + parsed.message : "") + ").");
        }
        data = parsed.data;
        if (!Array.isArray(data?.users)) {
          throw new Error(label + " listesi yan\u0131t\u0131 beklenmeyen bi\u00e7imde.");
        }
        lastError = null;
        break;
      }

      if (lastError) throw lastError;

      listState.page++;
      controller.requestCount = (controller.requestCount || 0) + 1;
      const knownBefore = listState.usersMap.size;
      listState.readingPages = (listState.readingPages || 0) + 1;
      for (const user of data.users) {
        const entry = ftListEntry(user);
        if (!entry) continue;
        listState.readingRows = (listState.readingRows || 0) + 1;
        listState.usersMap.set(entry.pk, entry);
      }
      listState.readingNew = (listState.readingNew || 0) + listState.usersMap.size - knownBefore;

      if (data.users.length === 0) listState.emptyPages++;
      else listState.emptyPages = 0;

      const nextCursor = data.next_max_id ? String(data.next_max_id) : null;
      if (listState.page >= FT_PAGE_SAFETY_LIMIT) {
        listState.pageLimitHit = true;
        listState.nextMaxId = null;
        listState.done = true;
      } else if (!nextCursor || data.has_more === false || listState.emptyPages >= 2 || listState.seenCursors.has(nextCursor)) {
        /* A page address seen before, or empty pages while more are promised: the list was cut off. */
        listState.cutOff = !!nextCursor && data.has_more !== false;
        listState.nextMaxId = null;
        if (ftNeedsAnotherReading(listState, expected)) {
          listState.reading = (listState.reading || 1) + 1;
          listState.readingPages = listState.readingRows = listState.readingNew = listState.emptyPages = 0;
          listState.seenCursors = new Set();
          const pageCtx = { phase: kind, fetched: listState.usersMap.size, expected, page: listState.page };
          controller.notify({ ...pageCtx, message: label + ": Instagram'\u0131n atlad\u0131\u011f\u0131 hesaplar aran\u0131yor (" + listState.reading + ". tur)..." });
          await controller.sleep(controller.delayRange[1], pageCtx);
        } else {
          listState.done = true;
        }
      } else {
        listState.seenCursors.add(nextCursor);
        listState.nextMaxId = nextCursor;
        const pageCtx = { phase: kind, fetched: listState.usersMap.size, expected, page: listState.page };
        const [minDelay, maxDelay] = controller.delayRange;
        const jitter = minDelay + Math.floor(Math.random() * Math.max(1, maxDelay - minDelay));
        controller.notify({ ...pageCtx, message: label + " al\u0131nd\u0131: " + pageCtx.fetched + (typeof expected === "number" ? " / ~" + expected : "") });
        await controller.sleep(jitter, pageCtx);
        if (controller.breatherEvery > 0 && controller.requestCount % controller.breatherEvery === 0) {
          const [bMin, bMax] = controller.breatherRange || [2000, 3500];
          const pauseMs = bMin + Math.floor(Math.random() * Math.max(1, bMax - bMin));
          controller.breathersTaken = (controller.breathersTaken || 0) + 1;
          await controller.sleep(pauseMs, pageCtx, "H\u0131z s\u0131n\u0131r\u0131ndan ka\u00e7\u0131nmak i\u00e7in k\u0131sa mola");
        }
      }
    }

    return listState;
  }

  /* Cross-checks one-sided (asymmetric) accounts via a 3-tier verification chain so pagination
     cursor drops on Instagram's /following/ or /followers/ lists never produce false one-sided rows:
     1) Own profile: POST /api/v1/friendships/show_many/ (25/batch with CSRF + X-Requested-With)
     2) Own profile fallback: GET /api/v1/friendships/show/<id>/ for unverified asymmetric accounts
     3) Any profile (or final fallback): GET /api/v1/friendships/<profileId>/<kind>/?query=<username> */
  async function ftVerifyFriendships(meta, followersMap, followingMap, controller) {
    const info = { ran: false, fixed: 0, methods: [], showManyStatus: null };
    const getOnlyFollowers = () => [...followersMap.keys()].filter(id => !followingMap.has(id));
    const getOnlyFollowing = () => [...followingMap.keys()].filter(id => !followersMap.has(id));

    const verifiedFollowing = new Set();
    const verifiedFollowedBy = new Set();

    /* Tier 1 (Own profile): batch POST show_many */
    if (meta.isOwn) {
      const batchTargets = [
        ...getOnlyFollowers().slice(0, FT_VERIFY_MAX_PER_SIDE),
        ...getOnlyFollowing().slice(0, FT_VERIFY_MAX_PER_SIDE),
      ];
      if (batchTargets.length) {
        info.ran = true;
        let usedShowMany = false;
        for (let i = 0; i < batchTargets.length; i += FT_VERIFY_BATCH) {
          controller.assertSameAccount?.();
          const progressBase = { phase: "verify", fetched: i, expected: batchTargets.length, page: Math.floor(i / FT_VERIFY_BATCH) + 1 };
          await controller.waitIfPaused(progressBase);
          controller.notify({
            ...progressBase,
            message: "\u0130li\u015fkiler do\u011frulan\u0131yor: " + i + " / " + batchTargets.length + "...",
          });
          const chunk = batchTargets.slice(i, i + FT_VERIFY_BATCH);
          const body = new URLSearchParams({ user_ids: chunk.join(",") }).toString();
          const response = await fetch("/api/v1/friendships/show_many/", {
            method: "POST",
            credentials: "same-origin",
            headers: ftApiHeaders({ "Content-Type": "application/x-www-form-urlencoded" }),
            body,
          }).catch(() => null);
          info.showManyStatus = response ? response.status : 0;
          if (!response) break;
          const parsed = await ftParseApiResponse(response);
          if (!parsed.ok) break;
          const statuses = parsed.data?.friendship_statuses;
          if (!statuses || typeof statuses !== "object") break;
          usedShowMany = true;
          for (const id of chunk) {
            const st = statuses[id];
            if (!st || typeof st !== "object") continue;
            if (typeof st.following === "boolean") {
              verifiedFollowing.add(id);
              if (st.following === true && !followingMap.has(id) && followersMap.has(id)) {
                followingMap.set(id, followersMap.get(id));
                info.fixed++;
              }
            }
            if (typeof st.followed_by === "boolean") {
              verifiedFollowedBy.add(id);
              if (st.followed_by === true && !followersMap.has(id) && followingMap.has(id)) {
                followersMap.set(id, followingMap.get(id));
                info.fixed++;
              }
            }
          }
          if (i + FT_VERIFY_BATCH < batchTargets.length) {
            await controller.sleep(200, { phase: "verify", fetched: Math.min(batchTargets.length, i + FT_VERIFY_BATCH), expected: batchTargets.length, page: progressBase.page });
          }
        }
        if (usedShowMany) info.methods.push("show_many");
      }

      /* Tier 2 (Own profile): direct GET /api/v1/friendships/show/<id>/ for remaining unverified entries */
      const unverifiedFol = getOnlyFollowers().filter(id => !verifiedFollowing.has(id)).slice(0, FT_INDIVIDUAL_VERIFY_MAX);
      const remainOnlyFing = getOnlyFollowing().filter(id => !verifiedFollowedBy.has(id));
      const checkFingViaShow = remainOnlyFing.length <= FT_INDIVIDUAL_VERIFY_MAX
        ? remainOnlyFing
        : (typeof meta.reportedFollowers === "number" && followersMap.size < meta.reportedFollowers
          ? remainOnlyFing.slice(0, FT_INDIVIDUAL_VERIFY_MAX) : []);
      const showQueue = [...new Set([...unverifiedFol, ...checkFingViaShow])];
      if (showQueue.length) {
        info.ran = true;
        let usedShow = false;
        for (let i = 0; i < showQueue.length; i++) {
          controller.assertSameAccount?.();
          const id = showQueue[i];
          const progressBase = { phase: "verify", step: 1, fetched: i, expected: showQueue.length, page: i + 1 };
          await controller.waitIfPaused(progressBase);
          controller.notify({
            ...progressBase,
            message: "Tek tarafl\u0131 ili\u015fkiler do\u011frulan\u0131yor: " + (i + 1) + " / " + showQueue.length + "...",
          });
          const res = await fetch("/api/v1/friendships/show/" + encodeURIComponent(id) + "/", {
            credentials: "same-origin",
            headers: ftApiHeaders(),
          }).catch(() => null);
          if (!res) break;
          const parsed = await ftParseApiResponse(res);
          if (parsed.errorKind === "rate_limit" || parsed.errorKind === "auth") break;
          if (!parsed.ok || !parsed.data || typeof parsed.data !== "object") continue;
          const st = parsed.data;
          usedShow = true;
          if (typeof st.following === "boolean") {
            verifiedFollowing.add(id);
            if (st.following === true && !followingMap.has(id) && followersMap.has(id)) {
              followingMap.set(id, followersMap.get(id));
              info.fixed++;
            }
          }
          if (typeof st.followed_by === "boolean") {
            verifiedFollowedBy.add(id);
            if (st.followed_by === true && !followersMap.has(id) && followingMap.has(id)) {
              followersMap.set(id, followingMap.get(id));
              info.fixed++;
            }
          }
          if (i + 1 < showQueue.length) {
            await controller.sleep(150, { phase: "verify", step: 1, fetched: i + 1, expected: showQueue.length, page: i + 1 });
          }
        }
        if (usedShow) info.methods.push("show");
      }
    }

    /* Tier 3 (Any profile, or final fallback if show_many/show didn't verify): server-side ?query=<username> */
    const querySide = async (ids, sourceMap, targetMap, targetKind) => {
      if (!ids.length) return false;
      info.ran = true;
      let usedQuery = false;
      for (let i = 0; i < ids.length; i++) {
        controller.assertSameAccount?.();
        const id = ids[i];
        const user = sourceMap.get(id);
        if (!user?.username) continue;
        const progressBase = { phase: "verify", step: 2, fetched: i, expected: ids.length, page: i + 1 };
        await controller.waitIfPaused(progressBase);
        controller.notify({
          ...progressBase,
          message: "Liste arama do\u011frulamas\u0131 (" + (i + 1) + " / " + ids.length + ")...",
        });
        const url = "/api/v1/friendships/" + encodeURIComponent(meta.id) + "/" + targetKind +
          "/?count=12&query=" + encodeURIComponent(user.username) + "&search_surface=follow_list_page";
        const res = await fetch(url, { credentials: "same-origin", headers: ftApiHeaders() }).catch(() => null);
        if (!res) break;
        const parsed = await ftParseApiResponse(res);
        if (parsed.errorKind === "rate_limit" || parsed.errorKind === "auth") break;
        if (!parsed.ok || !Array.isArray(parsed.data?.users)) continue;
        usedQuery = true;
        const targetLower = user.username.toLowerCase();
        const targetIds = new Set([id, ...(user.allIds || [])]);
        const found = parsed.data.users.some(item => {
          const ident = ftExtractUserIdentities(item);
          return ident.ids.some(cid => targetIds.has(cid)) || (ident.username && ident.username === targetLower);
        });
        if (found && !targetMap.has(id)) {
          targetMap.set(id, user);
          info.fixed++;
        }
        if (i + 1 < ids.length) {
          await controller.sleep(180, { phase: "verify", step: 2, fetched: i + 1, expected: ids.length, page: i + 1 });
        }
      }
      return usedQuery;
    };

    const queryMax = (reported, map) => typeof reported === "number" && map.size < reported ? FT_QUERY_VERIFY_SHORT_MAX : FT_QUERY_VERIFY_MAX;
    const unverifiedOnlyFollowers = getOnlyFollowers().filter(id => !verifiedFollowing.has(id));
    if (unverifiedOnlyFollowers.length > 0 && unverifiedOnlyFollowers.length <= queryMax(meta.reportedFollowing, followingMap)) {
      if (await querySide(unverifiedOnlyFollowers, followersMap, followingMap, "following")) {
        info.methods.push("query:following");
      }
    }
    const unverifiedOnlyFollowing = getOnlyFollowing().filter(id => !verifiedFollowedBy.has(id));
    if (unverifiedOnlyFollowing.length > 0 && unverifiedOnlyFollowing.length <= queryMax(meta.reportedFollowers, followersMap)) {
      if (await querySide(unverifiedOnlyFollowing, followingMap, followersMap, "followers")) {
        info.methods.push("query:followers");
      }
    }

    return info;
  }

  /* Runs a complete followers + following scan for username. On interruption or rate-limit failure,
     attaches resumeContext to the thrown error so the caller can continue from the last cursor. */
  async function ftScanProfile(username, controller, resumeContext = null, knownId = null) {
    const ctx = resumeContext || {
      meta: null,
      followers: { usersMap: new Map(), nextMaxId: null, page: 0, seenCursors: new Set(), emptyPages: 0, pageLimitHit: false, done: false },
      following: { usersMap: new Map(), nextMaxId: null, page: 0, seenCursors: new Set(), emptyPages: 0, pageLimitHit: false, done: false },
    };
    controller.scanContext = ctx;
    try {
      controller.assertSameAccount?.();
      if (!ctx.meta) {
        controller.notify({ phase: "meta", fetched: 0, expected: null, page: 0, message: "Profil bilgisi al\u0131n\u0131yor..." });
        ctx.meta = await ftFetchProfileMeta(username, knownId);
        if (!ctx.meta.canAccess) {
          throw new Error("Bu hesap gizli ve takip etmiyorsun; takip\u00e7i/takip listesi al\u0131namaz.");
        }
      }
      if (!ctx.followers.done) {
        await ftFetchFriendshipList(ctx.meta.id, "followers", ctx.meta.reportedFollowers, controller, ctx.followers);
      }
      if (!ctx.following.done) {
        const [minDelay] = controller.delayRange;
        await controller.sleep(minDelay, { phase: "following", fetched: ctx.following.usersMap.size, expected: ctx.meta.reportedFollowing, page: ctx.following.page });
        await ftFetchFriendshipList(ctx.meta.id, "following", ctx.meta.reportedFollowing, controller, ctx.following);
      }
      const identityMerges = ftReconcileUserIdentities(ctx.followers.usersMap, ctx.following.usersMap);
      let verifyInfo = { ran: false, fixed: 0, methods: [], showManyStatus: null };
      if (!controller.cancelled) {
        verifyInfo = await ftVerifyFriendships(ctx.meta, ctx.followers.usersMap, ctx.following.usersMap, controller);
        verifyInfo.recheck = await ftRecheckLost(ctx.meta, ctx.followers.usersMap, ctx.following.usersMap, controller);
      }
      const followersUsers = [...ctx.followers.usersMap.values()];
      const followingUsers = [...ctx.following.usersMap.values()];
      console.info("[Instagram Downloader] Takip tarama \u00f6zeti:", {
        username: ctx.meta.username,
        isOwn: ctx.meta.isOwn,
        followers: followersUsers.length,
        following: followingUsers.length,
        reportedFollowers: ctx.meta.reportedFollowers,
        reportedFollowing: ctx.meta.reportedFollowing,
        readings: { followers: ctx.followers.reading || 1, following: ctx.following.reading || 1 },
        identityMerges,
        verify: verifyInfo,
      });
      const hitLimit = !!(ctx.followers.pageLimitHit || ctx.following.pageLimitHit);
      const quality = ftDetectSnapshotQuality(
        { followers: ctx.meta.reportedFollowers, following: ctx.meta.reportedFollowing },
        { followers: followersUsers.length, following: followingUsers.length },
        hitLimit,
        hitLimit ? "Sayfa g\u00fcvenlik s\u0131n\u0131r\u0131na (" + FT_PAGE_SAFETY_LIMIT + ") ula\u015f\u0131ld\u0131." : null
      );
      for (const [side, label, reported, got] of [
        ["followers", "takipçi", ctx.meta.reportedFollowers, followersUsers.length],
        ["following", "takip edilen", ctx.meta.reportedFollowing, followingUsers.length],
      ]) {
        if (!ctx[side].cutOff || !quality[side] || (typeof reported === "number" && got >= reported)) continue;
        quality[side] = false;
        quality.allComplete = false;
        quality.warnings.push("Instagram " + label + " listesini yarıda kesti (" + got + " hesap alındı).");
      }
      const sessionPics = new Map();
      for (const user of [...followersUsers, ...followingUsers]) {
        if (user.profile_pic_url) sessionPics.set(user.pk, user.profile_pic_url);
      }
      return {
        meta: ctx.meta,
        followersUsers,
        followingUsers,
        quality,
        sessionPics,
        verifiedFixes: verifyInfo.fixed + (verifyInfo.recheck?.found || 0) + identityMerges,
        verifyInfo,
      };
    } catch (error) {
      error.resumeContext = (!error.accountChanged && ctx.meta) ? ctx : null;
      error.cancelled = controller.cancelled;
      throw error;
    }
  }

  /* On-demand single-account probe to distinguish an active account from a deactivated, deleted,
     renamed or blocking account without sending bulk requests. Falls back to profile HTML when
     web_profile_info is unavailable. */
  async function ftCheckAccountStatus(username, isOwnProfile = false) {
    const clean = ftNormalizeUsernameInput(username);
    if (!clean) return { status: "error", label: "Kontrol edilemedi", detail: "Ge\u00e7erli kullan\u0131c\u0131 ad\u0131 yok." };
    try {
      const response = await fetch("/api/v1/users/web_profile_info/?username=" + encodeURIComponent(clean), {
        credentials: "same-origin",
        headers: ftApiHeaders(),
      });
      const parsed = await ftParseApiResponse(response);
      if (parsed.errorKind === "rate_limit" && response.status === 429) {
        return { status: "rate_limited", label: "H\u0131z s\u0131n\u0131r\u0131 (429)", detail: "Biraz sonra tekrar dene." };
      }
      if (parsed.ok) {
        const user = parsed.data?.data?.user;
        if (user?.id) {
          const hints = [];
          if (isOwnProfile) {
            if (user.blocked_by_viewer) hints.push("sen engellemi\u015fsin");
            else {
              hints.push(user.followed_by_viewer ? "sen takip ediyorsun" : "sen takip etmiyorsun");
              hints.push(user.follows_viewer ? "seni takip ediyor" : "seni takip etmiyor");
            }
          } else {
            hints.push(user.is_private ? "gizli hesap" : "a\u00e7\u0131k hesap");
          }
          return {
            status: "active",
            label: "Hesap aktif",
            detail: "Hesap h\u00e2l\u00e2 a\u00e7\u0131k (" + hints.join(", ") + ").",
            user: {
              id: String(user.id),
              username: user.username || clean,
              fullName: user.full_name || "",
              isPrivate: !!user.is_private,
            },
          };
        }
      }
      /* Fallback: verify directly via profile page HTML */
      const pageRes = await fetch("/" + encodeURIComponent(clean) + "/", {
        credentials: "same-origin",
        headers: { Accept: "text/html" },
      }).catch(() => null);
      if (pageRes?.status === 429) {
        return { status: "rate_limited", label: "H\u0131z s\u0131n\u0131r\u0131 (429)", detail: "Biraz sonra tekrar dene." };
      }
      if (pageRes?.ok) {
        const html = await pageRes.text().catch(() => "");
        if (ftIsErrorPage(html) || /"HttpErrorPage"|page isn(?:'|&#x2019;|&#0?39;|\\u2019|\u2019)t available|sayfa kullan\u0131lam\u0131yor/i.test(html)) {
          return {
            status: "missing",
            label: "Hesap bulunamad\u0131",
            detail: "Hesap dondurulmu\u015f, silinmi\u015f, kullan\u0131c\u0131 ad\u0131 de\u011fi\u015fmi\u015f veya seni engellemi\u015f olabilir.",
          };
        }
        const pk = ftExtractProfileIdFromHtml(html, clean);
        if (pk) {
          const meta = await ftFetchUserInfoById(pk, clean, ftExtractFullNameFromHtml(html, clean), ftViewerId());
          const hints = [];
          if (meta) {
            if (isOwnProfile) {
              if (meta.blockedByViewer) hints.push("sen engellemi\u015fsin");
              else {
                hints.push(meta.followedByViewer ? "sen takip ediyorsun" : "sen takip etmiyorsun");
                hints.push(meta.followsViewer ? "seni takip ediyor" : "seni takip etmiyor");
              }
            } else {
              hints.push(meta.isPrivate ? "gizli hesap" : "a\u00e7\u0131k hesap");
            }
          }
          return {
            status: "active",
            label: "Hesap aktif",
            detail: "Hesap h\u00e2l\u00e2 a\u00e7\u0131k" + (hints.length ? " (" + hints.join(", ") + ")" : "") + ".",
            user: {
              id: String(pk),
              username: meta?.username || clean,
              fullName: meta?.fullName || "",
              isPrivate: !!meta?.isPrivate,
            },
          };
        }
      }
      /* Only when Instagram really answered: a refused request, or an address Instagram has
         retired (404 with an HTML page), says nothing about the account. */
      if (pageRes?.status === 404 || (response.status === 404 && !parsed.notJson)) {
        return {
          status: "missing",
          label: "Hesap bulunamad\u0131",
          detail: "Hesap dondurulmu\u015f, silinmi\u015f, kullan\u0131c\u0131 ad\u0131 de\u011fi\u015fmi\u015f veya seni engellemi\u015f olabilir.",
        };
      }
      return { status: "error", label: "Kontrol hatas\u0131 (" + response.status + ")", detail: "Profil sorgulanamad\u0131." };
    } catch (error) {
      return { status: "error", label: "Ba\u011flant\u0131 hatas\u0131", detail: "Instagram'a ula\u015f\u0131lamad\u0131." };
    }
  }

  /* Checks an account by its ID, which stays the same when it is renamed. "gone" means Instagram
     finds no account for the ID (while it does find the viewer's own) and the username's page is
     its error page or belongs to someone else. Instagram doesn't say whether such an account was
     deactivated or deleted, and one that blocked the viewer may look the same. */
  async function ftCheckAccountById(id, username, isOwnProfile = false) {
    const answer = await fetchProfileById(id);
    if (answer.errorKind === "rate_limit") return { status: "rate_limited", label: "Hız sınırı", detail: "Biraz sonra tekrar dene." };
    if (answer.user) {
      const user = answer.user;
      const renamed = username && user.username && user.username.toLowerCase() !== username.toLowerCase();
      return {
        status: "active",
        label: renamed ? "Hesap aktif (yeni adı @" + user.username + ")" : "Hesap aktif",
        detail: renamed ? "Hesap hâlâ açık, kullanıcı adını değiştirmiş." : "Hesap hâlâ açık (" + (user.is_private ? "gizli hesap" : "açık hesap") + ").",
      };
    }
    if (!answer.missing) {
      const byName = await ftCheckAccountStatus(username, isOwnProfile);
      return byName.status === "active" && byName.user?.id !== String(id)
        ? { status: "error", label: "Kontrol edilemedi", detail: "Kullanıcı adı artık başka bir hesaba ait." } : byName;
    }
    const unsure = { status: "error", label: "Kontrol edilemedi", detail: "Instagram anlaşılır bir yanıt vermedi. Daha sonra tekrar dene." };
    if (!(await profileQueryWorks())) return unsure;
    const page = await fetch("/" + encodeURIComponent(username) + "/", { credentials: "same-origin", headers: { Accept: "text/html" } }).catch(() => null);
    if (page?.status === 429) return { status: "rate_limited", label: "Hız sınırı", detail: "Biraz sonra tekrar dene." };
    const html = page?.ok ? await page.text().catch(() => "") : "";
    const owner = html.match(/"profile_id"\s*:\s*"(\d+)"/)?.[1];
    if (page?.status === 404 || ftIsErrorPage(html) || (owner && owner !== String(id))) {
      return {
        status: "gone",
        label: "Hesap kapalı",
        detail: "Instagram bu hesabı artık göstermiyor: dondurulmuş veya silinmiş. Seni engellediyse de böyle görünebilir.",
      };
    }
    return unsure;
  }

  /* ---------- Follow tracker: UI ---------- */

  const FT_CSS = [
    ":root{",
    "--ft-bg:#101114;--ft-surface:#161920;--ft-surface-alt:#11141a;--ft-surface-hover:#1c202a;--ft-surface-head:#13161c;",
    "--ft-border:#262b35;--ft-border-soft:#222630;--ft-border-strong:#3c4352;--ft-input-bg:#181b21;--ft-input-border:#2d323c;",
    "--ft-btn-bg:#1a1d24;--ft-btn-hover:#242933;--ft-text:#e5e7eb;--ft-strong:#ffffff;--ft-muted:#9ca3af;--ft-subtext:#cbd5e1;",
    "--ft-link:#8ab4f8;--ft-primary:#2563eb;--ft-primary-hover:#1d4ed8;--ft-active-bg:#192130;--ft-active-border:#60a5fa;",
    "--ft-chip-bg:#171a21;--ft-chip-hover:#222733;--ft-chip-border:#2c313c;--ft-chip-active-bg:rgba(59,130,246,.2);",
    "--ft-tab-hover:#1b1f27;--ft-badge-bg:rgba(255,255,255,.12);--ft-badge-active:rgba(255,255,255,.22);",
    "--ft-prog-track:#262b36;--ft-toast-bg:#1f2937;--ft-toast-border:#374151;--ft-toast-text:#ffffff;",
    "--ft-modal-bg:rgba(0,0,0,.68);--ft-selected-row:rgba(37,99,235,.12);",
    "--ft-crit-bg:rgba(255,77,109,.14);--ft-crit-border:rgba(255,77,109,.42);--ft-crit-text:#ff7b93;--ft-crit-banner:#ffd0da;",
    "--ft-dang-bg:rgba(255,90,95,.14);--ft-dang-border:rgba(255,90,95,.38);--ft-dang-text:#ff7b80;--ft-dang-banner:#ffd5d6;",
    "--ft-warn-bg:rgba(245,176,65,.14);--ft-warn-border:rgba(245,176,65,.38);--ft-warn-text:#fbbf24;--ft-warn-banner:#fde6b4;",
    "--ft-info-bg:rgba(96,165,250,.14);--ft-info-border:rgba(96,165,250,.35);--ft-info-text:#93c5fd;--ft-info-banner:#dbeafe;",
    "--ft-good-bg:rgba(52,211,153,.13);--ft-good-border:rgba(52,211,153,.35);--ft-good-text:#34d399;--ft-good-banner:#bbf7d0;",
    "--ft-mute-bg:rgba(156,163,175,.15);--ft-mute-text:#cbd5e1;",
    "--ft-btn-danger-text:#fca5a5;--ft-btn-danger-bg:rgba(248,113,113,.08);--ft-btn-danger-hover:rgba(248,113,113,.16);--ft-btn-danger-border:rgba(248,113,113,.32);",
    "}",
    ":root[data-ft-theme='light']{",
    "--ft-bg:#fafafa;--ft-surface:#ffffff;--ft-surface-alt:#f3f4f6;--ft-surface-hover:#f5f7fa;--ft-surface-head:#f4f5f7;",
    "--ft-border:#e2e5ea;--ft-border-soft:#e8ebef;--ft-border-strong:#cbd2dc;--ft-input-bg:#ffffff;--ft-input-border:#d1d5db;",
    "--ft-btn-bg:#ffffff;--ft-btn-hover:#f3f4f6;--ft-text:#1f2937;--ft-strong:#111827;--ft-muted:#5b6472;--ft-subtext:#374151;",
    "--ft-link:#0064e0;--ft-primary:#0095f6;--ft-primary-hover:#007bd1;--ft-active-bg:#eff6ff;--ft-active-border:#3b82f6;",
    "--ft-chip-bg:#ffffff;--ft-chip-hover:#f3f4f6;--ft-chip-border:#d5dae2;--ft-chip-active-bg:rgba(0,149,246,.14);",
    "--ft-tab-hover:#eceff4;--ft-badge-bg:rgba(17,24,39,.08);--ft-badge-active:rgba(255,255,255,.26);",
    "--ft-prog-track:#e5e7eb;--ft-toast-bg:#111827;--ft-toast-border:#1f2937;--ft-toast-text:#ffffff;",
    "--ft-modal-bg:rgba(15,23,42,.48);--ft-selected-row:rgba(0,149,246,.1);",
    "--ft-crit-bg:rgba(225,29,72,.1);--ft-crit-border:rgba(225,29,72,.35);--ft-crit-text:#be123c;--ft-crit-banner:#881337;",
    "--ft-dang-bg:rgba(220,38,38,.1);--ft-dang-border:rgba(220,38,38,.32);--ft-dang-text:#b91c1c;--ft-dang-banner:#7f1d1d;",
    "--ft-warn-bg:rgba(217,119,6,.11);--ft-warn-border:rgba(217,119,6,.35);--ft-warn-text:#b45309;--ft-warn-banner:#78350f;",
    "--ft-info-bg:rgba(37,99,235,.1);--ft-info-border:rgba(37,99,235,.3);--ft-info-text:#1d4ed8;--ft-info-banner:#1e3a8a;",
    "--ft-good-bg:rgba(5,150,105,.1);--ft-good-border:rgba(5,150,105,.32);--ft-good-text:#047857;--ft-good-banner:#065f46;",
    "--ft-mute-bg:rgba(100,116,139,.12);--ft-mute-text:#475569;",
    "--ft-btn-danger-text:#b91c1c;--ft-btn-danger-bg:rgba(220,38,38,.07);--ft-btn-danger-hover:rgba(220,38,38,.14);--ft-btn-danger-border:rgba(220,38,38,.28);",
    "}",
    "*{box-sizing:border-box}",
    /* Our pages have no doctype, where browsers give forms a margin and tables their own text. */
    "form{margin:0}table{font:inherit;color:inherit}",
    "body{margin:0;background:var(--ft-bg);color:var(--ft-text);font:14px/1.45 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif}",
    "a{color:var(--ft-link);text-decoration:none}",
    "a:hover{text-decoration:underline}",
    "main{max-width:1240px;margin:0 auto;padding:24px 24px 80px}",
    ".ft-top{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:14px;margin-bottom:20px}",
    ".ft-title-group{display:flex;flex-direction:column;gap:4px;min-width:0}",
    ".ft-crumb{font-size:13px;color:var(--ft-muted);display:inline-flex;align-items:center;gap:6px;cursor:pointer;width:max-content}",
    ".ft-crumb:hover{color:var(--ft-strong)}",
    "h1{margin:0;font-size:22px;font-weight:700;color:var(--ft-strong);display:flex;align-items:center;flex-wrap:wrap;gap:10px}",
    "h1 .ft-sub{font-size:14px;font-weight:400;color:var(--ft-muted)}",
    ".ft-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px}",
    ".ft-btn{appearance:none;border:1px solid var(--ft-border);background:var(--ft-btn-bg);color:var(--ft-text);border-radius:10px;padding:8px 14px;font:600 13px/1 inherit;cursor:pointer;display:inline-flex;align-items:center;gap:6px;transition:background .15s,border-color .15s,opacity .15s}",
    ".ft-btn:hover:not(:disabled){background:var(--ft-btn-hover);border-color:var(--ft-border-strong)}",
    ".ft-btn:disabled{opacity:.45;cursor:not-allowed}",
    ".ft-btn.primary{background:var(--ft-primary);border-color:var(--ft-primary);color:#fff}",
    ".ft-btn.primary:hover:not(:disabled){background:var(--ft-primary-hover);border-color:var(--ft-primary-hover)}",
    ".ft-btn.danger{color:var(--ft-btn-danger-text);border-color:var(--ft-btn-danger-border);background:var(--ft-btn-danger-bg)}",
    ".ft-btn.danger:hover:not(:disabled){background:var(--ft-btn-danger-hover)}",
    ".ft-btn.sm{padding:5px 10px;font-size:12px;border-radius:8px}",
    ".ft-input,.ft-select{background:var(--ft-input-bg);border:1px solid var(--ft-input-border);color:var(--ft-strong);border-radius:10px;padding:8px 12px;font:13px inherit;outline:none}",
    ".ft-input:focus,.ft-select:focus{border-color:var(--ft-active-border)}",
    ".ft-banner{border-radius:12px;padding:12px 16px;margin-bottom:12px;border:1px solid var(--ft-border);background:var(--ft-surface);display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px}",
    ".ft-banner.critical{background:var(--ft-crit-bg);border-color:var(--ft-crit-border);color:var(--ft-crit-banner)}",
    ".ft-banner.danger{background:var(--ft-dang-bg);border-color:var(--ft-dang-border);color:var(--ft-dang-banner)}",
    ".ft-banner.warn{background:var(--ft-warn-bg);border-color:var(--ft-warn-border);color:var(--ft-warn-banner)}",
    ".ft-banner.good{background:var(--ft-good-bg);border-color:var(--ft-good-border);color:var(--ft-good-banner)}",
    ".ft-banner.info{background:var(--ft-info-bg);border-color:var(--ft-info-border);color:var(--ft-info-banner)}",
    ".ft-banner-body{display:flex;flex-direction:column;gap:4px;min-width:0;flex:1}",
    ".ft-banner-title{font-weight:700;font-size:14px}",
    ".ft-banner-desc{font-size:12.5px;opacity:.92}",
    ".ft-banner-chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:4px}",
    ".ft-progress-bar{width:100%;height:7px;background:var(--ft-prog-track);border-radius:999px;overflow:hidden;margin-top:6px}",
    ".ft-progress-fill{height:100%;background:linear-gradient(90deg,#3b82f6,#60a5fa);border-radius:999px;transition:width .25s ease}",
    ".ft-compare{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:12px 14px;background:var(--ft-surface);border:1px solid var(--ft-border);border-radius:12px;margin-bottom:14px}",
    ".ft-compare label{font-size:12px;color:var(--ft-muted);font-weight:600}",
    ".ft-compare select{max-width:340px}",
    ".ft-compare .ft-arrow{color:var(--ft-muted);font-weight:700;padding:0 2px}",
    ".ft-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;margin-bottom:18px}",
    ".ft-kpi{background:var(--ft-surface);border:1px solid var(--ft-border);border-radius:12px;padding:14px 16px;cursor:pointer;transition:border-color .15s,background .15s}",
    ".ft-kpi:hover{background:var(--ft-surface-hover);border-color:var(--ft-border-strong)}",
    ".ft-kpi.active{border-color:var(--ft-active-border);background:var(--ft-active-bg)}",
    ".ft-kpi-label{font-size:12px;color:var(--ft-muted);font-weight:600;margin-bottom:6px}",
    ".ft-kpi-val{font-size:24px;font-weight:700;color:var(--ft-strong);display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}",
    ".ft-kpi-sub{font-size:12px;color:var(--ft-muted);margin-top:4px}",
    ".ft-delta{font-size:12px;font-weight:700;padding:2px 7px;border-radius:999px}",
    ".ft-delta.pos{background:var(--ft-good-bg);color:var(--ft-good-text)}",
    ".ft-delta.neg{background:var(--ft-dang-bg);color:var(--ft-dang-text)}",
    ".ft-delta.zero{background:var(--ft-mute-bg);color:var(--ft-muted)}",
    ".ft-tabs{display:flex;flex-wrap:wrap;gap:6px;border-bottom:1px solid var(--ft-border);padding-bottom:10px;margin-bottom:14px}",
    ".ft-tab{appearance:none;border:1px solid transparent;background:transparent;color:var(--ft-muted);border-radius:999px;padding:7px 13px;font:600 13px/1 inherit;cursor:pointer;display:inline-flex;align-items:center;gap:6px}",
    ".ft-tab:hover{color:var(--ft-strong);background:var(--ft-tab-hover)}",
    ".ft-tab.active{background:var(--ft-primary);color:#fff}",
    ".ft-tab .ft-badge-num{font-size:11px;padding:1px 6px;border-radius:999px;background:var(--ft-badge-bg)}",
    ".ft-tab.active .ft-badge-num{background:var(--ft-badge-active)}",
    ".ft-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:12px}",
    ".ft-toolbar .ft-search{flex:1;min-width:220px}",
    ".ft-chips{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-bottom:14px}",
    ".ft-chip-sep{width:1px;height:20px;background:var(--ft-border);margin:0 4px}",
    ".ft-chip{appearance:none;border:1px solid var(--ft-chip-border);background:var(--ft-chip-bg);color:var(--ft-subtext);border-radius:999px;padding:5px 11px;font:600 12px/1.2 inherit;cursor:pointer;display:inline-flex;align-items:center;gap:5px}",
    ".ft-chip:hover{background:var(--ft-chip-hover);color:var(--ft-strong)}",
    ".ft-chip.active{border-color:var(--ft-active-border);background:var(--ft-chip-active-bg);color:var(--ft-strong)}",
    ".ft-chip.critical{border-color:var(--ft-crit-border);color:var(--ft-crit-text)}",
    ".ft-chip.critical.active{background:var(--ft-crit-bg);color:var(--ft-strong)}",
    ".ft-chip.danger{border-color:var(--ft-dang-border);color:var(--ft-dang-text)}",
    ".ft-chip.danger.active{background:var(--ft-dang-bg);color:var(--ft-strong)}",
    ".ft-chip.warn{border-color:var(--ft-warn-border);color:var(--ft-warn-text)}",
    ".ft-chip.warn.active{background:var(--ft-warn-bg);color:var(--ft-strong)}",
    ".ft-chip.good{border-color:var(--ft-good-border);color:var(--ft-good-text)}",
    ".ft-chip.good.active{background:var(--ft-good-bg);color:var(--ft-strong)}",
    ".ft-chip.hide-toggle.active{border-color:var(--ft-warn-border);background:var(--ft-warn-bg);color:var(--ft-warn-text)}",
    ".ft-group-title{font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--ft-muted);margin:18px 0 8px;display:flex;align-items:center;gap:8px}",
    ".ft-list{display:flex;flex-direction:column;gap:6px}",
    ".ft-row{display:flex;align-items:center;gap:12px;padding:10px 12px;border-radius:11px;background:var(--ft-surface);border:1px solid var(--ft-border-soft);transition:background .12s,border-color .12s}",
    ".ft-row:hover{background:var(--ft-surface-hover);border-color:var(--ft-border-strong)}",
    ".ft-avatar{width:40px;height:40px;border-radius:50%;flex:none;display:grid;place-items:center;font-weight:700;font-size:14px;color:#fff;overflow:hidden;position:relative;user-select:none}",
    ".ft-avatar img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}",
    ".ft-user-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}",
    ".ft-user-top{display:flex;align-items:center;flex-wrap:wrap;gap:6px;min-width:0}",
    ".ft-uname{font-weight:700;color:var(--ft-strong);font-size:14px}",
    ".ft-fname{color:var(--ft-muted);font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:280px}",
    ".ft-user-meta{display:flex;flex-wrap:wrap;align-items:center;gap:6px;font-size:12px;color:var(--ft-muted)}",
    ".ft-tag{display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;font-size:11.5px;font-weight:600;white-space:nowrap}",
    ".ft-tag.critical{background:var(--ft-crit-bg);color:var(--ft-crit-text)}",
    ".ft-tag.danger{background:var(--ft-dang-bg);color:var(--ft-dang-text)}",
    ".ft-tag.warn{background:var(--ft-warn-bg);color:var(--ft-warn-text)}",
    ".ft-tag.info{background:var(--ft-info-bg);color:var(--ft-info-text)}",
    ".ft-tag.good{background:var(--ft-good-bg);color:var(--ft-good-text)}",
    ".ft-tag.muted{background:var(--ft-mute-bg);color:var(--ft-mute-text)}",
    ".ft-row-actions{display:flex;align-items:center;gap:6px;flex:none;flex-wrap:wrap;justify-content:flex-end}",
    ".ft-check-res{font-size:12px;padding:3px 9px;border-radius:8px;max-width:300px}",
    ".ft-check-res.active{background:var(--ft-good-bg);color:var(--ft-good-text)}",
    ".ft-check-res.missing{background:var(--ft-crit-bg);color:var(--ft-crit-text)}",
    ".ft-check-res.error{background:var(--ft-warn-bg);color:var(--ft-warn-text)}",
    ".ft-more{margin:16px auto 0;display:block}",
    ".ft-empty{padding:44px 18px;text-align:center;color:var(--ft-muted);background:var(--ft-surface);border:1px dashed var(--ft-border);border-radius:14px}",
    ".ft-empty h3{margin:0 0 8px;color:var(--ft-strong);font-size:17px}",
    ".ft-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:14px}",
    ".ft-card{background:var(--ft-surface);border:1px solid var(--ft-border);border-radius:14px;padding:16px;display:flex;flex-direction:column;gap:12px}",
    ".ft-card-head{display:flex;align-items:center;gap:12px}",
    ".ft-card-name{font-weight:700;font-size:15px;color:var(--ft-strong);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
    ".ft-card-meta{font-size:12px;color:var(--ft-muted);margin-top:2px}",
    ".ft-card-stats{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}",
    ".ft-stat-mini{background:var(--ft-surface-alt);border-radius:9px;padding:8px 10px}",
    ".ft-stat-mini .k{font-size:11px;color:var(--ft-muted)}",
    ".ft-stat-mini .v{font-size:15px;font-weight:700;color:var(--ft-strong);margin-top:2px}",
    ".ft-table-wrap{overflow-x:auto;border:1px solid var(--ft-border);border-radius:12px;background:var(--ft-surface)}",
    "table.ft-table{width:100%;border-collapse:collapse;font-size:13px}",
    ".ft-table th,.ft-table td{padding:10px 12px;border-bottom:1px solid var(--ft-border-soft);text-align:left;vertical-align:middle}",
    ".ft-table th{color:var(--ft-muted);font-size:12px;font-weight:600;background:var(--ft-surface-head);white-space:nowrap}",
    ".ft-table tr:last-child td{border-bottom:none}",
    ".ft-table tr.selected{background:var(--ft-selected-row)}",
    ".ft-modal-bg{position:fixed;inset:0;background:var(--ft-modal-bg);z-index:9999;display:grid;place-items:center;padding:18px}",
    ".ft-modal{width:min(640px,100%);max-height:85vh;background:var(--ft-surface);border:1px solid var(--ft-border);border-radius:16px;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 24px 70px rgba(0,0,0,.35)}",
    ".ft-modal-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:16px 18px;border-bottom:1px solid var(--ft-border)}",
    ".ft-modal-body{padding:16px 18px;overflow:auto;display:flex;flex-direction:column;gap:12px}",
    ".ft-modal-title{font-weight:700;font-size:16px;color:var(--ft-strong);display:flex;align-items:center;gap:8px;flex-wrap:wrap}",
    ".ft-modal-sub{font-size:12.5px;color:var(--ft-muted);margin-top:2px}",
    ".ft-tl-item{display:flex;gap:12px;padding:10px 12px;border-radius:10px;background:var(--ft-surface-alt);border:1px solid var(--ft-border-soft)}",
    ".ft-tl-date{font-size:12px;color:var(--ft-muted);white-space:nowrap;min-width:128px}",
    ".ft-tl-body{display:flex;flex-direction:column;gap:4px;min-width:0;flex:1}",
    ".ft-tl-desc{font-size:12.5px;color:var(--ft-subtext)}",
    ".ft-toast{position:fixed;left:50%;bottom:26px;transform:translateX(-50%);background:var(--ft-toast-bg);color:var(--ft-toast-text);border:1px solid var(--ft-toast-border);padding:10px 16px;border-radius:999px;font-size:13px;z-index:10000;box-shadow:0 10px 30px rgba(0,0,0,.35)}",
  ].join("");

  const FT_PAGE_LIMIT = 150;

  function ftFormatDateTime(ts) {
    if (!ts) return "-";
    try {
      return new Date(ts).toLocaleString("tr-TR", {
        day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
      });
    } catch (ignored) {
      return new Date(ts).toLocaleString("tr-TR");
    }
  }

  function ftFormatShortDate(ts) {
    if (!ts) return "-";
    try {
      return new Date(ts).toLocaleDateString("tr-TR", { day: "2-digit", month: "short", year: "numeric" });
    } catch (ignored) {
      return new Date(ts).toLocaleDateString("tr-TR");
    }
  }

  function ftFormatDelta(n) {
    if (n === null || n === undefined) return "";
    return n > 0 ? "+" + n : String(n);
  }

  function ftAvatarHue(seed) {
    let hash = 0;
    const text = String(seed || "u");
    for (let i = 0; i < text.length; i++) hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
    return Math.abs(hash) % 360;
  }

  function ftMakeAvatar(doc, id, username, sessionPic) {
    const box = doc.createElement("div");
    box.className = "ft-avatar";
    const hue = ftAvatarHue(id || username);
    box.style.background = "hsl(" + hue + ",48%,36%)";
    const initial = (username || id || "?").replace(/^@/, "").slice(0, 2).toUpperCase();
    box.textContent = initial;
    if (sessionPic) {
      const img = doc.createElement("img");
      img.loading = "lazy";
      img.decoding = "async";
      img.alt = "";
      img.src = sessionPic;
      img.addEventListener("error", () => img.remove());
      box.append(img);
    }
    return box;
  }

  function ftShowToast(doc, message) {
    const old = doc.querySelector(".ft-toast");
    if (old) old.remove();
    const note = doc.createElement("div");
    note.className = "ft-toast";
    note.textContent = message;
    doc.body.append(note);
    setTimeout(() => note.remove(), 3200);
  }

  function ftDownloadText(tab, content, filename, mime) {
    const blob = new Blob([content], { type: mime });
    saveBlob(tab, blob, filename);
  }

  function ftOpenBackupImport(doc, onDone) {
    const input = doc.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.style.display = "none";
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      input.remove();
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const result = await ftStore.importBackup(parsed);
        ftShowToast(doc, "Yedek y\u00fcklendi: " + result.snapshotsAdded + " yeni kay\u0131t eklendi" +
          (result.snapshotsSkipped ? " (" + result.snapshotsSkipped + " mevcut kay\u0131t atland\u0131)" : "") + ".");
        onDone?.();
      } catch (error) {
        ftShowToast(doc, error.message || "Yedek dosyas\u0131 okunamad\u0131.");
      }
    });
    doc.body.append(input);
    input.click();
  }

  function ftPrepareDocument(tab, title) {
    const doc = tab.document;
    doc.title = title;
    doc.body.removeAttribute("style");
    doc.body.textContent = "";
    const existing = doc.head.querySelector("style[data-ft]");
    if (existing) {
      existing.textContent = FT_CSS;
    } else {
      const style = doc.createElement("style");
      style.dataset.ft = "1";
      style.textContent = FT_CSS;
      doc.head.append(style);
    }
    ftApplyTheme(doc);
    const main = doc.createElement("main");
    doc.body.append(main);
    return { doc, main };
  }

  function ftBindThemeLiveSync(tab) {
    const sync = () => {
      const { mode, effective } = ftApplyTheme(tab.document);
      const btn = tab.document.querySelector("[data-ft-theme-btn]");
      if (btn) btn.textContent = ftThemeButtonLabel(mode, effective);
    };
    const onStorage = event => {
      if (event.key === FT_IG_THEME_KEY || event.key === FT_THEME_MODE_KEY) sync();
    };
    const onMsg = ({ data }) => {
      if (data?.type === "theme" || data?.type === "themeMode") sync();
    };
    let mq = null;
    try {
      mq = typeof tab.matchMedia === "function" ? tab.matchMedia("(prefers-color-scheme: dark)") : null;
      mq?.addEventListener?.("change", sync);
    } catch (ignored) {}
    tab.addEventListener("storage", onStorage);
    ftChannel?.addEventListener("message", onMsg);
    return () => {
      tab.removeEventListener("storage", onStorage);
      ftChannel?.removeEventListener("message", onMsg);
      mq?.removeEventListener?.("change", sync);
    };
  }

  function ftOpenUserModal(doc, { userId, user, snapshots, sessionPic, isOwnProfile }) {
    const existing = doc.querySelector(".ft-modal-bg");
    if (existing) existing.remove();
    const timeline = ftBuildUserTimeline(userId, snapshots, user);
    const uname = user?.u || String(userId);
    const fname = user?.n || "";

    const bg = doc.createElement("div");
    bg.className = "ft-modal-bg";
    const modal = doc.createElement("div");
    modal.className = "ft-modal";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-label", "@" + uname + " tarih\u00e7esi");

    const head = doc.createElement("div");
    head.className = "ft-modal-head";
    const titleWrap = doc.createElement("div");
    titleWrap.style.cssText = "display:flex;align-items:center;gap:12px;min-width:0";
    titleWrap.append(ftMakeAvatar(doc, userId, uname, sessionPic));
    const nameBox = doc.createElement("div");
    nameBox.style.cssText = "min-width:0";
    const titleLine = doc.createElement("div");
    titleLine.className = "ft-modal-title";
    const profileLink = doc.createElement("a");
    profileLink.href = "https://www.instagram.com/" + encodeURIComponent(uname) + "/";
    profileLink.target = "_blank";
    profileLink.rel = "noopener";
    profileLink.textContent = "@" + uname + " \u2197";
    const stateTag = doc.createElement("span");
    const stateTone = timeline.currentState === "M" ? "good" : timeline.currentState === "O" ? "danger" : timeline.currentState === "I" ? "info" : "muted";
    stateTag.className = "ft-tag " + stateTone;
    stateTag.textContent = FT_STATE_LABEL[timeline.currentState] || timeline.currentState;
    titleLine.append(profileLink, stateTag);
    const subLine = doc.createElement("div");
    subLine.className = "ft-modal-sub";
    subLine.textContent = (fname ? fname + " \u00b7 " : "") + "ID: " + userId;
    nameBox.append(titleLine, subLine);
    titleWrap.append(nameBox);

    const closeBtn = doc.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "ft-btn sm";
    closeBtn.textContent = "Kapat";
    head.append(titleWrap, closeBtn);

    const body = doc.createElement("div");
    body.className = "ft-modal-body";

    if (Array.isArray(user?.h) && user.h.length) {
      const oldNames = doc.createElement("div");
      oldNames.className = "ft-banner info";
      oldNames.style.marginBottom = "0";
      const oldBody = doc.createElement("div");
      oldBody.className = "ft-banner-body";
      const oldTitle = doc.createElement("div");
      oldTitle.className = "ft-banner-title";
      oldTitle.textContent = "Bilinen eski kullan\u0131c\u0131 adlar\u0131";
      const oldDesc = doc.createElement("div");
      oldDesc.className = "ft-banner-desc";
      oldDesc.textContent = user.h.map(([at, oldU]) => "@" + oldU + " (" + ftFormatShortDate(at) + ")").join(" \u2022 ");
      oldBody.append(oldTitle, oldDesc);
      oldNames.append(oldBody);
      body.append(oldNames);
    }

    const probeRow = doc.createElement("div");
    probeRow.style.cssText = "display:flex;align-items:center;gap:8px;flex-wrap:wrap";
    const probeBtn = doc.createElement("button");
    probeBtn.type = "button";
    probeBtn.className = "ft-btn sm";
    probeBtn.textContent = "Hesap durumunu kontrol et";
    const probeOut = doc.createElement("span");
    probeOut.className = "ft-modal-sub";
    probeBtn.addEventListener("click", async () => {
      probeBtn.disabled = true;
      probeBtn.textContent = "Kontrol ediliyor...";
      const res = await ftCheckAccountById(userId, uname, isOwnProfile);
      probeBtn.disabled = false;
      probeBtn.textContent = "Tekrar kontrol et";
      probeOut.className = "ft-check-res " + (res.status === "active" ? "active" : res.status === "missing" || res.status === "gone" ? "missing" : "error");
      probeOut.textContent = res.label + " \u2014 " + res.detail;
    });
    probeRow.append(probeBtn, probeOut);
    body.append(probeRow);

    const tlHeading = doc.createElement("div");
    tlHeading.className = "ft-group-title";
    tlHeading.style.marginTop = "4px";
    tlHeading.textContent = "Kay\u0131t Ge\u00e7mi\u015fi (" + timeline.events.length + " olay)";
    body.append(tlHeading);

    if (!timeline.events.length) {
      const empty = doc.createElement("div");
      empty.className = "ft-empty";
      empty.textContent = "Bu hesap i\u00e7in kay\u0131tl\u0131 bir olay bulunamad\u0131.";
      body.append(empty);
    } else {
      for (const event of [...timeline.events].reverse()) {
        const item = doc.createElement("div");
        item.className = "ft-tl-item";
        const dateEl = doc.createElement("div");
        dateEl.className = "ft-tl-date";
        dateEl.textContent = ftFormatDateTime(event.at);
        const evBody = doc.createElement("div");
        evBody.className = "ft-tl-body";
        const tag = doc.createElement("span");
        const desc = doc.createElement("div");
        desc.className = "ft-tl-desc";
        if (event.type === "username") {
          tag.className = "ft-tag info";
          tag.textContent = "Kullan\u0131c\u0131 ad\u0131 de\u011fi\u015fti";
          desc.textContent = "@" + event.from + " \u2192 @" + event.to;
        } else if (event.type === "initial") {
          tag.className = "ft-tag muted";
          tag.textContent = "\u0130lk g\u00f6r\u00fclme: " + (FT_STATE_LABEL[event.to] || event.to);
          desc.textContent = "Bu profilde ilk kez kaydedildi.";
        } else {
          tag.className = "ft-tag " + (event.meta?.tone || "muted");
          tag.textContent = event.meta?.label || (event.from + " \u2192 " + event.to);
          desc.textContent = event.meta?.detail || "";
        }
        evBody.append(tag, desc);
        item.append(dateEl, evBody);
        body.append(item);
      }
    }

    modal.append(head, body);
    bg.append(modal);

    const close = () => {
      bg.remove();
      doc.removeEventListener("keydown", onEsc, true);
    };
    const onEsc = event => {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
      }
    };
    closeBtn.addEventListener("click", close);
    bg.addEventListener("click", event => {
      if (event.target === bg) close();
    });
    doc.addEventListener("keydown", onEsc, true);
    doc.body.append(bg);
  }

  /* Navigates inside the same Follow Tracker tab (updating hash in userscript mode so browser
     Back/Forward works naturally). */
  function ftNavigateInTab(tab, ref) {
    if (AUTO_START && tab === window && onGalleryPath()) {
      const targetHash = "#instagram-downloader/follows" + (ref ? "/" + ref : "");
      if (location.hash !== targetHash) location.hash = targetHash;
      else showFollowTracker(tab, ref);
      return;
    }
    showFollowTracker(tab, ref);
  }

  async function ftRenderDashboard(tab) {
    const { doc, main } = ftPrepareDocument(tab, "Takip ve Takip\u00e7i Takibi");
    let disposed = false;
    const stopTheme = ftBindThemeLiveSync(tab);
    const onDashMsg = ({ data }) => {
      if (data?.type === "theme" || data?.type === "themeMode") return;
      if (!disposed) showFollowTracker(tab, null);
    };
    const dispose = () => {
      disposed = true;
      stopTheme();
      ftChannel?.removeEventListener("message", onDashMsg);
      tab.removeEventListener("beforeunload", dispose);
    };
    tab.__ftCleanup = dispose;
    ftChannel?.addEventListener("message", onDashMsg);
    tab.addEventListener("beforeunload", dispose);

    const profilesObj = await ftStore.getProfiles();
    if (disposed) return;
    const profiles = Object.values(profilesObj).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

    const top = doc.createElement("div");
    top.className = "ft-top";
    const titleGroup = doc.createElement("div");
    titleGroup.className = "ft-title-group";
    const h1 = doc.createElement("h1");
    h1.textContent = "Takip ve Takip\u00e7i Takibi";
    const sub = doc.createElement("span");
    sub.className = "ft-sub";
    sub.textContent = profiles.length ? profiles.length + " profil izleniyor" : "Hen\u00fcz izlenen profil yok";
    h1.append(sub);
    titleGroup.append(h1);

    const actions = doc.createElement("div");
    actions.className = "ft-actions";
    const form = doc.createElement("form");
    form.style.cssText = "display:flex;gap:6px;align-items:center";
    const input = doc.createElement("input");
    input.type = "text";
    input.className = "ft-input";
    input.placeholder = "@kullanici_adi";
    input.setAttribute("aria-label", "Kullan\u0131c\u0131 ad\u0131");
    const goBtn = doc.createElement("button");
    goBtn.type = "submit";
    goBtn.className = "ft-btn primary";
    goBtn.textContent = "Profili A\u00e7";
    form.append(input, goBtn);
    form.addEventListener("submit", event => {
      event.preventDefault();
      const uname = ftNormalizeUsernameInput(input.value);
      if (!/^[A-Za-z0-9._]+$/.test(uname)) {
        ftShowToast(doc, "Ge\u00e7erli bir Instagram kullan\u0131c\u0131 ad\u0131 gir.");
        return;
      }
      ftNavigateInTab(tab, uname);
    });

    const exportBtn = doc.createElement("button");
    exportBtn.type = "button";
    exportBtn.className = "ft-btn";
    exportBtn.textContent = "T\u00fcm Yedek (JSON)";
    exportBtn.disabled = !profiles.length;
    exportBtn.addEventListener("click", async () => {
      const backup = await ftStore.exportBackup(null);
      ftDownloadText(tab, JSON.stringify(backup, null, 2), "instagram-takip-yedek-" + fileStamp() + ".json", "application/json");
    });

    const importBtn = doc.createElement("button");
    importBtn.type = "button";
    importBtn.className = "ft-btn";
    importBtn.textContent = "Yedek Y\u00fckle";
    importBtn.addEventListener("click", () => ftOpenBackupImport(doc, () => ftRenderDashboard(tab)));

    const totalOldCount = profiles.reduce((sum, p) => sum + Math.max(0, (p.snapshotIds?.length || 0) - 1), 0);
    const pruneAllBtn = doc.createElement("button");
    pruneAllBtn.type = "button";
    pruneAllBtn.className = "ft-btn";
    pruneAllBtn.textContent = "Eski Kay\u0131tlar\u0131 Sil" + (totalOldCount ? " (" + totalOldCount + ")" : "");
    pruneAllBtn.disabled = totalOldCount === 0;
    pruneAllBtn.title = "Her profilde yaln\u0131zca en son kayd\u0131 b\u0131rak\u0131r, t\u00fcm eski kay\u0131tlar\u0131 siler";
    pruneAllBtn.addEventListener("click", async () => {
      if (!tab.confirm("T\u00fcm profillerdeki " + totalOldCount + " eski kay\u0131t silinsin mi? (Her profilin yalnızca en son kayd\u0131 korunur.)")) return;
      const res = await ftStore.pruneAllProfiles({ keepLast: 1 });
      ftShowToast(doc, res.deletedCount + " eski kay\u0131t silindi.");
      ftRenderDashboard(tab);
    });

    const clearAllBtn = doc.createElement("button");
    clearAllBtn.type = "button";
    clearAllBtn.className = "ft-btn danger";
    clearAllBtn.textContent = "T\u00fcm\u00fcn\u00fc Temizle";
    clearAllBtn.disabled = !profiles.length;
    clearAllBtn.title = "T\u00fcm profilleri ve t\u00fcm tarama kay\u0131tlar\u0131n\u0131 kal\u0131c\u0131 olarak siler";
    clearAllBtn.addEventListener("click", async () => {
      if (!tab.confirm("Kay\u0131tl\u0131 t\u00fcm profiller ve t\u00fcm takip ge\u00e7mi\u015fi kal\u0131c\u0131 olarak silinsin mi?")) return;
      await ftStore.clearAllData();
      ftShowToast(doc, "T\u00fcm takip kay\u0131tlar\u0131 temizlendi.");
      ftRenderDashboard(tab);
    });

    actions.append(form, exportBtn, importBtn, pruneAllBtn, clearAllBtn, ftMakeThemeButton(doc));
    top.append(titleGroup, actions);
    main.append(top);

    if (!profiles.length) {
      const empty = doc.createElement("div");
      empty.className = "ft-empty";
      const h3 = doc.createElement("h3");
      h3.textContent = "Takibe ba\u015flamak i\u00e7in bir profil a\u00e7";
      const p = doc.createElement("p");
      p.textContent = "Yukar\u0131ya bir kullan\u0131c\u0131 ad\u0131 yazabilir veya Instagram'da herhangi bir profildeki takip/takip\u00e7i say\u0131lar\u0131n\u0131n yan\u0131ndaki Takip Takibi butonuna t\u0131klayabilirsin.";
      empty.append(h3, p);
      main.append(empty);
      return;
    }

    const grid = doc.createElement("div");
    grid.className = "ft-cards";
    for (const profile of profiles) {
      const card = doc.createElement("div");
      card.className = "ft-card";
      const head = doc.createElement("div");
      head.className = "ft-card-head";
      head.append(ftMakeAvatar(doc, profile.id, profile.username, null));
      const info = doc.createElement("div");
      info.style.cssText = "min-width:0;flex:1";
      const nameRow = doc.createElement("div");
      nameRow.className = "ft-card-name";
      nameRow.textContent = "@" + profile.username + (profile.fullName ? " (" + profile.fullName + ")" : "");
      const metaRow = doc.createElement("div");
      metaRow.className = "ft-card-meta";
      const count = profile.snapshotIds?.length || 0;
      metaRow.textContent = count + " kay\u0131t \u00b7 Son: " + ftFormatDateTime(profile.lastSummary?.at || profile.updatedAt);
      info.append(nameRow, metaRow);
      head.append(info);
      card.append(head);

      const s = profile.lastSummary;
      if (s) {
        const stats = doc.createElement("div");
        stats.className = "ft-card-stats";
        const items = [
          ["Takip\u00e7i", s.followers + (s.deltaFollowers ? " (" + ftFormatDelta(s.deltaFollowers) + ")" : "")],
          ["Takip", s.following + (s.deltaFollowing ? " (" + ftFormatDelta(s.deltaFollowing) + ")" : "")],
          ["Kar\u015f\u0131l\u0131kl\u0131", String(s.mutual)],
          ["Geri etmeyen", String(s.notFollowingBack)],
          ["Profil etmiyor", String(s.notFollowedBack)],
          ["Durum", s.complete ? "Tam" : "Eksik"],
        ];
        for (const [k, v] of items) {
          const box = doc.createElement("div");
          box.className = "ft-stat-mini";
          const kl = doc.createElement("div");
          kl.className = "k";
          kl.textContent = k;
          const vl = doc.createElement("div");
          vl.className = "v";
          vl.textContent = v;
          box.append(kl, vl);
          stats.append(box);
        }
        card.append(stats);

        if (s.mutualBreaks > 0 || s.newNotFollowingBack > 0 || !s.complete) {
          const alerts = doc.createElement("div");
          alerts.style.cssText = "display:flex;flex-wrap:wrap;gap:6px";
          if (s.mutualBreaks > 0) {
            const b = doc.createElement("span");
            b.className = "ft-tag critical";
            b.textContent = "\u00c7ift y\u00f6nl\u00fc kopma: " + s.mutualBreaks;
            alerts.append(b);
          }
          if (s.newNotFollowingBack > 0) {
            const b = doc.createElement("span");
            b.className = "ft-tag danger";
            b.textContent = "Yeni geri etmeyen: " + s.newNotFollowingBack;
            alerts.append(b);
          }
          if (!s.complete) {
            const b = doc.createElement("span");
            b.className = "ft-tag warn";
            b.textContent = "Son tarama eksik/k\u0131s\u0131tl\u0131";
            alerts.append(b);
          }
          card.append(alerts);
        }
      }

      const foot = doc.createElement("div");
      foot.style.cssText = "display:flex;align-items:center;gap:8px;margin-top:auto";
      const openBtn = doc.createElement("button");
      openBtn.type = "button";
      openBtn.className = "ft-btn primary sm";
      openBtn.textContent = "A\u00e7";
      openBtn.addEventListener("click", () => ftNavigateInTab(tab, "id:" + profile.id));
      const extLink = doc.createElement("a");
      extLink.href = "https://www.instagram.com/" + encodeURIComponent(profile.username) + "/";
      extLink.target = "_blank";
      extLink.rel = "noopener";
      extLink.className = "ft-btn sm";
      extLink.textContent = "Profil \u2197";
      foot.append(openBtn, extLink);

      const oldCount = Math.max(0, (profile.snapshotIds?.length || 0) - 1);
      if (oldCount > 0) {
        const pruneBtn = doc.createElement("button");
        pruneBtn.type = "button";
        pruneBtn.className = "ft-btn sm";
        pruneBtn.textContent = "Eskileri sil (" + oldCount + ")";
        pruneBtn.title = "Son kay\u0131t hari\u00e7 bu profilin eski kay\u0131tlar\u0131n\u0131 sil";
        pruneBtn.addEventListener("click", async () => {
          if (!tab.confirm("@" + profile.username + " i\u00e7in son kay\u0131t hari\u00e7 " + oldCount + " eski kay\u0131t silinsin mi?")) return;
          const res = await ftStore.pruneOldSnapshots(profile.id, { keepLast: 1 });
          ftShowToast(doc, res.deletedCount + " eski kay\u0131t silindi.");
          ftRenderDashboard(tab);
        });
        foot.append(pruneBtn);
      }

      const delBtn = doc.createElement("button");
      delBtn.type = "button";
      delBtn.className = "ft-btn danger sm";
      delBtn.style.marginLeft = "auto";
      delBtn.textContent = "Sil";
      delBtn.addEventListener("click", async () => {
        if (!tab.confirm("@" + profile.username + " profilinin t\u00fcm takip kay\u0131tlar\u0131 silinsin mi?")) return;
        await ftStore.deleteProfile(profile.id);
        ftRenderDashboard(tab);
      });
      foot.append(delBtn);
      card.append(foot);
      grid.append(card);
    }
    main.append(grid);
  }

  async function ftRenderProfile(tab, targetRef) {
    const state = {
      profile: null,
      username: "",
      snapshots: [],
      users: {},
      sessionPics: new Map(),
      baseSnapId: null,
      targetSnapId: null,
      activeTab: "changes",
      changeFilter: "all",
      listFilter: "all",
      hideVerified: false,
      hidePrivate: false,
      hideLarge: false,
      speed: ftGetSpeedMode().key,
      sortBy: "newFirst",
      search: "",
      shownLimit: FT_PAGE_LIMIT,
      scanning: false,
      scanTitle: "",
      percent: 0,
      controller: null,
      scanProgress: null,
      resumeContext: null,
      pendingLargeConfirm: null,
      lastError: null,
      selectedSnapIds: new Set(),
      pruneRule: "keep1",
      accountChecks: new Map(),
      disposed: false,
    };

    const resolveTarget = async () => {
      const profiles = await ftStore.getProfiles();
      if (targetRef.startsWith("id:")) {
        const pid = targetRef.slice(3);
        state.profile = profiles[pid] || null;
        state.username = state.profile?.username || pid;
      } else {
        state.username = targetRef.replace(/^@+/, "");
        state.profile = await ftStore.findProfileByUsername(state.username);
      }
      if (state.profile) {
        state.username = state.profile.username || state.username;
        state.users = await ftStore.getUsers(state.profile.id);
        state.snapshots = await ftStore.getAllSnapshots(state.profile.id);
      } else {
        state.users = {};
        state.snapshots = [];
      }
      syncDefaultSelection();
    };

    const syncDefaultSelection = () => {
      if (!state.snapshots.length) {
        state.baseSnapId = null;
        state.targetSnapId = null;
        return;
      }
      if (!state.targetSnapId || !state.snapshots.some(s => s.id === state.targetSnapId)) {
        state.targetSnapId = state.snapshots[state.snapshots.length - 1].id;
      }
      const targetIdx = state.snapshots.findIndex(s => s.id === state.targetSnapId);
      if (state.baseSnapId !== "" && (!state.baseSnapId || !state.snapshots.some(s => s.id === state.baseSnapId) ||
        state.snapshots.findIndex(s => s.id === state.baseSnapId) >= targetIdx)) {
        const prev = ftFindPreviousComplete(state.snapshots, targetIdx);
        state.baseSnapId = prev ? prev.id : "";
      }
      if (state.snapshots.length === 1 && state.activeTab === "changes") {
        state.activeTab = "notFollowingBack";
      }
    };

    await resolveTarget();
    const { doc, main } = ftPrepareDocument(tab, "@" + state.username + " \u00b7 Takip Takibi");

    const stopTheme = ftBindThemeLiveSync(tab);
    const onChannelMsg = async ({ data }) => {
      if (state.disposed || state.scanning || data?.type === "theme" || data?.type === "themeMode") return;
      if (data?.type === "deleted" && state.profile && data.profileId === state.profile.id) {
        ftNavigateInTab(tab, null);
        return;
      }
      if (data?.type === "cleared" || data?.type === "imported" || (state.profile && data?.profileId === state.profile.id)) {
        await resolveTarget();
        render();
      }
    };
    const onBeforeUnload = event => {
      if (!state.scanning) return;
      const msg = "Tarama devam ediyor; sayfadan ayr\u0131l\u0131rsan tarama kesilir.";
      event.preventDefault();
      event.returnValue = msg;
      return msg;
    };
    const dispose = () => {
      state.disposed = true;
      stopTheme();
      state.controller?.cancel();
      ftChannel?.removeEventListener("message", onChannelMsg);
      tab.removeEventListener("beforeunload", onBeforeUnload);
      tab.removeEventListener("pagehide", dispose);
    };
    tab.__ftCleanup = dispose;
    ftChannel?.addEventListener("message", onChannelMsg);
    tab.addEventListener("beforeunload", onBeforeUnload);
    tab.addEventListener("pagehide", dispose);

    const getSelection = () => {
      const targetIdx = state.snapshots.findIndex(s => s.id === state.targetSnapId);
      const targetSnap = targetIdx >= 0 ? state.snapshots[targetIdx] : null;
      const baseSnap = state.baseSnapId ? (state.snapshots.find(s => s.id === state.baseSnapId) || null) : null;
      const validBase = baseSnap && targetSnap && baseSnap.at < targetSnap.at ? baseSnap : null;
      const diff = targetSnap ? ftComputeDiff(validBase, targetSnap, state.snapshots) : null;
      const upToTarget = targetIdx >= 0 ? state.snapshots.slice(0, targetIdx + 1) : [];
      return { targetIdx, targetSnap, baseSnap: validBase, diff, upToTarget };
    };

    const runScan = async (useResume = false, skipLargeWarn = false) => {
      if (state.scanning) return;
      state.pendingLargeConfirm = null;
      state.lastError = null;
      state.scanning = true;
      state.scanTitle = "Tarama devam ediyor...";
      state.percent = 0;
      state.scanProgress = { phase: "meta", fetched: 0, expected: null, page: 0, message: "Profil bilgisi al\u0131n\u0131yor..." };
      render();

      let checkLost = false;
      let resumeCtx = useResume ? state.resumeContext : null;
      try {
        if (!resumeCtx && !skipLargeWarn) {
          const meta = await ftFetchProfileMeta(state.username, state.profile?.id || null);
          if (!meta.canAccess) {
            throw new Error("Bu hesap gizli ve takip etmiyorsun; takip\u00e7i/takip listesi al\u0131namaz.");
          }
          const totalExpected = (meta.reportedFollowers || 0) + (meta.reportedFollowing || 0);
          const speedCfg = FT_SPEED_MODES[state.speed] || ftGetSpeedMode();
          if (totalExpected >= FT_LARGE_ACCOUNT_THRESHOLD) {
            state.scanning = false;
            state.scanProgress = null;
            /* Other people's lists need about five more readings, within the page budget. */
            const estimate = (reported, perPage) => {
              const pages = Math.ceil((reported || 0) / perPage);
              return meta.isOwn ? pages : Math.max(pages, Math.min(pages * 6, FT_READING_PAGE_BUDGET));
            };
            const estPages = estimate(meta.reportedFollowers, FT_FOLLOWERS_PER_PAGE) + estimate(meta.reportedFollowing, FT_PAGE_SIZE);
            state.pendingLargeConfirm = {
              meta,
              totalExpected,
              estPages,
              estMinutes: Math.max(1, Math.round((estPages * speedCfg.estSecPerPage) / 60)),
            };
            render();
            return;
          }
          resumeCtx = {
            meta,
            followers: { usersMap: new Map(), nextMaxId: null, page: 0, seenCursors: new Set(), emptyPages: 0, pageLimitHit: false, done: false },
            following: { usersMap: new Map(), nextMaxId: null, page: 0, seenCursors: new Set(), emptyPages: 0, pageLimitHit: false, done: false },
          };
        }

        const controller = ftCreateScanController(tab, info => {
          state.scanProgress = info;
          updateProgressBarOnly();
        }, { speed: state.speed });
        state.controller = controller;
        render();

        const result = await ftScanProfile(state.username, controller, resumeCtx, state.profile?.id || null);
        const saved = await ftStore.saveScanResult({
          meta: result.meta,
          followersUsers: result.followersUsers,
          followingUsers: result.followingUsers,
          quality: result.quality,
          at: Date.now(),
        });
        state.profile = saved.profile;
        state.username = saved.profile.username;
        state.users = saved.userDict;
        state.snapshots = saved.snapshots;
        for (const [uid, pic] of result.sessionPics) state.sessionPics.set(uid, pic);
        state.resumeContext = null;
        state.targetSnapId = saved.snap.id;
        const newIdx = state.snapshots.length - 1;
        const prevComplete = ftFindPreviousComplete(state.snapshots, newIdx);
        state.baseSnapId = prevComplete ? prevComplete.id : "";
        state.activeTab = prevComplete ? "changes" : "notFollowingBack";
        state.changeFilter = "all";
        state.listFilter = "all";
        state.shownLimit = FT_PAGE_LIMIT;
        doc.title = "@" + state.username + " \u00b7 Takip Takibi";
        const fixNote = result.verifiedFixes ? ", " + result.verifiedFixes + " eksik ili\u015fki do\u011fruland\u0131" : "";
        /* After an incomplete scan many accounts only seem to have left. */
        checkLost = result.quality.allComplete;
        ftShowToast(doc, "Tarama tamamland\u0131 ve kaydedildi (" + result.followersUsers.length + " takip\u00e7i, " + result.followingUsers.length + " takip" + fixNote + ").");
      } catch (error) {
        if (error.resumeContext) state.resumeContext = error.resumeContext;
        state.lastError = error.message || "Tarama tamamlanamad\u0131.";
        ftShowToast(doc, state.lastError);
      } finally {
        state.scanning = false;
        state.controller = null;
        state.scanProgress = null;
        render();
      }
      if (checkLost) await runStatusChecks(FT_AUTO_STATUS_CHECKS);
    };

    /* Accounts that left both lists between the two records shown and haven't been checked yet. */
    const uncheckedLost = ({ diff }) => !diff || diff.isBaseline ? []
      : diff.transitions.filter(tr => tr.to === "N" && !state.users[tr.id]?.s).map(tr => tr.id);
    const closedLost = diff => diff.transitions.filter(tr => tr.to === "N" && state.users[tr.id]?.s === "gone");

    /* Looks up whether the accounts that left were deactivated or deleted. */
    const runStatusChecks = async (limit = Infinity) => {
      if (state.scanning || state.disposed || !state.profile) return;
      const ids = uncheckedLost(getSelection()).slice(0, limit);
      if (!ids.length) return;
      const profileId = state.profile.id;
      state.scanning = true;
      state.scanTitle = "Listeden çıkan hesaplar kontrol ediliyor...";
      state.percent = 0;
      state.scanProgress = { phase: "status", fetched: 0, expected: ids.length, message: "Hazırlanıyor..." };
      const controller = state.controller = ftCreateScanController(tab, info => {
        state.scanProgress = info;
        updateProgressBarOnly();
      }, { speed: state.speed, delayRange: FT_COUNT_DELAYS[state.speed] });
      render();
      let closed = 0;
      try {
        for (const [index, id] of ids.entries()) {
          const progress = { phase: "status", fetched: index, expected: ids.length };
          controller.assertSameAccount();
          await controller.waitIfPaused(progress);
          const username = userDisplay(id).u;
          controller.notify({ ...progress, message: "Hesap açık mı: " + (index + 1) + " / " + ids.length + " (@" + username + ")" });
          const result = await ftCheckAccountById(id, username, isOwnProfile());
          if (result.status === "rate_limited") throw new Error("Instagram hız sınırına takıldı; kalan hesapları daha sonra kontrol edebilirsin.");
          state.accountChecks.set(id, result);
          if (result.status === "gone" || result.status === "active") state.users = await ftStore.saveAccountStatus(profileId, id, result.status);
          if (result.status === "gone") closed++;
          if (index + 1 < ids.length) {
            const [minDelay, maxDelay] = controller.delayRange;
            await controller.sleep(minDelay + Math.random() * (maxDelay - minDelay), { ...progress, fetched: index + 1 });
          }
        }
        ftShowToast(doc, closed ? closed + " hesap kapanmış (dondurulmuş veya silinmiş)." : "Kontrol edilenler arasında kapandığı doğrulanan hesap yok.");
      } catch (error) {
        if (!state.disposed) ftShowToast(doc, controller.cancelled ? "Hesap kontrolü durduruldu." : error.message);
      } finally {
        state.scanning = false;
        state.controller = null;
        state.scanProgress = null;
        if (!state.disposed) render();
      }
    };

    const runFollowerCounts = async () => {
      if (state.scanning || !state.profile) return;
      const targets = idsWithoutCount(getSelection()).map(id => ({ id, username: userDisplay(id).u }));
      if (!targets.length) return;
      const profileId = state.profile.id;
      state.lastError = null;
      state.scanning = true;
      state.scanTitle = "Takip\u00e7i say\u0131lar\u0131 al\u0131n\u0131yor...";
      state.percent = 0;
      state.scanProgress = { phase: "counts", fetched: 0, expected: targets.length, page: 0, message: "Haz\u0131rlan\u0131yor..." };
      const controller = state.controller = ftCreateScanController(tab, info => {
        state.scanProgress = info;
        updateProgressBarOnly();
      }, { speed: state.speed, delayRange: FT_COUNT_DELAYS[state.speed] });
      render();
      try {
        const { done, unreadable } = await ftLookUpFollowerCounts(targets, controller, async results => {
          state.users = await ftStore.saveFollowerCounts(profileId, results);
        });
        ftShowToast(doc, (done - unreadable) + " hesab\u0131n takip\u00e7i say\u0131s\u0131 kontrol edildi" + (unreadable ? ", " + unreadable + " hesab\u0131nki okunamad\u0131." : "."));
      } catch (error) {
        if (controller.cancelled) {
          ftShowToast(doc, "Durduruldu; al\u0131nan say\u0131lar kaydedildi.");
        } else {
          state.lastError = error.message || "Takip\u00e7i say\u0131lar\u0131 al\u0131namad\u0131.";
          ftShowToast(doc, state.lastError);
        }
      } finally {
        state.scanning = false;
        state.controller = null;
        state.scanProgress = null;
        if (!state.disposed) render();
      }
    };

    const updateProgressBarOnly = () => {
      const msgEl = doc.querySelector("[data-ft-prog-msg]");
      const fillEl = doc.querySelector("[data-ft-prog-fill]");
      const pauseBtn = doc.querySelector("[data-ft-pause]");
      if (!msgEl || !state.scanProgress) return;
      msgEl.textContent = state.scanProgress.message || "\u0130\u015fleniyor...";
      if (fillEl) {
        /* Never backwards: Instagram's own totals are only approximate. */
        state.percent = Math.max(state.percent, state.scanProgress.percent || 0);
        fillEl.style.width = state.percent + "%";
        const titleEl = doc.querySelector("[data-ft-prog-title]");
        if (titleEl) titleEl.textContent = state.scanTitle + " %" + state.percent;
      }
      if (pauseBtn && state.controller) {
        pauseBtn.textContent = state.controller.paused ? "Devam Et" : "Duraklat";
      }
    };

    const userDisplay = id => {
      const rec = state.users[id];
      return {
        id,
        u: rec?.u || String(id),
        n: rec?.n || "",
        p: !!rec?.p,
        v: !!rec?.v,
        f: typeof rec?.f === "number" ? rec.f : null,
        s: rec?.s || null,
        sa: rec?.sa || 0,
        h: Array.isArray(rec?.h) ? rec.h : [],
      };
    };

    const matchesSearch = (id, extraText = "") => {
      const q = state.search.trim().toLowerCase();
      if (!q) return true;
      const u = userDisplay(id);
      const hay = (u.u + " " + u.n + " " + u.id + " " + u.h.map(x => x[1]).join(" ") + " " + extraText).toLowerCase();
      return q.split(/\s+/).every(word => hay.includes(word));
    };

    const isOwnProfile = () => {
      const vid = ftViewerId();
      return !!vid && !!state.profile && state.profile.id === vid;
    };

    const buildUserRow = ({ id, badges = [], subtitle = "", canCheck = false }) => {
      const u = userDisplay(id);
      const row = doc.createElement("div");
      row.className = "ft-row";
      row.append(ftMakeAvatar(doc, id, u.u, state.sessionPics.get(id)));

      const body = doc.createElement("div");
      body.className = "ft-user-main";
      const top = doc.createElement("div");
      top.className = "ft-user-top";
      const link = doc.createElement("a");
      link.className = "ft-uname";
      link.href = "https://www.instagram.com/" + encodeURIComponent(u.u) + "/";
      link.target = "_blank";
      link.rel = "noopener";
      link.textContent = "@" + u.u;
      top.append(link);
      if (u.n) {
        const fn = doc.createElement("span");
        fn.className = "ft-fname";
        fn.textContent = u.n;
        fn.title = u.n;
        top.append(fn);
      }
      if (u.v) {
        const vb = doc.createElement("span");
        vb.className = "ft-tag info";
        vb.textContent = "Onayl\u0131";
        top.append(vb);
      }
      if (u.p) {
        const pb = doc.createElement("span");
        pb.className = "ft-tag muted";
        pb.textContent = "Gizli";
        top.append(pb);
      }
      if (u.f !== null) {
        const fb = doc.createElement("span");
        fb.className = "ft-tag muted";
        fb.textContent = u.f.toLocaleString("tr-TR") + " takip\u00e7i";
        top.append(fb);
      }
      if (u.s === "gone") {
        const closed = doc.createElement("span");
        closed.className = "ft-tag critical";
        closed.textContent = "Hesap kapalı (dondurulmuş veya silinmiş)";
        closed.title = "Kontrol: " + ftFormatDateTime(u.sa) + ". Instagram hangisi olduğunu bildirmez; seni engelleyen bir hesap da böyle görünebilir.";
        top.append(closed);
      }
      for (const b of badges) {
        const tag = doc.createElement("span");
        tag.className = "ft-tag " + (b.tone || "muted");
        tag.textContent = b.text;
        if (b.title) tag.title = b.title;
        top.append(tag);
      }
      body.append(top);

      if (subtitle || u.h.length) {
        const meta = doc.createElement("div");
        meta.className = "ft-user-meta";
        const parts = [];
        if (subtitle) parts.push(subtitle);
        if (u.h.length) parts.push("Eski ad: @" + u.h[u.h.length - 1][1]);
        meta.textContent = parts.join(" \u00b7 ");
        body.append(meta);
      }
      row.append(body);

      const act = doc.createElement("div");
      act.className = "ft-row-actions";

      if (canCheck) {
        const cached = u.s === "gone" ? null : state.accountChecks.get(id) ||
          (u.s === "active" ? { status: "active", label: "Hesap aktif", detail: "Kontrol: " + ftFormatDateTime(u.sa) } : null);
        if (cached) {
          const res = doc.createElement("span");
          res.className = "ft-check-res " + (cached.status === "active" ? "active" : cached.status === "missing" ? "missing" : "error");
          res.textContent = cached.label;
          res.title = cached.detail;
          act.append(res);
        } else {
          const checkBtn = doc.createElement("button");
          checkBtn.type = "button";
          checkBtn.className = "ft-btn sm";
          checkBtn.title = "Bu hesab\u0131n aktif mi yoksa dondurulmu\u015f/silinmi\u015f/engellemi\u015f mi oldu\u011funu tek istekle kontrol et";
          checkBtn.textContent = u.s === "gone" ? "Tekrar kontrol et" : "Durumu kontrol et";
          checkBtn.addEventListener("click", async () => {
            checkBtn.disabled = true;
            checkBtn.textContent = "Kontrol...";
            const result = await ftCheckAccountById(id, u.u, isOwnProfile());
            state.accountChecks.set(id, result);
            if (result.status === "gone" || result.status === "active") {
              state.users = await ftStore.saveAccountStatus(state.profile.id, id, result.status);
            }
            render();
          });
          act.append(checkBtn);
        }
      }

      const histBtn = doc.createElement("button");
      histBtn.type = "button";
      histBtn.className = "ft-btn sm";
      histBtn.textContent = "Ge\u00e7mi\u015f";
      histBtn.addEventListener("click", () => ftOpenUserModal(doc, {
        userId: id,
        user: state.users[id],
        snapshots: state.snapshots,
        sessionPic: state.sessionPics.get(id),
        isOwnProfile: isOwnProfile(),
      }));
      act.append(histBtn);
      row.append(act);
      return row;
    };

    const passesHideFilters = id => {
      if (!state.hideVerified && !state.hidePrivate && !state.hideLarge) return true;
      const u = userDisplay(id);
      if (state.hideVerified && u.v) return false;
      if (state.hidePrivate && u.p) return false;
      if (state.hideLarge && u.f !== null && u.f >= FT_LARGE_FOLLOWERS) return false;
      return true;
    };

    /* The accounts in the list now showing whose follower count isn't known (or is old). */
    const idsWithoutCount = ({ diff, upToTarget }) => {
      if (!diff || state.activeTab === "history") return [];
      let ids = [];
      if (state.activeTab !== "changes") {
        ids = getFilteredStateList(diff, upToTarget).map(item => item.id);
      } else {
        if (state.changeFilter !== "usernames") ids = getFilteredTransitions(diff).map(tr => tr.id);
        if (state.changeFilter === "usernames" || state.changeFilter === "all") {
          ids.push(...diff.usernameChanges.filter(c => passesHideFilters(c.id) && matchesSearch(c.id, c.from + " " + c.to)).map(c => c.id));
        }
      }
      return [...new Set(ids)].filter(id => ftNeedsFollowerCount(state.users[id]));
    };

    const collectCurrentCsv = (sel) => {
      const { diff, upToTarget } = sel;
      if (!diff) return null;
      if (state.activeTab === "changes") {
        const items = getFilteredTransitions(diff);
        if (state.changeFilter === "usernames") {
          const rows = diff.usernameChanges.filter(c => passesHideFilters(c.id) && matchesSearch(c.id, c.from + " " + c.to)).map(c => [
            c.id, c.from, c.to, userDisplay(c.id).n,
          ]);
          return { name: "kullanici-adi-degisiklikleri", headers: ["ID", "Eski Kullan\u0131c\u0131 Ad\u0131", "Yeni Kullan\u0131c\u0131 Ad\u0131", "Ad"], rows };
        }
        const rows = items.map(tr => {
          const u = userDisplay(tr.id);
          return [tr.id, u.u, u.n, tr.key, tr.meta.label, tr.reappeared ? "Geri d\u00f6nd\u00fc" : "", "https://www.instagram.com/" + u.u + "/"];
        });
        return { name: "degisimler-" + state.changeFilter, headers: ["ID", "Kullan\u0131c\u0131 Ad\u0131", "Ad", "Ge\u00e7i\u015f", "A\u00e7\u0131klama", "Not", "Profil"], rows };
      }
      if (state.activeTab === "history") {
        const rows = [...state.snapshots].reverse().map(snap => {
          const sets = snap._sets || (snap._sets = ftComputeSnapshotSets(snap));
          return [ftFormatDateTime(snap.at), sets.followers.length, sets.following.length, sets.notFollowingBack.length, sets.notFollowedBack.length, sets.mutual.length, snap.complete?.followers !== false && snap.complete?.following !== false ? "Tam" : "Eksik", snap.note || ""];
        });
        return { name: "kayit-gecmisi", headers: ["Tarih", "Takip\u00e7i", "Takip", "Geri Etmeyen", "Profil Etmiyor", "Kar\u015f\u0131l\u0131kl\u0131", "Durum", "Not"], rows };
      }
      const listIds = getFilteredStateList(diff, upToTarget);
      const rows = listIds.map(item => {
        const u = userDisplay(item.id);
        return [item.id, u.u, u.n, item.streak ? item.streak.scans + " tarama (" + ftFormatShortDate(item.streak.sinceAt) + ")" : "", item.transition ? item.transition.meta.label : "", "https://www.instagram.com/" + u.u + "/"];
      });
      return { name: state.activeTab, headers: ["ID", "Kullan\u0131c\u0131 Ad\u0131", "Ad", "S\u00fcre", "Son Ge\u00e7i\u015f", "Profil"], rows };
    };

    const collectCurrentUsernames = (sel) => {
      const { diff, upToTarget } = sel;
      if (!diff || state.activeTab === "history") return [];
      if (state.activeTab === "changes") {
        if (state.changeFilter === "usernames") {
          return diff.usernameChanges
            .filter(c => passesHideFilters(c.id) && matchesSearch(c.id, c.from + " " + c.to))
            .map(c => c.to);
        }
        return getFilteredTransitions(diff).map(tr => userDisplay(tr.id).u);
      }
      return getFilteredStateList(diff, upToTarget).map(item => item.user.u);
    };

    const getFilteredTransitions = diff => {
      if (!diff || diff.isBaseline) return [];
      const f = state.changeFilter;
      let pool = diff.transitions;
      if (f === "mutualBreaks") pool = diff.mutualBreaks;
      else if (f === "newO") pool = diff.newNotFollowingBack;
      else if (f === "M->O") pool = diff.byKey["M->O"];
      else if (f === "N->O") pool = diff.byKey["N->O"];
      else if (f === "M->I") pool = diff.byKey["M->I"];
      else if (f === "followersLost") pool = diff.followersLost;
      else if (f === "followersGained") pool = diff.followersGained;
      else if (f === "followingLost") pool = diff.followingLost;
      else if (f === "followingGained") pool = diff.followingGained;
      else if (f === "becameMutual") pool = [...diff.byKey["O->M"], ...diff.byKey["I->M"], ...diff.byKey["N->M"]];
      else if (f === "reappeared") pool = diff.reappeared;
      else if (f === "closed") pool = closedLost(diff);
      return pool.filter(tr => passesHideFilters(tr.id) && matchesSearch(tr.id, tr.meta.label + " " + tr.key));
    };

    const getFilteredStateList = (diff, upToTarget) => {
      const tabKey = state.activeTab;
      const targetState = tabKey === "notFollowingBack" ? "O"
        : tabKey === "notFollowedBack" ? "I"
        : tabKey === "mutual" ? "M"
        : null;
      const ids = tabKey === "notFollowingBack" ? diff.curr.notFollowingBack
        : tabKey === "notFollowedBack" ? diff.curr.notFollowedBack
        : tabKey === "mutual" ? diff.curr.mutual
        : tabKey === "followers" ? diff.curr.followers
        : diff.curr.following;
      const streaks = targetState ? ftComputeStreaks(targetState, upToTarget) : new Map();

      let items = ids.map(id => {
        const tr = diff.transitionById.get(id) || null;
        const isNewInTab = !!tr && (
          (tabKey === "notFollowingBack" && tr.to === "O" && tr.from !== "O") ||
          (tabKey === "notFollowedBack" && tr.to === "I" && tr.from !== "I") ||
          (tabKey === "mutual" && tr.to === "M" && tr.from !== "M") ||
          (tabKey === "followers" && !diff.prev?.followersSet.has(id)) ||
          (tabKey === "following" && !diff.prev?.followingSet.has(id))
        );
        return { id, user: userDisplay(id), streak: streaks.get(id) || null, transition: tr, isNewInTab };
      });

      const lf = state.listFilter;
      if (lf === "new") items = items.filter(x => x.isNewInTab);
      else if (lf === "M->O") items = items.filter(x => x.transition?.key === "M->O");
      else if (lf === "N->O") items = items.filter(x => x.transition?.key === "N->O");
      else if (lf === "M->I") items = items.filter(x => x.transition?.key === "M->I");
      else if (lf === "N->I") items = items.filter(x => x.transition?.key === "N->I");
      else if (lf === "private") items = items.filter(x => x.user.p);
      else if (lf === "verified") items = items.filter(x => x.user.v);

      items = items.filter(x => passesHideFilters(x.id) && matchesSearch(x.id));

      if (state.sortBy === "alpha") {
        items.sort((a, b) => a.user.u.localeCompare(b.user.u));
      } else if (state.sortBy === "longest") {
        items.sort((a, b) => ((b.streak?.scans || 0) - (a.streak?.scans || 0)) || a.user.u.localeCompare(b.user.u));
      } else if (state.sortBy === "newest") {
        items.sort((a, b) => ((a.streak?.scans || 0) - (b.streak?.scans || 0)) || a.user.u.localeCompare(b.user.u));
      } else {
        items.sort((a, b) => {
          if (a.isNewInTab !== b.isNewInTab) return a.isNewInTab ? -1 : 1;
          const pa = a.transition?.meta.priority ?? 99;
          const pb = b.transition?.meta.priority ?? 99;
          if (pa !== pb) return pa - pb;
          return a.user.u.localeCompare(b.user.u);
        });
      }
      return items;
    };

    const render = () => {
      const sel = getSelection();
      main.textContent = "";

      /* Top header */
      const top = doc.createElement("div");
      top.className = "ft-top";
      const titleGroup = doc.createElement("div");
      titleGroup.className = "ft-title-group";
      const crumb = doc.createElement("span");
      crumb.className = "ft-crumb";
      crumb.textContent = "\u2190 T\u00fcm Profiller";
      crumb.addEventListener("click", () => ftNavigateInTab(tab, null));
      const h1 = doc.createElement("h1");
      h1.textContent = "@" + state.username;
      if (state.profile?.fullName) {
        const sub = doc.createElement("span");
        sub.className = "ft-sub";
        sub.textContent = state.profile.fullName;
        h1.append(sub);
      }
      const ext = doc.createElement("a");
      ext.href = "https://www.instagram.com/" + encodeURIComponent(state.username) + "/";
      ext.target = "_blank";
      ext.rel = "noopener";
      ext.style.cssText = "font-size:13px;font-weight:600";
      ext.textContent = "Profil \u2197";
      h1.append(ext);
      titleGroup.append(crumb, h1);

      const actions = doc.createElement("div");
      actions.className = "ft-actions";
      const speedSel = doc.createElement("select");
      speedSel.className = "ft-select";
      speedSel.disabled = state.scanning;
      speedSel.title = "Tarama h\u0131z\u0131 (429 g\u00f6r\u00fcl\u00fcrse otomatik yava\u015flar)";
      for (const cfg of Object.values(FT_SPEED_MODES)) {
        const opt = doc.createElement("option");
        opt.value = cfg.key;
        opt.textContent = "H\u0131z: " + cfg.label;
        speedSel.append(opt);
      }
      speedSel.value = state.speed;
      speedSel.addEventListener("change", () => {
        state.speed = speedSel.value;
        ftSetSpeedMode(state.speed);
      });
      actions.append(speedSel);

      const scanBtn = doc.createElement("button");
      scanBtn.type = "button";
      scanBtn.className = "ft-btn primary";
      scanBtn.disabled = state.scanning;
      scanBtn.textContent = state.snapshots.length ? "Yeni Tarama Ba\u015flat" : "\u0130lk Taramay\u0131 Ba\u015flat";
      scanBtn.addEventListener("click", () => runScan(false, false));
      actions.append(scanBtn);

      if (state.resumeContext && !state.scanning) {
        const resumeBtn = doc.createElement("button");
        resumeBtn.type = "button";
        resumeBtn.className = "ft-btn";
        resumeBtn.textContent = "Kald\u0131\u011f\u0131 Yerden Devam Et";
        resumeBtn.addEventListener("click", () => runScan(true, true));
        actions.append(resumeBtn);
      }

      if (state.profile) {
        const jsonBtn = doc.createElement("button");
        jsonBtn.type = "button";
        jsonBtn.className = "ft-btn";
        jsonBtn.textContent = "JSON Yedek";
        jsonBtn.addEventListener("click", async () => {
          const backup = await ftStore.exportBackup(state.profile.id);
          ftDownloadText(tab, JSON.stringify(backup, null, 2), state.username + "-takip-yedek-" + fileStamp() + ".json", "application/json");
        });
        actions.append(jsonBtn);
      }

      const importBtn = doc.createElement("button");
      importBtn.type = "button";
      importBtn.className = "ft-btn";
      importBtn.textContent = "Yedek Y\u00fckle";
      importBtn.addEventListener("click", () => ftOpenBackupImport(doc, async () => {
        await resolveTarget();
        render();
      }));
      actions.append(importBtn);

      if (sel.diff) {
        if (state.activeTab !== "history") {
          const copyBtn = doc.createElement("button");
          copyBtn.type = "button";
          copyBtn.className = "ft-btn";
          copyBtn.textContent = "Listeyi Kopyala";
          copyBtn.title = "Ge\u00e7erli sekmedeki filtrelenmi\u015f kullan\u0131c\u0131 adlar\u0131n\u0131 panoya kopyala";
          copyBtn.addEventListener("click", async () => {
            const names = [...new Set(collectCurrentUsernames(sel).filter(Boolean))];
            if (!names.length) {
              ftShowToast(doc, "Kopyalanacak hesap yok.");
              return;
            }
            const text = names.join("\n");
            try {
              const clip = tab.navigator?.clipboard || (typeof navigator !== "undefined" ? navigator.clipboard : null);
              if (clip?.writeText) {
                await clip.writeText(text);
                ftShowToast(doc, names.length + " kullan\u0131c\u0131 ad\u0131 panoya kopyaland\u0131.");
                return;
              }
            } catch (ignored) {}
            ftShowToast(doc, "Pano eri\u015fimi engellendi; CSV \u0130ndir kullanabilirsin.");
          });
          actions.append(copyBtn);
        }

        const csvBtn = doc.createElement("button");
        csvBtn.type = "button";
        csvBtn.className = "ft-btn";
        csvBtn.textContent = "CSV \u0130ndir";
        csvBtn.addEventListener("click", () => {
          const pack = collectCurrentCsv(sel);
          if (!pack || !pack.rows.length) {
            ftShowToast(doc, "D\u0131\u015fa aktar\u0131lacak sat\u0131r yok.");
            return;
          }
          ftDownloadText(tab, ftBuildCsv(pack.headers, pack.rows), state.username + "-" + pack.name + "-" + fileStamp() + ".csv", "text/csv;charset=utf-8");
        });
        actions.append(csvBtn);
      }

      actions.append(ftMakeThemeButton(doc));
      top.append(titleGroup, actions);
      main.append(top);

      /* Persistent scan error banner */
      if (state.lastError && !state.scanning) {
        const errBox = doc.createElement("div");
        errBox.className = "ft-banner danger";
        const body = doc.createElement("div");
        body.className = "ft-banner-body";
        const et = doc.createElement("div");
        et.className = "ft-banner-title";
        et.textContent = "\u0130\u015flem tamamlanamad\u0131";
        const ed = doc.createElement("div");
        ed.className = "ft-banner-desc";
        ed.textContent = state.lastError;
        body.append(et, ed);
        const closeErr = doc.createElement("button");
        closeErr.type = "button";
        closeErr.className = "ft-btn sm";
        closeErr.textContent = "Kapat";
        closeErr.addEventListener("click", () => {
          state.lastError = null;
          render();
        });
        errBox.append(body, closeErr);
        main.append(errBox);
      }

      /* Large account confirmation banner */
      if (state.pendingLargeConfirm) {
        const info = state.pendingLargeConfirm;
        const warn = doc.createElement("div");
        warn.className = "ft-banner warn";
        const body = doc.createElement("div");
        body.className = "ft-banner-body";
        const wt = doc.createElement("div");
        wt.className = "ft-banner-title";
        wt.textContent = "B\u00fcy\u00fck hesap uyar\u0131s\u0131 (~" + info.totalExpected.toLocaleString("tr-TR") + " hesap)";
        const wd = doc.createElement("div");
        wd.className = "ft-banner-desc";
        wd.textContent = "Yakla\u015f\u0131k " + info.estPages + " sayfa istek at\u0131lacak (tahmini ~" + info.estMinutes + " dk). Instagram'a h\u0131z s\u0131n\u0131r\u0131na tak\u0131lmamak i\u00e7in yava\u015f ve s\u0131ral\u0131 \u00e7ekilir; istedi\u011fin an duraklatabilirsin.";
        body.append(wt, wd);
        const btns = doc.createElement("div");
        btns.style.cssText = "display:flex;gap:8px";
        const yes = doc.createElement("button");
        yes.type = "button";
        yes.className = "ft-btn primary sm";
        yes.textContent = "Evet, Ba\u015flat";
        yes.addEventListener("click", () => {
          state.resumeContext = {
            meta: info.meta,
            followers: { usersMap: new Map(), nextMaxId: null, page: 0, seenCursors: new Set(), emptyPages: 0, pageLimitHit: false, done: false },
            following: { usersMap: new Map(), nextMaxId: null, page: 0, seenCursors: new Set(), emptyPages: 0, pageLimitHit: false, done: false },
          };
          runScan(true, true);
        });
        const no = doc.createElement("button");
        no.type = "button";
        no.className = "ft-btn sm";
        no.textContent = "Vazge\u00e7";
        no.addEventListener("click", () => {
          state.pendingLargeConfirm = null;
          render();
        });
        btns.append(yes, no);
        warn.append(body, btns);
        main.append(warn);
      }

      /* Live scan progress banner */
      if (state.scanning) {
        const box = doc.createElement("div");
        box.className = "ft-banner info";
        const body = doc.createElement("div");
        body.className = "ft-banner-body";
        const title = doc.createElement("div");
        title.className = "ft-banner-title";
        title.dataset.ftProgTitle = "1";
        title.textContent = state.scanTitle + " %" + state.percent;
        const msg = doc.createElement("div");
        msg.className = "ft-banner-desc";
        msg.dataset.ftProgMsg = "1";
        msg.textContent = state.scanProgress?.message || "Haz\u0131rlan\u0131yor...";
        const bar = doc.createElement("div");
        bar.className = "ft-progress-bar";
        const fill = doc.createElement("div");
        fill.className = "ft-progress-fill";
        fill.dataset.ftProgFill = "1";
        fill.style.width = state.percent + "%";
        bar.append(fill);
        body.append(title, msg, bar);

        const ctrls = doc.createElement("div");
        ctrls.style.cssText = "display:flex;gap:8px";
        const pauseBtn = doc.createElement("button");
        pauseBtn.type = "button";
        pauseBtn.className = "ft-btn sm";
        pauseBtn.dataset.ftPause = "1";
        pauseBtn.textContent = state.controller?.paused ? "Devam Et" : "Duraklat";
        pauseBtn.addEventListener("click", () => {
          if (!state.controller) return;
          if (state.controller.paused) state.controller.resume();
          else state.controller.pause();
          pauseBtn.textContent = state.controller.paused ? "Devam Et" : "Duraklat";
        });
        const cancelBtn = doc.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "ft-btn danger sm";
        cancelBtn.textContent = "\u0130ptal";
        cancelBtn.addEventListener("click", () => state.controller?.cancel());
        ctrls.append(pauseBtn, cancelBtn);
        box.append(body, ctrls);
        main.append(box);
        updateProgressBarOnly();
      } else if (state.resumeContext) {
        const box = doc.createElement("div");
        box.className = "ft-banner warn";
        const body = doc.createElement("div");
        body.className = "ft-banner-body";
        const title = doc.createElement("div");
        title.className = "ft-banner-title";
        title.textContent = "Yar\u0131m kalan tarama bellekte haz\u0131r";
        const desc = doc.createElement("div");
        desc.className = "ft-banner-desc";
        desc.textContent = "\u015eimdiye kadar " + state.resumeContext.followers.usersMap.size + " takip\u00e7i ve " +
          state.resumeContext.following.usersMap.size + " takip edilen al\u0131nd\u0131. Kald\u0131\u011f\u0131 yerden devam edebilirsin.";
        body.append(title, desc);
        const btns = doc.createElement("div");
        btns.style.cssText = "display:flex;gap:8px";
        const cont = doc.createElement("button");
        cont.type = "button";
        cont.className = "ft-btn primary sm";
        cont.textContent = "Kald\u0131\u011f\u0131 Yerden Devam Et";
        cont.addEventListener("click", () => runScan(true, true));
        const drop = doc.createElement("button");
        drop.type = "button";
        drop.className = "ft-btn sm";
        drop.textContent = "Temizle";
        drop.addEventListener("click", () => {
          state.resumeContext = null;
          render();
        });
        btns.append(cont, drop);
        box.append(body, btns);
        main.append(box);
      }

      /* Empty state before first scan */
      if (!state.snapshots.length) {
        const empty = doc.createElement("div");
        empty.className = "ft-empty";
        const h3 = doc.createElement("h3");
        h3.textContent = "@" + state.username + " i\u00e7in hen\u00fcz kay\u0131t yok";
        const p = doc.createElement("p");
        p.textContent = "\u0130lk tarama ba\u015flang\u0131\u00e7 kayd\u0131n\u0131 olu\u015fturur; hemen profilin takip edip onu etmeyenleri ve tam tersini g\u00f6r\u00fcrs\u00fcn. \u0130kinci taramadan itibaren her i\u015flemdeki t\u00fcm de\u011fi\u015fimler, yeni geri takip etmeyenler ve \u00e7ift y\u00f6nl\u00fc kopmalar otomatik hesaplan\u0131r.";
        empty.append(h3, p);
        main.append(empty);
        return;
      }

      const { targetSnap, baseSnap, diff, upToTarget } = sel;

      /* Comparison selector bar */
      const comp = doc.createElement("div");
      comp.className = "ft-compare";
      const lblA = doc.createElement("label");
      lblA.textContent = "Baz Kay\u0131t:";
      const selA = doc.createElement("select");
      selA.className = "ft-select";
      const noneOpt = doc.createElement("option");
      noneOpt.value = "";
      noneOpt.textContent = "Kar\u015f\u0131la\u015ft\u0131rma yok (Sadece hedef kay\u0131t)";
      selA.append(noneOpt);
      for (const snap of [...state.snapshots].reverse()) {
        if (snap.at >= targetSnap.at) continue;
        const opt = doc.createElement("option");
        opt.value = snap.id;
        const inc = snap.complete?.followers === false || snap.complete?.following === false ? " [Eksik]" : "";
        opt.textContent = ftFormatDateTime(snap.at) + " (" + snap.followers.length + " / " + snap.following.length + ")" + inc;
        selA.append(opt);
      }
      selA.value = baseSnap ? baseSnap.id : "";
      selA.addEventListener("change", () => {
        state.baseSnapId = selA.value;
        state.shownLimit = FT_PAGE_LIMIT;
        render();
      });

      const arrow = doc.createElement("span");
      arrow.className = "ft-arrow";
      arrow.textContent = "\u2192";

      const lblB = doc.createElement("label");
      lblB.textContent = "Hedef Kay\u0131t:";
      const selB = doc.createElement("select");
      selB.className = "ft-select";
      for (const snap of [...state.snapshots].reverse()) {
        const opt = doc.createElement("option");
        opt.value = snap.id;
        const inc = snap.complete?.followers === false || snap.complete?.following === false ? " [Eksik]" : "";
        opt.textContent = ftFormatDateTime(snap.at) + " (" + snap.followers.length + " / " + snap.following.length + ")" + inc;
        selB.append(opt);
      }
      selB.value = targetSnap.id;
      selB.addEventListener("change", () => {
        state.targetSnapId = selB.value;
        const idx = state.snapshots.findIndex(s => s.id === state.targetSnapId);
        const prev = ftFindPreviousComplete(state.snapshots, idx);
        state.baseSnapId = prev ? prev.id : "";
        state.shownLimit = FT_PAGE_LIMIT;
        render();
      });

      comp.append(lblA, selA, arrow, lblB, selB);

      const latestId = state.snapshots[state.snapshots.length - 1].id;
      const latestPrev = ftFindPreviousComplete(state.snapshots, state.snapshots.length - 1);
      if (targetSnap.id !== latestId || (baseSnap?.id || "") !== (latestPrev?.id || "")) {
        const resetBtn = doc.createElement("button");
        resetBtn.type = "button";
        resetBtn.className = "ft-btn sm";
        resetBtn.textContent = "Son \u0130\u015fleme D\u00f6n";
        resetBtn.addEventListener("click", () => {
          state.targetSnapId = latestId;
          state.baseSnapId = latestPrev ? latestPrev.id : "";
          state.shownLimit = FT_PAGE_LIMIT;
          render();
        });
        comp.append(resetBtn);
      }

      if (state.snapshots.length > 1) {
        const oldCount = state.snapshots.length - 1;
        const quickPrune = doc.createElement("button");
        quickPrune.type = "button";
        quickPrune.className = "ft-btn danger sm";
        quickPrune.style.marginLeft = "auto";
        quickPrune.textContent = "Eski Kay\u0131tlar\u0131 Sil (" + oldCount + ")";
        quickPrune.title = "Son kay\u0131t hari\u00e7 t\u00fcm eski kay\u0131tlar\u0131 siler";
        quickPrune.addEventListener("click", async () => {
          if (!tab.confirm("Son kay\u0131t hari\u00e7 " + oldCount + " eski kay\u0131t silinsin mi? (Yaln\u0131zca en g\u00fcncel kay\u0131t kal\u0131r.)")) return;
          const res = await ftStore.pruneOldSnapshots(state.profile.id, { keepLast: 1 });
          state.selectedSnapIds.clear();
          await resolveTarget();
          ftShowToast(doc, res.deletedCount + " eski kay\u0131t silindi.");
          render();
        });
        comp.append(quickPrune);
      } else {
        const wipeOne = doc.createElement("button");
        wipeOne.type = "button";
        wipeOne.className = "ft-btn danger sm";
        wipeOne.style.marginLeft = "auto";
        wipeOne.textContent = "Kayd\u0131 Sil";
        wipeOne.title = "Bu profildeki mevcut kayd\u0131 silip s\u0131f\u0131rdan ba\u015flamak i\u00e7in";
        wipeOne.addEventListener("click", async () => {
          if (!tab.confirm("@" + state.username + " profilindeki mevcut kay\u0131t silinsin mi?")) return;
          await ftStore.pruneOldSnapshots(state.profile.id, { keepLast: 0 });
          state.selectedSnapIds.clear();
          await resolveTarget();
          ftShowToast(doc, "Kay\u0131t silindi.");
          render();
        });
        comp.append(wipeOne);
      }
      main.append(comp);

      /* Incomplete snapshot warning */
      const targetIncomplete = targetSnap.complete?.followers === false || targetSnap.complete?.following === false;
      const baseIncomplete = !!baseSnap && (baseSnap.complete?.followers === false || baseSnap.complete?.following === false);
      if (targetIncomplete || baseIncomplete) {
        const warn = doc.createElement("div");
        warn.className = "ft-banner warn";
        const body = doc.createElement("div");
        body.className = "ft-banner-body";
        const wt = doc.createElement("div");
        wt.className = "ft-banner-title";
        wt.textContent = "Eksik / K\u0131s\u0131tl\u0131 kay\u0131t uyar\u0131s\u0131";
        const wd = doc.createElement("div");
        wd.className = "ft-banner-desc";
        const msgs = [
          ...(targetIncomplete ? (targetSnap.warnings?.length ? targetSnap.warnings : ["Hedef kay\u0131t tam al\u0131namam\u0131\u015f."]) : []),
          ...(baseIncomplete ? (baseSnap.warnings?.length ? baseSnap.warnings : ["Baz kay\u0131t tam al\u0131namam\u0131\u015f."]) : []),
        ];
        wd.textContent = msgs.join(" ") + " Eksik listelerde g\u00f6r\u00fcnen d\u00fc\u015f\u00fc\u015fler Instagram k\u0131s\u0131tlamas\u0131ndan kaynaklanabilir.";
        body.append(wt, wd);
        warn.append(body);
        main.append(warn);
      }

      /* Smart highlight banners for diff mode */
      if (diff.isBaseline) {
        const baseBanner = doc.createElement("div");
        baseBanner.className = "ft-banner info";
        const body = doc.createElement("div");
        body.className = "ft-banner-body";
        const bt = doc.createElement("div");
        bt.className = "ft-banner-title";
        bt.textContent = state.snapshots.length === 1 ? "Ba\u015flang\u0131\u00e7 kayd\u0131 (Referans)" : "Tek kay\u0131t g\u00f6r\u00fcn\u00fcm\u00fc";
        const bd = doc.createElement("div");
        bd.className = "ft-banner-desc";
        bd.textContent = state.snapshots.length === 1
          ? "Bir sonraki taramadan itibaren t\u00fcm takip/takip\u00e7i de\u011fi\u015fimleri, yeni geri takip etmeyenler ve \u00e7ift y\u00f6nl\u00fc kopmalar bu kayda g\u00f6re hesaplanacak."
          : "De\u011fi\u015fimleri g\u00f6rmek i\u00e7in yukar\u0131dan bir Baz Kay\u0131t se\u00e7.";
        body.append(bt, bd);
        baseBanner.append(body);
        main.append(baseBanner);
      } else {
        /* 1. New not-following-back banner (always shown so user immediately knows YES or NO!) */
        const newO = diff.newNotFollowingBack;
        const mToO = diff.byKey["M->O"].length;
        const nToO = diff.byKey["N->O"].length;
        const iToO = diff.byKey["I->O"].length;
        const oBanner = doc.createElement("div");
        oBanner.className = "ft-banner " + (mToO > 0 ? "danger" : newO.length > 0 ? "warn" : "good");
        const oBody = doc.createElement("div");
        oBody.className = "ft-banner-body";
        const oTitle = doc.createElement("div");
        oTitle.className = "ft-banner-title";
        if (newO.length === 0) {
          oTitle.textContent = "\u2713 Bu aralıkta 'Profilin takip edip onu etmeyen' listesine yeni giren kimse yok.";
          oBody.append(oTitle);
        } else {
          oTitle.textContent = "Yeni geri takip etmeyen: " + newO.length + " ki\u015fi";
          const oDesc = doc.createElement("div");
          oDesc.className = "ft-banner-desc";
          const parts = [];
          if (mToO) parts.push(mToO + " ki\u015fi kar\u015f\u0131l\u0131kl\u0131yken takibi b\u0131rakt\u0131");
          if (nToO) parts.push(nToO + " ki\u015fi yeni takip edildi ama geri takip etmiyor");
          if (iToO) parts.push(iToO + " ki\u015fiyle rol de\u011fi\u015fti");
          oDesc.textContent = parts.join(" \u2022 ");
          const chips = doc.createElement("div");
          chips.className = "ft-banner-chips";
          const addJump = (label, filterKey, cls) => {
            const c = doc.createElement("button");
            c.type = "button";
            c.className = "ft-chip " + cls;
            c.textContent = label;
            c.addEventListener("click", () => {
              state.activeTab = "changes";
              state.changeFilter = filterKey;
              state.shownLimit = FT_PAGE_LIMIT;
              render();
            });
            chips.append(c);
          };
          addJump("T\u00fcm yeni geri etmeyenler (" + newO.length + ")", "newO", mToO ? "danger" : "warn");
          if (mToO) addJump("Takibi b\u0131rakt\u0131 M\u2192O (" + mToO + ")", "M->O", "danger");
          if (nToO) addJump("Yeni takip N\u2192O (" + nToO + ")", "N->O", "warn");
          oBody.append(oTitle, oDesc, chips);
        }
        oBanner.append(oBody);
        main.append(oBanner);

        /* 2. Mutual breaks (M->N) banner */
        if (diff.mutualBreaks.length > 0) {
          const mbBanner = doc.createElement("div");
          mbBanner.className = "ft-banner critical";
          const body = doc.createElement("div");
          body.className = "ft-banner-body";
          const title = doc.createElement("div");
          title.className = "ft-banner-title";
          title.textContent = "\u26a1 \u00c7ift y\u00f6nl\u00fc kopma: " + diff.mutualBreaks.length + " ki\u015fi (Kar\u015f\u0131l\u0131kl\u0131 \u2192 \u0130li\u015fki yok)";
          const desc = doc.createElement("div");
          desc.className = "ft-banner-desc";
          desc.textContent = "Hem takibi b\u0131rak\u0131p hem profilin onu takibini \u00e7\u0131karm\u0131\u015f (soft-block / engel) veya hesab\u0131n\u0131 dondurmu\u015f/silmi\u015f olabilir.";
          body.append(title, desc);
          const btn = doc.createElement("button");
          btn.type = "button";
          btn.className = "ft-btn sm";
          btn.textContent = "G\u00f6ster";
          btn.addEventListener("click", () => {
            state.activeTab = "changes";
            state.changeFilter = "mutualBreaks";
            state.shownLimit = FT_PAGE_LIMIT;
            render();
          });
          mbBanner.append(body, btn);
          main.append(mbBanner);
        }

        /* 3. Reappeared & username changes banner */
        if (diff.reappeared.length > 0 || diff.usernameChanges.length > 0) {
          const infoBanner = doc.createElement("div");
          infoBanner.className = "ft-banner info";
          const body = doc.createElement("div");
          body.className = "ft-banner-body";
          const bits = [];
          if (diff.reappeared.length) bits.push("\u21bb Daha \u00f6nce kaybolup geri d\u00f6nen " + diff.reappeared.length + " hesap (dondurup a\u00e7m\u0131\u015f olabilir)");
          if (diff.usernameChanges.length) bits.push("\u270e " + diff.usernameChanges.length + " kullan\u0131c\u0131 ad\u0131 de\u011fi\u015fikli\u011fi");
          const title = doc.createElement("div");
          title.className = "ft-banner-desc";
          title.style.fontWeight = "600";
          title.textContent = bits.join(" \u2022 ");
          body.append(title);
          const btns = doc.createElement("div");
          btns.style.cssText = "display:flex;gap:6px";
          if (diff.reappeared.length) {
            const b = doc.createElement("button");
            b.type = "button";
            b.className = "ft-btn sm";
            b.textContent = "Geri D\u00f6nenler";
            b.addEventListener("click", () => {
              state.activeTab = "changes";
              state.changeFilter = "reappeared";
              render();
            });
            btns.append(b);
          }
          if (diff.usernameChanges.length) {
            const b = doc.createElement("button");
            b.type = "button";
            b.className = "ft-btn sm";
            b.textContent = "Ad De\u011fi\u015ftirenler";
            b.addEventListener("click", () => {
              state.activeTab = "changes";
              state.changeFilter = "usernames";
              render();
            });
            btns.append(b);
          }
          infoBanner.append(body, btns);
          main.append(infoBanner);
        }
      }

      /* 5 KPI cards */
      const kpis = doc.createElement("div");
      kpis.className = "ft-kpis";
      const kpiDefs = [
        {
          tab: "followers", label: "Takip\u00e7i", val: diff.counts.currFollowers, delta: diff.isBaseline ? null : diff.counts.deltaFollowers,
          sub: diff.isBaseline ? "Profilde yazan: " + (targetSnap.reported?.followers ?? "-") : "+" + diff.followersGained.length + " / -" + diff.followersLost.length,
        },
        {
          tab: "following", label: "Takip Edilen", val: diff.counts.currFollowing, delta: diff.isBaseline ? null : diff.counts.deltaFollowing,
          sub: diff.isBaseline ? "Profilde yazan: " + (targetSnap.reported?.following ?? "-") : "+" + diff.followingGained.length + " / -" + diff.followingLost.length,
        },
        {
          tab: "notFollowingBack", label: "Geri Takip Etmeyen", val: diff.counts.currO, delta: diff.isBaseline ? null : diff.counts.deltaO,
          sub: diff.isBaseline ? "Profil takip ediyor, o etmiyor" : "+" + diff.newNotFollowingBack.length + " yeni / -" + diff.leftNotFollowingBack.length + " \u00e7\u0131kt\u0131",
          invertColor: true,
        },
        {
          tab: "notFollowedBack", label: "Profilin Etmedikleri", val: diff.counts.currI, delta: diff.isBaseline ? null : diff.counts.deltaI,
          sub: diff.isBaseline ? "O takip ediyor, profil etmiyor" : "+" + diff.newNotFollowedBack.length + " yeni / -" + diff.leftNotFollowedBack.length + " \u00e7\u0131kt\u0131",
        },
        {
          tab: "mutual", label: "Kar\u015f\u0131l\u0131kl\u0131", val: diff.counts.currMutual, delta: diff.isBaseline ? null : diff.counts.deltaMutual,
          sub: diff.counts.currFollowing ? "%" + Math.round((diff.counts.currMutual / diff.counts.currFollowing) * 100) + " geri takip oran\u0131" : "Kar\u015f\u0131l\u0131kl\u0131 takiple\u015fenler",
        },
      ];
      for (const kd of kpiDefs) {
        const card = doc.createElement("div");
        card.className = "ft-kpi" + (state.activeTab === kd.tab ? " active" : "");
        const lbl = doc.createElement("div");
        lbl.className = "ft-kpi-label";
        lbl.textContent = kd.label;
        const val = doc.createElement("div");
        val.className = "ft-kpi-val";
        val.textContent = kd.val.toLocaleString("tr-TR");
        if (kd.delta !== null) {
          const d = doc.createElement("span");
          const goodDir = kd.invertColor ? kd.delta < 0 : kd.delta > 0;
          const badDir = kd.invertColor ? kd.delta > 0 : kd.delta < 0;
          d.className = "ft-delta " + (goodDir ? "pos" : badDir ? "neg" : "zero");
          d.textContent = ftFormatDelta(kd.delta);
          val.append(d);
        }
        const sub = doc.createElement("div");
        sub.className = "ft-kpi-sub";
        sub.textContent = kd.sub;
        if (diff.isBaseline && (kd.tab === "followers" || kd.tab === "following")) {
          sub.title = "Instagram'ın profilde gösterdiği sayı. Üstteki sayı ise listeden tek tek alınan hesaplardır; kapalı hesaplar yüzünden biraz farklı olabilir.";
        }
        card.append(lbl, val, sub);
        card.addEventListener("click", () => {
          state.activeTab = kd.tab;
          state.listFilter = "all";
          state.shownLimit = FT_PAGE_LIMIT;
          render();
        });
        kpis.append(card);
      }
      main.append(kpis);

      /* Main tabs */
      const tabsBar = doc.createElement("div");
      tabsBar.className = "ft-tabs";
      const totalChanges = diff.transitions.length + diff.usernameChanges.length;
      const tabDefs = [
        { key: "changes", label: "De\u011fi\u015fimler", count: diff.isBaseline ? 0 : totalChanges },
        { key: "notFollowingBack", label: "Geri Takip Etmeyen", count: diff.counts.currO },
        { key: "notFollowedBack", label: "Profilin Etmedikleri", count: diff.counts.currI },
        { key: "mutual", label: "Kar\u015f\u0131l\u0131kl\u0131", count: diff.counts.currMutual },
        { key: "followers", label: "Takip\u00e7iler", count: diff.counts.currFollowers },
        { key: "following", label: "Takip Edilenler", count: diff.counts.currFollowing },
        { key: "history", label: "Kay\u0131t Ge\u00e7mi\u015fi", count: state.snapshots.length },
      ];
      for (const td of tabDefs) {
        const btn = doc.createElement("button");
        btn.type = "button";
        btn.className = "ft-tab" + (state.activeTab === td.key ? " active" : "");
        btn.textContent = td.label;
        const num = doc.createElement("span");
        num.className = "ft-badge-num";
        num.textContent = String(td.count);
        btn.append(num);
        btn.addEventListener("click", () => {
          state.activeTab = td.key;
          state.listFilter = "all";
          state.shownLimit = FT_PAGE_LIMIT;
          render();
        });
        tabsBar.append(btn);
      }
      main.append(tabsBar);

      /* Tab body */
      if (state.activeTab === "history") {
        renderHistoryTab(main, sel);
      } else if (state.activeTab === "changes") {
        renderChangesTab(main, sel);
      } else {
        renderStateListTab(main, sel);
      }
    };

    const renderSearchToolbar = (parent, { showSort = false } = {}) => {
      const bar = doc.createElement("div");
      bar.className = "ft-toolbar";
      const search = doc.createElement("input");
      search.type = "search";
      search.className = "ft-input ft-search";
      search.placeholder = "Kullan\u0131c\u0131 ad\u0131, ad veya eski ad ile ara...";
      search.value = state.search;
      search.addEventListener("input", () => {
        state.search = search.value;
        state.shownLimit = FT_PAGE_LIMIT;
        renderListContainer();
      });
      bar.append(search);

      if (showSort) {
        const sort = doc.createElement("select");
        sort.className = "ft-select";
        const opts = [
          ["newFirst", "S\u0131rala: Yeni girenler \u00fcstte"],
          ["longest", "S\u0131rala: En uzun s\u00fcredir"],
          ["newest", "S\u0131rala: En k\u0131sa s\u00fcredir"],
          ["alpha", "S\u0131rala: Kullan\u0131c\u0131 ad\u0131 (A-Z)"],
        ];
        for (const [val, text] of opts) {
          const o = doc.createElement("option");
          o.value = val;
          o.textContent = text;
          sort.append(o);
        }
        sort.value = state.sortBy;
        sort.addEventListener("change", () => {
          state.sortBy = sort.value;
          renderListContainer();
        });
        bar.append(sort);
      }
      parent.append(bar);
    };

    let listMount = null;
    let listRenderer = null;
    const renderListContainer = () => {
      if (listMount && listRenderer) {
        listMount.textContent = "";
        listRenderer(listMount);
      }
    };

    const appendHideChips = (chips, sampleIds) => {
      const sep = doc.createElement("span");
      sep.className = "ft-chip-sep";
      chips.append(sep);
      let vCount = 0;
      let pCount = 0;
      let lCount = 0;
      for (const id of sampleIds) {
        const u = userDisplay(id);
        if (u.v) vCount++;
        if (u.p) pCount++;
        if (u.f !== null && u.f >= FT_LARGE_FOLLOWERS) lCount++;
      }
      const hideV = doc.createElement("button");
      hideV.type = "button";
      hideV.className = "ft-chip hide-toggle" + (state.hideVerified ? " active" : "");
      hideV.textContent = (state.hideVerified ? "\u2713 " : "") + "Onayl\u0131lar\u0131 gizle" + (vCount ? " (" + vCount + ")" : "");
      hideV.addEventListener("click", () => {
        state.hideVerified = !state.hideVerified;
        if (state.hideVerified && state.listFilter === "verified") state.listFilter = "all";
        state.shownLimit = FT_PAGE_LIMIT;
        render();
      });
      const hideP = doc.createElement("button");
      hideP.type = "button";
      hideP.className = "ft-chip hide-toggle" + (state.hidePrivate ? " active" : "");
      hideP.textContent = (state.hidePrivate ? "\u2713 " : "") + "Gizlileri gizle" + (pCount ? " (" + pCount + ")" : "");
      hideP.addEventListener("click", () => {
        state.hidePrivate = !state.hidePrivate;
        if (state.hidePrivate && state.listFilter === "private") state.listFilter = "all";
        state.shownLimit = FT_PAGE_LIMIT;
        render();
      });
      const hideL = doc.createElement("button");
      hideL.type = "button";
      hideL.className = "ft-chip hide-toggle" + (state.hideLarge ? " active" : "");
      hideL.textContent = (state.hideLarge ? "\u2713 " : "") + "5 bin+ takip\u00e7ilileri gizle" + (lCount ? " (" + lCount + ")" : "");
      hideL.title = "Takip\u00e7i say\u0131s\u0131 5.000 ve \u00fczeri olan hesaplar\u0131 gizler";
      hideL.addEventListener("click", () => {
        state.hideLarge = !state.hideLarge;
        state.shownLimit = FT_PAGE_LIMIT;
        render();
      });
      chips.append(hideV, hideP, hideL);
    };

    /* With "hide large accounts" on: how many accounts can't be judged yet, and a button that
       looks them up. They stay in the list until their count is known. */
    const appendCountBanner = (parent, sel) => {
      if (!state.hideLarge || state.scanning) return;
      const total = idsWithoutCount(sel).length;
      if (!total) return;
      const box = doc.createElement("div");
      box.className = "ft-banner info";
      const body = doc.createElement("div");
      body.className = "ft-banner-body";
      const title = doc.createElement("div");
      title.className = "ft-banner-title";
      title.textContent = total.toLocaleString("tr-TR") + " hesab\u0131n takip\u00e7i say\u0131s\u0131 bilinmiyor veya eski";
      const desc = doc.createElement("div");
      desc.className = "ft-banner-desc";
      desc.textContent = "Say\u0131s\u0131 bilinmeyen hesaplar gizlenmez. Instagram say\u0131lar\u0131 tek tek verdi\u011fi i\u00e7in almak yakla\u015f\u0131k " +
        ftEstimateCountMinutes(total, state.speed) + " dk s\u00fcrer; istedi\u011fin an durdurabilirsin, al\u0131nan say\u0131lar 30 g\u00fcn saklan\u0131r.";
      body.append(title, desc);
      const start = doc.createElement("button");
      start.type = "button";
      start.className = "ft-btn primary sm";
      start.textContent = "Takip\u00e7i Say\u0131lar\u0131n\u0131 Al";
      start.addEventListener("click", runFollowerCounts);
      box.append(body, start);
      parent.append(box);
    };

    /* Which of the accounts that left were closed, and a button to check those not checked yet. */
    const appendStatusBanner = (parent, sel) => {
      const closed = closedLost(sel.diff).length;
      const unknown = uncheckedLost(sel).length;
      if (state.scanning || (!closed && !unknown)) return;
      const box = doc.createElement("div");
      box.className = "ft-banner " + (closed ? "critical" : "info");
      const body = doc.createElement("div");
      body.className = "ft-banner-body";
      const title = doc.createElement("div");
      title.className = "ft-banner-title";
      title.textContent = closed ? closed + " hesap kapanmış (dondurulmuş veya silinmiş)" : "Listeden çıkan hesapların durumu";
      const desc = doc.createElement("div");
      desc.className = "ft-banner-desc";
      desc.textContent = unknown ? unknown + " hesabın takibi mi bıraktığı yoksa kapandığı mı henüz kontrol edilmedi." : "Instagram bu hesapları artık göstermiyor. Seni engelleyen bir hesap da böyle görünebilir.";
      body.append(title, desc);
      const btns = doc.createElement("div");
      btns.style.cssText = "display:flex;gap:6px";
      const addButton = (label, action) => {
        const button = doc.createElement("button");
        button.type = "button";
        button.className = "ft-btn sm";
        button.textContent = label;
        button.addEventListener("click", action);
        btns.append(button);
      };
      if (closed) {
        addButton("Göster", () => {
          state.changeFilter = "closed";
          state.shownLimit = FT_PAGE_LIMIT;
          render();
        });
      }
      if (unknown) addButton("Kontrol Et (" + unknown + ")", () => runStatusChecks());
      box.append(body, btns);
      parent.append(box);
    };

    const renderChangesTab = (parent, sel) => {
      const { diff } = sel;
      if (diff.isBaseline) {
        const empty = doc.createElement("div");
        empty.className = "ft-empty";
        empty.textContent = "De\u011fi\u015fim g\u00f6rmek i\u00e7in en az iki kay\u0131t gerekir. Yeni bir tarama yapt\u0131\u011f\u0131nda t\u00fcm farklar burada listelenecek.";
        parent.append(empty);
        return;
      }

      const chips = doc.createElement("div");
      chips.className = "ft-chips";
      const chipDefs = [
        ["all", "T\u00fcm\u00fc", diff.transitions.length, ""],
        ["mutualBreaks", "\u00c7ift y\u00f6nl\u00fc kopma (M\u2192N)", diff.mutualBreaks.length, "critical"],
        ["closed", "Hesab\u0131 kapananlar", closedLost(diff).length, "critical"],
        ["newO", "Yeni geri etmeyen", diff.newNotFollowingBack.length, "danger"],
        ["M->O", "Takibi b\u0131rakt\u0131 (M\u2192O)", diff.byKey["M->O"].length, "danger"],
        ["N->O", "Yeni takip / geri yok (N\u2192O)", diff.byKey["N->O"].length, "warn"],
        ["M->I", "Profil takibi d\u00fc\u015ft\u00fc (M\u2192I)", diff.byKey["M->I"].length, ""],
        ["followersLost", "Giden takip\u00e7iler", diff.followersLost.length, "danger"],
        ["followersGained", "Yeni takip\u00e7iler", diff.followersGained.length, "good"],
        ["followingLost", "D\u00fc\u015fen takipler", diff.followingLost.length, ""],
        ["followingGained", "Yeni takip edilenler", diff.followingGained.length, "good"],
        ["becameMutual", "Kar\u015f\u0131l\u0131kl\u0131 oldu", diff.byKey["O->M"].length + diff.byKey["I->M"].length + diff.byKey["N->M"].length, "good"],
        ["reappeared", "Geri d\u00f6nenler", diff.reappeared.length, ""],
        ["usernames", "Ad de\u011fi\u015ftirenler", diff.usernameChanges.length, ""],
      ];
      for (const [key, label, count, cls] of chipDefs) {
        if (key !== "all" && count === 0 && state.changeFilter !== key) continue;
        const chip = doc.createElement("button");
        chip.type = "button";
        chip.className = "ft-chip " + cls + (state.changeFilter === key ? " active" : "");
        chip.textContent = label + " (" + count + ")";
        chip.addEventListener("click", () => {
          state.changeFilter = key;
          state.shownLimit = FT_PAGE_LIMIT;
          render();
        });
        chips.append(chip);
      }
      appendHideChips(chips, diff.transitions.map(tr => tr.id));
      parent.append(chips);
      appendStatusBanner(parent, sel);
      appendCountBanner(parent, sel);
      renderSearchToolbar(parent, { showSort: false });

      listMount = doc.createElement("div");
      parent.append(listMount);
      listRenderer = mount => {
        if (state.changeFilter === "usernames") {
          const items = diff.usernameChanges.filter(c => passesHideFilters(c.id) && matchesSearch(c.id, c.from + " " + c.to));
          if (!items.length) {
            const empty = doc.createElement("div");
            empty.className = "ft-empty";
            empty.textContent = "Bu aralıkta kullan\u0131c\u0131 ad\u0131 de\u011fi\u015fikli\u011fi yok.";
            mount.append(empty);
            return;
          }
          const list = doc.createElement("div");
          list.className = "ft-list";
          for (const ch of items.slice(0, state.shownLimit)) {
            list.append(buildUserRow({
              id: ch.id,
              badges: [{ tone: "info", text: "@" + ch.from + " \u2192 @" + ch.to }],
              subtitle: "Kullan\u0131c\u0131 ad\u0131 de\u011fi\u015fti (ayn\u0131 hesap ID: " + ch.id + ")",
            }));
          }
          mount.append(list);
          return;
        }

        const items = getFilteredTransitions(diff);
        const unameItems = state.changeFilter === "all"
          ? diff.usernameChanges.filter(c => passesHideFilters(c.id) && matchesSearch(c.id, c.from + " " + c.to))
          : [];
        if (!items.length && !unameItems.length) {
          const empty = doc.createElement("div");
          empty.className = "ft-empty";
          empty.textContent = (diff.transitions.length || diff.usernameChanges.length)
            ? "Arama veya filtreyle e\u015fle\u015fen de\u011fi\u015fim yok."
            : "Bu iki kay\u0131t aras\u0131nda hi\u00e7 takip veya takip\u00e7i de\u011fi\u015fimi olmam\u0131\u015f.";
          mount.append(empty);
          return;
        }

        const sliced = items.slice(0, state.shownLimit);
        const list = doc.createElement("div");
        list.className = "ft-list";
        let lastKey = null;
        for (const tr of sliced) {
          if (state.changeFilter === "all" && tr.key !== lastKey) {
            lastKey = tr.key;
            const gh = doc.createElement("div");
            gh.className = "ft-group-title";
            gh.textContent = tr.meta.label + " (" + diff.byKey[tr.key].length + ")";
            list.append(gh);
          }
          const badges = [{ tone: tr.meta.tone, text: tr.meta.shortLabel, title: tr.meta.detail }];
          if (tr.reappeared) {
            badges.push({
              tone: "info",
              text: "Geri d\u00f6nd\u00fc",
              title: ftFormatShortDate(tr.reappeared.lostAt) + " tarihinde kaybolmu\u015ftu (dondurup a\u00e7m\u0131\u015f olabilir)",
            });
          }
          list.append(buildUserRow({
            id: tr.id,
            badges,
            subtitle: tr.meta.detail,
            canCheck: !!tr.meta.canCheckAccount,
          }));
        }
        if (unameItems.length && items.length <= state.shownLimit) {
          const gh = doc.createElement("div");
          gh.className = "ft-group-title";
          gh.textContent = "Kullan\u0131c\u0131 ad\u0131 de\u011fi\u015ftirenler (" + unameItems.length + ")";
          list.append(gh);
          for (const ch of unameItems) {
            list.append(buildUserRow({
              id: ch.id,
              badges: [{ tone: "info", text: "@" + ch.from + " \u2192 @" + ch.to }],
              subtitle: "Kullan\u0131c\u0131 ad\u0131 de\u011fi\u015fti (ayn\u0131 hesap ID: " + ch.id + ")",
            }));
          }
        }
        mount.append(list);

        if (items.length > state.shownLimit) {
          const more = doc.createElement("button");
          more.type = "button";
          more.className = "ft-btn ft-more";
          more.textContent = "Daha fazla g\u00f6ster (" + Math.min(FT_PAGE_LIMIT, items.length - state.shownLimit) + " / " + (items.length - state.shownLimit) + " kald\u0131)";
          more.addEventListener("click", () => {
            state.shownLimit += FT_PAGE_LIMIT;
            renderListContainer();
          });
          mount.append(more);
        }
      };
      renderListContainer();
    };

    const renderStateListTab = (parent, sel) => {
      const { diff, upToTarget } = sel;
      const tabKey = state.activeTab;

      const chips = doc.createElement("div");
      chips.className = "ft-chips";
      const defs = [["all", "T\u00fcm\u00fc", ""]];
      if (!diff.isBaseline) {
        defs.push(["new", "Bu aralıkta yeni", tabKey === "notFollowingBack" ? "danger" : "good"]);
        if (tabKey === "notFollowingBack") {
          if (diff.byKey["M->O"].length) defs.push(["M->O", "Takibi b\u0131rakt\u0131 (" + diff.byKey["M->O"].length + ")", "danger"]);
          if (diff.byKey["N->O"].length) defs.push(["N->O", "Yeni takip edildi (" + diff.byKey["N->O"].length + ")", "warn"]);
        } else if (tabKey === "notFollowedBack") {
          if (diff.byKey["M->I"].length) defs.push(["M->I", "Profil takibi d\u00fc\u015ft\u00fc (" + diff.byKey["M->I"].length + ")", ""]);
          if (diff.byKey["N->I"].length) defs.push(["N->I", "Yeni takip\u00e7i (" + diff.byKey["N->I"].length + ")", "good"]);
        }
      }
      defs.push(["private", "Gizli hesaplar", ""], ["verified", "Onayl\u0131 hesaplar", ""]);
      for (const [key, label, cls] of defs) {
        const chip = doc.createElement("button");
        chip.type = "button";
        chip.className = "ft-chip " + cls + (state.listFilter === key ? " active" : "");
        chip.textContent = label;
        chip.addEventListener("click", () => {
          state.listFilter = key;
          if (key === "verified") state.hideVerified = false;
          if (key === "private") state.hidePrivate = false;
          state.shownLimit = FT_PAGE_LIMIT;
          render();
        });
        chips.append(chip);
      }
      const tabIds = tabKey === "notFollowingBack" ? diff.curr.notFollowingBack
        : tabKey === "notFollowedBack" ? diff.curr.notFollowedBack
        : tabKey === "mutual" ? diff.curr.mutual
        : tabKey === "followers" ? diff.curr.followers
        : diff.curr.following;
      appendHideChips(chips, tabIds);
      parent.append(chips);
      appendCountBanner(parent, sel);
      renderSearchToolbar(parent, { showSort: tabKey === "notFollowingBack" || tabKey === "notFollowedBack" || tabKey === "mutual" });

      listMount = doc.createElement("div");
      parent.append(listMount);
      listRenderer = mount => {
        const items = getFilteredStateList(diff, upToTarget);
        if (!items.length) {
          const empty = doc.createElement("div");
          empty.className = "ft-empty";
          empty.textContent = "Bu g\u00f6r\u00fcn\u00fcmde listelenecek hesap yok.";
          mount.append(empty);
          return;
        }
        const list = doc.createElement("div");
        list.className = "ft-list";
        for (const item of items.slice(0, state.shownLimit)) {
          const badges = [];
          if (item.isNewInTab && item.transition) {
            badges.push({ tone: item.transition.meta.tone, text: "YEN\u0130 \u00b7 " + item.transition.meta.label });
          } else if (tabKey === "followers") {
            const isMut = diff.curr.followingSet.has(item.id);
            badges.push({ tone: isMut ? "good" : "info", text: isMut ? "Kar\u015f\u0131l\u0131kl\u0131" : "Profil takip etmiyor" });
          } else if (tabKey === "following") {
            const isMut = diff.curr.followersSet.has(item.id);
            badges.push({ tone: isMut ? "good" : "danger", text: isMut ? "Kar\u015f\u0131l\u0131kl\u0131" : "Geri takip etmiyor" });
          }
          let subtitle = "";
          if (item.streak) {
            const since = item.streak.sinceFirst
              ? "\u0130lk kay\u0131ttan beri (" + item.streak.scans + " tarama)"
              : item.streak.scans + " taramad\u0131r \u00b7 " + ftFormatShortDate(item.streak.sinceAt) + " tarihinden beri";
            const via = item.streak.enteredFrom === "M" && tabKey === "notFollowingBack"
              ? " (kar\u015f\u0131l\u0131kl\u0131yken takibi b\u0131rakt\u0131)"
              : item.streak.enteredFrom === "N" && tabKey === "notFollowingBack"
                ? " (yeni takip edildi)"
                : "";
            subtitle = since + via;
          }
          list.append(buildUserRow({ id: item.id, badges, subtitle }));
        }
        mount.append(list);

        if (items.length > state.shownLimit) {
          const more = doc.createElement("button");
          more.type = "button";
          more.className = "ft-btn ft-more";
          more.textContent = "Daha fazla g\u00f6ster (" + Math.min(FT_PAGE_LIMIT, items.length - state.shownLimit) + " / " + (items.length - state.shownLimit) + " kald\u0131)";
          more.addEventListener("click", () => {
            state.shownLimit += FT_PAGE_LIMIT;
            renderListContainer();
          });
          mount.append(more);
        }
      };
      renderListContainer();
    };

    const renderHistoryTab = (parent, sel) => {
      const validIds = new Set(state.snapshots.map(s => s.id));
      for (const sid of [...state.selectedSnapIds]) {
        if (!validIds.has(sid)) state.selectedSnapIds.delete(sid);
      }

      /* Prune & bulk delete toolbar */
      const bar = doc.createElement("div");
      bar.className = "ft-compare";
      const lbl = doc.createElement("label");
      lbl.textContent = "Kay\u0131t Temizleme:";

      const ruleSel = doc.createElement("select");
      ruleSel.className = "ft-select";
      const rules = [
        ["keep1", "Son 1 kayd\u0131 tut (t\u00fcm eskileri sil)"],
        ["keep5", "Son 5 kayd\u0131 tut"],
        ["keep10", "Son 10 kayd\u0131 tut"],
        ["keep30", "Son 30 kayd\u0131 tut"],
        ["days7", "7 g\u00fcnden eskileri sil (sonuncuyu tut)"],
        ["days30", "30 g\u00fcnden eskileri sil (sonuncuyu tut)"],
        ["days90", "90 g\u00fcnden eskileri sil (sonuncuyu tut)"],
      ];
      for (const [val, text] of rules) {
        const opt = doc.createElement("option");
        opt.value = val;
        opt.textContent = text;
        ruleSel.append(opt);
      }
      ruleSel.value = state.pruneRule;
      ruleSel.addEventListener("change", () => { state.pruneRule = ruleSel.value; });

      const applyBtn = doc.createElement("button");
      applyBtn.type = "button";
      applyBtn.className = "ft-btn sm";
      applyBtn.disabled = state.snapshots.length <= 1;
      applyBtn.textContent = "Eski Kay\u0131tlar\u0131 Sil";
      applyBtn.addEventListener("click", async () => {
        const rule = state.pruneRule;
        const opts = rule.startsWith("keep")
          ? { keepLast: Number(rule.slice(4)) }
          : { olderThanMs: Number(rule.slice(4)) * DAY };
        const now = Date.now();
        let previewCount = 0;
        if (opts.keepLast) previewCount = Math.max(0, state.snapshots.length - opts.keepLast);
        else if (opts.olderThanMs) {
          const latestId = state.snapshots[state.snapshots.length - 1].id;
          previewCount = state.snapshots.filter(s => s.id !== latestId && s.at < now - opts.olderThanMs).length;
        }
        if (!previewCount) {
          ftShowToast(doc, "Bu kurala g\u00f6re silinecek eski kay\u0131t yok.");
          return;
        }
        if (!tab.confirm(previewCount + " eski kay\u0131t kal\u0131c\u0131 olarak silinsin mi?")) return;
        const res = await ftStore.pruneOldSnapshots(state.profile.id, { ...opts, now });
        state.selectedSnapIds.clear();
        await resolveTarget();
        ftShowToast(doc, res.deletedCount + " eski kay\u0131t silindi.");
        render();
      });

      bar.append(lbl, ruleSel, applyBtn);

      if (state.selectedSnapIds.size > 0) {
        const delSelBtn = doc.createElement("button");
        delSelBtn.type = "button";
        delSelBtn.className = "ft-btn danger sm";
        delSelBtn.textContent = "Se\u00e7ilileri Sil (" + state.selectedSnapIds.size + ")";
        delSelBtn.addEventListener("click", async () => {
          const ids = [...state.selectedSnapIds];
          if (!tab.confirm("Se\u00e7ilen " + ids.length + " kay\u0131t silinsin mi?")) return;
          const res = await ftStore.deleteSnapshots(state.profile.id, ids);
          state.selectedSnapIds.clear();
          await resolveTarget();
          ftShowToast(doc, res.deletedCount + " kay\u0131t silindi.");
          render();
        });
        bar.append(delSelBtn);
      }

      const wipeAllBtn = doc.createElement("button");
      wipeAllBtn.type = "button";
      wipeAllBtn.className = "ft-btn danger sm";
      wipeAllBtn.style.marginLeft = "auto";
      wipeAllBtn.textContent = "T\u00fcm Kay\u0131tlar\u0131 Sil (" + state.snapshots.length + ")";
      wipeAllBtn.addEventListener("click", async () => {
        if (!tab.confirm("@" + state.username + " profilindeki t\u00fcm " + state.snapshots.length + " kay\u0131t silinsin mi?")) return;
        const res = await ftStore.pruneOldSnapshots(state.profile.id, { keepLast: 0 });
        state.selectedSnapIds.clear();
        await resolveTarget();
        ftShowToast(doc, res.deletedCount + " kay\u0131t silindi.");
        render();
      });
      bar.append(wipeAllBtn);
      parent.append(bar);

      const wrap = doc.createElement("div");
      wrap.className = "ft-table-wrap";
      const table = doc.createElement("table");
      table.className = "ft-table";
      const thead = doc.createElement("thead");
      const hrow = doc.createElement("tr");

      const thCheck = doc.createElement("th");
      const checkAll = doc.createElement("input");
      checkAll.type = "checkbox";
      checkAll.title = "T\u00fcm eski kay\u0131tlar\u0131 se\u00e7 (sonuncusu hari\u00e7)";
      const oldIds = state.snapshots.slice(0, Math.max(0, state.snapshots.length - 1)).map(s => s.id);
      checkAll.checked = oldIds.length > 0 && oldIds.every(id => state.selectedSnapIds.has(id));
      checkAll.disabled = oldIds.length === 0;
      checkAll.addEventListener("change", () => {
        if (checkAll.checked) {
          for (const id of oldIds) state.selectedSnapIds.add(id);
        } else {
          state.selectedSnapIds.clear();
        }
        render();
      });
      thCheck.append(checkAll);
      hrow.append(thCheck);

      for (const col of ["Tarih / Saat", "Takip\u00e7i", "Takip", "Geri Etmeyen", "Profil Etmiyor", "Yeni Geri Etmeyen", "\u00c7ift Kopma", "Durum", "Not", "\u0130\u015flemler"]) {
        const th = doc.createElement("th");
        th.textContent = col;
        hrow.append(th);
      }
      thead.append(hrow);
      const tbody = doc.createElement("tbody");

      for (let idx = state.snapshots.length - 1; idx >= 0; idx--) {
        const snap = state.snapshots[idx];
        const prev = ftFindPreviousComplete(state.snapshots, idx);
        const snapDiff = ftComputeDiff(prev, snap, state.snapshots);
        const tr = doc.createElement("tr");
        if (snap.id === sel.targetSnap?.id || snap.id === sel.baseSnap?.id) tr.className = "selected";

        const tdCheck = doc.createElement("td");
        const cb = doc.createElement("input");
        cb.type = "checkbox";
        cb.checked = state.selectedSnapIds.has(snap.id);
        cb.addEventListener("change", () => {
          if (cb.checked) state.selectedSnapIds.add(snap.id);
          else state.selectedSnapIds.delete(snap.id);
          render();
        });
        tdCheck.append(cb);

        const tdDate = doc.createElement("td");
        tdDate.textContent = ftFormatDateTime(snap.at);
        if (snap.id === sel.targetSnap?.id) {
          const b = doc.createElement("span");
          b.className = "ft-tag info";
          b.style.marginLeft = "6px";
          b.textContent = "Hedef";
          tdDate.append(b);
        } else if (snap.id === sel.baseSnap?.id) {
          const b = doc.createElement("span");
          b.className = "ft-tag muted";
          b.style.marginLeft = "6px";
          b.textContent = "Baz";
          tdDate.append(b);
        }

        const tdFol = doc.createElement("td");
        tdFol.textContent = snapDiff.counts.currFollowers + (snapDiff.isBaseline ? "" : " (" + ftFormatDelta(snapDiff.counts.deltaFollowers) + ")");

        const tdFing = doc.createElement("td");
        tdFing.textContent = snapDiff.counts.currFollowing + (snapDiff.isBaseline ? "" : " (" + ftFormatDelta(snapDiff.counts.deltaFollowing) + ")");

        const tdO = doc.createElement("td");
        tdO.textContent = String(snapDiff.counts.currO);

        const tdI = doc.createElement("td");
        tdI.textContent = String(snapDiff.counts.currI);

        const tdNewO = doc.createElement("td");
        if (snapDiff.isBaseline) {
          tdNewO.textContent = "\u2014";
        } else {
          const b = doc.createElement("span");
          b.className = "ft-tag " + (snapDiff.byKey["M->O"].length ? "danger" : snapDiff.newNotFollowingBack.length ? "warn" : "good");
          b.textContent = snapDiff.newNotFollowingBack.length ? "+" + snapDiff.newNotFollowingBack.length : "0";
          tdNewO.append(b);
        }

        const tdBreak = doc.createElement("td");
        if (snapDiff.isBaseline) {
          tdBreak.textContent = "\u2014";
        } else {
          const b = doc.createElement("span");
          b.className = "ft-tag " + (snapDiff.mutualBreaks.length ? "critical" : "muted");
          b.textContent = String(snapDiff.mutualBreaks.length);
          tdBreak.append(b);
        }

        const tdStatus = doc.createElement("td");
        const isComp = snap.complete?.followers !== false && snap.complete?.following !== false;
        const stTag = doc.createElement("span");
        stTag.className = "ft-tag " + (isComp ? "good" : "warn");
        stTag.textContent = isComp ? "Tam" : "Eksik";
        if (!isComp && snap.warnings?.length) stTag.title = snap.warnings.join(" ");
        tdStatus.append(stTag);

        const tdNote = doc.createElement("td");
        const noteBtn = doc.createElement("button");
        noteBtn.type = "button";
        noteBtn.className = "ft-btn sm";
        noteBtn.textContent = snap.note ? snap.note : "+ Not";
        noteBtn.addEventListener("click", async () => {
          const next = tab.prompt("Bu kay\u0131t i\u00e7in k\u0131sa not:", snap.note || "");
          if (next === null) return;
          await ftStore.updateSnapshotNote(state.profile.id, snap.id, next);
          await resolveTarget();
          render();
        });
        tdNote.append(noteBtn);

        const tdAct = doc.createElement("td");
        tdAct.style.cssText = "white-space:nowrap;display:flex;gap:6px";
        const inspectBtn = doc.createElement("button");
        inspectBtn.type = "button";
        inspectBtn.className = "ft-btn sm";
        inspectBtn.textContent = "\u0130ncele";
        inspectBtn.addEventListener("click", () => {
          state.targetSnapId = snap.id;
          state.baseSnapId = prev ? prev.id : "";
          state.activeTab = prev ? "changes" : "notFollowingBack";
          render();
        });
        tdAct.append(inspectBtn);

        if (sel.targetSnap && snap.at < sel.targetSnap.at) {
          const baseBtn = doc.createElement("button");
          baseBtn.type = "button";
          baseBtn.className = "ft-btn sm";
          baseBtn.textContent = "Baz Se\u00e7";
          baseBtn.addEventListener("click", () => {
            state.baseSnapId = snap.id;
            state.activeTab = "changes";
            render();
          });
          tdAct.append(baseBtn);
        }

        if (idx > 0) {
          const olderBtn = doc.createElement("button");
          olderBtn.type = "button";
          olderBtn.className = "ft-btn sm";
          olderBtn.textContent = "Eskilerini sil";
          olderBtn.title = "Bu kay\u0131ttan daha eski olan " + idx + " kayd\u0131 sil";
          olderBtn.addEventListener("click", async () => {
            if (!tab.confirm(ftFormatDateTime(snap.at) + " tarihinden eski " + idx + " kay\u0131t silinsin mi?")) return;
            const res = await ftStore.pruneOldSnapshots(state.profile.id, { beforeAt: snap.at });
            state.selectedSnapIds.clear();
            await resolveTarget();
            ftShowToast(doc, res.deletedCount + " eski kay\u0131t silindi.");
            render();
          });
          tdAct.append(olderBtn);
        }

        const delBtn = doc.createElement("button");
        delBtn.type = "button";
        delBtn.className = "ft-btn danger sm";
        delBtn.textContent = "Sil";
        delBtn.addEventListener("click", async () => {
          if (!tab.confirm(ftFormatDateTime(snap.at) + " kayd\u0131 silinsin mi?")) return;
          await ftStore.deleteSnapshot(state.profile.id, snap.id);
          state.selectedSnapIds.delete(snap.id);
          await resolveTarget();
          render();
        });
        tdAct.append(delBtn);

        tr.append(tdCheck, tdDate, tdFol, tdFing, tdO, tdI, tdNewO, tdBreak, tdStatus, tdNote, tdAct);
        tbody.append(tr);
      }

      table.append(thead, tbody);
      wrap.append(table);
      parent.append(wrap);
    };

    render();
  }

  function showFollowTracker(tab, targetRef) {
    if (typeof tab.__ftCleanup === "function") {
      try {
        tab.__ftCleanup();
      } catch (ignored) {}
      tab.__ftCleanup = null;
    }
    const shown = targetRef ? ftRenderProfile(tab, targetRef) : ftRenderDashboard(tab);
    return shown.catch(error => reportInTab(tab, error, "Takip Takibi a\u00e7\u0131lamad\u0131."));
  }

  function openFollowTracker(username = null) {
    ftSyncInstagramTheme();
    const clean = ftNormalizeUsernameInput(username);
    if (clean) ftSaveProfileHint(clean);
    if (AUTO_START) {
      const url = GALLERY_PAGE + "follows" + (clean ? "/" + clean : "");
      if (!window.open(url, "_blank")) alert(POPUPS_BLOCKED);
      return;
    }
    const tab = openLoadingTab();
    if (!tab) return;
    showFollowTracker(tab, clean || null);
  }

  /* ---------- Start ---------- */

  /* The userscript runs before the page is drawn (@run-at document-start), so that a page of our
     own shows its own background from the start and, at an old robots.txt address, hides the raw
     text until the page is replaced. Everything else waits for Instagram's page to be parsed. */
  function coverPage() {
    const style = document.createElement("style");
    style.textContent = "html{background:" + (ftResolveEffectiveTheme() === "light" ? "#fafafa" : "#111") + "!important}body{display:none!important}";
    const cover = () => {
      if (!document.documentElement) return false;
      document.documentElement.append(style);
      return true;
    };
    let observer = null;
    if (!cover()) {
      observer = new MutationObserver(() => {
        if (cover()) observer.disconnect();
      });
      observer.observe(document, { childList: true });
    }
    return () => {
      observer?.disconnect();
      style.remove();
    };
  }
  function start() {
    if (document.readyState !== "loading") {
      startNow();
      return;
    }
    const uncover = galleryOfPage() ? coverPage() : null;
    document.addEventListener("DOMContentLoaded", () => setTimeout(() => {
      try {
        startNow();
      } catch (error) {
        reportStartError(error);
      } finally {
        uncover?.();
      }
    }), { once: true });
  }
  function reportStartError(error) {
    console.error("[Instagram Downloader]", error);
    alert("Bir sorun oluştu: " + error.message);
  }

  /* Each bookmarklet click turns the buttons on or off. */
  function startNow() {
    if (!/(^|\.)instagram\.com$/.test(location.hostname)) {
      alert("Instagram Downloader yalnızca instagram.com'da çalışır.");
      return;
    }
    if (window.__instagramDownloader) {
      window.__instagramDownloader.stop();
      window.__instagramDownloader = null;
      toast("Instagram Downloader kapatıldı.");
      return;
    }
    if (typeof GM_registerMenuCommand === "function" && !window.__instagramDownloaderMenu) {
      window.__instagramDownloaderMenu = true;
      GM_registerMenuCommand("İndirilenler", () => openDownloads(DOWNLOADS_SITE));
      GM_registerMenuCommand("Takip Takibi", () => openFollowTracker(profileOfPage()));
      GM_registerMenuCommand("Takip Takibi (T\u00fcm Profiller)", () => openFollowTracker(null));
    }
    const gallery = galleryOfPage();
    if (gallery) {
      showGalleryOfPage(gallery);
      return;
    }
    const stopThemeWatch = ftWatchInstagramTheme();
    const buttons = startButtons();
    window.__instagramDownloader = {
      stop() {
        stopThemeWatch();
        buttons.stop();
      },
    };
    if (!AUTO_START) toast("Instagram Downloader açıldı. Kapatmak için yer imine yeniden tıkla.");
  }

  try {
    start();
  } catch (error) {
    reportStartError(error);
  }
})();
