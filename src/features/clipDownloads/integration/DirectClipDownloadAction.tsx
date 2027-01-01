import { useId } from 'preact/hooks'

import icon from '../../../assets/icon.png?inline'
import { DownloadIcon } from '../../../icons'
import { activateClipDownload, type ClipSelectionHandler } from '../clipCards'

type DirectClipDownloadActionProps = Readonly<{
  isVod?: boolean
  clipId: string
  onSelectClip: ClipSelectionHandler
}>

export function DirectClipDownloadAction({
  clipId,
  isVod = false,
  onSelectClip,
}: DirectClipDownloadActionProps) {
  const tooltipId = useId()
  const label = isVod
    ? 'Download VOD as MP4 (KICK Enhancer)'
    : 'Download clip as MP4 (KICK Enhancer)'

  return (
    <>
      <button
        aria-describedby={tooltipId}
        aria-label={label}
        className="ke-direct-clip-download-action"
        data-ke-direct-clip-download={isVod ? undefined : ''}
        data-ke-direct-vod-download={isVod ? '' : undefined}
        onClick={(event) => activateClipDownload(event, clipId, onSelectClip)}
        type="button"
      >
        <img
          alt=""
          className="ke-direct-clip-download-action__brand"
          draggable={false}
          src={icon}
        />
        <DownloadIcon class="ke-icon ke-direct-clip-download-action__icon" />
      </button>
      <span
        className="ke-direct-clip-download-tooltip"
        id={tooltipId}
        role="tooltip"
      >
        {label}
      </span>
    </>
  )
}
