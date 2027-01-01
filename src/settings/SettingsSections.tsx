import { AlertSettings } from '../features/liveAlerts/AlertSettings'
import { useMemo } from 'preact/hooks'

import {
  Button,
  SelectBox,
  TextField,
  Toggle,
  TrackBar,
} from '../components/forms'
import {
  updateUiSetting,
  updateChatSetting,
  resetChatAppearance,
  setChatFontFamily,
  setChatFontSize,
  setChatFontWeight,
  setChatMessageDividers,
  setChatMessageSpacing,
  setClassicKick,
  setDeletedMessageCacheSize,
  setDisableBackgroundGradient,
  setHideChatLeaderboard,
  setHideFollowingRecommendations,
  setHideGamblingStreams,
  setHideHomepageCarousel,
  setHideRecommendedChannels,
  setReduceBackgroundActivity,
  setRememberSidebarState,
  setShowClipDownloadButtons,
  setShowHiddenViewerCounts,
  setShowChatStatistics,
  setShowDeletedMessages,
  setShowStreamUptime,
} from './actions'
import {
  CHAT_DELETED_MESSAGE_CACHE_SIZE_MAX,
  CHAT_DELETED_MESSAGE_CACHE_SIZE_MIN,
  CHAT_DELETED_MESSAGE_CACHE_SIZE_STEP,
  CHAT_FONT_SIZE_DEFAULT,
  CHAT_FONT_SIZE_MAX,
  CHAT_FONT_SIZE_MIN,
  CHAT_FONT_WEIGHT_DEFAULT,
  CHAT_FONT_WEIGHT_MAX,
  CHAT_FONT_WEIGHT_MIN,
  CHAT_MESSAGE_SPACING_DEFAULT,
  CHAT_MESSAGE_SPACING_MAX,
  CHAT_MESSAGE_SPACING_MIN,
  normalizeChatValue,
  type ChatFontFamily,
  type Settings,
} from './settings'

export function InterfaceSettingsSection({
  settings,
}: Readonly<{ settings: Settings['ui'] }>) {
  return (
    <div className="ke-settings">
      <section className="ke-settings__group">
        <h3 className="ke-settings__title">Appearance</h3>
        <Toggle
          checked={settings.classicKick}
          description="Compact layout, square player and black background."
          label="Classic KICK"
          onCheckedChange={(enabled) => {
            void setClassicKick(enabled)
          }}
        />
        <Toggle
          checked={settings.disableBackgroundGradient}
          description="Applies to the modern layout."
          label="Disable background gradient"
          onCheckedChange={(disabled) => {
            void setDisableBackgroundGradient(disabled)
          }}
        />
        <Toggle
          checked={settings.rememberSidebarState}
          label="Remember sidebar state"
          onCheckedChange={(enabled) => {
            void setRememberSidebarState(enabled)
          }}
        />
      </section>
      <section className="ke-settings__group">
        <h3 className="ke-settings__title">Home and Following</h3>
        <Toggle
          checked={settings.hideHomepageCarousel}
          label="Hide homepage carousel"
          onCheckedChange={(hidden) => {
            void setHideHomepageCarousel(hidden)
          }}
        />
        <Toggle
          checked={settings.hideGamblingStreams}
          label="Hide followed gambling streams"
          onCheckedChange={(hidden) => {
            void setHideGamblingStreams(hidden)
          }}
        />
        <Toggle
          checked={settings.hideFollowingRecommendations}
          description="On the Following page."
          label='Hide "Channels you might like"'
          onCheckedChange={(hidden) => {
            void setHideFollowingRecommendations(hidden)
          }}
        />
        <Toggle
          checked={settings.hideRecommendedChannels}
          description="Includes similar channels in the sidebar."
          label="Hide recommended channels"
          onCheckedChange={(hidden) => {
            void setHideRecommendedChannels(hidden)
          }}
        />
      </section>
      <section className="ke-settings__group">
        <h3 className="ke-settings__title">Performance</h3>
        <Toggle
          checked={settings.optimizeRendering}
          label="Optimize page rendering"
          description="Skip offscreen thumbnails and Upcoming Streams rows while scrolling or resizing."
          onCheckedChange={(enabled) =>
            void updateUiSetting('optimizeRendering', enabled)
          }
        />
        <Toggle
          checked={settings.reduceBackgroundActivity}
          label="Reduce background activity"
          description="Pause visual updates in hidden tabs. Playback and downloads continue."
          onCheckedChange={(enabled) => {
            void setReduceBackgroundActivity(enabled)
          }}
        />
      </section>
    </div>
  )
}

