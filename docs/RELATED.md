# 相关项目与边界（RELATED）

本文记录 2026-12-16 对 DSH 生态中与本项目目标相近项目的调研，用于判断本项目是否重复造轮子、哪些项目值得借鉴。外部项目信息以其 README/页面为准，后续可能变化；本仓库不依赖、也不集成它们。

## 先明确本项目做什么

一句话：**`dsh-cua-wsl` 是给“运行在 WSL 的 DSH”使用内置 Windows Computer Use（CUA）provider 的薄启用/缓存预置层，不是新的 CUA 驱动、MCP server 或工具集。**

它只做三件事：

1. **仅 WSL 加载**：`package.json` 声明 `dsh.bundle.platforms: ["wsl"]`；其他平台跳过整个 bundle。
2. **重新打开内置行**：`cordis.patch.yml` 把内置 `ui-cua` 设为 `disabled: false` / `enabled: true`，把 `cua-windows` 设为 `disabled: false`、`inject: [cuaEnabled, cuaWslHelper]`，复用内置 CUA 的 UI、权限审批、工具注册与协议。
3. **补齐上游的缓存缺口**：用 `powershell.exe` + `wslpath` 查询 Windows 架构与 `LocalAppData`，校验 `@deepseek-ai/dsh-cua-windows` 包里的 `cua-helper.json` 和全部文件后，把完整多文件 helper 目录（当前 40 个文件：exe、DLL、配置、本地化资源、清单）预置到 `%LOCALAPPDATA%\DeepSeekHarness\cua\<sha256(exe)>\`。上游 `retainWslHelper()` 只复制 exe，不复制同目录 DLL；预置完成后，启动、UIA 树、截图、输入、授权、stdio bridge 全部交给内置 provider。

它**不做**：

- 不实现 UI Automation、截图、输入、窗口管理或审批逻辑；
- 不新增模型工具、不提供 MCP server、不做独立桌面驱动；
- 不要求在 Windows 安装 Node、DSH、Python、.NET SDK 或 cua-driver；
- 不修改 DSH `runtime/` 下的任何包；
- 不支持普通 Linux 桌面、原生 macOS 或原生 Windows 桌面。

因此判断“同类项目”的标准是：**DSH 运行在 WSL + 复用 DSH 内置 CUA provider/UI/审批 + Windows 侧只需要 helper（或等价原生 payload）+ 不另起 MCP/独立驱动/工具层**。缺少任一核心条件，就只是部分重合或相邻项目。

## 对比

### 1. 直接相关：DSH 内置实现

| 项目 | 形态 | 与本项目的关系 |
|---|---|---|
| `@deepseek-ai/dsh-cua-windows`（DSH 0.3.0-rc.2 内置） | 内置 Windows CUA provider，源码已包含 `prepareWsl()`、`retainWslHelper()` 与 WSL stdio 传输路径 | **直接重合的上游本体**。它只差“WSL 缓存只复制 exe、不复制多文件 DLL 目录”这一处；本项目是围绕该缺口的薄适配层。若上游改为复制完整 helper 目录或提供单文件 helper，本项目即可退役。 |
| `@deepseek-ai/dsh-cua` / `dsh-computer-use` / `dsh-cua-mcp` | 内置 CUA 共享层、provider 注册与最小 MCP 组合参考 | 本项目复用 `ui-cua` 与 `cua-windows` 的组合；`dsh-cua-mcp` 是“无 UI/mcp 组合”的参考，不是 WSL 方案。 |

官方文档提到从 DSH `0.3.0-rc.3` 起自动电脑操作默认开启（[自动电脑操作](https://api-docs.deepseek.com/zh-cn/guides/computer_use/)），但默认开启不等于 WSL 平台门控或 helper 多文件缓存问题已解决；升级 DSH 时仍需按 README 的“上游依赖与维护点”核对。

### 2. 架构相近或部分重合的第三方项目

| 项目 | 形态与运行前提 | 与我们的重合/差异 | 可借鉴点 |
|---|---|---|---|
| [q18857450491-ux/wsl-computer-use-mcp](https://github.com/q18857450491-ux/wsl-computer-use-mcp) | 跑在 WSL 的 Node MCP server，通过 `powershell.exe` 调 Windows UIA/`user32.dll`，20 个工具（语义 UIA 模式 + 坐标模式） | **架构最接近**：也是“WSL 发起、Windows 执行、无需 Windows DSH”。但不是 DSH bundle，不接内置 provider/UI/授权；坐标模式会移动真实鼠标/抢焦点；每次调用需 PowerShell 编译 P/Invoke，有额外延迟。 | 证明“WSL 侧调 powershell.exe 即可触达 Windows 桌面”的路线；我们已用它做查询，但控制面坚持内置 native helper 的 stdio 协议。 |
| [Hutusion/dsh-cua](https://github.com/Hutusion/dsh-cua) | Windows 上的 MCP server + agent skill（Python ≥3.10、Windows x64、交互桌面），支持任意 stdio MCP 客户端（含 DSH） | 不是 DSH 插件，不启用内置 CUA provider；需要 Windows Python + MCP 客户端配置，不支持仅 WSL helper 缓存。 | **人类共存策略**：UIA 元素动作不抢焦点；最近有人输入时等待/`user-active` 拒绝；跨 agent 互斥与操作回执。若未来增加策略层，可作为参考，但更适合独立可选插件或上游 provider 功能。 |
| [qphotoai/dsh-computer-use-windows](https://github.com/qphotoai/dsh-computer-use-windows) | 面向原生 Windows 的 DSH Computer Use 插件，基于 `cua-driver`，要求 Windows 11、Node 24、cua-driver 守护进程 | 不是 WSL 方案；需要 Windows 侧 DSH/Node/cua-driver，且不启用内置 `cua-windows` provider。 | 工具面/审批体验的产品化参考。 |
| [hfyydd/dsh-cua](https://github.com/hfyydd/dsh-cua) | DSH 插件，封装 `cua-driver`（14 个工具），自带 Windows x86_64 驱动二进制；macOS/Linux 走对应平台驱动 | 依赖外部 `cua-driver` 守护进程，不是“内置 provider + helper-only”，也不解决 WSL 控制 Windows 应用。 | 动作可验证、快照过期 fail-closed、审批面板等交互设计。 |
| [wb1936/Desktop-Computer-Use](https://github.com/wb1936/Desktop-Computer-Use) | Windows 自包含 C# MCP server（DCU）；默认后台输入，虚拟光标、focus guard，可选前台/游戏输入 | 不是 DSH 插件、不是 WSL 专用；部分 UIA provider 仍可能激活应用，可选 UIA 文本回退可能短暂抢焦点。 | **后台输入默认 + 焦点保护** 的思路，与本项目依赖的内置 provider 默认行为一致。 |

### 3. 相邻但不属于本项目范围

| 项目 | 为什么不是同类 |
|---|---|
| [Mrkennyhungry/dsh-cua](https://github.com/Mrkennyhungry/dsh-cua) | 原生 Windows DSH 桌面自动化插件（UIA、OCR、YOLO、浏览器、视觉定位）；要求 Windows 10/11、Windows Node ≥22、uv/Python 3.11、Edge。它是“在 Windows DSH 上另做一套 CUA 工具”，不解决 WSL 启用内置 provider，并引入本项目刻意避免的 Windows 运行时。 |
| [CursorTouch/Windows-MCP](https://github.com/CursorTouch/Windows-MCP) | Windows MCP server（Python 3.14+，Windows 10/11 上运行），功能广；不是 DSH 插件，也不以 WSL/仅 helper 为目标。 |
| [microsoft/Hybrid-Computer-Use](https://github.com/microsoft/Hybrid-Computer-Use) | 跨平台 MCP server（Go core；Windows provider 使用 UIA3/Win32）；面向专用桌面/VM，会向已登录桌面发送真实输入，不是 DSH 插件，也不是 WSL helper-only 方案。 |
| [Mooling0602/dsh-cua-linux](https://github.com/Mooling0602/dsh-cua-linux)、[zerodegress/dsh-cua-linux](https://github.com/zerodegress/dsh-cua-linux)、[ethanrise/dsh-cua-linux](https://github.com/ethanrise/dsh-cua-linux) | DSH 的 Linux 桌面后端（X11/XWayland/XTEST 等）；控制 Linux GUI 应用，不是 WSL 下操作 Windows 应用。 |
| [yang-yizhe/dsh-cua-guard](https://github.com/yang-yizhe/dsh-cua-guard)、[Lin928rain/DSH-CUAAutoApprove](https://github.com/Lin928rain/DSH-CUAAutoApprove) | DSH CUA 的安全门禁/审批中间件；属于可叠加的策略层，不解决 WSL 启用或缓存预置。 |
| [Big-Dao/dsh-plugin-wsl-env](https://github.com/Big-Dao/dsh-plugin-wsl-env)、[cccjj55/dsh-plugin-wsl](https://github.com/cccjj55/dsh-plugin-wsl) | 让 **Windows 上的 DSH** 调用 WSL 的 shell/文件系统，方向相反：不是“WSL 里的 DSH 控制 Windows GUI”。 |

## 结论

- **没有找到完全同类的第三方项目**：在“DSH-in-WSL + 复用内置 CUA provider + Windows 侧仅原生 helper”这个交集上，当前只有本项目；唯一直接重合的是上游 `@deepseek-ai/dsh-cua-windows` 的 WSL 支持（本项目补其多文件缓存缺口）。
- **长期最有价值的方向是上游化**：若上游 `retainWslHelper()` 改为保留完整 helper 目录或提供单文件 helper，本项目可作为过渡兼容层退役。
- **可结合但不宜混入核心的优点是“人类共存策略”**（Hutusion/dsh-cua、DCU 的 `user-active` 让路、focus guard、跨 agent 互斥）。本项目当前坚持薄层定位：只启用内置 provider；策略类能力若要做，应作为独立可选插件或上游 provider 特性，而不是在这里重写 CUA 引擎。
- **不建议合并原生 Windows DSH CUA 插件**：它们依赖 Windows 运行时（Node/Python/uv/cua-driver）或各自驱动/工具层，与“Windows 侧只有 helper 文件、复用内置 provider”的核心约束冲突。
