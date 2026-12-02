import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Platform, ScrollView, Text, View } from 'react-native'
import { CameraView, useCameraPermissions } from 'expo-camera'
import * as Crypto from 'expo-crypto'
import * as SecureStore from 'expo-secure-store'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import { mobileAccessRoutes as routes, mobileRelayOrigin } from '../../src/shared/mobile-access'
import { DeskError, deskRequest, type Credential } from './api'
import { Button, Field, styles } from './ui'
import { Workspace } from './workspace'

const credentialKey = 'forgedesk.mobile.connection.v1'
const secureOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }

function readCredential(value: string | null): Credential | null {
  if (!value) return null
  try {
    const saved = JSON.parse(value)
    if (typeof saved.relay === 'string' && /^[a-f0-9]{64}$/.test(saved.token)) {
      return { relay: mobileRelayOrigin(saved.relay), token: saved.token, pending: saved.pending === true }
    }
  } catch {
    return null
  }
  return null
}

function Pairing({ candidate, onSave, notice }: {
  candidate: Credential | null; onSave: (value: Credential | null) => Promise<void>; notice: string
}) {
  const [permission, requestPermission] = useCameraPermissions()
  const [name, setName] = useState(Platform.OS === 'ios' ? '我的 iPhone' : '我的 Android 手机')
  const [scanning, setScanning] = useState(false)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const starting = useRef(false)
  const cancelling = useRef(false)

  useEffect(() => {
    if (!candidate || working) return
    const controller = new AbortController()
    let querying = false
    async function check() {
      if (querying || controller.signal.aborted) return
      querying = true
      try {
        const result = await deskRequest<{ state: 'pending' | 'paired' }>(candidate!, routes.pairing, { signal: controller.signal })
        if (controller.signal.aborted || cancelling.current) return
        if (result.state === 'paired') await onSave({ ...candidate!, pending: false })
        else setError('')
      } catch (failure) {
        if (controller.signal.aborted) return
        setError(failure instanceof Error ? failure.message : '无法查看配对状态')
        if (failure instanceof DeskError && failure.code === 'pairing_expired') {
          await onSave(null).catch(() => setError('无法清除配对信息，请重试。'))
        }
      } finally {
        querying = false
      }
    }
    void check()
    const timer = setInterval(() => void check(), 2_000)
    return () => { clearInterval(timer); controller.abort() }
  }, [candidate, onSave, working])

  async function scan(data: string) {
    if (starting.current) return
    starting.current = true
    cancelling.current = false
    setScanning(false)
    setWorking(true)
    setError('')
    try {
      const payload: unknown = JSON.parse(data)
      if (!payload || typeof payload !== 'object' || !('v' in payload) || payload.v !== 1 ||
        !('code' in payload) || typeof payload.code !== 'string' || !/^[a-f0-9]{48}$/.test(payload.code) ||
        !('relay' in payload) || typeof payload.relay !== 'string') {
        throw new Error('请扫描 ForgeDesk 桌面端生成的配对二维码。')
      }
      const relay = mobileRelayOrigin(payload.relay)
      const bytes = await Crypto.getRandomBytesAsync(32)
      const token = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
      const tokenHash = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, token)
      const provisional = { relay, token, pending: true }
      await onSave(provisional)
      try {
        await deskRequest(provisional, routes.pair, {
          method: 'POST', body: { code: payload.code, name: name.trim(), tokenHash }
        })
      } catch (failure) {
        if (failure instanceof DeskError && failure.status > 0 && failure.status < 500) await onSave(null)
        throw failure
      }
    } catch (failure) {
      setError(failure instanceof SyntaxError ? '二维码格式无法识别。'
        : failure instanceof Error ? failure.message : '配对失败')
    } finally {
      starting.current = false
      setWorking(false)
    }
  }

  async function openCamera() {
    const result = permission?.granted ? permission : await requestPermission()
    if (!result.granted) {
      setError('请在系统设置中允许 ForgeDesk 使用相机。')
      return
    }
    setError('')
    setScanning(true)
  }

  return <SafeAreaView style={styles.screen}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
      <Text style={styles.title}>连接 ForgeDesk</Text>
      <Text style={styles.text}>在电脑打开「设置 → 手机访问」，生成配对二维码。</Text>
      {!candidate && !scanning && !working && <Field label="设备名称" maxLength={80} value={name} onChangeText={setName} />}
      {candidate ? <View style={styles.card}>
        <Text style={styles.heading}>等待电脑确认</Text>
        <Text style={styles.muted}>在电脑上核对设备名称并点「允许」。</Text>
        <Button label="取消配对" disabled={working} onPress={() => {
          cancelling.current = true
          void onSave(null).catch(() => {
            cancelling.current = false
            setError('无法取消配对')
          })
        }} />
      </View> : scanning ? <>
        <View style={styles.camera}><CameraView style={styles.fill} barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={event => void scan(event.data)} /></View>
        <Button label="关闭相机" onPress={() => setScanning(false)} />
      </> : <Button label={working ? '正在配对…' : '扫描二维码'} primary disabled={working || !name.trim()}
        onPress={() => void openCamera().catch(() => setError('无法打开相机'))} />}
      {(error || notice) ? <Text accessibilityRole="alert" style={styles.error}>{error || notice}</Text> : null}
    </ScrollView>
  </SafeAreaView>
}

export default function App() {
  const [credential, setCredential] = useState<Credential | null>()
  const [notice, setNotice] = useState('')
  const [storageFailed, setStorageFailed] = useState(false)
  const [restoreAttempt, setRestoreAttempt] = useState(0)

  useEffect(() => {
    let active = true
    void SecureStore.getItemAsync(credentialKey, secureOptions).then(value => {
      if (active) setCredential(readCredential(value))
    }).catch(() => { if (active) setStorageFailed(true) })
    return () => { active = false }
  }, [restoreAttempt])

  const secureWrite = useRef(Promise.resolve())
  const save = useCallback((value: Credential | null) => {
    const operation = secureWrite.current.then(async () => {
      if (value) await SecureStore.setItemAsync(credentialKey, JSON.stringify(value), secureOptions)
      else await SecureStore.deleteItemAsync(credentialKey, secureOptions)
      setNotice('')
      setCredential(value)
    })
    secureWrite.current = operation.catch(() => undefined)
    return operation
  }, [])

  async function disconnect(reason?: string) {
    await save(null)
    if (reason) setNotice(reason)
  }

  return <SafeAreaProvider>
    {credential === undefined ? <SafeAreaView style={[styles.screen, styles.body]}>
      {storageFailed ? <>
        <Text style={styles.error}>无法读取手机上的安全存储。</Text>
        <Button label="重试" onPress={() => { setStorageFailed(false); setRestoreAttempt(attempt => attempt + 1) }} />
      </> : <ActivityIndicator />}
    </SafeAreaView> : !credential || credential.pending
      ? <Pairing candidate={credential} onSave={save} notice={notice} />
      : <Workspace credential={credential} onDisconnect={disconnect} />}
  </SafeAreaProvider>
}
