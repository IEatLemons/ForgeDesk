# ForgeDesk 手机访问

ForgeDesk 手机 App 通过自托管中转连接桌面端。它可以在 Wi‑Fi 或蜂窝网络下查看和编辑已有项目，以及创建、编辑、完成或重开任务。桌面 SQLite 保存全部业务数据。

## 部署中转

将 `relay/` 目录放到你的服务器。准备指向服务器的 DNS 域名，开放 TCP 80 和 443 供 Caddy 签发证书和提供 HTTPS。中转容器本身只在 Docker 网络内提供服务。

在服务器的 `relay/` 目录生成 Compose 配置。将示例域名换成实际域名。

```sh
umask 077
{
  printf 'FORGEDESK_RELAY_DOMAIN=relay.example.com\n'
  printf 'FORGEDESK_RELAY_DESKTOP_SECRET='
  openssl rand -hex 32
} > .env
docker compose up -d --build
```

用浏览器访问 `https://relay.example.com/healthz`，应返回 `{"ok":true}`。已有 HTTPS 反向代理时，可以单独运行中转容器，通过代理转发至容器的 TCP 8787，并允许 `/v1/desktop` 的 WebSocket 升级。服务器会在运行中处理明文请求，请保护服务器访问权限，避免代理记录 Authorization 请求头、配对参数和请求正文。每个中转实例服务一台桌面电脑，设备配对由电脑保存。

## 安装 App

独立客户端位于 `mobile/`。在仓库内进入该目录并运行 `pnpm install --frozen-lockfile`。首次使用 EAS Build 时，登录你的 Expo 账号并在该目录运行 `pnpm dlx eas-cli init`，将 App 关联到你的 EAS 项目。

- Android 内测包运行 `pnpm dlx eas-cli build --platform android --profile preview`，下载并安装签名 APK。
- iOS 内测包使用 Apple Developer 账号。先运行 `pnpm dlx eas-cli device:create` 注册 iPhone，再运行 `pnpm dlx eas-cli build --platform ios --profile preview`。按构建链接安装，系统提示时打开开发者模式。

## 配对与使用

1. 在桌面端打开「设置 → 手机访问」，填入 HTTPS 地址以及服务器 `.env` 中的连接密钥，启用并保存。
2. 确认界面显示「中转已连接」，生成二维码。打开手机 App 扫码，再到电脑核对设备名称并点「允许」。
3. 在「项目」打开项目详情，查看 Git 状态或点对应仓库的「查看分支树」。可以筛选本地和远端跟踪分支、查看合并关系与父提交，并加载更早的提交。图中的远端跟踪分支以电脑本地记录为准。你也可以编辑项目资料，在「任务」创建任务、编辑属性、修改关联项目或更新完成状态。首次使用新版任务工作区时，先在桌面打开「任务」完成初始化。
4. 保持 ForgeDesk 进程运行。最小化或隐藏窗口时连接会继续，macOS 点击窗口关闭按钮也会保留后台连接。电脑睡眠或应用退出后会离线，唤醒或重新启动应用时会自动重连。设备丢失时，可在桌面设置撤销该设备。

手机端前台每 15 秒刷新，也支持下拉刷新。发生并发修改时，可以载入最新版本并保留手机草稿。保存结果因断线无法确认时，恢复连接后使用「重试上次保存」。

## 开发验证

```sh
pnpm lint
pnpm test mobile-access task-workspace
cd mobile
pnpm lint
pnpm exec expo export --platform ios
pnpm exec expo export --platform android
```

中转集成测试使用临时 SQLite 和本机临时端口，覆盖配对、项目及任务写入、版本冲突、重试、断开和撤销设备。
