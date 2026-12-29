<p align="center">
  <img src="src/renderer/public/forgedesk-logo.svg" width="96" alt="">
</p>
<h1 align="center">ForgeDesk</h1>
<p align="center"><strong>今天先做什么？哪些代码还没推送？线上跑的是哪一版？</strong></p>
<p align="center">
  简体中文 · <a href="README.en.md">English</a>
  <br>
  <a href="https://github.com/IEatLemons/ForgeDesk/releases/latest">下载桌面版</a> ·
  <a href="#第一次使用">第一次使用</a> ·
  <a href="#使用指南">使用指南</a> ·
  <a href="#从源码运行">从源码运行</a>
</p>

ForgeDesk 是一款**本地优先的桌面工作台**，为同时维护多个项目的独立开发者和技术负责人设计。它把任务、Git 仓库、部署和监控按项目放在一起。隔了几天再打开一个项目，也能看清上次做到哪一步，还有什么没交付。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/overview-dark.png">
  <img src="docs/screenshots/overview.png" alt="工作概览把今天到期的库存修复放在左上角，右侧显示两台服务器的采样和两个待处理仓库">
</picture>

**先看左上角的「现在先做」。** 今天最急的是修复书店的库存扣减问题。右下角的 `bookshop-api` 有本地改动，还有 2 次提交待推送。右上角显示监控采样正常，修复是否上线仍要看部署记录。

*截图来自 ForgeDesk 桌面版。项目、人员、仓库和运行数据均为虚构示例。*

## 第一次使用

