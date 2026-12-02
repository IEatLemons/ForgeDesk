import { Modal, ScrollView, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { taskDateInZone } from '../../src/shared/task-workspace'
import type { MobilePerson, MobileProject, MobileProjectPatch, MobileTaskDetail, MobileTaskPatch } from '../../src/shared/mobile-access'
import { Button, Field, Picker, styles } from './ui'

export const priorityNames = { low: '低', medium: '中', high: '高' }
export type ProjectChoice = Pick<MobileProject, 'id' | 'name' | 'archived'>
export type Draft = { type: 'project'; base: MobileProject; patch: MobileProjectPatch }
  | { type: 'task'; base?: MobileTaskDetail; patch: MobileTaskPatch }

function taskDateInput(value: string | null) {
  if (!value) return ''
  if (value.length === 10) return value
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const day = taskDateInZone(value, timezone)
  const time = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  return day + ' ' + time.format(new Date(value))
}

export function taskDateLabel(value: string | null) {
  return taskDateInput(value) || '无截止日期'
}

export function parseDueInput(value: string | null): string | null | undefined {
  if (!value) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const date = new Date(value + 'T00:00:00Z')
    return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value ? value : undefined
  }
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(value)) return undefined
  const date = new Date(value.replace(' ', 'T'))
  if (!Number.isFinite(date.valueOf())) return undefined
  const iso = date.toISOString()
  return taskDateInput(iso) === value ? iso : undefined
}

export function WorkspaceEditor({ draft, update, offline, locked, busy, retry, error, projects, people, onSave, onClose, rebase }: {
  draft: Draft; update: (value: Draft) => void; offline: boolean; locked: boolean; busy: boolean;
  retry: (() => void) | null; error: string; projects: ProjectChoice[]; people: MobilePerson[];
  onSave: () => void; onClose: () => void; rebase: (() => void) | null
}) {
  const isProject = draft.type === 'project'
  const readOnly = busy || locked || offline
  const name = isProject ? draft.patch.name ?? draft.base.name : draft.patch.title ?? draft.base?.title ?? ''
  const projectFields = isProject && <>
    <Field label="负责人" maxLength={150} editable={!readOnly} value={draft.patch.owner ?? draft.base.owner}
      onChangeText={owner => update({ ...draft, patch: { ...draft.patch, owner } })} />
    <Field label="项目描述" multiline maxLength={16000} editable={!readOnly} value={draft.patch.description ?? draft.base.description}
      onChangeText={description => update({ ...draft, patch: { ...draft.patch, description } })} />
  </>
  const taskFields = !isProject && (() => {
    const owner = 'ownerId' in draft.patch ? draft.patch.ownerId : draft.base ? draft.base.ownerId : 'self'
    const due = 'dueDate' in draft.patch ? draft.patch.dueDate ?? '' : taskDateInput(draft.base?.dueDate ?? null)
    const links = draft.patch.projectIds ?? draft.base?.projectIds ?? []
    return <>
      <Picker label="负责人" items={people} selected={owner ? [owner] : []} disabled={readOnly}
        onChange={ids => update({ ...draft, patch: { ...draft.patch, ownerId: ids[0] ?? null } })} />
      <Picker label="优先级" items={Object.entries(priorityNames).map(([id, title]) => ({ id, name: title }))}
        clearable={false} selected={[draft.patch.priority ?? draft.base?.priority ?? 'medium']} disabled={readOnly}
        onChange={ids => {
          const priority = ids[0]
          if (priority === 'low' || priority === 'medium' || priority === 'high') update({ ...draft, patch: { ...draft.patch, priority } })
        }} />
      <Field label="截止时间（手机本地时间）" placeholder="YYYY-MM-DD 或 YYYY-MM-DD HH:mm" value={due} maxLength={16} editable={!readOnly}
        onChangeText={value => {
          const unchanged = value === taskDateInput(draft.base?.dueDate ?? null)
          const patch = { ...draft.patch }
          if (unchanged) delete patch.dueDate
          else patch.dueDate = value || null
          update({ ...draft, patch })
        }} />
      <Picker label="关联项目" items={projects.filter(project => !project.archived || links.includes(project.id))}
        selected={links} disabled={readOnly} multiple onChange={projectIds => update({ ...draft, patch: { ...draft.patch, projectIds } })} />
    </>
  })()

  const date = draft.type === 'task' ? draft.patch.dueDate : undefined
  const valid = name.trim() && (date === undefined || parseDueInput(date) !== undefined)
  return <Modal visible animationType="slide" onRequestClose={busy || locked ? undefined : onClose}>
    <SafeAreaView style={styles.screen}>
      <View style={styles.header}>
        <View style={styles.spread}>
          <Text style={styles.heading}>{isProject ? '编辑项目' : draft.base ? '编辑任务' : '新建任务'}</Text>
          <Button label="返回" disabled={busy || locked} onPress={onClose} />
        </View>
      </View>
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <Field label={isProject ? '项目名称' : '任务标题'} value={name} maxLength={isProject ? 150 : 300} editable={!readOnly}
          onChangeText={value => update(isProject ? { ...draft, patch: { ...draft.patch, name: value } } : { ...draft, patch: { ...draft.patch, title: value } })} />
        {projectFields}
        {taskFields}
        {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
        {offline ? <Text style={styles.muted}>等待重新连接，已保留此表单。</Text> : null}
        {rebase ? <Button label="载入最新版本并保留草稿" disabled={offline || readOnly} onPress={rebase} /> : null}
        {locked ? <Button label="重试上次保存" primary disabled={offline || busy} onPress={() => retry?.()} />
          : <Button label={busy ? '正在保存…' : '保存'} primary
            disabled={offline || busy || Boolean(rebase) || !valid || !Object.keys(draft.patch).length} onPress={onSave} />}
      </ScrollView>
    </SafeAreaView>
  </Modal>
}
