# AGENTS.md — dsh-cua-wsl

面向在本仓库工作的 Agent。通用安全与协作红线以当前工作环境的 `AGENTS.md` / 用户指令为准；本文件是仓库级补充。

## 1. 项目定位

`dsh-cua-wsl` 是一个 **DSH（DeepSeek Harness）bundle 插件**，只面向 **WSL**：让运行在 WSL 的 DSH 通过 WSL interop 使用 Windows 原生 CUA helper，不安装 Windows 侧 Node/DSH/Desktop。

核心原则：不改 DSH `runtime/` 下的包；只通过 DSH 的插件/bundle 机制（`package.json`、`cordis.patch.yml`、Cordis 服务与 profile 配置）接入。

## 2. 目录结构

| 路径 | 职责 |
|---|---|
| `package.json` | npm/DSH bundle 清单：版本、`engines.dsh`、peer 依赖、`dsh.bundle`、`exports`、`files` |
| `cordis.patch.yml` | bundle patch：插入 `cua-wsl-helper`，覆盖内置 `ui-cua` 与 `cua-windows` 行 |
| `lib/index.js` | 插件入口：WSL 检查、解析 `@deepseek-ai/dsh-cua-windows`、调用 powershell/wslpath、`ctx.provide('cuaWslHelper')` |
| `lib/helper-cache.js` | WSL 检测、Windows 查询结果解析、清单/哈希校验、缓存预置与幂等修复 |
| `locale/en.json`、`locale/zh.json` | 插件管理页展示标题与描述（`meta.title` / `meta.description`） |
| `icon.svg` | 原创插件图标（36×36，透明背景，自包含 SVG） |
| `test/helper-cache.test.mjs` | `node:test` 单元测试，不依赖 Windows |
| `docs/validation-2026-12-16.md`、`docs/validation-2026-12-16.log` | 验证记录与证据摘要 |
| `README.md`、`CHANGELOG.md`、`LICENSE` | 公开文档、版本记录、MIT 许可证 |

## 3. 硬性约束（改动前先读）

