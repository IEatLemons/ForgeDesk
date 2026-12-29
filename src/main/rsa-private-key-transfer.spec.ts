import assert from 'node:assert/strict'
import { createPrivateKey, generateKeyPairSync } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { after, describe, it } from 'node:test'
import { exportRsaPrivateKeys, importRsaPrivateKeys } from './rsa-private-key-transfer.js'
import {
  createRsaPrivateKeyRecord,
  listRsaPrivateKeyRecords,
  migrateRsaPrivateKeyTables,
  updateRsaPrivateKeyRecord
} from './rsa-private-keys.js'

const databases: DatabaseSync[] = []

function database(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  databases.push(db)
  migrateRsaPrivateKeyTables(db)
  return db
}

after(() => databases.forEach(db => db.close()))

describe('RSA private key transfer', () => {
  const password = '迁移-test-password'
  const source = database()
  const first = createRsaPrivateKeyRecord(source, { name: '支付签名', notes: '网关测试环境', keySize: 2048 })
  const second = createRsaPrivateKeyRecord(source, { name: '服务签名', notes: '第二台设备', keySize: 3072 })
  source.exec("UPDATE rsa_private_keys SET created_at = '2025-01-01T00:00:00.000Z', updated_at = '2025-02-02T00:00:00.000Z'")

  it('moves all records with encrypted metadata and preserves local edits on re-import', async () => {
    const target = database()
    const { content, count } = await exportRsaPrivateKeys(source, { format: 'backup', password })
    assert.equal(count, 2)
    for (const value of [password, first.name, first.notes, first.privateKeyPem, 'BEGIN PRIVATE KEY']) {
      assert.ok(!content.includes(value))
    }
    assert.deepEqual(await importRsaPrivateKeys(target, { format: 'backup', content, password }), { imported: 2, skipped: 0 })
    const records = listRsaPrivateKeyRecords(target)
    for (const original of listRsaPrivateKeyRecords(source)) {
      const restored = records.find(record => record.fingerprint === original.fingerprint)
      assert.ok(restored)
      assert.notEqual(restored.id, original.id)
      assert.deepEqual(restored, { ...original, id: restored.id })
    }

    const edited = updateRsaPrivateKeyRecord(target, { id: records[0].id, name: '本地名称', notes: '保留备注' })
    assert.deepEqual(await importRsaPrivateKeys(target, { format: 'backup', content, password }), { imported: 0, skipped: 2 })
    assert.deepEqual(listRsaPrivateKeyRecords(target).find(record => record.id === edited.id), edited)
  })

  it('backs up only a selected record and rejects wrong passwords or damaged files without writes', async () => {
    const target = database()
    const { content, count } = await exportRsaPrivateKeys(source, { format: 'backup', id: second.id, password })
    assert.equal(count, 1)
    await assert.rejects(importRsaPrivateKeys(target, { format: 'backup', content, password: 'wrong-password' }))
    const altered = content.slice(0, 100) + (content[100] === 'A' ? 'B' : 'A') + content.slice(101)
    await assert.rejects(importRsaPrivateKeys(target, { format: 'backup', content: altered, password }), /备份密码错误或文件已损坏/)
    assert.deepEqual(listRsaPrivateKeyRecords(target), [])
    await importRsaPrivateKeys(target, { format: 'backup', content, password })
    assert.deepEqual(listRsaPrivateKeyRecords(target).map(record => record.fingerprint), [second.fingerprint])
  })

  it('exports a password-protected PKCS#8 PEM and imports the same private key', async () => {
    const target = database()
    const { content, count } = await exportRsaPrivateKeys(source, { format: 'pem', id: first.id, password })
    assert.equal(count, 1)
    assert.match(content, /^-----BEGIN ENCRYPTED PRIVATE KEY-----/)
    assert.ok(createPrivateKey({ key: content, passphrase: password }).equals(createPrivateKey(first.privateKeyPem)))
    await assert.rejects(importRsaPrivateKeys(target, { format: 'pem', content, name: 'PEM', password: 'wrong-password' }))
    const result = await importRsaPrivateKeys(target, { format: 'pem', content, name: 'PEM', notes: '迁移', password })
    assert.deepEqual(result, { imported: 1, skipped: 0 })
    const [record] = listRsaPrivateKeyRecords(target)
    assert.equal(record.privateKeyPem, first.privateKeyPem)
    assert.equal(record.name, 'PEM')
    assert.equal(record.notes, '迁移')
  })

  it('normalizes legacy PKCS#1 and recognizes the same key pasted as PKCS#8', async () => {
    const target = database()
    const content = createPrivateKey(first.privateKeyPem).export({ format: 'pem', type: 'pkcs1' }).toString()
    await importRsaPrivateKeys(target, { format: 'pem', content: content.replaceAll('\n', '\r\n'), name: '旧版密钥' })
    const result = await importRsaPrivateKeys(target, { format: 'pem', content: first.privateKeyPem, name: '新名称' })
    assert.deepEqual(result, { imported: 0, skipped: 1 })
    const [record] = listRsaPrivateKeyRecords(target)
    assert.equal(record.name, '旧版密钥')
    assert.equal(record.privateKeyPem, first.privateKeyPem)
    assert.equal(record.fingerprint, first.fingerprint)
  })

  it('refuses unsupported keys and malformed input without exposing content in errors', async () => {
    const target = database()
    const ec = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey
    const small = generateKeyPairSync('rsa', { modulusLength: 1024 }).privateKey
    for (const key of [ec, small]) {
      const content = key.export({ type: 'pkcs8', format: 'pem' }).toString()
      await assert.rejects(importRsaPrivateKeys(target, { format: 'pem', content, name: '无效' }))
    }
    for (const content of [first.publicKeyPem, '{"secret":"sensitive-fragment"', '-----BEGIN PRIVATE KEY-----\nsensitive-fragment']) {
      await assert.rejects(importRsaPrivateKeys(target, { format: 'pem', content, name: '无效' }), (error: Error) => {
        assert.doesNotMatch(error.message, /sensitive-fragment|BEGIN PUBLIC KEY/)
        return true
      })
    }
    assert.deepEqual(listRsaPrivateKeyRecords(target), [])
  })

  it('requires the selected import format and a name for a single PEM', async () => {
    const target = database()
    const { content } = await exportRsaPrivateKeys(source, { format: 'backup', password })
    await assert.rejects(importRsaPrivateKeys(target, { format: 'pem', content, password, name: '只有一条' }), /PEM/)
    await assert.rejects(importRsaPrivateKeys(target, { format: 'backup', content: first.privateKeyPem, password }), /备份/)
    await assert.rejects(importRsaPrivateKeys(target, { format: 'pem', content: first.privateKeyPem, name: ' ' }), /名称/)
    await assert.rejects(importRsaPrivateKeys(target, { format: 'pem', content: first.privateKeyPem + second.privateKeyPem, name: '多个' }), /单个/)
    assert.deepEqual(listRsaPrivateKeyRecords(target), [])
  })

  it('rejects unsafe or empty exports', async () => {
    for (const format of ['backup', 'pem'] as const) {
      for (const invalid of ['short', '        ']) {
        await assert.rejects(exportRsaPrivateKeys(source, { id: first.id, format, password: invalid }))
      }
      await assert.rejects(exportRsaPrivateKeys(source, { id: 'missing', format, password }))
    }
    await assert.rejects(exportRsaPrivateKeys(source, { format: 'pem', id: first.id, password: '密'.repeat(342) }), /1024/)
    await assert.rejects(exportRsaPrivateKeys(database(), { format: 'backup', password }))
    // @ts-expect-error The IPC boundary must reject a missing record ID at runtime too.
    await assert.rejects(exportRsaPrivateKeys(source, { format: 'pem', password }))
  })

  it('rolls back every imported record when SQLite fails during a batch', async () => {
    const target = database()
    target.exec(`
      CREATE TRIGGER fail_second BEFORE INSERT ON rsa_private_keys
      WHEN EXISTS (SELECT 1 FROM rsa_private_keys)
      BEGIN SELECT RAISE(ABORT, 'test insertion failure'); END;
    `)
    const { content } = await exportRsaPrivateKeys(source, { format: 'backup', password })
    await assert.rejects(importRsaPrivateKeys(target, { format: 'backup', content, password }))
    assert.deepEqual(listRsaPrivateKeyRecords(target), [])
  })
})
