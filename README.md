# Instagram Downloader

A userscript that adds download buttons to Instagram: photos, videos, Reels, stories,
highlights and profile pictures, at the largest size Instagram has.

## Features

- **Download** next to Save on posts, in the right-hand column on Reels, beside the controls on
  stories, and on a small bar that appears when you hover over grid tiles, messages and the
  profile picture. Photos are saved at full size, videos with their audio track, named after the
  account.
- **First frame** of story videos, saved as a photo at the video's own resolution.
- **Cover** of Reels: the picture Instagram shows before the video plays.
- **Open** any photo or video in its own tab. Click a photo to zoom; in a video tab, `S` saves
  the video and, for a story, `F` saves the first frame.
- **All posts**: the round ↗ button beside the profile's Posts tab opens every post in a new
  tab, each with all of its photos and videos (multi-photo posts side by side). More load as you
  scroll; a switch shows only multi-photo posts.
- **All highlights**: the "All" circle at the start of a profile's highlights opens every
  highlight in a new tab, with its uncropped cover and all its stories.
- Both tabs work on their own (the profile's tab can be closed, and they can be reloaded) and
  link back to the profile.
- **Remembers downloads**: a Download button turns red once that photo or video has been saved
  (stories are remembered for a day, everything else for good).
- **List of downloads**: choose **Downloads** in Tampermonkey's menu to see everything you
  downloaded, newest first. Each line has a small picture, the account, the caption, the time
  and a link, and the list can be searched. Forgetting a line makes its button plain again; the
  file stays where it is.
- **Follow & follower tracker (`Takip Takibi`)**: click the round button beside a profile's
  following/followers counts (or choose **Takip Takibi** / **Takip Takibi (Tüm Profiller)** in
  Tampermonkey's menu) to open a standalone tracker tab. Each scan is saved as a timestamped
  snapshot per profile (keyed by immutable Instagram user ID, so username changes are detected
  without false unfollows). Compare the latest scan—or any two snapshots—across all 12
  relationship transitions, including:
  - Accounts the profile follows who don't follow back (`Geri Takip Etmeyen`) and the reverse
    (`Profilin Etmedikleri`), with duration streaks, search, and combinable filters including
    hiding verified (`Onaylıları gizle`), private (`Gizlileri gizle`) and large accounts
    (`5 bin+ takipçilileri gizle`: 5,000 followers or more). Instagram's lists don't include
    follower counts, so they are looked up one by one when you ask for it and kept for 30 days;
    accounts whose count isn't known stay visible.
  - Per-scan alert for anyone newly entering the "not following back" list (split by unfollowed
    vs. newly followed).
  - Mutual breaks (`M → N`), where someone both unfollowed and stopped being followed at the
    same time (soft-block, block, or account deactivation), with an optional per-row account
    status check and reactivation detection.
  - Full snapshot history with bulk old-snapshot pruning (keep last N, older than X days,
    checkbox selection, per-row delete older, or wipe all), per-account timeline modal,
    configurable scan speed (`Hızlı` / `Dengeli` / `Güvenli`), automatic Light/Dark theme synced
    with Instagram (with manual override), clipboard copy list, JSON backup/import, and CSV export.

## Install

1. Install [Tampermonkey](https://www.tampermonkey.net/) (or another userscript manager that
   supports `@sandbox raw` / `@inject-into page`).
2. Open
   [`instagram-downloader.user.js`](https://github.com/ataberkcemunal/instagram-downloader/raw/main/instagram-downloader.user.js)
   and confirm the installation. Tampermonkey then updates it by itself when a new version is
   published here.
3. Reload Instagram. If your browser blocks pop-ups on instagram.com, allow them: Open and the
   All posts / All highlights galleries open new tabs.

## Note

This project is not affiliated with Instagram or Meta. Respect the rights of the people whose
content you download and Instagram's terms of use.

## License

[MIT](LICENSE)
