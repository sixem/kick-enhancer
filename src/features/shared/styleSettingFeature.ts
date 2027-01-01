import { singleInstance } from '../../lifecycle'
import { observeSetting, type SettingsSelector } from '../../settings/settings'
import { applyStyleToggle } from './styleToggle'

type StyleSettingFeatureOptions = Readonly<{
  id: string
  selectEnabled: SettingsSelector<boolean>
  styles: string
}>

export function createStyleSettingFeature({
  id,
  selectEnabled,
  styles,
}: StyleSettingFeatureOptions) {
  return singleInstance(() => {
    const stopObserving = observeSetting(selectEnabled, (enabled) =>
      applyStyleToggle(id, styles, enabled),
    )
    return () => {
      stopObserving()
      applyStyleToggle(id, styles, false)
    }
  })
}
