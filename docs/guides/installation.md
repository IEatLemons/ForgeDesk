# 安装、更新与发布

## 下载桌面版

打开 [GitHub 最新正式版](https://github.com/IEatLemons/ForgeDesk/releases/latest)，展开 **Assets**。文件名中的 `<version>` 代表版本号。

| 系统 | 安装包 | 安装方法 |
| --- | --- | --- |
| macOS · Apple 芯片或 Intel | `ForgeDesk-<version>-universal.dmg` | 打开磁盘映像，将 `ForgeDesk.app` 拖入「应用程序」 |
| Windows x64 | `ForgeDesk-<version>-x64.exe` | 运行安装程序，按向导完成安装 |
| Linux x64 | `ForgeDesk-<version>-x86_64.AppImage` | 在文件属性中允许作为程序执行，再打开文件 |

Linux 也可在安装包所在目录运行以下命令。将版本号换成下载的版本。

```sh
file="ForgeDesk-1.4.1-x86_64.AppImage"
chmod +x "$file"
./"$file"
```

**遇到系统安全提示时**，先确认文件来自上面的官方仓库，且已经下载完整。当前 macOS 包使用临时签名，尚未通过 Apple 公证。Windows 包尚未使用代码签名证书。若 macOS 提示应用损坏，或 Windows SmartScreen 拦截安装，请先核对来源和文件完整性。无法确认时停止安装，保留原有版本。

## 检查更新

安装版和带更新源的快速构建版会在启动约 5 秒后首次检查 GitHub Releases，随后每小时检查一次。发现更高版本时，应用会在后台下载。同一版本正在下载或等待安装时不会重复下载。

点击窗口底部的版本号，或打开 **设置 → 数据与维护 → 应用更新**，可查看当前版本、更新说明和下载进度。「稍后提醒」会将这一版的提醒推迟一小时。

- **macOS** 下载结束后，ForgeDesk 按 `latest-mac.yml` 中的 DMG 大小和 SHA-512 校验文件。点击「打开安装包」时会再校验一次。打开后退出旧版，把新版拖入「应用程序」并确认替换。
- **Windows 和 Linux AppImage** 保存工作后点击「重启安装」。

| 遇到的问题 | 处理方式 |
| --- | --- |
| 旧的快速构建版找不到更新源 | 从发布页手动安装一次带更新源的版本。快速构建只生成本机应用，开发模式默认不联网检查更新。 |
| Mac 提示「安装包下载中断」 | 点击「重新检查」会重新下载。当前 Mac 更新器不会保留中断的临时文件。也可以直接从发布页获取 DMG。 |
| 版本、大小或校验值不一致 | 停止安装，确认更新清单和安装包属于同一个发布版本。Mac 清单的顶层校验值对应 ZIP，核对 DMG 时请使用 `files` 中对应文件的校验值。 |
| 发布页有新版本，应用没有提示 | 确认版本号更高，并检查发布渠道。正式版只接收正式更新，预发布版也能接收预发布更新。 |

## 维护者发布桌面版

1. 在目标提交中更新 `package.json` 的版本号，并同步仓库中记录该版本的锁文件。需要自定义更新说明时，新增 `docs/releases/v<version>.md`，格式可参考 [v1.4.1 更新说明](../releases/v1.4.1.md)。
2. 完成检查，提交并推送准备发布的代码。确认工作区干净、`origin` 指向目标 GitHub 仓库、当前提交正确。
3. 通过项目中的「发布版本 → GitHub Releases」发布，或在仓库根目录运行以下命令。两种方式选一种即可。

```sh
pnpm run publish:github
```

[发布脚本](../../scripts/trigger-github-release.mjs) 按 `package.json` 生成并推送 `v<version>` 标签。[发布工作流](../../.github/workflows/release.yml) 会核对版本号，在三个系统上分别构建和校验安装包与更新清单。全部通过后才会公开 GitHub Release。若标签已在远端且构建失败，先查看对应的 Actions 日志，再按需重跑失败任务。需要修改代码时请使用新版本号。

正式标签如 `v1.4.1` 会更新 Latest。带预发布标识的标签如 `v1.5.0-beta.1` 会创建预发布版本，保留原有 Latest。

## Android WebView 调试包

要从手机连接桌面端、查看项目和处理任务，请按 [手机访问指南](../mobile-access.md) 配对 iOS 或 Android 客户端。

仓库里的 [Android WebView 工程](../../android/) 单独封装桌面渲染页面，适合调试移动端显示。它没有 Electron 主进程提供的本地 Git、终端、Docker 和 SQLite 能力。

安装项目依赖、JDK 和 Android SDK 35，确认 `ANDROID_HOME` 指向本机 SDK 目录。在仓库根目录运行以下命令。

```sh
pnpm run package:android
```

[构建脚本](../../scripts/build-android.mjs) 会更新 WebView 的渲染资源并执行 Gradle 的 `assembleDebug`。产物位于 `android/app/build/outputs/apk/debug/app-debug.apk`。如需指定 Gradle 可执行文件，可设置 `FORGEDESK_GRADLE_CMD`。
