# 灵枢热插拔模块

[English](hot-modules.md)

0.3.0 的核心不附带任何业务模块。Handoff、项目记忆、灵枢 PTC 和 Skydive 均使用下述原生模块接口。发行包中运行 `node stage-modules.mjs --profile web`，或将所需文件放进「本机模块目录」。开发包的 `examples/` 含轻量示例。

安装支持热插拔的 `dsh-swarm` 一次后，模块就可以单独交付。功能中心管理当前 DSH 配置，修改立即影响使用它的所有会话。日常启停、安装、替换和卸载无需重新构建主插件或刷新页面。

## 在功能中心试一遍

1. 在 DSH Web 会话顶部点「灵枢功能中心」，也可以在右侧栏点「＋ → 灵枢」。
2. 点「安装模块」。选择已放入本机目录的「任务清单」，或拖入一个 `.lingshu.json` 文件。预览显示版本、作者声明、能力、依赖和内容指纹。如有技能，可展开核对提供给 AI 的指引全文。点「确认安装」后模块仍处于停用状态。
3. 点「启用」。在文本框里粘贴下面三行，点「整理清单」。应看到两项任务，第二项保留勾选状态。
4. 回到目录，切换「任务清单」右侧开关。停用后其命令、AI 工具和技能都会撤下。重新启用后可以继续使用。
5. 如需卸载，点开模块，选择「卸载 → 确认卸载」。外部模块会从当前配置中删除安装副本，原文件不变。原包仍在本机目录时，可从安装页重新安装。

```text
检查接口
- [x] 添加测试
检查接口
```

可在命令栏输入 `/lingshu` 查看入口，或输入 `/lingshu task-list 整理需求`。预设支持技能时可用 `/lingshu-task-list`。在 **灵枢 · PTC** 中，AI 只在当前 SDK 已声明对应工具时使用下列程序。

```ts
inspect(await tools.lingshu_task_list({ input: "检查接口\n添加测试\n检查接口" }))
```

已在运行的模型步骤可能持有旧的工具声明。下一步应重新检查可用工具。没有任何管理操作会被注册为 AI 工具。管理请求限工作区所有者。

## 选择模块类型

| | 轻量模块 | 本机原生模块 |
| --- | --- | --- |
| 适合 | 文本处理、格式转换、检查清单、报告生成 | 工作区读写、Git、宿主服务、自定义 React 界面 |
| 输入 | 表单中声明的字符串 | 模块自己的命令、RPC 和经授权的宿主服务 |
| 界面 | 自动生成的表单、结果和复制按钮 | 自定义 React 组件和可选样式 |
| 安装 | 选文件、拖放，或从可安装列表选择 | 先放入宿主本机的 `inbox`，再在功能中心选择并核对指纹 |
| 执行 | 独立 Worker 中的 QuickJS/WASM，无宿主 API 注入 | 在宿主和浏览器中运行，拥有相应进程的权限，必须信任来源 |

轻量模块只收取你或模型传入的字段。模块返回的文字和技能指引可能影响后续模型判断，分享敏感资料前要核对输入。内容指纹是规范化模块的 SHA-256，只能用于确认内容是否变化，无法证明作者身份。

## 独立开发

可在本仓库的 `packages/dsh-swarm` 目录操作，也可以解压独立开发包，在 `lingshu-module-kit` 目录操作。使用 Node.js `^24.22.3 || >=26.13.1`。独立包自带跨平台编译器，无需安装 DSH 或 npm 依赖即可打包。主插件只需在最终使用模块的机器上安装。

将模块目录与解压后的 `lingshu-module-kit` 并排放置，或把环境变量 `LINGSHU_MODULE_KIT` 设为开发包根目录。可直接进入模块目录执行 `npm run build`，也可以用 `npm run build -- --stage web` 同时送到本机目录。打包不依赖主插件源码。新建模块自带这个入口，`module.json` 的 `version` 决定交付版本。

### 轻量模块

```sh
npm run module:new -- clean-notes "整理笔记" --tool --skill
npm run module:pack -- extensions/clean-notes
```

第一条命令创建独立源码目录，已有目录不会覆盖。第二条只编译该模块，打印文件路径和指纹。将 `extensions/clean-notes/dist/` 下生成的 `.lingshu.json` 拖进功能中心即可。也可以直接执行 `node scripts/modules.mjs new ...` 和 `node scripts/modules.mjs pack ...`。

| 文件或选项 | 用法 |
| --- | --- |
| `module.json` | 编辑标题、版本、说明、依赖、表单、工具与技能。模块 ID 使用小写字母、数字和短横线，以字母开头，最多 52 个字符 |
| `main.ts` | 默认导出一个同步函数，参数是表单字段对象，返回字符串。每次调用使用新的运行环境 |
| `--tool` | 提供 `lingshu_<id>` 形式的工具，短横线会转换成下划线。工具说明来自模块描述 |
| `--skill` | 提供 `lingshu-<id>` 技能。根据实际业务修改 `skill.description` 和 `skill.content` |
| `--dir <父目录>` | 自定义源码父目录，仅用于 `module:new` |
| `--out <目录>` | 自定义输出位置，仅用于 `module:pack` |

例如，在 `main.ts` 中将每一行转换为去重后的引用列表。

```ts
export default function transform({ input }: { input: string }): string {
  const lines = input.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  return [...new Set(lines)].map(line => '> ' + line).join('\n')
}
```

`form.fields` 支持 1–12 个字段。每项包含 `name`、`label` 和 `type`，可选 `initial`、`required` 和 `placeholder`。类型允许 `text`、`textarea` 和 `select`。下拉框用 `choices` 提供选项。命令栏把剩余文本传给第一个字段，其他字段采用初始值。表单和 AI 工具可以填写全部字段。

