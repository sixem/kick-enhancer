import type { ComponentChildren } from 'preact'
import { useState } from 'preact/hooks'

import { Button } from '../../../components/forms'

type Props = Readonly<{
  children: ComponentChildren
  disabled?: boolean
  compact?: boolean
  onDiscard: () => void
}>

// Keep the safe action in the same position for a second click or keypress.
export function RecoveryActions({
  children,
  disabled,
  compact,
  onDiscard,
}: Props) {
  const [confirm, setConfirm] = useState(false)
  const density = compact ? 'compact' : 'default'
  return (
    <>
      {confirm ? (
        <Button
          density={density}
          disabled={disabled}
          tone="danger"
          onClick={() => {
            setConfirm(false)
            onDiscard()
          }}
        >
          Discard progress
        </Button>
      ) : (
        children
      )}
      <Button
        density={density}
        className="ke-recovery-discard"
        disabled={disabled && !confirm}
        tone={confirm ? 'default' : 'danger'}
        onClick={() => setConfirm(!confirm)}
      >
        {confirm ? 'Keep' : 'Discard'}
      </Button>
    </>
  )
}
