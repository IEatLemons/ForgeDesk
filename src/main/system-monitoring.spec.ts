import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  collectSystemMonitorSnapshot,
  normalizeClashControllerUrl,
  normalizeDiskVolumesForDisplay,
  parseMacOsMemoryInfo,
  parseClashConfig,
  parseDfOutput,
  readDiskVolumes,
  parseNetstatRouteOutput,
  parseRouteOutput,
  parseScutilProxyOutput,
  resolveSystemMonitorStatus,
  type ExecFileRunner,
  type SystemMonitorAppContext
} from './system-monitoring.js'

const appContext: SystemMonitorAppContext = {
  appPath: '/Applications/ForgeDesk.app',
  isDevelopmentBuild: false,
  isDevServer: false,
  isPackaged: true,
  projectRoot: '/Users/stone/Dev/ForgeDesk',
  version: '1.0.8'
}

describe('system monitoring', () => {
  it('keeps small and network mounts with spaces when browsing all volumes', async () => {
    const output = `Filesystem 1024-blocks Used Available Capacity Mounted on
/dev/disk9s1 524288 1024 523264 1% /Volumes/USB Drive
server:/Team Files 2048000 1024000 1024000 50% /Volumes/Team Files
`
    const result = await readDiskVolumes({ includeAll: true, currentPlatform: 'darwin', execFileRunner: (_file, _args, callback) => { callback(null, output, '') } })
    assert.deepEqual(result.volumes.map(volume => volume.mount), ['/Volumes/USB Drive', '/Volumes/Team Files'])
    assert.equal(result.volumes[1].filesystem, 'server:/Team Files')
  })
  it('parses df output into disk volumes', () => {
    const volumes = parseDfOutput(`Filesystem 1024-blocks Used Available Capacity Mounted on
/dev/disk3s5 976490576 512000 900000000 1% /
/dev/disk3s1 976490576 800000000 176490576 82% /System/Volumes/Data
`)

    assert.equal(volumes.length, 2)
    assert.deepEqual(volumes[0], {
      availableBytes: 900000000 * 1024,
      filesystem: '/dev/disk3s5',
      mount: '/',
      totalBytes: 976490576 * 1024,
      usagePercent: 1,
      usedBytes: 512000 * 1024
    })
    assert.equal(volumes[1].usagePercent, 82)
  })

  it('filters invalid and zero-size df rows', () => {
    const volumes = parseDfOutput(`Filesystem 1024-blocks Used Available Capacity Mounted on
map auto_home 0 0 0 100% /System/Volumes/Data/home
broken row
/dev/disk3s5 nope 512000 900000000 1% /
/dev/disk3s1 976490576 800000000 176490576 82% /System/Volumes/Data
`)

    assert.deepEqual(volumes.map((volume) => volume.mount), ['/System/Volumes/Data'])
  })

  it('normalizes macOS APFS system volumes into a user-visible disk', () => {
    const volumes = normalizeDiskVolumesForDisplay(
      parseDfOutput(`Filesystem 1024-blocks Used Available Capacity Mounted on
/dev/disk2s1s1 239362496 12270072 110394652 11% /
devfs 198 198 0 100% /dev
/dev/disk2s6 239362496 1048600 110394652 1% /System/Volumes/VM
/dev/disk2s2 239362496 8874624 110394652 8% /System/Volumes/Preboot
/dev/disk2s5 239362496 105377952 110394652 49% /System/Volumes/Data
map auto_home 0 0 0 100% /System/Volumes/Data/home
`)
    )

    assert.equal(volumes.length, 1)
    assert.equal(volumes[0].mount, '/')
    assert.equal(volumes[0].totalBytes, 239362496 * 1024)
    assert.equal(volumes[0].availableBytes, 110394652 * 1024)
    assert.equal(volumes[0].usedBytes, (239362496 - 110394652) * 1024)
    assert.equal(Math.round(volumes[0].usagePercent), 54)
  })

  it('reads mounted Mac disk models and SMART temperatures through APFS physical stores', async () => {
    const dfOutput = `Filesystem 1024-blocks Used Available Capacity Mounted on
/dev/disk3s1s1 239362496 12270072 110394652 11% /
/dev/disk3s5 239362496 105377952 110394652 49% /System/Volumes/Data
/dev/disk3s3 239362496 1486756 110394652 2% /Volumes/Recovery
/dev/disk5s1 18649088 18099272 502412 98% /private/var/run/com.apple.security.cryptexd/mnt/simulator
/dev/disk7s1 999999792 94362356 905432956 10% /Volumes/ZHITAI
/dev/disk7s2 999999792 10000 905432956 10% /Volumes/Second volume
/dev/disk8s1 524288 1024 523264 1% /Volumes/USB Drive
`
    const diskInfo: Record<string, unknown> = {
      '/dev/disk3s1s1': { VolumeName: 'Macintosh HD', MountPoint: '/', RecoveryDeviceIdentifier: 'disk3s3', APFSPhysicalStores: [{ APFSPhysicalStore: 'disk0s2' }] },
      '/dev/disk0': { MediaName: 'Apple SSD', SMARTDeviceSpecificKeysMayVaryNotGuaranteed: { TEMPERATURE: 315 } },
      '/dev/disk7s1': { VolumeName: 'ZHITAI', MountPoint: '/Volumes/ZHITAI', APFSPhysicalStores: [{ APFSPhysicalStore: 'disk6s2' }] },
      '/dev/disk7s2': { VolumeName: 'Second volume', MountPoint: '/Volumes/Second volume', APFSPhysicalStores: [{ APFSPhysicalStore: 'disk6s2' }] },
      '/dev/disk6': { MediaName: 'ZHITAI TiPlus7100s 1TB', SMARTDeviceSpecificKeysMayVaryNotGuaranteed: { TEMPERATURE: 318 } },
      '/dev/disk8s1': { VolumeName: 'USB Drive', MountPoint: '/Volumes/USB Drive', ParentWholeDisk: 'disk8' }
    }
    const queriedDevices: string[] = []
    const execFileRunner: ExecFileRunner = (file, args, callback, input) => {
      if (file === 'df') {
        callback(null, dfOutput, '')
      } else if (file === '/usr/sbin/diskutil') {
        const device = args[2]
        queriedDevices.push(device)
        callback(diskInfo[device] ? null : new Error('Disk info unavailable'), device, '')
      } else if (file === '/usr/bin/plutil' && input) {
        callback(null, JSON.stringify(diskInfo[input]), '')
      } else {
        assert.fail(`Unexpected command: ${file}`)
      }
    }

    const result = await readDiskVolumes({ currentPlatform: 'darwin', execFileRunner, includeDetails: true })

    assert.equal(result.error, '')
    assert.deepEqual(
      result.volumes.map(({ mount, volumeName, deviceModel, temperatureCelsius }) => [mount, volumeName, deviceModel, temperatureCelsius]),
      [
        ['/', 'Macintosh HD', 'Apple SSD', 42],
        ['/Volumes/ZHITAI', 'ZHITAI', 'ZHITAI TiPlus7100s 1TB', 45],
        ['/Volumes/Second volume', 'Second volume', 'ZHITAI TiPlus7100s 1TB', 45],
        ['/Volumes/USB Drive', 'USB Drive', undefined, undefined]
      ]
    )
    assert.equal(queriedDevices.filter((device) => device === '/dev/disk6').length, 1)
    assert.equal(result.volumes[0].usedBytes, (239362496 - 110394652) * 1024)
  })

  it('resolves resource status from memory and disk thresholds', () => {
    assert.equal(resolveSystemMonitorStatus({ usagePercent: 74 }, [{ usagePercent: 10 }]), 'healthy')
    assert.equal(resolveSystemMonitorStatus({ usagePercent: 75 }, [{ usagePercent: 10 }]), 'warning')
    assert.equal(resolveSystemMonitorStatus({ usagePercent: 10 }, [{ usagePercent: 90 }]), 'critical')
    assert.equal(resolveSystemMonitorStatus({ usagePercent: 86 }, [{ usagePercent: 80 }, { usagePercent: 97 }]), 'warning')
  })

  it('uses the same macOS memory categories shown by Activity Monitor', () => {
    const memory = parseMacOsMemoryInfo(`Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free: 100.
Pages speculative: 20.
Pages wired down: 200.
Pages purgeable: 40.
File-backed pages: 300.
Anonymous pages: 400.
Pages occupied by compressor: 50.
`, 32 * 1024 ** 3, 'vm.swapusage: total = 16.00G  used = 13.50G  free = 2.50G  (encrypted)')

    assert.ok(memory)
    assert.equal(memory.source, 'macos-vm')
    assert.equal(memory.appBytes, 400 * 16384)
    assert.equal(memory.wiredBytes, 200 * 16384)
    assert.equal(memory.compressedBytes, 50 * 16384)
    assert.equal(memory.cachedFileBytes, 340 * 16384)
    assert.equal(memory.usedBytes, 650 * 16384)
    assert.equal(memory.freeBytes, 120 * 16384)
    assert.equal(memory.swapUsedBytes, 13.5 * 1024 ** 3)
  })

  it('parses macOS proxy output', () => {
    const proxy = parseScutilProxyOutput(`<dictionary> {
  HTTPEnable : 1
  HTTPPort : 7890
  HTTPProxy : 127.0.0.1
  HTTPSEnable : 1
  HTTPSPort : 7890
  HTTPSProxy : 127.0.0.1
  SOCKSEnable : 1
  SOCKSPort : 7891
  SOCKSProxy : 127.0.0.1
}`)

    assert.equal(proxy.enabled, true)
    assert.deepEqual(proxy.http, { enabled: true, host: '127.0.0.1', port: 7890 })
    assert.deepEqual(proxy.socks, { enabled: true, host: '127.0.0.1', port: 7891 })
  })

  it('parses default route output', () => {
    assert.deepEqual(
      parseRouteOutput(`   route to: default
destination: default
       mask: default
    gateway: 192.168.31.1
  interface: en0
`),
      { error: '', gateway: '192.168.31.1', interface: 'en0' }
    )
  })

  it('parses default route from netstat fallback output', () => {
    assert.deepEqual(
      parseNetstatRouteOutput(`Routing tables

Internet:
Destination        Gateway            Flags               Netif Expire
default            192.168.1.1        UGScg                 en1
`),
      { error: '', gateway: '192.168.1.1', interface: 'en1' }
    )
  })

  it('parses ClashX Meta config and normalizes controller addresses', () => {
    const config = parseClashConfig(`mixed-port: 7890
socks-port: 7891
external-controller: 0.0.0.0:9090
secret: "local-secret"
allow-lan: true
mode: rule
`)

    assert.equal(config.mixedPort, 7890)
    assert.equal(config.socksPort, 7891)
    assert.equal(config.secret, 'local-secret')
    assert.equal(config.allowLan, true)
    assert.equal(normalizeClashControllerUrl(config.externalController), 'http://127.0.0.1:9090')
  })

  it('keeps missing chip-temperature cells in place and tolerates unavailable readings', async () => {
    const helperPath = '/test/ForgeDeskMenuBarHelper'
    const temperatures = { efficiency: [44, null, 56.5], performance: [74, 90], gpu: [null, 51] }

    for (const stdout of [JSON.stringify(temperatures), 'null', 'invalid JSON']) {
      const execFileRunner: ExecFileRunner = (file, args, callback) => {
        if (file === helperPath) {
          assert.deepEqual(args, ['--chip-temperatures'])
          callback(null, stdout, '')
        } else {
          callback(new Error('unavailable'), '', '')
        }
      }

      const snapshot = await collectSystemMonitorSnapshot(appContext, {
        currentPlatform: 'darwin',
        execFileRunner,
        temperatureHelperPath: helperPath
      })

      assert.deepEqual(snapshot.chipTemperatures, stdout.startsWith('{') ? temperatures : undefined)
    }
  })

  it('returns a renderable snapshot when disk collection fails', async () => {
    const execFileRunner: ExecFileRunner = (_file, _args, callback) => {
      callback(new Error('df exploded'), '', 'df failed')
    }

    const snapshot = await collectSystemMonitorSnapshot(appContext, {
      currentPlatform: 'darwin',
      execFileRunner,
      fetchImpl: async () => {
        throw new Error('not running')
      },
      now: new Date('2026-07-15T08:00:00.000Z')
    })

    assert.equal(snapshot.checkedAt, '2026-07-15T08:00:00.000Z')
    assert.equal(snapshot.diskError, 'df failed')
    assert.deepEqual(snapshot.disks, [])
    assert.equal(snapshot.app.version, '1.0.8')
  })
})
