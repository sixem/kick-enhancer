import { onDocumentElementReady } from './dom/onDocumentElementReady'
import { trackPageActivity } from './dom/pageActivity'
import { startBackgroundGradientVisibility } from './features/backgroundGradient'
import { startClassicKick } from './features/classicKick'
import { startChatFilters } from './features/chatFilters'
import { startChatAppearance } from './features/chatAppearance'
import { startChatLeaderboardVisibility } from './features/chatLeaderboard'
import {
  initializeChatStatisticsCapture,
  startChatStatistics,
} from './features/chatStatistics'
import { startClipDownloadActions } from './features/clipDownloads'
import { startDeletedMessages } from './features/deletedMessages'
import { startFollowingRecommendationsVisibility } from './features/followingRecommendations'
import {
  initializeGamblingStreamsCapture,
  startGamblingStreamsVisibility,
} from './features/gamblingStreams'
import { startHomepageCarouselVisibility } from './features/homepageCarousel'
import { startLiveAlerts } from './features/liveAlerts'
import { startVodHistory } from './features/vodHistory'
import { startPageRendering } from './features/pageRendering'
import { startPlayerMemory } from './features/playerMemory'
import { startRecommendedChannelsVisibility } from './features/recommendedChannels'
import { startSidebarStateMemory } from './features/sidebarState'
import {
  initializeViewerCountCapture,
  startViewerEnhancements,
} from './features/viewerCounts'
import { composeDisposers, type Dispose } from './lifecycle'
import { createLogger } from './logging/logger'
import {
  getSettings,
  initializeSettings,
  observeSetting,
  updateSettings,
} from './settings/settings'
import { startTopNavButton } from './ui/App'

const log = createLogger('app')
let stopFeatures: Dispose | undefined

// Some managers inject before <html> exists. Install the page hooks as
// soon as they have a target, before settings I/O can delay capture.
onDocumentElementReady(() => {
  initializeViewerCountCapture()
  initializeGamblingStreamsCapture()
  initializeChatStatisticsCapture()
  void start()
})

async function start() {
  await initializeSettings()

  stopFeatures?.()
  stopFeatures = composeDisposers(
    trackPageActivity(document, (listener) =>
      observeSetting(
        (settings) => settings.ui.reduceBackgroundActivity,
        listener,
      ),
    ),
    startClassicKick(),
    startPageRendering(),
    startBackgroundGradientVisibility(),
    startChatAppearance(),
    startChatFilters(),
    startChatLeaderboardVisibility(),
    startChatStatistics(),
    startDeletedMessages(),
    startClipDownloadActions(),
    startViewerEnhancements(),
    startFollowingRecommendationsVisibility(),
    startGamblingStreamsVisibility(),
    startHomepageCarouselVisibility(),
    startRecommendedChannelsVisibility(),
    startSidebarStateMemory(),
    startLiveAlerts(),
    startVodHistory(),
    startPlayerMemory(
      () => getSettings().player,
      (changes) =>
        void updateSettings((settings) => ({
          ...settings,
          player: { ...settings.player, ...changes },
        })),
    ),
    startTopNavButton(),
  )

  log.info('Ready')
}
