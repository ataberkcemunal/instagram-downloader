# Instagram Downloader

A userscript that adds download buttons to Instagram: photos, videos, Reels, stories,
highlights and profile pictures, at the best quality available to your browser.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/instagram-buttons-dark.webp">
    <img src="assets/instagram-buttons-light.webp" width="100%" alt="Instagram Downloader buttons on a profile and carousel post, showing carousel download options, live follower count deltas, All Highlights circle, and All Posts buttons">
  </picture>
</p>

**On Instagram.** Direct open and download buttons next to Save (with single-slide or full-carousel options), live follower count deltas, an All Highlights circle, and one-click All Posts and Reels galleries. Shown with a fictional profile and synthetic sample photography.

## Download media

- **Download** next to Save on posts, in the right-hand column on Reels, beside the controls on
  stories, and on a small bar that appears when you hover over grid tiles, messages and the
  profile picture. Photos are saved at full size, videos with their audio track, named after the
  account.
- **Carousel posts** — Hover over the download button or focus it with the keyboard.
  On a touchscreen, tap it. Choose **Bu slaytı indir** for the current slide or **Tümünü indir**
  for all slides. Each photo or video downloads as a separate file, in order.
- **First frame** of story videos, saved as a photo at the video's own resolution.
- **Cover** of Reels: the picture Instagram shows before the video plays.
- **Open** any photo or video in its own tab. Click a photo to zoom. In a video tab, `S` saves
  the video and, for a story, `F` saves the first frame.

## Browse a profile

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/profile-gallery-dark.webp">
    <img src="assets/profile-gallery-light.webp" width="100%" alt="Profile gallery displaying carousel posts side by side with multi-post selection enabled for bulk download">
  </picture>
</p>

- **All posts**: the round ↗ button beside the profile's Posts tab opens every post in a new
  tab, each with all of its photos and videos (multi-photo posts side by side). More load as you
  scroll. Reels that are only on the Reels tab are included. A filter shows everything, leaves
  out Reels or shows only multi-photo posts. Each post has a button to save all its media.
  **Seç** lets you pick several posts and save them together.
- **All Reels**: the same button beside the profile's Reels tab opens only the Reels.
- **All highlights**: the "All" circle at the start of a profile's highlights opens every
  highlight in a new tab. Save the uncropped cover and all stories together for each highlight.
- In the galleries, clicking a photo or video enlarges it in the same page.
  `←` `→` go through every photo and video, `↑` `↓` jump between posts or highlights, `Space`
  plays or pauses, `S` saves, `F` saves a story video's first frame and `Esc` closes.
  Click a photo or use the mouse wheel (or pinch) to zoom; drag to move it.
  Shortcut help is available in the viewer. On touchscreens, use the card menu for media actions.
  If loading fails, retry from the gallery.
- **Ayarlar** at the top right of a gallery holds the theme (same as Instagram, light or dark)
  and a short usage guide.

## View stories in a separate tab

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/story-viewer-dark.webp">
    <img src="assets/story-viewer-light.webp" width="100%" alt="Standalone story viewer displaying active stories with timestamps, Close Friends badge, and download all control">
  </picture>
</p>

To hide the icons on profiles, home story circles and side previews, uncheck **Gizli izleme simgelerini göster** in Tampermonkey.
The setting is on by default and saved across visits. Download buttons and the menu command remain available.

Choose **Hikâyeleri gizli izle** in Tampermonkey and enter a username or a profile or story URL.
You can view active stories that your signed-in account can access. You can also hover over
one of these places and click the viewer button.

| Where | Button position |
| --- | --- |
| Public profile picture | Bottom center |
| Home feed story circle | Top center |
| Neighboring preview in the story player | Top center, pauses the current story |

The viewer shows relative times and Close Friends badges. Browse full screen, download one
story or all of them, or save the first frame of a video.

> The viewer loads media without opening the selected story in Instagram’s player.
> It still uses your signed-in session. Anonymity is not guaranteed.
> **Instagram'da aç** opens the story in Instagram and may mark it as seen.

## Download history

- **Remembers downloads**: a Download button turns red once that photo or video has been saved
  (stories are remembered for a day, everything else for good).
