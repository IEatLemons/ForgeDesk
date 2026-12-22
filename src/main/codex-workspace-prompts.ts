import { randomUUID } from 'node:crypto'
import type { CodexWorkspacePrompt, CodexWorkspacePromptAnswer, CodexWorkspaceQuestion } from '../shared/codex-workspace.js'
import type { CodexAppServerRequest } from './codex-app-server.js'
import { asArray, asRecord, asString } from './codex-workspace-catalog.js'

export type PendingCodexWorkspacePrompt = {
  requestId: CodexAppServerRequest['id']
  prompt: CodexWorkspacePrompt
  answer: (input: CodexWorkspacePromptAnswer) => unknown
}

function answeredValue(question: CodexWorkspaceQuestion, answers: Record<string, string>): string {
  const value = asString(answers[question.id])
  if (question.required && !value.trim()) throw new Error('请填写所需的回答')
  if (value && question.options.length && !question.allowOther && !question.options.some(option => option.value === value)) {
    throw new Error('请选择请求提供的选项')
  }
  return value
}

function elicitationQuestions(schema: unknown): CodexWorkspaceQuestion[] | null {
  const raw = asRecord(schema)
  const required = new Set(asArray(raw.required).map(asString))
  return Object.entries(asRecord(raw.properties)).reduce<CodexWorkspaceQuestion[] | null>((questions, [id, value]) => {
    if (!questions || ['__proto__', 'constructor', 'prototype'].includes(id)) return null
    const field = asRecord(value)
    if (!['string', 'integer', 'number', 'boolean'].includes(String(field.type))) return null
    const kind = field.type === 'boolean' ? 'boolean' : field.type === 'integer' || field.type === 'number' ? 'number' : 'text'
    const options = asArray(field.enum).filter(value => ['string', 'boolean', 'number'].includes(typeof value))
    return [...questions, {
      id, label: asString(field.title) || asString(field.description) || id, kind,
      options: options.map(option => ({ value: String(option), description: '' })),
      allowOther: options.length === 0, secret: false, required: required.has(id)
    }]
  }, [])
}

function schemaAnswer(schema: unknown, question: CodexWorkspaceQuestion, value: string): unknown {
  const field = asRecord(asRecord(asRecord(schema).properties)[question.id])
  if (question.kind === 'number') {
    const number = Number(value)
    if (!Number.isFinite(number) || (field.type === 'integer' && !Number.isInteger(number))
      || (typeof field.minimum === 'number' && number < field.minimum)
      || (typeof field.maximum === 'number' && number > field.maximum)) throw new Error('请输入请求范围内的数字')
    return number
  }
  if (question.kind === 'boolean') {
    if (value !== 'true' && value !== 'false') throw new Error('请选择“是”或“否”')
    return value === 'true'
  }
  if ((typeof field.minLength === 'number' && value.length < field.minLength)
    || (typeof field.maxLength === 'number' && value.length > field.maxLength)) throw new Error('回答长度不符合请求')
  return value
}

const decisionLabels = new Map([
  ['accept', '允许本次'], ['acceptForSession', '本次会话允许'], ['decline', '拒绝'], ['cancel', '取消'],
  ['acceptWithExecpolicyAmendment', '允许并保存命令规则'], ['applyNetworkPolicyAmendment', '应用网络规则']
])

