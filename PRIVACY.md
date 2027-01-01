# KICK Enhancer privacy policy

This policy covers the KICK Enhancer browser extension, version 0.1.7.

## What the extension uses

KICK Enhancer runs on kick.com. It reads the current page address, page content and selected KICK API responses to show viewer counts and uptime, customize the layout, and filter streams. These responses can include channel names, account identifiers, followed channels, recommendations and stream details.

KICK Enhancer processes messages locally on KICK's chat connections (websockets.kick.com and ws-us2.pusher.com). It uses connection events, request IDs, chatroom IDs and timing to follow chat sessions and measure latency. The page script filters these messages before passing information to the extension. It excludes raw WebSocket frames, connection tokens and session credentials.

With chat statistics enabled, the extension uses message IDs, message types and sender IDs to count messages and active chatters. Statistics do not require chat text. When you enable deleted-message display, the extension also keeps recent chat text in memory and matches deletion events by message ID so you can still read deleted messages.

When you select a clip, the extension requests clip details and media from KICK. It processes the video in your browser and saves the MP4 through your browser's download feature or to a file you select. Clip details can include the clip URL, title, thumbnail and creator's username.

Optional live alerts check selected channels against recent stream data and request missing status information from KICK while a KICK tab is open. Desktop notifications use the browser’s notification permission for kick.com and show the channel name. The selected channels are saved with your settings. The last checked stream IDs and check times are stored locally to prevent duplicate alerts.

Optional chat filters compare visible messages against your keywords, muted words and mention name on your device. They can also match sender names. The filters do not save messages. Your filter preferences are included in settings exports.

## Storage and controls

Optional VOD playback history stores replay IDs, playback positions, durations and update times locally, separately from settings exports. It keeps up to 200 entries, ignores entries older than 90 days and removes expired entries when saving. Turning off Resume VODs clears the saved history. KICK page scripts may see the progress indicators displayed on replay cards.

For VOD downloads, the extension requests the public replay page, playlists and selected video segments from KICK without sending account credentials. It processes video locally and writes the MP4 to the file you choose. When direct saving is unavailable, the extension uses temporary storage on the kick.com origin and hands the completed file to the browser for download. Scripts on that origin may be able to access the temporary video. The extension schedules removal after 30 minutes and checks for leftover files older than a day on the next temporary download. Clearing KICK site data also removes these temporary files.

When **Resume after reload** is enabled, the extension also saves completed VOD segments, the replay ID, channel, title, quality, time range, progress, byte count and integrity checks in temporary storage on kick.com. Scripts on that site may be able to access this data. It does not store your chosen file name, path or file handle for recovery. It clears saved segments on completion, cancellation or **Discard progress** and checks for interrupted downloads older than 24 hours the next time you open a VOD download or the Recovery tab. Clearing KICK site data also removes recovery data.

The extension saves preferences in local extension storage, including your global player volume, playback speed, quality and theater mode. KICK tabs use a local change notification to reload preferences from storage. The notification contains no preference values. You can change them in K+ or reset them to defaults. The chat cache is limited by your settings. Turning off deleted-message display clears that cache. Chat statistics, clip jobs and diagnostic information are held in memory and cleared when the page is unloaded.

Downloaded videos and exported settings remain on your device until you delete them. Removing the extension does not delete these files.

## Data sharing and limited use

KICK Enhancer communicates with KICK and its media services for the features described above. The browser may include your existing KICK session when requesting stream information. KICK handles those requests under its own privacy policy.

The extension does not send your data to the developer or to advertising or analytics services. It does not sell user data or use it for credit or lending decisions. Its use and transfer of user data are limited to providing the features described here, consistent with the Chrome Web Store User Data Policy, including its Limited Use requirements.

## Contact

For questions, use the [KICK Enhancer issue tracker](https://github.com/sixem/kick-enhancer/issues). Issues are public. Please omit personal information, chat logs and session details.
