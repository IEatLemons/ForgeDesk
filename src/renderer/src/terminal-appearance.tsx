import { BgColorsOutlined, MinusOutlined, PlusOutlined } from '@ant-design/icons'
import { Button, Popover } from 'antd'
import { useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { ResolvedTheme } from './app-theme'
import {
  createTerminalAppearanceStore,
  defaultTerminalPreferences,
  resolveTerminalPalette,
  terminalFontSize,
  terminalPalettes
} from './terminal-appearance-preferences'
import './terminal-appearance.css'

const preferences = createTerminalAppearanceStore(typeof window === 'undefined' ? undefined : window)
const paletteIds = Object.keys(terminalPalettes) as Array<keyof typeof terminalPalettes>

export function useTerminalAppearance(resolvedTheme: ResolvedTheme) {
  const snapshot = useSyncExternalStore(preferences.subscribe, preferences.getSnapshot, () => defaultTerminalPreferences)
  return useMemo(() => ({
    ...snapshot,
    ...resolveTerminalPalette(snapshot.palette, resolvedTheme)
  }), [snapshot, resolvedTheme])
}

export type TerminalAppearance = ReturnType<typeof useTerminalAppearance>

export function TerminalAppearancePicker({ appearance }: { appearance: TerminalAppearance }): JSX.Element {
  const { fontSize, palette } = appearance
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const selected = useRef<HTMLInputElement>(null)
  const group = useId()

  const content = (
    <div
      role="dialog"
      aria-label="终端外观"
      className="terminal-appearance"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          setOpen(false)
          trigger.current?.focus()
        }
      }}
    >
      <div className="terminal-appearance-row">
        <strong>终端外观</strong>
        <Button size="small" type="link" onClick={() => preferences.update(defaultTerminalPreferences)}>
          恢复默认
        </Button>
      </div>
      <div role="radiogroup" aria-label="终端配色">
        <label className="terminal-appearance-option">
          <input
            type="radio"
            name={group}
            ref={palette === 'auto' ? selected : null}
            checked={palette === 'auto'}
            onChange={() => preferences.update({ palette: 'auto' })}
          />
          跟随应用
        </label>
        {paletteIds.map((id) => {
          const { name, theme } = terminalPalettes[id]
          return (
            <label key={id} className="terminal-appearance-option">
              <input
                type="radio"
                name={group}
                ref={palette === id ? selected : null}
                checked={palette === id}
                onChange={() => preferences.update({ palette: id })}
              />
              {name}
              <span className="terminal-appearance-swatches" aria-hidden="true" style={{ background: theme.background }}>
                <b style={{ color: theme.cursor }}>›_</b>
                {[theme.red, theme.yellow, theme.green, theme.cyan, theme.blue, theme.magenta].map((color) => (
                  <i key={color} style={{ background: color }} />
                ))}
              </span>
            </label>
          )
        })}
      </div>
      <div className="terminal-appearance-row">
        字号
        <Button
          aria-label="减小终端字号"
          size="small"
          icon={<MinusOutlined />}
          disabled={fontSize <= terminalFontSize.min}
          onClick={() => preferences.update({ fontSize: fontSize - 1 })}
        />
        <output aria-label="终端字号">{fontSize} px</output>
        <Button
          aria-label="增大终端字号"
          size="small"
          icon={<PlusOutlined />}
          disabled={fontSize >= terminalFontSize.max}
          onClick={() => preferences.update({ fontSize: fontSize + 1 })}
        />
      </div>
    </div>
  )

  return (
    <Popover
      content={content}
      trigger="click"
      placement="bottomRight"
      open={open}
      onOpenChange={setOpen}
      afterOpenChange={(visible) => {
        if (visible && document.activeElement === trigger.current) selected.current?.focus()
      }}
    >
      <Button
        ref={trigger}
        aria-label="终端外观"
        aria-haspopup="dialog"
        aria-expanded={open}
        title="终端外观"
        type="text"
        size="small"
        icon={<BgColorsOutlined />}
      />
    </Popover>
  )
}