- **List of downloads**: choose **İndirilenler** in Tampermonkey's menu to see everything you
  downloaded, newest first. Each line has a small picture, the account, the caption, the time
  and a link, and the list can be searched. Forgetting a line makes its button plain again. The
  file stays where it is. Choose **Geri al** within six seconds to restore the entry.

## Follow and follower tracker (Takip Takibi)

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/follower-tracker-dark.png">
    <img src="assets/follower-tracker-light.png" width="100%" alt="Follower Tracker comparing two snapshots with follower deltas, mutual break alerts, unfollowers, and verified/private/5k+ filters">
  </picture>
</p>

Click the round button beside a profile's
following/follower counts (or choose **Takip Takibi** / **Takip Takibi (Tüm Profiller)** in
Tampermonkey's menu) to open a standalone tracker tab. Each scan is saved as a timestamped
snapshot per profile (keyed by immutable Instagram user ID, so username changes are detected
without false unfollows). The profile shows count changes since the last snapshot. Compare any two snapshots across all 12
relationship transitions, including:
- Accounts the profile follows who don't follow back (`Profili geri takip etmeyenler`) and the reverse
  (`Profilin geri takip etmedikleri`), with duration streaks, search, and combinable filters including
  verified (Onaylı), private (Gizli) and large accounts (5 bin+, at least 5,000 followers).
  All three start enabled. Click a filter to hide or show that group. Option-click (Alt-click
  on Windows) to show only that group while keeping the other filters. Click again to leave
  this mode. The **?** menu also offers these choices without a modifier key.
  Instagram doesn't include follower counts in its lists. You can request them
  separately and they're kept for 30 days. Unknown counts stay visible when hiding large
  accounts and are excluded when showing only large accounts. Filters and sorting are remembered.
- Pick a summary card to open its list. Use the date controls to compare snapshots, including
  quick comparisons with earlier scans. On small screens, expand the date range to edit it.
  The tracker warns before leaving during a scan. Review the backup summary before importing.
- In **Liste işlemleri**, change row density, copy distinct usernames or export CSV.
  **Değişimler** includes both relationship changes and renames, with one CSV row per event.
- Per-scan alert for anyone newly entering the "not following back" list (split by unfollowed
  vs. newly followed).
- Mutual breaks (`Karşılıklı takip bitti`), where someone both unfollowed and stopped being followed at the
  same time (soft-block, block, or account deactivation), with an optional per-row account
  status check and reactivation detection.
- Full snapshot history with bulk old-snapshot pruning (keep last N, older than X days,
  checkbox selection, per-row delete older, or wipe all; a backup is offered first), per-account timeline modal,
  automatic scan speed (slower for large lists and after a rate limit), automatic Light/Dark theme synced
  with Instagram (with manual override), clipboard copy list, JSON backup/import, and CSV export.

Tracker backups can contain usernames and relationship history. Keep exported JSON and CSV
files private. Only import backups you trust.

## Install

1. Install [Tampermonkey](https://www.tampermonkey.net/) (or another userscript manager that
   supports `@sandbox raw` / `@inject-into page`).
2. Open
   [`instagram-downloader.user.js`](https://github.com/ataberkcemunal/instagram-downloader/raw/main/instagram-downloader.user.js)
   and confirm the installation. Tampermonkey then updates it by itself when a new version is
   published here.
3. Reload Instagram. If your browser blocks pop-ups on instagram.com, allow them. Open and the
   All posts / All highlights galleries open new tabs.

## Disclaimer

- This is an independent project. It is not affiliated with, endorsed by or sponsored by Instagram or Meta.
  Product names and trademarks belong to their owners and are used only to describe compatibility.
- The script does not grant you any rights to the content you save. Save only your own content or
  content you have permission or another legal right to save. Do not republish or sell other
  people's work without permission.
- You are responsible for how you use the script, including compliance with copyright and privacy
  law and with Instagram's terms. Using it may breach those terms and lead to limits on your account.
- The script is provided "as is", without warranty, as described in the [MIT License](LICENSE).
- Rights holders can report concerns about this repository by opening an
  [issue](https://github.com/ataberkcemunal/instagram-downloader/issues).

## License

[MIT](LICENSE)