轻量包也可以直接手写。新建 UTF-8 文件 `line-count.lingshu.json`，保存以下内容即可安装，无需编译。

```json
{
  "format": "lingshu-module/v1",
  "kind": "portable",
  "id": "line-count",
  "version": "1.0.0",
  "title": "有效行数",
  "description": "计算输入中非空白行的数量。",
  "form": {
    "fields": [{ "name": "input", "type": "textarea", "label": "原文", "required": true }],
    "action": "统计"
  },
  "tool": true,
  "program": "({input}) => String(input.split(/\\r?\\n/).filter(s => s.trim()).length)"
}
```

轻量模块每包最多 1 MiB，单次输入和输出各不超过 65,536 个 UTF-16 代码单元。轻量模块的解释器限制为 16 MiB 内存、约 350 毫秒计算时间，外层 Worker 最长 5 秒，整个平台同时运行最多 4 个轻量任务。不能在其中调用 Node、DOM、网络或其他 DSH 工具。

### 原生模块

```sh
npm run module:new -- local-notes "本机笔记" --native --web --tool --skill
npm run module:pack -- extensions/local-notes --stage web
```

`--stage web` 需要目标机器已经有 Web 配置。它额外把文件放进该配置的本机模块目录，**不会启用代码**。使用其他配置时替换 `web`。在另一台机器开发时省略 `--stage`，将包复制到安装页「本机模块目录」显示的目录。打开安装页后点「刷新列表」，选择版本并安装。首次启用、重新启用和替换运行中的原生模块时需确认信任。网页上传的原生包只有与本机目录中的内容完全匹配才能被接受。

- `server.ts` 默认导出 `setup(ctx, { defineTool, resolvePeer })`。通过 `module.json` 的 `inject` 声明 Cordis 服务。可用 `ctx.command`、`ctx.rpc`、`ctx.host`、`ctx.hooks`、`ctx.settings`。所有者鉴权由平台执行，模块仍须校验字段、文件范围和操作权限。
- 用 `ctx.signal` 监听停用，用 `ctx.onDispose` 释放计时器、文件句柄和监听器。需要保护进行中的工作时，用 `ctx.beforeDisable(() => busy ? '请先停止任务' : undefined)`。避免模块顶层副作用，所有状态放在 `setup` 内。已执行的文件写入和网络调用不会自动撤回。
- `--web` 增加 `client.tsx` 和 `style.css`。默认导出 React 组件，使用 `request('run', payload, signal)` 调用本模块的 RPC。只有启用后浏览器才请求该版本的前端代码。用模块独有的类名前缀限定样式。
- 原生模块拥有宿主权限。不要加载来源不明的原生模块。异步启动上限为 10 秒，同步阻塞代码仍会影响宿主。安装器不会执行安装脚本或下载依赖。打包器进行转译和打包，类型检查、业务测试和权限审核由模块开发者负责。

### 复杂模块

- 原生包上限为 8 MiB。用 `requires` 指定必需依赖，用 `after` 提示多个包都存在时的启动顺序。可选服务通过 `ctx.host.inject` 订阅，不能假设它始终存在。使用 `ctx.settings` 读取配置，资源和监听器要在作用域结束时释放。
- 服务端使用标准 ESM。宿主的 `@deepseek-ai/*`、`zod`、`dsh-swarm/hooks` 和 `dsh-swarm/platform` 由打包器保留为运行时接口。其余第三方依赖需要在模块项目里安装并能打入一个文件。使用 `resolvePeer()` 定位宿主资源，不要依赖源码路径。
- 界面可以额外导出 `mount(host, enabled, subscribe)`，通过 `host.effect` 注册与清理侧栏、标签页和监听器。`enabled.has(id)` 可检查可选模块，`subscribe(notify)` 返回取消订阅函数。样式随该版本加载并随之卸载。
- 每个原生包可提供 `skills/lingshu-<id>/SKILL.md` 及 `references/*.md`。技能名与模块标识一致。也可在清单内写 `skill`，二选一。目录技能引用仅支持单层小写 Markdown 文件。启用时挂载并注册，停用时释放。

## 更新、依赖与恢复

- 修改版本和代码，再单独打包。点开模块，选择「更新模块」并提供相同 ID 的新文件。安装页会显示「替换预览」。明确确认后更新，原有启停状态保留。正在运行的模块若新版服务端启动失败，平台会尝试重新启用旧版。原生模块执行过的外部副作用和自定义界面的运行错误不在回滚范围内。
- `requires` 用模块 ID 数组声明必需依赖。先安装并启用依赖。停用时先停用下游，卸载时先卸载下游。拒绝同名覆盖、循环依赖、变更权限类型以及已过期的预览。Handoff 有活动任务时先在对应会话输入 `/handoff pause`。
- 目录一般在 `$DSH_HOME/profiles/<profile>/lingshu/`。以安装页显示的本机路径为准。`registry.json` 记录外部模块的安装副本和启停偏好，独立于工作区及聊天历史。所有模块按包单独安装和授权。每个配置最多安装 128 个外部模块，记录总量不超过 32 MiB。
- 安装副本与 `inbox` 分离。修改或删除原文件不会自动替换正在使用的版本。多个窗口会同步目录，也可手动点「刷新目录」。多个宿主进程同时写同一配置时，过期进程需重新加载。
- 写入前会检查修订号和独占锁。已确认原宿主进程退出的锁可以自动回收，来源不明的锁不会被覆盖。配置损坏时会停止写入并提示检查，保留原始文件。排障前先退出使用该配置的宿主，备份整个 `lingshu` 目录。必要时将该目录改名隔离，再从可信模块包恢复。
