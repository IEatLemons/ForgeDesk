# ForgeDesk

ForgeDesk is a local-first project management console for technical leads, founders, and independent developers.

It organizes work around projects first, then repositories, people, environments, deployments, cloud providers, and AI analysis.

## V1 Scope

- Project overview
- Local repository scanning
- Git status visibility
- company Gitea and GitHub CI/CD same-branch alignment checks
- Person and Git identity mapping
- Environment management
- Vercel and Railway connections, deployment monitoring, and Railway Native OAuth
- AI project daily report scaffold

## Tech Stack

- Electron
- React
- TypeScript
- Ant Design
- SQLite
- simple-git
- chokidar
- Zustand
- ECharts

Railway Native OAuth 注册、回调配置和 Token 兼容说明见 [Railway 对接指南](docs/railway-integration.md)。

## 迁移 RSA 私钥

1. 在原设备打开“工具箱 → RSA 私钥”，选择“导出全部”，设置密码并保存 `.fdrsa` 加密备份。
2. 将备份文件传到新设备，在同一页面选择“导入私钥 → ForgeDesk 备份”，选择文件并输入密码。请将密码与备份分开保管。
3. 核对两台设备上的指纹。备份保留名称、备注和时间，重复导入会按指纹跳过已有记录，保留本机修改。

单条记录也可导出为加密备份或加密的 PKCS#8 PEM。PEM 只包含私钥。旧版 ForgeDesk 可通过“复制私钥”取得 PEM，再在新版选择“导入私钥 → 粘贴 PEM”。支持 2048、3072 和 4096 位 RSA 私钥（PKCS#1 或 PKCS#8）。导入后私钥和本机生成的记录一样保存在本地数据库中。

## 系统清理

打开后默认进入“磁盘目录占用”：列出系统盘、外接盘及已挂载卷，可从任意磁盘根目录逐层进入子目录，使用面包屑、上一级、路径输入或目录选择器导航。当前层先显示完整目录列表，再在后台累计每项的占用空间和文件逻辑大小，支持排序、筛选、停止统计和强制刷新；包含隐藏目录及应用包内部，不需要 AI 或文件大小阈值。跨卷目录单独进入查看，符号链接不跟随，权限不足的位置明确显示部分统计。完成的子目录结果缓存 60 秒。可从当前目录切到“AI 清理”继续分析。

在“工具箱 → 本机诊断 → 系统清理”中，选择目录和最小文件大小（默认用户目录、100 MB），点击“扫描并用 Codex 分析”。工具复用当前内置 Codex 账号，仅发送路径、大小、修改时间及本地路径分类分析用途与清理风险，按大小列出最多 200 个文件。扫描命中不等于需要删除；每项明确显示 AI 分析状态，以及完整的用途、删除影响、恢复条件和建议。空结果、遗漏文件或无效结果均显示为分析失败，可用“分析未完成项”重试，已完成的结果会保留。

默认启用“同时检查安装包”，DMG 等安装包即使小于 100 MB 也会进入分析；大文件和安装包分别最多保留 200 项名额。同目录、应用、平台、架构和格式的安装包按版本及构建号分组，并明确告诉 AI 哪份较新包保留、哪些是历史构建。组内最新版本默认保留并隐藏，旧版本经 AI 完整分析后可进入一键清理。清理旧包前后会核对保留包是否仍存在且未变化；不同构建不会仅凭同名或相似大小被声称为内容相同。

默认还会统计项目 `build`、`dist`、`out`、打包缓存中的 `.app` 应用程序，按整个包累计大小并独立保留 200 项名额，不受大文件阈值限制。读取 Info.plist 的应用标识、版本和构建号，以及可执行文件的架构信息，按项目、应用标识和架构归组，保留较新构建及正在运行的副本；较旧构建经 AI 分析后可整体移到废纸篓。嵌套 Helper 应用和框架只计入父应用，符号链接不跟随。已安装应用、源码/依赖中的应用包和当前正在运行的 ForgeDesk 不进入清理范围。删除前后会核对运行状态和完整目录元数据；包内任意文件变化或需要保留的构建丢失时要求重新扫描。无法确认运行状态时不开放一键清理应用。

清单默认隐藏“建议保留”及 Flutter SDK 管理的内部文件。可点击“一键清理可清理项”，对当前搜索结果中所有 AI 已完整分析且标记“可考虑清理”的文件（包含其他分页），确认一次后批量移到废纸篓；需核对、未分析或分析失败的文件不参与。清理完成会显示成功数量、大小和逐项失败原因，失败项可重试。也可继续使用“逐个确认删除”，在系统对话框核对完整路径和分析影响后单独处理。

