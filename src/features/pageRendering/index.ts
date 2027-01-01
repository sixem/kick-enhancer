import { createStyleSettingFeature } from '../shared/styleSettingFeature'
import styles from './pageRendering.scss?inline'

export const startPageRendering = createStyleSettingFeature({
  id: 'kick-enhancer-page-rendering',
  selectEnabled: (settings) => settings.ui.optimizeRendering,
  styles,
})
