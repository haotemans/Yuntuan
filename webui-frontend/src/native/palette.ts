// Shared by the NSH views and the web player. Keep action fills separate from text links.
export interface PaletteTokens {
  background: string
  surface: string
  surfaceSoft: string
  border: string
  text: string
  secondary: string
  muted: string
  accent: string
  onAccent: string
  onPrimary: string
  primary: string
  primarySoft: string
  ok: string
  peak: string
  danger: string
  dangerSoft: string
}

const light: PaletteTokens = {
  background: '#f6f8f5', surface: '#ffffff', surfaceSoft: '#eff3ee', border: '#dce4dc',
  text: '#101612', secondary: '#414d45', muted: '#59685e',
  accent: '#98ed65', onAccent: '#14230d', onPrimary: '#ffffff',
  primary: '#286825', primarySoft: '#e6f8da', ok: '#10704c', peak: '#194720',
  danger: '#be333b', dangerSoft: '#ffedee',
}

const night: PaletteTokens = {
  background: '#0d120f', surface: '#161d19', surfaceSoft: '#212c24', border: '#354238',
  text: '#f2f7f0', secondary: '#cedace', muted: '#a3b3a6',
  accent: '#97e964', onAccent: '#12200c', onPrimary: '#10230d',
  primary: '#9ce778', primarySoft: '#253e24', ok: '#7ce0ac', peak: '#ccf9aa',
  danger: '#ff999e', dangerSoft: '#432529',
}

export function palette(dark: boolean): PaletteTokens {
  return dark ? night : light
}
