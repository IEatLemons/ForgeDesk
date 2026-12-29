import { createCipheriv, createDecipheriv, createPrivateKey, randomBytes, scrypt } from 'node:crypto'
import {
  maxRsaTransferBytes,
  minRsaExportPasswordLength,
  type RsaPrivateKeyExportInput,
  type RsaPrivateKeyImportInput,
  type RsaPrivateKeyImportResult
} from '../shared/rsa-private-key-transfer.js'
import {
  createRsaPrivateKeyFingerprint,
  getRsaPrivateKeyRecord,
  insertRsaPrivateKeyRecord,
  listRsaPrivateKeyRecords,
  normalizeKeySize,
  type RsaPrivateKeyDatabase,
  type RsaPrivateKeyRecord
} from './rsa-private-keys.js'

type BackupEntry = Pick<RsaPrivateKeyRecord, 'name' | 'notes' | 'privateKeyPem' | 'createdAt' | 'updatedAt'>

// v1 is the authenticated prefix followed by base64(salt[16] | IV[12] | tag[16] | ciphertext).
const backupPrefix = 'ForgeDesk-RSA-v1:'
const backupError = '备份密码错误或文件已损坏'
const sizeError = 'RSA 私钥文件不能超过 16 MB'

function deriveBackupKey(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 32, { N: 65536, r: 8, p: 2, maxmem: 96 * 1024 * 1024 }, (error, key) => {
      if (error) reject(error)
      else resolve(key)
    })
  })
}

async function encryptBackup(records: RsaPrivateKeyRecord[], password: string): Promise<string> {
  const entries = records.map(({ name, notes, privateKeyPem, createdAt, updatedAt }) => ({
    name, notes, privateKeyPem, createdAt, updatedAt
  }))
  const salt = randomBytes(16)
  const iv = randomBytes(12)
  const key = await deriveBackupKey(password, salt)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(Buffer.from(backupPrefix))
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(entries), 'utf8'), cipher.final()])
  const encoded = Buffer.concat([salt, iv, cipher.getAuthTag(), ciphertext]).toString('base64')
  return backupPrefix + encoded + '\n'
}

async function decryptBackup(content: string, password: string): Promise<BackupEntry[]> {
  if (!content.startsWith(backupPrefix)) throw new Error('请选择支持的 ForgeDesk RSA 备份文件（.fdrsa）')
  if (!password) throw new Error('请输入备份密码')
  const encoded = content.slice(backupPrefix.length)
  const bytes = Buffer.from(encoded, 'base64')
  if (bytes.length <= 44 || bytes.toString('base64') !== encoded) throw new Error(backupError)

  const key = await deriveBackupKey(password, bytes.subarray(0, 16))
  let entries: unknown
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(16, 28))
    decipher.setAAD(Buffer.from(backupPrefix))
    decipher.setAuthTag(bytes.subarray(28, 44))
    const plaintext = Buffer.concat([decipher.update(bytes.subarray(44)), decipher.final()])
    entries = JSON.parse(plaintext.toString('utf8'))
  } catch {
    // Parser and crypto errors must never expose key fragments over IPC.
    throw new Error(backupError)
  }

  if (!Array.isArray(entries) || !entries.length || !entries.every(isBackupEntry)) {
    throw new Error('RSA 私钥备份内容无效')
  }
  return entries
}

function isBackupEntry(entry: unknown): entry is BackupEntry {
  if (!entry || typeof entry !== 'object') return false
  const value = entry as Partial<BackupEntry>
  return typeof value.name === 'string' && Boolean(value.name.trim()) &&
    typeof value.notes === 'string' && typeof value.privateKeyPem === 'string' &&
    typeof value.createdAt === 'string' && Number.isFinite(Date.parse(value.createdAt)) &&
    typeof value.updatedAt === 'string' && Number.isFinite(Date.parse(value.updatedAt))
}

