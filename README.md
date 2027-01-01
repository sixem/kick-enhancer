<div align="center">
  <img width="128" src="logo.png" alt="KICK Enhancer logo" />
  <h1>KICK Enhancer</h1>
  <p>Player preferences, chat tools and MP4 downloads for KICK.</p>
</div>

## Features

- Show hidden viewer counts, stream uptime and chat statistics.
- Enable **Classic KICK** or disable background gradients.
- Hide recommendations, gambling streams, the homepage carousel and chat leaderboard.
- Remember player and sidebar settings across tabs.
- Get live notifications and resume unfinished VODs.
- Customize chat, highlight keywords and mentions, mute words and show deleted messages.
- Queue watermark-free clips and full or partial VODs for download.
- Resume interrupted VOD downloads.
- Reduce background activity and improve scrolling and resizing.

## Installation

With a userscript manager installed, get KICK Enhancer from [Greasy Fork](https://greasyfork.org/en/scripts/589209-kick-enhancer) or [GitHub](https://raw.githubusercontent.com/sixem/kick-enhancer/main/dist/kick-enhancer.user.js). Open **K+** on [KICK](https://kick.com/) to customize it.

## Development

Use Node.js 24 and pnpm.

```sh
pnpm install
pnpm dev
pnpm format
pnpm check
pnpm build
```

Run `pnpm build:extensions` for Chrome and Firefox builds in `release/<version>/`.

[Privacy policy](PRIVACY.md)
