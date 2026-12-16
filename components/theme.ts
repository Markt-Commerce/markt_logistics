// Design tokens, kept in step with markt_mobile/theme/tokens.ts (light) so
// the rider app and the buyer app read as one product. Light only: the app
// is pinned to light in app.config.js until a dark set exists here.

export const colors = {
  primary: '#E94C2A',
  primaryMuted: '#FDF2EF',
  // Orange as a word or an icon. #E94C2A on white is 3.8:1 -- a fine
  // button, a poor sentence -- so text uses the darker one.
  primaryText: '#B8371B',
  secondary: '#09090B',
  background: '#FFFFFF',
  surface: '#F4F4F5',
  surfaceDim: '#D4D4D8',
  border: '#E4E4E7',
  borderLight: '#F4F4F5',
  textPrimary: '#09090B',
  textSecondary: '#52525B',
  // Was #A1A1AA (2.6:1 on white). Riders read this in full sun.
  textMuted: '#6B6B75',
  bgMuted: '#F4F4F5',
  error: '#BA1A1A',
  errorBg: '#ffdad6',
  success: '#178B1F',
} as const;

// Order/run/stop status tone table -- reused everywhere a status pill
// appears. Backend status strings are mapped to a tone by the caller.
export const tones = {
  positive: { bg: '#E7F6EC', text: '#0F7B3F' },
  attention: { bg: '#FEF3E2', text: '#A15C00' },
  negative: { bg: '#FDECEC', text: '#C42B2B' },
  neutral: { bg: '#F4F4F5', text: '#52525B' },
} as const;

export type Tone = keyof typeof tones;

export const spacing = {
  xs: 4,
  base: 8,
  sm: 12,
  md: 24,
  lg: 48,
  xl: 80,
  screenX: 16,
  card: 16,
  section: 24,
} as const;

// markt_mobile collapses nearly every radius token to 8px -- one
// consistent small radius rather than a scale.
export const radius = 8;

/** The rider tab bar's full on-screen height.
 *
 * Lives here because two things need to agree on it: the bar itself, in
 * app/(delivery)/_layout.tsx, and every bottom sheet that has to leave
 * room for it -- the bar is drawn over the sheets, so without the room
 * the last row of a list sits underneath it.
 *
 * It used to be read from @react-navigation's BottomTabBarHeightContext,
 * which is exactly right and no longer importable: expo-router dropped
 * react-navigation compatibility in SDK 56 and the bundler refuses the
 * import outright. A constant is honest as long as it is the same one
 * the bar is built from, which is why the layout reads it from here
 * rather than repeating the number.
 */
export const TAB_BAR_HEIGHT = 88;

// The soft "Level 2" floating shadow, reserved for overlay/floating
// elements (bottom sheet, cards that need to lift off the page) -- the
// exact value from UI_UX_DESIGN_GUIDE.md. `boxShadow` (not the legacy
// shadow*/elevation props) is what RN 0.86's New Architecture wants.
export const shadow = {
  boxShadow: '0px 10px 30px rgba(0,0,0,0.04)',
} as const;

export const typography = {
  title: { fontSize: 20, fontWeight: '800' as const },
  subtitle: { fontSize: 18, fontWeight: '700' as const },
  body: { fontSize: 16, fontWeight: '400' as const },
  bodyBold: { fontSize: 16, fontWeight: '600' as const },
  secondary: { fontSize: 14, fontWeight: '400' as const },
  caption: { fontSize: 12, fontWeight: '500' as const },
  label: { fontSize: 11, fontWeight: '700' as const, letterSpacing: 1.5 },
} as const;
