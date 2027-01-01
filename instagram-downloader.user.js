// ==UserScript==
// @name         Instagram Downloader
// @version      1.7.0
// @description  Instagram’da fotoğraf, video, hikâye ve profil fotoğrafı indirme düğmeleri ve takip takibi.
// @icon         data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20viewBox='0%200%2048%2048'%3E%3Crect%20width='48'%20height='48'%20rx='13'%20fill='%23d62976'/%3E%3Cg%20fill='none'%20stroke='%23fff'%20stroke-width='3.4'%20stroke-linecap='round'%20stroke-linejoin='round'%3E%3Cpath%20d='M24%2010v18M16.5%2021l7.5%207.5%207.5-7.5'/%3E%3Cpath%20stroke='%23feda75'%20d='M11.5%2030v2.5a5.5%205.5%200%200%200%205.5%205.5h14a5.5%205.5%200%200%200%205.5-5.5V30'/%3E%3C/g%3E%3C/svg%3E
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
 *   Stories      Watch any accessible account's active stories in a standalone tab without
 *                opening the selected story in Instagram’s player: on a
 *                profile picture (bottom-center button on hover), on a story circle in the home
 *                feed tray (top button on hover), on neighboring story preview cards on
 *                /stories/ (top button on hover; pauses the active story first), or from
 *                Tampermonkey's menu.
 *   Follows      On accessible profiles, a round button beside the following/followers counts
 *                (and in Tampermonkey's menu): opens a standalone tab that records follower
 *                and following snapshots per profile, compares any two snapshots across all
 *                12 relationship transitions (including new non-followers-back, mutual breaks,
 *                username changes and reappearances), and exports JSON backups and CSV lists.
 *                Opening any profile saves its follower and following counts in a history list
 *                and shows how much they changed (+/-) on the next visit; all saved records can
 *                be browsed in the Profil Sayıları tab.
 *
 * As a bookmarklet, each click turns the toolbars on or off. As a userscript (AUTO_START),
 * they appear on their own when Instagram loads.
 *
 * Every comment is a block comment and every statement ends with a semicolon, so the code
 * still runs when a browser collapses the bookmarklet onto a single line.
 */
(() => {
  "use strict";

  /* True in Tampermonkey, whether the loader reads this file or the built userscript runs. */
  const AUTO_START = typeof GM_registerMenuCommand === "function";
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

  const STORY_ICONS_KEY = "settings:storyIcons";
  let showStoryIcons = !gm || GM_getValue(STORY_ICONS_KEY, true) !== false;

  /* Buttons that change colour once downloaded, painted again on every scan (a carousel's
     button follows the photo shown) and once the saved downloads have been read. */
  const paintable = new Set();
  /* The buttons no longer in the page, or whose tab was closed, are forgotten. */
  const repaintAll = () => {
    for (const button of paintable) {
      if (button.painted && (!button.isConnected || button.ownerDocument?.defaultView === null)) paintable.delete(button);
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
    /* The page doesn't always say whose a video is or show its cover: then Instagram is asked. */
    const usable = picture && !picture.startsWith("blob:");
    if (!record.owner || !usable) {
      completeDetails(key).catch(error => console.warn("[Instagram Downloader] couldn't look up the download", error));
      return;
    }
    fetchBlob(picture)
      .then(smallPicture)
      .then(thumb => {
        if (downloaded.has(key)) GM_setValue("i:" + key, { ...record, thumb });
      })
      .catch(error => console.warn("[Instagram Downloader] couldn't keep a small picture", error));
  }

  /* Whether a saved download lacks its owner or picture and Instagram can be asked for them. */
  const canComplete = (key, info) => gm && /^m:\d+$/.test(key) && !(info?.owner && info?.thumb);

  /* Fills in what a saved download lacks (owner, caption, link, picture) from Instagram's details
     of its post, keeping what is known. Returns the new record, or null if Instagram has none. */
  async function completeDetails(key) {
    const info = GM_getValue("i:" + key, null);
    if (!canComplete(key, info)) return null;
    const pk = key.slice(2);
    /* A photo of a multi-photo post is looked up through its post. */
    const code = info?.link?.match(/\/(?:p|reel)\/([^/?#]+)/)?.[1];
    const post = (await fetchMediaInfo(code ? shortcodeToPk(code) : pk))[0];
    if (!post || !downloaded.has(key)) return null;
    const children = post.carousel_media || [];
    const index = children.findIndex(child => keyOfItem(child) === key);
    const item = children[index] || post;
    const user = post.user || post.owner;
    const video = item.media_type === 2;
    const story = isStoryItem(post);
    const record = {
      ...info,
      owner: info?.owner || user?.username || "",
      name: info?.name || user?.full_name || "",
      text: info?.text || (post.caption?.text || "").trim(),
      kind: info?.kind || (story ? (video ? "Hikâye videosu" : "Hikâye fotoğrafı") : video ? "Video" : "Fotoğraf") +
        (index >= 0 && children.length > 1 ? " " + (index + 1) + "/" + children.length : ""),
      link: /\/(?:p|reel|stories)\//.test(info?.link || "") || !post.code || story ? info?.link || "" : "https://www.instagram.com/p/" + post.code + "/",
      at: info?.at || 0,
    };
    const picture = item.image_versions2?.candidates?.slice(-1)[0]?.url;
    if (!record.thumb && picture) {
      try {
        record.thumb = await smallPicture(await fetchBlob(picture));
      } catch (error) {
        console.warn("[Instagram Downloader] couldn't keep a small picture", error);
      }
    }
    if (!downloaded.has(key)) return null;
    GM_setValue("i:" + key, record);
    return record;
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
  const isMessagesPage = () => /^\/direct\//.test(location.pathname);

  /* Whether a media object is a story (only stories get a first frame button): it is marked
     "story", has a time it expires at, or its picture links to a story. Reels never are. */
  const isStoryItem = (item, element) => item?.product_type !== "clips" && !element?.closest('a[href*="/reel/"]') &&
    (item?.product_type === "story" || !!item?.expiring_at || !!element?.closest('a[href*="/stories/"]'));

  /* Text made safe for a file name: no characters file systems refuse, at most 60 characters,
     not cut in the middle of an emoji. */
  const cleanName = text => (text || "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60)
    .replace(/[\ud800-\udbff]$/, "");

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

  /* An account's profile page, fetched once and shared by the name and profile picture lookups;
     "" when it couldn't be fetched, and then asked for again the next time. */
  const profilePages = new Map();
  function fetchProfilePage(username) {
    if (!profilePages.has(username)) {
      profilePages.set(username, fetch("/" + username + "/", { credentials: "include" })
        .then(response => response.ok ? response.text() : "")
        .catch(() => "")
        .then(html => {
          if (!html) profilePages.delete(username);
          return html;
        }));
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
        if (!html) return "";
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
    /* The gallery viewer: enlarge, previous, next and close. */
    expand: ["M14 4h6v6", "m20 4-7 7", "M10 20H4v-6", "m4 20 7-7"],
    previous: ["m15 4.5-7.5 7.5 7.5 7.5"],
    next: ["m9 4.5 7.5 7.5-7.5 7.5"],
    close: ["m5.5 5.5 13 13", "m18.5 5.5-13 13"],
    /* A bare arrow pointing up and right: the same, for the round All posts button. */
    arrow: ["M6.5 17.5 17.5 6.5", "M8.5 6.5h9v9"],
    /* A highlight circle: all highlights. */
    ring: ["M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17z", "M12 7.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9z"],
    /* An eye with a slash: watch stories without being seen. */
    stealth: [
      "M3.5 3.5 20.5 20.5",
      "M9.9 9.9a3 3 0 0 0 4.2 4.2",
      "M9.9 5.3C10.6 5.1 11.3 5 12 5c4.4 0 7.7 2.7 9.5 7a14 14 0 0 1-3.1 4.1",
      "M6.5 6.8A14 14 0 0 0 2.5 12c1.8 4.3 5.1 7 9.5 7 1.6 0 3-.4 4.3-1",
    ],
    /* Two people: follower and following tracker. */
    follows: ["M9.5 11a3.25 3.25 0 1 0 0-6.5 3.25 3.25 0 0 0 0 6.5z", "M3.5 19.5c.4-3 2.8-5 6-5s5.6 2 6 5", "M16 5.2a2.75 2.75 0 1 1 0 5.3", "M16.5 14.8c2.3.4 4 2 4.5 4.7"],
    /* A film frame with a play sign: Reels. */
    reels: ["M8 3.5h8A4.5 4.5 0 0 1 20.5 8v8a4.5 4.5 0 0 1-4.5 4.5H8A4.5 4.5 0 0 1 3.5 16V8A4.5 4.5 0 0 1 8 3.5z", "M3.5 8.5h17", "m8 3.5 3 5", "m13.5 3.5 3 5", "M10 11.7v5l4.3-2.5z"],
    busy: ["M12 3a9 9 0 1 0 9 9"],
    back: ["M20 12H4", "m11 5-7 7 7 7"],
    external: ["M14 4h6v6", "M20 4 10 14", "M10 5H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-5"],
    history: ["M3 4v6h6", "M3 10a9 9 0 1 1 2 8", "M12 7v5l3 2"],
    search: ["M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0", "M15 15l6 6"],
    chevron: ["M6 9l6 6 6-6"],
    verified: ["M12 2l3 2 4 .5.5 4L22 12l-2.5 3.5-.5 4-4 .5-3 2-3-2-4-.5-.5-4L2 12l2.5-3.5.5-4L9 4z", "M8 12l3 3 5-6"],
    lock: ["M5 10h14v11H5z", "M8 10V7a4 4 0 0 1 8 0v3", "M12 14v3"],
    done: ["m5 12.5 4.5 4.5L19 7"],
    /* The theme modes: a sun, a moon, and a circle whose right half the styles fill. */
    light: ["M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8", "M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"],
    dark: ["M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11"],
    auto: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18", "M12 3a9 9 0 0 1 0 18z"],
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
    "button.downloaded{color:#ff3040;position:relative}",
    "button.downloaded:not(.busy):after{content:'✓';position:absolute;right:0;bottom:0;display:grid;place-items:center;width:13px;height:13px;border-radius:50%;font:bold 10px sans-serif;background:#047857;color:white}",
    "@media(prefers-reduced-motion:reduce){button,button svg,.bar{transition:none!important;animation:none!important}}",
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
    /* In messages: bottom right. The owner's name is at the top of a shared card and the Reels
       icon at its bottom left. */
    ".bar.post.message{left:auto;top:auto;right:calc(10px + var(--dr,0px));bottom:calc(10px + var(--db,0px))}",
    /* Bars over tiles, messages and the profile picture show only while the pointer is over the
       media (data-hover, set by startButtons) or a button has keyboard focus. */
    ":host([data-hover-only]) .bar{opacity:0;pointer-events:none;transition:opacity .15s}",
    ":host([data-hover-only][data-hover]) .bar,:host([data-hover-only]) .bar:has(:focus-visible,.carousel-menu:not([hidden])){opacity:1;pointer-events:auto}",
    ":host([data-hover-only]) .bar.story-preview,:host([data-hover-only]) .bar.avatar-bottom{transition:none}",
    ".bar.story{right:10px;top:50%;transform:translateY(-50%)}",
    ".bar.story-preview{left:50%;top:calc(12px + var(--dy,0px));transform:translateX(-50%)}",
    /* Keep the three 40px circles apart even on small profile pictures. */
    ".bar.avatar-left,.bar.avatar-right{--spread:min(0px,50% - 56px);bottom:var(--db,0px)}",
    ".bar.avatar-left{left:calc(var(--dx,0px) + var(--spread))}",
    ".bar.avatar-bottom{left:50%;bottom:calc(var(--db,0px) - 6px);transform:translate(-50%,50%)}",
    ".bar.avatar-right{right:calc(var(--dr,0px) + var(--spread))}",
    ".bar.stealth-top{left:50%;top:-6px;transform:translate(-50%,-50%)}",
    /* A highlight's circle: one small button centred on its bottom edge, half below it, so the
       cover stays in sight. */
    ".bar.highlight{left:50%;bottom:0;transform:translate(-50%,50%);padding:2px}",
    ".bar.story-circle{padding:2px}",
    ".bar.story-circle button,.bar.highlight button{width:28px;height:28px}",
    ".bar.story-circle svg,.bar.highlight svg{width:16px;height:16px}",
    ".bar.tab{position:static}",
    /* In a gallery card's or section's heading: flat, in the page's own colours. */
    ".bar.tab.heading{padding:0;color:var(--g-link);background:none;box-shadow:none;-webkit-backdrop-filter:none;backdrop-filter:none}",
    ".bar.tab.heading button:hover{background:var(--g-count-bg)}",
    ".bar.profile button{width:30px;height:30px}",
    ".bar.profile svg{width:17px;height:17px}",
    "button{width:34px;height:34px;border-radius:999px}",
    "button:hover{background:rgba(255,255,255,.16)}",
    "svg{width:19px;height:19px;stroke-width:1.9}",
    "@media(pointer:coarse){.bar.tab button,.bar.post button{width:40px;height:40px}}",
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
    let doneTimer = 0;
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
    button.setLabel = text => {
      label = text;
      button.title = label;
      button.setAttribute("aria-label", label);
      button.repaint();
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
      clearTimeout(doneTimer);
      button.classList.add("busy");
      setIcon("busy");
      result.then(
        () => {
          /* Remembered, then painted at once, so the check mark already shows in red. */
          markDownloaded(key, story, details);
          button.classList.remove("busy");
          button.repaint();
          setIcon("done");
          doneTimer = setTimeout(() => {
            setIcon(iconName);
            button.repaint();
          }, 1200);
        },
        error => {
          button.classList.remove("busy");
          setIcon(iconName);
          console.error("[Instagram Downloader]", error);
          showError(win, error?.message || "İndirilemedi.");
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
      showError(from, POPUPS_BLOCKED);
      return null;
    }
    catchKeys(tab);
    showLoading(tab);
    return tab;
  }

  /* themed: a page that follows Instagram's light or dark mode; a photo or video tab is always
     dark. */
  function showLoading(tab, themed = false) {
    const light = themed && ftApplyTheme(tab.document).effective === "light";
    ftPrepareViewport(tab.document);
    tab.document.title = "Yükleniyor…";
    tab.document.body.style.cssText =
      "margin:0;min-height:100vh;background:" + (light ? "#fafafa" : "#111") + ";color:" + (light ? "#5b6472" : "#888") +
      ";font:14px -apple-system,sans-serif;display:flex;align-items:center;justify-content:center";
    tab.document.body.textContent = "Yükleniyor…";
  }

  /* What a page or tab of ours does with a key, called before anything else sees it. Extensions
     that enlarge pictures under the pointer (PhotoShow) keep Esc to themselves while it is over
     one, with a listener on the window added as the page finishes loading. Listeners there run in
     the order they were added, so ours is added as soon as the page starts or the tab opens. */
  const keyHandlers = new WeakMap();
  function catchKeys(tab) {
    if (keyHandlers.has(tab)) return;
    keyHandlers.set(tab, null);
    tab.addEventListener("keydown", event => keyHandlers.get(tab)?.(event), true);
  }

  /* Runs the handler when a plain letter key is pressed (no Command, Ctrl or Alt), once however
     long it is held. */
  function onKey(doc, letter, handler) {
    doc.addEventListener("keydown", event => {
      if (!event.metaKey && !event.ctrlKey && !event.altKey && event.key.toLowerCase() === letter) {
        event.preventDefault();
        if (!event.repeat) handler();
      }
    });
  }

  /* Esc goes back from a photo's or video's own tab: closing it shows the one it was opened from.
     In full screen the browser leaves full screen first. */
  function closeOnEscape(tab) {
    catchKeys(tab);
    keyHandlers.set(tab, event => {
      if (event.key === "Escape" && !event.metaKey && !event.ctrlKey && !event.altKey && !tab.document.fullscreenElement) tab.close();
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
    ftPrepareViewport(doc);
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

  /* The photo of the viewer, drawn on a canvas. Extensions that enlarge the picture under the
     pointer (PhotoShow) keep Esc to themselves while it is over an <img>, and can be listening
     before this script; they leave a canvas alone. The image stays inside it, unseen, for its
     load and error events. */
  function photoCanvas(image) {
    const canvas = image.ownerDocument.createElement("canvas");
    canvas.width = canvas.height = 0;
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", image.alt);
    canvas.append(image);
    image.addEventListener("load", () => {
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      canvas.getContext("2d").drawImage(image, 0, 0);
    });
    return canvas;
  }

  /* Click: zooms to full size (twice the size for small photos), or fits the photo again. Wheel or
     trackpad pinch: zooms in and out, down to the fitted size. Both keep the point under the
     pointer in place. A zoomed photo is moved by dragging it. box: the flex container holding the
     image; scroller: what scrolls while it is zoomed, box itself or the page. */
  const zoomFactor = event => {
    const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1);
    /* A pinch arrives as a wheel event with Ctrl and much smaller steps. */
    return Math.exp(-Math.max(-120, Math.min(120, pixels)) * (event.ctrlKey ? 0.01 : 0.002));
  };
  function makeZoomable(image, box, scroller, fitStyle) {
    /* A canvas has the photo's own size as its width. */
    const fullWidth = () => image.naturalWidth ?? image.width;
    /* The width when fitted; 0 while it is fitted. */
    let fitWidth = 0;
    let drag = null;
    let dragged = false;
    image.draggable = false;
    const fit = () => {
      fitWidth = 0;
      box.style.alignItems = box.style.justifyContent = "center";
      image.style.cssText = fitStyle;
    };
    const zoomTo = (width, event) => {
      const before = image.getBoundingClientRect();
      if (!fitWidth) fitWidth = before.width;
      const ratioX = (event.clientX - before.left) / before.width;
      const ratioY = (event.clientY - before.top) / before.height;
      /* margin:auto keeps a photo that still fits centred, while a larger one starts at the edge
         and can be scrolled to every side; centring it with justify-content would cut off its top
         and left. */
      box.style.alignItems = box.style.justifyContent = "flex-start";
      image.style.cssText = "flex:none;margin:auto;max-width:none;max-height:none;cursor:zoom-out;width:" + width + "px";
      const after = image.getBoundingClientRect();
      scroller.scrollLeft += after.left + ratioX * after.width - event.clientX;
      scroller.scrollTop += after.top + ratioY * after.height - event.clientY;
    };
    image.addEventListener("click", event => {
      if (dragged) {
        dragged = false;
        return;
      }
      if (fitWidth) fit();
      else zoomTo(Math.max(fullWidth(), image.getBoundingClientRect().width * 2), event);
    });
    image.addEventListener("wheel", event => {
      /* Sideways scrolling still moves a zoomed photo. */
      if (!event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      event.preventDefault();
      const now = image.getBoundingClientRect().width;
      if (!now || !fullWidth()) return;
      const smallest = fitWidth || now;
      const width = Math.min(now * zoomFactor(event), Math.max(fullWidth(), smallest) * 4);
      if (width > smallest * 1.01) zoomTo(width, event);
      else if (fitWidth) fit();
    }, { passive: false });
    image.addEventListener("pointerdown", event => {
      dragged = false;
      /* Touch scrolls by itself. */
      if (!fitWidth || event.button || event.pointerType === "touch") return;
      drag = { x: event.clientX, y: event.clientY, left: scroller.scrollLeft, top: scroller.scrollTop };
      image.setPointerCapture(event.pointerId);
    });
    image.addEventListener("pointermove", event => {
      if (!drag) return;
      const x = event.clientX - drag.x;
      const y = event.clientY - drag.y;
      if (!dragged && Math.hypot(x, y) < 5) return;
      dragged = true;
      image.style.cursor = "grabbing";
      scroller.scrollLeft = drag.left - x;
      scroller.scrollTop = drag.top - y;
    });
    const drop = () => {
      drag = null;
      if (fitWidth) image.style.cursor = "zoom-out";
    };
    image.addEventListener("pointerup", drop);
    image.addEventListener("pointercancel", drop);
  }

  /* Gallery names already include the publication time and any slide number. */
  const tabFileBase = (base, fromGallery) => fromGallery ? base : base + " " + fileStamp();

  /* Shows a photo or frame in the tab, from a blob or, when the file couldn't be fetched, from
     its address. The button or S saves it; click and wheel zoom. */
  function showImage(tab, { blob, url }, namePrefix, fromGallery) {
    if (tab.closed) return;
    const name = tabFileBase(namePrefix, fromGallery) + "." + (blob ? extensionOf(blob.type) : extensionFromUrl(url));
    const doc = tab.document;
    prepareTab(doc, name);
    const image = doc.createElement("img");
    image.alt = name;
    image.src = blob ? tab.URL.createObjectURL(blob) : url;
    const fitStyle = "max-width:100vw;max-height:calc(100vh - 80px);object-fit:contain;cursor:zoom-in";
    image.style.cssText = fitStyle;
    doc.body.append(image);

    makeZoomable(image, doc.body, doc.scrollingElement, fitStyle);

    const save = async () => {
      const file = blob || await fetchBlob(url).catch(() => {
        throw new Error("Dosya indirilemedi. Resme sağ tıklayıp \"Resmi farklı kaydet\"i seç.");
      });
      saveBlob(tab, file, name);
    };
    const [downloadButton] = addTabButtons(tab, [["download", "İndir (S)", save]]);
    onKey(doc, "s", () => downloadButton.click());
    closeOnEscape(tab);
    tab.focus();
  }

  /* Fetches a photo and shows it; if it can't be fetched, it is shown from its address. The tab
     never navigates to the file itself, which some files would turn into a download. */
  function showImageUrl(tab, url, namePrefix, fromGallery) {
    fetchBlob(url)
      .then(blob => showImage(tab, { blob }, namePrefix, fromGallery))
      .catch(() => showImage(tab, { url }, namePrefix, fromGallery));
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
    const stem = tabFileBase(base, source.fromGallery);
    const name = stem + ".mp4";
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
      if (file.audio) saveBlob(tab, file.audio, stem + " ses.m4a");
    };
    const saveFrame = () => {
      const attempts = [
        () => captureFirstFrame(player),
        () => source.video?.isConnected ? captureFirstFrame(source.video) : Promise.reject(),
        () => source.cover ? fetchBlob(source.cover) : Promise.reject(),
      ];
      return attempts.reduce((previous, attempt) => previous.catch(attempt), Promise.reject())
        .catch(() => { throw new Error("İlk kare alınamadı."); })
        .then(blob => saveBlob(tab, blob, stem + " ilk kare." + extensionOf(blob.type)));
    };

    /* The first frame only for stories (source.story). */
    const [downloadButton, frameButton] = addTabButtons(tab, [
      ["download", "Videoyu indir (S)", saveVideo],
      ...(source.story ? [["frame", "İlk kareyi fotoğraf olarak indir (F)", saveFrame]] : []),
    ]);
    onKey(doc, "s", () => downloadButton.click());
    if (frameButton) onKey(doc, "f", () => frameButton.click());
    closeOnEscape(tab);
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
          showError(window, "Video veya ilk karesi alınamadı. Video oynamaya başlayınca yeniden dene.");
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
      showError(window, error.message);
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
      const root = data?.data?.[query.root];
      const connection = query.field ? root?.[query.field] : root;
      if (connection?.edges) return connection;
      /* An account that was found but has no such list. */
      if (query.field && root && !connection && !data.errors) return { edges: [] };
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
    ".ft-btn{margin-left:12px;padding:6px 12px;border:1px solid var(--g-line);border-radius:999px;background:var(--g-btn);color:var(--g-text);font-family:inherit;font-size:12px;font-weight:600;line-height:1.2;font-family:inherit;cursor:pointer;vertical-align:middle}",
    ".ft-btn svg{width:18px;height:18px;flex:none;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}",
    ".top{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin:0 0 4px}.top h1{margin:0;min-width:0;overflow-wrap:anywhere}",
    ".ft-menu{position:relative;flex:none}.ft-menu>summary{display:inline-flex;align-items:center;gap:6px;min-height:34px;box-sizing:border-box;margin:0;list-style:none;user-select:none}",
    ".ft-menu>summary::-webkit-details-marker{display:none}.ft-menu>summary svg{width:14px;height:14px}.ft-menu[open]>summary svg{transform:rotate(180deg)}",
    ".ft-menu-list{position:absolute;right:0;top:calc(100% + 6px);z-index:20;box-sizing:border-box;width:300px;max-width:calc(100vw - 16px);max-height:75vh;overflow:auto;padding:14px;",
    "border:1px solid var(--g-line);border-radius:12px;background:var(--g-btn);box-shadow:0 12px 34px rgba(0,0,0,.22)}",
    ".menu-title{margin:0 0 8px;font-size:13px;font-weight:600;color:var(--g-strong)}.menu-text{margin:8px 0 0;font-size:12px;line-height:1.5;color:var(--g-muted)}",
    ".menu-title:not(:first-child){margin-top:16px}.menu-text+.menu-text{margin-top:4px}",
    /* One choice out of a few, side by side (choiceGroup). */
    ".choices{display:inline-flex;flex-wrap:wrap;gap:2px;max-width:100%;box-sizing:border-box;margin:0;padding:3px;border:1px solid var(--g-line);border-radius:12px;background:var(--g-btn)}",
    ".choice{position:relative;display:inline-flex;align-items:center;justify-content:center;gap:6px;box-sizing:border-box;min-height:32px;padding:5px 12px;border-radius:9px;color:var(--g-text);font-size:13px;font-weight:600;cursor:pointer;user-select:none;transition:background .15s}",
    ".choice input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:inherit}",
    ".choice:hover{background:var(--g-count-bg)}.choice:has(:checked){background:var(--g-count-bg);color:var(--g-count)}",
    ".choice:has(:disabled){opacity:.5;cursor:default;background:none}.choice:has(:focus-visible){outline:2px solid var(--g-link);outline-offset:1px}",
    ".choice-count{font-size:12px;font-weight:500;color:var(--g-muted);font-variant-numeric:tabular-nums}.choice:has(:checked) .choice-count{color:inherit}",
    ".ft-menu-list .choices{display:flex}.ft-menu-list .choice{flex:1}",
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
    ".tile img,.tile video{cursor:zoom-in}",
    ".tile.video img,.tile.video video{cursor:pointer}",
    /* Show the host immediately so the bar samples the same backdrop throughout hover. */
    ".tile instagram-downloader{position:absolute;inset:0;pointer-events:none;opacity:0}",
    ".tile:hover instagram-downloader,.tile:has(:focus-visible) instagram-downloader{opacity:1}",
    ".label{position:absolute;right:8px;top:8px;padding:2px 8px;border-radius:999px;background:rgba(0,0,0,.55);color:#fff;font-size:12px;pointer-events:none}",
    ".label.besties{background:#047857}",
    ".story-lookup{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:-10px 0 22px}",
    ".story-lookup input{flex:0 1 320px;min-width:200px;padding:7px 14px;border:1px solid var(--g-line);border-radius:999px;background:var(--g-btn);color:var(--g-strong);font:13px -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;outline:none}",
    ".story-lookup input:focus{border-color:var(--g-link)}",
    ".story-lookup .ft-btn{margin-left:0}",
    ".story-lookup .ft-btn:disabled{opacity:.6;cursor:wait}",
    ".info{padding:6px 10px 8px;color:var(--g-muted);font-size:12px;display:flex;justify-content:space-between;gap:8px}",
    ".note{color:var(--g-muted);padding:8px 0}",
    /* Stays at the top while scrolling: the filter and the selection of posts to save together. */
    ".toolbar{position:sticky;top:0;z-index:3;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin:-18px 0 14px;padding:10px 0;background:var(--g-bg)}",
    ".toolbar .ft-btn{margin-left:0;min-height:34px}.toolbar .ft-btn:disabled{opacity:.5;cursor:default}",
    ".toolbar .ft-btn.primary{border-color:transparent;background:#0064e0;color:#fff}.toolbar>.ft-btn{margin-left:auto}",
    ".picking{display:flex;flex:1;flex-wrap:wrap;align-items:center;gap:8px}.picking[hidden]{display:none}.picking-count{flex:1;min-width:120px;color:var(--g-strong);font-weight:600}",
    "main.selecting .toolbar>:not(.picking){display:none}",
    ".post,.tile{scroll-margin-top:64px}",
    ".pick{display:none;width:18px;height:18px;margin:0;accent-color:var(--g-link);cursor:pointer}main.selecting .pick{display:block}",
    "main.selecting .post{cursor:pointer;-webkit-tap-highlight-color:transparent}main.selecting .post .tile :is(img,video){cursor:pointer}main.selecting .post:has(.pick:checked){box-shadow:0 0 0 2px var(--g-link)}",
    "main.selecting .post :is(instagram-downloader,.tile-actions){display:none}",
    "main.only-multi .post.single,main.no-reels .post.reel{display:none}",
    /* A video: a play sign over its cover. */
    ".tile.video::after{content:'';position:absolute;left:50%;top:50%;width:52px;height:52px;margin:-26px;border-radius:50%;pointer-events:none;",
    "background:rgba(0,0,0,.55) url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M9 6.5v11l9-5.5z' fill='white'/%3E%3C/svg%3E\") center/28px no-repeat}",
    ".tile.loading::after{opacity:.45}",
    /* Posts: a dense grid of cards, each as many cells wide as it has photos (set by layoutPosts);
       every photo in a 4:5 box like Instagram's grid, shown whole. */
    ".posts{--cell:190px;display:grid;grid-template-columns:repeat(var(--columns,4),minmax(0,1fr));grid-auto-flow:row dense;gap:14px}",
    ".post{min-width:0;padding:8px;border-radius:12px;background:var(--g-card)}",
    ".post.multi{background:var(--g-multi);box-shadow:inset 0 0 0 1px var(--g-multi-line)}",
    ".post-head{display:flex;align-items:center;gap:8px;min-height:30px;margin:0 2px 8px;font-size:12px;color:var(--g-muted)}",
    ".post-head .date{color:var(--g-strong);font-weight:600;white-space:nowrap}",
    ".post-head .items-count{padding:1px 7px;border-radius:999px;background:var(--g-count-bg);color:var(--g-count);font-weight:600}",
    ".post-head .pinned{padding:1px 7px;border-radius:999px;box-shadow:inset 0 0 0 1px var(--g-line);white-space:nowrap}",
    ".post-head .spacer{flex:1}",
    ".post-head a{color:var(--g-link);text-decoration:none;white-space:nowrap}",
    ".post-head instagram-downloader{margin-left:0!important}",
    ".post .grid{grid-template-columns:repeat(var(--span,1),minmax(0,1fr));gap:8px}",
    ".post .tile img,.post .tile video{aspect-ratio:4/5!important;object-fit:contain;background:var(--g-media)}",
    ".post .info{display:none}",
    /* The number of a photo in its post covers the picture, so it waits for the pointer; a touch
       screen has none, so there it always shows. */
    "@media(hover:hover) and (pointer:fine){.post.multi .label{opacity:0;transition:opacity .15s}.post.multi .tile:is(:hover,:has(:focus-visible)) .label{opacity:1}}",
    ".titles{min-width:0}",
    ".count{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:70vw}",
    ".post-head,.head{flex-wrap:wrap}.post details{font-size:13px;overflow-wrap:anywhere;margin-top:8px;white-space:pre-wrap}",
    ".post summary{color:var(--g-link);cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.post details[open] .preview{display:none}",
    "summary:focus-visible,.ft-btn:focus-visible{outline:2px solid var(--g-link);outline-offset:2px}",
    ".tile .tile-actions{display:none}.tile [hidden]{display:none!important}",
    "@media(hover:none),(pointer:coarse){.tile .tile-actions{display:block;position:absolute;bottom:6px;right:6px;width:42px;height:42px;margin:0;color:white;background:#111c;border:0;border-radius:50%;font-size:18px}",
    ".tile:not(.show-actions) instagram-downloader:not(:has(:focus-visible)){visibility:hidden}.tile.show-actions instagram-downloader{opacity:1}.tile.show-actions .label{display:none}.ft-btn,.choice{min-height:42px}}",
    "@media(max-width:767px){.toolbar .choice{padding:5px 8px;font-size:12px;gap:4px}main{padding:16px 12px 56px}h1,h2{overflow-wrap:anywhere}h1{font-size:20px}.grid{grid-template-columns:repeat(auto-fill,minmax(min(160px,100%),1fr));gap:8px}",
    ".story-lookup input{min-width:0;max-width:100%;font-size:16px}.head{gap:8px}.posts{gap:8px}.status{line-height:1.45}}",
    "@media(max-width:379px){.toolbar .choice-count{display:none}}",
    "@media(prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}",
  ].join("");

  /* One photo or video in a gallery tab (highlights or posts), at its full resolution, with enlarge
     and download buttons on hover. Enlarging, or clicking it, shows it in the viewer.
     A video whose address isn't known yet comes with media.load, which fills in the address and
     the details; it runs once, when the video is first shown in the viewer or saved. */
  function mediaTile(tab, media, name, label, { withCover = false, story = false, besties = false } = {}) {
    const doc = tab.document;
    const tile = doc.createElement("div");
    tile.className = "tile";
    const isVideo = !!(media.video || media.load);
    let element;
    let loading = null;
    const ready = () => {
      if (media.video || !media.load) return Promise.resolve();
      if (!loading) {
        tile.classList.add("loading");
        loading = media.load().then(() => {
          name = media.name || name;
        }).catch(error => {
          loading = null;
          throw error;
        }).finally(() => tile.classList.remove("loading"));
      }
      return loading;
    };
    /* A video shows its cover here and plays in the viewer; without a cover, its first frame. */
    if (isVideo) tile.classList.add("video");
    if (media.image) {
      element = doc.createElement("img");
      element.loading = "lazy";
      element.decoding = "async";
      element.alt = media.alt || media.details?.text || label || name;
      element.src = media.image;
    } else {
      element = doc.createElement("video");
      element.preload = "metadata";
      element.muted = true;
      element.src = media.video || "";
    }
    element.addEventListener("click", () => openViewer(tab, tile));
    if (media.width && media.height) element.style.aspectRatio = media.width + " / " + media.height;
    tile.append(element);

    const openInTab = () => {
      const opened = openLoadingTab(tab);
      if (!opened) return;
      if (!isVideo) showImageUrl(opened, media.image, name, true);
      else if (media.video) showVideo(opened, media.video, name, { cover: media.image, story, fromGallery: true });
      else ready().then(() => showVideo(opened, media.video, name, { cover: media.image, story, fromGallery: true }), error => {
        if (!opened.closed) opened.close();
        showError(tab, error.message);
      });
    };
    const save = async () => {
      await ready();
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
      await ready();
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
    const extraButtons = [
      ...(isVideo && story ? [["frame", "İlk kareyi fotoğraf olarak indir", saveFrame]] : []),
      ...(isVideo && media.image && withCover ? [["cover", "Kapağı indir", saveCover]] : []),
    ];
    const downloadButton = ["download", isVideo ? "Videoyu indir" : "Fotoğrafı indir", save, media.key ? {
      /* The object itself, not a copy: media.load may still add the caption to it. */
      key: () => media.key, story: () => story, details: () => media.details ? Object.assign(media.details, { picture: media.image }) : null,
    } : null];
    const host = makeHost(tab, PILL_CSS, [["post", [["expand", "Büyüt", () => openViewer(tab, tile)], ...extraButtons, downloadButton]]]);
    /* What the viewer needs to show this tile; the download button comes first there. */
    tile.view = { media, isVideo, label, ready, buttons: [downloadButton, ...extraButtons, ["open", "Yeni sekmede aç", openInTab]] };
    tile.append(host);
    if (tab.matchMedia?.("(hover:none), (pointer:coarse)").matches) {
      const actions = doc.createElement("button");
      actions.className = "tile-actions";
      actions.type = "button";
      actions.setAttribute("aria-label", "Medya işlemleri");
      actions.setAttribute("aria-expanded", "false");
      actions.textContent = "•••";
      actions.addEventListener("click", () => {
        const open = tile.classList.toggle("show-actions");
        actions.setAttribute("aria-expanded", String(open));
        actions.textContent = open ? "×" : "•••";
      });
      tile.append(actions);
    }

    if (label) {
      const badge = doc.createElement("span");
      badge.className = besties ? "label besties" : "label";
      badge.textContent = label;
      tile.append(badge);
    }
    const info = doc.createElement("div");
    info.className = "info";
    const when = doc.createElement("span");
    when.textContent = media.whenText || (media.taken ? media.taken.toLocaleString("tr-TR") : "");
    if (media.whenText && media.taken) when.title = media.taken.toLocaleString("tr-TR");
    const size = doc.createElement("span");
    size.textContent = media.width && media.height ? media.width + "×" + media.height : "";
    info.append(when, size);
    /* Where the line below is hidden (post cards), the size shows on hover. */
    if (size.textContent) tile.title = size.textContent;
    if (when.textContent || size.textContent) tile.append(info);
    return tile;
  }

  /* ---------- The viewer of the galleries ---------- */

  const VIEWER_CSS = [
    /* The gallery is still scrolled from here (scrollIntoView), just not by hand. */
    "html:has(>body>.viewer){overflow:hidden}",
    ".viewer{position:fixed;inset:0;box-sizing:border-box;width:100vw;height:100vh;height:100dvh;max-width:none;max-height:none;margin:0;padding:0;border:0;",
    "background:#0c0c0c;color:#ddd;font:14px -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;outline:none;overflow:hidden}",
    ".viewer[open]{display:grid;grid-template:auto minmax(0,1fr) auto/minmax(0,1fr)}",
    ".viewer-head{display:flex;align-items:center;gap:12px;min-height:34px;padding:10px 14px 10px 18px}",
    ".viewer-title{color:#fff;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:45%}",
    ".viewer-count{flex:none;padding:1px 8px;border-radius:999px;background:rgba(138,180,248,.18);color:#a8c7fa;font-size:12px;font-weight:600}",
    ".viewer-text{flex:1;min-width:0;color:#999;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    ".viewer-head a{flex:none;color:#8ab4f8;text-decoration:none}",
    ".viewer-head a:hover{text-decoration:underline}",
    ".viewer [hidden]{display:none!important}",
    ".viewer-stage{grid-area:2/1;display:flex;align-items:center;justify-content:center;min-height:0;overflow:auto;overscroll-behavior:contain}",
    ".viewer-stage canvas,.viewer-stage video{display:block;max-width:100%;max-height:100%;object-fit:contain}",
    ".viewer-foot{display:flex;justify-content:center;min-height:40px;padding:12px}",
    ".viewer button{all:unset;box-sizing:border-box;flex:none;display:grid;place-items:center;width:34px;height:34px;border-radius:50%;color:#fff;cursor:pointer}",
    ".viewer button:hover{background:rgba(255,255,255,.16)}",
    ".viewer button:focus-visible{outline:2px solid #fff;outline-offset:2px}",
    ".viewer svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}",
    ".viewer .viewer-nav{grid-area:2/1;align-self:center;z-index:1;width:44px;height:44px;margin:0 14px;background:rgba(40,40,40,.7)}",
    ".viewer .viewer-nav:hover{background:rgba(80,80,80,.85)}",
    ".viewer-head{flex-wrap:wrap}.viewer .viewer-help{border:1px solid #555}.viewer-details{position:absolute;top:56px;right:14px;z-index:3;width:min(400px,calc(100% - 28px));max-height:55vh;box-sizing:border-box;overflow:auto;overscroll-behavior:contain;padding:16px;background:#242424;box-shadow:0 6px 32px #0008;white-space:pre-wrap;overflow-wrap:anywhere;border-radius:12px;line-height:1.5}",
    ".viewer-warning{flex-basis:100%;font-size:13px;color:#fcd38a}",
    "@media(max-width:767px){.viewer-head{padding:8px;gap:6px}.viewer-text{order:4;flex:1 1 100%}.viewer-title{max-width:35%}.viewer-head a{font-size:13px;margin-left:auto}.viewer .viewer-nav{margin:0 5px}.viewer button{width:42px;height:42px}.viewer-details{top:100px}}",
    ".viewer-note{grid-area:2/1;place-self:end center;z-index:1;margin:0 16px 12px;padding:6px 14px;border-radius:999px;background:rgba(0,0,0,.72);color:#fff;pointer-events:none}",
  ].join("");

  /* A Reel's video is only asked for once it has been shown this long, so leafing past many
     doesn't flood Instagram with requests. */
  const VIEWER_LOAD_DELAY = 400;

  /* Where a move leads: the tile's index, or -1 if there is none. groups: the post or highlight
     each tile belongs to, in order; move: "next" and "previous" for one photo or video on or back,
     "nextGroup" and "previousGroup" for the first one of the post or highlight after or before. */
  function viewerTarget(groups, at, move) {
    if (move === "next") return at + 1 < groups.length ? at + 1 : -1;
    if (move === "previous") return at - 1;
    if (move === "nextGroup") return groups.findIndex((group, index) => index > at && group !== groups[at]);
    const last = groups.indexOf(groups[at]) - 1;
    return last < 0 ? -1 : groups.indexOf(groups[last]);
  }

  /* The tiles in the order they are seen: row by row, left to right, each post's own together. The
     posts' dense grid moves small cards up into gaps, so the page's own order can differ. */
  function tilesAsSeen(tiles, groupOf) {
    const boxes = new Map();
    for (const tile of tiles) {
      const group = groupOf(tile);
      if (!boxes.has(group)) boxes.set(group, group.getBoundingClientRect());
    }
    const boxOf = tile => boxes.get(groupOf(tile));
    return [...tiles].sort((a, b) =>
      Math.round(boxOf(a).top) - Math.round(boxOf(b).top) || boxOf(a).left - boxOf(b).left);
  }

  const VIEWER_KEYS = { ArrowRight: "next", ArrowLeft: "previous", ArrowDown: "nextGroup", ArrowUp: "previousGroup" };

  function updateViewerLink(link, media) {
    const url = media.storyLink ?? media.details?.link;
    link.hidden = !url;
    if (url) link.href = url;
    else link.removeAttribute("href");
  }

  /* Shows a tile's photo or video over the gallery, large. The arrow keys and the buttons at the
     sides lead through every tile the gallery shows (those a filter hides are skipped), and the
     gallery scrolls along behind, which also makes it load more posts. */
  function openViewer(tab, firstTile) {
    const doc = tab.document;
    if (doc.querySelector(".viewer")) return;
    /* A dialog restores the focused control on close, even after Escape. Keep that return
       path for keyboard users only, so a pointer click never leaves a ring on Expand. */
    const expandOf = item => item.querySelector(HOST_TAG)?.shadowRoot?.querySelector("button");
    const opener = expandOf(firstTile);
    const keyboardOpen = opener?.matches(":focus-visible");
    if (!keyboardOpen) opener?.blur();
    const main = doc.querySelector("main");
    const make = (tag, className) => {
      const element = doc.createElement(tag);
      element.className = className;
      return element;
    };
    const makeNav = (className, iconName, label, action) => {
      const button = make("button", className);
      button.type = "button";
      button.title = label;
      button.setAttribute("aria-label", label);
      button.append(icon(doc, iconName));
      button.addEventListener("click", action);
      return button;
    };

    const viewer = make("dialog", "viewer");
    viewer.setAttribute("aria-label", "Görüntüleyici");
    viewer.tabIndex = -1;
    const head = make("div", "viewer-head");
    const title = make("span", "viewer-title");
    const count = make("span", "viewer-count");
    const text = make("span", "viewer-text");
    const link = make("a", "");
    link.target = "_blank";
    link.rel = "noopener";
    link.textContent = "Instagram'da aç ↗";
    const help = make("button", "viewer-help");
    help.type = "button";
    help.textContent = "?";
    help.setAttribute("aria-label", "Açıklama ve klavye kısayolları");
    help.title = "Açıklama ve kısayollar";
    const details = make("div", "viewer-details");
    details.hidden = true;
    details.tabIndex = 0;
    help.setAttribute("aria-expanded", "false");
    help.addEventListener("click", () => {
      details.hidden = !details.hidden;
      help.setAttribute("aria-expanded", String(!details.hidden));
    });
    const warning = make("span", "viewer-warning");
    warning.textContent = "Instagram'da açarsan görüldü bilgisi gönderilebilir.";
    head.append(title, count, text, link, help, details, makeNav("", "close", "Kapat (Esc)", () => close()), warning);
    const stage = make("div", "viewer-stage");
    const previous = makeNav("viewer-nav", "previous", "Önceki (←)", () => go("previous"));
    const next = makeNav("viewer-nav", "next", "Sonraki (→)", () => go("next"));
    previous.style.justifySelf = "start";
    next.style.justifySelf = "end";
    const note = make("div", "viewer-note");
    note.setAttribute("role", "status");
    const foot = make("div", "viewer-foot");
    viewer.append(head, stage, previous, next, note, foot);

    let tile = null;
    let video = null;
    let buttons = [];
    let loadTimer = 0;
    /* A move past the last tile while the gallery still loads: made once there is a tile. */
    let waiting = null;
    /* The sound chosen on one video holds for the next ones. */
    let sound = { volume: 1, muted: false };

    const groupOf = item => item.closest("article, section");
    let tiles, groups;
    const indexTiles = () => {
      tiles = tilesAsSeen([...main.querySelectorAll(".tile")].filter(item => item.getClientRects().length), groupOf);
      groups = tiles.map(groupOf);
    };
    indexTiles();
    /* Another width lays the posts out anew; the gallery's own listener, added earlier, runs first. */
    const onResize = () => {
      indexTiles();
      update();
    };
    tab.addEventListener("resize", onResize);
    const targetOf = move => tiles[viewerTarget(groups, tiles.indexOf(tile), move)] || null;
    const say = message => {
      note.textContent = message;
      note.hidden = !message;
    };

    /* The parts that change as the gallery goes on loading. */
    const update = () => {
      const group = groupOf(tile);
      const siblings = [...group.querySelectorAll(".tile")];
      title.textContent = group.querySelector("h2, .date").textContent;
      count.textContent = (siblings.indexOf(tile) + 1) + " / " + siblings.length;
      count.hidden = siblings.length < 2;
      const { media, label } = tile.view;
      text.textContent = group.matches("article") ? media.details?.text || ""
        : media.whenText || (media.taken ? media.taken.toLocaleString("tr-TR") : label);
      text.title = group.matches("article") ? media.details?.text || ""
        : media.taken ? media.taken.toLocaleString("tr-TR") : label;
      updateViewerLink(link, media);
      warning.hidden = !media.storyLink;
      details.textContent = (text.textContent ? text.textContent + "\n\n" : "") +
        "← →  Önceki / sonraki\n↑ ↓  Önceki / sonraki grup\nS  İndir" +
        (tile.view.isVideo ? "\nBoşluk  Oynat / duraklat" : "\nTekerlek  Yakınlaştır / uzaklaştır\nSürükle  Büyütülen fotoğrafı gezdir") +
        (tile.view.buttons.some(([key]) => key === "frame") ? "\nF  İlk kareyi indir" : "") + "\nEsc  Kapat";
      previous.hidden = !targetOf("previous");
      next.hidden = !targetOf("next") && !main.dataset.loading;
    };

    const stopVideo = () => {
      tab.clearTimeout(loadTimer);
      if (!video) return;
      const old = video;
      video = null;
      old.pause();
      old.removeAttribute("src");
      old.load();
    };

    const showVideoOf = view => {
      const player = doc.createElement("video");
      video = player;
      player.playsInline = true;
      if (view.media.image) player.poster = view.media.image;
      player.volume = sound.volume;
      player.muted = sound.muted;
      player.addEventListener("volumechange", () => { sound = { volume: player.volume, muted: player.muted }; });
      stage.replaceChildren(player);
      const play = () => {
        player.controls = true;
        player.src = view.media.video;
        player.addEventListener("error", () => {
          if (video === player) say("Bu video burada oynatılamıyor ama yine de indirilebilir.");
        });
        player.play().catch(() => {});
      };
      if (view.media.video) {
        play();
        return;
      }
      say("Video yükleniyor…");
      loadTimer = tab.setTimeout(() => view.ready().then(() => {
        if (video !== player) return;
        say("");
        update();
        play();
      }, error => {
        if (video === player) say(error.message);
      }), VIEWER_LOAD_DELAY);
    };

    const show = item => {
      stopVideo();
      waiting = null;
      tile = item;
      const { view } = tile;
      say("");
      stage.style.cssText = "";
      stage.scrollTo(0, 0);
      if (view.isVideo) showVideoOf(view);
      else {
        const image = doc.createElement("img");
        image.alt = view.media.alt || view.media.details?.text || view.label || "Galeri fotoğrafı";
        image.addEventListener("error", () => {
          if (image.isConnected) say("Bu fotoğraf yüklenemedi.");
        });
        const photo = photoCanvas(image);
        image.src = view.media.image;
        photo.style.cssText = "cursor:zoom-in";
        makeZoomable(photo, stage, stage, "cursor:zoom-in");
        stage.replaceChildren(photo);
      }
      const hadFocus = foot.contains(doc.activeElement);
      const host = makeHost(tab, PILL_CSS, [["tab", view.buttons]]);
      foot.replaceChildren(host);
      buttons = [...host.shadowRoot.querySelectorAll("button")];
      /* The keys S and F press the buttons, so they show progress as if clicked. */
      buttons.forEach((button, index) => { button.viewerIcon = view.buttons[index][0]; });
      update();
      if (hadFocus || doc.activeElement?.hidden) viewer.focus();
      tile.scrollIntoView({ block: "center" });
      for (const move of ["next", "previous"]) {
        const media = targetOf(move)?.view.media;
        if (media?.image) new tab.Image().src = media.image;
      }
    };

    const go = move => {
      const target = targetOf(move);
      if (target) show(target);
      else if (main.dataset.loading && move.startsWith("next")) {
        waiting = move;
        say("Devamı yükleniyor…");
      }
    };

    const press = iconName => buttons.find(button => button.viewerIcon === iconName)?.click();
    const onKeyDown = event => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
      const onButton = event.composedPath()[0].matches?.("button, a");
      /* While the open details box has the focus and is taller than its frame, these keys scroll it. */
      if (event.composedPath().includes(details) && details.scrollHeight > details.clientHeight &&
        [" ", "ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"].includes(key)) {
        event.stopPropagation();
        return;
      }
      if (key === " ") {
        if (onButton) return;
        if (video?.controls && !event.repeat) {
          if (video.paused) video.play().catch(() => {});
          else video.pause();
        }
      } else if (VIEWER_KEYS[key]) go(VIEWER_KEYS[key]);
      else if (key === "Escape") {
        /* In full screen the browser leaves full screen first. */
        if (doc.fullscreenElement) return;
        if (!details.hidden) {
          event.preventDefault();
          help.click();
          help.focus();
          return;
        }
        close();
      }
      else if (key === "s" || key === "f") {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!event.repeat) press(key === "s" ? "download" : "frame");
        return;
      } else if (!["PageUp", "PageDown", "Home", "End"].includes(key)) return;
      /* Neither the gallery behind nor the video's own controls act on these keys. */
      event.preventDefault();
      event.stopPropagation();
    };
    catchKeys(tab);
    keyHandlers.set(tab, onKeyDown);

    /* A click on a button leaves the focus where it was, so Space still plays the video. */
    viewer.addEventListener("mousedown", event => {
      if (event.composedPath()[0].closest?.("button")) event.preventDefault();
    });
    stage.addEventListener("click", event => {
      if (event.target === stage) close();
    });

    const observer = new tab.MutationObserver(records => {
      if (records.some(record => record.type === "childList" && record.target !== tile || record.attributeName === "class" && record.target === main)) indexTiles();
      if (waiting && targetOf(waiting)) go(waiting);
      else {
        if (waiting && !main.dataset.loading) {
          waiting = null;
          say("");
        }
        update();
      }
    });
    observer.observe(main, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-loading", "class"] });

    /* All at once: the dialog's own close event can come late, and until then the viewer would
       stay in the page and keep the next one from opening. */
    const close = () => {
      if (!viewer.isConnected) return;
      stopVideo();
      observer.disconnect();
      keyHandlers.set(tab, null);
      tab.removeEventListener("resize", onResize);
      viewer.close();
      viewer.remove();
      tile.scrollIntoView({ block: "nearest" });
      if (keyboardOpen) expandOf(tile)?.focus({ preventScroll: true });
    };
    /* Closed by the browser, as with the back gesture on a phone. */
    viewer.addEventListener("cancel", event => {
      event.preventDefault();
      close();
    });
    viewer.addEventListener("close", close);

    doc.body.append(viewer);
    viewer.showModal();
    /* Or the first button would have the focus, and Space would press it. */
    viewer.focus();
    show(firstTile);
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
    const path = username ? kind + "/" + username : kind;
    if (!window.open(GALLERY_PAGE + path, "_blank")) showError(window, POPUPS_BLOCKED);
  }

  /* The gallery or tracker this tab's address asks for:
     { kind: "posts" | "reels" | "highlights" | "stories" | "follows" | "counts", username }, or null. */
  function galleryOfPage() {
    if (!onGalleryPath()) return null;
    const full = location.hash;
    const [, kind, username] = full.match(/^#instagram-downloader\/(posts|reels|highlights)\/([A-Za-z0-9._]+)\/?$/) || [];
    if (kind) return { kind, username };
    const storiesMatch = full.match(/^#instagram-downloader\/stories(?:\/([A-Za-z0-9._]+))?\/?$/);
    if (storiesMatch) return { kind: "stories", username: storiesMatch[1] || null };
    const followsMatch = full.match(/^#instagram-downloader\/follows(?:\/(id:\d+|[A-Za-z0-9._]+))?\/?$/);
    if (followsMatch) return { kind: "follows", username: followsMatch[1] || null };
    const countsMatch = full.match(/^#instagram-downloader\/counts(?:\/(id:\d+|[A-Za-z0-9._]+))?\/?$/);
    if (countsMatch) return { kind: "counts", username: countsMatch[1] || null };
    return null;
  }

  function showGalleryOfPage({ kind, username }) {
    showLoading(window, true);
    if (kind === "follows") {
      if (!window.__ftHashBound) {
        window.__ftHashBound = true;
        window.addEventListener("hashchange", () => {
          const next = galleryOfPage();
          if (next?.kind !== "follows") return;
          if (window.__ftMayLeave && !window.__ftMayLeave()) {
            history.replaceState(history.state, "", window.__ftProfileHash);
            return;
          }
          showFollowTracker(window, next.username);
        });
      }
      showFollowTracker(window, username);
      return;
    }
    if (kind === "counts") {
      if (!window.__pcHashBound) {
        window.__pcHashBound = true;
        window.addEventListener("hashchange", () => {
          const next = galleryOfPage();
          if (next?.kind === "counts") showProfileCounts(window, next.username);
        });
      }
      showProfileCounts(window, username);
      return;
    }
    if (kind === "stories") {
      if (!window.__igStoriesHashBound) {
        window.__igStoriesHashBound = true;
        window.addEventListener("hashchange", () => {
          const next = galleryOfPage();
          if (next?.kind === "stories") {
            showSecretStories(window, next.username).catch(error => reportInTab(window, error, "Hikâyeler yüklenemedi."));
          }
        });
      }
      showSecretStories(window, username).catch(error => reportInTab(window, error, "Hikâyeler yüklenemedi."));
      return;
    }
    const shown = kind === "highlights" ? showAllHighlights(window, username, savedCircles(username))
      : showAllPosts(window, username, kind);
    shown.catch(error => reportInTab(window, error, kind === "highlights" ? "Öne çıkanlar yüklenemedi." : "Gönderiler yüklenemedi."));
  }

  /* Turns a loading tab into an empty gallery page with a heading (whose content it is, base, then
     what it holds), a link to the profile and a status line. */
  function galleryPage(tab, username, base, what) {
    const doc = tab.document;
    ftPrepareViewport(doc);
    doc.querySelector(".viewer")?.close?.();
    doc.title = username ? username + " · " + what : what;
    doc.body.removeAttribute("style");
    doc.body.textContent = "";
    let style = doc.head.querySelector("style[data-ig-gallery]");
    if (!style) {
      style = doc.createElement("style");
      style.setAttribute("data-ig-gallery", "");
      doc.head.append(style);
    }
    style.textContent = GALLERY_CSS + VIEWER_CSS;
    ftApplyTheme(doc);
    tab.__igThemeSyncStop?.();
    tab.__igThemeSyncStop = ftBindThemeLiveSync(tab);
    const main = doc.createElement("main");
    /* Until everything is loaded or loading has failed (reportInTab); the viewer looks at it. */
    main.dataset.loading = "true";
    const h1 = doc.createElement("h1");
    h1.textContent = username ? base + " · " + what : what;
    if (username) {
      const profile = doc.createElement("a");
      profile.href = "https://www.instagram.com/" + username + "/";
      profile.target = "_blank";
      profile.rel = "noopener";
      profile.title = "Profili Instagram'da aç";
      profile.textContent = "Profil ↗";
      h1.append(profile);
    }
    const top = doc.createElement("div");
    top.className = "top";
    top.append(h1, gallerySettings(doc));
    tab.__igMenuStop?.();
    tab.__igMenuStop = ftBindMenuClosing(doc);
    const status = doc.createElement("div");
    status.className = "status";
    status.setAttribute("role", "status");
    main.append(top, status);
    doc.body.append(main);
    return { doc, main, h1, status };
  }

  /* A row of options of which exactly one is chosen: [[value, text], …]. Returns the row, with
     choose(value) to set it without calling onChange and setCount(value, n), which shows how many
     items an option has and turns it off at 0. */
  function choiceGroup(doc, name, label, options, value, onChange) {
    const group = doc.createElement("div");
    group.className = "choices";
    group.setAttribute("role", "radiogroup");
    group.setAttribute("aria-label", label);
    const inputs = new Map();
    for (const [key, text] of options) {
      const choice = doc.createElement("label");
      choice.className = "choice";
      const input = doc.createElement("input");
      input.type = "radio";
      input.name = name;
      input.value = key;
      input.checked = key === value;
      input.addEventListener("change", () => onChange(key));
      const count = doc.createElement("span");
      count.className = "choice-count";
      choice.append(input, text, count);
      inputs.set(key, { input, count });
      group.append(choice);
    }
    group.choose = key => {
      inputs.get(key).input.checked = true;
    };
    group.setCount = (key, number) => {
      const { input, count } = inputs.get(key);
      count.textContent = number;
      input.disabled = !number;
    };
    return group;
  }

  /* The gallery pages' settings menu: the theme, and how the page is used. */
  function gallerySettings(doc) {
    const line = (className, text) => ftElement(doc, "div", className, text);
    const theme = choiceGroup(doc, "ig-theme", "Tema", [["auto", "Oto"], ["light", "Açık"], ["dark", "Koyu"]],
      ftGetThemeMode(), mode => {
        ftSetThemeMode(mode);
        ftApplyTheme(doc);
      });
    theme.dataset.themeChoice = "";
    return ftMakeMenu(doc, [
      line("menu-title", "Tema"), theme, line("menu-text", "Oto, Instagram'ın temasını izler."),
      line("menu-title", "Kullanım"),
      line("menu-text", "Büyütmek veya oynatmak için tıkla."),
      line("menu-text", "← → fotoğraf ve videolar, ↑ ↓ gönderiler veya öne çıkanlar arasında gezer."),
      line("menu-text", "Boşluk oynatır veya duraklatır, S indirir, Esc kapatır."),
      line("menu-text", "İndirme düğmesi üzerine gelince, dokunmatik ekranda ••• ile görünür."),
    ], "Ayarlar");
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
      thumb.alt = "";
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

  /* Saves these tiles one after another; one that fails doesn't stop the rest. onStep(n) is called
     before the nth and may return false to stop there. Returns the tiles that failed. */
  async function saveTiles(tab, tiles, onStep = null) {
    const failed = [];
    for (const [index, tile] of tiles.entries()) {
      if (tab.closed || onStep?.(index + 1) === false) break;
      try {
        await tile.save();
      } catch (error) {
        console.error("[Instagram Downloader]", error);
        failed.push(tile);
      }
      await waitIn(tab, 400);
    }
    return failed;
  }

  /* A button in a section's heading that downloads every tile of the section, one after another;
     one that fails doesn't stop the rest. */
  function addDownloadAll(tab, entry, label) {
    const host = makeHost(tab, PILL_CSS, [["tab heading", [["download", label, async () => {
      const all = [...entry.grid.querySelectorAll(".tile")];
      const failed = await saveTiles(tab, all);
      if (failed.length) throw new Error(all.length + " dosyadan " + failed.length + " tanesi indirilemedi.");
    }]]]]);
    host.style.marginLeft = "auto";
    entry.head.append(host);
  }

  /* Shows why a gallery couldn't be (fully) loaded, in its status line. */
  function reportInTab(tab, error, fallback) {
    console.error("[Instagram Downloader]", error);
    if (tab.closed) return;
    delete tab.document.querySelector("main")?.dataset.loading;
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
    const { doc, main, status } = galleryPage(tab, username, base, "Öne çıkanlar");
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
    const fill = async (entry, node) => {
      stories += fillHighlightSection(tab, entry, node, base);
      const coverName = base + " öne çıkan" + (cleanName(node.title) ? " " + cleanName(node.title) : "") + " kapak";
      const fallback = node.cover_media?.cropped_image_version?.url || null;
      const coverUrl = (await highlightCoverUrl(entry.id, entry.picture || fallback)) || fallback;
      if (coverUrl && !tab.closed) entry.grid.prepend(mediaTile(tab, { image: coverUrl }, coverName, "Kapak"));
    };
    const retry = entry => {
      entry.count.textContent = "Yüklenemedi. ";
      entry.count.append(ftButton(doc, "Tekrar dene", async () => {
        entry.count.textContent = "Yükleniyor…";
        const nodes = await fetchHighlightReels([entry.id], tab).catch(() => []);
        const node = nodes.find(item => item.id === "highlight:" + entry.id);
        if (!node) return retry(entry);
        await fill(entry, node);
        if (!main.dataset.loading) status.textContent = sections.length + " öne çıkan · " + stories + " hikâye";
      }, "ft-btn"));
    };
    for (let start = 0; start < sections.length; start += HIGHLIGHTS_PER_REQUEST) {
      if (tab.closed) return;
      const batch = sections.slice(start, start + HIGHLIGHTS_PER_REQUEST);
      status.textContent = "Öne çıkanlar yükleniyor… " + start + " / " + sections.length;
      for (const entry of batch) entry.count.textContent = "Yükleniyor…";
      let nodes;
      try {
        nodes = await fetchHighlightReels(batch.map(entry => entry.id), tab);
      } catch (error) {
        for (const entry of sections.slice(start)) retry(entry);
        throw error;
      }
      for (const entry of batch) {
        const node = nodes.find(reel => reel.id === "highlight:" + entry.id);
        if (!node) retry(entry);
        else await fill(entry, node);
      }
      if (start + HIGHLIGHTS_PER_REQUEST < sections.length) await waitIn(tab, HIGHLIGHTS_PAUSE);
    }
    delete main.dataset.loading;
    status.textContent = sections.length + " öne çıkan · " + stories +
      " hikâye";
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
      let name = prefix + " " + fileStamp(media.taken || new Date());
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

  /* ---------- Secret stories in one tab ---------- */

  /* Extracts a valid Instagram username from a plain handle, @handle, profile URL or story URL.
     Highlight URLs and reserved paths return null. */
  function parseStoryUsername(raw) {
    let text = String(raw || "").trim();
    if (!text) return null;
    if (/^(?:https?:\/\/)?(?:www\.|m\.)?instagram\.com\//i.test(text)) {
      try {
        const url = new URL(/^https?:\/\//i.test(text) ? text : "https://" + text);
        const path = url.pathname;
        if (/^\/stories\/highlights\//i.test(path)) return null;
        const story = path.match(/^\/stories\/([A-Za-z0-9._]{1,30})(?:\/|$)/);
        if (story) text = story[1];
        else {
          const profile = path.match(/^\/([A-Za-z0-9._]{1,30})(?:\/|$)/);
          text = profile ? profile[1] : "";
        }
      } catch (error) {
        return null;
      }
    }
    text = text.replace(/^@+/, "").trim();
    if (!/^[A-Za-z0-9._]{1,30}$/.test(text) || RESERVED_PATHS.includes(text.toLowerCase())) return null;
    return text;
  }

  /* Relative age plus clock time for active stories ("3 sa önce · 19:42"). */
  function formatStoryTime(taken, now = Date.now()) {
    if (!taken) return "";
    const diffSec = Math.max(0, Math.floor((now - taken.getTime()) / 1000));
    const diffMin = Math.floor(diffSec / 60);
    const diffHour = Math.floor(diffMin / 60);
    if (diffHour >= 24) return taken.toLocaleString("tr-TR");
    const pad = n => String(n).padStart(2, "0");
    const clock = pad(taken.getHours()) + ":" + pad(taken.getMinutes());
    const rel = diffMin < 1 ? "Az önce" : diffMin < 60 ? diffMin + " dk önce" : diffHour + " sa önce";
    return rel + " · " + clock;
  }

  /* Whether a list of story items holds at least one photo or video. */
  function hasStoryMediaItems(items) {
    return Array.isArray(items) && items.some(item => item && typeof item === "object" &&
      (item.image_versions2?.candidates?.length || item.video_versions?.length || item.video_dash_manifest));
  }

  /* Picks the matching active user story reel (never a highlight) from a list of reel objects. */
  function pickUserStoryReel(reels, username, userId) {
    const id = userId ? String(userId) : "";
    const uname = username ? String(username).toLowerCase() : "";
    for (const reel of reels || []) {
      if (!reel || typeof reel !== "object" || !hasStoryMediaItems(reel.items)) continue;
      if (String(reel.id || "").startsWith("highlight:")) continue;
      const reelUserId = String(reel.user?.pk ?? reel.user?.id ?? "");
      const reelUsername = String(reel.user?.username || "").toLowerCase();
      const idMatch = !!id && (String(reel.id || "") === id || reelUserId === id);
      const nameMatch = !!uname && reelUsername === uname;
      if (idMatch || nameMatch) return reel;
    }
    return null;
  }

  /* Extracts an active user story reel from raw SSR HTML (<script type="application/json">) without
     executing scripts or opening Instagram's story player. */
  function extractStoryReelFromHtml(html, username, userId) {
    let found = null;
    let sawStoriesPayload = false;
    const scriptRe = /<script\b[^>]*type=["']application\/json["'][^>]*>([\s\S]*?)<\/script>/gi;
    let match;
    while (!found && (match = scriptRe.exec(html))) {
      const body = match[1];
      if (!body || (!body.includes("reels_media") && !body.includes("image_versions2") && !body.includes("video_versions"))) continue;
      let parsed;
      try {
        parsed = JSON.parse(body);
      } catch (error) {
        continue;
      }
      const seen = new Set();
      const walk = (value, depth) => {
        if (found || !value || typeof value !== "object" || depth > 60 || seen.has(value) || seen.size > 20000) return;
        seen.add(value);
        if (Array.isArray(value)) {
          for (const item of value) walk(item, depth + 1);
          return;
        }
        if (value.xdt_api__v1__feed__reels_media && typeof value.xdt_api__v1__feed__reels_media === "object") {
          sawStoriesPayload = true;
          const list = value.xdt_api__v1__feed__reels_media.reels_media;
          if (Array.isArray(list)) {
            found = pickUserStoryReel(list, username, userId);
            if (found) return;
          }
        }
        if (Array.isArray(value.xdt_api__v1__feed__reels_media__connection?.edges)) {
          sawStoriesPayload = true;
          const list = value.xdt_api__v1__feed__reels_media__connection.edges.map(edge => edge?.node).filter(Boolean);
          found = pickUserStoryReel(list, username, userId);
          if (found) return;
        }
        if (Array.isArray(value.reels_media)) {
          sawStoriesPayload = true;
          found = pickUserStoryReel(value.reels_media, username, userId);
          if (found) return;
        }
        if (Array.isArray(value.items)) {
          found = pickUserStoryReel([value], username, userId);
          if (found) return;
        }
        for (const key in value) walk(value[key], depth + 1);
      };
      walk(parsed, 0);
    }
    return { reel: found, sawStoriesPayload };
  }

  /* Reads a user's active stories using strictly read-only endpoints (never calls Instagram's story
     viewer or any seen mutation): GraphQL reels_media connection -> REST feed/reels_media ->
     raw HTML text of /stories/<username>/. */
  async function fetchUserStories(username, user, tab) {
    if (user?.is_private && !user.followed_by_viewer) {
      const viewer = await ftEnsureViewerId().catch(() => null);
      if (!viewer || String(user.id) !== String(viewer)) {
        return { restricted: true, reel: null, items: [], source: "private" };
      }
    }
    let gotEmptyAnswer = false;
    let lastError = null;

    if (user?.id) {
      try {
        const connection = await graphqlConnection(HIGHLIGHTS_QUERY, {
          initial_reel_id: String(user.id),
          reel_ids: [String(user.id)],
          first: 1,
          __relay_internal__pv__PolarisCommunityNoteStoriesLabelEnabledrelayprovider: true,
        }, "bu profilin hikâyelerini", tab);
        const nodes = (connection.edges || []).map(edge => edge?.node).filter(Boolean);
        const reel = pickUserStoryReel(nodes, username, user.id);
        if (reel) return { restricted: false, reel, items: reel.items, source: "graphql" };
        gotEmptyAnswer = true;
      } catch (error) {
        if (/çok fazla istek|429/i.test(error?.message || "")) throw error;
        lastError = error;
      }
    }

    if (user?.id) {
      try {
        const response = await fetch("/api/v1/feed/reels_media/?reel_ids=" + encodeURIComponent(String(user.id)), {
          credentials: "same-origin",
          headers: ftApiHeaders(),
        });
        ftRememberWwwClaim(response);
        if (response.status === 429) {
          throw new Error("Instagram çok fazla istek nedeniyle bir süre yanıt vermiyor. Birkaç dakika sonra yeniden dene.");
        }
        if (response.ok) {
          let data = null;
          try {
            data = JSON.parse((await response.text()).replace(/^for \(;;\);/, ""));
          } catch (ignored) {}
          if (data && data.status !== "fail") {
            const list = [];
            if (data.reels && typeof data.reels === "object") list.push(...Object.values(data.reels));
            if (Array.isArray(data.reels_media)) list.push(...data.reels_media);
            const reel = pickUserStoryReel(list, username, user.id);
            if (reel) return { restricted: false, reel, items: reel.items, source: "rest" };
            if (data.reels || Array.isArray(data.reels_media)) gotEmptyAnswer = true;
          }
        }
      } catch (error) {
        if (/çok fazla istek|429/i.test(error?.message || "")) throw error;
        lastError = error;
      }
    }

    try {
      const response = await fetch("/stories/" + encodeURIComponent(username) + "/", {
        credentials: "include",
        headers: { Accept: "text/html,application/xhtml+xml" },
      });
      if (response.status === 429) {
        throw new Error("Instagram çok fazla istek nedeniyle bir süre yanıt vermiyor. Birkaç dakika sonra yeniden dene.");
      }
      const finalPath = response.url ? pathOf(response.url) || "" : "";
      if (/^\/accounts\/login\b/i.test(finalPath)) {
        throw new Error("Instagram oturumu okunamadı. Sayfayı yenileyip yeniden dene.");
      }
      if (finalPath && !/^\/stories\//i.test(finalPath)) {
        return { restricted: false, reel: null, items: [], source: "page-redirect" };
      }
      if (response.ok) {
        const html = await response.text();
        const { reel, sawStoriesPayload } = extractStoryReelFromHtml(html, username, user?.id || null);
        if (reel) return { restricted: false, reel, items: reel.items, source: "page" };
        if (sawStoriesPayload) gotEmptyAnswer = true;
      }
    } catch (error) {
      if (/çok fazla istek|429|oturumu okunamadı/i.test(error?.message || "")) throw error;
      lastError = error;
    }

    if (gotEmptyAnswer) return { restricted: false, reel: null, items: [], source: "empty" };
    throw lastError || new Error(user ? "Instagram bu profilin hikâyelerini vermedi." : "Bu profil bulunamadı veya Instagram hikâye verisini vermedi.");
  }

  /* The username in the current /stories/<username>/... address (excluding highlights), or null. */
  const storyPageUsername = () => {
    const match = location.pathname.match(/^\/stories\/(?!highlights\/)([A-Za-z0-9._]{1,30})(?:\/|$)/);
    return match ? parseStoryUsername(match[1]) : null;
  };

  /* Pauses Instagram's active story viewer if it is currently playing, so opening a neighbor's
     story in a stealth tab won't let the background tab auto-advance into it and mark it seen. */
  const PAUSE_LABEL = /^(pause|duraklat|pausar|mettre en pause|pausieren|metti in pausa|pauzeren|wstrzymaj|приостановить|一時停止|일시 중지)$/i;
  function pauseActiveStory() {
    for (const node of document.querySelectorAll('svg[aria-label], button[aria-label], [role="button"][aria-label]')) {
      if (!PAUSE_LABEL.test((node.getAttribute("aria-label") || "").trim())) continue;
      if (!isShown(node, false)) continue;
      const button = node.closest('button, [role="button"]') || node;
      button.click();
      return true;
    }
    return false;
  }

  /* Opens a standalone tab for watching a profile's active stories without marking them seen. */
  function openSecretStories(username) {
    const clean = parseStoryUsername(username);
    if (AUTO_START) {
      openGalleryPage("stories", clean || "");
      return;
    }
    const target = clean || parseStoryUsername(prompt("Hikâyelerini gizli izlemek istediğin kullanıcı adı:", "") || "");
    if (!target) return;
    const tab = openLoadingTab();
    if (!tab) return;
    showLoading(tab, true);
    showSecretStories(tab, target).catch(error => reportInTab(tab, error, "Hikâyeler yüklenemedi."));
  }

  /* Renders the standalone anonymous story viewer tab. When username is null, shows a lookup form
     for entering any handle or profile/story URL. */
  async function showSecretStories(tab, username, { fresh = false } = {}) {
    const clean = parseStoryUsername(username);
    const runId = (tab.__igStoriesRun = (tab.__igStoriesRun || 0) + 1);
    const stale = () => tab.closed || tab.__igStoriesRun !== runId;
    const { doc, main, h1, status } = galleryPage(tab, clean, clean || "", clean ? "Hikâyeler (gizli)" : "Hikâyeleri gizli izle");

    const form = doc.createElement("form");
    form.className = "story-lookup";
    const input = doc.createElement("input");
    input.type = "text";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.placeholder = clean ? "Başka kullanıcı adı veya bağlantı…" : "Kullanıcı adı (@ olmadan) veya profil/hikâye bağlantısı";
    input.setAttribute("aria-label", "Kullanıcı adı veya bağlantı");
    const submit = doc.createElement("button");
    submit.type = "submit";
    submit.className = "ft-btn";
    submit.textContent = "Gizli izle";
    form.append(input, submit);
    if (clean) {
      const refresh = doc.createElement("button");
      refresh.type = "button";
      refresh.className = "ft-btn";
      refresh.textContent = "Yenile";
      refresh.addEventListener("click", () => {
        showSecretStories(tab, clean, { fresh: true }).catch(error => {
          if (!stale()) reportInTab(tab, error, "Hikâyeler yüklenemedi.");
        });
      });
      form.append(refresh);
    }
    form.addEventListener("submit", event => {
      event.preventDefault();
      const next = parseStoryUsername(input.value);
      if (!next) {
        status.textContent = "Geçerli bir Instagram kullanıcı adı veya profil/hikâye bağlantısı gir.";
        input.focus();
        return;
      }
      if (AUTO_START && onGalleryPath()) {
        const targetHash = "#instagram-downloader/stories/" + next;
        if (tab.location.hash === targetHash) {
          showSecretStories(tab, next, { fresh: true }).catch(error => reportInTab(tab, error, "Hikâyeler yüklenemedi."));
        } else {
          tab.location.hash = targetHash;
        }
      } else {
        showSecretStories(tab, next, { fresh: true }).catch(error => reportInTab(tab, error, "Hikâyeler yüklenemedi."));
      }
    });
    status.after(form);

    if (!clean) {
      delete main.dataset.loading;
      status.textContent = "Instagram'ın hikâye oynatıcısı açılmaz; karşı tarafa görüldü bilgisi gönderilmez. Açık hesaplar ve takip ettiğin gizli hesaplar için çalışır.";
      input.focus();
      return;
    }

    status.textContent = "Hikâyeler gizlice yükleniyor…";
    if (fresh) {
      profileInfos.delete(clean);
      profilePages.delete(clean);
    }
    const user = await profileInfo(clean).catch(() => null);
    if (stale()) return;

    let result;
    try {
      result = await fetchUserStories(clean, user, tab);
    } catch (error) {
      if (!stale()) reportInTab(tab, error, "Hikâyeler yüklenemedi.");
      return;
    }
    if (stale()) return;

    const ownerUser = user || result.reel?.user || null;
    const base = await fileBase(clean, ownerUser ? { user: ownerUser } : null);
    if (stale()) return;
    if (h1.firstChild?.nodeType === 3) h1.firstChild.textContent = base + " · Hikâyeler (gizli)";

    if (result.restricted) {
      delete main.dataset.loading;
      status.textContent = "Bu gizli bir hesap; hikâyelerini görmek için takip ediyor olman gerekir.";
      return;
    }

    const items = result.items || [];
    if (!items.length) {
      delete main.dataset.loading;
      status.textContent = "Bu profilin şu an aktif hikâyesi yok.";
      return;
    }

    const hasBesties = items.some(item => item?.audience === "besties");
    const picture = ownerUser?.hd_profile_pic_url_info?.url || ownerUser?.profile_pic_url_hd || ownerUser?.profile_pic_url || null;
    const entry = gallerySection(doc, main, {
      picture,
      title: base,
      sub: items.length + " aktif hikâye" + (hasBesties ? " · Yakın Arkadaşlar dâhil" : ""),
    });

    const used = new Map();
    const tiles = items.map(item => {
      const media = storyMedia(item);
      media.whenText = formatStoryTime(media.taken);
      /* Prefer the exact string ID when a numeric pk has lost precision. An empty override
         hides the viewer link if the specific story cannot be identified. */
      const pk = [item.pk, item.id].filter(value => typeof value === "string" || Number.isSafeInteger(value))
        .map(value => String(value).split("_")[0]).find(value => /^[1-9]\d*$/.test(value));
      media.storyLink = pk ? "https://www.instagram.com/stories/" + clean + "/" + pk + "/" : "";
      const isBesties = item?.audience === "besties";
      if (!media.video && (item?.media_type === 2 || item?.video_dash_manifest)) {
        media.load = async () => {
          const loaded = /^\d+$/.test(pk) ? (await fetchMediaInfo(pk))[0] : null;
          const resolved = loaded && storyMedia(loaded);
          const url = resolved?.video || (item.video_dash_manifest ? bestDashUrl(item.video_dash_manifest) : null);
          if (!url) throw new Error("Bu hikâyenin videosu yüklenemedi.");
          media.video = url;
          if (!media.image && resolved?.image) media.image = resolved.image;
        };
      }
      const isVideo = !!(media.video || media.load);
      let name = base + " hikâye " + fileStamp(media.taken || new Date());
      const repeat = (used.get(name) || 0) + 1;
      used.set(name, repeat);
      if (repeat > 1) name += " " + repeat;
      /* Download history keeps the profile link, independent of the viewer action. */
      const details = {
        owner: ownerUser?.username || clean,
        name: ownerUser?.full_name || "",
        text: isBesties ? "Aktif hikâye · Yakın Arkadaşlar" : "Aktif hikâye",
        kind: isVideo ? "Hikâye videosu" : "Hikâye fotoğrafı",
        link: "https://www.instagram.com/" + clean + "/",
      };
      const label = isVideo ? (isBesties ? "Video · Yakın Arkadaşlar" : "Video") : (isBesties ? "Yakın Arkadaşlar" : "");
      /* The object itself, not a copy: media.load fills in its video. */
      return mediaTile(tab, Object.assign(media, { details }), name, label, { story: true, besties: isBesties });
    });
    entry.grid.append(...tiles);

    if (tiles.length > 1) {
      const downloadAll = doc.createElement("button");
      downloadAll.type = "button";
      downloadAll.className = "ft-btn";
      const idleLabel = "Tümünü indir (" + tiles.length + ")";
      downloadAll.textContent = idleLabel;
      downloadAll.addEventListener("click", async () => {
        if (downloadAll.disabled) return;
        downloadAll.disabled = true;
        let failed = 0;
        let done = 0;
        for (const tile of tiles) {
          if (stale()) break;
          done++;
          downloadAll.textContent = "İndiriliyor " + done + "/" + tiles.length + "…";
          try {
            await tile.save();
          } catch (error) {
            failed++;
          }
          if (done < tiles.length) await waitIn(tab, 400);
        }
        if (stale()) return;
        downloadAll.disabled = false;
        downloadAll.textContent = idleLabel;
        if (failed) status.textContent = tiles.length + " dosyadan " + failed + " tanesi indirilemedi.";
      });
      form.append(downloadAll);
    }

    delete main.dataset.loading;
    status.textContent = items.length + " aktif hikâye · Gizli izleme";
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

  /* The request of a profile's Reels tab, which also lists the Reels left out of the posts grid.
     It gives each Reel's cover but not its date, caption or video address. */
  const REELS_QUERY = {
    docId: "41670553525877470",
    name: "PolarisProfileReelsTabContentQuery_connection",
    root: "fetch__XDTUserDict",
    field: "clips_connection",
  };

  async function fetchReelsPage(username, after, tab) {
    const id = (await profileInfo(username))?.id;
    if (!id) throw new Error("Instagram bu profilin Reels'lerini vermedi.");
    return graphqlConnection(REELS_QUERY, {
      after,
      data: { include_feed_video: true, page_size: 12, target_user_id: id },
      first: 12,
      showProductTagBadge: true,
      id,
      __relay_internal__pv__PolarisProductTagIndicatorEnabledrelayprovider: true,
      __relay_internal__pv__PolarisShortDramaEnabledrelayprovider: true,
    }, "bu profilin Reels'lerini", tab);
  }

  /* When a post was published, in seconds. Without a date, when its ID was made: an ID holds the
     milliseconds since Instagram's own epoch, usually a few minutes before publishing. */
  function postTime(node) {
    if (node.taken_at) return node.taken_at;
    const pk = String(node.pk || String(node.id || "").split("_")[0]);
    return /^\d+$/.test(pk) ? Math.round((Number(BigInt(pk) >> 23n) + 1314220021721) / 1000) : 0;
  }

  /* A list read page by page: its pinned items apart from the rest, which are newest first. */
  function pagedPosts(fetchPage, tab) {
    const list = { pinned: [], queue: [], more: true };
    let after = null;
    let readAt = 0;
    /* Reads on until an item that isn't pinned is at hand or the list ends. */
    list.fill = async () => {
      while (!list.queue.length && list.more && !tab.closed) {
        const pause = readAt + POSTS_PAUSE - Date.now();
        if (pause > 0) await waitIn(tab, pause);
        const { edges, page_info: info } = await fetchPage(after);
        readAt = Date.now();
        for (const { node } of edges) {
          const post = node?.media || node;
          if (!post) continue;
          const pinned = post.timeline_pinned_user_ids?.length || post.clips_tab_pinned_user_ids?.length;
          (pinned ? list.pinned : list.queue).push(post);
          list.onPost?.(post);
        }
        after = info?.end_cursor || null;
        list.more = !!info?.has_next_page && !!after;
      }
    };
    return list;
  }

  /* The profile's posts and the Reels that are only on its Reels tab, as one list: next() gives
     the next post, or null at the end. Pinned posts come first, then everything from new to old.
     A Reel that is on the posts grid too comes from there, as that has its date and video. A Reel's
     ID is never newer than its publishing date, so by its turn the grid has been read past it.
     If the Reels tab can't be read, the posts go on without it (reelsError). */
  function profilePosts(username, kind, tab) {
    const grid = kind === "reels" ? null : pagedPosts(after => fetchPostsPage(username, after, tab), tab);
    const reels = pagedPosts(after => fetchReelsPage(username, after, tab), tab);
    const onGrid = new Set();
    const given = new Set();
    if (grid) grid.onPost = post => onGrid.add(post.code);
    const source = { reelsError: null, retryReels() {
      source.reelsError = null;
      reels.more = true;
    } };
    const take = list => {
      const post = list.shift();
      given.add(post.code);
      return post;
    };
    const fillReels = () => reels.fill().catch(error => {
      if (!grid) throw error;
      console.warn("[Instagram Downloader] couldn't read the Reels tab", error);
      source.reelsError = error;
      reels.more = false;
    });
    source.next = async () => {
      for (;;) {
        const reads = await Promise.allSettled([grid?.fill(), fillReels()]);
        const failed = reads.find(read => read.status === "rejected");
        if (failed) throw failed.reason;
        if (tab.closed) return null;
        if (!grid) {
          const list = [reels.pinned, reels.queue].find(items => items.length);
          return list ? take(list) : null;
        }
        if (grid.pinned.length) return take(grid.pinned);
        /* On this page a Reel pinned on the Reels tab takes its place by date. */
        const fromReels = [reels.queue, reels.pinned].filter(items => items.length)
          .sort((a, b) => postTime(b[0]) - postTime(a[0]))[0];
        const fromGrid = grid.queue.length ? grid.queue : null;
        if (!fromReels && !fromGrid) return null;
        /* An old post moved up the grid counts as new as the posts read after it, or every Reel
           newer than it would come first. */
        const gridTime = fromGrid ? Math.max(...fromGrid.map(postTime)) : 0;
        if (fromReels && (!fromGrid || postTime(fromReels[0]) > gridTime)) {
          if (onGrid.has(fromReels[0].code) || given.has(fromReels[0].code)) fromReels.shift();
          else return take(fromReels);
        } else if (given.has(fromGrid[0].code)) fromGrid.shift();
        else return take(fromGrid);
      }
    };
    return source;
  }

  /* Opens a tab with the profile's posts, newest first (pinned posts first, as on the profile): a
     section per post with every one of its photos and videos at full resolution, so a
     multi-photo post shows all its photos side by side. Reels that are only on the Reels tab are
     among them. More posts load as the tab is scrolled down; a filter hides Reels or posts with a
     single photo or video. kind "reels": the Reels tab alone. */
  function openAllPosts(kind = "posts") {
    const username = profileOfPage();
    if (!username) return;
    if (AUTO_START) {
      openGalleryPage(kind, username);
      return;
    }
    const tab = openLoadingTab();
    if (!tab) return;
    showLoading(tab, true);
    showAllPosts(tab, username, kind).catch(error => reportInTab(tab, error, "Gönderiler yüklenemedi."));
  }

  /* Choosing several posts and saving them together, in the toolbar of the posts page: a button
     that starts it, and what replaces the rest of the toolbar meanwhile. While choosing, a click
     anywhere on a card chooses it instead of opening the viewer. Cards that couldn't be saved
     stay chosen, so pressing the button again tries them once more. */
  function postPicker(tab, main, list) {
    const doc = tab.document;
    let saving = false;
    let stopped = false;
    const picks = () => [...list.querySelectorAll(".pick:checked")];
    const tilesOf = pick => [...pick.closest(".post").querySelectorAll(".tile")];
    const panel = ftElement(doc, "div", "picking");
    const count = ftElement(doc, "span", "picking-count");
    count.setAttribute("role", "status");
    const refresh = () => {
      const chosen = picks();
      const files = chosen.reduce((sum, pick) => sum + tilesOf(pick).length, 0);
      count.textContent = chosen.length ? chosen.length + " gönderi · " + files + " dosya" : "İndirilecek gönderileri seç";
      save.disabled = !chosen.length;
    };
    const setPicking = on => {
      main.classList.toggle("selecting", on);
      /* The viewer, which uses the same place for its keys, can't be open meanwhile. */
      catchKeys(tab);
      keyHandlers.set(tab, on ? event => {
        if (event.key === "Escape" && !event.repeat && !saving && !doc.querySelector(".ft-menu[open]")) setPicking(false);
      } : null);
      panel.hidden = !on;
      for (const pick of picks()) pick.checked = false;
      refresh();
      (on ? cancel : start).focus({ preventScroll: true });
    };
    const start = ftButton(doc, "Seç", () => setPicking(true), "ft-btn");
    start.title = "Birden fazla gönderi seçip birlikte indir";
    const save = ftButton(doc, "İndir", async () => {
      if (saving) return;
      const chosen = picks();
      const tiles = chosen.flatMap(tilesOf);
      saving = true;
      stopped = false;
      doc.querySelector("[data-instagram-downloader-error]")?.remove();
      save.disabled = true;
      cancel.textContent = "Durdur";
      for (const pick of list.querySelectorAll(".pick")) pick.disabled = true;
      let reached = 0;
      const failed = await saveTiles(tab, tiles, number => {
        if (stopped) return false;
        reached = number;
        count.textContent = "İndiriliyor " + number + "/" + tiles.length + "…";
      });
      if (tab.closed) return;
      saving = false;
      cancel.textContent = "Vazgeç";
      for (const pick of list.querySelectorAll(".pick")) pick.disabled = false;
      const left = new Set([...failed, ...tiles.slice(reached)]);
      for (const pick of chosen) pick.checked = tilesOf(pick).some(tile => left.has(tile));
      if (left.size) refresh();
      else setPicking(false);
      if (failed.length) showError(tab, tiles.length + " dosyadan " + failed.length + " tanesi indirilemedi. Eksik kalan gönderiler seçili duruyor.");
    }, "ft-btn primary");
    const cancel = ftButton(doc, "Vazgeç", () => {
      if (saving) {
        stopped = true;
        count.textContent = "Durduruluyor…";
      } else setPicking(false);
    }, "ft-btn");
    panel.append(count, save, cancel);
    panel.hidden = true;
    list.addEventListener("click", event => {
      if (!main.classList.contains("selecting") || event.target.closest("a, details, .pick")) return;
      const pick = event.target.closest(".post")?.querySelector(".pick");
      if (!pick) return;
      event.preventDefault();
      event.stopPropagation();
      if (saving) return;
      pick.checked = !pick.checked;
      refresh();
    }, true);
    list.addEventListener("change", refresh);
    return [start, panel];
  }

  async function showAllPosts(tab, username, kind = "posts") {
    const base = await fileBase(username, null);
    if (tab.closed) return;
    const onlyReels = kind === "reels";
    const { doc, main, status } = galleryPage(tab, username, base, onlyReels ? "Reels" : "Gönderiler");

    /* One choice, not two switches: a Reel never has several photos, so hiding Reels would do
       nothing while only multi-photo posts are shown. */
    const applyFilter = value => {
      /* The first card in sight that stays shown keeps its place on the screen. */
      const hides = value === "no-reels" ? ".reel" : value === "only-multi" ? ".single" : ".none";
      const top = toolbar.getBoundingClientRect().bottom;
      const scrolled = list.getBoundingClientRect().top < top;
      const anchor = scrolled && [...list.children].find(card => !card.matches(hides) && card.getBoundingClientRect().bottom > top);
      const before = anchor && anchor.getBoundingClientRect().top;
      main.classList.toggle("no-reels", value === "no-reels");
      main.classList.toggle("only-multi", value === "only-multi");
      layoutPosts(list);
      checkFilters();
      if (anchor) tab.scrollBy(0, anchor.getBoundingClientRect().top - before);
      else if (scrolled) list.scrollIntoView();
    };
    const filter = choiceGroup(doc, "ig-posts", "Gösterilecek gönderiler",
      [["all", "Tümü"], ["no-reels", "Reels hariç"], ["only-multi", "Yalnızca çoklu"]], "all", applyFilter);
    const showCounts = () => {
      filter.setCount("all", posts);
      /* Without Reels it would be the same as "Tümü". */
      filter.setCount("no-reels", reels ? posts - reels : 0);
      filter.setCount("only-multi", multi);
    };
    /* Shown while posts are loaded but the filter hides every one of them. */
    const nothing = doc.createElement("div");
    nothing.className = "note";
    nothing.hidden = true;
    nothing.append("Yüklenen gönderilerin hiçbiri seçili filtreye uymuyor. ", ftButton(doc, "Tümünü göster", () => {
      filter.choose("all");
      applyFilter("all");
      filter.querySelector("input").focus();
    }, "ft-btn"));
    const checkFilters = () => {
      const shown = ".post" + (main.classList.contains("no-reels") ? ":not(.reel)" : "") + (main.classList.contains("only-multi") ? ".multi" : "");
      nothing.hidden = !list.children.length || !!list.querySelector(shown);
    };
    const list = doc.createElement("div");
    list.className = "posts";
    const toolbar = doc.createElement("div");
    toolbar.className = "toolbar";
    toolbar.append(...(onlyReels ? [] : [filter]), ...postPicker(tab, main, list));
    main.append(toolbar, list, nothing);
    tab.addEventListener("resize", () => layoutPosts(list));
    const end = doc.createElement("div");
    end.className = "note";
    end.setAttribute("role", "status");
    main.append(end);

    /* The next posts are asked for once the end of the list comes within a few screens. */
    const nearEnd = () => end.getBoundingClientRect().top < tab.innerHeight * 3;
    const source = profilePosts(username, kind, tab);
    const POSTS_AT_ONCE = 12;
    let posts = 0;
    let multi = 0;
    let reels = 0;
    const showStatus = () => {
      status.textContent = posts + (onlyReels ? " Reels yüklendi." : " gönderi yüklendi.") +
        (source.reelsError ? " Reels sekmesi okunamadı, yalnızca orada duran Reels'ler eksik olabilir: " + source.reelsError.message : "");
    };
    let recoveringReels = false;
    const loadMore = async () => {
      main.dataset.loading = "true";
      for (let finished = false; !finished;) {
        while (posts > 0 && !nearEnd()) {
          await waitIn(tab, 300);
          if (tab.closed) return;
        }
        end.textContent = "Daha fazla gönderi yükleniyor…";
        let failure = null;
        for (let added = 0; added < POSTS_AT_ONCE; added++) {
          let node = null;
          try {
            node = await source.next();
          } catch (error) {
            failure = error;
            break;
          }
          if (tab.closed) return;
          if (!node) {
            finished = true;
            break;
          }
          posts++;
          if (node.product_type === "clips") reels++;
          if (addPostCard(tab, list, node, base, onlyReels) > 1) multi++;
          if (recoveringReels) {
            const card = list.lastElementChild;
            const next = [...list.children].find(el => !el.dataset.pinned && Number(el.dataset.taken) < postTime(node));
            if (next) list.insertBefore(card, next);
          }
        }
        layoutPosts(list);
        showCounts();
        checkFilters();
        if (failure) {
          delete main.dataset.loading;
          status.textContent = posts + " gönderi yüklendi. " + failure.message;
          end.textContent = "Yükleme durdu. ";
          end.append(ftButton(doc, "Tekrar dene", () => {
            end.textContent = "";
            loadMore().catch(error => reportInTab(tab, error, "Gönderiler yüklenemedi."));
          }, "ft-btn"));
          return;
        }
        showStatus();
        end.textContent = "";
      }
      delete main.dataset.loading;
      if (source.reelsError) {
        end.textContent = "Reels sekmesi eksik. ";
        end.append(ftButton(doc, "Reels için tekrar dene", () => {
          recoveringReels = true;
          source.retryReels();
          end.textContent = "";
          loadMore().catch(error => reportInTab(tab, error, "Reels yüklenemedi."));
        }, "ft-btn"));
        return;
      }
      end.textContent = posts ? (onlyReels ? "Tüm Reels'ler bu kadar." : "Tüm gönderiler bu kadar.")
        : onlyReels ? "Bu profilde gösterilebilecek Reels yok." : "Bu profilde gösterilebilecek gönderi yok.";
    };
    return loadMore();
  }

  /* A post's card: one line with its date, how many photos and videos it has, a link to it and
     a button that downloads them all (the caption shows on hover), then each photo and video.
     Returns the number of photos and videos. onlyReels: on the page of the Reels tab, which has
     its own pinned items. */
  function addPostCard(tab, parent, node, base, onlyReels = false) {
    const doc = tab.document;
    const items = node.carousel_media?.length ? node.carousel_media : [node];
    const time = postTime(node);
    const taken = time ? new Date(time * 1000) : null;
    const caption = (node.caption?.text || "").trim();
    const isReel = node.product_type === "clips";
    const address = node.code ? "https://www.instagram.com/" + (isReel ? "reel/" : "p/") + node.code + "/" : "";
    const card = doc.createElement("article");
    card.className = "post " + (items.length > 1 ? "multi" : "single") + (isReel ? " reel" : "");
    card.dataset.count = items.length;
    card.dataset.taken = time;
    if (node.timeline_pinned_user_ids?.length) card.dataset.pinned = "true";
    const head = doc.createElement("div");
    head.className = "post-head";
    if (caption) head.title = caption;
    /* Shown only while posts are being chosen (postPicker). */
    const pick = doc.createElement("input");
    pick.type = "checkbox";
    pick.className = "pick";
    pick.setAttribute("aria-label", (taken ? taken.toLocaleDateString("tr-TR") + " tarihli gönderiyi" : "Gönderiyi") + " seç");
    head.append(pick);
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
    /* Pinned posts come first whatever their date; without a word on it the order looks wrong. */
    if ((onlyReels ? node.clips_tab_pinned_user_ids : node.timeline_pinned_user_ids)?.length) {
      const pinned = ftElement(doc, "span", "pinned", "Sabit");
      pinned.title = "Profilde başa sabitlenmiş";
      head.append(pinned);
    }
    const spacer = doc.createElement("span");
    spacer.className = "spacer";
    head.append(spacer);
    if (address) {
      const link = doc.createElement("a");
      link.href = address;
      link.target = "_blank";
      link.rel = "noopener";
      link.title = "Gönderiyi Instagram'da aç";
      link.textContent = isReel ? "Reels ↗" : "Gönderi ↗";
      head.append(link);
    }
    const grid = doc.createElement("div");
    grid.className = "grid";
    card.append(head, grid);
    const showCaption = value => {
      if (!value) return;
      const captionBox = doc.createElement("details");
      const summary = doc.createElement("summary");
      summary.append("Açıklama", ftElement(doc, "span", "preview", " · " + value.slice(0, 300).replace(/\s+/g, " ")));
      captionBox.append(summary, value);
      card.append(captionBox);
    };
    showCaption(caption);
    parent.append(card);

    /* Named after when the post was published; the photos of a multi-photo post are numbered. */
    const stamp = fileStamp(taken || new Date());
    items.forEach((item, index) => {
      const media = storyMedia(item);
      const name = base + " " + stamp + (items.length > 1 ? " " + (index + 1) : "");
      const label = (items.length > 1 ? index + 1 + "/" + items.length : "") +
        (isReel ? "Reels" : media.video || item.media_type === 2 ? (items.length > 1 ? " · " : "") + "Video" : "");
      const user = node.user || node.owner;
      const details = { owner: user?.username || "", name: user?.full_name || "", text: caption,
        kind: (isReel ? "Reels" : media.video ? "Video" : "Fotoğraf") + (items.length > 1 ? " " + (index + 1) + "/" + items.length : ""),
        link: address };
      /* A video from the Reels tab, which doesn't give its address. */
      if (items.length === 1 && item.media_type === 2 && !media.video) {
        media.load = async () => {
          const full = (await fetchMediaInfo(node.pk)).find(found => keyOfItem(found) === keyOfItem(node));
          const loaded = full && storyMedia(full);
          if (!loaded?.video) throw new Error("Instagram bu videoyu vermedi. Biraz sonra yeniden dene.");
          Object.assign(tileMedia, { video: loaded.video, image: loaded.image || media.image });
          details.text = (full.caption?.text || "").trim();
          if (details.text) head.title = details.text;
          if (!caption) showCaption(details.text);
          if (!loaded.taken) return;
          tileMedia.name = base + " " + fileStamp(loaded.taken);
          date.textContent = loaded.taken.toLocaleDateString("tr-TR");
          date.title = loaded.taken.toLocaleString("tr-TR");
        };
      }
      const tileMedia = { ...media, taken, details, alt: item.accessibility_caption || node.accessibility_caption };
      grid.append(mediaTile(tab, tileMedia, name, label, { withCover: true }));
    });
    /* A post with one item has its download button on it. */
    if (items.length > 1) addDownloadAll(tab, { head, grid }, "Bu gönderinin tüm fotoğraf ve videolarını indir");
    return items.length;
  }

  /* Lays the post cards out on the grid: as many columns as fit, and each card as wide as its
     photos, up to the whole row; a card with more photos than fit in a row wraps them inside. */
  function layoutPosts(list) {
    const style = list.ownerDocument.defaultView.getComputedStyle(list);
    const gap = parseFloat(style.columnGap) || 0;
    const cell = parseFloat(style.getPropertyValue("--cell")) || 190;
    let columns = Math.max(1, Math.floor((list.clientWidth + gap) / (cell + gap)));
    /* With only multi-photo posts shown, no single one fills the column that posts of two leave. */
    if (columns > 2 && columns % 2 && list.closest(".only-multi")) columns--;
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
  const profileInfoResolved = new Map();
  function profileInfo(username) {
    const key = username.toLowerCase();
    if (!profileInfos.has(username)) {
      const fetchedAt = Date.now();
      const answer = readProfileInfo(username).catch(() => null);
      profileInfos.set(username, answer);
      answer.then(user => {
        if (!user) profileInfos.delete(username);
        else profileInfoResolved.set(key, { user, at: fetchedAt });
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
      followed_by_viewer: user.friendship_status?.following ?? user.followed_by_viewer ?? false,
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

  /* All posts and all Reels: a round button with an arrow just right of the Posts and the Reels
     tab's icon, in its colour on a light shade of it (so it suits the dark theme as well). */
  const POSTS_BUTTON_CSS = BUTTON_CSS + [
    ":host{all:initial}",
    ".bar{display:flex;pointer-events:auto}",
    "button{width:30px;height:30px;border-radius:50%;background:color-mix(in srgb,currentColor 10%,transparent)}",
    "button:hover{background:color-mix(in srgb,currentColor 18%,transparent)}",
    "svg{width:16px;height:16px;stroke-width:2.2}",
  ].join("");
  function buildPostsButtonHost(kind) {
    const label = kind === "reels" ? "Tüm Reels'leri yeni sekmede aç" : "Tüm gönderileri bütün fotoğraflarıyla yeni sekmede aç";
    const host = makeHost(window, POSTS_BUTTON_CSS, [["", [["arrow", label, () => openAllPosts(kind)]]]]);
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

  /* The Reels tab's icon, beside the Posts tab; null for a profile without a Reels tab. */
  function reelsTabIcon() {
    const username = profileOfPage();
    if (!username || !firstProfileTab()) return null;
    const path = "/" + username.toLowerCase() + "/reels";
    const tab = [...document.querySelectorAll("main a[href]")].find(link =>
      link.pathname.toLowerCase().replace(/\/$/, "") === path && !link.closest("header") && link.getBoundingClientRect().width > 0);
    return tab ? tab.querySelector("svg") || tab : null;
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

  /* Every profile visit appends its follower and following counts to a per-profile history list
     under "pc:" (both by username and, once known, by immutable user ID so renames keep their
     history) and updates "pc:index" for the Profil Sayıları tab. On the next open, each counter
     shows the +/- difference against the previous saved record (falling back to, or taking, a
     newer Follow Tracker scan when one exists). */
  const PROFILE_COUNT_PREFIX = "pc:";
  const PROFILE_COUNTS_INDEX_KEY = PROFILE_COUNT_PREFIX + "index";
  const PROFILE_COUNT_HISTORY_LIMIT = 200;
  const pcChannel = typeof BroadcastChannel === "function" ? new BroadcastChannel("instagramProfileCounts") : null;

  function normalizeCountHistory(record) {
    if (Array.isArray(record?.history) && record.history.length) {
      return record.history
        .filter(item => item && (typeof item.followers === "number" || typeof item.following === "number"))
        .map(item => ({
          at: Number(item.at) || 0,
          followers: typeof item.followers === "number" ? item.followers : null,
          following: typeof item.following === "number" ? item.following : null,
        }))
        .sort((a, b) => a.at - b.at);
    }
    if (record && (typeof record.followers === "number" || typeof record.following === "number")) {
      return [{
        at: Number(record.at) || 0,
        followers: typeof record.followers === "number" ? record.followers : null,
        following: typeof record.following === "number" ? record.following : null,
      }];
    }
    return [];
  }

  function summarizeCountRecord(record) {
    const history = normalizeCountHistory(record);
    const latest = history[history.length - 1] || null;
    const prev = history.length >= 2 ? history[history.length - 2] : null;
    const deltaFollowers = latest && prev && typeof latest.followers === "number" && typeof prev.followers === "number"
      ? latest.followers - prev.followers : null;
    const deltaFollowing = latest && prev && typeof latest.following === "number" && typeof prev.following === "number"
      ? latest.following - prev.following : null;
    const username = String(record.username || "");
    const id = record.id ? String(record.id) : null;
    return {
      key: id ? "id:" + id : "u:" + username.toLowerCase(),
      username,
      prevUsernames: Array.isArray(record.prevUsernames) ? [...record.prevUsernames] : [],
      id,
      followers: latest?.followers ?? null,
      following: latest?.following ?? null,
      deltaFollowers,
      deltaFollowing,
      at: latest?.at || 0,
      count: history.length,
    };
  }

  async function readProfileCountsIndex() {
    const data = await ftKvGet(PROFILE_COUNTS_INDEX_KEY, null);
    return data && typeof data === "object" ? data : {};
  }

  async function readSavedProfileCounts(username, userId) {
    const key = String(username || "").toLowerCase();
    const byName = key ? await ftKvGet(PROFILE_COUNT_PREFIX + "u:" + key, null) : null;
    const byId = userId ? await ftKvGet(PROFILE_COUNT_PREFIX + "id:" + String(userId), null) : null;
    if (byName && byId) return (byId.at || 0) >= (byName.at || 0) ? byId : byName;
    return byId || byName || null;
  }

  async function readProfileCountRecordByRef(ref) {
    if (!ref) return null;
    const raw = String(ref).trim();
    if (/^id:\d+$/.test(raw)) {
      return await ftKvGet(PROFILE_COUNT_PREFIX + raw, null);
    }
    const lower = raw.toLowerCase();
    const direct = await ftKvGet(PROFILE_COUNT_PREFIX + "u:" + lower, null);
    if (direct?.id) {
      const byId = await ftKvGet(PROFILE_COUNT_PREFIX + "id:" + direct.id, null);
      if (byId && (byId.at || 0) >= (direct.at || 0)) return byId;
    }
    if (direct) return direct;
    const index = await readProfileCountsIndex();
    const match = Object.values(index).find(item =>
      item.username?.toLowerCase() === lower || (item.prevUsernames || []).some(old => old.toLowerCase() === lower));
    if (!match) return null;
    return match.id
      ? await ftKvGet(PROFILE_COUNT_PREFIX + "id:" + match.id, null)
      : await ftKvGet(PROFILE_COUNT_PREFIX + "u:" + match.username.toLowerCase(), null);
  }

  function mergeCountHistories(a, b) {
    const byAt = new Map();
    for (const item of [...normalizeCountHistory(a), ...normalizeCountHistory(b)]) {
      byAt.set(item.at, item);
    }
    const merged = [...byAt.values()].sort((x, y) => x.at - y.at);
    return merged.length > PROFILE_COUNT_HISTORY_LIMIT ? merged.slice(-PROFILE_COUNT_HISTORY_LIMIT) : merged;
  }

  async function saveProfileCounts(username, userId, counts, at = Date.now(), { replaceLast = false } = {}) {
    const key = String(username || "").toLowerCase();
    if (!key) return null;
    const byName = await ftKvGet(PROFILE_COUNT_PREFIX + "u:" + key, null);
    const byId = userId ? await ftKvGet(PROFILE_COUNT_PREFIX + "id:" + String(userId), null) : null;
    const existing = byName && byId ? ((byId.at || 0) >= (byName.at || 0) ? byId : byName) : (byId || byName || null);
    const followers = typeof counts?.followers === "number" ? counts.followers : (existing?.followers ?? null);
    const following = typeof counts?.following === "number" ? counts.following : (existing?.following ?? null);
    if (typeof followers !== "number" && typeof following !== "number") return null;
    const id = userId ? String(userId) : (existing?.id ?? null);
    const prevSet = new Set([
      ...(byName?.prevUsernames || []),
      ...(byId?.prevUsernames || []),
      ...(byName?.username ? [byName.username] : []),
      ...(byId?.username ? [byId.username] : []),
    ].map(String));
    const prevUsernames = [...prevSet].filter(old => old.toLowerCase() !== key);
    const history = mergeCountHistories(byId, byName);
    if (replaceLast && history.length) {
      history[history.length - 1] = { at: history[history.length - 1].at || at, followers, following };
    } else {
      history.push({ at, followers, following });
      if (history.length > PROFILE_COUNT_HISTORY_LIMIT) history.splice(0, history.length - PROFILE_COUNT_HISTORY_LIMIT);
    }
    const latestAt = history[history.length - 1].at;
    const record = { followers, following, at: latestAt, username, prevUsernames, id, history };
    await ftKvSet(PROFILE_COUNT_PREFIX + "u:" + key, record);
    if (id) await ftKvSet(PROFILE_COUNT_PREFIX + "id:" + id, record);
    const index = await readProfileCountsIndex();
    const summary = summarizeCountRecord(record);
    if (id) {
      delete index["u:" + key];
      for (const old of prevUsernames) delete index["u:" + old.toLowerCase()];
    }
    index[summary.key] = summary;
    await ftKvSet(PROFILE_COUNTS_INDEX_KEY, index);
    pcChannel?.postMessage({ type: "updated", key: summary.key });
    return record;
  }

  async function deleteProfileCountRecord(ref) {
    const record = await readProfileCountRecordByRef(ref);
    const index = await readProfileCountsIndex();
    const raw = String(ref || "").trim();
    const names = new Set();
    if (record?.username) names.add(record.username.toLowerCase());
    for (const old of record?.prevUsernames || []) names.add(old.toLowerCase());
    if (raw && !raw.startsWith("id:")) names.add(raw.toLowerCase());
    const id = record?.id || (/^id:(\d+)$/.exec(raw)?.[1] ?? null);
    for (const name of names) {
      await ftKvDelete(PROFILE_COUNT_PREFIX + "u:" + name);
      delete index["u:" + name];
    }
    if (id) {
      await ftKvDelete(PROFILE_COUNT_PREFIX + "id:" + id);
      delete index["id:" + id];
    }
    delete index[raw];
    await ftKvSet(PROFILE_COUNTS_INDEX_KEY, index);
    pcChannel?.postMessage({ type: "deleted", key: raw });
  }

  async function deleteProfileCountEntry(ref, entryIndex) {
    const record = await readProfileCountRecordByRef(ref);
    if (!record) return null;
    const history = normalizeCountHistory(record);
    if (entryIndex < 0 || entryIndex >= history.length) return record;
    history.splice(entryIndex, 1);
    if (!history.length) {
      await deleteProfileCountRecord(record.id ? "id:" + record.id : record.username);
      return null;
    }
    const latest = history[history.length - 1];
    const updated = {
      ...record,
      followers: latest.followers,
      following: latest.following,
      at: latest.at,
      history,
    };
    const key = String(updated.username || "").toLowerCase();
    if (key) await ftKvSet(PROFILE_COUNT_PREFIX + "u:" + key, updated);
    if (updated.id) await ftKvSet(PROFILE_COUNT_PREFIX + "id:" + updated.id, updated);
    const index = await readProfileCountsIndex();
    const summary = summarizeCountRecord(updated);
    index[summary.key] = summary;
    await ftKvSet(PROFILE_COUNTS_INDEX_KEY, index);
    pcChannel?.postMessage({ type: "updated", key: summary.key });
    return updated;
  }

  async function clearAllProfileCounts() {
    const index = await readProfileCountsIndex();
    for (const item of Object.values(index)) {
      if (item.username) await ftKvDelete(PROFILE_COUNT_PREFIX + "u:" + item.username.toLowerCase());
      for (const old of item.prevUsernames || []) await ftKvDelete(PROFILE_COUNT_PREFIX + "u:" + old.toLowerCase());
      if (item.id) await ftKvDelete(PROFILE_COUNT_PREFIX + "id:" + item.id);
    }
    if (gm) {
      for (const name of GM_listValues()) {
        if (name.startsWith(PROFILE_COUNT_PREFIX) && name !== PROFILE_COUNTS_INDEX_KEY) GM_deleteValue(name);
      }
    }
    await ftKvSet(PROFILE_COUNTS_INDEX_KEY, {});
    pcChannel?.postMessage({ type: "cleared" });
  }

  async function exportProfileCounts(ref = null) {
    if (ref) {
      const record = await readProfileCountRecordByRef(ref);
      return {
        format: "instagram-profile-counts",
        version: 1,
        exportedAt: Date.now(),
        profiles: record ? [record] : [],
      };
    }
    const index = await readProfileCountsIndex();
    const items = Object.values(index).sort((a, b) => (b.at || 0) - (a.at || 0));
    const profiles = [];
    for (const item of items) {
      const record = await readProfileCountRecordByRef(item.id ? "id:" + item.id : item.username);
      if (record) profiles.push(record);
    }
    return {
      format: "instagram-profile-counts",
      version: 1,
      exportedAt: Date.now(),
      profiles,
    };
  }

  function pickCountBaseline(visitRec, trackerRec) {
    if (!visitRec && !trackerRec) return null;
    if (!visitRec) {
      return {
        at: trackerRec.at,
        followers: typeof trackerRec.followers === "number" ? trackerRec.followers : null,
        following: typeof trackerRec.following === "number" ? trackerRec.following : null,
        source: "tracker",
      };
    }
    if (!trackerRec) {
      return {
        at: visitRec.at,
        followers: typeof visitRec.followers === "number" ? visitRec.followers : null,
        following: typeof visitRec.following === "number" ? visitRec.following : null,
        source: "visit",
      };
    }
    const newer = (visitRec.at || 0) >= (trackerRec.at || 0) ? visitRec : trackerRec;
    const older = newer === visitRec ? trackerRec : visitRec;
    return {
      at: newer.at,
      followers: typeof newer.followers === "number" ? newer.followers : (typeof older.followers === "number" ? older.followers : null),
      following: typeof newer.following === "number" ? newer.following : (typeof older.following === "number" ? older.following : null),
      source: newer === visitRec ? "visit" : "tracker",
    };
  }

  async function readFollowRecord(username, userId) {
    const key = username.toLowerCase();
    const resolved = profileInfoResolved.get(key)?.user || null;
    const id = userId ? String(userId) : (resolved ? String(resolved.id) : null);
    const profiles = await ftStore.getProfiles();
    const profile = (id && profiles[id])
      || Object.values(profiles).find(item => item.username?.toLowerCase() === key);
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
      now: { followers: resolved?.edge_followed_by?.count ?? null, following: resolved?.edge_follow?.count ?? null },
    };
  }

  /* Whether a header element actually belongs to the given profile username (guards against
     reading or saving the previous profile's counts during Instagram SPA transitions). */
  function headerMatchesProfile(header, username) {
    if (!header || !username) return false;
    const target = username.toLowerCase();
    const prefix = "/" + target + "/";
    const links = [...header.querySelectorAll("a[href]")];
    for (const link of links) {
      const path = (link.pathname || "").toLowerCase().replace(/\/$/, "");
      const followLink = path.match(/^\/([a-z0-9._]+)\/(followers|following)$/);
      if (followLink && followLink[1] !== target) return false;
    }
    if (links.some(link => {
      const path = (link.pathname || "").toLowerCase().replace(/\/$/, "");
      return path === "/" + target || path === prefix + "followers" || path === prefix + "following";
    })) return true;
    const headings = [...header.querySelectorAll("h1, h2")];
    for (const heading of headings) {
      const first = textOf(heading).toLowerCase().split(/\s+/)[0];
      if (first === target) return true;
    }
    for (const img of header.querySelectorAll("img[alt]")) {
      const alt = (img.getAttribute("alt") || "").toLowerCase();
      if (alt.startsWith(target + "'") || alt.startsWith(target + "\u2019") || alt.startsWith(target + " ")) return true;
    }
    if (headings.some(heading => /^[a-z0-9._]{1,30}$/.test(textOf(heading).toLowerCase().split(/\s+/)[0] || ""))) return false;
    return true;
  }

  /* The follower and following counters in the profile's header: their links, or else the
     smallest elements holding the number and the word, or else the 2nd and 3rd of three items. */
  function followCounters() {
    const username = profileOfPage();
    const header = profileHeader();
    if (!username || !header || !headerMatchesProfile(header, username)) return {};
    const prefix = "/" + username.toLowerCase() + "/";
    const shown = element => element.getBoundingClientRect().width > 0 && !element.closest(HOST_TAG) && !element.closest('[role="dialog"]');
    const main = document.querySelector("main");
    const linkRoots = [header, main].filter((node, idx, arr) => node && arr.indexOf(node) === idx);
    const linkTo = kind => {
      for (const root of linkRoots) {
        const found = [...root.querySelectorAll("a[href]")].filter(link => shown(link) && !link.closest("article"))
          .find(link => link.pathname?.toLowerCase().replace(/\/$/, "") === prefix + kind);
        if (found) return found;
      }
      return null;
    };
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
      const listRoots = [header, main].filter((node, idx, arr) => node && arr.indexOf(node) === idx);
      for (const root of listRoots) {
        const list = [...root.querySelectorAll("ul")].filter(ul => !ul.closest("article") && !ul.closest('[role="dialog"]'))
          .map(ul => [...ul.querySelectorAll("li")].filter(shown))
          .find(items => items.length === 3 && items.every(item => /\d/.test(textOf(item))));
        if (list) {
          followers = followers || list[1];
          following = following || list[2];
          break;
        }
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
    const title = (counter.getAttribute?.("title") || counter.querySelector("[title]")?.getAttribute("title") || "").trim();
    if (full.test(title)) return number(title);
    const text = textOf(counter);
    const before = text.match(/^(\d{1,3}(?:[.,\s']\d{3})+|\d+)\s*(\p{L}.*)$/u);
    if (before && new RegExp("^(?:" + word.source + ")", "i").test(before[2])) return number(before[1]);
    const after = text.match(/^(\p{L}.*?)\s*(\d{1,3}(?:[.,\s']\d{3})+|\d+)$/u);
    if (after && new RegExp("^(?:" + word.source + ")$", "i").test(after[1].trim())) return number(after[2]);
    return null;
  }

  /* +3 or -2 after each counter whose number has changed since the last record. It goes into
     Instagram's own element, so it moves with it; clicking it opens that profile's count history. */
  const countDeltas = { followers: null, following: null };
  function showCountDelta(kind, counter, current, saved, at, username) {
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
      const label = document.createElement("button");
      label.type = "button";
      label.addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();
        if (label.dataset.username) openProfileCounts(label.dataset.username);
      });
      root.append(label);
      countDeltas[kind] = { host, label };
    }
    const { host, label } = countDeltas[kind];
    label.dataset.username = username || "";
    const number = value => value.toLocaleString("tr-TR");
    const text = (delta > 0 ? "+" : "-") + number(Math.abs(delta));
    const title = "Son kayda göre (" + ftFormatDateTime(at) + "): " + number(saved) + " → " + number(current) + " · Geçmişi aç";
    const theme = ftDetectInstagramTheme();
    if (label.textContent !== text || label.title !== title || label.dataset.theme !== theme) {
      const [more, fewer] = theme === "light" ? ["#047857", "#b91c1c"] : ["#34d399", "#ff7b80"];
      label.dataset.theme = theme;
      label.textContent = text;
      label.title = title;
      label.setAttribute("aria-label", title);
      label.style.cssText = "all:unset;cursor:pointer;font:700 12px/1 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;white-space:nowrap;color:" + (delta > 0 ? more : fewer);
    }
    if (host.parentElement !== counter) counter.append(host);
  }

  let activeProfileVisit = null;

  function clearCountDeltas() {
    for (const kind of ["followers", "following"]) {
      countDeltas[kind]?.host.remove();
      countDeltas[kind] = null;
    }
  }

  function resetProfileVisit() {
    activeProfileVisit = null;
    clearCountDeltas();
  }

  /* Modals opened from a profile (post dialog, followers/following list, or that profile's story)
     keep the same visit alive so returning to the profile still shows the +/- changes. */
  function isProfileOverlay(visitKey) {
    if (!visitKey) return false;
    const path = (location.pathname || "").toLowerCase();
    if (path.startsWith("/" + visitKey + "/") || path.startsWith("/stories/" + visitKey + "/")) return true;
    if (document.querySelector('[role="dialog"]')) {
      return [...document.querySelectorAll("header")].some(header => headerMatchesProfile(header, visitKey));
    }
    return false;
  }

  function loadVisitBaseline(username) {
    const key = username.toLowerCase();
    const resolved = profileInfoResolved.get(key)?.user || null;
    const userId = resolved ? String(resolved.id) : null;
    return Promise.all([
      readSavedProfileCounts(username, userId),
      readFollowRecord(username, userId),
    ]).then(([visitRec, trackerRec]) => ({
      baseline: pickCountBaseline(visitRec, trackerRec),
      userId: userId || visitRec?.id || null,
    }));
  }

  function attachVisitIdentity(visit, user, done) {
    if (!user || activeProfileVisit !== visit) return;
    const id = String(user.pk ?? user.id ?? "");
    if (!id) return;
    const hadId = !!visit.userId;
    visit.userId = id;
    /* Check by immutable ID before saving under it, so renamed accounts still compare with their
       previous counts. */
    if (!hadId && !visit.baseline) {
      Promise.all([
        ftKvGet(PROFILE_COUNT_PREFIX + "id:" + id, null),
        readFollowRecord(visit.username, id),
      ]).then(([byId, trackerRec]) => {
        if (activeProfileVisit !== visit) return;
        const found = pickCountBaseline(byId, trackerRec);
        if (found && !visit.baseline) visit.baseline = found;
        visit.idChecked = true;
        done();
      }).catch(() => {
        if (activeProfileVisit !== visit) return;
        visit.idChecked = true;
        done();
      });
      return;
    }
    visit.idChecked = true;
    done();
  }

  function fetchVisitCounts(visit, done) {
    if (visit.apiRequested) return;
    visit.apiRequested = true;
    const key = visit.key;
    const cached = profileInfoResolved.get(key);
    const freshEnough = cached && cached.at >= visit.startedAt - 2000;
    const query = freshEnough
      ? Promise.resolve(cached.user)
      : cached?.user?.id
        ? fetchProfileById(cached.user.id).then(res => res?.user || null).catch(() => null)
        : profileInfo(visit.username).catch(() => null);
    query.then(user => {
      if (activeProfileVisit !== visit || !user) return;
      const followers = typeof user.follower_count === "number" ? user.follower_count : (user.edge_followed_by?.count ?? null);
      const following = typeof user.following_count === "number" ? user.following_count : (user.edge_follow?.count ?? null);
      visit.apiCounts = { followers, following };
      const id = String(user.pk ?? user.id ?? "");
      if (id) {
        profileInfoResolved.set(key, {
          user: {
            ...user,
            id,
            edge_followed_by: typeof followers === "number" ? { count: followers } : user.edge_followed_by,
            edge_follow: typeof following === "number" ? { count: following } : user.edge_follow,
          },
          at: Date.now(),
        });
      }
      attachVisitIdentity(visit, user, done);
    });
  }

  function updateCountDeltas(username, done) {
    if (!username) {
      if (activeProfileVisit && isProfileOverlay(activeProfileVisit.key)) return;
      resetProfileVisit();
      return;
    }
    const key = username.toLowerCase();
    const header = profileHeader();
    if (!header || !headerMatchesProfile(header, username)) {
      if (activeProfileVisit && activeProfileVisit.key !== key) resetProfileVisit();
      return;
    }
    if (!activeProfileVisit || activeProfileVisit.key !== key) {
      clearCountDeltas();
      const visit = {
        key,
        username,
        startedAt: Date.now(),
        ready: false,
        baseline: null,
        apiCounts: null,
        userId: null,
        idChecked: false,
        apiRequested: false,
        identityWatched: false,
        saved: null,
        saving: null,
      };
      activeProfileVisit = visit;
      loadVisitBaseline(username).then(({ baseline, userId }) => {
        if (activeProfileVisit !== visit) return;
        visit.baseline = baseline;
        if (userId) {
          visit.userId = userId;
          visit.idChecked = true;
        }
        visit.ready = true;
        done();
      }).catch(error => {
        console.warn("[Instagram Downloader] couldn't read saved profile counts", error);
        if (activeProfileVisit !== visit) return;
        visit.ready = true;
        done();
      });
      return;
    }
    const visit = activeProfileVisit;
    if (!visit.ready) return;

    const counters = followCounters();
    const domFollowers = counters.followers ? exactCount(counters.followers, FT_FOLLOWER_WORD) : null;
    const domFollowing = counters.following ? exactCount(counters.following, FT_FOLLOWING_WORD) : null;
    if ((counters.followers && domFollowers === null) || (counters.following && domFollowing === null)) {
      fetchVisitCounts(visit, done);
    } else if (!visit.userId && !visit.identityWatched && profileInfos.has(username)) {
      visit.identityWatched = true;
      profileInfos.get(username).then(user => attachVisitIdentity(visit, user, done)).catch(() => {});
    }

    const current = {
      followers: domFollowers ?? visit.apiCounts?.followers ?? null,
      following: domFollowing ?? visit.apiCounts?.following ?? null,
    };
    for (const kind of ["followers", "following"]) {
      showCountDelta(kind, counters[kind] || null, current[kind], visit.baseline?.[kind], visit.baseline?.at, visit.username);
    }

    const saveId = visit.idChecked ? visit.userId : null;
    const nextSaved = {
      followers: typeof current.followers === "number" ? current.followers : (visit.saved?.followers ?? null),
      following: typeof current.following === "number" ? current.following : (visit.saved?.following ?? null),
      id: saveId || visit.saved?.id || null,
    };
    const shouldSave = (typeof nextSaved.followers === "number" || typeof nextSaved.following === "number") && (
      !visit.saved ||
      nextSaved.followers !== visit.saved.followers ||
      nextSaved.following !== visit.saved.following ||
      (nextSaved.id && nextSaved.id !== visit.saved.id)
    );
    if (shouldSave) {
      const replaceLast = !!visit.saved;
      visit.saved = nextSaved;
      const at = Date.now();
      visit.saving = (visit.saving || Promise.resolve())
        .then(() => saveProfileCounts(visit.username, nextSaved.id, nextSaved, at, { replaceLast }))
        .catch(error => console.warn("[Instagram Downloader] couldn't save profile counts", error));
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

  /* Whether an element sits in a vertically scrolling box below "top", such as the comment list
     beside a post. Comments can hold tall GIF stickers, which are never the post's media.
     A carousel scrolls sideways, so its slides are not caught. */
  function inCommentScroll(element, top) {
    for (let node = element.parentElement; node && node !== top; node = node.parentElement) {
      const overflow = getComputedStyle(node).overflowY;
      if ((overflow === "auto" || overflow === "scroll") && node.scrollHeight > node.clientHeight) return true;
    }
    return false;
  }

  /* The post an action row belongs to: its article or post window, or (Reels, and a post's own
     page, which has no article) the nearest ancestor holding media outside the comment list. */
  function mediaScopeOf(container) {
    const post = container.closest('article, [role="dialog"]');
    if (post) return post;
    for (let node = container.parentElement, level = 0; node && node !== document.body && level < 6; node = node.parentElement, level++) {
      if ([...node.querySelectorAll("video, img")].some(element =>
        isUsableMedia(element, false) && !inCommentScroll(element, node))) return node;
    }
    return null;
  }

  /* The post's main photo or video: the largest one that isn't clipped away (so in a carousel,
     the item shown), preferring a video over its cover image. Comment images are smaller. */
  function mainMediaOf(container) {
    const scope = mediaScopeOf(container);
    if (!scope) return null;
    const area = box => (box.right - box.left) * (box.bottom - box.top);
    const usable = [...scope.querySelectorAll("video, img")].filter(element => isUsableMedia(element, false));
    const outsideComments = usable.filter(element => !inCommentScroll(element, scope));
    const candidates = (outsideComments.length ? outsideComments : usable)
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

  /* ---------- Home feed story tray ---------- */

  const STORY_LABEL_RE = /\bstory\b|hik[aâ]ye|historia|storia|истор|ストーリ|스토리/i;
  const STORY_ADD_RE = /add to story|create story|hik[aâ]yene ekle|hik[aâ]ye ekle|añadir a tu historia|ajouter à votre story/i;
  const STORY_SKIP_TEXT_RE = /^(your story|hik[aâ]yen|close friends|yakın arkadaşlar|live|canlı)$/i;
  const STORY_SPONSORED_RE = /^(sponsorlu|sponsored|reklam|ad|publicidad|sponsorisé|gesponsert|sponsorizzato)$/i;
  const STORY_AGE_RE = /^\d+\s*[a-zğüşıöç]{1,4}$/i;

  /* Extracts a username from a home story circle's aria-label, avatar alt text, or visible
     non-truncated label. */
  function storyUsernameFromText(ariaLabel, imgAlt, visibleText) {
    const label = String(ariaLabel || "").trim();
    const labelPatterns = [
      /^Story by ([A-Za-z0-9._]{1,30})(?:[,\s]|$)/i,
      /^([A-Za-z0-9._]{1,30})\s+(?:adlı kişinin|kişisinin)\s+hik[aâ]yesi\b/i,
      /^([A-Za-z0-9._]{1,30})['’][a-zıiuüoö]{0,3}\s+hik[aâ]yesi\b/i,
      /^(?:Historia|Story|Storia)\s+(?:de|di|von|van|af|av)\s+([A-Za-z0-9._]{1,30})(?:[,\s]|$)/i,
    ];
    for (const pattern of labelPatterns) {
      const match = label.match(pattern);
      const name = match && parseStoryUsername(match[1].replace(/\.+$/, ""));
      if (name) return name;
    }
    const alt = String(imgAlt || "").trim();
    const altPatterns = [
      /^([A-Za-z0-9._]{1,30})(?:'s|’s)\s+profile\s+(?:picture|photo)\b/i,
      /^([A-Za-z0-9._]{1,30})\s+(?:adlı kişinin\s+)?profil\s+(?:resmi|fotoğraf)/i,
      /^(?:Foto\s+(?:del|de|do)\s+perfil|Photo\s+de\s+profil|Profilbild|Immagine\s+del\s+profilo)\s+(?:de|di|von)\s+([A-Za-z0-9._]{1,30})$/i,
    ];
    for (const pattern of altPatterns) {
      const match = alt.match(pattern);
      const name = match && parseStoryUsername(match[1].replace(/\.+$/, ""));
      if (name) return name;
    }
    const text = String(visibleText || "").trim();
    if (text && !/(?:\.\.\.|…)$/.test(text) && !STORY_SKIP_TEXT_RE.test(text)) {
      const name = parseStoryUsername(text);
      if (name) return name;
    }
    return null;
  }

  /* Extracts a username from a neighboring /stories/ preview card's texts, link, aria-label and
     avatar alt. Returns null for sponsored ad cards. */
  function storyPreviewUsernameFromText(texts, ariaLabel, imgAlt, href) {
    const cleanTexts = (texts || []).map(text => String(text || "").trim()).filter(Boolean);
    if (cleanTexts.some(text => STORY_SPONSORED_RE.test(text))) return null;
    if (href) {
      const fromHref = parseStoryUsername("https://www.instagram.com" + (href.startsWith("/") ? href : "/" + href));
      if (fromHref) return fromHref;
    }
    const candidateText = cleanTexts.find(text =>
      !STORY_AGE_RE.test(text) && !STORY_SKIP_TEXT_RE.test(text) && !/(?:\.\.\.|…)$/.test(text) && !!parseStoryUsername(text)
    ) || "";
    return storyUsernameFromText(ariaLabel, imgAlt, candidateText);
  }

  /* The avatar often has only a username. Look higher for the full profile, ignoring
     the signed-in viewer and any previous profile still mounted during navigation. */
  function avatarStoryRestricted(image, username) {
    if (!username) return undefined;
    const expected = username.toLowerCase();
    let fiber = getReactFiber(image);
    for (let level = 0; fiber && level < 32; level++, fiber = fiber.return) {
      const props = fiber.memoizedProps;
      if (!props) continue;
      for (const user of [props.user, props.profileUser, props.profile, props.data?.user, props]) {
        if (typeof user?.username !== "string" || user.username.toLowerCase() !== expected) continue;
        const restricted = user.is_private ?? user.isPrivate;
        if (typeof restricted === "boolean") return restricted;
      }
    }
    return undefined;
  }

  /* Reads the exact (untruncated) username for a story circle or side preview card from its React
     fiber, bounded to its own container so it never climbs into sibling stories. */
  function storyAccountFromFiber(container, image, boundary = container.closest("li") || container.parentElement) {
    for (const startNode of [container, image]) {
      let fiber = getReactFiber(startNode);
      for (let level = 0; fiber && level < 14; level++, fiber = fiber.return) {
        if (level > 0 && boundary && fiber.stateNode instanceof Node && !boundary.contains(fiber.stateNode)) break;
        const props = fiber.memoizedProps;
        if (!props || typeof props !== "object") continue;
        const candidates = [
          props.reel?.user, props.reel?.owner, props.story?.user, props.item?.user,
          props.trayItem?.user, props.trayItem?.reel?.user, props.item?.reel?.user, props.user, props.owner,
          props.reelId || props.storyId || props.userId ? props : null,
        ];
        for (const candidate of candidates) {
          const username = parseStoryUsername(candidate?.username);
          if (username) return { username };
        }
      }
    }
    return null;
  }

  function storyTrayUsername(button, image) {
    const visibleText = [...button.querySelectorAll("span, div")]
      .filter(node => !node.children.length && node.textContent.trim())
      .map(node => node.textContent.trim())
      .find(text => !STORY_SKIP_TEXT_RE.test(text)) || "";
    return storyUsernameFromText(button.getAttribute("aria-label"), image?.alt, visibleText);
  }

  /* Whether a side preview card element is rendered on screen (allowing dimmed opacity >= 0.2). */
  function isCardVisible(element) {
    for (let node = element; node && node !== document.documentElement; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) < 0.2) return false;
    }
    return true;
  }

  /* Finds the dimmed neighboring story preview cards flanking the active story on /stories/ pages
     so each non-sponsored card can get a hover button to open that user's stories secretly. */
  function findStoryPreviewCards(existingTargets) {
    if (!isStoryPage() || /^\/stories\/highlights\//i.test(location.pathname)) return [];
    const activeRects = existingTargets
      .filter(target => target.kind === "storyImage" || target.kind === "storyVideo")
      .map(target => storyCardOf(target.element).getBoundingClientRect());
    const found = [];
    const seenCards = new Set();
    for (const img of document.querySelectorAll("img")) {
      if (!visibleRect(img) || !isCardVisible(img)) continue;
      const r = img.getBoundingClientRect();
      if (r.width < 28 || r.width > 96 || r.height < 28 || r.height > 96 || Math.abs(r.width - r.height) > 6) continue;
      if (r.top < innerHeight * 0.18 || r.bottom > innerHeight * 0.82) continue;
      const cx = (r.left + r.right) / 2;
      if (Math.abs(cx - innerWidth / 2) < 120) continue;
      if (activeRects.some(a => cx >= a.left - 8 && cx <= a.right + 8)) continue;
      let card = null;
      for (let node = img.parentElement, level = 0; node && node !== document.body && level < 10; node = node.parentElement, level++) {
        const rect = node.getBoundingClientRect();
        if (rect.width < 90 || rect.width > 380 || rect.height < 150 || rect.height > innerHeight * 0.78) continue;
        if (rect.height < rect.width * 1.15) continue;
        if (Math.abs(cx - (rect.left + rect.right) / 2) > rect.width * 0.3) continue;
        if (activeRects.some(a => rect.right > a.left + 8 && rect.left < a.right - 8)) continue;
        card = node;
      }
      if (!card || seenCards.has(card)) continue;
      seenCards.add(card);
      const texts = [...card.querySelectorAll("span, div, p, a")]
        .filter(node => !node.children.length && node.textContent.trim())
        .map(node => node.textContent.trim());
      if (texts.some(text => STORY_SPONSORED_RE.test(text))) continue;
      const linkHref = card.closest("a[href]")?.getAttribute("href") || card.querySelector("a[href]")?.getAttribute("href") || "";
      const ariaLabel = card.getAttribute("aria-label") || card.closest("[aria-label]")?.getAttribute("aria-label") || "";
      const account = storyAccountFromFiber(card, img, card);
      const username = account?.username ||
        storyPreviewUsernameFromText(texts, ariaLabel, img.alt, linkHref);
      if (username) found.push({ element: card, kind: "storyPreview", anchor: card, username });
    }
    return found;
  }

  /* Whether a candidate button sits in a horizontal row alongside other avatar circles. */
  function hasHorizontalAvatarSiblings(button, image) {
    const item = button.closest("li") || button.parentElement;
    const list = item?.parentElement;
    if (!list || list.children.length < 2) return false;
    const top = image.getBoundingClientRect().top;
    for (const child of list.children) {
      if (child === item) continue;
      const peer = child.querySelector("img");
      if (!peer) continue;
      const r = peer.getBoundingClientRect();
      if (r.width >= 40 && r.width <= 96 && Math.abs(r.top - top) <= 24) return true;
    }
    return false;
  }

  /* The home feed story circle under target, or null. Only active on the home page ("/"). */
  function storyTrayCircleOf(target) {
    if (!showStoryIcons || location.pathname !== "/") return null;
    const button = target?.closest?.('button, [role="button"]');
    if (!button || button.closest('article, nav, aside, [role="dialog"]') || button.closest(HIGHLIGHT_LINK) || button.closest(HOST_TAG)) return null;
    if (document.querySelector("main") && !button.closest("main")) return null;
    const ariaLabel = button.getAttribute("aria-label") || "";
    if (STORY_ADD_RE.test(ariaLabel)) return null;
    const buttonRect = button.getBoundingClientRect();
    if (buttonRect.width < 44 || buttonRect.width > 150 || buttonRect.height < 44 || buttonRect.height > 160) return null;
    const storyMarker = STORY_LABEL_RE.test(ariaLabel) || !!button.querySelector("canvas");
    const image = [...button.querySelectorAll("img")].find(img => {
      const r = img.getBoundingClientRect();
      return r.width >= 40 && r.width <= 96 && r.height >= 40 && r.height <= 96 &&
        Math.abs(r.width - r.height) <= 6 && (storyMarker || (img.complete && img.naturalWidth > 0));
    });
    if (!image) return null;
    if (!storyMarker && !hasHorizontalAvatarSiblings(button, image)) return null;
    const account = storyAccountFromFiber(button, image);
    const username = account?.username || storyTrayUsername(button, image);
    return username ? { button, image, username } : null;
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
        if (kind === "avatar") {
          target.username = profileOfPage();
          target.restricted = !showStoryIcons || avatarStoryRestricted(element, target.username);
        }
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
    } else if (showStoryIcons) {
      targets.push(...findStoryPreviewCards(targets));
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
    /* As the file's name does; "instagram" stands for an unknown owner there. */
    const named = user?.username || findUsername(media, item);
    const owner = named === "instagram" ? "" : named;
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

  /* Only the profile photo needs a privacy check. Instagram already presents
     the home circles and neighboring stories in the viewer's own story list. */
  function gateAvatarStory(host, username, restricted) {
    if (restricted === false) return;
    const bar = host.shadowRoot.querySelector(".avatar-bottom");
    bar.style.display = "none";
    if (!username || restricted === true) return;
    profileInfo(username).then(user => {
      if ((user?.is_private ?? user?.isPrivate) === false) bar.style.display = "";
    });
  }

  /* Recheck the target at click time in case Instagram recycled the moving card. */
  function openPreviewStory(card, username) {
    if (!card.isConnected || !isStoryPage()) return;
    const current = findFloatingTargets(null).find(target => target.kind === "storyPreview" && target.element === card);
    if (current?.username !== username) return;
    pauseActiveStory();
    openSecretStories(username);
  }

  /* Secret stories sit below profile pictures and above home circles. Highlight covers
     keep their bottom button, and side previews keep theirs inside the card. */
  function buildFloatingHost(media, kind, link, username) {
    const post = isMessagesPage() ? "post message" : "post";
    const bars = kind === "avatar"
      ? [
        ["avatar-left", [["open", "Yeni sekmede aç", () => openAvatar(media)]]],
        ["avatar-bottom", [["stealth", "Hikâyeleri gizli izle (yeni sekmede aç)", () => openSecretStories(profileOfPage())]]],
        ["avatar-right", [["download", "Profil fotoğrafını indir", () => downloadAvatar(media), {
          key: () => "u:" + (profileOfPage() || ""),
          details: () => ({ owner: profileOfPage() || "", kind: "Profil fotoğrafı",
            link: "https://www.instagram.com/" + (profileOfPage() || "") + "/", picture: media.currentSrc || media.src }),
        }]]],
      ]
      : kind === "reelTile"
        ? [[post, [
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
        : kind === "storyCircle"
        ? [["stealth-top story-circle", [["stealth", username + " hikâyelerini gizli izle (yeni sekmede aç)", () => openSecretStories(username)]]]]
        : kind === "storyPreview"
        ? [["story-preview", [["stealth", username + " hikâyelerini gizli izle (yeni sekmede aç)", () => openPreviewStory(media, username)]]]]
        : [[kind.startsWith("story") ? "story column" : post, mediaButtons(media, kind)]];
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
        download.setLabel("Videoyu indir");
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
  const HOVER_KINDS = ["post", "reelTile", "avatar", "storyPreview"];
  const canHover = typeof matchMedia === "function" && matchMedia("(hover: hover)").matches;

  function startButtons() {
    const layer = document.createElement(LAYER_TAG);
    layer.style.cssText = "display:contents";
    document.documentElement.append(layer);
    const entries = new Map();

    const actionAnchorOf = bar => bar.layout === "column" ? bar.container.firstElementChild : bar.item;

    const show = (entry, anchor, placement, gap, extra, second = null, fixedOnly = false) => {
      const style = (ANCHOR_SUPPORT && !fixedOnly
        ? anchoredStyle(anchorNameOf(anchor), placement, gap, second && anchorNameOf(second))
        : fixedStyle(anchor, placement, gap, second)) + extra;
      entry.anchor = anchor;
      entry.second = second;
      entry.placement = placement;
      entry.gap = gap;
      entry.extra = extra;
      entry.fixedOnly = fixedOnly;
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
      if (hoveredStoryCircle) {
        const button = hoveredStoryCircle.button;
        updateStoryCircle(button.isConnected ? storyTrayCircleOf(button) : null);
        if (hoveredStoryCircle) current.add(hoveredStoryCircle.image);
      }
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
      for (const { element, kind, anchor, link, slides, username, restricted } of floats) {
        /* A story's buttons go beside its controls; a story without them gets a floating bar. */
        const spot = kind === "storyImage" || kind === "storyVideo" ? storySpot(element, kind, now) : null;
        if (spot === undefined) continue;
        /* A carousel has one bar, kept by its frame: when the slide changes, the bar is rebuilt
           for the new slide in place, still shown if the pointer is over it, so it doesn't blink. */
        const key = slides ? anchor : element;
        current.add(key);
        const hostKind = spot ? kind + " header" : kind;
        let entry = entries.get(key);
        if (!entry || entry.kind !== hostKind || entry.media !== element || entry.username !== username || entry.restricted !== restricted) {
          const hovered = !!entry?.host.hasAttribute("data-hover");
          entry?.host.closeCarouselMenu?.();
          entry?.host.remove();
          entry = {
            kind: hostKind, media: element, username, restricted,
            host: spot ? buildStoryHeaderHost(element, kind) : buildFloatingHost(element, kind, link, username), style: null,
          };
          if (kind === "avatar") gateAvatarStory(entry.host, username, restricted);
          if (hovered) entry.host.setAttribute("data-hover", "");
          entries.set(key, entry);
          layer.append(entry.host);
        }
        /* Grid tiles, media in messages, profile picture and story previews: on hover. */
        const hoverOnly = !spot && canHover && HOVER_KINDS.includes(kind);
        if (entry.hoverOnly !== hoverOnly) {
          entry.hoverOnly = hoverOnly;
          entry.host.toggleAttribute("data-hover-only", hoverOnly);
        }
        if (spot) {
          show(entry, spot.control, spot.placement, spot.placement === "below" ? 8 : spot.gap,
            ";color:" + spot.color + ";--size:" + spot.size + "px;--gap:" + spot.gap + "px;--icon:" + spot.icon + "px", spot.card);
        } else {
          /* Scaled story preview cards use visual bounding rects (fixedOnly) because CSS
             anchor-size() uses pre-transform layout dimensions. */
          show(entry, anchor, "cover", 0, "", null, kind === "storyPreview");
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
        for (const [kind, tabIcon] of [["posts", postsTabIcon()], ["reels", reelsTabIcon()]]) {
          const rect = tabIcon && isNearScreen(tabIcon) && isShown(tabIcon, false) ? visibleRect(tabIcon) : null;
          if (!tabIcon || (rect && !isUncovered(tabIcon, ...centreOf(rect)))) continue;
          current.add(tabIcon);
          let entry = entries.get(tabIcon);
          if (!entry) {
            entry = { kind: "postsButton", host: buildPostsButtonHost(kind), style: null };
            entries.set(tabIcon, entry);
            layer.append(entry.host);
          }
          show(entry, tabIcon, "side", 8, ";color:" + getComputedStyle(tabIcon).color);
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
    let hoveredStoryCircle = null;
    let scrollEnd = null;
    let rowScrolling = false;
    /* Moving between home stories only changes one control. Do not scan the feed
       or wait for the highlight row's scroll timer on each pointer transition. */
    const updateStoryCircle = circle => {
      const previous = hoveredStoryCircle;
      if (previous && previous.image !== circle?.image) {
        const old = entries.get(previous.image);
        if (old?.kind === "storyCircle") {
          old.host.remove();
          entries.delete(previous.image);
        }
      }
      hoveredStoryCircle = circle;
      if (!circle) return;
      const { image, username } = circle;
      let entry = entries.get(image);
      if (!entry || entry.kind !== "storyCircle" || entry.username !== username) {
        entry?.host.remove();
        const host = buildFloatingHost(image, "storyCircle", null, username);
        entry = { kind: "storyCircle", host, username, style: null };
        entries.set(image, entry);
        layer.append(host);
      }
      show(entry, image, "cover", 0, "");
    };
    const onPointerOver = event => {
      if (event.target.closest?.(HOST_TAG)) return;
      if (location.pathname === "/") {
        updateStoryCircle(storyTrayCircleOf(event.target));
        return;
      }
      if (isStoryPage()) return queueScan();
      if (scrollEnd) return;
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
        /* Keep the controls visible over the parts that extend beyond the avatar. */
        if (!inside && pointer && entry.kind === "avatar" && entry.host.matches(":hover")) inside = true;
        if (entry.host.hasAttribute("data-hover") !== inside) entry.host.toggleAttribute("data-hover", inside);
      }
    };
    /* Follow the transformed card each frame while its button is visible. */
    let previewFrame = 0;
    const watchPreviews = () => {
      previewFrame = 0;
      if (!isStoryPage()) return;
      let watching = false;
      for (const entry of entries.values()) {
        if (entry.kind !== "storyPreview" || !entry.style ||
            (entry.hoverOnly && !entry.host.hasAttribute("data-hover") && !entry.host.matches(":focus-within"))) continue;
        if (!entry.anchor.isConnected) {
          entry.host.style.display = "none";
          entry.style = null;
          continue;
        }
        show(entry, entry.anchor, "cover", 0, "", null, true);
        watching = true;
      }
      if (watching) {
        updateHover();
        previewFrame = requestAnimationFrame(watchPreviews);
      }
    };
    /* Worked out at once (only the bars on screen are checked), not in an animation frame,
       which a background tab never runs. */
    const hoverSoon = () => {
      if (!rowScrolling) updateHover();
      if (!previewFrame && isStoryPage()) watchPreviews();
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
      updateStoryCircle(null);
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
    let trayFrame = 0;
    const onScrollForHighlight = event => {
      if (location.pathname === "/") {
        if (!trayFrame && pointer) trayFrame = requestAnimationFrame(() => {
          trayFrame = 0;
          const under = pointer && document.elementFromPoint(pointer.x, pointer.y);
          if (!under?.closest(HOST_TAG)) updateStoryCircle(storyTrayCircleOf(under));
        });
        return;
      }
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
    /* New or recycled story cards must be ready on the next paint. */
    let storyScan = 0;
    const queueScan = () => {
      if (!isStoryPage()) return soon();
      if (!storyScan) storyScan = requestAnimationFrame(() => {
        storyScan = 0;
        safeScan();
      });
    };
    const observer = new MutationObserver(queueScan);
    document.addEventListener("transitionend", onStoryTransition, true);
    function onStoryTransition(event) {
      if (isStoryPage() && event.propertyName === "transform") queueScan();
    }
    observer.observe(document.body, { childList: true, subtree: true });
    addEventListener("scroll", soon, { capture: true, passive: true });

    /* Without anchor positioning (or for transformed elements using fixedOnly), fixed positions
       follow scrolling and resizes. */
    let frame = 0;
    const follow = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        for (const entry of entries.values()) {
          if (entry.style && entry.anchor?.isConnected && (!ANCHOR_SUPPORT || entry.fixedOnly)) {
            show(entry, entry.anchor, entry.placement, entry.gap, entry.extra, entry.second, entry.fixedOnly);
          }
        }
      });
    };
    if (!ANCHOR_SUPPORT) addEventListener("scroll", follow, true);
    addEventListener("resize", follow);

    /* A scan saved or deleted in the tracker's tab changes what the profile is compared with. */
    const onRecords = ({ data }) => {
      if (data?.type === "theme" || data?.type === "themeMode") return;
      if (activeProfileVisit && (data?.type === "updated" || data?.type === "imported")) {
        const visit = activeProfileVisit;
        readFollowRecord(visit.username, visit.userId).then(trackerRec => {
          if (activeProfileVisit !== visit || !trackerRec) return;
          if (!visit.baseline || (trackerRec.at || 0) > (visit.baseline.at || 0)) {
            visit.baseline = {
              at: trackerRec.at,
              followers: typeof trackerRec.followers === "number" ? trackerRec.followers : null,
              following: typeof trackerRec.following === "number" ? trackerRec.following : null,
              source: "tracker",
            };
            soon();
          }
        }).catch(() => {});
      } else if (activeProfileVisit && activeProfileVisit.baseline?.source === "tracker" && (data?.type === "deleted" || data?.type === "cleared")) {
        const visit = activeProfileVisit;
        loadVisitBaseline(visit.username).then(({ baseline }) => {
          if (activeProfileVisit !== visit) return;
          visit.baseline = baseline;
          soon();
        }).catch(() => {});
      }
    };
    ftChannel?.addEventListener("message", onRecords);

    safeScan();
    const timer = setInterval(() => {
      if (rowScrolling) return;
      safeScan();
      repaintAll();
    }, 400);
    return {
      refresh: safeScan,
      stop() {
        clearInterval(timer);
        clearTimeout(pending);
        if (previewFrame) cancelAnimationFrame(previewFrame);
        if (storyScan) cancelAnimationFrame(storyScan);
        document.removeEventListener("transitionend", onStoryTransition, true);
        observer.disconnect();
        ftChannel?.removeEventListener("message", onRecords);
        resetProfileVisit();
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
        if (trayFrame) cancelAnimationFrame(trayFrame);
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
      "box-sizing:border-box;width:max-content;max-width:min(560px,calc(100vw - 32px));text-align:center;overflow-wrap:anywhere;" +
      "border-radius:20px;background:rgba(22,22,22,.85);color:#fff;font:14px -apple-system,sans-serif;pointer-events:none";
    document.documentElement.append(note);
    setTimeout(() => note.remove(), 2500);
  }

  /* An error, shown in the page instead of a blocking alert. It stays until it is closed or another
     error takes its place, above the buttons at the bottom of our tabs. While a dialog is open it
     goes inside, since everything outside is covered and can't be clicked. */
  function showError(win, message) {
    const doc = win.document;
    doc.querySelector("[data-instagram-downloader-error]")?.remove();
    const note = doc.createElement("div");
    note.setAttribute("data-instagram-downloader-error", "");
    note.setAttribute("role", "alert");
    note.style.cssText =
      "position:fixed;left:50%;bottom:96px;transform:translateX(-50%);z-index:2147483647;display:flex;align-items:center;gap:12px;" +
      "box-sizing:border-box;width:max-content;max-width:min(560px,calc(100vw - 32px));padding:8px 8px 8px 16px;border-radius:16px;" +
      "background:#2a1416;border:1px solid #b4545a;color:#fff;font:14px/1.4 -apple-system,sans-serif;text-align:left;overflow-wrap:anywhere";
    const text = doc.createElement("span");
    text.style.cssText = "flex:1;min-width:0";
    text.textContent = message;
    const close = doc.createElement("button");
    close.type = "button";
    close.textContent = "Kapat";
    close.style.cssText =
      "flex:none;appearance:none;width:auto;height:auto;margin:0;border:0;border-radius:10px;min-height:36px;padding:0 12px;background:rgba(255,255,255,.16);" +
      "color:#fff;font:600 13px -apple-system,sans-serif;cursor:pointer";
    note.addEventListener("click", event => event.stopPropagation());
    close.addEventListener("click", () => note.remove());
    note.append(text, close);
    (doc.querySelector("dialog[open]") || doc.documentElement).append(note);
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
    ".undo{display:flex;flex-wrap:wrap;justify-content:center;gap:0 8px}.undo .more{margin:12px 0 0}",
    ".empty{padding:48px 16px;text-align:center;color:#aaa}",
    ".count,.section,.when,.remove{color:#aaa}input:focus-visible{outline:2px solid #8ab4f8}",
    ":host([data-theme=light]) .panel{background:#fff;color:#111827}",
    ":host([data-theme=light]) :is(h2,.owner){color:#111827}:host([data-theme=light]) header{border-color:#e2e5ea}",
    ":host([data-theme=light]) :is(.when,.section,.count,.text,.close,.empty,.remove){color:#5b6472}",
    ":host([data-theme=light]) :is(.row:hover,.more,button:hover,input){background:#f3f4f6;color:#1f2937;border-color:#cbd2dc}",
    ":host([data-theme=light]) .thumb{background-color:#e2e5ea;color:#5b6472}",
    ":host([data-theme=light]) :is(a,.kind){color:#0052b8}:host([data-theme=light]) .kind{background:#eff6ff}",
    "@media(max-width:640px){header{flex-wrap:wrap;gap:8px;padding:12px}h2{font-size:15px;white-space:normal;flex:1}input{flex:1 1 100%;order:4;font-size:16px}",
    ".row{display:grid;grid-template-columns:36px minmax(0,1fr) auto 40px;gap:6px;padding:8px 4px}.thumb,.thumb.round{width:36px;height:44px}.top{flex-wrap:wrap;gap:4px}.when{display:none}",
    ".kind{white-space:normal;overflow-wrap:anywhere;max-width:100%;box-sizing:border-box}.remove,.close{width:40px;height:40px}.remove{grid-column:4}}",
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
    const ownerText = info => !info.owner ? "" : info.name && info.name.toLowerCase() !== info.owner.toLowerCase()
      ? info.owner + " (" + info.name + ")" : info.owner;
    const lines = [...groups.values()].map(group => {
      group.records.sort((a, b) => (b.info?.at || 0) - (a.info?.at || 0));
      const lead = group.records.find(record => record.info) || group.records[0];
      const fallback = site.describeKey(lead.key);
      const info = lead.info || {};
      const kinds = [...new Set(group.records.map(record => trKind(record.info?.kind) || site.describeKey(record.key).kind))];
      const owner = ownerText(info);
      return {
        keys: group.keys,
        incomplete: canComplete(lead.key, lead.info) ? lead.key : null,
        at: info.at || 0,
        owner,
        text: (info.text || "").replace(/^Highlight · /, "Öne çıkan · "),
        kind: site.kindOf ? site.kindOf(kinds) : kinds.join(", "),
        /* A download from the home feed may have kept only the feed's own address. */
        link: (pathOf(info.link) !== "/" && info.link) || fallback.link || "",
        thumb: group.records.map(record => record.info?.thumb).find(Boolean) || "",
        round: fallback.round,
        id: fallback.id || "",
      };
    }).sort((a, b) => b.at - a.at);

    const host = document.createElement(HOST_TAG);
    host.dataset.panel = "";
    host.dataset.theme = ftResolveEffectiveTheme();
    const opener = document.activeElement;
    host.style.setProperty("--accent", site.accent);
    host.style.setProperty("--accent-bg", site.accentBg);
    const root = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = PANEL_CSS;
    const panel = document.createElement("div");
    panel.className = "panel";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", site.title);
    panel.setAttribute("aria-modal", "true");
    const header = document.createElement("header");
    const title = document.createElement("h2");
    title.textContent = site.title;
    const count = document.createElement("span");
    count.className = "count";
    const search = document.createElement("input");
    search.type = "search";
    search.placeholder = "Hesap, açıklama veya türe göre ara";
    search.setAttribute("aria-label", search.placeholder);
    count.setAttribute("role", "status");
    const close = document.createElement("button");
    close.className = "close";
    close.title = "Kapat (Esc)";
    close.setAttribute("aria-label", "Kapat");
    close.append(panelIcon("close"));
    header.append(title, count, search, close);
    const list = document.createElement("div");
    list.className = "list";
    const feedback = document.createElement("div");
    feedback.className = "undo";
    feedback.setAttribute("role", "status");
    panel.append(header, feedback, list);
    root.append(style, panel);

    /* Lines without an owner or picture are looked up as they come into view, one at a time with a
       pause, so Instagram isn't flooded; after a few without an answer, no more are asked for. */
    const waiting = [];
    let looking = false;
    let unanswered = 0;
    const lookUp = async () => {
      if (looking) return;
      looking = true;
      while (waiting.length && unanswered < 5 && host.isConnected) {
        const { line, row } = waiting.shift();
        /* Scrolled past or filtered out meanwhile: asked for when it shows again. */
        if (!line.incomplete || !row.isConnected) continue;
        const key = line.incomplete;
        line.incomplete = null;
        const info = await completeDetails(key).catch(() => null);
        unanswered = info ? 0 : unanswered + 1;
        if (info) {
          line.owner = ownerText(info) || line.owner;
          line.text = line.text || info.text;
          line.link = info.link || line.link;
          line.thumb = line.thumb || info.thumb || "";
          if (line.keys.length === 1) line.kind = trKind(info.kind) || line.kind;
          if (row.isConnected && !row.contains(root.activeElement)) row.replaceWith(renderLine(line));
        }
        await waitIn(window, 1200);
      }
      looking = false;
    };
    const inView = new IntersectionObserver(entries => {
      for (const { isIntersecting, target } of entries) {
        if (!isIntersecting) continue;
        inView.unobserve(target);
        waiting.push({ line: target.line, row: target });
      }
      lookUp();
    }, { root: list });

    let shown = PAGE_SIZE;
    /* What was removed while the panel is open, oldest first. Undone from the last one backwards, so
       each line returns to its place. */
    const removed = [];
    const restoreLast = () => {
      const { line, position, forgotten } = removed.pop();
      let restored = false;
      for (const { key, until, info } of forgotten) {
        if (until !== null && !(until > Date.now())) continue;
        restored = true;
        if (isDownloaded(key)) continue;
        downloaded.set(key, until);
        if (gm) {
          GM_setValue("d:" + key, until);
          if (info) GM_setValue("i:" + key, info);
        } else {
          database.then(db => db?.transaction(STORE, "readwrite").objectStore(STORE).put(until, key)).catch(() => {});
        }
        otherTabs?.postMessage({ key, until });
      }
      if (restored) lines.splice(position, 0, line);
    };
    const showUndo = () => {
      const undoButton = (text, action) => {
        const button = document.createElement("button");
        button.className = "more";
        button.textContent = text;
        button.addEventListener("click", () => {
          action();
          repaintAll();
          render();
          showUndo();
          (feedback.querySelector("button") || search).focus();
        });
        return button;
      };
      feedback.replaceChildren(
        ...(removed.length ? [undoButton("Geçmişten kaldırıldı · Geri al", restoreLast)] : []),
        ...(removed.length > 1 ? [undoButton("Tümünü geri al (" + removed.length + ")", () => {
          while (removed.length) restoreLast();
        })] : []));
    };
    const matching = () => {
      const words = ftFoldText(search.value).split(/\s+/).filter(Boolean);
      return lines.filter(line => {
        const text = ftFoldText(line.owner + " " + line.text + " " + line.kind + " " + line.id);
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
        const position = lines.indexOf(line);
        const forgotten = line.keys.map(key => ({ key, until: downloaded.get(key), info: gm && GM_getValue("i:" + key, null) }));
        for (const key of line.keys) forgetDownload(key);
        lines.splice(position, 1);
        removed.push({ line, position, forgotten });
        showUndo();
        const index = [...list.querySelectorAll(".remove")].indexOf(remove);
        render();
        const remaining = list.querySelectorAll(".remove");
        (remaining[Math.min(index, remaining.length - 1)] || search).focus({ preventScroll: true });
      });
      row.append(remove);
      if (line.incomplete) {
        row.line = line;
        inView.observe(row);
      }
      return row;
    };

    const shut = () => {
      inView.disconnect();
      host.remove();
      document.removeEventListener("keydown", onKey, true);
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
    const onKey = event => {
      if (event.key === "Tab") {
        const stops = [...root.querySelectorAll("input, button, a[href]")];
        const first = stops[0];
        const last = stops[stops.length - 1];
        if (!root.activeElement || root.activeElement === (event.shiftKey ? first : last)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      }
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
    M: "Karşılıklı",
    O: "Geri takip etmiyor",
    I: "Profil takip etmiyor",
    N: "İlişki yok",
  };

  const FT_TRANSITIONS = {
    "M->N": {
      key: "M->N", from: "M", to: "N", priority: 1, tone: "critical", canCheckAccount: true,
      label: "Karşılıklı takip bitti",
      shortLabel: "Karşılıklı → İlişki yok",
      detail: "İki taraf da artık birbirini takip etmiyor (takipten çıkarma, engel veya hesap dondurma).",
    },
    "M->O": {
      key: "M->O", from: "M", to: "O", priority: 2, tone: "danger", canCheckAccount: false,
      label: "Takibi bıraktı (yeni geri takip etmeyen)",
      shortLabel: "Karşılıklı → Geri takip etmiyor",
      detail: "Karşı taraf takibi bıraktı, profil hâlâ takip ediyor.",
    },
    "N->O": {
      key: "N->O", from: "N", to: "O", priority: 3, tone: "warn", canCheckAccount: false,
      label: "Yeni takip edildi (geri takip yok)",
      shortLabel: "Yeni takip → Geri takip etmiyor",
      detail: "Profil bu hesabı yeni takip etti, karşı taraf henüz geri takip etmiyor.",
    },
    "I->O": {
      key: "I->O", from: "I", to: "O", priority: 4, tone: "warn", canCheckAccount: false,
      label: "Profil takip etti, o takibi bıraktı",
      shortLabel: "Takipçiydi → Geri takip etmiyor",
      detail: "Profil bu hesabı takip etti ancak karşı taraf aynı arada takibi bıraktı.",
    },
    "M->I": {
      key: "M->I", from: "M", to: "I", priority: 5, tone: "info", canCheckAccount: false,
      label: "Profilin takibi bitti (o hâlâ takip ediyor)",
      shortLabel: "Karşılıklı → Sadece o takip ediyor",
      detail: "Profil takibi bıraktı veya karşı taraf profili takipçilerinden çıkardı.",
    },
    "O->N": {
      key: "O->N", from: "O", to: "N", priority: 6, tone: "muted", canCheckAccount: true,
      label: "Tek taraflı takip bitti",
      shortLabel: "Geri takip etmiyordu → İlişki yok",
      detail: "Profil takibi bıraktı, karşı taraf takipçiden çıkardı/engelledi veya hesap donduruldu.",
    },
    "I->N": {
      key: "I->N", from: "I", to: "N", priority: 7, tone: "muted", canCheckAccount: true,
      label: "Tek taraflı takipçi gitti",
      shortLabel: "Sadece o takip ediyordu → İlişki yok",
      detail: "Takipçi takibi bıraktı, takipçilerden çıkarıldı veya hesap donduruldu.",
    },
    "O->I": {
      key: "O->I", from: "O", to: "I", priority: 8, tone: "info", canCheckAccount: false,
      label: "O takip etti, profilin takibi bitti",
      shortLabel: "Profil takip ediyordu → Sadece o takip ediyor",
      detail: "Karşı taraf profili takip etti, profilin onu takibi düştü.",
    },
    "O->M": {
      key: "O->M", from: "O", to: "M", priority: 9, tone: "good", canCheckAccount: false,
      label: "Geri takip geldi (Karşılıklı oldu)",
      shortLabel: "Geri takip etmiyordu → Karşılıklı",
      detail: "Profil zaten takip ediyordu, karşı taraf da geri takip etti.",
    },
    "I->M": {
      key: "I->M", from: "I", to: "M", priority: 10, tone: "good", canCheckAccount: false,
      label: "Profil geri takip etti (Karşılıklı oldu)",
      shortLabel: "Takipçiydi → Karşılıklı",
      detail: "Karşı taraf takip ediyordu, profil de geri takip etti.",
    },
    "N->M": {
      key: "N->M", from: "N", to: "M", priority: 11, tone: "good", canCheckAccount: false,
      label: "Yeni karşılıklı takip",
      shortLabel: "İlişki yok → Karşılıklı",
      detail: "İki taraf da birbirini takip etti (veya dondurulmuş hesap geri açıldı).",
    },
    "N->I": {
      key: "N->I", from: "N", to: "I", priority: 12, tone: "good", canCheckAccount: false,
      label: "Yeni takipçi (profil geri takip etmiyor)",
      shortLabel: "İlişki yok → Yeni takipçi",
      detail: "Profili yeni takip etmeye başladı, profil henüz geri takip etmiyor.",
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

  /* An account's state in a snapshot, or null when it can't be told: missing from a list that was
     read only in part doesn't mean it wasn't there. */
  function ftKnownState(snap, id) {
    const sets = snap._sets || (snap._sets = ftComputeSnapshotSets(snap));
    const isFollowing = sets.followingSet.has(id);
    const isFollower = sets.followersSet.has(id);
    if ((!isFollowing && snap.complete?.following === false) || (!isFollower && snap.complete?.followers === false)) return null;
    return ftRelState(isFollowing, isFollower);
  }

  /* Checks if an account returned from N after previously dropping to N in earlier snapshots
     (a strong sign of temporary account deactivation/reactivation). */
  function ftFindPriorDrop(id, snapshotsUpToPrev) {
    let lastNonN = null;
    let dropped = null;
    for (const snap of snapshotsUpToPrev) {
      const state = ftKnownState(snap, id);
      if (state === null) continue;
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
    for (const id of list) {
      let scans = 1;
      let sinceAt = last.at;
      let enteredFrom = null;
      for (let i = snapshotsUpToCurr.length - 2; i >= 0; i--) {
        const snap = snapshotsUpToCurr[i];
        const state = ftKnownState(snap, id);
        if (state === null) continue;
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
      const state = ftKnownState(snap, id);
      for (const change of snap.usernameChanges || []) {
        if (String(change.id) === id) {
          events.push({ type: "username", at: snap.at, snapId: snap.id, from: change.from, to: change.to });
        }
      }
      if (state === null) continue;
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

  /* "complete", "incomplete", or "unverified" when the profile's own numbers were missing or
     clearly too low, so that nothing says whether the lists are whole. */
  function ftRecordStatus({ complete, reportedFollowers, reportedFollowing, followers, following }) {
    if (!complete) return "incomplete";
    const unsure = (reported, got) => reported === null || (typeof reported === "number" && got > reported + Math.max(3, Math.ceil(reported * 0.05)));
    return unsure(reportedFollowers, followers) || unsure(reportedFollowing, following) ? "unverified" : "complete";
  }
  const ftSnapshotStatus = snap => ftRecordStatus({
    complete: snap.complete?.followers !== false && snap.complete?.following !== false,
    reportedFollowers: snap.reported?.followers ?? null,
    reportedFollowing: snap.reported?.following ?? null,
    followers: snap.followers.length,
    following: snap.following.length,
  });
  const FT_STATUS_TAG = {
    complete: { text: "Tam", tone: "good", option: "" },
    incomplete: { text: "Eksik", tone: "warn", option: " [Eksik]" },
    unverified: { text: "Doğrulanamadı", tone: "warn", option: " [Doğrulanamadı]" },
  };
  const FT_UNVERIFIED_NOTE = "Profildeki takipçi ve takip sayıları okunamadı veya listeyle uyuşmuyor; listenin tam olup olmadığı bilinmiyor.";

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

  /* When each account was last in one of these snapshots' lists: Map of ID to time. */
  function ftLastSeenTimes(snapshots) {
    const seen = new Map();
    for (const snap of snapshots) {
      for (const id of [...(snap.followers || []), ...(snap.following || [])]) {
        if ((seen.get(String(id)) || 0) < snap.at) seen.set(String(id), snap.at);
      }
    }
    return seen;
  }

  /* Joins two records of one account. The name and marks come from the one seen last (seenA,
     seenB: when), the follower count and account check from the one asked last. */
  function ftJoinUserRecords(a, b, seenA = 0, seenB = 0) {
    const names = record => Array.isArray(record.h) ? record.h : [];
    const known = (record, seen) => Math.max(seen, ...names(record).map(pair => pair[0] || 0));
    const timeA = known(a, seenA);
    const timeB = known(b, seenB);
    const [newer, older, newerAt] = timeB > timeA ? [b, a, timeB] : [a, b, timeA];
    const joined = { ...newer };
    const history = new Map([...names(a), ...names(b)].map(pair => [pair[0] + "|" + pair[1], pair]));
    if (older.u && newer.u && older.u !== newer.u && ![...history.values()].some(pair => pair[1] === older.u)) {
      history.set("older", [newerAt, older.u]);
    }
    if (history.size) joined.h = [...history.values()].sort((x, y) => (x[0] || 0) - (y[0] || 0)).slice(-20);
    const counted = (older.fa || 0) > (newer.fa || 0) ? older : newer;
    delete joined.f;
    if (counted.fa) joined.fa = counted.fa;
    if (typeof counted.f === "number") joined.f = counted.f;
    /* A check from before the account was seen in a list again says nothing any more. */
    const checked = (older.sa || 0) > (newer.sa || 0) ? older : newer;
    delete joined.s;
    delete joined.sa;
    if (checked.s && (checked.sa || 0) >= Math.max(seenA, seenB)) {
      joined.s = checked.s;
      joined.sa = checked.sa;
    }
    return joined;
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
        const seenHere = ftLastSeenTimes(await ftStore.getAllSnapshots(pid));
        const seenInBackup = ftLastSeenTimes((bundle.snapshots || []).filter(snap => snap?.id).map(ftStripSnapshot));
        for (const [uid, record] of Object.entries(bundle.users || {})) {
          if (!record || typeof record !== "object") continue;
          const prev = mergedUsers[uid];
          mergedUsers[uid] = prev ? ftJoinUserRecords(prev, record, seenHere.get(uid), seenInBackup.get(uid)) : { ...record };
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

  /* How fast requests follow each other; ftChoosePace picks one. */
  const FT_PACES = [
    { delayRange: [250, 450], breatherEvery: 15, breatherRange: [2000, 3500], countDelayRange: [900, 1500], estSecPerPage: 1.7 },
    { delayRange: [700, 1100], breatherEvery: 15, breatherRange: [5000, 8000], countDelayRange: [1800, 2800], estSecPerPage: 2.5 },
    { delayRange: [1400, 2200], breatherEvery: 15, breatherRange: [8000, 14000], countDelayRange: [3000, 4500], estSecPerPage: 3.7 },
  ];
  /* When Instagram last limited the requests, and how long later scans start slower because of it. */
  const FT_LIMITED_KEY = "instagramDownloader.ftLimitedAt";
  const FT_LIMITED_MS = 6 * 60 * 60 * 1000;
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
  /* Between two readings the last record's accounts that are still missing are searched for by name
     instead, when they are at most this many per page of a reading: a search is a small, quick
     request, and a reading finds only a part of them. */
  const FT_SEARCHES_PER_PAGE = 2;
  const FT_SEARCH_MAX = 300;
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

  function ftRememberLimit() {
    try {
      localStorage.setItem(FT_LIMITED_KEY, String(Date.now()));
    } catch (ignored) {}
  }

  /* One step slower for lists that take many requests, and one after a recent limit. During a scan
     a limit slows it down further (slowDown). */
  function ftChoosePace(accounts = 0, now = Date.now()) {
    let limitedAt = 0;
    try {
      limitedAt = Number(localStorage.getItem(FT_LIMITED_KEY)) || 0;
    } catch (ignored) {}
    const recent = limitedAt > 0 && now - limitedAt < FT_LIMITED_MS;
    return FT_PACES[(accounts >= FT_LARGE_ACCOUNT_THRESHOLD ? 1 : 0) + (recent ? 1 : 0)];
  }
  const ftAccountTotal = meta => (meta?.reportedFollowers || 0) + (meta?.reportedFollowing || 0);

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
  /* Instagram's pages also give the viewer a 17-digit ID of Facebook's kind (1784..., as actorID),
     which is not the account's ID and matches no profile. */
  const ftIsAccountId = id => /^[1-9]\d*$/.test(String(id || "")) && !/^1784\d{13}$/.test(String(id));

  function ftExtractViewerIdFromText(text) {
    if (!text) return null;
    const regex = /"(?:viewerId|USER_ID|ACCOUNT_ID|actorID|ds_user_id)"\s*:\s*"(\d+)"/g;
    for (const m of text.matchAll(regex)) {
      if (ftIsAccountId(m[1])) return m[1];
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
      if (ftIsAccountId(stored)) {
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

  /* Shows the mode as an icon with its name beside it; the gallery pages hide the name. */
  function ftShowThemeMode(doc, btn, mode, effective) {
    const label = ftThemeButtonLabel(mode, effective);
    const name = doc.createElement("span");
    name.textContent = label;
    btn.textContent = "";
    btn.append(icon(doc, mode), name);
    btn.dataset.ftThemeBtn = mode;
    btn.setAttribute("aria-label", label);
    btn.title = label + "\nDe\u011fi\u015ftirmek i\u00e7in t\u0131kla: Oto (Instagram ile ayn\u0131) / A\u00e7\u0131k / Koyu";
  }

  function ftMakeThemeButton(doc) {
    const btn = doc.createElement("button");
    btn.type = "button";
    btn.className = "ft-btn";
    const refresh = () => {
      const { mode, effective } = ftApplyTheme(doc);
      ftShowThemeMode(doc, btn, mode, effective);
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
      /* Decoded first: as "Takip&#xe7;i", the followers' word would read as the one for following. */
      const meta = ftDecodeHtmlEntities(html.match(/<meta[^>]+(?:name|property)=["'](?:description|og:description)["'][^>]+content=["']([^"']+)["']/i)?.[1] || "");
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
    let viewerId = (await ftEnsureViewerId()) || (ftIsAccountId(hint?.viewerId) ? hint.viewerId : null);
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
    const pace = options.pace || ftChoosePace();
    const controller = {
      get paused() { return paused; },
      get cancelled() { return cancelled; },
      pageSize: options.pageSize || FT_PAGE_SIZE,
      delayRange: options.delayRange ? [...options.delayRange] : [...pace.delayRange],
      breatherEvery: options.breatherEvery ?? pace.breatherEvery,
      breatherRange: options.breatherRange ? [...options.breatherRange] : [...pace.breatherRange],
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
        ftRememberLimit();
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
              notify({ ...contextInfo, message: countdownLabel + " (" + sec + " sn bekleniyor…)" });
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

  const ftNeedsFollowerCount = (record, now = Date.now()) => !!record && !(now - (record.fa || 0) < FT_COUNT_MAX_AGE);

  function ftEstimateCountMinutes(total, pace = ftChoosePace()) {
    const middle = range => (range[0] + range[1]) / 2;
    const ms = total * (middle(pace.countDelayRange) + 400) + Math.floor(total / pace.breatherEvery) * middle(pace.breatherRange);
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
          if (limited) {
            ftRememberLimit();
            controller.delayRange = controller.delayRange.map(ms => Math.min(8000, ms * 2));
          }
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
  function ftReadingTarget(listState, expected) {
    const rows = listState.readingRows || 0;
    return typeof expected === "number" ? Math.min(expected, rows) : rows;
  }
  function ftNeedsAnotherReading(listState, expected) {
    const target = ftReadingTarget(listState, expected);
    const reading = listState.reading || 1;
    return !listState.cutOff && listState.usersMap.size < target && reading < FT_MAX_READINGS &&
      (reading === 1 || listState.readingNew > 0) && listState.page + (listState.readingPages || 0) <= FT_READING_PAGE_BUDGET;
  }

  /* Gives both lists the accounts of the profile's last record, to know whom to search for. */
  async function ftLoadPreviousLists(ctx) {
    const profile = (await ftStore.getProfiles())[ctx.meta.id];
    const last = profile?.lastSummary ? await ftStore.getSnapshot(ctx.meta.id, profile.lastSummary.snapId) : null;
    const users = last ? await ftStore.getUsers(ctx.meta.id) : {};
    for (const kind of ["followers", "following"]) {
      ctx[kind].previous = (last?.[kind] || []).filter(id => users[id]?.u).map(id => ({ id, username: users[id].u }));
    }
  }

  /* The last record's accounts that the list lacks and that weren't searched for yet. */
  const ftMissingSinceLast = listState =>
    (listState.previous || []).filter(({ id }) => !listState.usersMap.has(id) && !listState.searched?.has(id));

  /* Searches a list by name for accounts and adds those that are in it. Stops early when Instagram
     refuses, or when enough() says so. */
  async function ftSearchInList(userId, kind, listState, accounts, controller, describe, enough = () => false) {
    const result = { asked: 0, found: 0, refused: false };
    listState.searched = listState.searched || new Set();
    for (const [index, { id, username }] of accounts.entries()) {
      if (enough()) break;
      const progress = describe(index);
      controller.assertSameAccount?.();
      await controller.waitIfPaused(progress);
      controller.notify(progress);
      const response = await fetch("/api/v1/friendships/" + encodeURIComponent(userId) + "/" + kind +
        "/?count=12&query=" + encodeURIComponent(username) + "&search_surface=follow_list_page",
        { credentials: "same-origin", headers: ftApiHeaders() }).catch(() => null);
      const parsed = response ? await ftParseApiResponse(response) : null;
      controller.assertSameAccount?.();
      if (!parsed || parsed.errorKind === "rate_limit" || parsed.errorKind === "auth") {
        if (parsed?.errorKind === "rate_limit") controller.slowDown?.();
        result.refused = true;
        break;
      }
      result.asked++;
      /* Without a list in the answer nothing is known about the account: it may be asked again. */
      if (parsed.ok && Array.isArray(parsed.data?.users)) {
        listState.searched.add(id);
        const user = parsed.data.users.find(item => ftExtractUserIdentities(item).ids.includes(id));
        if (user) {
          listState.usersMap.set(id, { ...ftListEntry(user), pk: id });
          result.found++;
        }
      }
      controller.requestCount = (controller.requestCount || 0) + 1;
      await controller.sleep(Math.max(250, controller.delayRange[0]), progress);
      if (controller.breatherEvery > 0 && (index + 1) % (controller.breatherEvery * 2) === 0) {
        const [minPause, maxPause] = controller.breatherRange;
        await controller.sleep(minPause + Math.random() * (maxPause - minPause), progress, "H\u0131z s\u0131n\u0131r\u0131ndan ka\u00e7\u0131nmak i\u00e7in k\u0131sa mola");
      }
    }
    return result;
  }

  /* Accounts in the profile's last record that a scan didn't find may only have been skipped:
     each is searched for in the list by name before it counts as gone. */
  async function ftRecheckLost(ctx, controller) {
    const total = { asked: 0, found: 0 };
    const queues = ["followers", "following"].map(kind => [kind, ftMissingSinceLast(ctx[kind]).slice(0, FT_RECHECK_MAX)]);
    const expected = queues.reduce((sum, [, accounts]) => sum + accounts.length, 0);
    let before = 0;
    for (const [kind, accounts] of queues) {
      const start = before;
      const result = await ftSearchInList(ctx.meta.id, kind, ctx[kind], accounts, controller, index => ({
        phase: "verify", step: 2, fetched: start + index, expected, page: start + index + 1,
        message: "Listeden \u00e7\u0131km\u0131\u015f g\u00f6r\u00fcnenler do\u011frulan\u0131yor: " + (start + index + 1) + " / " + expected,
      }));
      total.asked += result.asked;
      total.found += result.found;
      if (result.refused) break;
      before += accounts.length;
    }
    return total;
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
          (typeof expected === "number" ? " / ~" + expected : "") + " (Sayfa " + (listState.page + 1) + ")…",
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
      /* In a further reading, the rest of the pages can't add anything to a list that is whole. */
      const whole = (listState.reading || 1) > 1 && listState.usersMap.size >= listState.target;
      if (whole) {
        listState.nextMaxId = null;
        listState.done = true;
      } else if (listState.page >= FT_PAGE_SAFETY_LIMIT) {
        listState.pageLimitHit = true;
        listState.nextMaxId = null;
        listState.done = true;
      } else if (!nextCursor || data.has_more === false || listState.emptyPages >= 2 || listState.seenCursors.has(nextCursor)) {
        /* A page address seen before, or empty pages while more are promised: the list was cut off. */
        listState.cutOff = !!nextCursor && data.has_more !== false;
        listState.nextMaxId = null;
        const again = ftNeedsAnotherReading(listState, expected);
        const searchLimit = Math.min(FT_SEARCH_MAX, listState.readingPages * FT_SEARCHES_PER_PAGE);
        listState.target = ftReadingTarget(listState, expected);
        const isWhole = () => listState.usersMap.size >= listState.target;
        /* The state belongs to what comes after the searches, so a scan stopped during them goes on
           from there. */
        if (again) {
          listState.reading = (listState.reading || 1) + 1;
          listState.readingPages = listState.readingRows = listState.readingNew = listState.emptyPages = 0;
          listState.seenCursors = new Set();
        } else {
          listState.done = true;
        }
        /* Also when the page budget allows no further reading: a large list gets whole only so. */
        const missing = listState.cutOff || isWhole() ? [] : ftMissingSinceLast(listState);
        if (missing.length && missing.length <= searchLimit) {
          await ftSearchInList(userId, kind, listState, missing, controller, index => ({
            phase: kind, fetched: listState.usersMap.size, expected, page: listState.page,
            message: label + ": \u00f6nceki kay\u0131ttaki eksikler isimle aran\u0131yor (" + (index + 1) + " / " + missing.length + ")…",
          }), isWhole);
        }
        if (again && isWhole()) listState.done = true;
        if (!listState.done) {
          const pageCtx = { phase: kind, fetched: listState.usersMap.size, expected, page: listState.page };
          controller.notify({ ...pageCtx, message: label + ": Instagram'\u0131n atlad\u0131\u011f\u0131 hesaplar aran\u0131yor (" + listState.reading + ". tur)…" });
          await controller.sleep(controller.delayRange[1], pageCtx);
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
            message: "\u0130li\u015fkiler do\u011frulan\u0131yor: " + i + " / " + batchTargets.length + "…",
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
            message: "Tek tarafl\u0131 ili\u015fkiler do\u011frulan\u0131yor: " + (i + 1) + " / " + showQueue.length + "…",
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
          message: "Liste arama do\u011frulamas\u0131 (" + (i + 1) + " / " + ids.length + ")…",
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
        controller.notify({ phase: "meta", fetched: 0, expected: null, page: 0, message: "Profil bilgisi al\u0131n\u0131yor…" });
        ctx.meta = await ftFetchProfileMeta(username, knownId);
        if (!ctx.meta.canAccess) {
          throw new Error("Bu hesap gizli ve takip etmiyorsun; takip\u00e7i/takip listesi al\u0131namaz.");
        }
      }
      if (!ctx.followers.previous) await ftLoadPreviousLists(ctx);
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
        verifyInfo.recheck = await ftRecheckLost(ctx, controller);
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
        searchedByName: { followers: ctx.followers.searched?.size || 0, following: ctx.following.searched?.size || 0 },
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
        label: "Hesaba erişilemiyor",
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
    "--ft-bg:#f8f9fb;--ft-surface:#ffffff;--ft-surface-alt:#f3f4f6;--ft-surface-hover:#f5f7fa;--ft-surface-head:#f4f5f7;",
    "--ft-border:#e2e5ea;--ft-border-soft:#e8ebef;--ft-border-strong:#cbd2dc;--ft-input-bg:#ffffff;--ft-input-border:#d1d5db;",
    "--ft-btn-bg:#ffffff;--ft-btn-hover:#f3f4f6;--ft-text:#1f2937;--ft-strong:#111827;--ft-muted:#5b6472;--ft-subtext:#374151;",
    "--ft-link:#0064e0;--ft-primary:#0064e0;--ft-primary-hover:#0056c2;--ft-active-bg:#eff6ff;--ft-active-border:#3b82f6;",
    "--ft-chip-bg:#ffffff;--ft-chip-hover:#f3f4f6;--ft-chip-border:#d5dae2;--ft-chip-active-bg:rgba(0,149,246,.14);",
    "--ft-tab-hover:#eceff4;--ft-badge-bg:rgba(17,24,39,.08);--ft-badge-active:rgba(255,255,255,.26);",
    "--ft-prog-track:#e5e7eb;--ft-toast-bg:#111827;--ft-toast-border:#1f2937;--ft-toast-text:#ffffff;",
    "--ft-modal-bg:rgba(15,23,42,.48);--ft-selected-row:rgba(0,149,246,.1);",
    "--ft-crit-bg:rgba(225,29,72,.1);--ft-crit-border:rgba(225,29,72,.35);--ft-crit-text:#be123c;--ft-crit-banner:#881337;",
    "--ft-dang-bg:rgba(220,38,38,.1);--ft-dang-border:rgba(220,38,38,.32);--ft-dang-text:#b91c1c;--ft-dang-banner:#7f1d1d;",
    "--ft-warn-bg:rgba(217,119,6,.11);--ft-warn-border:rgba(217,119,6,.35);--ft-warn-text:#92400e;--ft-warn-banner:#78350f;",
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
    "main{max-width:1600px;margin:auto;padding:20px clamp(16px,3vw,44px) 80px;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}",
    ".ft-top{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px}",
    ".ft-title-group{display:flex;flex-direction:column;gap:4px;min-width:0}",
    ".ft-crumb{appearance:none;border:0;background:none;padding:0;font-family:inherit;font-size:13px;color:var(--ft-muted);display:inline-flex;align-items:center;gap:6px;cursor:pointer;width:max-content}",
    ".ft-crumb:hover{color:var(--ft-strong)}",
    "h1{margin:0;font-size:24px;font-weight:700;color:var(--ft-strong);display:flex;align-items:center;flex-wrap:wrap;gap:10px}",
    "h1 .ft-sub{font-size:14px;font-weight:400;color:var(--ft-muted)}",
    ".ft-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px}",
    ".ft-btn{appearance:none;border:1px solid var(--ft-border);background:var(--ft-btn-bg);color:var(--ft-text);border-radius:10px;padding:8px 14px;font-family:inherit;font-size:13px;font-weight:600;line-height:1.2;cursor:pointer;display:inline-flex;align-items:center;gap:6px;transition:background .15s,border-color .15s,opacity .15s}",
    ".ft-btn:hover:not(:disabled){background:var(--ft-btn-hover);border-color:var(--ft-border-strong)}",
    ".ft-btn svg{width:16px;height:16px;flex:none;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}",
    "[data-ft-theme-btn='auto'] path:last-child{fill:currentColor}",
    ".ft-btn:disabled{opacity:.45;cursor:not-allowed}",
    ".ft-btn.primary{background:var(--ft-primary);border-color:var(--ft-primary);color:#fff}",
    ".ft-btn.primary:hover:not(:disabled){background:var(--ft-primary-hover);border-color:var(--ft-primary-hover)}",
    ".ft-btn.danger{color:var(--ft-btn-danger-text);border-color:var(--ft-btn-danger-border);background:var(--ft-btn-danger-bg)}",
    ".ft-btn.danger:hover:not(:disabled){background:var(--ft-btn-danger-hover)}",
    ".ft-btn.sm{padding:5px 10px;font-size:12px;border-radius:8px}",
    ".ft-input,.ft-select{background:var(--ft-input-bg);border:1px solid var(--ft-input-border);color:var(--ft-strong);border-radius:10px;padding:8px 12px;font-family:inherit;font-size:13px;outline:none}",
    ".ft-input:focus,.ft-select:focus{border-color:var(--ft-active-border)}",
    ".ft-banner{border-radius:12px;padding:12px 16px;margin-bottom:12px;border:1px solid var(--ft-border);background:var(--ft-surface);display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px}",
    ".ft-banner.critical{background:var(--ft-crit-bg);border-color:var(--ft-crit-border);color:var(--ft-crit-banner)}",
    ".ft-banner.danger{background:var(--ft-dang-bg);border-color:var(--ft-dang-border);color:var(--ft-dang-banner)}",
    ".ft-banner.warn{background:var(--ft-warn-bg);border-color:var(--ft-warn-border);color:var(--ft-warn-banner)}",
    ".ft-banner.good{background:var(--ft-good-bg);border-color:var(--ft-good-border);color:var(--ft-good-banner)}",
    ".ft-banner.info{background:var(--ft-info-bg);border-color:var(--ft-info-border);color:var(--ft-info-banner)}",
    ".ft-banner-body{display:flex;flex-direction:column;gap:4px;min-width:0;flex:1}",
    ".ft-banner.slim{padding:7px 14px;margin-bottom:10px}",
    ".ft-banner.slim .ft-banner-body{flex-direction:row;flex-wrap:wrap;align-items:baseline;gap:2px 10px}",
    ".ft-banner-title{font-weight:700;font-size:14px}",
    ".ft-banner-desc{font-size:12.5px;opacity:.92}",
    ".ft-progress-bar{width:100%;height:7px;background:var(--ft-prog-track);border-radius:999px;overflow:hidden;margin-top:6px}",
    ".ft-progress-fill{height:100%;background:linear-gradient(90deg,#3b82f6,#60a5fa);border-radius:999px;transition:width .25s ease}",
    ".ft-compare{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:8px 12px;background:var(--ft-surface);border:1px solid var(--ft-border);border-radius:12px;margin-bottom:12px}",
    ".ft-compare label{display:inline-flex;align-items:center;flex-wrap:wrap;gap:8px;max-width:100%;font-size:12px;color:var(--ft-muted);font-weight:600}",
    ".ft-compare select{max-width:340px}",
    ".ft-kpis{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:10px;margin-bottom:10px}",
    ".ft-kpi{appearance:none;position:relative;display:flex;flex-direction:column;align-items:flex-start;width:100%;text-align:left;font:inherit;color:inherit;background:var(--ft-surface);border:1px solid var(--ft-border);border-radius:12px;padding:12px 14px;cursor:pointer;transition:border-color .15s,background .15s}",
    ".ft-kpi:hover{background:var(--ft-surface-hover);border-color:var(--ft-border-strong)}",
    ".ft-kpi.active{border-color:var(--ft-active-border);background:var(--ft-active-bg)}",
    ".ft-kpi-label{display:block;font-size:13px;color:var(--ft-muted);font-weight:600;margin:0 18px 4px 0;flex:1}",
    ".ft-kpi-val{font-size:26px;font-weight:700;color:var(--ft-strong);display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}",
    ".ft-kpi-sub{display:block;font-size:13px;color:var(--ft-muted);margin-top:2px}",
    ".ft-delta{font-size:12px;font-weight:700;padding:2px 7px;border-radius:999px}",
    ".ft-delta.pos{background:var(--ft-good-bg);color:var(--ft-good-text)}",
    ".ft-delta.neg{background:var(--ft-dang-bg);color:var(--ft-dang-text)}",
    ".ft-delta.zero{background:var(--ft-mute-bg);color:var(--ft-muted)}",
    ".ft-tabs{display:flex;flex-wrap:wrap;gap:6px;border-bottom:1px solid var(--ft-border);margin-bottom:10px}",
    ".ft-tab{appearance:none;border:0;border-bottom:2px solid transparent;transition:color .15s,border-color .15s;background:transparent;color:var(--ft-muted);padding:9px 13px;font-family:inherit;font-size:14px;font-weight:600;line-height:1.2;cursor:pointer;display:inline-flex;align-items:center;gap:6px}",
    ".ft-tab:hover{color:var(--ft-strong);background:var(--ft-tab-hover)}",
    ".ft-tab.active{color:var(--ft-link);border-color:currentColor}",
    ".ft-tab .ft-badge-num{font-size:11px;padding:1px 6px;border-radius:999px;background:var(--ft-badge-bg)}",
    ".ft-tab.active .ft-badge-num{background:var(--ft-chip-active-bg)}",
    ".ft-toolbar,.ft-traits,.ft-tags,.ft-list-heading{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-width:0}",
    ".ft-toolbar .ft-search{width:100%;min-width:0;padding-left:34px;min-height:36px}",
    ".ft-toolbar .ft-select{margin-inline-start:auto;min-height:36px}",
    ".ft-filter{display:inline-flex;align-items:center;gap:6px;min-height:36px;padding:6px 10px;border-radius:10px;border:1px solid var(--ft-border);background:var(--ft-btn-hover);color:var(--ft-muted);font-family:inherit;font-size:13px;font-weight:600;cursor:pointer;transition:background-color .15s,color .15s,border-color .15s}",
    ".ft-filter[aria-pressed=true]{color:var(--ft-link);background:var(--ft-active-bg);border-color:var(--ft-chip-active-bg)}",
    ".ft-filter svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}",
    ".ft-filter.only{background:var(--ft-chip-active-bg);border-color:var(--ft-active-border)}",
    ".ft-filter:hover{border-color:currentColor}",
    ".ft-filter:focus-visible{outline:2px solid var(--ft-active-border);outline-offset:2px}",
    ".ft-filter .ft-badge-num{font-size:11px;padding:2px 6px;border-radius:999px;background:var(--ft-badge-bg);font-variant-numeric:tabular-nums}",
    ".ft-filter[aria-pressed=true] .ft-badge-num{background:var(--ft-chip-active-bg)}",
    ".ft-sr{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden;white-space:nowrap}",
    ".ft-shown{display:flex;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:10px;font-size:13px;color:var(--ft-muted)}",
    ".ft-chips{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-bottom:14px}",
    ".ft-chip{appearance:none;border:1px solid var(--ft-chip-border);background:var(--ft-chip-bg);color:var(--ft-subtext);border-radius:999px;padding:5px 11px;font-family:inherit;font-size:12px;font-weight:600;line-height:1.2;cursor:pointer;display:inline-flex;align-items:center;gap:5px}",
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
    ".ft-group-title{font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--ft-muted);margin:18px 0 8px;display:flex;align-items:center;gap:8px}",
    ".ft-list{background:var(--ft-surface);border:1px solid var(--ft-border);border-radius:12px}",
    ".ft-row{display:flex;align-items:center;gap:12px;padding:9px 14px;transition:background .12s;scroll-margin-top:130px}",
    ".ft-row:hover,.ft-row:focus-within{background:var(--ft-surface-hover)}",
    ".ft-avatar{width:40px;height:40px;border-radius:50%;flex:none;display:grid;place-items:center;font-weight:700;font-size:14px;color:#fff;overflow:hidden;position:relative;user-select:none}",
    ".ft-avatar img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}",
    ".ft-user-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}",
    ".ft-user-top{display:grid;align-items:center;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr) minmax(0,1fr) minmax(0,1fr);gap:10px;min-width:0}",
    ".ft-uname{font-weight:600;color:var(--ft-strong);font-size:14px}",
    ".ft-fname{color:var(--ft-muted);font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:280px}",
    ".ft-user-meta{display:flex;flex-wrap:wrap;align-items:center;gap:6px;font-size:12px;color:var(--ft-muted)}",
    ".ft-tag{display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:600;max-width:100%;white-space:normal}",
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
    ".ft-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(320px,100%),1fr));gap:14px}",
    ".ft-card{background:var(--ft-surface);border:1px solid var(--ft-border);border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:12px}",
    ".ft-card-head{display:flex;align-items:center;gap:12px}",
    ".ft-card-name{font-weight:700;font-size:15px;color:var(--ft-strong);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
    ".ft-card-meta{font-size:12px;color:var(--ft-muted);margin-top:2px}",
    ".ft-card-stats{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}",
    ".ft-stat-mini{background:var(--ft-surface-alt);border-radius:9px;padding:8px 10px}",
    ".ft-stat-mini .k{font-size:11px;color:var(--ft-muted)}",
    ".ft-stat-mini .v{font-size:15px;font-weight:700;color:var(--ft-strong);margin-top:2px}",
    ".ft-table-wrap{overflow-x:auto;border:1px solid var(--ft-border);border-radius:12px;background:var(--ft-surface)}",
    "table.ft-table{width:100%;border-collapse:collapse;font-size:13px}",
    ".ft-table th,.ft-table td{padding:10px 9px;border-bottom:1px solid var(--ft-border-soft);text-align:left;vertical-align:middle}",
    ".ft-table th{color:var(--ft-muted);font-size:12px;font-weight:600;background:var(--ft-surface-head);white-space:nowrap}",
    ".ft-table tr:last-child td{border-bottom:none}",
    ".ft-table tr.selected{background:var(--ft-selected-row)}",
    ".ft-modal-bg{position:fixed;inset:0;background:var(--ft-modal-bg);z-index:9999;display:grid;place-items:center;padding:18px}",
    ".ft-modal{width:min(640px,100%);max-height:85vh;background:var(--ft-surface);border:1px solid var(--ft-border);border-radius:16px;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 24px 70px rgba(0,0,0,.35)}",
    ".ft-modal-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:16px 18px;border-bottom:1px solid var(--ft-border)}.ft-modal-head>*{min-width:0}.ft-modal-head>.ft-btn{flex:none}",
    ".ft-modal-body{padding:16px 18px;overflow:auto;display:flex;flex-direction:column;gap:12px}",
    ".ft-modal-title{font-weight:700;font-size:16px;color:var(--ft-strong);display:flex;align-items:center;gap:8px;flex-wrap:wrap}",
    ".ft-modal-sub{font-size:12.5px;color:var(--ft-muted);margin-top:2px}",
    ".ft-tl-item{display:flex;gap:12px;padding:10px 12px;border-radius:10px;background:var(--ft-surface-alt);border:1px solid var(--ft-border-soft)}",
    ".ft-tl-date{font-size:12px;color:var(--ft-muted);white-space:nowrap;min-width:128px}",
    ".ft-tl-body{display:flex;flex-direction:column;gap:4px;min-width:0;flex:1}",
    ".ft-tl-desc{font-size:12.5px;color:var(--ft-subtext)}",
    ".ft-tl-body .ft-tag{align-self:flex-start;white-space:normal}",
    ".ft-table-actions{display:flex;gap:6px;white-space:nowrap}",
    "button:focus-visible,summary:focus-visible,a:focus-visible{outline:2px solid var(--ft-active-border);outline-offset:2px}",
    ".ft-menu{position:relative}",
    ".ft-menu summary{list-style:none}",
    ".ft-menu summary::-webkit-details-marker{display:none}",
    ".ft-menu-list{position:absolute;max-height:min(420px,75vh);overflow:auto;max-width:calc(100vw - 16px);right:0;top:calc(100% + 6px);z-index:20;min-width:210px;display:flex;flex-direction:column;padding:6px;background:var(--ft-surface);border:1px solid var(--ft-border-strong);border-radius:12px;box-shadow:0 12px 34px rgba(0,0,0,.22)}",
    ".ft-menu-list .ft-btn{border-color:transparent;background:transparent;padding:10px}",
    "[hidden]{display:none!important}",
    ".ft-actions form,.ft-input,.ft-select,.ft-btn,.ft-banner-body,.ft-table-actions{min-width:0;max-width:100%}",
    ".ft-actions form .ft-input{flex:1;width:270px}.ft-actions form button{flex:none}",
    ".ft-btn,.ft-input,.ft-select{font-size:14px}.ft-btn.sm,.ft-chips summary,.ft-list-heading summary{font-size:13px}",
    ".ft-input:focus-visible,.ft-select:focus-visible{outline:2px solid var(--ft-link);outline-offset:2px}",
    ".ft-card-target{all:unset;cursor:pointer;text-overflow:ellipsis;overflow:hidden;white-space:nowrap;display:block;max-width:100%}",
    ".ft-card-target:hover{color:var(--ft-link)}.ft-card-target:focus-visible{outline-offset:-2px}",
    ".ft-actions>.ft-menu:last-child{margin-left:auto}.ft-menu-list .danger{border-top:1px solid var(--ft-border)}",
    ".ft-range-toggle{display:none}.ft-empty .ft-btn{margin:8px auto;display:flex}",
    ".ft-profile{color:var(--ft-strong);min-width:0;line-height:1.2}.ft-profile svg{color:var(--ft-link);margin-left:6px}",
    ".ft-list-heading .ft-chips{margin:0 0 0 8px;background:var(--ft-surface-alt);border-radius:10px;padding:2px;gap:2px}",
    ".ft-list-heading .ft-chip{background:transparent;color:var(--ft-muted);border-color:transparent;border-radius:8px}",
    ".ft-list-heading .ft-chip.active,.ft-list-heading .ft-chip:hover{background:var(--ft-surface);border-color:var(--ft-border);color:var(--ft-strong);box-shadow:none}",
    ".ft-list-heading .ft-chip.active{color:var(--ft-link)}",
    ".ft-range>label{display:grid;grid-template-columns:auto minmax(0,1fr);gap:0 8px;align-items:center}",
    ".ft-range .ft-card-meta{grid-column:2}.ft-range select{width:100%;max-width:260px;padding:6px 8px}",
    ".ft-crumb svg,.ft-profile svg,.ft-range>svg,.ft-kpi svg,.ft-search-field svg,.ft-avatar svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}",
    ".ft-kpi svg{position:absolute;top:14px;right:10px;color:var(--ft-muted);opacity:.55;transition:opacity .15s}",
    ".ft-kpi:hover,.ft-kpi:focus-visible{border-color:var(--ft-active-border)}.ft-kpi:hover svg,.ft-kpi.active svg{color:var(--ft-link);opacity:1}",
    ".ft-chips{margin-bottom:4px}.ft-chips .ft-btn{padding:6px 10px}.ft-chips .ft-menu-list{width:260px}",
    ".ft-chips .ft-menu-list button{border-radius:8px;min-height:34px}.ft-chip.active{box-shadow:inset 0 0 0 1px currentColor}",
    ".ft-tools{position:sticky;top:0;z-index:5;background:var(--ft-bg);padding:8px 0 10px}",
    ".ft-list-heading{margin-bottom:8px}.ft-list-heading h2{font-size:18px;margin:0}.ft-list-heading .ft-menu{margin-left:auto}",
    ".ft-list-heading summary{padding:5px 8px;background:transparent;border-color:transparent;color:var(--ft-muted)}",
    ".ft-search-field{position:relative;flex:1 1 270px;max-width:480px}.ft-search-field svg{position:absolute;left:11px;top:50%;transform:translateY(-50%);color:var(--ft-muted)}",
    ".ft-help summary{width:32px;height:32px;padding:0;justify-content:center;border-radius:50%;color:var(--ft-muted)}.ft-help summary svg{display:none}",
    ".ft-help .ft-menu-list{width:290px}.ft-hint{padding:8px;font-size:13px;color:var(--ft-subtext)}",
    ".ft-filter[aria-pressed=false] svg{background:linear-gradient(45deg,transparent 44%,currentColor 45% 54%,transparent 55%)}",
    ".ft-row+.ft-row{border-top:1px solid var(--ft-border-soft)}.ft-row:first-child{border-radius:12px 12px 0 0}.ft-row:last-child{border-radius:0 0 12px 12px}",
    ".ft-list>.ft-group-title{margin:0;padding:10px 14px;background:var(--ft-surface-head)}.ft-list>.ft-group-title:first-child{border-radius:12px 12px 0 0}",
    ".ft-row .ft-avatar{width:36px;height:36px;font-size:13px}.ft-tags{gap:4px}.ft-tags:nth-last-child(2){grid-column:3}",
    ".ft-row .ft-history{color:var(--ft-muted);background:transparent;border-color:transparent}.ft-history:hover{color:var(--ft-link)}",
    ".ft-compact .ft-row{padding-block:6px}.ft-compact .ft-row .ft-avatar{width:32px;height:32px;font-size:12px}",
    ".ft-table:not(.ft-expanded) :is(td,th):is(:nth-child(6),:nth-child(7),:nth-child(8)){display:none}",
    ".ft-table-wrap{max-height:70vh}.ft-table th{position:sticky;top:0;z-index:2}.ft-table td{overflow-wrap:anywhere}.ft-table .ft-tag{white-space:nowrap}",
    ".ft-table :is(td,th):nth-child(n+3):nth-child(-n+8){text-align:right}.ft-table td:nth-child(10){max-width:180px}",
    ".ft-table td:nth-child(10) button{white-space:normal;overflow-wrap:anywhere}.ft-table td:nth-child(2){position:sticky;left:0;background:var(--ft-surface)}",
    ".ft-table tr.selected td{background:var(--ft-active-bg)}.ft-table-actions{align-items:center;flex-wrap:wrap}",
    ".ft-table .ft-menu[open]{z-index:3}.ft-table .ft-menu-list{position:static;min-width:0;transform:none!important}",
    ".ft-card,.ft-menu,.ft-menu-list .ft-btn,.ft-card-stats>*{min-width:0}.ft-menu-list .ft-btn{flex-shrink:0;white-space:normal}.ft-menu-list .ft-chip{flex-shrink:0;text-align:left}",
    ".ft-modal-bg{animation:ft-enter .14s ease-out}@keyframes ft-enter{from{opacity:0}to{opacity:1}}",
    ".ft-notices{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);z-index:10000;display:grid;gap:8px;max-height:45vh;overflow:auto;width:max-content;max-width:94vw}",
    ".ft-toast .ft-btn{margin-left:12px}",
    "@media(max-width:1023px){.ft-kpis{grid-template-columns:repeat(6,minmax(0,1fr))}.ft-kpi{grid-column:span 2}.ft-kpi:nth-child(n+4){grid-column:span 3}",
    ".ft-user-top{display:flex;flex-wrap:wrap;gap:4px 8px}.ft-tags:empty{display:none}.ft-fname{max-width:100%}.ft-toolbar .ft-select{margin-left:0}",
    ".ft-search-field{max-width:none}.ft-compare select{max-width:100%}.ft-table-wrap{max-height:none;overflow:visible;background:none;border:0}",
    "table.ft-table,.ft-table tbody,.ft-table thead,.ft-table tr{display:block}.ft-table thead th:not(:first-child){display:none}",
    ".ft-table thead th:first-child:after{content:'Tüm eski kayıtları seç'}.ft-table tr{background:var(--ft-surface);border:1px solid var(--ft-border);border-radius:12px;padding:8px;margin-bottom:10px}",
    ".ft-table tr.selected{border-color:var(--ft-active-border)}.ft-table td,.ft-table td:nth-child(2){display:flex;position:static;align-items:center;justify-content:space-between;gap:8px;padding:6px;max-width:none;text-align:right}",
    ".ft-table td:nth-child(10){max-width:none}.ft-table td[data-label]:not(:last-child):before{content:attr(data-label);color:var(--ft-muted);text-align:left}.ft-table td:nth-child(2){flex-wrap:wrap}.ft-table-actions{white-space:normal}}",
    "@media(max-width:767px){main{padding:14px 12px 60px}.ft-top{gap:10px}.ft-actions,.ft-actions form{width:100%}.ft-kpis{grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}",
    ".ft-kpi,.ft-kpi:nth-child(n+4){grid-column:span 1;padding:10px}.ft-kpi:last-child{grid-column:1/-1;flex-direction:row;align-items:center;gap:6px;padding-right:30px}.ft-kpi:last-child .ft-kpi-label{margin:0;flex:1 0 auto}.ft-kpi:last-child .ft-kpi-sub{max-width:38%}.ft-kpi-val{font-size:22px}.ft-kpi-sub{font-size:12px}",
    ".ft-tl-item{flex-direction:column;gap:4px}.ft-range>svg{display:none}.ft-range>label{width:100%;grid-template-columns:65px minmax(0,1fr)}",
    ".ft-range-toggle{display:flex;justify-content:space-between;width:100%;margin-bottom:8px}.ft-range-toggle[aria-expanded=false]+.ft-range{display:none}",
    ".ft-toolbar .ft-search-field{flex-basis:100%}.ft-traits{gap:5px}.ft-filter{padding:6px;gap:4px}.ft-tools{position:static}.ft-list-heading .ft-chips{order:3;width:100%;margin:0}.ft-list-heading .ft-chip{flex:auto;justify-content:center}.ft-range{gap:5px;padding:8px}.ft-kpi{padding-block:7px}",
    ".ft-row{gap:8px;padding:9px;flex-wrap:wrap}.ft-row-actions{max-width:100%}.ft-row .ft-history span{display:none}.ft-row .ft-history{padding:8px}",
    ".ft-tab{padding:8px 6px;font-size:13px;gap:3px}.ft-tabs{gap:3px}.ft-list-heading h2{font-size:16px}.ft-user-main{flex-basis:50%}}",
    "@media(max-width:479px){h1{font-size:20px}.ft-tab{font-size:12px;padding-inline:4px}.ft-tab .ft-badge-num{padding-inline:4px}",
    ".ft-filter{font-size:12px}.ft-filter svg{width:14px}.ft-filter .ft-badge-num{padding-inline:4px}.ft-card-stats{grid-template-columns:1fr 1fr}}",
    "@media(pointer:coarse){.ft-btn,.ft-filter,.ft-tab,.ft-chip,.ft-select,.ft-crumb{min-height:42px}.ft-help summary,.ft-history{min-width:42px}.ft-input,.ft-select{font-size:16px}}",
    "@media(prefers-reduced-motion:reduce){*,*::before,*::after{transition:none!important;animation:none!important}}",
    ".ft-toast{display:flex;align-items:center;justify-content:space-between;overflow-wrap:anywhere;background:var(--ft-toast-bg);color:var(--ft-toast-text);border:1px solid var(--ft-toast-border);padding:10px 16px;border-radius:12px;font-size:13px;box-shadow:0 10px 30px rgba(0,0,0,.35)}",
    ".pc-kpis{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin-bottom:14px}",
    ".pc-kpi{background:var(--ft-surface);border:1px solid var(--ft-border);border-radius:12px;padding:12px 14px;display:flex;flex-direction:column;gap:4px}",
    ".pc-kpi-label{font-size:12px;color:var(--ft-muted);font-weight:600}",
    ".pc-kpi-row{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}",
    ".pc-kpi-val{font-size:24px;font-weight:700;letter-spacing:-.02em}",
    ".pc-kpi-sub{font-size:12px;color:var(--ft-muted)}",
    ".pc-table-wrap{overflow-x:auto;border:1px solid var(--ft-border);border-radius:12px;background:var(--ft-surface)}",
    "table.pc-table{width:100%;border-collapse:collapse;font-size:13px}",
    ".pc-table th,.pc-table td{padding:10px 12px;border-bottom:1px solid var(--ft-border-soft);text-align:left;vertical-align:middle}",
    ".pc-table th{color:var(--ft-muted);font-size:12px;font-weight:600;background:var(--ft-surface-head);white-space:nowrap}",
    ".pc-table tr:last-child td{border-bottom:none}",
    ".pc-table :is(th,td):nth-child(n+2):nth-child(-n+5){text-align:right;white-space:nowrap}",
    ".pc-table :is(th,td):last-child{text-align:right;width:1%}",
    ".pc-date-sub{font-size:11px;color:var(--ft-muted);margin-top:2px}",
    "@media(max-width:767px){.pc-kpis{grid-template-columns:1fr}.pc-table-wrap{overflow:visible;background:none;border:0}",
    "table.pc-table,.pc-table tbody,.pc-table tr{display:block}.pc-table thead{display:none}",
    ".pc-table tr{background:var(--ft-surface);border:1px solid var(--ft-border);border-radius:12px;padding:8px 10px;margin-bottom:10px}",
    ".pc-table td,.pc-table td:nth-child(n+2):nth-child(-n+5),.pc-table td:last-child{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 2px;text-align:right;width:auto}",
    ".pc-table td[data-label]:before{content:attr(data-label);color:var(--ft-muted);text-align:left;font-size:12px}}",
  ].join("");

  const FT_PAGE_LIMIT = 150;

  /* Text as compared in searches: without case, accents or decorative letters, so that "irem"
     finds "\u0130rem" and "cagri" finds "\u00c7a\u011fr\u0131". */
  function ftFoldText(text) {
    return String(text || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\u0131/g, "i");
  }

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
    return (n > 0 ? "+" : "") + n.toLocaleString("tr-TR");
  }

  function ftAvatarHue(seed) {
    let hash = 0;
    const text = String(seed || "u");
    for (let i = 0; i < text.length; i++) hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
    return [210, 265, 168, 193, 28, 284, 220, 150, 325, 249][Math.abs(hash) % 10];
  }

  function ftMakeAvatar(doc, id, username, sessionPic, name = "") {
    const box = doc.createElement("div");
    box.className = "ft-avatar";
    const hue = ftAvatarHue(id || username);
    box.style.background = "hsl(" + hue + ",55%,91%)";
    box.style.color = "hsl(" + hue + ",50%,28%)";
    box.setAttribute("aria-hidden", "true");
    const words = String(name || "").match(/[\p{L}\p{N}]+/gu) || [];
    const letters = words.length > 1 ? words[0][0] + words[words.length - 1][0]
      : (words[0] || username || "").replace(/[^\p{L}\p{N}]/gu, "").slice(0, 2);
    if (letters) box.textContent = letters.toLocaleUpperCase("tr-TR");
    else box.append(icon(doc, "follows"));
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

  function ftElement(doc, tag, className, text = "") {
    const el = doc.createElement(tag);
    el.className = className;
    el.textContent = text;
    return el;
  }

  function ftButton(doc, label, action, classes = "ft-btn sm") {
    const button = ftElement(doc, "button", classes, label);
    button.type = "button";
    button.addEventListener("click", action);
    return button;
  }

  function ftShowToast(doc, message, persistent = false) {
    let region = doc.querySelector(".ft-notices");
    if (!region) {
      region = ftElement(doc, "div", "ft-notices");
      region.setAttribute("aria-live", "polite");
      doc.body.append(region);
    }
    const note = ftElement(doc, "div", "ft-toast", message);
    note.setAttribute("role", persistent ? "alert" : "status");
    if (persistent) note.append(ftButton(doc, "Kapat", () => note.remove()));
    region.append(note);
    if (!persistent) setTimeout(() => note.remove(), 4000);
  }

  function ftDownloadText(tab, content, filename, mime) {
    const blob = new Blob([content], { type: mime });
    saveBlob(tab, blob, filename);
  }

  /* How long ago, in words; the full date for anything older than a month. */
  function ftFormatAgo(ts, now = Date.now()) {
    const minutes = Math.floor((now - ts) / 60000);
    if (minutes < 1) return "az önce";
    if (minutes < 60) return minutes + " dakika önce";
    if (minutes < 24 * 60) return Math.floor(minutes / 60) + " saat önce";
    const days = Math.floor(minutes / (24 * 60));
    return days <= 30 ? days + " gün önce" : ftFormatShortDate(ts);
  }

  /* The hide filters and the order are kept for the next visit, for every profile. */
  const FT_FILTERS_KEY = "instagramDownloader.ftFilters";
  function ftLoadFilters() {
    let saved = null;
    try {
      saved = JSON.parse(localStorage.getItem(FT_FILTERS_KEY) || "null");
    } catch (ignored) {}
    /* An older version stored only whether to hide them. */
    const mode = (key, hidden) => ["hide", "only"].includes(saved?.filters?.[key]) ? saved.filters[key]
      : !saved?.filters && saved?.[hidden] === true ? "hide" : "show";
    return {
      filters: { verified: mode("verified", "hideVerified"), private: mode("private", "hidePrivate"), large: mode("large", "hideLarge") },
      compact: saved?.compact === true,
      sortBy: ["newFirst", "longest", "newest", "alpha", "reverse", "count"].includes(saved?.sortBy) ? saved.sortBy : "newFirst",
    };
  }
  function ftSaveFilters({ filters, sortBy, compact }) {
    try {
      localStorage.setItem(FT_FILTERS_KEY, JSON.stringify({ filters, sortBy, compact }));
    } catch (ignored) {}
  }

  /* A button that opens a list of less used buttons. Choosing one closes it, except the theme
     button, which is clicked through its choices. */
  function ftMakeMenu(doc, items, label = "Diğer") {
    const menu = doc.createElement("details");
    menu.className = "ft-menu";
    const summary = doc.createElement("summary");
    summary.className = "ft-btn";
    summary.textContent = label;
    summary.append(icon(doc, "chevron"));
    const list = doc.createElement("div");
    list.className = "ft-menu-list";
    for (const item of items) {
      if (item.tagName === "BUTTON" && !item.dataset.ftThemeBtn) item.addEventListener("click", () => {
        if (list.contains(doc.activeElement)) summary.focus();
        menu.open = false;
      });
      list.append(item);
    }
    menu.addEventListener("toggle", () => {
      if (!menu.open || !menu.isConnected) return;
      list.style.transform = "";
      const rect = list.getBoundingClientRect();
      const width = doc.documentElement.clientWidth;
      const dx = Math.max(8 - rect.left, Math.min(0, width - rect.right - 8));
      const viewportHeight = doc.defaultView.innerHeight;
      const above = summary.getBoundingClientRect().top - 6 - rect.height;
      const dy = rect.bottom > viewportHeight - 8 && above > 8 ? above - rect.top
        : Math.max(8 - rect.top, Math.min(0, viewportHeight - rect.bottom - 8));
      list.style.transform = "translate(" + dx + "px," + dy + "px)";
    });
    menu.append(summary, list);
    return menu;
  }

  /* Closes an open menu on a click elsewhere or Escape. Returns what ends that. */
  function ftBindMenuClosing(doc) {
    const onClick = event => {
      for (const menu of doc.querySelectorAll(".ft-menu")) {
        if (menu.open && !menu.contains(event.target)) menu.open = false;
      }
    };
    const onKey = event => {
      if (event.key !== "Escape") return;
      for (const menu of doc.querySelectorAll(".ft-menu")) {
        if (!menu.open) continue;
        menu.open = false;
        menu.querySelector("summary").focus();
      }
    };
    doc.addEventListener("click", onClick);
    doc.addEventListener("keydown", onKey);
    return () => {
      doc.removeEventListener("click", onClick);
      doc.removeEventListener("keydown", onKey);
    };
  }

  /* Shows a window over the page: the keyboard stays inside it, Escape or a click beside it closes
     it, and the focus then returns to where it was. Returns what closes it. */
  function ftShowModal(doc, modal, label, onClose = null) {
    const before = doc.activeElement?.closest?.(".ft-menu")?.querySelector("summary") || doc.activeElement;
    const bg = doc.createElement("div");
    bg.className = "ft-modal-bg";
    modal.className = "ft-modal";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-label", label);
    modal.tabIndex = -1;
    const close = () => {
      if (!bg.parentElement) return;
      bg.remove();
      doc.removeEventListener("keydown", onKey, true);
      if (before?.isConnected) before.focus();
      onClose?.();
    };
    const onKey = event => {
      if (!bg.isConnected) {
        doc.removeEventListener("keydown", onKey, true);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
      } else if (event.key === "Tab") {
        const stops = [...modal.querySelectorAll("button, a, input, select, textarea")].filter(el => !el.disabled);
        const edge = event.shiftKey ? stops[0] : stops[stops.length - 1];
        if (!stops.length || doc.activeElement === edge || !modal.contains(doc.activeElement) || (event.shiftKey && doc.activeElement === modal)) {
          event.preventDefault();
          (event.shiftKey ? stops[stops.length - 1] : stops[0])?.focus();
        }
      }
    };
    bg.addEventListener("click", event => {
      if (event.target === bg) close();
    });
    doc.addEventListener("keydown", onKey, true);
    bg.append(modal);
    doc.body.append(bg);
    modal.focus();
    return close;
  }

  async function ftDownloadBackup(tab, profileId = null, username = "") {
    const backup = await ftStore.exportBackup(profileId);
    ftDownloadText(tab, JSON.stringify(backup, null, 2), (username ? username + "-takip-yedek-" : "instagram-takip-yedek-") + fileStamp() + ".json", "application/json");
  }

  /* Asks before records are deleted, offering a backup first. Resolves to whether to delete. The
     backup button leaves the question open: whether the file was really saved can't be known. */
  function ftConfirmDelete(doc, question, downloadBackup) {
    return new Promise(resolve => {
      let answer = false;
      const modal = doc.createElement("div");
      const body = doc.createElement("div");
      body.className = "ft-modal-body";
      const title = doc.createElement("div");
      title.className = "ft-modal-title";
      title.textContent = question;
      const note = doc.createElement("div");
      note.className = "ft-modal-sub";
      note.textContent = "Bu işlem geri alınamaz. İstersen önce yedek indir; yedeği sonra \"Yedek yükle\" ile geri getirebilirsin.";
      const buttons = doc.createElement("div");
      buttons.className = "ft-actions";
      const add = (label, className, action) => {
        const button = doc.createElement("button");
        button.type = "button";
        button.className = "ft-btn" + className;
        button.textContent = label;
        button.addEventListener("click", action);
        buttons.append(button);
        return button;
      };
      const cancel = add("Vazgeç", "", () => close());
      const backup = add("Önce yedek indir", "", async () => {
        backup.disabled = true;
        try {
          await downloadBackup();
          note.textContent = "Yedek indiriliyor. Dosyanın indiğini gördükten sonra silebilirsin.";
        } catch (error) {
          backup.disabled = false;
          note.textContent = "Yedek alınamadı (" + error.message + "). Silersen kayıtlar geri getirilemez.";
        }
      });
      add("Kalıcı olarak sil", " danger", () => {
        answer = true;
        close();
      });
      body.append(title, note, buttons);
      modal.append(body);
      const close = ftShowModal(doc, modal, question, () => resolve(answer));
      cancel.focus();
    });
  }

  function ftAsk(doc, title, description, submit, value = null) {
    return new Promise(resolve => {
      let answer = null;
      const modal = doc.createElement("div");
      const body = ftElement(doc, "div", "ft-modal-body");
      body.append(ftElement(doc, "div", "ft-modal-title", title), ftElement(doc, "div", "ft-modal-sub", description));
      const edit = ftElement(doc, "textarea", "ft-input");
      if (value !== null) {
        edit.setAttribute("aria-label", title);
        edit.value = value;
        edit.rows = 4;
        body.append(edit);
      }
      const actions = ftElement(doc, "div", "ft-actions");
      const cancel = ftButton(doc, "Vazgeç", () => close(), "ft-btn");
      actions.append(cancel, ftButton(doc, submit, () => {
        answer = value === null ? true : edit.value;
        close();
      }, "ft-btn primary"));
      body.append(actions);
      modal.append(body);
      const close = ftShowModal(doc, modal, title, () => resolve(answer));
      (value === null ? cancel : edit).focus();
    });
  }

  async function ftBackupPreview(payload) {
    if (payload?.format !== "instagram-follow-tracker" || payload.version !== 1 || !Array.isArray(payload.profiles)) {
      throw new Error("Geçersiz yedek dosyası biçimi.");
    }
    const profiles = await ftStore.getProfiles();
    let added = 0;
    let skipped = 0;
    const seen = new Set();
    for (const profile of payload.profiles) {
      const id = String(profile?.id || "").trim();
      const snapshots = payload.data?.[id]?.snapshots;
      if (!id || seen.has(id) || !Array.isArray(snapshots)) throw new Error("Yedekte eksik veya yinelenen profil var.");
      seen.add(id);
      const ids = new Set(profiles[id]?.snapshotIds || []);
      for (const snap of snapshots) {
        if (!snap?.id || !Array.isArray(snap.followers) || !Array.isArray(snap.following)) throw new Error("Geçersiz kayıt.");
        if (ids.has(snap.id)) skipped++;
        else added++;
        ids.add(snap.id);
      }
    }
    return seen.size + " profil · " + (added + skipped) + " kayıt · " + added + " yeni · " + skipped + " mevcut. Hesap bilgileri birleştirilecek.";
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
        if (!await ftAsk(doc, "Yedek içeriği", await ftBackupPreview(parsed), "İçe aktar")) return;
        const result = await ftStore.importBackup(parsed);
        await onDone?.();
        ftShowToast(doc, "Yedek y\u00fcklendi: " + result.snapshotsAdded + " yeni kay\u0131t eklendi" +
          (result.snapshotsSkipped ? " (" + result.snapshotsSkipped + " mevcut kay\u0131t atland\u0131)" : "") + ".", true);
      } catch (error) {
        ftShowToast(doc, error.message || "Yedek dosyas\u0131 okunamad\u0131.", true);
      }
    });
    doc.body.append(input);
    input.click();
  }

  function ftPrepareViewport(doc) {
    doc.documentElement.lang = "tr";
    if (!doc.head.querySelector("meta[name=viewport]")) {
      const viewport = doc.createElement("meta");
      viewport.name = "viewport";
      viewport.content = "width=device-width,initial-scale=1";
      doc.head.append(viewport);
    }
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
    /* Instagram's empty page says neither its language, which capital letters need, nor that it
       fits small screens. */
    ftPrepareViewport(doc);
    ftApplyTheme(doc);
    const main = doc.createElement("main");
    const notices = ftElement(doc, "div", "ft-notices");
    notices.setAttribute("aria-live", "polite");
    doc.body.append(main, notices);
    return { doc, main };
  }

  function ftBindThemeLiveSync(tab) {
    const sync = () => {
      const { mode, effective } = ftApplyTheme(tab.document);
      const btn = tab.document.querySelector("[data-ft-theme-btn]");
      if (btn) ftShowThemeMode(tab.document, btn, mode, effective);
      tab.document.querySelector("[data-theme-choice]")?.choose(mode);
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

    const modal = doc.createElement("div");

    const head = doc.createElement("div");
    head.className = "ft-modal-head";
    const titleWrap = doc.createElement("div");
    titleWrap.style.cssText = "display:flex;align-items:center;gap:12px;min-width:0";
    titleWrap.append(ftMakeAvatar(doc, userId, uname, sessionPic, user?.n));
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
      probeBtn.textContent = "Kontrol ediliyor…";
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
    const close = ftShowModal(doc, modal, "@" + uname + " tarihçesi");
    closeBtn.addEventListener("click", () => close());
    closeBtn.focus();
  }

  /* Navigates inside the same Follow Tracker tab (updating hash in userscript mode so browser
     Back/Forward works naturally). */
  function ftNavigateInTab(tab, ref) {
    if (AUTO_START && tab === window && onGalleryPath()) {
      const targetHash = "#instagram-downloader/follows" + (ref ? "/" + ref : "");
      if (tab.__ftMayLeave && !tab.__ftMayLeave()) return;
      if (location.hash !== targetHash) {
        tab.__ftCleanup?.();
        tab.__ftCleanup = null;
        location.hash = targetHash;
      } else showFollowTracker(tab, ref);
      return;
    }
    if (!tab.__ftMayLeave || tab.__ftMayLeave()) showFollowTracker(tab, ref);
  }

  async function ftRenderDashboard(tab) {
    const { doc, main } = ftPrepareDocument(tab, "Takip ve Takipçi Takibi");
    let disposed = false;
    const stopTheme = ftBindThemeLiveSync(tab);
    const stopMenu = ftBindMenuClosing(doc);
    const onDashMsg = ({ data }) => {
      if (data?.type === "theme" || data?.type === "themeMode") return;
      if (!disposed) showFollowTracker(tab, null);
    };
    const dispose = () => {
      disposed = true;
      stopTheme();
      stopMenu();
      ftChannel?.removeEventListener("message", onDashMsg);
      tab.removeEventListener("beforeunload", dispose);
    };
    tab.__ftCleanup = dispose;
    ftChannel?.addEventListener("message", onDashMsg);
    tab.addEventListener("beforeunload", dispose);
    /* Drawn again through showFollowTracker, which ends this one's listeners; the note comes after,
       as drawing empties the page. */
    const redraw = async note => {
      await showFollowTracker(tab, null);
      if (note) ftShowToast(doc, note);
    };

    const confirmDelete = (question, profile = null) => ftConfirmDelete(doc, question, () => ftDownloadBackup(tab, profile?.id, profile?.username));

    const profilesObj = await ftStore.getProfiles();
    if (disposed) return;
    const profiles = Object.values(profilesObj).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

    const top = doc.createElement("div");
    top.className = "ft-top";
    const titleGroup = doc.createElement("div");
    titleGroup.className = "ft-title-group";
    const h1 = doc.createElement("h1");
    h1.textContent = "Takip ve Takipçi Takibi";
    const sub = doc.createElement("span");
    sub.className = "ft-sub";
    sub.textContent = profiles.length ? profiles.length + " profil izleniyor" : "Henüz izlenen profil yok";
    h1.append(sub);
    titleGroup.append(h1);

    const actions = doc.createElement("div");
    actions.className = "ft-actions";
    const form = doc.createElement("form");
    form.style.cssText = "display:flex;gap:6px;align-items:center";
    const input = doc.createElement("input");
    input.type = "text";
    input.className = "ft-input";
    input.placeholder = "Profil ara veya kullanıcı adı gir";
    input.type = "search";
    input.setAttribute("aria-label", input.placeholder);
    const goBtn = doc.createElement("button");
    goBtn.type = "submit";
    goBtn.className = "ft-btn primary";
    goBtn.textContent = "Profili aç";
    form.append(input, goBtn);
    form.addEventListener("submit", event => {
      event.preventDefault();
      const uname = ftNormalizeUsernameInput(input.value);
      if (!/^[A-Za-z0-9._]+$/.test(uname)) {
        ftShowToast(doc, "Geçerli bir Instagram kullanıcı adı gir.");
        return;
      }
      ftNavigateInTab(tab, uname);
    });

    const exportBtn = doc.createElement("button");
    exportBtn.type = "button";
    exportBtn.className = "ft-btn";
    exportBtn.textContent = "Tüm yedek (JSON)";
    exportBtn.disabled = !profiles.length;
    exportBtn.addEventListener("click", () => ftDownloadBackup(tab));

    const importBtn = doc.createElement("button");
    importBtn.type = "button";
    importBtn.className = "ft-btn";
    importBtn.textContent = "Yedek yükle";
    importBtn.addEventListener("click", () => ftOpenBackupImport(doc, () => redraw()));

    const totalOldCount = profiles.reduce((sum, p) => sum + Math.max(0, (p.snapshotIds?.length || 0) - 1), 0);
    const pruneAllBtn = doc.createElement("button");
    pruneAllBtn.type = "button";
    pruneAllBtn.className = "ft-btn";
    pruneAllBtn.textContent = "Eski kayıtları sil" + (totalOldCount ? " (" + totalOldCount + ")" : "");
    pruneAllBtn.disabled = totalOldCount === 0;
    pruneAllBtn.title = "Her profilde yalnızca en son kaydı bırakır, tüm eski kayıtları siler";
    pruneAllBtn.addEventListener("click", async () => {
      if (!(await confirmDelete("Tüm profillerdeki " + totalOldCount + " eski kayıt silinsin mi? (Her profilin yalnızca en son kaydı korunur.)"))) return;
      const res = await ftStore.pruneAllProfiles({ keepLast: 1 });
      await redraw(res.deletedCount + " eski kayıt silindi.");
    });

    const clearAllBtn = doc.createElement("button");
    clearAllBtn.type = "button";
    clearAllBtn.className = "ft-btn danger";
    clearAllBtn.textContent = "Tümünü temizle";
    clearAllBtn.disabled = !profiles.length;
    clearAllBtn.title = "Tüm profilleri ve tüm tarama kayıtlarını kalıcı olarak siler";
    clearAllBtn.addEventListener("click", async () => {
      if (!(await confirmDelete("Kayıtlı tüm profiller ve tüm takip geçmişi kalıcı olarak silinsin mi?"))) return;
      await ftStore.clearAllData();
      await redraw("Tüm takip kayıtları temizlendi.");
    });

    actions.append(form, ftMakeMenu(doc, [exportBtn, importBtn, ftMakeThemeButton(doc), pruneAllBtn, clearAllBtn]));
    top.append(titleGroup, actions);
    main.append(top);

    if (!profiles.length) {
      const empty = doc.createElement("div");
      empty.className = "ft-empty";
      const h3 = doc.createElement("h3");
      h3.textContent = "Takibe başlamak için bir profil aç";
      const p = doc.createElement("p");
      p.textContent = "Yukarıya bir kullanıcı adı yazabilir veya Instagram'da herhangi bir profildeki takip/takipçi sayılarının yanındaki Takip Takibi düğmesine tıklayabilirsin.";
      empty.append(h3, p);
      main.append(empty);
      return;
    }

    const grid = doc.createElement("div");
    grid.className = "ft-cards";
    const noMatch = ftElement(doc, "div", "ft-empty", "Kayıtlı profil bulunamadı. Yeni bir profil açmak için Enter tuşuna bas.");
    noMatch.hidden = true;
    const cards = [];
    input.addEventListener("input", () => {
      const query = ftFoldText(input.value.trim().replace(/^@/, ""));
      for (const { card, name } of cards) card.hidden = !name.includes(query);
      noMatch.hidden = cards.some(item => !item.card.hidden);
    });
    for (const profile of profiles) {
      const card = doc.createElement("div");
      card.className = "ft-card";
      const head = doc.createElement("div");
      head.className = "ft-card-head";
      head.append(ftMakeAvatar(doc, profile.id, profile.username, null, profile.fullName || ""));
      const info = doc.createElement("div");
      info.style.cssText = "min-width:0;flex:1";
      const nameRow = doc.createElement("div");
      nameRow.className = "ft-card-name";
      nameRow.textContent = "@" + profile.username + (profile.fullName ? " (" + profile.fullName + ")" : "");
      const metaRow = doc.createElement("div");
      metaRow.className = "ft-card-meta";
      const count = profile.snapshotIds?.length || 0;
      const scannedAt = profile.lastSummary?.at;
      metaRow.textContent = scannedAt ? "Son tarama: " + ftFormatAgo(scannedAt) + " · " + count + " kayıt" : "Henüz kayıt yok";
      if (scannedAt) metaRow.title = ftFormatDateTime(scannedAt);
      info.append(nameRow, metaRow);
      head.append(info);
      card.append(head);

      const s = profile.lastSummary;
      if (s) {
        const stats = doc.createElement("div");
        stats.className = "ft-card-stats";
        /* Summaries saved by older versions lack the profile's numbers; the record has them. */
        const last = s.reportedFollowers === undefined ? await ftStore.getSnapshot(profile.id, s.snapId) : null;
        if (disposed) return;
        const status = last ? ftSnapshotStatus(last) : ftRecordStatus(s);
        const items = [
          ["Takipçi", s.followers.toLocaleString("tr-TR") + (s.deltaFollowers ? " (" + ftFormatDelta(s.deltaFollowers) + ")" : "")],
          ["Takip", s.following.toLocaleString("tr-TR") + (s.deltaFollowing ? " (" + ftFormatDelta(s.deltaFollowing) + ")" : "")],
          ["Karşılıklı", s.mutual.toLocaleString("tr-TR")],
          ["Geri takip etmeyen", s.notFollowingBack.toLocaleString("tr-TR")],
          ["Profilin etmediği", s.notFollowedBack.toLocaleString("tr-TR")],
          ["Durum", FT_STATUS_TAG[status].text],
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
            b.textContent = "Karşılıklı takip bitti: " + s.mutualBreaks;
            alerts.append(b);
          }
          if (s.newNotFollowingBack > 0) {
            const b = doc.createElement("span");
            b.className = "ft-tag danger";
            b.textContent = "Yeni geri takip etmeyen: " + s.newNotFollowingBack;
            alerts.append(b);
          }
          if (!s.complete) {
            const b = doc.createElement("span");
            b.className = "ft-tag warn";
            b.textContent = "Son tarama eksik/kısıtlı";
            alerts.append(b);
          }
          card.append(alerts);
        }
      }

      cards.push({ card, name: ftFoldText(nameRow.textContent) });
      if (scannedAt && Date.now() - scannedAt > 30 * 86400000) metaRow.textContent += " · 30 günden eski";
      const foot = ftElement(doc, "div", "ft-actions");
      foot.style.marginTop = "auto";
      const openBtn = doc.createElement("button");
      openBtn.type = "button";
      openBtn.className = "ft-btn primary sm";
      openBtn.textContent = s ? "Aç" : "İlk taramayı başlat";
      openBtn.addEventListener("click", () => {
        if (!s) tab.__ftScanOnOpen = profile.id;
        ftNavigateInTab(tab, "id:" + profile.id);
      });
      const extLink = doc.createElement("a");
      extLink.href = "https://www.instagram.com/" + encodeURIComponent(profile.username) + "/";
      extLink.target = "_blank";
      extLink.rel = "noopener";
      extLink.className = "ft-btn sm";
      extLink.textContent = "Profil ↗";
      foot.append(openBtn, extLink);

      const delBtn = doc.createElement("button");
      delBtn.type = "button";
      delBtn.className = "ft-btn danger sm";
      delBtn.style.marginLeft = "auto";
      delBtn.textContent = "Sil";
      delBtn.addEventListener("click", async () => {
        if (!(await confirmDelete("@" + profile.username + " profilinin tüm takip kayıtları silinsin mi?", profile))) return;
        await ftStore.deleteProfile(profile.id);
        await redraw("@" + profile.username + " silindi.");
      });
      const cardName = ftButton(doc, nameRow.textContent, () => openBtn.click(), "ft-card-target");
      cardName.title = nameRow.textContent;
      nameRow.textContent = "";
      nameRow.append(cardName);
      const backup = ftButton(doc, "JSON yedek", () => ftDownloadBackup(tab, profile.id, profile.username));
      foot.append(ftMakeMenu(doc, [backup, delBtn]));
      card.append(foot);
      grid.append(card);
    }
    main.append(grid, noMatch);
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
      ...ftLoadFilters(),
      lastList: "notFollowingBack",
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
    const { doc, main } = ftPrepareDocument(tab, "@" + state.username + " · Takip Takibi");

    const stopTheme = ftBindThemeLiveSync(tab);
    const stopMenu = ftBindMenuClosing(doc);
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
    tab.__ftProfileHash = tab.location?.hash;
    tab.__ftMayLeave = () => {
      if (state.saving) {
        ftShowToast(doc, "Kayıt tamamlanana kadar bekle.");
        return false;
      }
      if (!state.scanning && !state.resumeContext) return true;
      return tab.confirm("Bu sayfadan ayrılırsan işlem duracak ve kaydedilmemiş ilerleme silinecek. Ayrılmak istiyor musun?");
    };
    const onBeforeUnload = event => {
      if (!state.scanning && !state.resumeContext) return;
      const msg = "Sayfadan ayrılırsan kaydedilmemiş ilerleme silinecek.";
      event.preventDefault();
      event.returnValue = msg;
      return msg;
    };
    const dispose = () => {
      state.disposed = true;
      delete tab.__ftMayLeave;
      delete tab.__ftProfileHash;
      stopTheme();
      stopMenu();
      state.controller?.cancel();
      ftChannel?.removeEventListener("message", onChannelMsg);
      tab.removeEventListener("beforeunload", onBeforeUnload);
      tab.removeEventListener("pagehide", dispose);
    };
    tab.__ftCleanup = dispose;
    ftChannel?.addEventListener("message", onChannelMsg);
    tab.addEventListener("beforeunload", onBeforeUnload);
    tab.addEventListener("pagehide", dispose);

    let selection;
    const getSelection = () => {
      if (selection?.snapshots === state.snapshots && selection.base === state.baseSnapId &&
          selection.target === state.targetSnapId) return selection;
      const targetIdx = state.snapshots.findIndex(s => s.id === state.targetSnapId);
      const targetSnap = targetIdx >= 0 ? state.snapshots[targetIdx] : null;
      const baseSnap = state.baseSnapId ? (state.snapshots.find(s => s.id === state.baseSnapId) || null) : null;
      const validBase = baseSnap && targetSnap && baseSnap.at < targetSnap.at ? baseSnap : null;
      const diff = targetSnap ? ftComputeDiff(validBase, targetSnap, state.snapshots) : null;
      const upToTarget = targetIdx >= 0 ? state.snapshots.slice(0, targetIdx + 1) : [];
      selection = { snapshots: state.snapshots, base: state.baseSnapId, target: state.targetSnapId,
        targetIdx, targetSnap, baseSnap: validBase, diff, upToTarget };
      return selection;
    };

    const runScan = async (useResume = false, skipLargeWarn = false) => {
      if (state.scanning || state.disposed) return;
      state.pendingLargeConfirm = null;
      state.lastError = null;
      state.scanning = true;
      state.retryAction = () => runScan();
      state.scanStarted = Date.now();
      state.preparingCancelled = false;
      state.scanTitle = "Tarama devam ediyor";
      state.percent = 0;
      state.scanProgress = { phase: "meta", fetched: 0, expected: null, page: 0, message: "Profil bilgisi alınıyor…" };
      render();

      let checkLost = false;
      let resumeCtx = useResume ? state.resumeContext : null;
      try {
        if (!resumeCtx && !skipLargeWarn) {
          const meta = await ftFetchProfileMeta(state.username, state.profile?.id || null);
          if (state.disposed) return;
          if (state.preparingCancelled) {
            ftShowToast(doc, "Tarama iptal edildi.");
            return;
          }
          if (!meta.canAccess) {
            throw new Error("Bu hesap gizli ve takip etmiyorsun; takipçi/takip listesi alınamaz.");
          }
          const totalExpected = ftAccountTotal(meta);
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
              estMinutes: Math.max(1, Math.round((estPages * ftChoosePace(totalExpected).estSecPerPage) / 60)),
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
        }, { pace: ftChoosePace(ftAccountTotal(resumeCtx?.meta)) });
        state.controller = controller;
        render();

        const result = await ftScanProfile(state.username, controller, resumeCtx, state.profile?.id || null);
        if (state.disposed || controller.cancelled) return;
        state.saving = true;
        state.scanTitle = "Kaydediliyor";
        state.scanProgress = { message: "Kayıt oluşturuluyor…", percent: 100 };
        render();
        const saved = await ftStore.saveScanResult({
          meta: result.meta,
          followersUsers: result.followersUsers,
          followingUsers: result.followingUsers,
          quality: result.quality,
          at: Date.now(),
        });
        if (state.disposed) return;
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
        doc.title = "@" + state.username + " · Takip Takibi";
        const fixNote = result.verifiedFixes ? ", " + result.verifiedFixes + " eksik ilişki doğrulandı" : "";
        /* After an incomplete scan many accounts only seem to have left. */
        checkLost = result.quality.allComplete;
        ftShowToast(doc, "Tarama tamamlandı ve kaydedildi (" + result.followersUsers.length.toLocaleString("tr-TR") + " takipçi, " + result.followingUsers.length.toLocaleString("tr-TR") + " takip" + fixNote + ").");
      } catch (error) {
        if (state.preparingCancelled) {
          if (!state.disposed) ftShowToast(doc, "Tarama iptal edildi.");
          return;
        }
        if (error.resumeContext) state.resumeContext = error.resumeContext;
        if (state.disposed) return;
        if (error.cancelled) {
          ftShowToast(doc, "Tarama iptal edildi.");
        } else {
          state.lastError = error.message || "Tarama tamamlanamadı.";
        }
      } finally {
        state.saving = false;
        state.scanning = false;
        state.controller = null;
        state.scanProgress = null;
        if (!state.disposed) render();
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
      state.scanTitle = "Listeden çıkan hesaplar kontrol ediliyor…";
      state.percent = 0;
      state.scanProgress = { phase: "status", fetched: 0, expected: ids.length, message: "Hazırlanıyor…" };
      const controller = state.controller = ftCreateScanController(tab, info => {
        state.scanProgress = info;
        updateProgressBarOnly();
      }, { delayRange: ftChoosePace().countDelayRange });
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
        if (!state.disposed) ftShowToast(doc, closed ? closed + " hesaba erişilemiyor." : "Kontrol edilenler arasında erişilemeyen hesap bulunmadı.");
      } catch (error) {
        if (!state.disposed) ftShowToast(doc, controller.cancelled ? "Hesap kontrolü durduruldu." : error.message, !controller.cancelled);
      } finally {
        state.scanning = false;
        state.controller = null;
        state.scanProgress = null;
        if (!state.disposed) render();
      }
    };

    const runFollowerCounts = async () => {
      if (state.scanning || state.disposed || !state.profile) return;
      const targets = idsWithoutCount(getSelection()).map(id => ({ id, username: userDisplay(id).u }));
      if (!targets.length) return;
      const profileId = state.profile.id;
      state.lastError = null;
      state.scanning = true;
      state.retryAction = runFollowerCounts;
      state.scanTitle = "Takipçi sayıları alınıyor…";
      state.percent = 0;
      state.scanProgress = { phase: "counts", fetched: 0, expected: targets.length, page: 0, message: "Hazırlanıyor…" };
      const controller = state.controller = ftCreateScanController(tab, info => {
        state.scanProgress = info;
        updateProgressBarOnly();
      }, { delayRange: ftChoosePace().countDelayRange });
      render();
      try {
        const { done, unreadable } = await ftLookUpFollowerCounts(targets, controller, async results => {
          state.users = await ftStore.saveFollowerCounts(profileId, results);
        });
        if (!state.disposed) ftShowToast(doc, (done - unreadable) + " hesabın takipçi sayısı kontrol edildi" + (unreadable ? ", " + unreadable + " hesabınki okunamadı." : "."), unreadable > 0);
      } catch (error) {
        if (controller.cancelled) {
          if (!state.disposed) ftShowToast(doc, "Durduruldu. Alınan sayılar kaydedildi.");
        } else {
          state.lastError = error.message || "Takipçi sayıları alınamadı.";
        }
      } finally {
        state.scanning = false;
        state.controller = null;
        state.scanProgress = null;
        if (!state.disposed) render();
      }
    };

    const scanMilestone = () => state.scanTitle + " %" + Math.floor(state.percent / 25) * 25;
    const updateProgressBarOnly = () => {
      const msgEl = doc.querySelector("[data-ft-prog-msg]");
      const fillEl = doc.querySelector("[data-ft-prog-fill]");
      const pauseBtn = doc.querySelector("[data-ft-pause]");
      if (state.disposed || !msgEl || !state.scanProgress) return;
      msgEl.textContent = state.scanProgress.message || "İşleniyor…";
      if (fillEl) {
        /* Never backwards: Instagram's own totals are only approximate. */
        state.percent = Math.max(state.percent, state.scanProgress.percent || 0);
        fillEl.style.width = state.percent + "%";
        fillEl.parentElement.setAttribute("aria-valuenow", String(state.percent));
        fillEl.parentElement.setAttribute("aria-valuetext", msgEl.textContent);
        const elapsed = Date.now() - state.scanStarted;
        if (!state.controller?.paused && state.scanTitle === "Tarama devam ediyor" && elapsed > 20000 && state.percent >= 10 && state.percent < 95) {
          msgEl.textContent += " · Yaklaşık " + Math.ceil(elapsed * (100 - state.percent) / state.percent / 60000) + " dk kaldı";
        }
        const titleEl = doc.querySelector("[data-ft-prog-title]");
        if (titleEl) titleEl.textContent = state.scanTitle + " %" + state.percent;
        const saidEl = doc.querySelector("[data-ft-prog-said]");
        if (saidEl && saidEl.textContent !== scanMilestone()) saidEl.textContent = scanMilestone();
      }
      if (pauseBtn && state.controller) {
        pauseBtn.textContent = state.controller.paused ? "Devam et" : "Duraklat";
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

    const searchIndex = new WeakMap();
    const streakCache = new WeakMap();
    let previousSearch;
    let terms = [];
    const matchesSearch = (id, extraText = "") => {
      if (previousSearch !== state.search) {
        previousSearch = state.search;
        terms = ftFoldText(state.search).trim().split(/\s+/).filter(Boolean);
      }
      if (!terms.length) return true;
      const record = state.users[id];
      let hay = record && searchIndex.get(record);
      if (!hay) {
        const u = userDisplay(id);
        hay = ftFoldText([u.u, u.n, id, ...u.h.map(x => x[1])].join(" "));
        if (record) searchIndex.set(record, hay);
      }
      if (extraText) hay += " " + ftFoldText(extraText);
      return terms.every(word => hay.includes(word));
    };

    const isOwnProfile = () => {
      const vid = ftViewerId();
      return !!vid && !!state.profile && state.profile.id === vid;
    };

    const buildUserRow = ({ id, badges = [], subtitle = "", canCheck = false }) => {
      const u = userDisplay(id);
      const row = doc.createElement("div");
      row.className = "ft-row";
      row.append(ftMakeAvatar(doc, id, u.u, state.sessionPics.get(id), u.n));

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
      const traits = ftElement(doc, "div", "ft-tags");
      const relations = ftElement(doc, "div", "ft-tags");
      if (u.v) {
        const vb = doc.createElement("span");
        vb.className = "ft-tag info";
        vb.textContent = "Onaylı";
        traits.append(vb);
      }
      if (u.p) {
        const pb = doc.createElement("span");
        pb.className = "ft-tag muted";
        pb.textContent = "Gizli";
        traits.append(pb);
      }
      if (u.f !== null) {
        const fb = doc.createElement("span");
        fb.className = "ft-tag muted";
        fb.textContent = u.f.toLocaleString("tr-TR") + " takipçi";
        traits.append(fb);
      }
      if (u.s === "gone") {
        const closed = doc.createElement("span");
        closed.className = "ft-tag critical";
        closed.textContent = "Hesaba erişilemiyor";
        closed.title = "Kontrol: " + ftFormatDateTime(u.sa) + ". Hesap dondurulmuş, silinmiş veya seni engellemiş olabilir. Instagram kesin nedeni bildirmiyor.";
        traits.append(closed);
      }
      for (const b of badges) {
        const tag = doc.createElement("span");
        tag.className = "ft-tag " + (b.tone || "muted");
        tag.textContent = b.text;
        if (b.title) tag.title = b.title;
        relations.append(tag);
      }
      top.append(traits, relations);
      body.append(top);

      if (subtitle || u.h.length) {
        const meta = doc.createElement("div");
        meta.className = "ft-user-meta";
        const parts = [];
        if (subtitle) parts.push(subtitle);
        if (u.h.length) parts.push("Eski ad: @" + u.h[u.h.length - 1][1]);
        meta.textContent = parts.join(" · ");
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
          checkBtn.title = "Bu hesabın aktif mi yoksa dondurulmuş/silinmiş/engellemiş mi olduğunu tek istekle kontrol et";
          checkBtn.textContent = u.s === "gone" ? "Tekrar kontrol et" : "Durumu kontrol et";
          checkBtn.addEventListener("click", async () => {
            checkBtn.disabled = true;
            checkBtn.textContent = "Kontrol…";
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
      histBtn.className = "ft-btn sm ft-history";
      histBtn.setAttribute("aria-label", "Geçmiş · @" + u.u);
      histBtn.append(icon(doc, "history"), ftElement(doc, "span", "", "Geçmiş"));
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

    /* Each trait's accounts are shown, hidden or the only ones shown. An account whose follower
       count isn't known is never hidden, and is among the "only" ones just with keepUnknown. */
    const filtering = () => Object.values(state.filters).some(mode => mode !== "show");
    const passesFilters = (id, keepUnknown = false) => {
      if (!filtering()) return true;
      const u = userDisplay(id);
      const fits = (mode, has) => mode === "show" || (mode === "only") === has;
      return fits(state.filters.verified, u.v) && fits(state.filters.private, u.p) &&
        ((keepUnknown && u.f === null) || fits(state.filters.large, u.f !== null && u.f >= FT_LARGE_FOLLOWERS));
    };

    /* The accounts in the list now showing whose follower count isn't known (or is old). */
    const idsWithoutCount = ({ diff, upToTarget }) => {
      if (!diff || state.activeTab === "history") return [];
      let ids = [];
      if (state.activeTab !== "changes") {
        ids = getFilteredStateList(diff, upToTarget, true).map(item => item.id);
      } else {
        ids = changeEvents(diff, true).map(event => event.id);
      }
      return [...new Set(ids)].filter(id => ftNeedsFollowerCount(state.users[id]));
    };

    /* One event stream for the list, clipboard and CSV. Renames are distinct events. */
    const changeEvents = (diff, keepUnknown = false) => {
      const items = state.changeFilter === "usernames" ? [] : getFilteredTransitions(diff, keepUnknown);
      if (state.changeFilter === "all" || state.changeFilter === "usernames") {
        for (const c of diff.usernameChanges) {
          if (passesFilters(c.id, keepUnknown) && matchesSearch(c.id, c.from + " " + c.to)) items.push({ ...c, rename: true });
        }
      }
      return items;
    };

    const collectCurrentCsv = (sel) => {
      const { diff, upToTarget } = sel;
      if (!diff) return null;
      if (state.activeTab === "changes") {
        const rows = changeEvents(diff).map(event => {
          const u = userDisplay(event.id);
          return [event.id, u.u, u.n, event.rename ? "Kullanıcı adı" : "Takip ilişkisi",
            event.rename ? event.from : FT_STATE_LABEL[event.from], event.rename ? event.to : FT_STATE_LABEL[event.to],
            event.rename ? "Kullanıcı adı değişti" : event.meta.label,
            event.reappeared ? "Geri döndü" : "", "https://www.instagram.com/" + u.u + "/"];
        });
        return { name: "degisimler-" + state.changeFilter, headers: ["ID", "Kullanıcı Adı", "Ad", "Olay", "Eski değer", "Yeni değer", "Açıklama", "Not", "Profil"], rows };
      }
      if (state.activeTab === "history") {
        const rows = [...state.snapshots].reverse().map(snap => {
          const sets = snap._sets || (snap._sets = ftComputeSnapshotSets(snap));
          return [ftFormatDateTime(snap.at), sets.followers.length, sets.following.length, sets.notFollowingBack.length, sets.notFollowedBack.length, sets.mutual.length, FT_STATUS_TAG[ftSnapshotStatus(snap)].text, snap.note || ""];
        });
        return { name: "kayit-gecmisi", headers: ["Tarih", "Takipçi", "Takip", "Geri Takip Etmeyen", "Profilin Etmediği", "Karşılıklı", "Durum", "Not"], rows };
      }
      const listIds = getFilteredStateList(diff, upToTarget);
      const rows = listIds.map(item => {
        const u = userDisplay(item.id);
        return [item.id, u.u, u.n, item.streak ? item.streak.scans + " tarama (" + ftFormatShortDate(item.streak.sinceAt) + ")" : "", item.transition ? item.transition.meta.label : "", "https://www.instagram.com/" + u.u + "/"];
      });
      return { name: state.activeTab, headers: ["ID", "Kullanıcı Adı", "Ad", "Süre", "Son Geçiş", "Profil"], rows };
    };

    const collectCurrentUsernames = (sel) => {
      const { diff, upToTarget } = sel;
      if (!diff || state.activeTab === "history") return [];
      if (state.activeTab === "changes") {
        return changeEvents(diff).map(event => userDisplay(event.id).u);
      }
      return getFilteredStateList(diff, upToTarget).map(item => item.user.u);
    };

    const changePool = diff => {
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
      return pool;
    };

    const getFilteredTransitions = (diff, keepUnknown = false) => {
      if (!diff || diff.isBaseline) return [];
      return changePool(diff).filter(tr => passesFilters(tr.id, keepUnknown) && matchesSearch(tr.id, tr.meta.label + " " + tr.key));
    };

    const effectiveSort = (duration, counts) => {
      if ((!duration && ["longest", "newest"].includes(state.sortBy)) || (!counts && state.sortBy === "count")) return "newFirst";
      return state.sortBy;
    };

    const getFilteredStateList = (diff, upToTarget, keepUnknown = false) => {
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
      if (!streakCache.has(upToTarget)) streakCache.set(upToTarget, new Map());
      const cache = streakCache.get(upToTarget);
      if (targetState && !cache.has(targetState)) cache.set(targetState, ftComputeStreaks(targetState, upToTarget));
      const streaks = cache.get(targetState);

      let items = ids.map(id => {
        const tr = diff.transitionById.get(id) || null;
        const isNewInTab = !!tr && (
          (tabKey === "notFollowingBack" && tr.to === "O" && tr.from !== "O") ||
          (tabKey === "notFollowedBack" && tr.to === "I" && tr.from !== "I") ||
          (tabKey === "mutual" && tr.to === "M" && tr.from !== "M") ||
          (tabKey === "followers" && !diff.prev?.followersSet.has(id)) ||
          (tabKey === "following" && !diff.prev?.followingSet.has(id))
        );
        return { id, user: userDisplay(id), streak: streaks?.get(id) || null, transition: tr, isNewInTab };
      });

      const lf = state.listFilter;
      if (lf === "new") items = items.filter(x => x.isNewInTab);
      else if (lf === "M->O") items = items.filter(x => x.transition?.key === "M->O");
      else if (lf === "N->O") items = items.filter(x => x.transition?.key === "N->O");
      else if (lf === "M->I") items = items.filter(x => x.transition?.key === "M->I");
      else if (lf === "N->I") items = items.filter(x => x.transition?.key === "N->I");

      items = items.filter(x => passesFilters(x.id, keepUnknown) && matchesSearch(x.id));

      if (keepUnknown) return items;
      return sortList(items, tabKey, ids);
    };

    const sortList = (items, tabKey, ids) => {
      const sortBy = effectiveSort(["notFollowingBack", "notFollowedBack", "mutual"].includes(tabKey),
        ids.some(id => typeof state.users[id]?.f === "number"));
      if (sortBy === "count") {
        items.sort((a, b) => (b.user.f ?? -1) - (a.user.f ?? -1) || a.user.u.localeCompare(b.user.u));
      } else if (sortBy === "reverse") {
        items.sort((a, b) => b.user.u.localeCompare(a.user.u));
      } else if (sortBy === "alpha") {
        items.sort((a, b) => a.user.u.localeCompare(b.user.u));
      } else if (sortBy === "longest") {
        items.sort((a, b) => ((b.streak?.scans || 0) - (a.streak?.scans || 0)) || a.user.u.localeCompare(b.user.u));
      } else if (sortBy === "newest") {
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

    let listActions = [];
    const render = () => {
      const previous = doc.activeElement;
      const key = previous?.dataset?.ftFocus;
      draw();
      if (key) main.querySelector('[data-ft-focus="' + key + '"]')?.focus({ preventScroll: true });
    };
    const draw = () => {
      const sel = getSelection();
      listActions = [];
      main.textContent = "";

      /* Top header */
      const top = doc.createElement("div");
      top.className = "ft-top";
      const titleGroup = doc.createElement("div");
      titleGroup.className = "ft-title-group";
      const crumb = doc.createElement("button");
      crumb.type = "button";
      crumb.className = "ft-crumb";
      crumb.append(icon(doc, "back"), "Tüm profiller");
      crumb.addEventListener("click", () => ftNavigateInTab(tab, null));
      const h1 = doc.createElement("h1");
      const ext = ftElement(doc, "a", "ft-profile", "@" + state.username);
      ext.href = "https://www.instagram.com/" + encodeURIComponent(state.username) + "/";
      ext.target = "_blank";
      ext.rel = "noopener";
      ext.title = "Profili Instagram'da aç";
      ext.append(icon(doc, "external"));
      h1.append(ext);
      if (state.profile?.fullName) {
        const sub = doc.createElement("span");
        sub.className = "ft-sub";
        sub.textContent = state.profile.fullName;
        h1.append(sub);
      }
      titleGroup.append(crumb, h1);
      const latest = state.snapshots[state.snapshots.length - 1];
      if (latest) {
        const info = ftElement(doc, "div", "ft-card-meta", "Son tarama · " + ftFormatAgo(latest.at) +
          " · " + state.snapshots.length + " kayıt · " + FT_STATUS_TAG[ftSnapshotStatus(latest)].text);
        if (sel.targetSnap !== latest) info.append(" · Geçmiş kayıt inceleniyor");
        titleGroup.append(info);
      }

      const actions = doc.createElement("div");
      actions.className = "ft-actions";
      const scanBtn = doc.createElement("button");
      scanBtn.type = "button";
      scanBtn.className = "ft-btn primary";
      scanBtn.disabled = state.scanning;
      scanBtn.textContent = state.snapshots.length ? "Yeni tarama başlat" : "İlk taramayı başlat";
      scanBtn.addEventListener("click", () => runScan(false, false));
      actions.append(scanBtn);

      const menuItems = [];
      if (state.profile) {
        const jsonBtn = doc.createElement("button");
        jsonBtn.type = "button";
        jsonBtn.className = "ft-btn";
        jsonBtn.textContent = "JSON yedek";
        jsonBtn.addEventListener("click", () => ftDownloadBackup(tab, state.profile.id, state.username));
        menuItems.push(jsonBtn);
      }

      const importBtn = doc.createElement("button");
      importBtn.type = "button";
      importBtn.className = "ft-btn";
      importBtn.textContent = "Yedek yükle";
      importBtn.addEventListener("click", () => ftOpenBackupImport(doc, async () => {
        await resolveTarget();
        render();
      }));
      importBtn.disabled = state.scanning;
      menuItems.push(importBtn);

      if (sel.diff) {
        if (state.activeTab !== "history" && !(sel.diff.isBaseline && state.activeTab === "changes")) {
          const copyBtn = doc.createElement("button");
          copyBtn.type = "button";
          copyBtn.className = "ft-btn";
          copyBtn.textContent = "Listeyi kopyala";
          copyBtn.title = "Geçerli sekmedeki filtrelenmiş kullanıcı adlarını panoya kopyala";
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
                copyBtn.textContent = "✓ Kopyalandı";
                setTimeout(() => { copyBtn.textContent = "Listeyi kopyala"; }, 2400);
                ftShowToast(doc, names.length + " kullanıcı adı panoya kopyalandı.");
                return;
              }
            } catch (ignored) {}
            ftShowToast(doc, "Pano erişimi engellendi; CSV indir seçeneğini kullanabilirsin.");
          });
          listActions.push(copyBtn);
        }

        const csvBtn = doc.createElement("button");
        csvBtn.type = "button";
        csvBtn.className = "ft-btn";
        csvBtn.textContent = "CSV indir";
        csvBtn.addEventListener("click", () => {
          const pack = collectCurrentCsv(sel);
          if (!pack || !pack.rows.length) {
            ftShowToast(doc, "Dışa aktarılacak satır yok.");
            return;
          }
          ftDownloadText(tab, ftBuildCsv(pack.headers, pack.rows), state.username + "-" + pack.name + "-" + fileStamp() + ".csv", "text/csv;charset=utf-8");
        });
        if (state.activeTab === "history") menuItems.push(csvBtn);
        else if (listActions.length) listActions.push(csvBtn);
      }

      actions.append(ftMakeMenu(doc, [...menuItems, ftMakeThemeButton(doc)]));
      top.append(titleGroup, actions);
      main.append(top);

      /* Persistent scan error banner */
      if (state.lastError && !state.scanning) {
        const errBox = doc.createElement("div");
        errBox.className = "ft-banner danger";
        errBox.setAttribute("role", "alert");
        const body = doc.createElement("div");
        body.className = "ft-banner-body";
        const et = doc.createElement("div");
        et.className = "ft-banner-title";
        et.textContent = "İşlem tamamlanamadı";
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
        errBox.append(body);
        if (!state.resumeContext) errBox.append(ftButton(doc, "Tekrar dene", state.retryAction || (() => runScan())));
        errBox.append(closeErr);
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
        wt.textContent = "Büyük hesap uyarısı (~" + info.totalExpected.toLocaleString("tr-TR") + " hesap)";
        const wd = doc.createElement("div");
        wd.className = "ft-banner-desc";
        wd.textContent = "Yaklaşık " + info.estPages + " sayfa istek atılacak (tahmini ~" + info.estMinutes + " dk). Instagram'a hız sınırına takılmamak için yavaş ve sıralı çekilir; istediğin an duraklatabilirsin.";
        body.append(wt, wd);
        const btns = doc.createElement("div");
        btns.style.cssText = "display:flex;gap:8px";
        const yes = doc.createElement("button");
        yes.type = "button";
        yes.className = "ft-btn primary sm";
        yes.textContent = "Evet, başlat";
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
        no.textContent = "Vazgeç";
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
        msg.textContent = state.scanProgress?.message || "Hazırlanıyor…";
        const bar = doc.createElement("div");
        bar.className = "ft-progress-bar";
        bar.setAttribute("role", "progressbar");
        bar.setAttribute("aria-label", state.scanTitle);
        /* Screen readers hear each quarter, not every percent. */
        const said = ftElement(doc, "div", "ft-sr", scanMilestone());
        said.dataset.ftProgSaid = "1";
        said.setAttribute("role", "status");
        const fill = doc.createElement("div");
        fill.className = "ft-progress-fill";
        fill.dataset.ftProgFill = "1";
        fill.style.width = state.percent + "%";
        bar.append(fill);
        body.append(title, msg, bar, said);

        const ctrls = doc.createElement("div");
        ctrls.style.cssText = "display:flex;gap:8px";
        const pauseBtn = doc.createElement("button");
        pauseBtn.type = "button";
        pauseBtn.className = "ft-btn sm";
        pauseBtn.dataset.ftPause = "1";
        pauseBtn.textContent = state.controller?.paused ? "Devam et" : "Duraklat";
        pauseBtn.addEventListener("click", () => {
          if (!state.controller) return;
          if (state.controller.paused) state.controller.resume();
          else state.controller.pause();
          pauseBtn.textContent = state.controller.paused ? "Devam et" : "Duraklat";
        });
        const cancelBtn = doc.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "ft-btn danger sm";
        cancelBtn.textContent = "İptal";
        pauseBtn.disabled = !state.controller || state.saving;
        cancelBtn.disabled = !!state.saving;
        cancelBtn.addEventListener("click", () => {
          if (state.controller) state.controller.cancel();
          else state.preparingCancelled = true;
          cancelBtn.disabled = pauseBtn.disabled = true;
          cancelBtn.textContent = "İptal ediliyor…";
        });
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
        title.textContent = "Yarım kalan tarama bellekte hazır";
        const desc = doc.createElement("div");
        desc.className = "ft-banner-desc";
        desc.textContent = "Şimdiye kadar " + state.resumeContext.followers.usersMap.size.toLocaleString("tr-TR") + " takipçi ve " +
          state.resumeContext.following.usersMap.size.toLocaleString("tr-TR") + " takip edilen alındı. Kaldığı yerden devam edebilirsin.";
        body.append(title, desc);
        const btns = doc.createElement("div");
        btns.style.cssText = "display:flex;gap:8px";
        const cont = doc.createElement("button");
        cont.type = "button";
        cont.className = "ft-btn primary sm";
        cont.textContent = "Kaldığı yerden devam et";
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
        h3.textContent = "@" + state.username + " için henüz kayıt yok";
        const p = doc.createElement("p");
        p.textContent = "İlk tarama başlangıç kaydını oluşturur; hemen profilin takip edip onu etmeyenleri ve tam tersini görürsün. İkinci taramadan itibaren her işlemdeki tüm değişimler, yeni geri takip etmeyenler ve çift yönlü kopmalar otomatik hesaplanır.";
        empty.append(h3, p);
        main.append(empty);
        return;
      }

      const { targetSnap, baseSnap, diff, upToTarget } = sel;

      /* Which record is shown, and what it is compared with */
      const comp = doc.createElement("div");
      comp.className = "ft-compare";
      const recordText = snap => ftFormatDateTime(snap.at) + (snap.note ? " · " + snap.note.slice(0, 36) : "") +
        FT_STATUS_TAG[ftSnapshotStatus(snap)].option;
      const lblA = doc.createElement("label");
      lblA.textContent = "Başlangıç";
      const selA = doc.createElement("select");
      selA.className = "ft-select";
      selA.dataset.ftFocus = "base";
      const noneOpt = doc.createElement("option");
      noneOpt.value = "";
      noneOpt.textContent = "Karşılaştırma yok";
      selA.append(noneOpt);
      for (const snap of [...state.snapshots].reverse()) {
        if (snap.at >= targetSnap.at) continue;
        const opt = doc.createElement("option");
        opt.value = snap.id;
        opt.textContent = recordText(snap);
        selA.append(opt);
      }
      selA.value = baseSnap ? baseSnap.id : "";
      selA.addEventListener("change", () => {
        state.baseSnapId = selA.value;
        state.shownLimit = FT_PAGE_LIMIT;
        render();
      });

      const lblB = doc.createElement("label");
      lblB.textContent = "Bitiş";
      const selB = doc.createElement("select");
      selB.className = "ft-select";
      selB.dataset.ftFocus = "target";
      for (const snap of [...state.snapshots].reverse()) {
        const opt = doc.createElement("option");
        opt.value = snap.id;
        opt.textContent = recordText(snap);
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

      lblA.append(selA);
      lblB.append(selB);
      const describe = snap => ftElement(doc, "span", "ft-card-meta", snap.followers.length.toLocaleString("tr-TR") +
        " takipçi · " + snap.following.length.toLocaleString("tr-TR") + " takip");
      if (baseSnap) lblA.append(describe(baseSnap));
      lblB.append(describe(targetSnap));
      comp.className += " ft-range";
      comp.append(lblA, icon(doc, "next"), lblB);
      const older = state.snapshots.slice(0, sel.targetIdx).filter(snap => snap.at < targetSnap.at);
      if (baseSnap) {
        const hours = Math.floor((targetSnap.at - baseSnap.at) / 3600000);
        const duration = [hours >= 24 && Math.floor(hours / 24) + " gün", hours % 24 && hours % 24 + " saat"];
        comp.append(ftElement(doc, "span", "ft-card-meta", duration.filter(Boolean).join(" ") || "1 saatten kısa"));
      }
      if (older.length > 1) {
        const quick = [["Önceki kayıt", older[older.length - 1]], ["İlk kayıt", older[0]]];
        for (const days of [7, 30]) {
          const snap = [...older].reverse().find(item => item.at <= targetSnap.at - days * 86400000);
          if (snap) quick.push([days + " gün önce", snap]);
        }
        comp.append(ftMakeMenu(doc, quick.map(([label, snap]) => ftButton(doc, label + " · " + ftFormatShortDate(snap.at), () => {
          state.baseSnapId = snap.id;
          state.shownLimit = FT_PAGE_LIMIT;
          render();
          doc.querySelector('[data-ft-focus="base"]')?.focus();
        })), "Hızlı seçim"));
      }

      const latestId = state.snapshots[state.snapshots.length - 1].id;
      const latestPrev = ftFindPreviousComplete(state.snapshots, state.snapshots.length - 1);
      if (targetSnap.id !== latestId || (baseSnap?.id || "") !== (latestPrev?.id || "")) {
        const resetBtn = doc.createElement("button");
        resetBtn.type = "button";
        resetBtn.className = "ft-btn sm";
        resetBtn.textContent = "Son kayda dön";
        resetBtn.addEventListener("click", () => {
          state.targetSnapId = latestId;
          state.baseSnapId = latestPrev ? latestPrev.id : "";
          state.shownLimit = FT_PAGE_LIMIT;
          render();
        });
        comp.append(resetBtn);
      }

      if (state.snapshots.length > 1) {
        const dates = (baseSnap ? ftFormatShortDate(baseSnap.at) + " → " : "") + ftFormatShortDate(targetSnap.at);
        const toggle = ftButton(doc, dates, () => {
          state.rangeOpen = !state.rangeOpen;
          toggle.setAttribute("aria-expanded", String(state.rangeOpen));
        }, "ft-btn ft-range-toggle");
        toggle.setAttribute("aria-label", "Kayıt karşılaştırma · " + dates);
        toggle.setAttribute("aria-expanded", String(!!state.rangeOpen));
        toggle.append(icon(doc, "chevron"));
        main.append(toggle, comp);
      }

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
        wt.textContent = "Eksik / kısıtlı kayıt uyarısı";
        const wd = doc.createElement("div");
        wd.className = "ft-banner-desc";
        const msgs = [
          ...(targetIncomplete ? (targetSnap.warnings?.length ? targetSnap.warnings : ["Gösterilen kayıt tam alınamamış."]) : []),
          ...(baseIncomplete ? (baseSnap.warnings?.length ? baseSnap.warnings : ["Karşılaştırılan kayıt tam alınamamış."]) : []),
        ];
        wd.textContent = msgs.join(" ") + " Eksik listelerde görünen düşüşler Instagram kısıtlamasından kaynaklanabilir.";
        body.append(wt, wd);
        warn.append(body);
        if (!state.scanning) warn.append(ftButton(doc, "Yeniden tara", () => runScan()));
        main.append(warn);
      } else {
        const unsure = [[targetSnap, "Gösterilen"], [baseSnap, "Karşılaştırılan"]].filter(([snap]) => snap && ftSnapshotStatus(snap) === "unverified");
        if (unsure.length) {
          const warn = doc.createElement("div");
          warn.className = "ft-banner warn";
          const body = doc.createElement("div");
          body.className = "ft-banner-body";
          const title = doc.createElement("div");
          title.className = "ft-banner-title";
          title.textContent = unsure.map(([, name]) => name).join(" ve ") + " kayıt doğrulanamadı";
          const desc = doc.createElement("div");
          desc.className = "ft-banner-desc";
          desc.textContent = FT_UNVERIFIED_NOTE + (baseSnap ? " Aşağıdaki değişimlerin bir kısmı gerçek olmayabilir." : "");
          body.append(title, desc);
          warn.append(body);
          main.append(warn);
        }
      }

      /* The lists, as cards */
      const kpis = doc.createElement("div");
      kpis.className = "ft-kpis";
      const movement = (added, lost) => [added.length && added.length.toLocaleString("tr-TR") + " yeni",
        lost.length && lost.length.toLocaleString("tr-TR") + " ayrıldı"].filter(Boolean).join(" · ") || "Değişmedi";
      const kpiDefs = [
        {
          tab: "followers", label: "Takipçiler", val: diff.counts.currFollowers, delta: diff.isBaseline ? null : diff.counts.deltaFollowers,
          sub: diff.isBaseline ? "Profilde yazan: " + (targetSnap.reported?.followers?.toLocaleString("tr-TR") ?? "-") : movement(diff.followersGained, diff.followersLost),
        },
        {
          tab: "following", label: "Takip edilenler", val: diff.counts.currFollowing, delta: diff.isBaseline ? null : diff.counts.deltaFollowing,
          sub: diff.isBaseline ? "Profilde yazan: " + (targetSnap.reported?.following?.toLocaleString("tr-TR") ?? "-") : movement(diff.followingGained, diff.followingLost),
        },
        {
          tab: "notFollowingBack", label: isOwnProfile() ? "Seni takip etmeyenler" : "Profili geri takip etmeyenler", val: diff.counts.currO, delta: diff.isBaseline ? null : diff.counts.deltaO,
          sub: diff.isBaseline ? "Profil takip ediyor, o etmiyor" : movement(diff.newNotFollowingBack, diff.leftNotFollowingBack),
          invertColor: true,
        },
        {
          tab: "notFollowedBack", label: isOwnProfile() ? "Geri takip etmediklerin" : "Profilin geri takip etmedikleri", val: diff.counts.currI, delta: diff.isBaseline ? null : diff.counts.deltaI,
          sub: diff.isBaseline ? "O takip ediyor, profil etmiyor" : movement(diff.newNotFollowedBack, diff.leftNotFollowedBack),
        },
        {
          tab: "mutual", label: "Karşılıklı", val: diff.counts.currMutual, delta: diff.isBaseline ? null : diff.counts.deltaMutual,
          sub: diff.counts.currFollowing ? "%" + Math.round((diff.counts.currMutual / diff.counts.currFollowing) * 100) + " geri takip oranı" : "Karşılıklı takipleşenler",
        },
      ];
      for (const kd of kpiDefs) {
        const card = doc.createElement("button");
        card.type = "button";
        card.className = "ft-kpi" + (state.activeTab === kd.tab ? " active" : "");
        card.setAttribute("aria-pressed", String(state.activeTab === kd.tab));
        const lbl = doc.createElement("span");
        lbl.className = "ft-kpi-label";
        lbl.textContent = kd.label;
        const val = doc.createElement("span");
        val.className = "ft-kpi-val";
        val.textContent = kd.val.toLocaleString("tr-TR");
        if (kd.delta && !targetIncomplete && !baseIncomplete) {
          const d = doc.createElement("span");
          const goodDir = kd.invertColor ? kd.delta < 0 : kd.delta > 0;
          const badDir = kd.invertColor ? kd.delta > 0 : kd.delta < 0;
          d.className = "ft-delta " + (kd.tab === "following" ? "zero" : goodDir ? "pos" : badDir ? "neg" : "zero");
          d.textContent = ftFormatDelta(kd.delta);
          val.append(d);
        }
        const sub = doc.createElement("span");
        sub.className = "ft-kpi-sub";
        sub.textContent = targetIncomplete || baseIncomplete ? "Eksik kayıt" : kd.sub;
        if (diff.isBaseline && (kd.tab === "followers" || kd.tab === "following")) {
          sub.title = "Instagram'ın profilde gösterdiği sayı. Üstteki sayı ise listeden tek tek alınan hesaplardır; kapalı hesaplar yüzünden biraz farklı olabilir.";
        }
        card.dataset.ftFocus = kd.tab;
        card.title = kd.tab === "mutual" ? "Takip edilen " + diff.counts.currFollowing.toLocaleString("tr-TR") + " hesabın " +
          diff.counts.currMutual.toLocaleString("tr-TR") + " tanesi profili geri takip ediyor."
          : kd.tab === "notFollowingBack" ? "Profil takip ediyor, bu hesaplar etmiyor."
          : kd.tab === "notFollowedBack" ? "Bu hesaplar takip ediyor, profil etmiyor." : "Listeyi aç";
        if (state.activeTab === kd.tab) state.listTitle = kd.label;
        card.append(lbl, val, sub, icon(doc, state.activeTab === kd.tab ? "done" : "next"));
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
      tabsBar.setAttribute("role", "group");
      tabsBar.setAttribute("aria-label", "Profil görünümleri");
      const totalChanges = diff.transitions.length + diff.usernameChanges.length;
      const onList = state.activeTab !== "changes" && state.activeTab !== "history";
      if (onList) state.lastList = state.activeTab;
      const tabDefs = [
        { key: "changes", label: "Değişimler", count: diff.isBaseline ? 0 : totalChanges, active: state.activeTab === "changes" },
        { key: state.lastList, label: "Listeler", count: null, active: onList },
        { key: "history", label: "Geçmiş", count: state.snapshots.length, active: state.activeTab === "history" },
      ];
      for (const td of tabDefs) {
        const btn = doc.createElement("button");
        btn.type = "button";
        btn.className = "ft-tab" + (td.active ? " active" : "");
        btn.setAttribute("aria-pressed", String(td.active));
        btn.textContent = td.label;
        btn.dataset.ftFocus = "tab-" + td.label;
        btn.addEventListener("keydown", event => {
          if (!["ArrowRight", "ArrowLeft"].includes(event.key)) return;
          event.preventDefault();
          const group = [...tabsBar.querySelectorAll("button")];
          group[(group.indexOf(btn) + (event.key === "ArrowRight" ? 1 : -1) + group.length) % group.length].focus();
        });
        if (td.count !== null) {
          const num = doc.createElement("span");
          num.className = "ft-badge-num";
          num.textContent = td.count.toLocaleString("tr-TR");
          btn.append(num);
        }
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

    const renderSearchToolbar = (parent, ids, { duration = false, chips = null } = {}) => {
      const bar = doc.createElement("div");
      bar.className = "ft-toolbar";
      const container = ftElement(doc, "div", "ft-tools");
      const heading = ftElement(doc, "div", "ft-list-heading");
      resultCount = ftElement(doc, "span", "ft-card-meta");
      resultCount.setAttribute("role", "status");
      const title = state.activeTab === "changes" ? state.changeTitle : state.listTitle;
      heading.append(ftElement(doc, "h2", "", title), resultCount);
      if (chips) heading.append(chips);
      const density = ftButton(doc, state.compact ? "Standart görünüme geç" : "Kompakt görünüme geç", () => {
        state.compact = !state.compact;
        density.textContent = state.compact ? "Standart görünüme geç" : "Kompakt görünüme geç";
        main.classList.toggle("ft-compact", state.compact);
        ftSaveFilters(state);
      });
      main.classList.toggle("ft-compact", state.compact);
      const [copy, csv] = listActions;
      const actions = ftMakeMenu(doc, [copy, csv, density], "Liste işlemleri");
      actions.addEventListener("toggle", () => {
        if (!actions.open || !actions.isConnected) return;
        const names = new Set(collectCurrentUsernames(getSelection()).filter(Boolean));
        copy.textContent = "Listeyi kopyala (" + names.size.toLocaleString("tr-TR") + ")";
        copy.disabled = csv.disabled = !names.size;
      });
      heading.append(actions);
      container.append(heading, bar);
      const search = doc.createElement("input");
      search.type = "search";
      search.className = "ft-input ft-search";
      search.setAttribute("aria-label", "Listede ara");
      search.placeholder = "Kullanıcı adı, ad veya eski ad ile ara…";
      search.value = state.search;
      search.addEventListener("input", () => {
        state.search = search.value;
        state.shownLimit = FT_PAGE_LIMIT;
        renderListContainer();
      });
      const field = ftElement(doc, "div", "ft-search-field");
      field.append(icon(doc, "search"), search);
      bar.append(field);
      const group = ftElement(doc, "div", "ft-traits");
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", "Gösterilecek hesaplar");
      appendFilterButtons(group, ids);
      bar.append(group);

      if (state.activeTab !== "changes") {
        const counts = ids.some(id => typeof state.users[id]?.f === "number");
        const sort = doc.createElement("select");
        sort.className = "ft-select";
        sort.setAttribute("aria-label", "Sıralama");
        const opts = [
          ["newFirst", "Yeni girenler üstte"],
          ...(duration ? [["longest", "En uzun süredir"], ["newest", "En kısa süredir"]] : []),
          ...(counts ? [["count", "Takipçi sayısı ↓"]] : []),
          ["reverse", "Kullanıcı adı (Z-A)"],
          ["alpha", "Kullanıcı adı (A-Z)"],
        ];
        for (const [val, text] of opts) {
          const o = doc.createElement("option");
          o.value = val;
          o.textContent = "Sırala: " + text;
          sort.append(o);
        }
        sort.value = effectiveSort(duration, counts);
        sort.addEventListener("change", () => {
          state.sortBy = sort.value;
          state.shownLimit = FT_PAGE_LIMIT;
          ftSaveFilters(state);
          renderListContainer();
        });
        bar.append(sort);
      }
      parent.append(container);
    };

    /* One choice per trait, with how many of the list's accounts have it. */
    const appendFilterButtons = (bar, ids) => {
      const users = ids.map(userDisplay);
      const known = users.filter(u => u.f !== null).length;
      const stale = users.filter(u => u.f !== null && ftNeedsFollowerCount(state.users[u.id])).length;
      const countsKnown = !users.length || known > 0;
      const coverage = known.toLocaleString("tr-TR") + " / " + users.length.toLocaleString("tr-TR") +
        " hesabın takipçi sayısı biliniyor. " + (stale ? stale + " eski değer var. " : "") + "Sayılar 30 gün geçerli.";
      const options = [ftElement(doc, "div", "ft-hint", "Mavi gruplar görünür. Gizlemek için tıkla. Yalnızca bir grubu görmek için Option/Alt + tıkla veya aşağıdan seç. Diğer filtreler uygulanmaya devam eder."),
        ftElement(doc, "div", "ft-hint", coverage)];
      const traits = [
        ["verified", "Onaylı", users.filter(u => u.v).length, "verified"],
        ["private", "Gizli", users.filter(u => u.p).length, "lock"],
        ["large", "5 bin+", countsKnown ? users.filter(u => u.f !== null && u.f >= FT_LARGE_FOLLOWERS).length : null, "follows"],
      ];
      for (const [key, label, count, iconName] of traits) {
        const button = doc.createElement("button");
        button.type = "button";
        button.setAttribute("data-ft-filter", key);
        const caption = doc.createElement("span");
        const badge = doc.createElement("span");
        badge.className = "ft-badge-num";
        badge.textContent = count === null ? "—" : count.toLocaleString("tr-TR");
        if (key === "large" && known && (known < users.length || stale)) badge.textContent += "*";
        button.append(icon(doc, iconName), caption, badge);
        const only = ftButton(doc, "", () => toggle(true));
        options.push(only);
        const update = () => {
          const mode = state.filters[key];
          button.className = "ft-filter" + (mode === "only" ? " only" : "");
          button.setAttribute("aria-pressed", String(mode !== "hide"));
          caption.textContent = (mode === "only" ? "Yalnızca " : "") + label;
          const name = caption.textContent + (key === "large" ? " takipçili" : "") + " hesaplar";
          const info = name + " (" + (count === null ? "sayılar alınmadı" : badge.textContent) + ")";
          only.textContent = (mode === "only" ? "Kaldır · Yalnızca " : "Yalnızca ") + label;
          only.setAttribute("aria-pressed", String(mode === "only"));
          button.setAttribute("aria-label", info + (key === "large" ? " · " + coverage : ""));
          button.title = button.getAttribute("aria-label") + " · " + (mode === "only" ? "Tıkla: Yalnızca seçimini kaldır"
            : (mode === "hide" ? "Göster" : "Gizle") + " · Option/Alt + tık: Yalnızca göster");
        };
        const toggle = exclusive => {
          const mode = state.filters[key];
          state.filters[key] = mode === "only" ? "show" : exclusive ? "only" : mode === "show" ? "hide" : "show";
          update();
          ftSaveFilters(state);
          state.shownLimit = FT_PAGE_LIMIT;
          renderListContainer();
        };
        update();
        button.addEventListener("click", event => toggle(event.altKey));
        bar.append(button);
      }
      const menu = ftMakeMenu(doc, options, "?");
      menu.className += " ft-help";
      menu.querySelector("summary").setAttribute("aria-label", "Filtre yardımı ve yalnızca göster seçenekleri");
      bar.append(menu);
    };

    /* Above a list that isn't whole: how much of it is shown, and the way back to all of it. */
    const appendShownCount = (mount, shown, total) => {
      const changes = state.activeTab === "changes";
      const byList = changes ? state.changeFilter !== "all" : state.listFilter !== "all";
      const hasFilters = filtering() || byList;
      const searching = !!state.search.trim();
      const count = shown.toLocaleString("tr-TR") + (shown !== total ? " / " + total.toLocaleString("tr-TR") : "");
      resultCount.textContent = count + (changes ? " olay" : " hesap");
      if (!hasFilters && !searching) return;
      const line = ftElement(doc, "div", "ft-shown");
      line.append(ftElement(doc, "span", "ft-sr", resultCount.textContent + " gösteriliyor"));
      const reset = all => {
        state.filters = { verified: "show", private: "show", large: "show" };
        state.listFilter = state.changeFilter = "all";
        if (all) state.search = "";
        ftSaveFilters(state);
        state.shownLimit = FT_PAGE_LIMIT;
        render();
        doc.querySelector('[data-ft-filter="verified"]')?.focus();
      };
      if (hasFilters) line.append(ftButton(doc, "Filtreleri temizle", () => reset(false)));
      if (searching) line.append(ftButton(doc, "Aramayı temizle", () => {
        const search = doc.querySelector(".ft-search");
        state.search = search.value = "";
        state.shownLimit = FT_PAGE_LIMIT;
        renderListContainer();
        search.focus();
      }));
      if (searching && hasFilters) line.append(ftButton(doc, "Tümünü sıfırla", () => reset(true)));
      mount.append(line);
    };

    let resultCount = null;
    let listMount = null;
    let listRenderer = null;
    const renderListContainer = () => {
      if (listMount && listRenderer) {
        listMount.textContent = "";
        listRenderer(listMount);
      }
    };

    const appendPages = (mount, list, items, appendRow) => {
      let cursor = 0;
      const more = doc.createElement("button");
      more.type = "button";
      more.className = "ft-btn ft-more";
      const fill = () => {
        while (cursor < Math.min(items.length, state.shownLimit)) appendRow(items[cursor++]);
        const left = items.length - cursor;
        more.textContent = "Daha fazla göster (" + Math.min(FT_PAGE_LIMIT, left) + " / " + left + " kaldı)";
        if (!left) more.remove();
      };
      more.addEventListener("click", () => {
        const last = list.lastElementChild;
        state.shownLimit += FT_PAGE_LIMIT;
        fill();
        last?.nextElementSibling?.querySelector("a")?.focus();
      });
      mount.append(list, more);
      fill();
    };

    /* With the filter for large accounts on: how many accounts can't be judged yet, and a button
       that looks them up. */
    const appendCountBanner = (parent, sel, count) => {
      if (state.filters.large === "show" || state.scanning) return;
      const total = count ?? idsWithoutCount(sel).length;
      if (!total) return;
      const box = doc.createElement("div");
      box.className = "ft-banner info";
      const body = doc.createElement("div");
      body.className = "ft-banner-body";
      const title = doc.createElement("div");
      title.className = "ft-banner-title";
      title.textContent = total.toLocaleString("tr-TR") + " hesabın takipçi sayısı bilinmiyor veya eski";
      const desc = doc.createElement("div");
      desc.className = "ft-banner-desc";
      desc.textContent = (state.filters.large === "hide" ? "Sayısı bilinmeyen hesaplar gizlenmez." : "Sayısı bilinmeyen hesaplar bu listede görünmez.") + " Instagram sayıları tek tek verdiği için almak yaklaşık " +
        ftEstimateCountMinutes(total) + " dk sürer; istediğin an durdurabilirsin, alınan sayılar 30 gün saklanır.";
      body.append(title, desc);
      const start = doc.createElement("button");
      start.type = "button";
      start.className = "ft-btn primary sm";
      start.textContent = "Takipçi sayılarını al";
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
      box.className = "ft-banner slim " + (closed ? "critical" : "info");
      const body = doc.createElement("div");
      body.className = "ft-banner-body";
      const title = doc.createElement("div");
      title.className = "ft-banner-title";
      title.textContent = closed ? closed + " hesaba erişilemiyor" : "Listeden çıkan hesapların durumu";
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
      if (unknown) addButton("Kontrol et (" + unknown + ")", () => runStatusChecks());
      box.append(body, btns);
      parent.append(box);
    };

    /* What matters most between the two records, in one sentence. */
    const appendChangeSummary = (parent, diff) => {
      const added = diff.newNotFollowingBack.length;
      const left = diff.byKey["M->O"].length;
      const unanswered = diff.byKey["N->O"].length;
      const swapped = diff.byKey["I->O"].length;
      const ended = diff.mutualBreaks.length;
      const box = doc.createElement("div");
      box.className = "ft-banner slim " + (left || ended ? "danger" : added ? "warn" : "good");
      const body = doc.createElement("div");
      body.className = "ft-banner-body";
      const title = doc.createElement("div");
      title.className = "ft-banner-title";
      title.textContent = added ? "Yeni geri takip etmeyen: " + added + " kişi" : ended ? "Karşılıklı takip bitti: " + ended + " kişi" : "✓ Yeni geri takip etmeyen yok";
      body.append(title);
      const parts = [];
      if (left) parts.push(left + " kişi karşılıklıyken takibi bıraktı");
      if (unanswered) parts.push(unanswered + " kişi yeni takip edildi ama geri takip etmiyor");
      if (swapped) parts.push(swapped + " takipçi, profil onu takip edince bıraktı");
      if (added && ended) parts.push(ended + " kişiyle karşılıklı takip bitti");
      if (parts.length) {
        const desc = doc.createElement("div");
        desc.className = "ft-banner-desc";
        desc.textContent = parts.join(" • ");
        body.append(desc);
      }
      box.append(body);
      parent.append(box);
    };

    const renderChangesTab = (parent, sel) => {
      const { diff } = sel;
      if (diff.isBaseline) {
        const empty = doc.createElement("div");
        empty.className = "ft-empty";
        empty.textContent = state.snapshots.length === 1
          ? "Bu ilk kayıt. Yeni bir tarama yaptığında aradaki tüm farklar burada listelenecek."
          : "Değişimleri görmek için yukarıdan karşılaştırılacak bir kayıt seç.";
        parent.append(empty);
        return;
      }

      appendChangeSummary(parent, diff);

      const chips = doc.createElement("div");
      chips.className = "ft-chips";
      const chipDefs = [
        ["all", "Tümü", diff.transitions.length + diff.usernameChanges.length, ""],
        ["mutualBreaks", "Karşılıklı takip bitti", diff.mutualBreaks.length, "critical"],
        ["closed", "Erişilemeyen hesaplar", closedLost(diff).length, "critical"],
        ["newO", "Yeni geri takip etmeyen", diff.newNotFollowingBack.length, "danger"],
        ["M->O", "Takibi bıraktı", diff.byKey["M->O"].length, "danger"],
        ["N->O", "Yeni takip, geri takip yok", diff.byKey["N->O"].length, "warn"],
        ["M->I", "Profilin takibi bitti", diff.byKey["M->I"].length, ""],
        ["followersLost", "Giden takipçiler", diff.followersLost.length, "danger"],
        ["followersGained", "Yeni takipçiler", diff.followersGained.length, "good"],
        ["followingLost", "Biten takipler", diff.followingLost.length, ""],
        ["followingGained", "Yeni takip edilenler", diff.followingGained.length, "good"],
        ["becameMutual", "Karşılıklı oldu", diff.byKey["O->M"].length + diff.byKey["I->M"].length + diff.byKey["N->M"].length, "good"],
        ["reappeared", "Geri dönenler", diff.reappeared.length, ""],
        ["usernames", "Ad değiştirenler", diff.usernameChanges.length, ""],
      ];
      const categories = new Map();
      const dense = chipDefs.filter(item => item[2]).length > 5;
      for (const [key, label, count, cls] of chipDefs) {
        if (key !== "all" && count === 0 && state.changeFilter !== key) continue;
        const chip = doc.createElement("button");
        chip.type = "button";
        chip.className = "ft-chip " + cls + (state.changeFilter === key ? " active" : "");
        if (state.changeFilter === key) state.changeTitle = key === "all" ? "Değişimler" : label;
        chip.dataset.ftFocus = "change-" + key;
        chip.setAttribute("aria-pressed", String(state.changeFilter === key));
        chip.textContent = label + " (" + count.toLocaleString("tr-TR") + ")";
        chip.addEventListener("click", () => {
          state.changeFilter = key;
          state.shownLimit = FT_PAGE_LIMIT;
          render();
        });
        if (!dense || key === "all" || key === state.changeFilter) chips.append(chip);
        else {
          const group = key.startsWith("followers") ? "Takipçiler" : key.startsWith("following") ? "Takip edilenler"
            : ["usernames", "reappeared", "closed"].includes(key) ? "Hesaplar" : "İlişkiler";
          if (!categories.has(group)) categories.set(group, []);
          categories.get(group).push(chip);
        }
      }
      for (const [label, buttons] of categories) chips.append(ftMakeMenu(doc, buttons, label));
      parent.append(chips);
      appendStatusBanner(parent, sel);
      renderSearchToolbar(parent, [...new Set([...diff.transitions, ...diff.usernameChanges].map(item => item.id))]);

      listMount = doc.createElement("div");
      parent.append(listMount);
      listRenderer = mount => {
        appendCountBanner(mount, sel);
        const items = changeEvents(diff);
        const total = state.changeFilter === "usernames" ? diff.usernameChanges.length
          : changePool(diff).length + (state.changeFilter === "all" ? diff.usernameChanges.length : 0);
        appendShownCount(mount, items.length, total);
        if (!items.length) {
          const empty = doc.createElement("div");
          empty.className = "ft-empty";
          empty.textContent = (diff.transitions.length || diff.usernameChanges.length)
            ? "Arama veya filtreyle eşleşen değişim yok."
            : "Bu iki kayıt arasında değişiklik yok.";
          if (state.snapshots.length > 1 && !total) empty.append(ftButton(doc, "Farklı kayıt seç", () => {
            if (!state.rangeOpen) doc.querySelector(".ft-range-toggle")?.click();
            const target = doc.querySelector('[data-ft-focus="target"]');
            target?.focus();
          }));
          mount.append(empty);
          return;
        }

        const list = doc.createElement("div");
        list.className = "ft-list";
        const shownOfKey = new Map();
        for (const { key = "rename" } of items) shownOfKey.set(key, (shownOfKey.get(key) || 0) + 1);
        let lastKey = null;
        appendPages(mount, list, items, tr => {
          if (tr.rename) {
            if (state.changeFilter === "all" && lastKey !== "rename") {
              lastKey = "rename";
              const heading = doc.createElement("div");
              heading.className = "ft-group-title";
              heading.textContent = "Kullanıcı adı değiştirenler (" + shownOfKey.get("rename") + ")";
              list.append(heading);
            }
            list.append(buildUserRow({ id: tr.id, badges: [{ tone: "info", text: "@" + tr.from + " → @" + tr.to }],
              subtitle: "Kullanıcı adı değişti (aynı hesap ID: " + tr.id + ")" }));
            return;
          }
          if (state.changeFilter === "all" && tr.key !== lastKey) {
            lastKey = tr.key;
            const gh = doc.createElement("div");
            gh.className = "ft-group-title";
            gh.textContent = tr.meta.label + " (" + shownOfKey.get(tr.key) + ")";
            list.append(gh);
          }
          const badges = [{ tone: tr.meta.tone, text: tr.meta.shortLabel, title: tr.meta.detail }];
          if (tr.reappeared) {
            badges.push({
              tone: "info",
              text: "Geri döndü",
              title: ftFormatShortDate(tr.reappeared.lostAt) + " tarihinde kaybolmuştu (dondurup açmış olabilir)",
            });
          }
          list.append(buildUserRow({
            id: tr.id,
            badges,
            subtitle: tr.meta.detail,
            canCheck: !!tr.meta.canCheckAccount,
          }));
        });
      };
      renderListContainer();
    };

    const renderStateListTab = (parent, sel) => {
      const { diff, upToTarget } = sel;
      const tabKey = state.activeTab;

      const chips = doc.createElement("div");
      chips.className = "ft-chips";
      const defs = [["all", "Tümü", ""]];
      if (!diff.isBaseline) {
        defs.push(["new", "Bu aralıkta yeni", tabKey === "notFollowingBack" ? "danger" : "good"]);
        if (tabKey === "notFollowingBack") {
          if (diff.byKey["M->O"].length) defs.push(["M->O", "Takibi bıraktı (" + diff.byKey["M->O"].length + ")", "danger"]);
          if (diff.byKey["N->O"].length) defs.push(["N->O", "Yeni takip edildi (" + diff.byKey["N->O"].length + ")", "warn"]);
        } else if (tabKey === "notFollowedBack") {
          if (diff.byKey["M->I"].length) defs.push(["M->I", "Profilin takibi bitti (" + diff.byKey["M->I"].length + ")", ""]);
          if (diff.byKey["N->I"].length) defs.push(["N->I", "Yeni takipçi (" + diff.byKey["N->I"].length + ")", "good"]);
        }
      }
      if (!defs.some(([key]) => key === state.listFilter)) state.listFilter = "all";
      for (const [key, label, cls] of defs) {
        const chip = doc.createElement("button");
        chip.type = "button";
        chip.className = "ft-chip " + cls + (state.listFilter === key ? " active" : "");
        chip.textContent = label;
        chip.dataset.ftFocus = "list-" + key;
        chip.setAttribute("aria-pressed", String(state.listFilter === key));
        chip.addEventListener("click", () => {
          state.listFilter = key;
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
      renderSearchToolbar(parent, tabIds, {
        duration: ["notFollowingBack", "notFollowedBack", "mutual"].includes(tabKey),
        chips: defs.length > 1 ? chips : null,
      });

      listMount = doc.createElement("div");
      parent.append(listMount);
      listRenderer = mount => {
        const needsCounts = state.filters.large !== "show" && !state.scanning;
        const candidates = needsCounts ? getFilteredStateList(diff, upToTarget, true) : null;
        if (candidates) appendCountBanner(mount, sel, candidates.filter(({ id }) => ftNeedsFollowerCount(state.users[id])).length);
        const items = candidates ? sortList(candidates.filter(item => passesFilters(item.id)), tabKey, tabIds)
          : getFilteredStateList(diff, upToTarget);
        appendShownCount(mount, items.length, tabIds.length);
        if (!items.length) {
          const empty = doc.createElement("div");
          empty.className = "ft-empty";
          empty.textContent = state.search.trim() ? "Aramanla eşleşen hesap yok."
            : state.filters.large === "only" && candidates?.some(item => item.user.f === null)
              ? "5 bin+ için eşleşme yok. Bilinmeyen takipçi sayılarını yukarıdan alabilirsin."
              : state.listFilter !== "all" || filtering() ? "Seçili filtrelerle eşleşen hesap yok." : "Bu listede hesap yok.";
          mount.append(empty);
          return;
        }
        const list = doc.createElement("div");
        list.className = "ft-list";
        appendPages(mount, list, items, item => {
          const badges = [];
          if (item.isNewInTab && item.transition) {
            badges.push({ tone: item.transition.meta.tone, text: "YENİ · " + item.transition.meta.label });
          } else if (tabKey === "followers") {
            const isMut = diff.curr.followingSet.has(item.id);
            badges.push({ tone: isMut ? "good" : "info", text: isMut ? "Karşılıklı" : "Profil takip etmiyor" });
          } else if (tabKey === "following") {
            const isMut = diff.curr.followersSet.has(item.id);
            badges.push({ tone: isMut ? "good" : "danger", text: isMut ? "Karşılıklı" : "Geri takip etmiyor" });
          }
          let subtitle = "";
          if (item.streak) {
            const since = item.streak.sinceFirst
              ? "İlk kayıttan beri (" + item.streak.scans + " tarama)"
              : item.streak.scans + " taramadır · " + ftFormatShortDate(item.streak.sinceAt) + " tarihinden beri";
            const via = item.streak.enteredFrom === "M" && tabKey === "notFollowingBack"
              ? " (karşılıklıyken takibi bıraktı)"
              : item.streak.enteredFrom === "N" && tabKey === "notFollowingBack"
                ? " (yeni takip edildi)"
                : "";
            subtitle = since + via;
          }
          list.append(buildUserRow({ id: item.id, badges, subtitle }));
        });
      };
      renderListContainer();
    };

    const confirmDelete = question => ftConfirmDelete(doc, question, () => ftDownloadBackup(tab, state.profile.id, state.username));

    const renderHistoryTab = (parent, sel) => {
      const validIds = new Set(state.snapshots.map(s => s.id));
      for (const sid of [...state.selectedSnapIds]) {
        if (!validIds.has(sid)) state.selectedSnapIds.delete(sid);
      }

      /* Prune & bulk delete toolbar */
      const bar = doc.createElement("div");
      bar.className = "ft-compare";
      const lbl = doc.createElement("label");
      lbl.textContent = "Kayıt temizleme:";

      const ruleSel = doc.createElement("select");
      ruleSel.className = "ft-select";
      ruleSel.setAttribute("aria-label", "Silme kuralı");
      const rules = [
        ["keep1", "Son 1 kaydı tut (tüm eskileri sil)"],
        ["keep5", "Son 5 kaydı tut"],
        ["keep10", "Son 10 kaydı tut"],
        ["keep30", "Son 30 kaydı tut"],
        ["days7", "7 günden eskileri sil (sonuncuyu tut)"],
        ["days30", "30 günden eskileri sil (sonuncuyu tut)"],
        ["days90", "90 günden eskileri sil (sonuncuyu tut)"],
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
      applyBtn.textContent = "Eski kayıtları sil";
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
          ftShowToast(doc, "Bu kurala göre silinecek eski kayıt yok.");
          return;
        }
        if (!(await confirmDelete(previewCount + " eski kayıt kalıcı olarak silinsin mi?"))) return;
        const res = await ftStore.pruneOldSnapshots(state.profile.id, { ...opts, now });
        state.selectedSnapIds.clear();
        await resolveTarget();
        ftShowToast(doc, res.deletedCount + " eski kayıt silindi.");
        render();
      });

      bar.append(lbl, ruleSel, applyBtn);

      const delSelBtn = ftButton(doc, "", async () => {
        const ids = [...state.selectedSnapIds];
        if (!ids.length || !(await confirmDelete(delSelBtn.textContent + " işlemi onaylansın mı?"))) return;
        const res = await ftStore.deleteSnapshots(state.profile.id, ids);
        state.selectedSnapIds.clear();
        await resolveTarget();
        ftShowToast(doc, res.deletedCount + " kayıt silindi.");
        render();
      }, "ft-btn danger sm");
      bar.append(delSelBtn);

      const wipeAllBtn = doc.createElement("button");
      wipeAllBtn.type = "button";
      wipeAllBtn.className = "ft-btn danger sm";
      wipeAllBtn.style.marginLeft = "auto";
      wipeAllBtn.textContent = "Tüm kayıtları sil (" + state.snapshots.length + ")";
      wipeAllBtn.addEventListener("click", async () => {
        if (!(await confirmDelete("@" + state.username + " profilindeki tüm " + state.snapshots.length + " kayıt silinsin mi?"))) return;
        const res = await ftStore.pruneOldSnapshots(state.profile.id, { keepLast: 0 });
        state.selectedSnapIds.clear();
        await resolveTarget();
        ftShowToast(doc, res.deletedCount + " kayıt silindi.");
        render();
      });
      bar.append(wipeAllBtn);
      parent.append(bar);

      const wrap = doc.createElement("div");
      wrap.className = "ft-table-wrap";
      const table = doc.createElement("table");
      table.className = "ft-table";
      table.setAttribute("aria-label", "Tarama geçmişi");
      const thead = doc.createElement("thead");
      const hrow = doc.createElement("tr");

      const thCheck = doc.createElement("th");
      const checkAll = doc.createElement("input");
      checkAll.type = "checkbox";
      checkAll.setAttribute("aria-label", "Tüm eski kayıtları seç");
      checkAll.title = "Tüm eski kayıtları seç (sonuncusu hariç)";
      const oldIds = state.snapshots.slice(0, Math.max(0, state.snapshots.length - 1)).map(s => s.id);
      const rows = [];
      const updateSelection = () => {
        const selected = rows.filter(({ snap }) => state.selectedSnapIds.has(snap.id));
        checkAll.checked = oldIds.length > 0 && oldIds.every(id => state.selectedSnapIds.has(id));
        checkAll.indeterminate = !checkAll.checked && oldIds.some(id => state.selectedSnapIds.has(id));
        delSelBtn.hidden = !selected.length;
        if (selected.length) delSelBtn.textContent = "Seçilileri sil (" + selected.length + ") · " +
          ftFormatDateTime(selected[selected.length - 1].snap.at) + " – " + ftFormatDateTime(selected[0].snap.at);
        for (const { tr, cb, snap } of rows) {
          cb.checked = state.selectedSnapIds.has(snap.id);
          tr.classList.toggle("selected", cb.checked);
        }
      };
      checkAll.disabled = oldIds.length === 0;
      checkAll.addEventListener("change", () => {
        if (checkAll.checked) {
          for (const id of oldIds) state.selectedSnapIds.add(id);
        } else {
          for (const id of oldIds) state.selectedSnapIds.delete(id);
        }
        updateSelection();
      });
      thCheck.append(checkAll);
      hrow.append(thCheck);

      const columns = ["Tarih / saat", "Takipçi", "Takip", "Geri takip etmeyen", "Profilin etmediği", "Yeni geri etmeyen", "Karşılıklı biten", "Durum", "Not", "İşlemler"];
      const details = ftButton(doc, "Tüm sütunlar", () => {
        const expanded = details.getAttribute("aria-pressed") !== "true";
        details.setAttribute("aria-pressed", String(expanded));
        details.textContent = expanded ? "Özet sütunlar" : "Tüm sütunlar";
        table.classList.toggle("ft-expanded", expanded);
      });
      details.setAttribute("aria-pressed", "false");
      bar.append(details);
      for (const col of columns) {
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


        const tdCheck = doc.createElement("td");
        const cb = doc.createElement("input");
        cb.type = "checkbox";
        cb.setAttribute("aria-label", ftFormatDateTime(snap.at) + " kaydını seç");
        cb.checked = state.selectedSnapIds.has(snap.id);
        cb.addEventListener("change", () => {
          if (cb.checked) state.selectedSnapIds.add(snap.id);
          else state.selectedSnapIds.delete(snap.id);
          updateSelection();
        });
        rows.push({ tr, cb, snap });
        tdCheck.append(cb);

        const tdDate = doc.createElement("td");
        tdDate.textContent = ftFormatDateTime(snap.at);
        if (snap.id === sel.targetSnap?.id) {
          const b = doc.createElement("span");
          b.className = "ft-tag info";
          b.style.marginLeft = "6px";
          b.textContent = "Gösterilen";
          tdDate.append(b);
        } else if (snap.id === sel.baseSnap?.id) {
          const b = doc.createElement("span");
          b.className = "ft-tag muted";
          b.style.marginLeft = "6px";
          b.textContent = "Karşılaştırılan";
          tdDate.append(b);
        }

        const tdFol = doc.createElement("td");
        tdFol.textContent = snapDiff.counts.currFollowers.toLocaleString("tr-TR") + (snapDiff.isBaseline ? "" : " (" + ftFormatDelta(snapDiff.counts.deltaFollowers) + ")");

        const tdFing = doc.createElement("td");
        tdFing.textContent = snapDiff.counts.currFollowing.toLocaleString("tr-TR") + (snapDiff.isBaseline ? "" : " (" + ftFormatDelta(snapDiff.counts.deltaFollowing) + ")");

        const tdO = doc.createElement("td");
        tdO.textContent = snapDiff.counts.currO.toLocaleString("tr-TR");

        const tdI = doc.createElement("td");
        tdI.textContent = snapDiff.counts.currI.toLocaleString("tr-TR");

        /* What a partly read list misses would be counted here as people who left. */
        const comparable = !snapDiff.isBaseline && ftSnapshotStatus(snap) !== "incomplete";
        const tdNewO = doc.createElement("td");
        if (!comparable) {
          tdNewO.textContent = "—";
        } else {
          const b = doc.createElement("span");
          b.className = "ft-tag " + (snapDiff.byKey["M->O"].length ? "danger" : snapDiff.newNotFollowingBack.length ? "warn" : "good");
          b.textContent = snapDiff.newNotFollowingBack.length ? "+" + snapDiff.newNotFollowingBack.length : "0";
          tdNewO.append(b);
        }

        const tdBreak = doc.createElement("td");
        if (!comparable) {
          tdBreak.textContent = "—";
        } else {
          const b = doc.createElement("span");
          b.className = "ft-tag " + (snapDiff.mutualBreaks.length ? "critical" : "muted");
          b.textContent = String(snapDiff.mutualBreaks.length);
          tdBreak.append(b);
        }

        const tdStatus = doc.createElement("td");
        const status = ftSnapshotStatus(snap);
        const stTag = doc.createElement("span");
        stTag.className = "ft-tag " + FT_STATUS_TAG[status].tone;
        stTag.textContent = FT_STATUS_TAG[status].text;
        if (status === "unverified") stTag.title = FT_UNVERIFIED_NOTE;
        else if (status === "incomplete" && snap.warnings?.length) stTag.title = snap.warnings.join(" ");
        tdStatus.append(stTag);

        const tdNote = doc.createElement("td");
        const noteBtn = doc.createElement("button");
        noteBtn.type = "button";
        noteBtn.className = "ft-btn sm";
        noteBtn.textContent = snap.note ? snap.note : "+ Not";
        if (!snap.note) noteBtn.style.whiteSpace = "nowrap";
        noteBtn.dataset.ftFocus = "note-" + idx;
        noteBtn.addEventListener("click", async () => {
          const next = await ftAsk(doc, "Kayıt notu", ftFormatDateTime(snap.at), "Kaydet", snap.note || "");
          if (next === null) return;
          await ftStore.updateSnapshotNote(state.profile.id, snap.id, next);
          await resolveTarget();
          render();
        });
        tdNote.append(noteBtn);

        const tdAct = doc.createElement("td");
        const rowActions = doc.createElement("div");
        rowActions.className = "ft-table-actions";
        tdAct.append(rowActions);
        const inspectBtn = doc.createElement("button");
        inspectBtn.type = "button";
        inspectBtn.className = "ft-btn sm";
        inspectBtn.textContent = "İncele";
        inspectBtn.addEventListener("click", () => {
          state.targetSnapId = snap.id;
          state.baseSnapId = prev ? prev.id : "";
          state.activeTab = prev ? "changes" : "notFollowingBack";
          render();
        });
        rowActions.append(inspectBtn);

        if (sel.targetSnap && snap.at < sel.targetSnap.at) {
          const baseBtn = doc.createElement("button");
          baseBtn.type = "button";
          baseBtn.className = "ft-btn sm";
          baseBtn.textContent = "Karşılaştır";
          baseBtn.addEventListener("click", () => {
            state.baseSnapId = snap.id;
            state.activeTab = "changes";
            render();
          });
          rowActions.append(baseBtn);
        }

        const secondary = [];
        if (idx > 0) {
          const olderBtn = doc.createElement("button");
          olderBtn.type = "button";
          olderBtn.className = "ft-btn sm";
          olderBtn.textContent = "Eskilerini sil";
          olderBtn.title = "Bu kayıttan daha eski olan " + idx + " kaydı sil";
          olderBtn.addEventListener("click", async () => {
            if (!(await confirmDelete(ftFormatDateTime(snap.at) + " tarihinden eski " + idx + " kayıt silinsin mi?"))) return;
            const res = await ftStore.pruneOldSnapshots(state.profile.id, { beforeAt: snap.at });
            state.selectedSnapIds.clear();
            await resolveTarget();
            ftShowToast(doc, res.deletedCount + " eski kayıt silindi.");
            render();
          });
          secondary.push(olderBtn);
        }

        const delBtn = doc.createElement("button");
        delBtn.type = "button";
        delBtn.className = "ft-btn danger sm";
        delBtn.textContent = "Sil";
        delBtn.addEventListener("click", async () => {
          if (!(await confirmDelete(ftFormatDateTime(snap.at) + " kaydı silinsin mi?"))) return;
          await ftStore.deleteSnapshot(state.profile.id, snap.id);
          state.selectedSnapIds.delete(snap.id);
          await resolveTarget();
          render();
        });
        secondary.push(delBtn);
        rowActions.append(ftMakeMenu(doc, secondary, "Diğer"));

        const cells = [tdDate, tdFol, tdFing, tdO, tdI, tdNewO, tdBreak, tdStatus, tdNote, tdAct];
        cells.forEach((cell, index) => cell.setAttribute("data-label", columns[index]));
        tr.append(tdCheck, ...cells);
        tbody.append(tr);
      }

      updateSelection();
      table.append(thead, tbody);
      wrap.append(table);
      parent.append(wrap);
    };

    render();
    /* "Start the first scan" on the dashboard leads here. */
    const scanNow = !!state.profile && tab.__ftScanOnOpen === state.profile.id;
    tab.__ftScanOnOpen = null;
    if (scanNow) runScan(false, false);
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
      if (!window.open(url, "_blank")) showError(window, POPUPS_BLOCKED);
      return;
    }
    const tab = openLoadingTab();
    if (!tab) return;
    showFollowTracker(tab, clean || null);
  }

  /* ---------- Profile count history UI ("Profil Sayıları") ---------- */

  function pcNavigateInTab(tab, ref) {
    if (AUTO_START && tab === window && onGalleryPath()) {
      const targetHash = "#instagram-downloader/counts" + (ref ? "/" + ref : "");
      if (location.hash !== targetHash) {
        tab.__pcCleanup?.();
        tab.__pcCleanup = null;
        location.hash = targetHash;
      } else showProfileCounts(tab, ref);
      return;
    }
    showProfileCounts(tab, ref);
  }

  async function pcDownloadBackup(tab, ref = null, username = null) {
    const data = await exportProfileCounts(ref);
    const base = username ? username + "-profil-sayilari-" : "instagram-profil-sayilari-";
    ftDownloadText(tab, JSON.stringify(data, null, 2), base + fileStamp() + ".json", "application/json");
  }

  function pcMakeDeltaBadge(doc, delta, first = false) {
    const span = doc.createElement("span");
    if (first) {
      span.className = "ft-delta zero";
      span.textContent = "İlk kayıt";
      return span;
    }
    if (typeof delta !== "number") {
      span.className = "ft-delta zero";
      span.textContent = "-";
      return span;
    }
    if (delta === 0) {
      span.className = "ft-delta zero";
      span.textContent = "0";
      return span;
    }
    span.className = "ft-delta " + (delta > 0 ? "pos" : "neg");
    span.textContent = ftFormatDelta(delta);
    return span;
  }

  function pcFormatNum(value) {
    return typeof value === "number" ? value.toLocaleString("tr-TR") : "-";
  }

  async function pcRenderDashboard(tab) {
    const { doc, main } = ftPrepareDocument(tab, "Profil Sayıları");
    let disposed = false;
    const stopTheme = ftBindThemeLiveSync(tab);
    const stopMenu = ftBindMenuClosing(doc);
    const onMsg = () => {
      if (!disposed) showProfileCounts(tab, null);
    };
    const dispose = () => {
      disposed = true;
      stopTheme();
      stopMenu();
      pcChannel?.removeEventListener("message", onMsg);
      tab.removeEventListener("beforeunload", dispose);
    };
    tab.__pcCleanup = dispose;
    pcChannel?.addEventListener("message", onMsg);
    tab.addEventListener("beforeunload", dispose);

    const redraw = async note => {
      await showProfileCounts(tab, null);
      if (note) ftShowToast(doc, note);
    };

    const indexObj = await readProfileCountsIndex();
    if (disposed) return;
    const items = Object.values(indexObj).sort((a, b) => (b.at || 0) - (a.at || 0));
    const totalRecords = items.reduce((sum, item) => sum + (item.count || 0), 0);

    const top = doc.createElement("div");
    top.className = "ft-top";
    const titleGroup = doc.createElement("div");
    titleGroup.className = "ft-title-group";
    const h1 = doc.createElement("h1");
    h1.textContent = "Profil Sayıları";
    const sub = doc.createElement("span");
    sub.className = "ft-sub";
    sub.textContent = items.length ? items.length + " profil · " + totalRecords + " kayıt" : "Henüz kayıtlı profil yok";
    h1.append(sub);
    titleGroup.append(h1);

    const actions = doc.createElement("div");
    actions.className = "ft-actions";
    const search = doc.createElement("input");
    search.type = "search";
    search.className = "ft-input";
    search.placeholder = "Profil ara…";
    search.setAttribute("aria-label", search.placeholder);

    const exportBtn = doc.createElement("button");
    exportBtn.type = "button";
    exportBtn.className = "ft-btn";
    exportBtn.textContent = "Dışa aktar (JSON)";
    exportBtn.disabled = !items.length;
    exportBtn.addEventListener("click", () => pcDownloadBackup(tab));

    const clearBtn = doc.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "ft-btn danger";
    clearBtn.textContent = "Tümünü temizle";
    clearBtn.disabled = !items.length;
    clearBtn.addEventListener("click", async () => {
      if (!(await ftConfirmDelete(doc, "Kayıtlı tüm profil sayıları kalıcı olarak silinsin mi?", () => pcDownloadBackup(tab)))) return;
      await clearAllProfileCounts();
      await redraw("Tüm profil sayısı kayıtları temizlendi.");
    });

    actions.append(search, ftMakeMenu(doc, [exportBtn, ftMakeThemeButton(doc), clearBtn]));
    top.append(titleGroup, actions);
    main.append(top);

    if (!items.length) {
      const empty = doc.createElement("div");
      empty.className = "ft-empty";
      const h3 = doc.createElement("h3");
      h3.textContent = "Henüz kayıtlı profil yok";
      const p = doc.createElement("p");
      p.textContent = "Instagram'da bir profili açtığınızda takipçi ve takip edilen sayıları burada otomatik olarak kaydedilir.";
      empty.append(h3, p);
      main.append(empty);
      return;
    }

    const grid = doc.createElement("div");
    grid.className = "ft-cards";
    const noMatch = ftElement(doc, "div", "ft-empty", "Eşleşen profil bulunamadı.");
    noMatch.hidden = true;
    const cards = [];
    search.addEventListener("input", () => {
      const query = ftFoldText(search.value.trim().replace(/^@/, ""));
      for (const { card, needle } of cards) card.hidden = !needle.includes(query);
      noMatch.hidden = cards.some(item => !item.card.hidden);
    });

    for (const item of items) {
      const ref = item.id ? "id:" + item.id : item.username;
      const card = doc.createElement("div");
      card.className = "ft-card";

      const head = doc.createElement("div");
      head.className = "ft-card-head";
      head.append(ftMakeAvatar(doc, item.id || item.username, item.username, null, ""));
      const info = doc.createElement("div");
      info.style.cssText = "min-width:0;flex:1";
      const nameRow = doc.createElement("div");
      nameRow.className = "ft-card-name";
      nameRow.textContent = "@" + item.username + (item.prevUsernames?.length ? " (eski: @" + item.prevUsernames.join(", @") + ")" : "");
      const metaRow = doc.createElement("div");
      metaRow.className = "ft-card-meta";
      metaRow.textContent = "Son ziyaret: " + ftFormatAgo(item.at) + " · " + (item.count || 1) + " kayıt";
      if (item.at) metaRow.title = ftFormatDateTime(item.at);
      info.append(nameRow, metaRow);
      head.append(info);
      card.append(head);

      const stats = doc.createElement("div");
      stats.className = "ft-card-stats";
      for (const [label, val, delta] of [
        ["Takipçi", item.followers, item.deltaFollowers],
        ["Takip edilen", item.following, item.deltaFollowing],
      ]) {
        const box = doc.createElement("div");
        box.className = "ft-card-stat";
        const k = doc.createElement("div");
        k.className = "k";
        k.textContent = label;
        const v = doc.createElement("div");
        v.className = "v";
        v.style.cssText = "display:flex;align-items:center;gap:6px;flex-wrap:wrap";
        v.append(pcFormatNum(val));
        if (typeof delta === "number" && delta !== 0) v.append(pcMakeDeltaBadge(doc, delta));
        box.append(k, v);
        stats.append(box);
      }
      card.append(stats);

      const rowActions = doc.createElement("div");
      rowActions.className = "ft-card-actions";
      const openBtn = doc.createElement("button");
      openBtn.type = "button";
      openBtn.className = "ft-btn primary sm";
      openBtn.textContent = "Geçmişi aç";
      openBtn.addEventListener("click", () => pcNavigateInTab(tab, ref));

      const igLink = doc.createElement("a");
      igLink.className = "ft-btn sm";
      igLink.href = "https://www.instagram.com/" + encodeURIComponent(item.username) + "/";
      igLink.target = "_blank";
      igLink.rel = "noopener";
      igLink.textContent = "Profil ↗";

      const delBtn = doc.createElement("button");
      delBtn.type = "button";
      delBtn.className = "ft-btn danger sm";
      delBtn.textContent = "Sil";
      delBtn.addEventListener("click", async () => {
        if (!(await ftConfirmDelete(doc, "@" + item.username + " profilinin tüm sayı geçmişi silinsin mi?", () => pcDownloadBackup(tab, ref, item.username)))) return;
        await deleteProfileCountRecord(ref);
        await redraw("@" + item.username + " kayıtları silindi.");
      });

      rowActions.append(openBtn, igLink, delBtn);
      card.append(rowActions);
      grid.append(card);
      cards.push({ card, needle: ftFoldText([item.username, ...(item.prevUsernames || [])].join(" ")) });
    }
    main.append(grid, noMatch);
  }

  async function pcRenderProfile(tab, targetRef) {
    const record = await readProfileCountRecordByRef(targetRef);
    const uname = record?.username || String(targetRef || "").replace(/^id:/, "");
    const { doc, main } = ftPrepareDocument(tab, "@" + uname + " · Profil Sayıları");
    let disposed = false;
    const stopTheme = ftBindThemeLiveSync(tab);
    const stopMenu = ftBindMenuClosing(doc);
    const onMsg = () => {
      if (!disposed) showProfileCounts(tab, targetRef);
    };
    const dispose = () => {
      disposed = true;
      stopTheme();
      stopMenu();
      pcChannel?.removeEventListener("message", onMsg);
      tab.removeEventListener("beforeunload", dispose);
    };
    tab.__pcCleanup = dispose;
    pcChannel?.addEventListener("message", onMsg);
    tab.addEventListener("beforeunload", dispose);

    const redraw = async (nextRef, note) => {
      await showProfileCounts(tab, nextRef);
      if (note) ftShowToast(doc, note);
    };

    const history = normalizeCountHistory(record);
    const ref = record?.id ? "id:" + record.id : (record?.username || targetRef);

    const top = doc.createElement("div");
    top.className = "ft-top";
    const titleGroup = doc.createElement("div");
    titleGroup.className = "ft-title-group";

    const backBtn = doc.createElement("button");
    backBtn.type = "button";
    backBtn.className = "ft-crumb";
    backBtn.textContent = "← Tüm profiller";
    backBtn.addEventListener("click", () => pcNavigateInTab(tab, null));

    const h1 = doc.createElement("h1");
    h1.textContent = "@" + uname;
    const sub = doc.createElement("span");
    sub.className = "ft-sub";
    const oldNote = record?.prevUsernames?.length ? " · eski: @" + record.prevUsernames.join(", @") : "";
    sub.textContent = history.length ? history.length + " ziyaret kaydı" + oldNote : "Kayıt yok";
    h1.append(sub);
    titleGroup.append(backBtn, h1);

    const actions = doc.createElement("div");
    actions.className = "ft-actions";

    if (record?.username) {
      const igLink = doc.createElement("a");
      igLink.className = "ft-btn sm";
      igLink.href = "https://www.instagram.com/" + encodeURIComponent(record.username) + "/";
      igLink.target = "_blank";
      igLink.rel = "noopener";
      igLink.textContent = "Instagram'da aç ↗";
      actions.append(igLink);

      const ftBtn = doc.createElement("button");
      ftBtn.type = "button";
      ftBtn.className = "ft-btn sm";
      ftBtn.textContent = "Takip Takibi";
      ftBtn.addEventListener("click", () => openFollowTracker(record.username));
      actions.append(ftBtn);
    }

    const exportBtn = doc.createElement("button");
    exportBtn.type = "button";
    exportBtn.className = "ft-btn";
    exportBtn.textContent = "Dışa aktar (JSON)";
    exportBtn.disabled = !history.length;
    exportBtn.addEventListener("click", () => pcDownloadBackup(tab, ref, uname));

    const delProfileBtn = doc.createElement("button");
    delProfileBtn.type = "button";
    delProfileBtn.className = "ft-btn danger";
    delProfileBtn.textContent = "Bu profili sil";
    delProfileBtn.disabled = !history.length;
    delProfileBtn.addEventListener("click", async () => {
      if (!(await ftConfirmDelete(doc, "@" + uname + " profilinin tüm sayı geçmişi silinsin mi?", () => pcDownloadBackup(tab, ref, uname)))) return;
      await deleteProfileCountRecord(ref);
      await redraw(null, "@" + uname + " kayıtları silindi.");
    });

    actions.append(ftMakeMenu(doc, [exportBtn, ftMakeThemeButton(doc), delProfileBtn]));
    top.append(titleGroup, actions);
    main.append(top);

    if (!history.length) {
      const empty = doc.createElement("div");
      empty.className = "ft-empty";
      const h3 = doc.createElement("h3");
      h3.textContent = "Bu profil için kayıt bulunamadı";
      const p = doc.createElement("p");
      p.textContent = "Profili Instagram'da açtığınızda takipçi ve takip edilen sayıları otomatik olarak kaydedilir.";
      empty.append(h3, p);
      main.append(empty);
      return;
    }

    const first = history[0];
    const latest = history[history.length - 1];
    const totalFolDelta = history.length >= 2 && typeof latest.followers === "number" && typeof first.followers === "number"
      ? latest.followers - first.followers : null;
    const totalFingDelta = history.length >= 2 && typeof latest.following === "number" && typeof first.following === "number"
      ? latest.following - first.following : null;

    const kpis = doc.createElement("div");
    kpis.className = "pc-kpis";
    const addKpi = (label, value, delta, subText) => {
      const box = doc.createElement("div");
      box.className = "pc-kpi";
      const l = doc.createElement("div");
      l.className = "pc-kpi-label";
      l.textContent = label;
      const row = doc.createElement("div");
      row.className = "pc-kpi-row";
      const v = doc.createElement("span");
      v.className = "pc-kpi-val";
      v.textContent = value;
      row.append(v);
      if (typeof delta === "number" && delta !== 0) row.append(pcMakeDeltaBadge(doc, delta));
      const s = doc.createElement("div");
      s.className = "pc-kpi-sub";
      s.textContent = subText;
      box.append(l, row, s);
      kpis.append(box);
    };
    addKpi("Son takipçi", pcFormatNum(latest.followers), totalFolDelta,
      history.length >= 2 ? "İlk kayıttan beri (" + ftFormatShortDate(first.at) + ")" : "İlk ziyaret kaydı");
    addKpi("Son takip edilen", pcFormatNum(latest.following), totalFingDelta,
      history.length >= 2 ? "İlk kayıttan beri (" + ftFormatShortDate(first.at) + ")" : "İlk ziyaret kaydı");
    addKpi("Toplam kayıt", String(history.length), null,
      "Son ziyaret: " + ftFormatAgo(latest.at));
    main.append(kpis);

    const wrap = doc.createElement("div");
    wrap.className = "pc-table-wrap";
    const table = doc.createElement("table");
    table.className = "pc-table";
    const thead = doc.createElement("thead");
    const headRow = doc.createElement("tr");
    for (const col of ["Tarih", "Takipçi", "Değişim", "Takip edilen", "Değişim", ""]) {
      const th = doc.createElement("th");
      th.textContent = col;
      headRow.append(th);
    }
    thead.append(headRow);
    const tbody = doc.createElement("tbody");

    for (let i = history.length - 1; i >= 0; i--) {
      const entry = history[i];
      const prev = i > 0 ? history[i - 1] : null;
      const dFol = prev && typeof entry.followers === "number" && typeof prev.followers === "number"
        ? entry.followers - prev.followers : null;
      const dFing = prev && typeof entry.following === "number" && typeof prev.following === "number"
        ? entry.following - prev.following : null;

      const tr = doc.createElement("tr");

      const tdDate = doc.createElement("td");
      tdDate.setAttribute("data-label", "Tarih");
      const dateWrap = doc.createElement("div");
      const mainDate = doc.createElement("div");
      mainDate.textContent = ftFormatDateTime(entry.at);
      const agoDate = doc.createElement("div");
      agoDate.className = "pc-date-sub";
      agoDate.textContent = ftFormatAgo(entry.at);
      dateWrap.append(mainDate, agoDate);
      tdDate.append(dateWrap);

      const tdFol = doc.createElement("td");
      tdFol.setAttribute("data-label", "Takipçi");
      tdFol.textContent = pcFormatNum(entry.followers);

      const tdFolDelta = doc.createElement("td");
      tdFolDelta.setAttribute("data-label", "Takipçi değişimi");
      tdFolDelta.append(pcMakeDeltaBadge(doc, dFol, i === 0));

      const tdFing = doc.createElement("td");
      tdFing.setAttribute("data-label", "Takip edilen");
      tdFing.textContent = pcFormatNum(entry.following);

      const tdFingDelta = doc.createElement("td");
      tdFingDelta.setAttribute("data-label", "Takip değişimi");
      tdFingDelta.append(pcMakeDeltaBadge(doc, dFing, i === 0));

      const tdAct = doc.createElement("td");
      const delRowBtn = doc.createElement("button");
      delRowBtn.type = "button";
      delRowBtn.className = "ft-btn sm";
      delRowBtn.textContent = "Sil";
      delRowBtn.setAttribute("aria-label", ftFormatDateTime(entry.at) + " kaydını sil");
      const entryIndex = i;
      delRowBtn.addEventListener("click", async () => {
        const updated = await deleteProfileCountEntry(ref, entryIndex);
        await redraw(updated ? ref : null, "Kayıt silindi.");
      });
      tdAct.append(delRowBtn);

      tr.append(tdDate, tdFol, tdFolDelta, tdFing, tdFingDelta, tdAct);
      tbody.append(tr);
    }

    table.append(thead, tbody);
    wrap.append(table);
    main.append(wrap);
  }

  function showProfileCounts(tab, targetRef) {
    if (typeof tab.__pcCleanup === "function") {
      try {
        tab.__pcCleanup();
      } catch (ignored) {}
      tab.__pcCleanup = null;
    }
    const shown = targetRef ? pcRenderProfile(tab, targetRef) : pcRenderDashboard(tab);
    return shown.catch(error => reportInTab(tab, error, "Profil Sayıları açılamadı."));
  }

  function openProfileCounts(username = null) {
    ftSyncInstagramTheme();
    const raw = username ? String(username).trim() : "";
    const clean = /^id:\d+$/.test(raw) ? raw : ftNormalizeUsernameInput(raw);
    if (AUTO_START) {
      const url = GALLERY_PAGE + "counts" + (clean ? "/" + clean : "");
      if (!window.open(url, "_blank")) showError(window, POPUPS_BLOCKED);
      return;
    }
    const tab = openLoadingTab();
    if (!tab) return;
    showProfileCounts(tab, clean || null);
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
    const gallery = galleryOfPage();
    if (gallery) catchKeys(window);
    const uncover = gallery ? coverPage() : null;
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
    showError(window, "Bir sorun oluştu: " + error.message);
  }

  function registerStoryIconsMenu(id) {
    const label = (showStoryIcons ? "☑ " : "☐ ") + "Gizli izleme simgelerini göster";
    const command = GM_registerMenuCommand(label, () => {
      GM_setValue(STORY_ICONS_KEY, !showStoryIcons);
      showStoryIcons = !showStoryIcons;
      window.__instagramDownloader?.refresh();
      registerStoryIconsMenu(command);
    }, { id });
  }

  /* Each bookmarklet click turns the buttons on or off. */
  function startNow() {
    if (!/(^|\.)instagram\.com$/.test(location.hostname)) {
      showError(window, "Instagram Downloader yalnızca instagram.com'da çalışır.");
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
      GM_registerMenuCommand("Hikâyeleri gizli izle", () => {
        if (isStoryPage()) pauseActiveStory();
        openSecretStories(profileOfPage() || storyPageUsername());
      });
      if (gm) registerStoryIconsMenu();
      GM_registerMenuCommand("İndirilenler", () => openDownloads(DOWNLOADS_SITE));
      GM_registerMenuCommand("Profil Sayıları", () => openProfileCounts(null));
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
      refresh: buttons.refresh,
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
