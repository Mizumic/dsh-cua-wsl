# Changelog

本项目的显著变更记录在此。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

## [0.1.4] - 2026-12-17

### Changed

- 公开 README 重写为面向外部用户的通用安装指南：使用 `$HOME` / `PLUGIN_DIR` / `<web-profile>` 等通用占位符，通过 DSH `plugin_manager` 或 Web **插件 → 添加插件 → 本地目录** 安装，不依赖特定版本树、主目录或 profile 布局；移除本机默认模型与缓存 hash 等环境信息，并修正“用户 / Agent / 当前 DSH 实例”等身份与对象措辞。

### Removed

- 公开 README 删除尚未可用的「从 npm 安装」小节。
- 内部维护约定不再随公开仓库发布：移除公开 README 中的「仓库与部署副本」小节；本地 `AGENTS.md` 保留但加入 `.gitignore`，后续版本不再跟踪。

## [0.1.3] - 2026-12-16

### Changed

- README 将「给 Agent」与「给 Agent 的一键命令」移入「安装」一节（作为安装章节开头的子节），使 Agent 安装说明与安装步骤放在一起。

## [0.1.2] - 2026-12-16

### Added

- README 新增独立的「给 Agent」介绍与「给 Agent 的一键命令」：说明 Agent 安装/启用/验证本插件的步骤、安全边界与复制即可发送的提示词。

## [0.1.1] - 2026-12-16

### Added

- 新增 `docs/RELATED.md`：先界定本项目“WSL 启用内置 CUA provider + helper-only 缓存预置”的定位，再按重合度整理 DSH 生态中相关项目与可借鉴点，并在 README 增加入口。

### Fixed

- 缓存预置加固：每个源文件只读取一次，校验后写入同一份字节（消除校验与复制之间的 TOCTOU）；源 payload 严格拒绝清单外文件和符号链接。
- 缓存目标文件与缓存目录拒绝符号链接，写入前确认真实路径位于缓存根内；修复/首次复制不再重复读取源文件。
- 配置项校验：`windowsPowerShellPath` 去首尾空白，`timeoutMs`/`graceMs` 校验为正整数且不超过 `2147483647`；非法值给出明确错误。
- `runCommand` 清理失败时保留原始错误作为 cause；文件校验/哈希/写入阶段响应中止信号。
- 正常 info 日志不再输出完整缓存路径（避免泄露 Windows 用户名）；文档补充性能、校验边界（清单校验非签名验证）说明。
- 测试由 8 个增至 12 个：新增清单外文件、symlink payload、symlink 缓存替换/目录拒绝、已中止信号用例。

### Changed

- 文档补充“后台操作 / 不抢操作”的边界说明：默认窗口级 UIA/PostMessage 不移动真实指针、不抢焦点，但系统输入（`useSystemInput`）、激活/显示/启动动作可能影响前台，且这不是 WSL 本身的隔离。
- `AGENTS.md` 与 README 明确：本地仓库是唯一真实源，每次修改先提交 git，再同步到 DSH 树内部署副本并在部署环境复核。
- 版本管理流程：每次对外更新按 SemVer（`X.Y.Z`）同步更新 `package.json.version` 与 `CHANGELOG.md`；同一批改造与测试完成后统一提交、打 `vX.Y.Z` tag 并推送。`0.1.0` 之后的文档、RELATED、加固与测试合并为本版本 `0.1.1`。

## [0.1.0] - 2026-12-16

### Added

- 首个公开版本：面向 DSH `0.3.0-rc.2` 的本地 bundle `dsh-cua-wsl`。
- 在 WSL 中复用内置 `ui-cua` 与 `cua-windows` provider，通过 `dsh.bundle.platforms: ["wsl"]` 限定仅 WSL 生效。
- 通过 `powershell.exe` 与 `wslpath` 查询 Windows 架构与 `LocalAppData`，校验 `cua-helper.json` 及全部 helper 文件后，把 40 个文件的 payload 预置到 `%LOCALAPPDATA%\DeepSeekHarness\cua\<sha256(exe)>\`。
- 缓存预置支持首次原子发布、幂等复用、逐文件损坏修复、sha256 变化时自动使用新目录，并保留并行运行的 helper 日志。
- 插件通过 `cuaWslHelper` 服务让内置 `cua-windows` provider 等待缓存就绪后再启动；不修改 DSH `runtime/` 下的任何包。
- 补充 `locale/en.json`、`locale/zh.json` 展示元数据、原创 `icon.svg`、`LICENSE`、`CHANGELOG.md`、`AGENTS.md` 与验证记录。

### Verified

- 单元测试 8/8；真实 payload 首次预置、幂等复用与升级 hash 新目录验证。
- 非 WSL（普通 Linux、win32、darwin）跳过 bundle；WSL 加载。
- 在运行中的 DSH 0.3.0-rc.2 Web 实例中通过 HMR 加载，写入 Windows 缓存 40 个文件（39 项清单 sha256 全部匹配）。
- 实际 CUA 调用成功：`cua.getCapabilities()`、`cua.listApps()`；用户授权后对记事本完成窗口选择、截图与文本输入 `hello from DSH on WSL`。

### Notes

- 非官方 WSL 组合，依赖上游 `@deepseek-ai/dsh-cua-windows` 的 WSL 准备流程与 `dsh-web-app` 的行 id；DSH/helper 升级后需要重新核对，详见 README 的“上游依赖与维护点”。
- 当前随附 helper 仅覆盖 Windows x64。
