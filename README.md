<div align="center">
  <img width="128" src="logo.png" alt="KICK Enhancer logo" />
  <h1>KICK Enhancer</h1>
  <p>A userscript that makes KICK cleaner and puts useful viewing information back in sight.</p>
</div>

## Features

- Unhide viewer counts that **KICK** hides.
- Show stream uptime on cards, in the sidebar and in channel previews.
- Enable **Remember sidebar state** under **Visibility** to keep the sidebar expanded or collapsed across reloads.
- Remove unwanted discovery sections, including recommended channels and channels you might "like".
- Hide live gambling streams from followed channels.
- Hide auto-playing front page streams to avoid bloat and noise.
- Switch to [Classic KICK](#classic-kick) or turn off background gradients while keeping the modern layout.
- Customizable chat settings (size, spacing, weight, fonts etc.).
- Chat statistics (messages per minute, active chatters, socket latency etc.)
- Optionally keep recently deleted chat messages visible.
- A download manager for downloading clips directly _without_ watermark.

## Classic KICK

Open **K+ → Visibility** and turn on **Classic KICK** for a compact header and sidebar, classic stream badges, a square-cornered player and a black background. Turn it off to return to the modern layout.

To keep the modern layout without the glow on streams, the home page and category pages, enable **Disable background gradient** in the same panel.

## Download a clip

Use the download icon on a clip card or the KICK Enhancer button beside Kick’s download button in the clip popup. With chat collapsed, look beside **Chat**. On a standalone clip page, the button is beside **Follow**. Edit the file name if needed, then choose **Download MP4**. Your browser handles the save location. You can hide the manager while a clip is processing. Keep the tab open until the browser starts the download.

## Installation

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

Production builds are written to: `./dist/kick-enhancer.user.js`.