export function StreamSettingsSection({
  settings,
}: Readonly<{ settings: Settings['ui'] }>) {
  return (
    <div className="ke-settings">
      <section className="ke-settings__group">
        <h3 className="ke-settings__title">Stream information</h3>
        <Toggle
          checked={settings.showHiddenViewerCounts}
          label="Show hidden viewer counts"
          onCheckedChange={(visible) => {
            void setShowHiddenViewerCounts(visible)
          }}
        />
        <Toggle
          checked={settings.showStreamUptime}
          description="On stream cards, in the sidebar and in channel previews."
          label="Show stream uptime"
          onCheckedChange={(visible) => {
            void setShowStreamUptime(visible)
          }}
        />
      </section>
      <section className="ke-settings__group">
        <h3 className="ke-settings__title">Playback</h3>
        <Toggle
          label="Resume VODs"
          description="Remember up to 200 replays for 90 days. Turning this off clears history."
          checked={settings.resumeVods}
          onCheckedChange={(v) => void updateUiSetting('resumeVods', v)}
        />
      </section>
      <section className="ke-settings__group">
        <h3 className="ke-settings__title">Notifications</h3>
        <AlertSettings settings={settings} />
      </section>
    </div>
  )
}

export function DownloadSettingsSection({
  settings,
}: Readonly<{ settings: Settings['ui'] }>) {
  return (
    <div className="ke-settings">
      <section className="ke-settings__group">
        <h3 className="ke-settings__title">Clips and VODs</h3>
        <Toggle
          checked={settings.showClipDownloadButtons}
          label="Show clip and VOD download buttons"
          onCheckedChange={(visible) => {
            void setShowClipDownloadButtons(visible)
          }}
        />
      </section>
      <section className="ke-settings__group">
        <h3 className="ke-settings__title">Download queue</h3>
        <TrackBar
          label="Simultaneous downloads"
          description="Per tab. One VOD at a time."
          min={1}
          max={3}
          step={1}
          value={settings.clipLimit}
          onValueChange={(v) => void updateUiSetting('clipLimit', v)}
        />
        <Toggle
          label="Retry interrupted clips"
          description="Up to two retries with fresh links."
          checked={settings.retryClips}
          onCheckedChange={(v) => void updateUiSetting('retryClips', v)}
        />
      </section>
    </div>
  )
}

