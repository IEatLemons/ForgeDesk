<p align="center">
  <img src="src/renderer/public/forgedesk-logo.svg" width="96" alt="">
</p>
<h1 align="center">ForgeDesk</h1>
<p align="center"><strong>See what needs doing, what’s still local, and what’s running in production.</strong></p>
<p align="center">
  <a href="README.md">简体中文</a> · English
  <br>
  <a href="https://github.com/IEatLemons/ForgeDesk/releases/latest">Download ForgeDesk</a> ·
  <a href="#get-started">Get started</a> ·
  <a href="#guides">Guides</a> ·
  <a href="#run-from-source">Run from source</a>
</p>

ForgeDesk is a **local-first desktop workspace** for independent developers and technical leads who maintain several products. It brings tasks, Git repositories, deployments, and monitoring together by project. When you switch projects, you can pick up where you left off without piecing together the last few days of work.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/overview-dark.png">
  <img src="docs/screenshots/overview.png" alt="The overview highlights an inventory bug due today, with recent readings from two servers and two repositories that need attention on the right">
</picture>

**Start at the top left.** The bookstore’s inventory bug is due today. At the bottom right, `bookshop-api` has local changes and two commits waiting to be pushed. The monitors at the top right are reporting normally. You still need to check the deployment to know whether the fix is live.

*These screenshots show the desktop app with fictional projects, people, repositories, and metrics. The interface is in Chinese. Key menu labels are included below so you can follow along.*

## Get started

