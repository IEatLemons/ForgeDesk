import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  createTerminalAppearanceStore,
  defaultTerminalPreferences,
  resolveTerminalPalette,
  terminalAppearanceKey,
  terminalPalettes
} from './terminal-appearance-preferences.js'

function createWindow(value: string | null = null) {
  const host = new EventTarget()
  return Object.assign(host, {
    localStorage: {
      getItem(key: string) {
        assert.equal(key, terminalAppearanceKey)
        return value
      },
      setItem(key: string, next: string) {
        assert.equal(key, terminalAppearanceKey)
        value = next
      }
    },
    changeInAnotherWindow(next: string | null, key: string | null) {
      value = next
      host.dispatchEvent(Object.assign(new Event('storage'), { key }))
    }
  })
}

function contrast(a: string, b: string) {
  function luminance(hex: string) {
    const [r, g, b] = [1, 3, 5].map((index) => {
      const channel = parseInt(hex.slice(index, index + 2), 16) / 255
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const x = luminance(a)
  const y = luminance(b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

describe('terminal appearance', () => {
  it('follows the app until a palette is pinned', () => {
    assert.equal(resolveTerminalPalette('auto', 'dark').mode, 'dark')
    assert.equal(resolveTerminalPalette('auto', 'light').mode, 'light')
    assert.equal(resolveTerminalPalette('dusk', 'light'), terminalPalettes.dusk)
    assert.equal(resolveTerminalPalette('linen', 'dark'), terminalPalettes.linen)
  })

  it('keeps foreground, cursor, selected text and ANSI accents readable', () => {
    for (const { name, theme } of Object.values(terminalPalettes)) {
      assert.ok(contrast(theme.foreground, theme.background) >= 10, name)
      assert.ok(contrast(theme.cursor, theme.cursorAccent) >= 4.5, name)
      assert.ok(contrast(theme.selectionForeground, theme.selectionBackground) >= 4.5, name)
      const accents = [
        theme.red, theme.green, theme.yellow, theme.blue, theme.magenta, theme.cyan, theme.white,
        theme.brightRed, theme.brightGreen, theme.brightYellow, theme.brightBlue, theme.brightMagenta,
        theme.brightCyan, theme.brightWhite, theme.brightBlack
      ]
      for (const color of accents) {
        assert.match(color, /^#[\da-f]{6}$/)
        assert.ok(contrast(color, theme.background) >= 4.5, name + ' ' + color)
      }
    }
  })

  it('handles missing, corrupt and out-of-range settings', () => {
    assert.deepEqual(createTerminalAppearanceStore().getSnapshot(), defaultTerminalPreferences)
    for (const raw of ['{', 'null', '{"palette":"toString","fontSize":"21"}']) {
      assert.deepEqual(createTerminalAppearanceStore(createWindow(raw)).getSnapshot(), defaultTerminalPreferences)
    }
    const store = createTerminalAppearanceStore(createWindow('{"palette":"harbor","fontSize":300}'))
    assert.deepEqual(store.getSnapshot(), { palette: 'harbor', fontSize: 24 })
    store.update({ fontSize: -1 })
    assert.equal(store.getSnapshot().fontSize, 10)
  })

  it('persists partial updates and synchronizes open workspaces and windows', () => {
    const host = createWindow()
    const store = createTerminalAppearanceStore(host)
    let calls = 0
    const unsubscribe = store.subscribe(() => calls++)
    store.update({ palette: 'dusk' })
    store.update({ fontSize: 17 })
    assert.equal(calls, 2)
    assert.deepEqual(createTerminalAppearanceStore(host).getSnapshot(), { palette: 'dusk', fontSize: 17 })
    host.changeInAnotherWindow(null, 'unrelated')
    assert.equal(calls, 2)
    host.changeInAnotherWindow('{"palette":"mist","fontSize":13}', terminalAppearanceKey)
    assert.deepEqual(store.getSnapshot(), { palette: 'mist', fontSize: 13 })
    host.changeInAnotherWindow(null, null)
    assert.deepEqual(store.getSnapshot(), defaultTerminalPreferences)
    assert.equal(calls, 4)
    unsubscribe()
    host.changeInAnotherWindow('{"palette":"linen"}', terminalAppearanceKey)
    assert.deepEqual(store.getSnapshot(), defaultTerminalPreferences)
  })

  it('keeps the active appearance usable when storage is blocked', () => {
    const host = createWindow()
    Object.defineProperty(host, 'localStorage', { get() { throw new Error('blocked') } })
    const store = createTerminalAppearanceStore(host)
    store.update({ palette: 'linen', fontSize: 16 })
    assert.deepEqual(store.getSnapshot(), { palette: 'linen', fontSize: 16 })
  })
})
