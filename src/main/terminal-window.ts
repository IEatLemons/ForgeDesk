import type { BrowserWindow, IpcMain, WebContents } from 'electron'
import type { TerminalOpenRequest, TerminalWindowSelection } from '../shared/terminal-window'

type WindowEntry = {
  window: BrowserWindow
  owner: WebContents
  selection: TerminalWindowSelection
  loaded: boolean
  ready: boolean
  requests: TerminalOpenRequest[]
}

function selectionIds(value: TerminalWindowSelection | null | undefined): TerminalWindowSelection {
  const selection: TerminalWindowSelection = {}
  if (typeof value?.sessionId === 'string') selection.sessionId = value.sessionId
  if (typeof value?.projectId === 'string') selection.projectId = value.projectId
  return selection
}

// A project window owns at most one floating terminal. PTYs stay in TerminalService.
export class TerminalWindows {
  private readonly byOwner = new Map<number, WindowEntry>()
  private readonly byChild = new Map<number, WindowEntry>()

  constructor(
    private readonly create: () => BrowserWindow,
    private readonly load: (win: BrowserWindow, query: Record<string, string>) => Promise<void>
  ) {}

  hasWindow(owner: WebContents): boolean {
    return this.byOwner.has(owner.id)
  }

  isChild(win: BrowserWindow): boolean {
    return this.byChild.has(win.webContents.id)
  }

  present(owner: WebContents, request?: TerminalOpenRequest): boolean {
    const entry = this.byOwner.get(owner.id)
    if (!entry || entry.window.isDestroyed()) return false
    if (request) {
      if (entry.ready) entry.window.webContents.send('terminal-window:request', request)
      else entry.requests.push(request)
    }
    if (!entry.loaded) return true
    if (entry.window.isMinimized()) entry.window.restore()
    entry.window.show()
    entry.window.focus()
    return true
  }

  async open(owner: WebContents, selection: TerminalWindowSelection): Promise<boolean> {
    if (this.byChild.has(owner.id)) throw new Error('独立窗口不能重复拆分')
    if (this.present(owner)) return true
    selection = selectionIds(selection)
    const window = this.create()
    const entry: WindowEntry = { owner, window, selection, loaded: false, ready: false, requests: [] }
    const ownerId = owner.id
    const childId = window.webContents.id
    this.byOwner.set(ownerId, entry)
    this.byChild.set(childId, entry)

    const destroy = () => { if (!window.isDestroyed()) window.destroy() }
    owner.once('destroyed', destroy)
    window.webContents.once('render-process-gone', destroy)
    window.on('closed', () => {
      owner.removeListener('destroyed', destroy)
      this.byOwner.delete(ownerId)
      this.byChild.delete(childId)
      if (!owner.isDestroyed()) owner.send('terminal-window:docked', entry.selection)
    })
    // Only opaque selection IDs go into the URL. Never put commands or credentials there.
    const query: Record<string, string> = { terminalWindow: '1' }
    if (selection.sessionId) query.sessionId = selection.sessionId
    if (selection.projectId) query.terminalProject = selection.projectId
    try {
      await this.load(window, query)
      if (window.isDestroyed()) return false
      entry.loaded = true
      return this.present(owner)
    } catch (error) {
      destroy()
      throw error
    }
  }

  register(ipc: IpcMain): void {
    ipc.handle('terminal-window:open', ({ sender }, selection: TerminalWindowSelection) => this.open(sender, selection))
    ipc.handle('terminal-window:present', ({ sender }, request?: TerminalOpenRequest) => this.present(sender, request))
    ipc.handle('terminal-window:detached', ({ sender }) => this.hasWindow(sender))
    ipc.on('terminal-window:ready', ({ sender }) => {
      const entry = this.byChild.get(sender.id)
      if (!entry) return
      entry.ready = true
      for (const request of entry.requests.splice(0)) sender.send('terminal-window:request', request)
    })
    ipc.on('terminal-window:selection', ({ sender }, selection: TerminalWindowSelection) => {
      const entry = this.byChild.get(sender.id)
      if (entry) entry.selection = selectionIds(selection)
    })
  }
}