export function ChatSettingsSection({
  open,
  hideChatLeaderboard,
  settings,
}: Readonly<{
  open: boolean
  hideChatLeaderboard: boolean
  settings: Settings['chat']
}>) {
  const kickDefaults = useMemo(() => {
    // Re-read KICK's variables whenever the modal opens.
    void open

    return {
      fontSize: readKickChatValue(
        '--chatroom-font-size',
        CHAT_FONT_SIZE_DEFAULT,
        CHAT_FONT_SIZE_MIN,
        CHAT_FONT_SIZE_MAX,
      ),
      messageSpacing: readKickChatValue(
        '--chatroom-message-spacing',
        CHAT_MESSAGE_SPACING_DEFAULT,
        CHAT_MESSAGE_SPACING_MIN,
        CHAT_MESSAGE_SPACING_MAX,
      ),
    }
  }, [open])

  return (
    <div className="ke-settings">
      <section className="ke-settings__group">
        <h3 className="ke-settings__title">Live chat</h3>
        <Toggle
          checked={hideChatLeaderboard}
          label="Hide chat leaderboard"
          onCheckedChange={(hidden) => {
            void setHideChatLeaderboard(hidden)
          }}
        />
        <Toggle
          checked={settings.showChatStatistics}
          description="Message rate, active chatters, latency and session totals."
          label="Show chat statistics"
          onCheckedChange={(visible) => {
            void setShowChatStatistics(visible)
          }}
        />
        <Toggle
          checked={settings.showDeletedMessages}
          description="Only messages received in this tab."
          label="Show deleted chat messages"
          onCheckedChange={(visible) => {
            void setShowDeletedMessages(visible)
          }}
        />
        <TrackBar
          disabled={!settings.showDeletedMessages}
          formatValue={(value) => `${value} messages`}
          label="Messages to cache"
          max={CHAT_DELETED_MESSAGE_CACHE_SIZE_MAX}
          min={CHAT_DELETED_MESSAGE_CACHE_SIZE_MIN}
          onValueChange={(value) => {
            void setDeletedMessageCacheSize(value)
          }}
          step={CHAT_DELETED_MESSAGE_CACHE_SIZE_STEP}
          value={settings.deletedMessageCacheSize}
        />
      </section>
      <details className="ke-settings__filters">
        <summary className="ke-settings__title">
          Highlights and muted words
        </summary>
        <div className="ke-settings">
          <div className="ke-settings__color-row">
            <TextField
              label="Highlight words"
              placeholder="Separate with commas"
              maxLength={512}
              value={settings.highlightWords}
              onValueChange={(v) => void updateChatSetting('highlightWords', v)}
            />
            <TextField
              label="Highlight color"
              type="color"
              value={settings.highlightColor}
              onValueChange={(v) => void updateChatSetting('highlightColor', v)}
            />
          </div>
          <div className="ke-settings__color-row">
            <TextField
              label="Highlight mentions of"
              placeholder="@username"
              maxLength={64}
              value={settings.mentionName}
              onValueChange={(v) => void updateChatSetting('mentionName', v)}
            />
            <TextField
              label="Mention color"
              type="color"
              value={settings.mentionColor}
              onValueChange={(v) => void updateChatSetting('mentionColor', v)}
            />
          </div>
          <TextField
            label="Mute words"
            placeholder="Separate with commas"
            maxLength={512}
            value={settings.muteWords}
            onValueChange={(v) => void updateChatSetting('muteWords', v)}
          />
          <Toggle
            label="Match case"
            checked={settings.matchCase}
            onCheckedChange={(v) => void updateChatSetting('matchCase', v)}
          />
          <Toggle
            label="Whole words only"
            checked={settings.wholeWords}
            onCheckedChange={(v) => void updateChatSetting('wholeWords', v)}
          />
          <Toggle
            label="Include usernames"
            checked={settings.matchAuthors}
            onCheckedChange={(v) => void updateChatSetting('matchAuthors', v)}
          />
        </div>
      </details>
      <section className="ke-settings__group">
        <h3 className="ke-settings__title">Chat appearance</h3>
        <SelectBox
          label="Chat font"
          onValueChange={(value) => {
            void setChatFontFamily(
              value === 'default' ? null : (value as ChatFontFamily),
            )
          }}
          options={CHAT_FONT_FAMILY_OPTIONS}
          value={settings.fontFamily ?? 'default'}
        />
        <TrackBar
          formatValue={(value) =>
            settings.fontWeight === null
              ? `KICK default (${value})`
              : String(value)
          }
          label="Message font weight"
          max={CHAT_FONT_WEIGHT_MAX}
          min={CHAT_FONT_WEIGHT_MIN}
          onValueChange={(value) => {
            void setChatFontWeight(value)
          }}
          step={100}
          value={settings.fontWeight ?? CHAT_FONT_WEIGHT_DEFAULT}
        />
        <TrackBar
          description="Also scales timestamps, replies and emotes."
          formatValue={(value) =>
            settings.fontSize === null
              ? `KICK default (${value}px)`
              : `${value}px`
          }
          label="Chat font size"
          max={CHAT_FONT_SIZE_MAX}
          min={CHAT_FONT_SIZE_MIN}
          onValueChange={(value) => {
            void setChatFontSize(value)
          }}
          step={1}
          value={settings.fontSize ?? kickDefaults.fontSize}
        />
        <TrackBar
          formatValue={(value) =>
            settings.messageSpacing === null
              ? `KICK default (${value}px)`
              : `${value}px`
          }
          label="Message spacing"
          max={CHAT_MESSAGE_SPACING_MAX}
          min={CHAT_MESSAGE_SPACING_MIN}
          onValueChange={(value) => {
            void setChatMessageSpacing(value)
          }}
          step={1}
          value={settings.messageSpacing ?? kickDefaults.messageSpacing}
        />
        <Toggle
          checked={settings.messageDividers}
          label="Message dividers"
          onCheckedChange={(enabled) => {
            void setChatMessageDividers(enabled)
          }}
        />
        <div className="ke-settings__actions">
          <Button
            density="compact"
            disabled={
              settings.fontFamily === null &&
              settings.fontSize === null &&
              settings.fontWeight === null &&
              !settings.messageDividers &&
              settings.messageSpacing === null
            }
            onClick={() => {
              void resetChatAppearance()
            }}
          >
            Use KICK defaults
          </Button>
        </div>
      </section>
    </div>
  )
}

const CHAT_FONT_FAMILY_OPTIONS = [
  { label: 'KICK default', value: 'default' },
  { label: 'Arial', value: 'arial' },
  { label: 'Verdana', value: 'verdana' },
  { label: 'Tahoma', value: 'tahoma' },
  { label: 'Trebuchet MS', value: 'trebuchet' },
  { label: 'Georgia', value: 'georgia' },
  { label: 'Monospace', value: 'monospace' },
] as const

function readKickChatValue(
  property: string,
  fallback: number,
  min: number,
  max: number,
) {
  const value = Number.parseFloat(
    getComputedStyle(document.documentElement).getPropertyValue(property),
  )

  return normalizeChatValue(value, min, max) ?? fallback
}