从 [GitHub Releases](https://github.com/IEatLemons/ForgeDesk/releases/latest) 下载适合自己系统的安装包。

| 系统 | 选择文件 | 安装 |
| --- | --- | --- |
| macOS · Apple 芯片或 Intel | `universal.dmg` | 打开后将 ForgeDesk 拖入「应用程序」 |
| Windows x64 | `x64.exe` | 运行安装向导 |
| Linux x64 | `x86_64.AppImage` | 授予执行权限后打开 |

首次打开只需要一个本地目录。Git、云平台和 AI 都可以稍后接入。

1. 在向导中选「已有目录」或「新建空目录」，填写项目名，点击「创建项目并继续」。可以选择「稍后设置，进入项目」。
2. 打开项目的 **关联任务**，写下下一件要做的事，设好优先级和截止日期。
3. 回到 **概览** 看今天先做什么。下次启动时，主窗口默认打开 **项目**，方便比较各个项目的进展。

安装版会自动检查更新，点击窗口底部的版本号可查看进度。macOS 下载后需要手动替换应用。当前 macOS 版尚未通过 Apple 公证，Windows 安装包尚未签名，详见[安装与更新指南](docs/guides/installation.md)。

## 跟进一次书店故障

两位读者同时购买最后一本书，系统却让两人都付了款。你需要复现问题、修复库存扣减，在预发布环境验证同一场景只能有一笔付款成功，最后确认修复已经上线。

### 今天能做什么，什么还得等？

在 **任务 → 看板** 里按「关联项目」分组。书店的修复和订单核对都在今天到期，发布 API 要等这两项完成。其他项目各占一列，选中「拾光书店」就能只看这次交付。

![任务看板按书店、阅读器和工作室分列，书店列有两项高优先级任务和一个发布里程碑](docs/screenshots/tasks.png)

**智能排期**会参考优先级、前置任务和每人每天的任务上限，给还没安排的任务建议跟进日期。已有日期会保留，预览后再应用。同一条任务可以关联多个项目，只需完成一次，之后可在「已完成」里查看。

### 修复代码推上去了吗？

打开 **项目**，看中间的「拾光书店」卡片。它有两个仓库，其中一个有未推送的提交。下方显示 `bookshop-web` 的生产部署就绪、域名在线。要核对库存修复，点「查看代码」，再从仓库列表选择 `bookshop-api`。

![项目卡片并排展示待办、未推送仓库、生产部署、域名和自有服务器状态](docs/screenshots/projects.png)

<details>
<summary><strong>查看 Git 提交树</strong> · 区分未提交的文件和未推送的提交</summary>

在 **代码管理 → 仓库 → 提交树**，最上面是 2 个未提交的文件。沿紫色分支往下看，本地 `fix/stock-check` 比上次获取的 `origin/fix/stock-check` 多出两次提交。要核对远端最新位置，先点「Fetch」。

![书店 API 的提交树显示工作区文件、本地分支和远端跟踪分支的位置](docs/screenshots/git-history.png)

</details>

### 线上运行的是哪一版？

发布后，在项目的 **运行 → 部署与发布** 核对生产环境的部署版本，确认它包含这次修复。再去 **日志与监控** 检查发布前后的变化，结合订单记录核对库存扣减结果。

<details>
<summary><strong>查看监控看板</strong> · 分开看整台服务器和单个项目的资源用量</summary>

书店的应用和数据库部署在两台主机上。上表看整机负载，下表按部署列出 CPU、内存和磁盘占用。先核对采样时间，再判断哪台主机需要排查。连接中断时，看板可能仍显示上一次采样。

![监控看板汇总两台主机、三个项目和四个部署，书店的两项部署各有一行](docs/screenshots/monitoring.png)

</details>

## 让 AI 帮你整理工作

打开 **AI 工作台 → AI 助手**，选择工作范围，试着问一句「书店今天发版前还缺什么？按先后顺序列给我。」也可以让它根据任务和监控摘要整理周报。需要继续跟进的建议，点击「转为任务」核对后再创建。写代码时，可以从工作台进入 Codex 或 Cursor。

![深色模式下的 AI 工作助手，左侧可以规划今天、查看项目进展和生成周报，右侧列出重点任务与监控摘要](docs/screenshots/assistant.png)

<details>
<summary><strong>查看 AI 服务设置</strong> · 选择本地模型或命令行工具</summary>

**AI 工作台 → AI 服务** 会检测 Ollama、LM Studio、llama.cpp、vLLM 和常用命令行工具，也可以添加自己的本地服务。图中首选本地模型，备用为 Codex CLI。只有发送前检测到首选不可用时才会切换。请求发出后即使失败，也不会转发给备用服务。

![AI 服务面板以 Ollama 为首选，Codex CLI 为备用，并列出本地模型的可用状态](docs/screenshots/ai-services.png)

</details>

## 数据存在哪里？

项目和任务保存在本机的 SQLite 数据库 `forgedesk.db`，附件单独保存在本机。连接远端仓库、部署平台或服务器时，ForgeDesk 会访问相应服务。

向工作助手提问时，所选 AI 服务会收到你的问题、当前范围的任务、项目和监控摘要，以及最近三轮对话。该服务可能连接云端，发送前请核对工作范围和服务。

## 使用指南

| 我想做的事 | 对应文档 |
| --- | --- |
| 管理多个项目，安排下一次跟进 | [项目卡片](docs/project-directory-cards.md) · [任务、排期与提醒](docs/task-workspace.md) |
| 查代码变更，连接开发环境 | [Git 提交树](docs/git-graph-reading.md) · [独立终端与 SSH](docs/terminal-workspace.md) |
| 接入部署和监控 | [服务器与项目监控](docs/guides/monitoring.md) · [Railway](docs/railway-integration.md) |
| 在其他设备上继续工作 | [手机访问](docs/mobile-access.md) · [Lark / 飞书](docs/guides/monitoring.md#lark-多维表格机器人) |
| 维护本机工作环境 | [安装、更新与发布](docs/guides/installation.md) · [迁移 RSA 私钥与整理磁盘](docs/guides/toolbox.md) |

## 从源码运行

桌面端使用 Electron、React、TypeScript 和 SQLite。准备 Node.js 24、Python 3 和 C++ 编译工具，macOS 还需要 Swift 编译器。在仓库根目录运行以下命令，Corepack 会按 `package.json` 选择 pnpm 版本。

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm dev
```

用 `pnpm lint` 检查类型，`pnpm test` 运行测试，`pnpm package:desktop` 构建当前系统的安装包。

ForgeDesk 采用 [MIT 许可证](LICENSE)。
