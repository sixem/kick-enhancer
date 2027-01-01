import { useState } from 'preact/hooks'
import { Button, TextField, Toggle } from '../../components/forms'
import { updateUiSetting } from '../../settings/actions'
import type { Settings } from '../../settings/settings'
import { changeChannel } from './index'
import { channelName, MAX_CHANNELS, selectedChannels } from './model'

export function AlertSettings({ settings }: { settings: Settings['ui'] }) {
  const [input, setInput] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const selected = selectedChannels(settings.alertChannels)
  const name = channelName(input)
  const supported = typeof Notification !== 'undefined' && !!navigator.locks
  async function enable() {
    setError('')
    setPending(true)
    try {
      if (
        Notification.permission === 'granted' ||
        (await Notification.requestPermission()) === 'granted'
      ) {
        await updateUiSetting('liveAlerts', true)
      } else
        setError(
          'Allow notifications for kick.com in your browser to enable alerts.',
        )
    } catch {
      setError(
        'Could not enable desktop notifications. Check site permissions.',
      )
    } finally {
      setPending(false)
    }
  }
  function add() {
    if (!name || selected.includes(name) || selected.length >= MAX_CHANNELS)
      return
    void changeChannel(name, true)
    setInput('')
  }
  return (
    <>
      <Toggle
        label="Live notifications"
        description={
          supported
            ? 'Desktop alerts while a KICK tab is open. Uses kick.com notification permission.'
            : 'Desktop alerts are unavailable in this browser.'
        }
        disabled={pending || (!supported && !settings.liveAlerts)}
        checked={settings.liveAlerts}
        onCheckedChange={(checked) => {
          if (checked) void enable()
          else {
            setError('')
            void updateUiSetting('liveAlerts', false)
          }
        }}
      />
      {error && <span role="status">{error}</span>}
      {settings.liveAlerts && (
        <>
          {supported && Notification.permission !== 'granted' && (
            <Button onClick={() => void enable()}>Allow notifications</Button>
          )}
          <Toggle
            label="Notification sound"
            description="Uses your system notification sound."
            checked={settings.alertSound}
            onCheckedChange={(value) =>
              void updateUiSetting('alertSound', value)
            }
          />
          <div style={{ display: 'grid', gap: '0.6rem' }}>
            <div style={{ display: 'flex', alignItems: 'end', gap: '0.5rem' }}>
              <TextField
                label={`Channels (${selected.length}/${MAX_CHANNELS})`}
                description="Use the bell beside a channel name or add it here."
                placeholder="Channel name"
                maxLength={65}
                value={input}
                onValueChange={setInput}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    add()
                  }
                }}
              />
              <Button
                disabled={
                  !name ||
                  selected.includes(name) ||
                  selected.length >= MAX_CHANNELS
                }
                onClick={add}
              >
                Add
              </Button>
            </div>
            <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
              {selected.map((slug) => (
                <Button
                  key={slug}
                  density="compact"
                  aria-label={`Remove ${slug}`}
                  onClick={() => void changeChannel(slug, false)}
                >
                  {slug} ×
                </Button>
              ))}
            </div>
          </div>
        </>
      )}
    </>
  )
}