export async function exportRsaPrivateKeys(
  db: RsaPrivateKeyDatabase,
  input: RsaPrivateKeyExportInput
): Promise<{ content: string; count: number }> {
  const { password, format, id } = input
  if (typeof password !== 'string' || password.trim().length < minRsaExportPasswordLength) {
    throw new Error(`导出密码至少需要 ${minRsaExportPasswordLength} 个字符`)
  }
  if (format !== 'backup' && format !== 'pem') throw new Error('不支持的导出格式')
  const record = id && getRsaPrivateKeyRecord(db, id)
  if (id !== undefined && !record) throw new Error('RSA 私钥记录不存在')
  if (format === 'pem') {
    if (!record) throw new Error('请选择要导出的 RSA 私钥')
    // Longer passphrases can be exported but cannot be read back by the PEM decoder.
    if (Buffer.byteLength(password) > 1024) throw new Error('PEM 密码不能超过 1024 字节')
    const pem = createPrivateKey(record.privateKeyPem).export({
      format: 'pem', type: 'pkcs8', cipher: 'aes-256-cbc', passphrase: password
    })
    return { content: pem.toString(), count: 1 }
  }

  const records = record ? [record] : listRsaPrivateKeyRecords(db)
  if (!records.length) throw new Error('没有可导出的 RSA 私钥')
  const content = await encryptBackup(records, password)
  if (Buffer.byteLength(content) > maxRsaTransferBytes) throw new Error(sizeError)
  return { content, count: records.length }
}

function parsePrivateKey(content: string, password?: string) {
  const pem = content.trim()
  if (pem.startsWith('-----BEGIN OPENSSH PRIVATE KEY-----')) {
    throw new Error('不支持 OpenSSH 私钥，请使用 PKCS#1 或 PKCS#8 格式的 RSA 私钥')
  }
  if (!/^-----BEGIN ((?:RSA |ENCRYPTED )?PRIVATE KEY)-----[\s\S]+-----END \1-----$/.test(pem) ||
      pem.indexOf('-----BEGIN ', 1) !== -1) {
    throw new Error('请提供单个 RSA 私钥 PEM，迁移备份请切换到「ForgeDesk 备份」')
  }
  let key
  try {
    key = createPrivateKey({ key: pem, format: 'pem', passphrase: password })
  } catch {
    throw new Error('无法读取私钥，请检查 PEM 内容和密码')
  }
  if (key.asymmetricKeyType !== 'rsa') throw new Error('仅支持 RSA 私钥')
  const keySize = normalizeKeySize(key.asymmetricKeyDetails?.modulusLength ?? 0)
  const privateKeyPem = key.export({ format: 'pem', type: 'pkcs8' }).toString()
  return { keySize, privateKeyPem, fingerprint: createRsaPrivateKeyFingerprint(privateKeyPem) }
}

export async function importRsaPrivateKeys(
  db: RsaPrivateKeyDatabase,
  input: RsaPrivateKeyImportInput
): Promise<RsaPrivateKeyImportResult> {
  if (typeof input.content !== 'string' || !input.content.trim()) throw new Error('请选择备份文件或输入私钥')
  if (Buffer.byteLength(input.content) > maxRsaTransferBytes) throw new Error(sizeError)
  const content = input.content.trim()
  const records = []
  if (input.format === 'backup') {
    const entries = await decryptBackup(content, input.password)
    for (const entry of entries) {
      records.push({ ...entry, ...parsePrivateKey(entry.privateKeyPem) })
    }
  } else if (input.format === 'pem') {
    const name = input.name?.trim()
    if (!name) throw new Error('请输入记录名称')
    const now = new Date().toISOString()
    records.push({
      name,
      notes: input.notes?.trim() ?? '',
      createdAt: now,
      updatedAt: now,
      ...parsePrivateKey(content, input.password)
    })
  } else {
    throw new Error('不支持的导入格式')
  }

  let imported = 0
  db.exec('SAVEPOINT rsa_import')
  try {
    const rows = db.prepare('SELECT fingerprint FROM rsa_private_keys').all() as { fingerprint: string }[]
    const seen = new Set(rows.map(row => row.fingerprint))
    for (const record of records) {
      if (seen.has(record.fingerprint)) continue
      insertRsaPrivateKeyRecord(db, record)
      seen.add(record.fingerprint)
      imported++
    }
    db.exec('RELEASE rsa_import')
  } catch (error) {
    db.exec('ROLLBACK TO rsa_import; RELEASE rsa_import')
    throw error
  }
  return { imported, skipped: records.length - imported }
}