Flutter SDK 管理的引擎及 Dart 工具链内部文件默认保留；项目构建 dSYM 与 SDK 符号会分别说明，已发布版本的符号需先确认归档。取消会保留文件；批量操作会在确认前后重新核对文件，发生变化则要求重新扫描。系统目录、凭据、应用包和符号链接会跳过。文件可在废纸篓中恢复，清空废纸篓后才会释放空间。扫描结果在当前窗口内保留，关闭窗口后需重新扫描。

## Development

```bash
npm install
npm run dev
```

## 下载与安装

前往 [GitHub Releases](https://github.com/IEatLemons/ForgeDesk/releases) 下载与系统匹配的安装包：

- macOS（Intel 与 Apple Silicon）：`ForgeDesk-<version>-universal.dmg`，打开后把 `ForgeDesk.app` 拖入“应用程序”目录。
- Windows x64：`ForgeDesk-<version>-x64.exe`，运行 NSIS 安装程序。
- Linux x64 下载 `ForgeDesk-<version>-x86_64.AppImage`，执行 `chmod +x ForgeDesk-*.AppImage` 后运行。

### macOS 提示“应用已损坏，无法打开”？

这是 macOS Gatekeeper 对非 App Store 应用的安全提示。当前开源发布流程尚未接入 Apple Developer ID 签名和公证，部分 macOS 版本可能因此拦截应用。请确认安装包来自可信的 ForgeDesk Release 后，再按以下方式处理：

1. 打开“终端”，执行：

   ```bash
   sudo xattr -rd com.apple.quarantine "/Applications/ForgeDesk.app"
   ```

   如果应用没有放在“应用程序”目录，请将命令中的路径改成实际位置。

2. 再次启动应用。如果仍被拦截，请打开“系统设置 → 隐私与安全性”，点击“仍要打开”。

> 注意：上述命令会移除下载文件的 quarantine 属性，降低 macOS 对该应用的拦截保护。请勿对来源不明的应用执行。

### Windows 提示“Windows 已保护你的电脑”？

当前开源发布流程还没有接入 Windows 代码签名证书，Windows SmartScreen 可能显示警告。请只从可信的 ForgeDesk GitHub Release 下载；确认来源可信后，选择“更多信息 → 仍要运行”。

### 应用自动更新

安装版和新生成的本机快速构建版会在启动 5 秒后检查 [GitHub Releases](https://github.com/IEatLemons/ForgeDesk/releases)，之后每小时检查一次。发现更高版本时自动在后台下载。点击底部版本号或进入「设置 → 数据与维护 → 应用更新」，可查看更新内容、下载进度和安装操作。选择「稍后提醒」会隐藏该版本的提示 1 小时。下载中或等待安装时不会重复下载。

- macOS 使用临时签名。ForgeDesk 按 `latest-mac.yml` 校验 DMG 大小和 SHA-512，在点击「打开安装包」时再次校验。打开后退出 ForgeDesk，把新版拖到「应用程序」并替换旧版。应用不会自行退出或覆盖安装。
- Windows 安装版和 Linux AppImage 下载完成后可点击「重启安装」。
- 旧的快速构建包缺少更新源，需要先换成带更新源的构建。快速构建只生成本机应用，不会发布到 GitHub。开发模式默认不联网检查。

正式发版使用稳定语义化版本（例如 `1.2.3`）和标签 `v1.2.3`。GitHub Actions 会在三个系统完成构建及更新清单校验后，再公开 Release；该 Release 会成为稳定客户端的更新来源。

要测试预发布更新，可先安装 `1.4.1-beta.1`，再用命令行发布更高版本，例如 `v1.4.1-beta.2`。工作流会创建 GitHub prerelease，保留原有 Latest Release。测试版可接收预发布更新，正式版只接收正式更新。相同版本或更低版本不会触发下载。

发布新版本时，在 ForgeDesk 的“发布版本”页面选择 GitHub Releases，或在命令行更新并提交 `package.json` 的版本号后执行：

```bash
git tag v<version>
git push origin v<version>
```

版本标签会自动触发 GitHub Actions：每个 Runner 检测自己的系统并构建 macOS Universal、Windows x64 或 Linux x64 包。三组产物和自动更新清单全部验证通过后，工作流才会公开 GitHub Release；任一平台失败时不会发布半成品。

## 手机访问

ForgeDesk 手机 App 支持 iOS 和 Android，通过自托管中转连接电脑。在手机上可查看和编辑已有项目，以及创建、编辑和完成任务。部署、构建和配对步骤见 [手机访问指南](docs/mobile-access.md)。

## Android WebView APK

The Android build is a WebView shell around the renderer bundle. It is intended for mobile viewing and keeps the existing Electron desktop build unchanged. Build it with:

```bash
npm run package:android
```

The debug APK is written to `android/app/build/outputs/apk/debug/app-debug.apk`. Electron-only features such as local Git operations, terminals, Docker, and SQLite-backed persistence remain desktop-only until they are ported to Android services.

The product document is stored at `docs/ForgeDesk 项目文档.pdf`.

## 迁移后的服务与域名

在「项目 → 运行 → 域名 → 验证与配置」中打开「域名监控」，选择「移除 → 仅移除本地配置」即可停止检查单个域名。可在「已移除域名」中恢复。只有「从 Vercel 移除」会请求解除线上域名绑定。

如果整个服务已迁移，在服务详情中选择「解绑服务」。当前项目将停止检查该服务，并暂停使用它发布。可在「项目设置 → 运行配置 → 已解绑服务」中重新绑定，原有发布目标会保留。

这两项本地操作都无需平台凭据，不修改线上服务或 DNS。同步不会自动恢复本地移除的配置。检查历史按原有的 30 天期限保留。删除平台连接会一并清除该连接下的本地记录。

## 监控

桌面版主导航的「监控」与「项目」同级。默认进入「看板」，汇总已接入的项目和服务器。打开「服务器监控」可选择 SSH 主机，读取整机 CPU、内存、根分区和运行时长。打开「配置」可管理远程终端共用的 SSH 连接，以及 ForgeDesk 项目、环境、SSH 主机和 Compose 项目的监控绑定。修改部署环境会复用已有采样，切换采集来源会重新读取对应历史。解除绑定只移除 ForgeDesk 中的绑定和本地缓存，服务器的采集任务与原始记录继续保留。可以测试读取后再保存，也可以从项目「日志与监控」直达。页面显示最新采样、容器明细和 1 小时至 30 天的历史。较大的时间范围使用区间峰值展示 CPU 和内存。暂时连不上服务器时会显示上一次读取的缓存和采样时间。

在「监控 → 配置」里选择自定义分组，用 `总组 > 项目`（分隔符两侧留空格）命名，例如 `Car > DU`。同一 ForgeDesk 项目和服务器的这些绑定会在看板、服务器监控和项目监控里按总组、项目、容器三级展开。点击容器可查看所属部署的详情。CPU、内存和磁盘按部署汇总，容器行仅显示容器自身的 CPU 和内存。普通组名、自动分组和独立显示保留原有行为。

在看板、服务器监控或项目监控中，点击项目名旁的链接图标，选择对应部署并填写「访问域名」。只填域名时默认使用 HTTPS，也可以填完整的 HTTP 或 HTTPS 地址。保存后点击「访问」即可在系统默认浏览器打开。同一项目有多个地址时可直接点击对应地址。要更改或移除地址，请在「监控 → 配置 → 项目绑定」里编辑绑定。

采集由部署主机上的现有任务执行。ForgeDesk 通过 SSH 调用固定的服务器读取器。对已有 JSONL 采集器的主机，由管理员将 `scripts/forgedesk-project-monitor.py` 安装为 root 所有的 `/usr/local/sbin/forgedesk-project-monitor`，权限为 `0755`。SSH 账号需可通过非交互 sudo 执行该读取器。每个 Compose 项目在 `/etc/forgedesk/project-monitor.d/<compose-project>.json` 登记一个稳定且唯一的 `source_id`（UUID），并将 `directory` 指向该项目在 `/var/log` 下的采集目录。该配置由管理员维护。

目录内的文件按 UTC 日期命名为 `YYYY-MM-DD.jsonl`。每行是一份记录，包含 UTC 时间、Compose 项目标识、CPU vCPU、内存字节、容器明细以及可选磁盘采样。可通过 `sudo -n /usr/local/sbin/forgedesk-project-monitor <compose-project> 1h` 核对来源和数据。磁盘图展示采集器记录的项目目录与容器日志用量。服务器实时采样可用 `sudo -n /usr/local/sbin/forgedesk-project-monitor --host` 核对。

## Lark 多维表格机器人

ForgeDesk 已支持接入独立的 Lark Bot Service：在“设置 → OA / Lark 文档”中填写 Bot Service 地址和 `ADMIN_TOKEN` 后，可以查看多维表格任务与通知记录，并执行立即同步、测试消息、立即提醒和运行配置修改。管理令牌只保存在主进程的本机设置文件中，渲染页面不会回显明文。

Bot Service 本身需要先按 Lark Bot 项目的 README 部署，并确保其 `/admin/api/*` 可从 ForgeDesk 所在机器访问。Lark 的事件回调仍然直接指向 Bot Service 的 `/lark/events`，不经过 ForgeDesk。

## License

MIT
