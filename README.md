<div align="center">
  <img width="128" src="logo.png" alt="KICK Enhancer logo" />
  <h1>KICK Enhancer</h1>
  <p>KICK Enhancer makes KICK cleaner and puts useful viewing information back in sight.</p>
</div>

## Features

- Unhide viewer counts that **KICK** hides.
- Show stream uptime on cards, in the sidebar and in channel previews.
- Enable **Remember sidebar state** under **Visibility** to keep the sidebar expanded or collapsed across reloads.
- Remove unwanted discovery sections, including recommended channels and channels you might "like".
- Hide live gambling streams from followed channels.
- Hide auto-playing front page streams to avoid bloat and noise.
- Switch to **Classic KICK** or disable background gradients in the modern layout.
- Customizable chat settings (size, spacing, weight, fonts etc.).
- Chat statistics (messages per minute, active chatters, socket latency etc.)
- Optionally keep recently deleted chat messages visible.
- A download manager for downloading clips directly _without_ watermark.

## Download a clip

Use the download icon on a clip card or the KICK Enhancer button beside Kick’s download button in the clip popup. With chat collapsed, look beside **Chat**. On a standalone clip page, the button is beside **Follow**. Edit the file name if needed, then choose **Download MP4**. Your browser handles the save location. You can hide the manager while a clip is processing. Keep the tab open until the browser starts the download.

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
