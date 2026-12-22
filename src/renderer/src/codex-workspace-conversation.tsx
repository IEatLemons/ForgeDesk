import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Button, Empty, Input, Select, Space, Spin, Tag, Typography } from 'antd'
import { PaperClipOutlined, SendOutlined, StopOutlined } from '@ant-design/icons'
import type { CodexWorkspaceItem, CodexWorkspacePrompt, CodexWorkspaceRoot, CodexWorkspaceThread } from '../../shared/codex-workspace'
import { getErrorMessage } from './error-messages'
import { ConversationRichText } from './codex-workspace-message'

export const codexWorkspaceStatusLabels: Record<CodexWorkspaceThread['status'], string> = {
  idle: '空闲', running: '运行中', approval: '等待审批', input: '等待输入', error: '运行异常'
}

export type CodexWorkspaceDraft = { projectId: string; name: string; roots: CodexWorkspaceRoot[] }

function PromptCard({ prompt }: { prompt: CodexWorkspacePrompt }): JSX.Element {
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [openedLink, setOpenedLink] = useState(false)

  async function submit(decision: string): Promise<void> {
    setBusy(true)
    setError('')
    try {
      await window.forgeDesk.answerCodexWorkspacePrompt({ id: prompt.id, decision, answers })
    } catch (failure) {
      setError(getErrorMessage(failure))
    } finally {
      setBusy(false)
    }
  }

  return <section className="codex-workspace-prompt" aria-label={prompt.title}>
    <Typography.Text strong>{prompt.title}</Typography.Text>
    {prompt.description ? <pre>{prompt.description}</pre> : null}
    {prompt.url ? <Button onClick={() => {
      void window.forgeDesk.openExternalUrl(prompt.url!).then(() => setOpenedLink(true)).catch(failure => setError(getErrorMessage(failure)))
    }}>打开链接</Button> : null}
    {prompt.questions.map(question => {
      const options = question.options.map(option => ({ value: option.value, label: option.description ? `${option.value} · ${option.description}` : option.value }))
      const change = (value: string) => setAnswers(current => ({ ...current, [question.id]: value }))
      const listId = `${prompt.id}-${question.id}-options`
      const inputProps = { 'aria-label': question.label, value: answers[question.id] ?? '', onChange: (event: React.ChangeEvent<HTMLInputElement>) => change(event.target.value) }
      return <label className="codex-workspace-question" key={question.id}>
        <Typography.Text>{question.label}</Typography.Text>
        {question.kind === 'boolean' || (options.length > 0 && !question.allowOther) ?
          <Select aria-label={question.label} value={answers[question.id] || undefined} onChange={change} options={question.kind === 'boolean' && !options.length ? [
            { label: '是', value: 'true' }, { label: '否', value: 'false' }
          ] : options} /> : question.secret ? <Input.Password {...inputProps} /> :
          <><Input {...inputProps} type={question.kind === 'number' ? 'number' : 'text'} list={options.length ? listId : undefined} />
            {options.length ? <datalist id={listId}>{options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</datalist> : null}</>}
      </label>
    })}
    {error ? <Alert type="error" showIcon message={error} /> : null}
    <Space wrap>{prompt.decisions.map((decision, index) => <Button
      key={decision.id} type={index === 0 ? 'primary' : 'default'} disabled={busy || Boolean(prompt.url && decision.id === 'accept' && !openedLink)}
      onClick={() => void submit(decision.id)}
    >{decision.label}</Button>)}</Space>
  </section>
}

function mergeLatest(current: CodexWorkspaceItem[], incoming: CodexWorkspaceItem[], initial: boolean): CodexWorkspaceItem[] {
  const received = new Set(incoming.map(item => item.id))
  const anchor = current.findIndex(item => received.has(item.id))
  if (anchor === -1) return !incoming.length ? current : initial ? [...incoming, ...current] : [...current, ...incoming]
  const liveById = new Map(current.map(item => [item.id, item]))
  const trailing = current.slice(anchor).filter(item => !received.has(item.id))
  const merged = [...current.slice(0, anchor), ...incoming.map(item => {
    const live = liveById.get(item.id)
    return live && live.text.startsWith(item.text) && live.text.length > item.text.length ? { ...item, text: live.text } : item
  }), ...trailing]
  return current.length === merged.length && merged.every((item, index) => {
    const previous = current[index]
    return item.id === previous.id && item.kind === previous.kind && item.label === previous.label
      && item.text === previous.text && item.detail === previous.detail && item.failed === previous.failed
  }) ? current : merged
}

type TranscriptBlock =
  | { kind: 'message'; item: CodexWorkspaceItem }
  | { kind: 'activity'; items: CodexWorkspaceItem[] }

function transcriptBlocks(items: CodexWorkspaceItem[]): TranscriptBlock[] {
  const blocks: TranscriptBlock[] = []
  for (const item of items) {
    if (item.kind === 'summary' && !item.text.trim()) continue
    if (item.kind === 'progress' && !item.text.trim()) continue
    if (item.kind === 'tool' || item.kind === 'summary') {
      const previous = blocks.at(-1)
      if (previous?.kind === 'activity') previous.items.push(item)
      else blocks.push({ kind: 'activity', items: [item] })
    } else {
      blocks.push({ kind: 'message', item })
    }
  }
  return blocks
}

function WorkspaceActivity({ items, running }: { items: CodexWorkspaceItem[]; running: boolean }): JSX.Element {
  const tools = items.filter(item => item.kind === 'tool')
  const hasFailure = tools.some(item => item.failed)
  const label = tools.length === 0 ? 'Codex 摘要' : `运行活动 · ${tools.length} 项`
  return <details className="codex-workspace-activity">
    <summary>
      {running ? `正在处理${tools.at(-1)?.label ? ` · ${tools.at(-1)?.label}` : ''}` : label}
      {hasFailure ? <span className="codex-workspace-step-failed">有操作失败</span> : null}
    </summary>
    <div className="codex-workspace-activity-steps">
      {items.map(item => {
        if (item.kind === 'summary') {
          return <div className="codex-workspace-activity-note" key={item.id}>
            {tools.length ? <Typography.Text strong>Codex 摘要</Typography.Text> : null}
            <ConversationRichText text={item.text} />
          </div>
        }
        const toolTitle = <>{item.label || '运行工具'}{item.failed ? <span className="codex-workspace-step-failed">未完成</span> : null}</>
        return item.detail || item.text
          ? <details className="codex-workspace-output" key={item.id}>
              <summary>{toolTitle}</summary>
              {item.detail ? <pre>{item.detail}</pre> : null}
              {item.text ? <pre>{item.text}</pre> : null}
            </details>
          : <div className="codex-workspace-output" key={item.id}>{toolTitle}</div>
      })}
    </div>
  </details>
}

type ConversationProps = {
  threadId: string
  summary?: CodexWorkspaceThread
  visible: boolean
  draft: CodexWorkspaceDraft | null
  onStarted: (threadId: string) => void
  onOpenNative: (threadId: string) => void
  actions?: JSX.Element
}

export function CodexWorkspaceConversation({ threadId, summary, visible, draft, onStarted, onOpenNative, actions }: ConversationProps): JSX.Element {
  const [loadedThread, setLoadedThread] = useState<CodexWorkspaceThread>()
  const [items, setItems] = useState<CodexWorkspaceItem[]>([])
  const [prompts, setPrompts] = useState<CodexWorkspacePrompt[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(Boolean(threadId))
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [historyError, setHistoryError] = useState('')
  const [runError, setRunError] = useState('')
  const [text, setText] = useState('')
  const [images, setImages] = useState<string[]>([])
  const [cwd, setCwd] = useState(draft?.roots[0]?.path ?? '')
  const [sending, setSending] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [startingTurn, setStartingTurn] = useState(false)
  const requestId = useRef('')
  const requestVersion = useRef(0)
  const historyInFlight = useRef(false)
  const savedTail = useRef<string>()
  const streamRevision = useRef(0)
  const promptVersion = useRef(0)
  const hasSavedHistory = useRef(false)
  const mounted = useRef(false)
  const scrollBox = useRef<HTMLDivElement>(null)
  const atEnd = useRef(true)
  const thread = summary ?? loadedThread
  const archived = Boolean(summary?.archived)
  const status = thread?.status
  const busy = startingTurn || (status !== undefined && ['running', 'approval', 'input'].includes(status))
  const owned = Boolean(thread?.canStop || startingTurn)
  const blocks = useMemo(() => transcriptBlocks(items), [items])

  const load = useCallback(async (cursor: string | null, initial = false, background = false): Promise<void> => {
    if (!threadId || !window.forgeDesk || (background && historyInFlight.current)) return
    historyInFlight.current = true
    const version = ++requestVersion.current
    const promptRevision = promptVersion.current
    const streamVersion = streamRevision.current
    const scroll = scrollBox.current
    const previousHeight = scroll?.scrollHeight ?? 0
    const previousTop = scroll?.scrollTop ?? 0
    if (initial) setLoading(true)
    if (cursor) {
      atEnd.current = false
      setLoadingOlder(true)
    }
    try {
      const afterItemId = background ? savedTail.current : undefined
      const history = await window.forgeDesk.getCodexWorkspaceHistory(threadId, cursor, archived, afterItemId)
      if (!mounted.current || version !== requestVersion.current || (background && (history.error || streamVersion !== streamRevision.current))) return
      const historyReplaced = afterItemId && !history.nextCursor && !history.items.some(item => item.id === afterItemId)
      setLoadedThread(previous => JSON.stringify(previous) === JSON.stringify(history.thread) ? previous : history.thread)
      if (!cursor && (history.items.length || historyReplaced)) savedTail.current = history.items.at(-1)?.id
      if (!background && !cursor && promptRevision === promptVersion.current) setPrompts(history.prompts)
      if (!history.error) {
        if (cursor || !hasSavedHistory.current || historyReplaced) setNextCursor(history.nextCursor)
        if (!cursor) hasSavedHistory.current = history.items.length > 0 || Boolean(history.nextCursor)
      }
      setItems(current => {
        if (historyReplaced) return history.items
        if (!cursor) return mergeLatest(current, history.items, initial)
        const known = new Set(current.map(item => item.id))
        return [...history.items.filter(item => !known.has(item.id)), ...current]
      })
      setHistoryError(history.error ?? '')
      if (cursor && scroll) requestAnimationFrame(() => { scroll.scrollTop = previousTop + scroll.scrollHeight - previousHeight })
    } catch (failure) {
      if (!background && mounted.current && version === requestVersion.current) setHistoryError(getErrorMessage(failure, '读取 Codex 对话失败'))
    } finally {
      if (mounted.current && version === requestVersion.current) {
        historyInFlight.current = false
        setLoading(false)
        setLoadingOlder(false)
      }
    }
  }, [archived, threadId])

  useEffect(() => {
    mounted.current = true
    if (!threadId || !window.forgeDesk) return () => { mounted.current = false }
    const unsubscribe = window.forgeDesk.onCodexWorkspaceEvent(event => {
      if (event.type === 'prompt' && event.prompt.threadId === threadId) {
        promptVersion.current += 1
        setPrompts(current => [...current.filter(prompt => prompt.id !== event.prompt.id), event.prompt])
      } else if (event.type === 'promptResolved' && event.threadId === threadId) {
        promptVersion.current += 1
        setPrompts(current => current.filter(prompt => prompt.id !== event.promptId))
      } else if (event.type === 'item' && event.threadId === threadId) {
        streamRevision.current += 1
        setItems(current => {
          const previous = current.find(item => item.id === event.item.id)
          if (!previous) return [...current, event.item]
          const updated = event.append ? { ...previous, text: previous.text + event.item.text } : event.item
          return current.map(item => item.id === updated.id ? updated : item)
        })
      } else if (event.type === 'turnFinished' && event.threadId === threadId) {
        setStartingTurn(false)
        promptVersion.current += 1
        setPrompts([])
        setRunError(event.error ?? '')
        void load(null)
      }
    })
    void load(null, true)
    return () => {
      mounted.current = false
      requestVersion.current += 1
      historyInFlight.current = false
      unsubscribe()
    }
  }, [load, threadId])

  useEffect(() => {
    if (!threadId || !visible || archived || owned) return
    // A desktop-owned turn writes shared history through a different App Server.
    const sync = () => {
      if (document.visibilityState === 'visible') void load(null, false, true)
    }
    const timer = setInterval(sync, 650)
    document.addEventListener('visibilitychange', sync)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [archived, load, owned, threadId, visible])

  useEffect(() => {
    if (summary?.canStop) setStartingTurn(false)
  }, [summary?.canStop])

  useEffect(() => {
    const scroll = scrollBox.current
    if (scroll && atEnd.current && !loadingOlder) scroll.scrollTop = scroll.scrollHeight
  }, [items, prompts, loadingOlder])

  async function send(): Promise<void> {
    if ((!text.trim() && !images.length) || sending || busy || (!threadId && (!draft || !cwd))) return
    requestId.current ||= crypto.randomUUID()
    const common = { text, images, requestId: requestId.current }
    setSending(true)
    setRunError('')
    if (threadId) setStartingTurn(true)
    atEnd.current = true
    try {
      const id = await window.forgeDesk.sendCodexWorkspaceMessage(threadId ? { ...common, threadId } : { ...common, projectId: draft!.projectId, cwd })
      if (!mounted.current) return
      setText('')
      setImages([])
      requestId.current = ''
      if (!threadId) onStarted(id)
    } catch (failure) {
      if (!mounted.current) return
      setStartingTurn(false)
      setRunError(getErrorMessage(failure, '发送 Codex 消息失败'))
    } finally {
      if (mounted.current) setSending(false)
    }
  }

  async function stop(): Promise<void> {
    setStopping(true)
    try {
      await window.forgeDesk.stopCodexWorkspaceTurn(threadId)
    } catch (failure) {
      setRunError(getErrorMessage(failure))
    } finally {
      setStopping(false)
    }
  }

  async function addImage(): Promise<void> {
    try {
      const path = await window.forgeDesk.selectImage()
      if (path) setImages(current => current.includes(path) ? current : [...current, path])
    } catch (failure) {
      setRunError(getErrorMessage(failure))
    }
  }

  if (!threadId && !draft) return <main className="codex-workspace-conversation codex-workspace-conversation-empty">
    <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="选择项目会话，或在项目中发起新会话" />
  </main>
  return <main className="codex-workspace-conversation" aria-label="Codex 会话">
    <header className="codex-workspace-conversation-header">
      <div>
        <Typography.Text strong>{draft ? `${draft.name} · 新会话` : thread?.title || 'Codex 会话'}</Typography.Text>
        <Typography.Text className="codex-workspace-path" type="secondary" title={thread?.cwd}>{thread?.cwd}</Typography.Text>
      </div>
      <Space wrap>{status && status !== 'idle' ? <Tag color={status === 'error' ? 'error' : 'processing'}>{codexWorkspaceStatusLabels[status]}</Tag> : null}
        {archived ? <Tag>已归档</Tag> : null}{actions}</Space>
    </header>
    <div className="codex-workspace-transcript" ref={scrollBox} onScroll={event => {
      const element = event.currentTarget
      atEnd.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80
    }}>
      {nextCursor && !loading ? <Button type="link" loading={loadingOlder} onClick={() => void load(nextCursor)}>加载更早的消息</Button> : null}
      {loading ? <div className="codex-workspace-loading"><Spin /></div> : null}
      {historyError ? <Alert type="error" showIcon message={historyError} action={<Button size="small" onClick={() => void load(null, true)}>重试</Button>} /> : null}
      {!loading && !historyError && !blocks.length && !busy ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无消息" /> : null}
      {blocks.map((block, index) => {
        if (block.kind === 'activity') {
          return <WorkspaceActivity key={block.items[0].id} items={block.items} running={busy && index === blocks.length - 1} />
        }
        const { item } = block
        if (item.kind === 'progress') {
          return <div key={item.id} className="codex-workspace-progress"><ConversationRichText text={item.text} /></div>
        }
        return <article key={item.id} className={`codex-workspace-message is-${item.kind}`}>
          <Typography.Text strong>{item.label || (item.kind === 'user' ? '你' : 'Codex')}</Typography.Text>
          {item.kind === 'user' ? <div className="codex-workspace-user-text">{item.text}</div> : <ConversationRichText text={item.text} />}
        </article>
      })}
      {prompts.map(prompt => <PromptCard key={prompt.id} prompt={prompt} />)}
    </div>
    {runError ? <Alert type="error" showIcon message={runError} /> : null}
    {!archived ? <footer className="codex-workspace-composer">
      {draft && draft.roots.length > 1 ? <Select value={cwd} aria-label="会话工作目录" onChange={setCwd} disabled={sending}
        options={draft.roots.map(root => ({ value: root.path, label: root.worktree ? `工作树 · ${root.path}` : root.path }))} /> : null}
      {images.length ? <Space wrap>{images.map(path => <Tag key={path} closable onClose={() => setImages(current => current.filter(image => image !== path))}>
        {path.split(/[\\/]/).at(-1)}
      </Tag>)}</Space> : null}
      <Input.TextArea
        aria-label="Codex 消息" placeholder="输入消息，Enter 发送" autoSize={{ minRows: 2, maxRows: 7 }}
        value={text} disabled={loading || busy || sending || Boolean(historyError && !thread)}
        onChange={event => { setText(event.target.value); requestId.current = '' }}
        onPressEnter={event => {
          if (event.shiftKey || event.nativeEvent.isComposing) return
          event.preventDefault()
          void send()
        }}
      />
      <Space className="codex-workspace-composer-actions">
        <Button title="添加图片" aria-label="添加图片" icon={<PaperClipOutlined />} disabled={busy || sending} onClick={() => void addImage()} />
        {busy
          ? owned ? <Button icon={<StopOutlined />} loading={stopping} disabled={!thread?.canStop} onClick={() => void stop()}>停止</Button>
            : <Button onClick={() => onOpenNative(threadId)}>在 Codex 中打开运行</Button>
          : <Button type="primary" icon={<SendOutlined />} loading={sending} disabled={loading || (!text.trim() && !images.length) || Boolean(historyError && !thread)}
              onClick={() => void send()}>发送</Button>}
      </Space>
    </footer> : null}
  </main>
}
