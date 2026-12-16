# 验证记录（2026-12-16）

## 验证环境

- DSH `0.3.0-rc.2`（独立版本树）
- Node.js `v24.22.3`
- WSL2（Linux 内核带 `microsoft-standard-WSL2` 标记），Windows interop 可用
- Windows CUA helper：`@deepseek-ai/dsh-cua-windows` `native/bin/win-x64`
  - `dsh-cua-windows.exe` sha256：`88ec116ee1d9a4d8690d9acc09cd06139d38810412daafa489598313398836c1`
  - payload：40 个文件（`cua-helper.json` 清单列出 39 个文件 + 清单自身）
- 模型：`opencode-go/deepseek-v4.1-flash`（pi-ai 目录声明 `input: ["text","image"]`）

## 验证结果

| 检查 | 方法 | 结果 |
|---|---|---|
| 插件单元测试 | `node --test test/*.test.mjs` | 12/12 通过：WSL 检测、Windows 查询 JSON 校验、源目录选择、清单/严格文件集校验、symlink payload 拒绝、首次完整复制、幂等复用、损坏修复、hash 变化新目录、symlink 缓存替换/目录拒绝、中止信号 |
| 语法与 JSON | `node --check lib/*.js test/*.mjs`；解析 `package.json`、`locale/*.json` | 通过 |
| DSH 展示元数据 | 用 `@deepseek-ai/dsh-app-boot` 的 `readPluginMeta` 解析本地链接包 | 返回 en/zh `title` 与 `description`，SVG 图标以 `data:image/svg+xml;base64,...` 解析成功，无诊断错误 |
| npm 打包清单 | `npm pack --dry-run --json` | `dsh-cua-wsl@0.1.1`；13 个文件：`lib/index.js`、`lib/helper-cache.js`、`cordis.patch.yml`、`locale/en.json`、`locale/zh.json`、`icon.svg`、`README.md`、`CHANGELOG.md`、`LICENSE`、`docs/RELATED.md` 与 `docs/validation-2026-12-16.{md,log}`；不包含测试和本地文件 |
| bundle 平台门控 | 调用 DSH `dsh-app-boot` 的 `assertBundlePlatform(['wsl'], ...)` | WSL 环境变量标记或内核 `microsoft` 标记时加载；普通 Linux、win32（即使带 WSL 标记）、darwin 均以 `UnsupportedBundlePlatformError` 跳过 |
| 真实 payload 首次预置/复用（原始部署环境） | 用运行环境中的 helper payload 对临时缓存调用 `prepareHelperCache` | 首次 `created:true, fileCount:40`；写入运行日志后二次 `reused:true, repaired:[]`，日志保留，exe mode 755，无 staging 残留 |
| 配置导出（原始部署环境） | `dsh --profile web --dump-config` | exit 0，stderr 0 字节；`ui-cua` 为 `disabled:false` / `enabled:true`；`cua-windows` 位于 `cua-runtime` group 内、`disabled:false`、`inject:[cuaEnabled,cuaWslHelper]`、`config.agentPreset:ptc`；`cua-wsl-helper` 行存在 |
| 热加载与缓存（原始部署环境） | 修改 profile manifest 后观察运行中的 Web 实例（`dsh-hmr`） | 自动加载新 bundle；`%LOCALAPPDATA%\DeepSeekHarness\cua\88ec116e…c1\` 预置 40 个 helper 文件；`cua-helper.json` 中 39 个文件 sha256 全部匹配；helper 日志显示共享服务已启动；DSH 实例保持运行、未被重启或终止 |
| 真实 CUA 只读调用（原始部署环境） | 通过 `cua_run_code` 执行 `cua.getCapabilities()`、`cua.listApps()` | 成功：`platform:'windows'`、`accessibility:true`、`screenRecording:true`、`systemInput:false`、`keyboard:['window']`、`sessionLocked:false`；`listApps` 返回 9 个运行中应用（记录中不列应用名称） |
| 用户授权应用级冒烟（原始部署环境） | 用户授权后通过 CUA 选择记事本、截图并输入文本 | 成功：截图显示记事本正文为 `hello from DSH on WSL`（状态栏 21 个字符，UTF-8）；应用授权、窗口选择、截图、文本输入均完成（未区分输入投递方式） |
| 路径与隐私审计 | 扫描新增文件中的用户主目录绝对路径、凭证特征、个人桌面信息 | 插件与仓库文档无用户主目录绝对路径、无凭据、无桌面应用名称或截图；验证记录只保留聚合结果 |
| 对抗性审查与加固 | 只读子代理审查 `lib/`、patch、测试与上游依赖（安全 + 性能） | 无 High/安全阻断；修复：校验后写入同一字节（TOCTOU）、严格文件集/symlink 防护、配置边界、清理错误保留、取消信号、正常日志去路径；保留已知性能项：启动时与上游 `prepareWsl()` 重复查询一次 Windows，文件阶段整体超时未做；加固后随 `0.1.1` 发布 |

完整命令输出摘要见 [validation-2026-12-16.log](validation-2026-12-16.log)。

## 说明与未覆盖项

- 原始部署通过 DSH profile 的本地 link 接入；运行中的应用由 `dsh-hmr` 自动加载，因此本次验证没有重启生产 DSH。
- 应用级冒烟只验证了记事本（应用授权、窗口截图、文本输入）；其他应用（UWP、需要前台/系统键鼠的应用）的效果取决于目标应用和用户的授权设置，未逐一验证。
- 截图与输入使用模型路由的图片输入能力；未单独测试配置 `screenshotTarget` 的固定目标路径。
- 未测试 Windows ARM64 WSL（当前 payload 仅含 win-x64）。
- 测试均在 Node 24.22.3 / DSH 0.3.0-rc.2 上完成；升级 DSH 或 helper 后按 README 的“上游依赖与维护点”重新核对。

## 复现命令

```sh
node --test test/*.test.mjs
node --check lib/*.js test/*.mjs
npm pack --dry-run
```

真实 WSL/Windows 冒烟需要可用的 Windows interop、Windows 上的 `powershell.exe`/`wslpath`，以及支持图片输入的模型；应用访问需要在 DSH 对话中由用户授权。