export function prepareCodexWorkspacePrompt(request: CodexAppServerRequest): PendingCodexWorkspacePrompt | null {
  const params = asRecord(request.params)
  const threadId = asString(params.threadId)
  if (!threadId) return null
  const prompt: CodexWorkspacePrompt = {
    id: randomUUID(),
    threadId,
    title: '',
    description: asString(params.reason),
    decisions: [],
    questions: []
  }
  const pending = (answer: PendingCodexWorkspacePrompt['answer']): PendingCodexWorkspacePrompt => ({
    requestId: request.id,
    prompt,
    answer(input) {
      if (!prompt.decisions.some(decision => decision.id === input.decision)) throw new Error('审批选项已失效')
      return answer(input)
    }
  })

  switch (request.method) {
    case 'item/commandExecution/requestApproval':
    case 'item/fileChange/requestApproval': {
      const command = request.method === 'item/commandExecution/requestApproval'
      prompt.title = command ? '批准命令执行' : '批准文件修改'
      const available = asArray(params.availableDecisions)
      const choices = available.length ? available : ['accept', 'decline', 'cancel']
      const decisions = new Map<string, unknown>()
      for (const [index, choice] of choices.entries()) {
        const type = typeof choice === 'string' ? choice : Object.keys(asRecord(choice))[0]
        const label = decisionLabels.get(type)
        if (!label) continue
        const id = String(index)
        decisions.set(id, choice)
        prompt.decisions.push({ id, label })
      }
      if (!prompt.decisions.length) return null
      prompt.description = [prompt.description, asString(params.command), asString(params.cwd), asString(params.grantRoot),
        params.networkApprovalContext ? JSON.stringify(params.networkApprovalContext) : '',
        params.additionalPermissions ? JSON.stringify(params.additionalPermissions) : '',
        ...choices.filter(choice => typeof choice === 'object').map(choice => JSON.stringify(choice, null, 2))].filter(Boolean).join('\n')
      return pending(input => ({ decision: decisions.get(input.decision) }))
    }
    case 'item/permissions/requestApproval': {
      const permissions = asRecord(params.permissions)
      prompt.title = '批准额外权限'
      prompt.description = [prompt.description, asString(params.cwd), JSON.stringify(permissions, null, 2)].filter(Boolean).join('\n')
      prompt.decisions = [{ id: 'accept', label: '在本轮允许' }, { id: 'decline', label: '拒绝' }]
      return pending(input => ({ permissions: input.decision === 'accept' ? permissions : {}, scope: 'turn' }))
    }
    case 'item/tool/requestUserInput': {
      prompt.title = 'Codex 请求输入'
      prompt.questions = asArray(params.questions).map<CodexWorkspaceQuestion>(raw => {
        const question = asRecord(raw)
        const options = asArray(question.options).map(raw => {
          const option = asRecord(raw)
          return { value: asString(option.label), description: asString(option.description) }
        }).filter(option => option.value)
        return {
          id: asString(question.id),
          label: [asString(question.header), asString(question.question)].filter(Boolean).join(' · '),
          options,
          kind: 'text',
          allowOther: question.isOther === true || options.length === 0,
          secret: question.isSecret === true,
          required: true
        }
      }).filter(question => question.id)
      prompt.decisions = [{ id: 'submit', label: '提交' }, { id: 'cancel', label: '跳过' }]
      return pending(input => ({
        answers: input.decision === 'submit'
          ? Object.fromEntries(prompt.questions.map(question => [question.id, { answers: [answeredValue(question, input.answers)] }]))
          : {}
      }))
    }
    case 'mcpServer/elicitation/request': {
      prompt.title = `${asString(params.serverName) || 'MCP'} 请求输入`
      prompt.description = asString(params.message) || asString(params.description)
      if (params.mode === 'url') {
        try {
          const url = new URL(asString(params.url))
          if (['https:', 'http:'].includes(url.protocol)) prompt.url = url.href
        } catch { /* A malformed URL cannot be opened. */ }
      }
      const questions = ['form', 'openai/form', 'openaiForm'].includes(String(params.mode))
        ? elicitationQuestions(params.requestedSchema)
        : null
      prompt.questions = questions ?? []
      if (questions || prompt.url) prompt.decisions.push({ id: 'accept', label: prompt.url ? '已打开链接' : '提交' })
      prompt.decisions.push({ id: 'decline', label: '拒绝' }, { id: 'cancel', label: '取消' })
      return pending(input => ({
        action: input.decision,
        content: input.decision === 'accept' && questions ? Object.fromEntries(questions.flatMap(question => {
          const value = answeredValue(question, input.answers)
          return value === '' ? [] : [[question.id, schemaAnswer(params.requestedSchema, question, value)]]
        })) : null,
        _meta: null
      }))
    }
    default:
      return null
  }
}