Choose the installer for your system from [GitHub Releases](https://github.com/IEatLemons/ForgeDesk/releases/latest).

| System | Filename ending | Installation |
| --- | --- | --- |
| macOS, Apple silicon or Intel | `universal.dmg` | Open the disk image and drag ForgeDesk into Applications. |
| Windows x64 | `x64.exe` | Run the installer. |
| Linux x64 | `x86_64.AppImage` | Make the file executable, then launch it. |

All you need to start is a local folder. You can connect Git, cloud providers, and AI services later.

1. Choose an existing folder (已有目录) or create an empty one (新建空目录). Name the project and select **创建项目并继续**. Select **稍后设置，进入项目** to skip the optional setup.
2. Open **Linked tasks (关联任务)** in the project. Add the next thing you need to do, set its priority, and give it a due date.
3. Open **Overview (概览)** to see what to work on first. On subsequent launches, the main window opens **Projects (项目)** so you can compare projects at a glance.

Installed builds check GitHub Releases for updates. Click the version number at the bottom of the window to see progress. On macOS, replace the app manually after the download finishes. The macOS build uses an ad hoc signature and has not been notarized by Apple. The Windows installer is unsigned. See the [installation guide in Chinese](docs/guides/installation.md) for details.

## Follow a bookstore bug from report to release

Two readers check out the last copy of a book at the same time. Both payments go through. You need to reproduce the bug, fix the inventory check, verify in staging that only one payment succeeds, and make sure the fix reaches production.

### What can you work on today?

Open **Tasks → Board (任务 → 看板)** and group by linked project (关联项目). The first column is the bookstore, 拾光书店. The fix and a check of the staging orders are both due today. The API release depends on both. Filter by the bookstore to hide the other projects.

![A board with columns for a bookstore, a reading app, and a design studio. The bookstore has two high-priority tasks and a release milestone.](docs/screenshots/tasks.png)

**Smart scheduling (智能排期)** suggests follow-up dates for unscheduled work using priorities, dependencies, and a daily task limit per person. You review the plan before applying it. Existing dates stay in place. A task linked to multiple projects shares one completion status. Find finished work under **Completed (已完成)**.

### Has the fix been pushed?

Open **Projects (项目)** and look at the middle card. One of the bookstore’s two repositories has unpushed commits. The production deployment for `bookshop-web` is ready and its domain is online. To check the inventory fix, select **View code (查看代码)** and open `bookshop-api`.

![Project cards compare open work, Git changes, production deployments, domain checks, and self-hosted services.](docs/screenshots/projects.png)

<details>
<summary><strong>Inspect the Git history</strong> · Separate uncommitted files from unpushed commits</summary>

Go to **Code → Repositories → Commit graph (代码管理 → 仓库 → 提交树)**. The top row shows two uncommitted files. Follow the purple line down from the local `fix/stock-check` branch. Two commits sit above the last known position of `origin/fix/stock-check`. Select **Fetch** to refresh the remote references.

![The API repository shows the working tree, the local fix branch, and its remote-tracking branch two commits behind.](docs/screenshots/git-history.png)

</details>

### Which version is live?

Under **Runtime → Deployments and releases (运行 → 部署与发布)**, verify that the production revision includes the fix. Open **Logs and monitoring (日志与监控)** to compare behavior before and after the release. Cross-check the order records to confirm the inventory changes.

<details>
<summary><strong>Read the monitoring dashboard</strong> · Compare host and project resource usage</summary>

The bookstore runs its application and database on separate hosts. The upper table shows total load on each host. The lower table breaks down CPU, memory, and disk usage by deployment. Check the sample timestamps first. The dashboard can still show cached readings when a server is unreachable.

![The monitoring dashboard covers two hosts, three projects, and four deployments. The bookstore has a separate row for each host.](docs/screenshots/monitoring.png)

</details>

## Plan work with the AI assistant

Open **AI workspace → AI assistant (AI 工作台 → AI 助手)** and choose a project. Try asking “What still needs to happen before the bookstore release today, and in what order?” The assistant can also draft a weekly report from tasks and monitoring summaries. Select **Convert to task (转为任务)** to review a suggestion before creating a task. For coding, open Codex or Cursor from the workspace.

![The AI assistant in dark mode offers daily planning, project reviews, and weekly reports alongside priority tasks and recent monitoring data.](docs/screenshots/assistant.png)

<details>
<summary><strong>Configure AI services</strong> · Choose a local model or a command-line tool</summary>

**AI workspace → AI services (AI 工作台 → AI 服务)** checks for Ollama, LM Studio, llama.cpp, vLLM, and supported command-line tools. You can add a custom local service. Here, a local model is the first choice and Codex CLI is the fallback. ForgeDesk switches only if the primary service is unavailable before sending. It never forwards a failed request to the fallback.

![The AI services panel shows Ollama as the primary service, Codex CLI as the fallback, and availability for each local endpoint.](docs/screenshots/ai-services.png)

</details>

## Where does my data go?

ForgeDesk stores projects and tasks in a local SQLite database, `forgedesk.db`. Attachments are saved separately on your device. Remote Git operations, deployment integrations, and server monitoring contact their respective services.

When you ask the assistant a question, your chosen AI service receives the question and up to three recent conversation turns. It also receives summaries of tasks, projects, and monitoring data within the selected scope. Check the scope and provider before sending. The provider may use the cloud.

## Guides

These detailed guides are in Chinese.

| Goal | Documentation |
| --- | --- |
| Organize projects and plan work | [Project cards](docs/project-directory-cards.md) · [Tasks, scheduling, and reminders](docs/task-workspace.md) |
| Review changes and connect to a host | [Git commit graph](docs/git-graph-reading.md) · [Terminal windows and SSH](docs/terminal-workspace.md) |
| Set up deployments and monitoring | [Host and project monitoring](docs/guides/monitoring.md) · [Railway](docs/railway-integration.md) |
| Work from another device | [Mobile access](docs/mobile-access.md) · [Lark / Feishu](docs/guides/monitoring.md#lark-多维表格机器人) |
| Maintain your workspace | [Installation, updates, and releases](docs/guides/installation.md) · [RSA key migration and disk cleanup](docs/guides/toolbox.md) |

## Run from source

The desktop app uses Electron, React, TypeScript, and SQLite. Install Node.js 24, Python 3, and a C++ build toolchain. On macOS, you also need the Swift compiler. From the repository root, run the following commands. Corepack selects the pnpm version pinned in `package.json`.

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm dev
```

Run `pnpm lint` to check types, `pnpm test` to run tests, and `pnpm package:desktop` to package the app for your current platform.

ForgeDesk is available under the [MIT License](LICENSE).
