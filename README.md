<div align="center">
  <img width="128" src="logo.png" alt="KICK Enhancer logo" />
  <h1>KICK Enhancer</h1>
  <p>Player preferences, chat tools and MP4 downloads for KICK.</p>
</div>

## Features

- Show hidden viewer counts and stream uptime on cards, in the sidebar and in channel previews.
- Remember volume, playback speed, quality and theater mode across channels. Settings sync across tabs.
- Remember the sidebar state, hide recommendations and filter gambling streams from followed channels.
- Hide the autoplaying homepage carousel and chat leaderboard.
- Skip offscreen thumbnails and Upcoming Streams rows for smoother scrolling and resizing.
- Switch to **Classic KICK** or disable background gradients in the modern layout.
- Get desktop alerts for selected channels while a KICK tab is open. Enable **Live notifications** under **Streams**, then use the bell beside a channel name.
- Resume unfinished VODs and show watch progress on replay thumbnails.
- Highlight keywords and mentions or mute matching chat messages.
- Adjust chat fonts, spacing and dividers. Optionally keep deleted messages visible.
- Track message rate, active chatters and chat latency.
- Download watermark-free clips and full or partial public VODs as MP4 files.

## Downloads

Set up to three simultaneous downloads per tab, reorder queued videos and automatically retry interrupted clips. Only one VOD runs at a time.

The download button shows progress in the top bar and the percentage on hover or keyboard focus.

**Clips** — Use the download icon on a card or **K+** in the clip popup. On standalone clip pages, **K+** sits beside **Follow**.

**VODs** — On a finished public replay, use **K+** beside **Follow**. Leave both times blank for the full replay, enter a range or select **Use current** at either end. The preview and suggested filename reflect the complete video segments in the MP4.

**Recovery** — With **Resume after reload** enabled, interrupted VODs appear under **Download Manager → Recovery** for 24 hours after the last saved segment. Cancel or **Discard progress** clears the saved segments.

Chrome writes directly to disk. Browsers without a save picker need temporary space for the MP4. The recovery cache can take about as much space as the MP4.

## Installation

[Extension privacy policy](PRIVACY.md)

For a local Chrome or Firefox add-on, see [Development](#development). Disable the userscript before loading the add-on. You can transfer preferences using **About → Export settings** and **Import settings**.

### Userscript

1. Install a userscript manager for your browser.
2. Open [KICK Enhancer on Greasy Fork](https://greasyfork.org/en/scripts/589209-kick-enhancer).
3. Click **Install this script** and approve the installation.
4. Open or reload [KICK](https://kick.com/) and look for the **K+** button in the top-right to get started. On narrow watch and clip pages, look beside the channel name or in the chat toolbar if the channel details are collapsed.

Greasy Fork is the recommended installation method and provides automatic updates.
If you prefer to install directly from GitHub, open the
[KICK Enhancer userscript](https://raw.githubusercontent.com/sixem/kick-enhancer/main/dist/kick-enhancer.user.js)
and approve the installation when prompted, or import the code manually into your userscript manager.

## Development

```sh
pnpm install
pnpm dev
pnpm format
pnpm check
pnpm build
```

Use Node.js 24, the pnpm version in `package.json`, and `zip` and `unzip` on Linux or WSL. For a clean build, run `pnpm install --frozen-lockfile` and then `pnpm build:extensions`. The unpacked builds and store ZIPs go in `release/<version>/`.

- In Chrome, enable **Developer mode** at `chrome://extensions` and **Load unpacked** from the `chrome/` folder.
- In Firefox, open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on** and select `firefox/manifest.json`.

Reload KICK and open **K+**. Run `pnpm release` to check the project and build both add-ons, the Firefox review source ZIP and both userscript variants. It uses the current package version and publishes nothing. The standard userscript stays in `dist/kick-enhancer.user.js`.
