import businessFont from '../../assets/fonts/app/WTLBusinessCursive-Regular.ttf?url'
import copperplateFont from '../../assets/fonts/app/Kapakana-Light.ttf?url'

export const APP_HANDS = [
  { id: 'business', name: 'Business', font: 'WTL Business Cursive', url: businessFont, pen: 0.14 },
  { id: 'copperplate', name: 'Copperplate', font: 'Kapakana Light', url: copperplateFont, pen: 0.05 },
] as const

export const APP_DRAFT_KEY = 'daily-hand:app-ductus'

export const FLAGS = [
  { key: 'retrace', label: 'Retrace', hint: 'Starts by running back over the end of the previous step' },
  { key: 'fork', label: 'Fork', hint: 'With retrace: the previous stem keeps only its own width, this step draws where they part' },
  { key: 'link', label: 'Link', hint: 'Starts on a dot and keeps the joint between them' },
  { key: 'split', label: 'Split', hint: 'Where this step runs beside an earlier one, each keeps only its own side of the ink' },
  { key: 'exact', label: 'Exact', hint: 'Use the points as drawn, without snapping them onto the letter' },
] as const

export const STEP_COLORS = ['#25476B', '#B5763A', '#4E7A45', '#8A3F6F', '#2F8F9D', '#C0392B']

export const SAMPLE_GAP = 0.035
export const DOT_TRAVEL = 0.06
export const FRAME_PAD = 0.35
export const FRAME_TOP = 1.2
export const FRAME_BOTTOM = -0.2
export const PEN_LINE = 2.4
export const GHOST_LINE = 1.6
export const DEFAULT_GLYPH_ALPHA = 0.28
export const PEN_ALPHA = 0.78
export const LIVE_ALPHA = 0.55
export const RAW_LINE = 1