1. **保持仅 WSL 生效**：`package.json` 的 `dsh.bundle.platforms` 必须是 `["wsl"]`，`cordis.patch.yml` 的 `cua-wsl-helper` 行保留 `process.platform !== 'linux'` 守卫。不要把改动扩散到原生 Windows/macOS/普通 Linux，也不要修改其他平台内置行。
2. **不修改 DSH runtime**：需要 DSH 运行时能力时通过 peer 依赖 / runtime resolution / Cordis 服务；不要复制或改写 `@deepseek-ai/*` 包，不要写死其绝对安装路径。
3. **路径与配置**：仓库内不写死个人主目录或机器绝对路径；配置示例用相对路径、`$DSH_HOME`、`%LOCALAPPDATA%` 或环境变量。文档与日志不泄露用户名、Windows 桌面应用清单、截图等内容。
4. **隐私与凭据**：不把 API key、token、密码、cookie、私钥、带凭据的 Git URL 写入代码、日志、文档、测试或 commit；测试/文档只记结果与状态，不记用户桌面内容。
5. **发布与 Git**：不要在未获用户明确指令时执行 `git push`、强推、创建 GitHub 仓库、`npm publish`、打 tag 或发布 release；不要改写已发布历史。本地 commit 可作为版本备份，但公开操作必须经用户确认。
6. **不干扰生产 DSH**：不要重启、终止用户的生产 DSH 实例；部署/验证优先使用隔离环境或由用户手动重启。若 HMR 正在运行，修改 profile 配置可能自动生效，改动前说明影响。
7. **缓存预置行为**：必须校验 `cua-helper.json` 与所有清单文件 sha256；保持首次 staging + 原子改名、已有目录逐文件原子修复、完整文件复用、exe `chmod 0755`。不要删除同目录运行时文件（如 `dsh-cua-windows.log`），不要自动清理其他 sha256 缓存目录，不要写入半文件。
8. **与上游保持一致**：`lib/index.js` 的 PowerShell 查询脚本、缓存目录（`%LOCALAPPDATA%\DeepSeekHarness\cua\<sha256(exe)>\`）必须与 `@deepseek-ai/dsh-cua-windows` 的 `prepareWsl()` / `retainWslHelper()` 一致；升级 DSH 后先读上游源码再改。
9. **元数据完整**：改动 `files` 时同步检查 `exports`、locale、icon、`LICENSE`、`README`；不要让 npm 包漏掉运行文件或展示资源。

## 4. 开发与验证

本地测试（不要求 Windows）：

```sh
npm test
# 等价于 node --test test/*.test.mjs
node --check lib/*.js test/*.mjs
```

改动包内容/元数据前检查打包清单：

```sh
npm pack --dry-run
```

需要真实 WSL/Windows 环境时的验证清单（需用户配合授权）：

1. 启动日志出现 `dsh-cua-wsl: Windows CUA helper cache created|reused|repaired at ... (40 files, helper sha256 ...)`；
2. `%LOCALAPPDATA%\DeepSeekHarness\cua\<sha256(exe)>\` 下有 40 个 helper 文件，`cua-helper.json` 的 39 个文件 sha256 匹配；
3. 运行中的 DSH Web 中调用 `cua.getCapabilities()`（`platform: windows`）和 `cua.listApps()`；
4. 在用户授权下对记事本完成窗口选择、截图和一次安全文本输入/点击；
5. 第二次启动应复用缓存（`reused`），不重复写入；
6. 非 WSL 平台（普通 Linux、win32、darwin）应跳过整个 bundle 层；可在 DSH `dsh-app-boot` 中核对 `assertBundlePlatform(['wsl'], ...)` 行为。

修改本仓库后，如果本机部署了 DSH 树内副本（例如 `<DSH_VERSION_TREE>/plugins/dsh-cua-wsl`），需要把变更同步到该部署副本并重新验证；部署副本不是另一个独立版本。修改插件 manifest 的 DSH 兼容范围前，先核对实际运行的 DSH 版本并用真实 DSH 启动/dump-config 验证。

## 5. 版本与发布

- 版本遵循 SemVer：破坏性行为、上游兼容范围变化 → 升 minor 或 major（0.x 阶段仍以 CHANGELOG 说明）；兼容修复/文档 → patch。
- 每次公开变更同步更新 `CHANGELOG.md` 与 `package.json.version`。
- `engines.dsh` 使用当前验证版本为下界并保留 prerelease（例如 `>=0.3.0-rc.2 <0.4.0-0`）；不要把未验证的 DSH 版本写进兼容范围。
- 发布前检查：`npm test`、`node --check`、`npm pack --dry-run` 核对文件清单、路径/密钥审计（扫描用户主目录绝对路径与凭据特征）、`git status` 干净；提交并创建 `vX.Y.Z` tag 需用户确认是否推送。
- `git push`、创建 GitHub 仓库、`npm publish` 只在用户明确要求时执行。

## 6. 上游升级核对点

DSH 或 `@deepseek-ai/dsh-cua-windows` 升级后逐项核对：

- `dsh-web-app/cua.patch.yml` 是否仍包含 `ui-cua`、`cua-runtime` group 及 `cua-windows` 子行，`inject: [cuaEnabled]` 过滤是否保留；
- `@deepseek-ai/dsh-cua` 的 `ui-cua` 配置字段（`enabled` 等）与 `cuaEnabled` / `cuaInputPreference` 服务是否变化；
- `@deepseek-ai/dsh-cua-windows` 的 `prepareWsl()` 查询脚本/缓存路径、`retainWslHelper()` 是否仍只复制 exe、stdio 传输和 helper 启动参数；
- helper payload 布局与 `cua-helper.json` schemaVersion、文件数量、架构目录；若上游开始复制整个目录或正式支持 WSL，评估让本插件退役；
- `dsh.bundle.platforms`、`dsh-app-boot` 的 profile runtime resolution 与 peer 解析行为。

遇到无法绕过的上游阻塞时，在 `docs/` 记录证据与备选方案，不要静默改成安装 Windows DSH。
