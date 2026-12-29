import { createStyleSettingFeature } from '../shared/styleSettingFeature'
import styles from './backgroundGradient.scss?inline'

export const startBackgroundGradientVisibility = createStyleSettingFeature({
  id: 'kick-enhancer-disable-background-gradient',
  selectEnabled: (settings) =>
    settings.ui.disableBackgroundGradient || settings.ui.classicKick,
  styles,
})
