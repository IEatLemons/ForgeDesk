import { useRef, useState } from 'react'
import { Alert, Button, Form, Input, Modal, Segmented, Space, Typography } from 'antd'
import { FolderOpenOutlined } from '@ant-design/icons'
import { maxRsaTransferBytes, minRsaExportPasswordLength } from '../../shared/rsa-private-key-transfer'
import { message } from './app-message'
import { getErrorMessage } from './error-messages'

export type RsaTransferAction =
  | { type: 'import' }
  | { type: 'export'; record?: { id: string; name: string } }

type TransferForm = {
  password?: string
  confirmPassword?: string
  content?: string
  name?: string
  notes?: string
}

type ImportSource = 'backup' | 'pem' | 'paste'

export function RsaPrivateKeyTransferModal({ action, count, onClose, onImported }: {
  action: RsaTransferAction
  count: number
  onClose: () => void
  onImported: () => Promise<void>
}): JSX.Element {
  const [form] = Form.useForm<TransferForm>()
  const [busy, setBusy] = useState(false)
  const [source, setSource] = useState<ImportSource>('backup')
  const [format, setFormat] = useState<'backup' | 'pem'>('backup')
  const [file, setFile] = useState<File>()
  const fileInput = useRef<HTMLInputElement>(null)
  const importing = action.type === 'import'
  const record = action.type === 'export' ? action.record : undefined
  const backup = source === 'backup'

  async function submit(values: TransferForm): Promise<void> {
    if (busy || !window.forgeDesk) return
    setBusy(true)
    try {
      const password = values.password ?? ''
      if (importing) {
        const content = file ? await file.text() : values.content ?? ''
        const { imported, skipped } = await window.forgeDesk.importRsaPrivateKeys(
          backup
            ? { format: 'backup', content, password }
            : { format: 'pem', content, password, name: values.name ?? '', notes: values.notes }
        )
        await onImported()
        if (!imported) message.info(`${skipped} 条私钥已存在，已保留本机记录`)
        else message.success(`已导入 ${imported} 条 RSA 私钥${skipped ? `，跳过 ${skipped} 条重复记录` : ''}`)
      } else {
        const result = await window.forgeDesk.exportRsaPrivateKeys(
          record && format === 'pem'
            ? { format, password, id: record.id }
            : { format: 'backup', password, id: record?.id }
        )
        if (!result) return
        message.success(`已加密导出 ${result.count} 条 RSA 私钥`)
      }
      onClose()
    } catch (error) {
      message.error(getErrorMessage(error, importing ? '导入 RSA 私钥失败' : '导出 RSA 私钥失败'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      title={importing ? '导入 RSA 私钥' : '导出 RSA 私钥'}
      okText={importing ? '导入' : '加密导出'}
      cancelText="取消"
      okButtonProps={{ disabled: importing && source !== 'paste' && !file }}
      confirmLoading={busy}
      closable={!busy}
      maskClosable={!busy}
      onOk={() => form.submit()}
      onCancel={() => { if (!busy) onClose() }}
    >
      <Form form={form} layout="vertical" disabled={busy} onFinish={submit} className="rsa-generation-modal-form" preserve={false}>
        {importing ? (
          <>
            <Segmented<ImportSource>
              block
              value={source}
              options={[
                { label: 'ForgeDesk 备份', value: 'backup' },
                { label: 'PEM 文件', value: 'pem' },
                { label: '粘贴 PEM', value: 'paste' }
              ]}
              onChange={next => {
                setSource(next)
                setFile(undefined)
                form.resetFields()
              }}
            />
            {source === 'paste' ? (
              <Form.Item name="content" label="RSA 私钥" rules={[{ required: true, whitespace: true, message: '请粘贴完整私钥' }]}>
                <Input.TextArea rows={4} spellCheck={false} autoComplete="off" placeholder="粘贴完整 PEM，包含 BEGIN 和 END 行" />
              </Form.Item>
            ) : (
              <div>
                <input
                  key={source}
                  ref={fileInput}
                  type="file"
                  style={{ display: 'none' }}
                  accept={backup ? '.fdrsa' : '.pem,.key,.txt'}
                  onChange={event => {
                    const selected = event.target.files?.[0]
                    event.target.value = ''
                    if (!selected) return
                    if (selected.size > maxRsaTransferBytes) {
                      setFile(undefined)
                      message.error('RSA 私钥文件不能超过 16 MB')
                      return
                    }
                    setFile(selected)
                    if (!backup) form.setFieldValue('name', selected.name.replace(/\.[^.]+$/, ''))
                  }}
                />
                <Space wrap>
                  <Button icon={<FolderOpenOutlined />} onClick={() => fileInput.current?.click()}>
                    {backup ? '选择 .fdrsa 备份' : '选择 PEM 文件'}
                  </Button>
                  {file && <Typography.Text ellipsis={{ tooltip: file.name }} style={{ maxWidth: 270 }}>{file.name}</Typography.Text>}
                </Space>
              </div>
            )}
            {!backup && (
              <>
                <Form.Item name="name" label="名称" rules={[{ required: true, whitespace: true, message: '请输入记录名称' }]}>
                  <Input placeholder="例如：支付回调签名私钥" />
                </Form.Item>
                <Form.Item name="notes" label="备注">
                  <Input.TextArea rows={2} placeholder="用途、环境、轮换说明" />
                </Form.Item>
              </>
            )}
            <Form.Item
              name="password"
              label={backup ? '备份密码' : '私钥密码'}
              rules={backup ? [{ required: true, message: '请输入备份密码' }] : []}
            >
              <Input.Password autoComplete="off" placeholder={backup ? '输入导出时设置的密码' : '未加密的 PEM 请留空'} />
            </Form.Item>
            <Typography.Text type="secondary">
              {backup ? '恢复私钥、名称、备注和时间。' : '支持 2048、3072 或 4096 位 RSA 私钥（PKCS#1 / PKCS#8）。'}
              相同指纹的记录会自动跳过。
            </Typography.Text>
          </>
        ) : (
          <>
            <Typography.Text strong ellipsis={{ tooltip: record?.name }}>{record ? record.name : `全部 ${count} 条私钥`}</Typography.Text>
            {record && (
              <Segmented<'backup' | 'pem'>
                block
                value={format}
                options={[{ label: 'ForgeDesk 备份', value: 'backup' }, { label: '加密 PEM', value: 'pem' }]}
                onChange={setFormat}
              />
            )}
            <Alert
              showIcon
              type="info"
              message={format === 'backup' ? '加密备份包含私钥、名称、备注和时间。' : '加密的 PKCS#8 文件只包含这条私钥。'}
              description="请单独保管密码，忘记密码将无法导入此文件。"
            />
            <Form.Item
              name="password"
              label="导出密码"
              rules={[{
                required: true, min: minRsaExportPasswordLength, transform: (value: string) => value?.trim(),
                message: `请设置至少 ${minRsaExportPasswordLength} 个字符的密码`
              }]}
            >
              <Input.Password autoComplete="new-password" placeholder={`至少 ${minRsaExportPasswordLength} 个字符`} />
            </Form.Item>
            <Form.Item
              name="confirmPassword"
              label="确认密码"
              dependencies={['password']}
              rules={[{ required: true, message: '请再次输入密码' }, ({ getFieldValue }) => ({
                validator: (_, value) => value === getFieldValue('password') ? Promise.resolve() : Promise.reject(new Error('两次输入的密码不一致'))
              })]}
            >
              <Input.Password autoComplete="new-password" />
            </Form.Item>
          </>
        )}
      </Form>
    </Modal>
  )
}
