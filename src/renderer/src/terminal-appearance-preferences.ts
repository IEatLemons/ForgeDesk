import type { ITheme } from '@xterm/xterm'
import type { ResolvedTheme } from './app-theme'

type AnsiColors = [black: string, red: string, green: string, yellow: string, blue: string, magenta: string, cyan: string, white: string]

function palette(
  name: string,
  mode: ResolvedTheme,
  background: string,
  foreground: string,
  cursor: string,
  selectionBackground: string,
  [black, red, green, yellow, blue, magenta, cyan, white]: AnsiColors,
  [brightBlack, brightRed, brightGreen, brightYellow, brightBlue, brightMagenta, brightCyan, brightWhite]: AnsiColors
) {
  const theme = {
    background, foreground, cursor, cursorAccent: background,
    // xterm reduces fully opaque selection colors to 30% opacity.
    selectionBackground: selectionBackground + 'e0',
    selectionForeground: foreground,
    selectionInactiveBackground: selectionBackground + '99',
    black, red, green, yellow, blue, magenta, cyan, white,
    brightBlack, brightRed, brightGreen, brightYellow, brightBlue, brightMagenta, brightCyan, brightWhite
  } satisfies ITheme
  return { name, mode, theme }
}

export const terminalPalettes = {
  harbor: palette(
    '夜航', 'dark', '#101924', '#dce7f4', '#71edce', '#2c4864',
    ['#192533', '#ff8088', '#64dca8', '#f2c273', '#78b5ff', '#c79af4', '#51d6e3', '#c5d3e2'],
    ['#8496ab', '#ffadb3', '#9bf5c3', '#ffe1a0', '#a8ceff', '#e3bcff', '#8df4f4', '#f5faff']
  ),
  mist: palette(
    '晨雾', 'light', '#f7faff', '#203248', '#006b6e', '#c4dbf9',
    ['#182130', '#b23247', '#08754c', '#945300', '#235ec6', '#883aa7', '#006e81', '#40546c'],
    ['#61738a', '#992139', '#005d3e', '#784208', '#1347ac', '#6a238d', '#005368', '#172d44']
  ),
  dusk: palette(
    '暮紫', 'dark', '#201b2c', '#f1e7fc', '#f0b5ff', '#543d6a',
    ['#2d253c', '#ff839a', '#a6db83', '#ffbc77', '#a5adff', '#e99df0', '#68d4cf', '#dacde5'],
    ['#9d90ac', '#ffb3c0', '#c3f2a8', '#ffdb9c', '#c6caff', '#ffc3f5', '#a1ede6', '#fff7ff']
  ),
  linen: palette(
    '暖砂', 'light', '#fcf7ed', '#382e29', '#954523', '#ead5b1',
    ['#302922', '#af3433', '#386a34', '#905007', '#285ea4', '#974477', '#096d6a', '#55483e'],
    ['#786858', '#96232c', '#21572b', '#773606', '#174884', '#773261', '#07535b', '#30201b']
  )
}

type PaletteId = keyof typeof terminalPalettes
export type TerminalPreferences = {
  palette: 'auto' | PaletteId
  fontSize: number
}

export const terminalFontSize = { min: 10, max: 24 }
export const defaultTerminalPreferences: TerminalPreferences = { palette: 'auto', fontSize: 14 }
export const terminalAppearanceKey = 'forgedesk:terminal-appearance:v1'

export function resolveTerminalPalette(id: TerminalPreferences['palette'], mode: ResolvedTheme) {
  return id === 'auto' ? (mode === 'dark' ? terminalPalettes.harbor : terminalPalettes.mist) : terminalPalettes[id]
}

function normalizePreferences(input: unknown): TerminalPreferences {
  const { palette, fontSize } = (input ?? {}) as Partial<TerminalPreferences>
  return {
    palette: typeof palette === 'string' && Object.hasOwn(terminalPalettes, palette) ? palette : 'auto',
    fontSize: typeof fontSize === 'number' && Number.isFinite(fontSize)
      ? Math.min(terminalFontSize.max, Math.max(terminalFontSize.min, Math.round(fontSize)))
      : defaultTerminalPreferences.fontSize
  }
}

type PreferenceWindow = EventTarget & { localStorage: Pick<Storage, 'getItem' | 'setItem'> }

// All mounted workspaces in one renderer share a snapshot. Storage events cover other windows.
export function createTerminalAppearanceStore(host?: PreferenceWindow) {
  const listeners = new Set<() => void>()
  let current = defaultTerminalPreferences

  function apply(next: TerminalPreferences) {
    if (current.palette === next.palette && current.fontSize === next.fontSize) return
    current = next
    listeners.forEach((listener) => listener())
  }

  function read() {
    try {
      const value = host?.localStorage.getItem(terminalAppearanceKey)
      apply(value ? normalizePreferences(JSON.parse(value)) : defaultTerminalPreferences)
    } catch {
      // Keep the last usable settings if storage is unavailable or malformed.
    }
  }

  function onStorage(event: Event) {
    const { key } = event as StorageEvent
    if (key === terminalAppearanceKey || key === null) read()
  }

  read()
  return {
    getSnapshot: () => current,
    subscribe(listener: () => void) {
      if (listeners.size === 0) {
        host?.addEventListener('storage', onStorage)
        read()
      }
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) host?.removeEventListener('storage', onStorage)
      }
    },
    update(changes: Partial<TerminalPreferences>) {
      const next = normalizePreferences({ ...current, ...changes })
      apply(next)
      try {
        host?.localStorage.setItem(terminalAppearanceKey, JSON.stringify(next))
      } catch {
        // A full or disabled storage must not prevent changes in this window.
      }
    }
  }
}
