# dsh-cua-wsl

在 **WSL 中的 DeepSeek Harness（DSH）** 上启用内置 Windows 自动电脑操作（CUA）：DSH 主进程继续跑在 WSL，只通过 WSL interop 调用 Windows 原生 helper。Windows 侧不需要安装 Node、DSH 或 Desktop，只需要 helper 文件本身。

> 这是一个**非官方支持**的 WSL 组合。`@deepseek-ai/dsh-cua-windows` 的 README 写明 WSL 缓存只复制 exe、多文件发布目录不能直接从该缓存启动；本插件通过预置完整 helper 目录绕过这一点。升级 DSH 或 helper 后请重新核对[上游依赖与维护点](#上游依赖与维护点)。

[![DSH](https://img.shields.io/badge/DSH-0.3.0--rc.2-0f766e)](#兼容性) [![License](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

## 兼容性

| 项目 | 值 |
|---|---|
| DSH | `>=0.3.0-rc.2 <0.4.0-0`（已在 `0.3.0-rc.2` 实测） |
| Node.js | `^24.22.3 || >=26.13.1` |
| Host 平台 | **仅 WSL**（`dsh.bundle.platforms: ["wsl"]`） |
| helper 架构 | 当前随附 payload 仅 `win-x64` |
| 许可证 | MIT |

仓库：<https://github.com/Mizumic/dsh-cua-wsl> · 验证记录：[docs/validation-2026-12-16.md](docs/validation-2026-12-16.md)

## 给 Agent

如果你是被要求安装、启用或验证本插件的 DSH Agent，先读这一节：

- **目标**：在 WSL 中的 DSH Web profile 启用内置 Windows CUA，并确认 helper 缓存正常。**不要**修改 DSH `runtime/`，**不要**在 Windows 安装 Node/DSH/Python，**不要**绕过应用授权或系统键鼠开关。
- **前置检查**：确认 Host 是 WSL（`uname -r` 含 `microsoft` 或存在 `WSL_DISTRO_NAME`/`WSL_INTEROP`）、DSH 版本满足上方[兼容性](#兼容性)、`powershell.exe` 与 `wslpath` 可用、DSH runtime 中存在 `@deepseek-ai/dsh-cua-windows`。不满足就先报告，不要猜测或改用安装 Windows DSH 的方案。
- **安装**：优先用 DSH 插件管理器安装本仓库目录（`plugin_manager install_bundle('<本仓库绝对路径>')`，或 Web 插件页“添加插件 → 本地目录”）。无法使用时按下方[安装](#安装)手动配置相对 `link:`。如果你要修改本仓库：按 [AGENTS.md](AGENTS.md) 先测试、更新版本号与 `CHANGELOG.md`、提交并打 `vX.Y.Z` tag，再推送到 `origin` 并同步部署副本；部署副本只是镜像，不要直接改它。
- **验证**（优先只读）：
  1. 在仓库运行 `node --test test/*.test.mjs`（全部通过）与 `node --check lib/*.js test/*.mjs`；
  2. 用 `dsh --profile web --dump-config` 确认 exit 0 且 stderr 为空：`ui-cua` 为 `disabled: false` / `enabled: true`，`cua-windows` 位于 `cua-runtime` group 内且 `disabled: false`、`inject` 包含 `cuaWslHelper`，`cua-wsl-helper` 行存在；
  3. 只有在用户明确确认后才重启或重载 DSH；不要重启、终止正在运行的生产实例；
  4. 激活后调用 `cua.getCapabilities()` 应返回 `platform: 'windows'`，`cua.listApps()` 可用；检查 `%LOCALAPPDATA%\DeepSeekHarness\cua\<sha256>\` 下有 40 个 helper 文件且 `cua-helper.json` 的 39 个文件 sha256 匹配，`dsh-cua-windows.log` 出现新的启动记录；
  5. 应用选择、截图、点击/输入等需要用户授权；首次选择应用会弹出授权卡片，由用户确认。不要自动打开“允许请求使用系统鼠标和键盘”。
- **失败处理**：按下方[排障](#排障)检查；仍无法继续时报告具体错误与证据，不要静默修改 `runtime/` 或改成安装 Windows DSH。

### 给 Agent 的一键命令

把下面这段直接复制发给 DSH Agent（Agent 需要能访问 GitHub 或本仓库目录）：

```text
请按 https://github.com/Mizumic/dsh-cua-wsl 的 README「给 Agent」一节，把 dsh-cua-wsl 安装并启用为当前 WSL 上 DSH Web profile 的本地 bundle，然后按其中的验证清单确认 CUA 可用并汇报结果。先阅读 README、AGENTS.md 与排障说明；不要修改 DSH runtime，不要在 Windows 安装 Node/DSH/Python，不要绕过应用授权或系统键鼠开关，未经我确认不要重启或终止正在运行的生产实例。
```

## 它做了什么

DSH 0.3.0-rc.2 的 `dsh-web-app` bundle 已内置 CUA 行（`@deepseek-ai/dsh-web-app/cua.patch.yml`）：

- `ui-cua` 默认只在 `darwin` / `win32` 启用，并默认 `enabled: false`；
- `cua-runtime` group 内的 `cua-windows` 默认 `disabled: process.platform !== 'win32'`；
- 但 `@deepseek-ai/dsh-cua-windows` 自己已经实现 WSL 路径：用 `powershell.exe` 查询 Windows 架构与 `LocalAppData`，用 `wslpath -u` 得到 WSL 可见的缓存目录，再通过 WSL interop 以 stdio 启动 helper；
- 唯一的缺口是 `retainWslHelper` **只复制 exe** 到 `<LocalAppData>\DeepSeekHarness\cua\<sha256(exe)>\dsh-cua-windows.exe`，而 npm 包里的 helper 是多文件发布目录（39 个清单文件 + `cua-helper.json`，共 40 个文件，含 DLL 与本地化子目录）。

本插件是独立的本地/可发布 bundle，不改 `runtime/` 下任何包：

1. **`cordis.patch.yml`**
   - 插入行 `cua-wsl-helper`（本插件），在 Linux 上启用（并有 `dsh.bundle.platforms: ["wsl"]` 这层更强的门控）；
   - 覆盖 `ui-cua`：`disabled: false`、`config.enabled: true`，复用内置的 `cuaEnabled` 服务和权限/设置 UI；
   - 覆盖 `cua-windows`：`disabled: false`，`inject: [cuaEnabled, cuaWslHelper]`，`config.agentPreset: ptc`。多加的 `cuaWslHelper` 让 provider 等到 helper 缓存预置完成后再启动。
2. **`lib/index.js` + `lib/helper-cache.js`**
   - 插件在 WSL 上运行（非 WSL 抛错；bundle 层在非 WSL 根本不会被加载）；
   - 用 `ctx.subprocess` 调 `powershell.exe -NoProfile -NonInteractive -Command ...` 查询 Windows 架构与 `LocalAppData`，再用 `wslpath -u` 转成 WSL 路径，目标缓存目录与 provider 的 `prepareWsl()` 完全一致：`%LOCALAPPDATA%\DeepSeekHarness\cua\<sha256(exe)>\`；
   - 校验包内 `native/bin/win-<arch>/cua-helper.json`、exe 的 sha256、清单中每个文件的 sha256 和存在性；
   - 把完整 helper 目录（exe、DLL、`.config`、本地化子目录、`cua-helper.json`）预置到 `<cache>/<sha256>/`；首次用同目录 staging 后原子改名，已有目录按文件原子替换缺失或损坏项，完整文件直接复用，`chmod 0755` exe；
   - 完成后 `ctx.provide('cuaWslHelper', ...)`，内置 `cua-windows` provider 此时才继续准备并注册 CUA 服务；随后 helper 由 provider 通过 WSL interop 启动（`--serve` / `--bridge`，stdio 传输，不额外开放监听端口）。

`cua-provider-registry`、`frame-forwarding`、`app-cast`、`cua-animations` 等行保持内置 bundle 的配置，由 `cuaEnabled` 一并挂载。在 WSL Web 宿主上：`cua-animations` 没有 Linux 原生产物会自动空转；预览/动画所依赖的 Desktop shared texture 不存在，因此浏览器侧不会提供实时窗口预览。这些行不阻塞 CUA provider。若不需要它们，可在 profile 的 patch 中按 id 显式 `disabled: true`。

## 安装

### 从本地目录（当前推荐）

在 Web 的“插件”页选择“添加插件/本地目录”，指向本仓库目录，由 DSH 插件管理器完成 profile 依赖与 bundle 选择。无需构建，无需安装依赖。

也可以按 DSH profile 的本地 link 方式手动接入（本项目最初的部署方式）：

1. 把仓库目录放到 DSH 版本树内，例如 `<DSH_VERSION_TREE>/plugins/dsh-cua-wsl`；
2. 在 `$DSH_HOME/profiles/web/package.json` 中增加依赖：

   ```json
   "dsh-cua-wsl": "link:../../../plugins/dsh-cua-wsl"
   ```

3. 把 `"dsh-cua-wsl"` 加入 `dsh.profile.bundles`，建议紧跟 `"@deepseek-ai/dsh-web-app"` 之后，以便覆盖内置 CUA 行；
4. 在 `home/profiles/web/node_modules/dsh-cua-wsl` 建立指向 `../../../../plugins/dsh-cua-wsl` 的相对 symlink，并在 `pnpm-lock.yaml` 中加入同样的 `link:` importer 条目（如果不用 pnpm，可跳过这一步并让插件管理器处理依赖）；
5. 确保 DSH 安装中存在 `@deepseek-ai/dsh-cua-windows`（`dsh-web-app` 已依赖）；本插件把它声明为 peer 依赖，通过 DSH profile 的 runtime resolution 解析。

### 从 npm 安装（发布到 registry 后）

```sh
dsh plugin --profile web add dsh-cua-wsl
```

或在 Web 插件页搜索安装。安装后确认 `dsh-cua-wsl` bundle 处于启用状态；profile 若已运行且启用了 `dsh-hmr`，变更会自动热重载，否则由用户重启 DSH。

首次加载后日志应出现一行：

```text
dsh-cua-wsl: Windows CUA helper cache created|reused|repaired (40 files, helper sha256 88ec116e…)
```

### 停用与卸载

- **临时停用 CUA**（保留插件）：在 `home/profiles/web/cordis.patch.yml` 中覆盖 `ui-cua` 的 `config.enabled: false`，`cuaEnabled` 消失后 provider 行会卸载。
- **移除插件**：在插件页关闭/卸载 `dsh-cua-wsl`，或从 profile 的 `package.json` 依赖与 `dsh.profile.bundles` 中移除并重建 symlink/lockfile。
- **清理 Windows 缓存**（可选）：确认没有 DSH/helper 进程使用后，手动删除 `%LOCALAPPDATA%\DeepSeekHarness\cua\<sha256>\`。helper 升级后旧 sha256 目录不会自动删除，避免影响仍在运行的旧实例。

## 平台与前提

- **仅 WSL（Linux 进程）生效**：bundle 在 `package.json` 声明 `dsh.bundle.platforms: ["wsl"]`，`dsh-app-boot` 在非 WSL Host 会跳过整个 bundle 配置层（其他平台保持原样：macOS/Windows 用内置 provider，普通 Linux 不启用 CUA）。
- WSL 中 Windows interop 可用：`powershell.exe`、`wslpath` 在 `PATH` 中；`WSLInterop` 可用；当前 shell 里 `WSL_DISTRO_NAME`/`WSL_INTEROP` 或内核 `microsoft` 标记至少有一个（插件与 `dsh-native-command` 的 `isWsl()` 判定一致）。
- 当前安装包只随附 **win-x64** helper。WSL 跑在 Windows ARM64 上时 `native/bin/win-arm64` 不存在，插件会给出“读不到 helper manifest”的错误；需要上游发布 ARM64 payload 或另行指定 helperPath。
- Windows 侧无需 Node、DSH、Desktop；只写入 `%LOCALAPPDATA%\DeepSeekHarness\cua\<sha256>\` 目录。

## 模型要求

CUA 截图需要当前模型路由声明图片输入。未配置 `screenshotTarget` 时，DSH 会向 `llm.resolveModelInfo()` 查询：

- 已核对安装的 `@earendil-works/pi-ai` 目录中 `opencode-go/deepseek-v4.1-flash` 的 `input` 为 `["text","image"]`（profile 的 `llm-pi-ai` 只覆盖 `id`/`name` 时仍继承目录值），因此该默认路由可收图；
- 若切换到只声明 `text` 的模型，截图会返回 `MODEL_DOES_NOT_SUPPORT_IMAGES`。此时请换用图片模型，或在 profile 的 `cordis.patch.yml` 中为 `cua-windows` 行设置固定截图目标（会替换该行 config，需重述需要保留的字段）：

```yaml
- id: cua-windows
  config:
    agentPreset: ptc
    screenshotTarget:
      longEdge: 2048
      maxBytes: 2097152
```

## 安全默认值

- `ui-cua.enabled` 由本 bundle 设为 `true`（与在插件页手动开启等价），但 **“允许请求使用系统鼠标和键盘”默认关闭**：`blockSystemInput` 保持默认 `true`，模型只能使用窗口消息/后台输入，并可在 CUA 设置页看到该开关。需要系统键鼠时由用户在“插件 → 自动电脑操作”里手动开启。
- 应用访问授权仍由内置 `dsh-cua` 权限流程控制：首次选择应用会在对话中弹出允许/拒绝卡片；插件不会预置应用授权、不会写入凭据或权限存储。

### 关于“后台操作 / 不抢操作”

- 默认是**窗口级后台操作**：provider 读取目标窗口的 UI Automation 树、截取指定窗口，并优先用 UIA 的 `Invoke`/`Value` 等模式，或向目标窗口 `PostMessage` 发送键盘/鼠标消息。`useSystemInput` 省略或为 `false` 时不会移动真实鼠标指针、不会抢占系统键盘焦点；`blockSystemInput` 为 `true` 时模型甚至不能请求系统输入。
- 例外：`useSystemInput: true` 会使用系统键鼠队列（`SendInput`），要求目标窗口位于前台，可能干扰你正在进行的操作；`app.activate()`、`window.show()`、`launchApp()` 等动作也可能改变前台或窗口状态。UWP 键盘、UWP/WPF/WinUI 鼠标可能不接受后台消息，需要 UIA 动作或前台输入。
- **这不是 WSL 带来的隔离**：helper 仍然运行在同一个 Windows 用户会话/桌面。无论 DSH 原生跑在 Windows 还是 WSL，是否“不抢操作”取决于 provider 的输入方式（UIA/PostMessage vs 系统输入）和你的授权设置，而不是 DSH 放在 WSL 里。WSL 的作用是让 Linux 中的 DSH 通过 interop 调用 Windows helper。
- 为降低干扰：保持 `blockSystemInput` 开启；优先使用 `getAccessibilityTree()` + `invoke()`/`setValue()`；确需坐标点击或前台输入时再显式开启系统键鼠，并避开自己正在使用目标窗口的时段。

## 配置项

`cua-wsl-helper` 行支持可选配置（默认值即可用）：

```yaml
- id: cua-wsl-helper
  config:
    windowsPowerShellPath: powershell.exe # 与 cua-windows 的同名字段保持一致
    timeoutMs: 30000                      # 单次 Windows 查询/wslpath 超时
    graceMs: 3000                         # 子进程终止宽限
```

在 `home/profiles/web/cordis.patch.yml` 中覆盖该行即可；不要写死本机用户目录路径。

## 排障

1. 检查 WSL interop：

   ```sh
   powershell.exe -NoProfile -NonInteractive -Command "[Environment]::GetFolderPath('LocalApplicationData')"
   wslpath -u "$(powershell.exe -NoProfile -NonInteractive -Command "[Environment]::GetFolderPath('LocalApplicationData')" | tr -d '\r')"
   ```

2. 检查缓存目录：`<cache>/<sha256>/` 下应有 40 个 helper 文件（运行时还会多出 `dsh-cua-windows.log`），`cua-helper.json` 的 39 个文件 sha256 全部匹配；
3. 若 helper 已启动但操作失败，查看同目录 `dsh-cua-windows.log`；
4. 若启动日志报 `cannot read helper manifest`，检查 `@deepseek-ai/dsh-cua-windows/native/bin/win-<arch>/` 是否随包完整安装；
5. 若报 WSL 查询失败，检查 `powershell.exe` 是否在 `PATH`、WSL 是否禁用 interop、PowerShell 执行策略是否阻止命令。

## 性能与校验边界

- 每次插件加载/重载会调用一次 `powershell.exe` + 一次 `wslpath`；内置 `cua-windows` provider 的 `prepareWsl()` 随后还会再查询一次，因此启动会比原生 Windows 多一次 Windows interop 往返。缓存命中时只校验 40 个 helper 文件（约数 MB），不复制；首次创建或损坏修复时才写入。
- `cua-helper.json` 的 sha256 校验用于发现安装不完整/文件不一致，**不是独立签名验证**；helper 的 Authenticode 由 Windows 执行策略处理。
- 普通启动日志只记录状态、文件数与 helper sha256，不打印包含 Windows 用户名的完整缓存路径。

## 开发与测试

要求 Node.js 满足上表版本（本仓库在 Node `v24.22.3` 验证）：

```sh
npm test
# 或
node --test test/*.test.mjs
node --check lib/*.js test/*.mjs
```

测试不调用 Windows，只覆盖 WSL 检测、查询结果校验、清单/严格文件集验证、symlink 防护、缓存首次复制/幂等复用/损坏修复/哈希变化、中止信号等纯逻辑。完整环境（Windows interop、真实 DSH）的验证步骤见 [AGENTS.md](AGENTS.md) 与 [docs/validation-2026-12-16.md](docs/validation-2026-12-16.md)。

## 仓库与部署副本

本仓库是唯一真实源；DSH 树内的部署副本（如 `<DSH_VERSION_TREE>/plugins/dsh-cua-wsl`）只是镜像，不要直接修改。每次修改流程：

1. 在本仓库修改并运行测试/检查；
2. 按本批改动更新版本号与 `CHANGELOG.md`（见 [AGENTS.md](AGENTS.md) 版本规则），提交并打 `vX.Y.Z` tag；
3. 把当前分支与版本 tag 推送到 `origin`（同一批改动一起推送）；
4. 把仓库工作树同步到部署副本（排除 `.git`）：

   ```sh
   rsync -a --delete --exclude .git ./ <DSH_VERSION_TREE>/plugins/dsh-cua-wsl/
   ```

5. 在部署环境复核（`dsh --profile web --dump-config`，必要时做真实 WSL/Windows 冒烟）。

## 上游依赖与维护点

与本项目目标相近的 DSH 生态项目、重合度与可借鉴点见 [docs/RELATED.md](docs/RELATED.md)。

这个插件依赖 0.3.0-rc.2 的几个上游事实，升级后需要重新核对：

- `dsh-web-app/cua.patch.yml` 中的行 id 与结构：`ui-cua`、`cua-runtime` group 的子行 `cua-provider-registry` / `cua-windows`，以及 `inject: [cuaEnabled]` 的 group 过滤行为；
- `@deepseek-ai/dsh-cua` 的 `cuaEnabled` / `cuaInputPreference` 服务约定与 `ui-cua` 配置 schema；
- `@deepseek-ai/dsh-cua-windows` 的 WSL 流程：`prepareWsl()` 的 PowerShell 查询脚本与缓存目录、`retainWslHelper()` “只复制 exe 且不清理同目录其他文件”的行为、stdio 传输与 provider 启动参数；
- `@deepseek-ai/dsh-cua-windows` 的 helper 文件布局（`native/bin/win-<arch>/cua-helper.json`、`dsh-cua-windows.exe`）与 `cua-helper.json` 的 schemaVersion 1；
- `dsh-app-boot` 的 `dsh.bundle.platforms: ["wsl"]` 支持与本地链接插件的 runtime resolution（本插件把 `@deepseek-ai/dsh-cua-windows` 声明为 peer 依赖以解析到 DSH 运行时中的包）。

如果上游以后让 `retainWslHelper()` 直接复制整个多文件目录，或正式支持 WSL CUA，本插件就可以退役，只保留 `ui-cua.enabled: true` 与 `cua-windows` 的平台门控放宽。若上游更改上述任一行为，插件应显式报错或更新，而不是静默改成安装 Windows DSH。

## 许可证

[MIT](LICENSE)
