# `@deepseek-ai/dsh` 插件 SDK 与 `dsh-swarm` 架构指南

> **基准参考版本：** `@deepseek-ai/dsh@0.3.0-rc.4`（直接对照 `env/win/node_modules/@deepseek-ai/*` 源码与 `.d.ts` 类型定义验证）。
> **涵盖范围：** 完整的插件发现机制、清单与补丁 Schema、模块解析规则、完整 Cordis 插件 SDK 接口面、可直接复制运行的最小冒烟插件蓝图、`dsh-swarm`（`/handoff` = `grill-me` + `boost` + `teamwork` + `swarm`）能力与差距矩阵，以及 Windows 与 WSL 插件开发规范。

---

## 1. 架构概览：Cordis 微内核 + Profile/Bundle 叠层

`@deepseek-ai/dsh` 构建在 [`@deepseek-ai/cordis`](../env/win/node_modules/@deepseek-ai/cordis)（`~4.2.1`）之上：不存在需要 fork 修改的单体特权内核。所有能力——模型适配器、工具注册表、会话存储、上下文压缩、子代理（subagent）、团队协作（agent team）、目标驱动（goal）、计划模式（plan mode）、斜杠命令、权限控制以及 Web UI 界面——都是注册在 `ctx` 上的普通 Cordis 插件。

### 1.1 插件发现与组合叠层顺序

已对照 [`dsh/src/profile-boot.ts:210-235,325-351`](../env/win/node_modules/@deepseek-ai/dsh/src/profile-boot.ts) 与 [`dsh-app-boot/src/profile-context.ts:68-86`](../env/win/node_modules/@deepseek-ai/dsh-app-boot/src/profile-context.ts) 验证：

每次 `dsh --profile <name>` 启动时，都会挂载一个空根配置（`$DSH_HOME/profiles/<name>/cordis.yml` 在每次启动时被重写为 `[]`），并严格按照以下顺序应用 YAML **补丁层（patch layers）**（同一行 `id` 以靠后的层为准）：

1. **Bundle 层**：按数组顺序加载 `$DSH_HOME/profiles/<name>/package.json` -> `dsh.profile.bundles` 中列出的 bundle（例如先是 `@deepseek-ai/dsh-base`，接着是 `@deepseek-ai/dsh-web-app` 或 `@deepseek-ai/dsh-headless` 等界面层 bundle，最后按添加顺序加载已安装的用户 bundle）。
2. **Profile 级用户补丁**：`$DSH_HOME/profiles/<name>/cordis.patch.yml`（可选；在 `web` 模式下支持 HMR 热监听）。
3. **Home 级全局补丁**：`$DSH_HOME/cordis.patch.yml`（可选；对**所有** profile 生效，且优先级高于 profile 级覆盖）。
4. **CLI `--patch <path>` 叠加层**：按命令行参数顺序应用（文件必须存在，缺失会直接报错失败）。
5. **遥测关闭补丁**：如果 `DSH_TELEMETRY_DISABLED` 非空且存在 `session-telemetry-otel` 行，则追加 `{ id: 'session-telemetry-otel', disabled: true }`。

> **关键补丁语义（`dsh-base/cordis.patch.yml:6-10`、`dsh-app-boot/src/index.ts:619-627`）：**
> - 按 `id` 覆盖已有行时，会**整体替换其整个 `config` 对象**——**不会**做深合并（deep-merge）！覆盖上游行时必须重新声明所有必需字段。
> - 行顺序**不**决定激活顺序；只要某个插件 `inject` 数组中的所有服务都已就绪，Cordis 就会立即激活该插件。
> - `insert` 条目中的相对路径（`./...` 或 `../...`）或绝对路径会被转换为相对于补丁文件所在目录的 `file://` URL（`anchorInsertedPluginNames`，`dsh-app-boot/src/index.ts:566-576`）。**Windows 常见坑：** 只有 `./` 和 `../` 会触发相对锚定——**严禁**在 YAML 补丁文件中使用 Windows 反斜杠 `.\`！

### 1.2 双锚点模块解析与运行时拦截（关键！）

已对照 [`dsh-app-boot/src/profile.ts:347-451,742-765`](../env/win/node_modules/@deepseek-ai/dsh-app-boot/src/profile.ts) 与 [`dsh-app-boot/src/profile-resolution/resolver.ts:201-242,536-549`](../env/win/node_modules/@deepseek-ai/dsh-app-boot/src/profile-resolution/resolver.ts) 验证：

1. **Bundle 查找顺序（`resolveBundleDir`）：**
   - 锚点 1：当前运行的 `dsh` 安装目录（`INSTALL_ANCHOR`）。内置 bundle（`@deepseek-ai/dsh-base` 等）始终从当前 `dsh` 安装目录解析。
   - 锚点 2：`$DSH_HOME/profiles/<name>/package.json`（`node_modules/`）。
2. **内存级 Node ESM 与 CJS 解析拦截（`PluginPackages` / `installRuntimeInterception`）：**
   - 拦截裸包名导入（如 `@deepseek-ai/cordis`、`@deepseek-ai/dsh-tools`、`@deepseek-ai/dsh-llm`），使插件共享宿主的**单例**（例如同一个 `Context`、同一个 `Service`、同一个 `ToolArgsError` 类身份），避免加载出多份重复副本。
   - **哪些模块会触发拦截（`findInterceptionLayer`，`resolver.ts:234-242`）：**
     1. 物理位于 `$DSH_HOME/profiles/<name>/...` 内的模块（已安装包）。
     2. 位于**外部链接根目录**（`linkedRoots`：通过 `dsh plugin --profile <name> add ./my-plugin` 在 `$DSH_HOME/profiles/<name>/node_modules/<pkg>` 下创建的 symlink/junction）内的模块，且**仅针对 `peerDependencies` 中声明的包**（`readPeerNames`，`resolver.ts:245-256`）。
   - **哪些模块不会触发拦截：**
     - 位于 `$DSH_HOME/profiles/<name>/` 外部、**仅**通过 `--patch ./path/to/plugin.js` 加载（未安装/链接到 `<profile>/node_modules/`）的独立插件文件，**不会**触发裸包名拦截！
     - **开发推论：**
       - 对于**零依赖 `--patch` 插件**（或快速测试）：全部通过 `ctx.<service>` 访问宿主能力，并传递普通对象（例如直接向 `ctx.tools.register(...)` 传入原始 `ToolDefinition` 对象，而非 `import { defineTool } from '@deepseek-ai/dsh-tools'`）。这样完全无需任何裸 `@deepseek-ai/*` 运行时导入！
       - 对于**完整 bundle 插件**（如 `dsh-swarm`）：在 **`peerDependencies` 与 `devDependencies`** 中同时声明共享的 `@deepseek-ai/*` 包（用于类型检查/单元测试），并通过 `dsh plugin --profile <name> add ./pkg` 安装/链接进 profile。

### 1.3 兼容性预检与平台准入

已对照 [`dsh-app-boot/src/plugin-compatibility.ts:51-102`](../env/win/node_modules/@deepseek-ai/dsh-app-boot/src/plugin-compatibility.ts)、[`dsh-app-boot/src/compatibility-preflight.ts:29-140`](../env/win/node_modules/@deepseek-ai/dsh-app-boot/src/compatibility-preflight.ts) 与 [`dsh-app-boot/src/bundle-platform.ts:27-35`](../env/win/node_modules/@deepseek-ai/dsh-app-boot/src/bundle-platform.ts) 验证：

- **版本规则（`evaluatePluginCompatibility`）：**
  - 如果 `package.json` 声明了 `engines.dsh`（SemVer 范围，按 `{ includePrerelease: true }` 评估），则**仅检查 `engines.dsh`**，兼容性门禁会忽略 `peerDependencies`。
  - 否则，`peerDependencies` 中的每一个 `@deepseek-ai/dsh` 与 `@deepseek-ai/dsh-*` 条目都必须满足当前运行时版本（`0.3.0-rc.4`）。
  - 对于文件路径插件（`--patch`），预检会从插件文件**向上遍历**查找最近的 `package.json`。不兼容的插件会在 import 前被自动禁用（`row.disabled = true`），除非通过 `dsh plugin --profile <name> allow-version <pkg@ver> --dsh-version <exact> --accept-risk` 显式豁免。
- **平台规则（`assertBundlePlatform`）：**
  - `dsh.bundle.platforms`：可选的非空数组，包含 Node `process.platform` 名称（`'win32'`、`'linux'`、`'darwin'` 等）外加特殊标识 `'wsl'`。省略 `platforms` 表示允许所有操作系统。
- **模块格式与 TypeScript：**
  - 标准格式为 ESM（`"type": "module"` 或 `.mjs`）；CJS（`.cjs`）同样可通过 CJS hook 解析。
  - 在 Node `v24.22.3+` 下，可擦除（erasable）的 TypeScript 语法可通过 Node 内置类型剥离直接运行，但对外发布或从 Git 安装的包应编译输出 `lib/*.js` + `lib/types/*.d.ts`（若从 GitHub 安装需提供自包含的 `prepare` 脚本；pnpm >= 10 要求用户在 `<profile>/pnpm-workspace.yaml` 的 `allowBuilds` 中显式授权，`dsh/src/plugin.ts:104-106`）。

---

## 2. 插件清单与入口 Schema

### 2.1 `package.json` Schema（`dsh-package-manifest/src/types.ts:8-100`）

```jsonc
{
  "name": "dsh-my-plugin",
  "version": "0.1.0",
  "type": "module",
  "main": "lib/index.js",
  "exports": {
    ".": { "types": "./lib/types/index.d.ts", "default": "./lib/index.js" },
    "./client": "./lib/client.js",      // 可选：仅当声明 dsh.client 时需要
    "./locale/*.json": "./locale/*.json", // 可选：本地化显示元数据
    "./package.json": "./package.json"
  },
  "icon": "./icon.svg",                 // 可选：SVG/PNG/JPEG/WebP <= 256 KiB
  "engines": {
    "dsh": ">=0.3.0-rc.0 <0.4.0",       // SemVer 范围（包含 prerelease）
    "node": "^24.22.3 || >=26.13.1"
  },
  "peerDependencies": {
    "@deepseek-ai/cordis": "~4.2.1",
    "@deepseek-ai/dsh-agent": ">=0.3.0-rc.0 <0.4.0",
    "@deepseek-ai/dsh-commands": ">=0.3.0-rc.0 <0.4.0",
    "@deepseek-ai/dsh-tools": ">=0.3.0-rc.0 <0.4.0"
  },
  "dsh": {
    "manifestVersion": 1,
    "bundle": {
      "patch": "./cordis.patch.yml",    // 字符串或字符串数组，按顺序应用
      "platforms": ["win32", "linux", "darwin", "wsl"], // 可选；省略表示支持全平台
      "listedByDefault": true           // 可选；默认 true
    },
    "client": {                         // 可选：浏览器端 Web UI 扩展
      "platform": "web",
      "inject": [],
      "immediately": false,
      "external": []
    }
  }
}
```

### 2.2 `cordis.patch.yml` Schema（`cordis-plugin-include` `PatchOptions[]`）

顶层为补丁条目构成的 **YAML 数组**（`dsh-app-boot/src/index.ts:578-608`）：

```yaml
# 1. 插入新的插件行（可选嵌套在带服务隔离的 cordis:group 中）
- insert:
    - id: my-plugin
      name: dsh-my-plugin               # 已安装 bundle 用裸包名，--patch 模式用 ./index.js
      disabled: false                   # 布尔值或 !!js 表达式
      inject: [commands, tools]         # 可选：用于 !!js 配置求值的行级依赖屏障
      config:
        somePath: !!js dshHomePath('my-plugin')

# 2. 按 id 覆盖或修改已有行（会整体替换整个 config 对象！）
- id: agent-team
  config:
    defaultEnabled: true
    maxTasks: 256

# 3. 禁用上游已有行
- id: some-optional-row
  disabled: true
```

`!!js` 表达式中可用的全局变量（`dsh-app-boot/src/index.ts:44-50`、`dsh-sdk-app/cordis.patch.yml:80`）：
`ctx`、`dshHomePath(...segments)`、`dshPath(category, ...segments)`、`baseUrl`、`process`。

### 2.3 三种插件入口形式（`docs/user/develop/basic/index.md:105-138`）

1. **函数模块（推荐用于大多数插件）：**
   ```ts
   import type { Context } from '@deepseek-ai/cordis'
   import z from '@deepseek-ai/schemastery'

   export const name = 'my-plugin'
   export const inject = ['commands', 'tools', 'systemPrompt'] // 或 { commands: { required: true }, userQuestions: { required: false } }
   export const Config = z.object({ enabled: z.boolean().default(true).volatile() })

   export function apply(ctx: Context, config: { enabled: { get(): boolean } }) {
     // 所有 ctx.* 注册都是 fiber 拥有的 effect，卸载/HMR 时会自动清理！
   }
   ```
2. **默认导出对象：** `export default { name, inject, Config, apply(ctx, config) { ... } }`。
3. **默认导出服务类**（需要向其他插件提供新的 `ctx.<service>` 时使用）：
   ```ts
   import { Context, Service } from '@deepseek-ai/cordis'
   export default class MyService extends Service {
     static inject = ['agents', 'sessionProjections']
     constructor(ctx: Context, config: Config) { super(ctx, 'myService') }
     protected async [Service.init]() { /* 在依赖方激活前完成的异步初始化 */ }
   }
   ```

---

## 3. 完整插件 SDK 参考

以下列出的每个服务键、方法与事件均直接对照 `@deepseek-ai/dsh@0.3.0-rc.4` 源码验证。

### 3.1 Cordis Context、作用域（`agent.ctx`）、Effects 与配置

| API | 契约说明 | 源码位置 |
|---|---|---|
| `ctx.effect(fn, label?)` | 注册可逆的同步/异步副作用（返回 disposer；生成器 `function*` 可 yield 嵌套 disposer，并按 LIFO 逆序销毁） | `@deepseek-ai/cordis` |
| `ctx.inject(deps, callback)` | 仅当 `deps` 就绪时激活可选子插件（例如 `ctx.inject(['commands'], ...)`） | `dsh-plan-mode/src/index.ts:264` |
| `agent.ctx` | Agent 级 Cordis 子上下文（`@deepseek-ai/dsh-scope`）。注册在 `agent.ctx` 上的工具、提示词段落、命令、监听器和 `tools.restrict()` **仅对该 agent 生效**，并在 agent 销毁时自动回滚 | `dsh-agent/src/runtime-types.ts:203` |
| `z.<type>().volatile()` | 可热更新的实时配置字段（通过 `.get()` 读取），通过 `ctx.settings`（`dsh-settings/src/index.ts`）暴露为实时设置表单并同步至 Web 客户端 | `dsh-settings/src/index.ts`, `dsh-subagent/src/index.ts:198-201` |
| `ctx.on(event, listener, opts?)` | 订阅 Cordis 事件（`emit`、`serial`、`parallel`、`waterfall`）。`{ prepend: true }` 在瀑布流中更早执行；`{ global: true }` 跨作用域观察 | `dsh-agent/src/model-selection.ts:179`, `dsh-user-questions/src/index.ts:124` |

### 3.2 斜杠命令（`ctx.commands` — `@deepseek-ai/dsh-commands`）

已对照 [`dsh-commands/src/index.ts:32-490`](../env/win/node_modules/@deepseek-ai/dsh-commands/src/index.ts) 验证：

- **命名规则：** `/^[a-z][a-z0-9_-]*$/u`（不含前导 `/`）。
- **注册方式：**
  ```ts
  const dispose = ctx.commands.register({
    definitionId?: CommandDefinitionId, // 可选：供客户端 UI 定制使用的稳定 ID
    name: 'handoff',
    description: 'Launch autonomous handoff workflow',
    input?: { hint: '<task or subcommand>', attachments?: true },
    recordInput?: boolean,              // 默认 true（将参数记录进 command/run）
    handler: async (invocation: CommandInvocation): Promise<CommandResult> => {
      // invocation = { commandId, agent, rawInput, attachments, signal }
      return { kind: 'success', text: '...', sourceEventSeq?: seq }
      // 或 { kind: 'error', text: 'non-empty error' }
    },
  })
  ```
- **运行时方法：**
  - `ctx.commands.list(agent)`（`@Remote`）-> `readonly CommandDescriptor[]`（在 agent 作用域遮蔽后按名称排序）。
  - `ctx.commands.find(agent, name)` -> `CommandDefinition | undefined`。
  - `ctx.commands.execute(agent, line, submittedAttachments, signal)`（`@Remote`）-> `Promise<CommandExecution | undefined>`。会自动向 `agent.session` 追加持久化的 `command/run` 与 `command/done` 事件，且**不会**将命令发送给 LLM；handler 如需驱动模型，可显式调用 `agent.steer()` / `agent.followup()` / `ctx.agents` / `ctx.subagents`！
- **事件：** `'commands/change'()`（`emit`）。

### 3.3 自定义工具与执行管线（`ctx.tools` — `@deepseek-ai/dsh-tools`）

已对照 [`dsh-tools/src/index.ts`](../env/win/node_modules/@deepseek-ai/dsh-tools/src/index.ts)、[`contracts.ts`](../env/win/node_modules/@deepseek-ai/dsh-tools/src/contracts.ts)、[`events.ts`](../env/win/node_modules/@deepseek-ai/dsh-tools/src/events.ts)、[`schema.ts`](../env/win/node_modules/@deepseek-ai/dsh-tools/src/schema.ts)、[`agent-tools.ts`](../env/win/node_modules/@deepseek-ai/dsh-tools/src/agent-tools.ts) 与 [`registry.ts`](../env/win/node_modules/@deepseek-ai/dsh-tools/src/registry.ts) 验证：

- **定义工具：**
  - **类型化 DSL（来自 `@deepseek-ai/dsh-tools` 的 `defineTool`）：** 按 `parameters` 校验输入参数，按 `output.schema`（受约束的 JSON Schema 子集：`type`、`properties`、`required`、`additionalProperties`、`items`、`enum`、`const`、`oneOf` — `dsh-tools/src/json-schema.ts:76-87`）强制校验返回值，并通过 `output.render(args, value)` 投影为模型内容。
  - **原始 `ToolDefinition`（零导入兼容）：** 直接将 `{ name, description, parameters: { type: 'object', properties, required, additionalProperties }, output: { schema, render }, execute(args, exec), host?, timeoutMs?, isConcurrencySafe?, guidance?, presentCall?, presentResult? }` 传给 `ctx.tools.register(tool)`。
  - **保留名称：** `'run_code'` 不能被注册或限制（`dsh-tools/src/entries.ts:55-57`）。
  - **`host` 模式：** 省略 = 仅本地宿主；`'independent'` = 宿主无关（推荐用于编排/swarm/提问/规划类工具）；`'bound'` / `'explicit'` 用于感知远端 exec host 的工具（`contracts.ts:109-122`）。
- **`ToolRunContext`（传给 `execute(args, exec)` 的 `exec`）：**
  - `exec.callId`、`exec.rootCallId`、`exec.name`、`exec.arguments`、`exec.agent`、`exec.signal`、`exec.host`、`exec.parent`。
  - `exec.deferContext(userMessage)` — 附加一条紧跟在 `tool/result` 之后发出的后续 `UserMessage`（`contracts.ts:357`）。
  - `exec.concludeTurn()` — **单调终结回合标记**：提交本步结果后立即终止当前 agent 循环（供结构化输出 / handoff 门禁类工具使用，`contracts.ts:366`）。
- **按 Agent 渐进式工具披露：**
  - `new AgentToolRegistry()`（`@deepseek-ai/dsh-tools/pipeline`）：在其上注册工具，通过 `ctx.tools.include(registry)` 挂载一次，随后调用 `registry.set(agent, ['tool_a', 'tool_b'])` 即可按 agent 动态切换可见工具集（`dsh-plan-mode` 与 `dsh-tool-agent-team` 正采用此模式！）。
  - `agent.ctx.tools.restrict({ allow?: string[], deny?: string[] })`：针对继承工具的作用域级允许/拒绝掩码（必须在 `agent.ctx` 等作用域上下文上调用，`dsh-tools/src/index.ts:273-296`）。
- **单调守卫：** `ctx.tools.guard((exec) => string | ToolGuardDenial | undefined)` — 在 `tools/pre-execute` **之后**运行，且无法被后续钩子覆盖为放行（`dsh-tools/src/index.ts:583-585`）。
- **批量执行：** `ctx.tools.execute({ calls: ToolCallBlock[], signal, agent?, maxParallelToolCalls?, toolStep?, log? })`，其中每个 `ToolCallBlock` 为 `{ type: 'tool-call', id, name, arguments: JSON.stringify(...) }`（`dsh-tools/src/registry.ts:52-82`、`dsh-llm/src/types.ts:112-119`）。
- **工具管线事件（`dsh-tools/src/events.ts`）：**
  1. `'tools/pre-execute'`（`waterfall`）：返回 `{ kind: 'allow' } | { kind: 'deny', reason, info? } | { kind: 'cancel' } | { kind: 'ask', reason?, displayReason? }` 或 `next()`。*（注意：无法重写工具参数，因为参数已被记录并冻结。）*
  2. `'tools/execute'`（`waterfall`）：包裹分发生命周期（超时/重试/指标；仅 `exec.signal` 可替换）。
  3. `'tools/post-execute'`（`waterfall`）：返回 `{ kind: 'accept', content? | value?, additionalContexts? } | { kind: 'block', feedback, info?, additionalContexts? }` 或 `next()`。
  4. `'tools/result'`（`emit`）：观察深度冻结后的最终结果（错误已被隔离）。
  5. `'tools/change'`（`emit`）：工具目录或限制策略发生变化。

### 3.4 Agent 生命周期、驱动与循环 Hooks（`ctx.agents` — `@deepseek-ai/dsh-agent`）

已对照 [`dsh-agent/src/index.ts`](../env/win/node_modules/@deepseek-ai/dsh-agent/src/index.ts) 与 [`dsh-agent/src/runtime-types.ts`](../env/win/node_modules/@deepseek-ai/dsh-agent/src/runtime-types.ts) 验证：

- **`ctx.agents`（`AgentRegistry`）方法：**
  - `create(options: CreateAgentOptions): Promise<AgentHandle>` — 创建实时 Session + Agent，支持 `meta`（`cwd`、`parentSession`、`isSeeded`、`origin`、`delegationDepth`、`agentPreset`）、`seed`、`parentSource`、`agentOptions` 及 `setup(agentCtx, agent)`（在 `agent/created` 之前运行，确保第 1 步开始前所有作用域工具/提示词/监听器均已就绪！）。返回 `{ agent, dispose(): Promise<void> }`。
  - `resume(options: ResumeAgentOptions): Promise<AgentHandle>` — 加载持久化会话并挂载全新的作用域世界。
  - `get(sessionId)`、`list()`、`turnBoundaryOf(session)` -> `{ openTurnStartSeq, lastStepStartSeq, lastStepBoundary, lastTurn }`。
  - `currentInitiator()`、`requireInitiator()`、`withInitiator(agent, fn)`、`withoutInitiator(fn)` — 基于 `AsyncLocalStorage` 的因果归因追踪。
- **`Agent` 实例接口：**
  - 属性：`id`、`options`、`session`、`model`、`inbox`（`nextTurn`、`nextStep`、`clear`、`append`、`prepend`、`replace`、`remove`、`splice`）、`status`（`'idle' | 'running'`）、`ctx`（agent 级 Cordis `Context`）。
  - 驱动方法：
    - `agent.followup(userMessage)` — 入队新回合并唤醒驱动器。
    - `agent.steer(userMessage)` — 在**最近的步骤边界**投递（或唤醒空闲 agent）；常用于 `agent/turn-stopping` 内强制继续循环！
    - `agent.inject(userMessage)` — 将上下文入队至下次 pre-step，但**不会**唤醒空闲驱动器。
    - `agent.send(message, target: 'next-turn' | 'next-step', wakeup: boolean)`。
    - `agent.cancel(cause, { keepInbox? })`、`agent.whenIdle()`、`agent.runMaintenance(async (signal) => ...)`。
- **Agent 生命周期与循环事件（`dsh-agent/src/runtime-types.ts:276-431`）：**
  - `'agent/created'`（`serial`，可等待）：`{ agent, source: 'startup' | 'resume' | 'clear' | 'compact', signal? }`。
  - `'agent/disposed'`（`emit`）：`{ agent }`。
  - `'agent/status'`（`emit`）：`{ agent, status: 'idle' | 'running' }`。
  - `'agent/inbox/inserted'`、`'agent/inbox/claimed'`、`'agent/inbox/discarded'`（`emit`）。
  - `'agent/pre-step'`（`waterfall`）：`{ agent, messages, turn, step, signal, modelSelection }` -> `{ kind: 'reject' } | { kind: 'enter', messages, startsRequestSeries?: true }`。这是改写消息、注入上下文/旁白以及自动压缩的主要 hook！
  - `'agent/request'`（`waterfall`，**@deprecated**）：改为在步骤准备前使用 `agent.model.select()`（`runtime-types.ts:363-366`）。
  - `'agent/request-error'`（`waterfall`）：`{ agent, turn, step, provider, failure, retryPolicy, signal }` -> `{ kind: 'retry' } | undefined`。
  - `'agent/assistant-stream'`（`emit`）：实时 `{ agent, frame: start | chunk | end }` 流帧。
  - `'agent/turn-stopping'`（`serial`，可等待）：`{ agent, turn, signal }` — 在此处调用 `agent.steer(...)` 可让当前回合继续执行下一步（供自治循环/校验器使用！）。
  - `'agent/error'`（`emit`）：`{ agent, turn, step, error }`。

### 3.5 系统提示词与运行时上下文（`ctx.systemPrompt` — `@deepseek-ai/dsh-system-prompt`）

已对照 [`dsh-system-prompt/src/index.ts:65-253,550-760`](../env/win/node_modules/@deepseek-ai/dsh-system-prompt/src/index.ts) 验证：

- `ctx.systemPrompt.section({ name, order, text, interpolate?, complete?, replacement?, retirement? })`：
  - `text` 可以是静态字符串或 `(context: AssembleContext) => string`（返回 `''` 可动态省略）。
  - `complete: true` 会替换当前作用域的整个系统提示词（每个作用域最多只能有一个激活中的 complete 段落）。
  - `retirement` 用于在先前已注入的段落在会话中途被卸载时提供字面替代声明。
  - `ctx.systemPrompt.getSectionOrder(orderName)` 解析规范排序位置（`HARNESS_IDENTITY: -1000`、`DEPLOYMENT_PERSONA_PREFIX: 0`、`PLAN_POLICY: 500`、`TEAM_POLICY: 600`、`PTC_ONLY: 800`、`TOOL_*: 1000..3000`、`MCP_SERVERS: 3100`、`TOOLS_SDK: 5000`、`STRUCTURED_OUTPUT: 9900`、`DEPLOYMENT_PERSONA_SUFFIX: 10200`）。
- `ctx.systemPrompt.context({ name, order, text, interpolate?, required? })`：贡献动态的 user 角色运行时上下文快照（`getContextOrder`：`WORKING_DIRECTORY: 100`、`SANDBOX_POLICY: 110`、`APPROVAL_POLICY: 115`、`SUBAGENT_DELEGATION: 120` 等）。
- `ctx.systemPrompt.variable(name, (context) => string | undefined)`：注册 `{{name}}` 提示词变量。
- `ctx.systemPrompt.assemble(context?)`：运行所有 provider 与 `'system-prompt/assemble'`（`waterfall`），返回 `PromptAssembly`（`{ sections, contexts, variables, tools, systemUpdates }`）。
- `'system-prompt/change'`（`emit`）。

### 3.6 会话日志、投影、分叉与压缩

- **`ctx.sessions`（`@deepseek-ai/dsh-session` / `dsh-session-store`）：**
  - 持久化仅追加日志（`session.append(type, data, surfaceIntent?)`、`await session.readEvents()` [异步 `Promise<readonly SessionEvent[]>`]、`session.deriveMessages()`、`session.header`、`session.surface`）。
  - **关键 — 仓库外插件持久化契约（`dsh-session/src/known-event-types.ts:9-21`、`dsh-session-persistence/src/storage-contract.ts:75-77`、`dsh-session-store/src/index.ts:101,130-203,438-470`）：** `session.append()` **永远不会设置 `ignorable: true`**；在会话重载/恢复时，`validateStoredEvents` 对任何不在 `KNOWN_SESSION_EVENT_TYPES` 中且 `event.ignorable !== true` 的事件类型都会**抛出 `SessionFormatUnsupportedError` 并拒绝打开日志**！**严禁**通过 `SessionEventMap` + `session.append()` 追加自定义的仓库外事件类型。正确做法如下：
    1. 扩展 `PluginRecordMap`（`declare module '@deepseek-ai/dsh-session-store'`），使用严格的插件记录命名规则 `/^plugin:[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)*$/u`（例如 `'plugin:dsh-swarm/board-post'`）。
    2. 使用来自 `@deepseek-ai/dsh-session-store` 的 `appendPluginRecord(session, 'plugin:<ns>/<name>', data)` 写入（在 `dsh-session-store/src/index.ts:450` 处设置 `ignorable: true`，无损快照 JSON，可安全跨越 fork/resume）。
    3. 在 `SessionProjection.apply` 或 `session/event` 中通过 `pluginRecordOf(event)`（`dsh-session-store/src/index.ts:172-176`）读回数据。
    4. 严禁在 `session/event` 监听器内执行同步重入 append（`dsh-session-store/src/index.ts:469-470` 会抛出 `'session append cannot reenter while another append is being published'`）。
  - 事件：`'session/created'`（`emit`）、`'session/disposed'`（`emit`）、`'session/event'`（`emit`）、`'session/flush'`（`parallel`）。
- **`ctx.sessionProjections`（`@deepseek-ai/dsh-session-projection`）：**
  - `await ctx.sessionProjections.register({ key, stateVersion, stateSchema, init, apply, wire? })` — 纯同步折叠函数，在每条已提交事件上自动驱动并跨恢复缓存。可选的 `wire: { viewSchema, view, summary? }` 会将投影直接流式推送给 Web UI 客户端（`useProjection(key)`）！
- **分叉（`@deepseek-ai/dsh-session/src/fork.ts`、`dsh-api-session-controller/src/commands.ts:303`）：**
  - `buildForkSeed(...)` / `source.data.fork(childId, { at, meta })` 或 `ctx.agents.create({ sessionId, seed, parentSource, inheritedEventCount, meta: { isSeeded: true, parentSession } })` 可在任意干净的回合边界分叉会话。
- **`ctx.compaction`（`@deepseek-ai/dsh-compaction`）：**
  - `compactIfNeeded(agent, 'pressure' | 'context-overflow', signal)`
  - `compactNow(agent, signal, sourceCommandId?)` — 空闲会话手动压缩（`/compact` 使用）。
  - `compactRegion(startSeq, endSeq, agent, signal?)` — 将指定且工具调用配平的 surface 区间压缩为摘要检查点！
  - 事件：`'compaction/summary-error'`（`waterfall`）。

### 3.7 动态模型选择、路由与预设

- **单 Agent 动态切换（`dsh-agent/src/model-selection.ts:99-181`）：**
  - `agent.model.current()` -> `Readonly<ModelSelection> | undefined`（`{ provider, model, reasoningEffort? }`）。
  - `agent.model.select({ provider, model, reasoningEffort? })` — 持久化追加 `'model/selection'` 到 `agent.session`；在**下一步**立即生效！`installModelSelection(agentCtx)` 会自动注入 `[model changed: ...]` 提示。
- **子代理动态切换（`dsh-subagent/src/index.ts:425-432`）：**
  - `await ctx.subagents.selectModel(childId, selection, { kind: 'user' } | { kind: 'ancestor', agent }, signal)` — 无需发送消息即可动态切换在线或冷态子代理的模型！
- **模型目录与校验（`ctx.llm` — `dsh-llm/src/index.ts`）：**
  - `ctx.llm.listProviders()`、`ctx.llm.listModels(provider)`、`ctx.llm.resolveModel(provider, model, signal?)`、`ctx.llm.resolveCallConfig(selection)`、`ctx.llm.registerAdapter(providers, adapter)`。
  - 瀑布流事件：`'llm/stream'`（`options, next`）— 拦截所有模型流（注意：agent-loop 请求到达时已深度冻结，以保证日志可重放）。
- **默认值与预设：**
  - `ctx.agentDefaultModel`（`@deepseek-ai/dsh-agent-default-model`）：`currentSelection()`、`saveSelection(selection)`。
  - `ctx.agentPresets`（`@deepseek-ai/dsh-agent-preset-registry`）：声明式命名能力集合（`register(definition)`、`mount(agentCtx, id)`、`select(agent, id)`）。

### 3.8 子代理（`spawn` 与 `fork`）、树形消息与控制（`ctx.subagents` — `@deepseek-ai/dsh-subagent`）

已对照 [`dsh-subagent/src/index.ts`](../env/win/node_modules/@deepseek-ai/dsh-subagent/src/index.ts)、[`types.ts`](../env/win/node_modules/@deepseek-ai/dsh-subagent/src/types.ts) 与 [`dsh-tool-subagent-control/src/index.ts`](../env/win/node_modules/@deepseek-ai/dsh-tool-subagent-control/src/index.ts) 验证：

- **`dsh-base` 内置 provider：**
  - `'spawn'`（`@deepseek-ai/dsh-subagent-spawn-in-process`）：全新的本地可持续子 Agent；支持 `agentOptions`（自定义 `provider`/`model`/`reasoningEffort`/`maxTokens`！）、`outputSchema`、`depthLimit`、`agentPreset`。
  - `'fork'`（`@deepseek-ai/dsh-subagent-fork-in-process`）：保留 KV 缓存、从父节点已完成回合分叉的子 Agent（`inheritsParentContext: true`）。
- **`ctx.subagents` 编程式 API：**
  - `startActivation({ provider: 'spawn' | 'fork', parent, prompt: ContentBlock[], label, name?, childId?, cwd?, agentOptions?, agentPreset?, outputSchema?, maxDepth?, delivery: 'parent' | 'caller', signal })` -> `Promise<SubagentActivation>`（`{ childId, name, messageId?, result: Promise<SubagentResult>, dispose() }`）。
    - `delivery: 'caller'` 仅将结构化/文本 `SubagentResult` 返回给调用插件，不自动通知父模型；`delivery: 'parent'` 会自动通知父模型！
    - `outputSchema`：强制校验结构化 JSON 输出并返回至 `result.structured`！
  - `sendMessage(sender, targetId, content: ContentBlock[], { signal })` — 向同一子代理树中的任意成员发送消息（唤醒空闲子代理，并**冷恢复**已卸载的可持续子代理！）。
  - `resolveName(caller, 'lead' | '<name>' | '<parent>/<child>', signal)` -> `SessionId`。
  - `namesOf(agent)` -> `{ self, parent? }`；`rootOf(caller)` -> 根 `Agent`。
  - `listDescendants(...)`、`capacityOf(caller)` -> `{ running, limit }`。
  - `interrupt(targetSessionId, { kind: 'user' } | { kind: 'ancestor', agent })`。
  - `selectModel(childId, selection, authority, signal)`。
  - `waitForTreeWork(root)` / `drainDescendants([root])`。
  - 配置限制（volatile）：`maxActiveSubagents`（默认 `8`）、`maxDepth`（默认 `1` — 当 provider 支持 `depthLimit` 时可按次通过 `maxDepth` 覆盖！）。
- **事件：** `'subagent/provider-added'`、`'subagent/provider-removed'`、`'subagent/start'`（作用域限定于树根）、`'subagent/end'`（作用域限定于树根）。
- **`dsh-base` 面向模型的工具：** `subagent`、`subagent_fork`、`send_message`、`list_agents`、`wait_agent`（以及当 `tool-subagent-control.interrupt !== false` 时可选的 `interrupt_agent`）。

### 3.9 Agent Teams、Goals、Plan Mode、User Questions、Workflows 与实验性能力

| 服务 / 包 | 核心 API | 与 `dsh-swarm` 的关联 |
|---|---|---|
| **`ctx.agentTeams`**（`dsh-agent-team` + `dsh-tool-agent-team`，位于 `dsh-base`） | `isEnabled(agent)`、`setEnabled(root, true\|false, signal)`、`createTask(caller, { subject, description, blockedBy?, writeScopes? })`、`getTask`、`listTasks`、`updateTask`（CAS 操作：`claim`、`release`、`edit`、`set_dependencies`、`complete`、`reopen`、`reassign`、`delete`）。启用后自动暴露 `team_task_{create,list,get,update}` + `team:policy`！ | 内置持久化共享任务看板，支持依赖 DAG（`blockedBy`）与建议性 `writeScopes` 重叠警告！**注意：** 任务更新不会自动启动负责人；调用方需自行调用 `sendMessage`（`dsh-tool-agent-team/src/index.ts:34`）。 |
| **`ctx.goals`**（`dsh-goal` + `dsh-goal-round-driver`，位于 `dsh-base`） | `get(agent)`、`create`、`edit`、`pause`、`resume`、`clear`、`disarm`；持久化多轮自治循环（`defaultMaxGoalRounds: 256`）。 | 现成的多轮自治目标循环与 `/goal` 实现范式。 |
| **`ctx.planMode`**（`dsh-plan-mode`，位于 `dsh-base`） | 持久化的 `plan/mode` 状态、`/plan [off\|msg]`、`plan:policy` + `plan:status` 提示词段落，以及基于 `ctx.userQuestions` 的渐进式 `exit_plan_mode` 工具。 | 模式化状态迁移与计划审批门禁的参考实现。 |
| **`ctx.userQuestions`**（`dsh-user-questions`，位于 `dsh-base`） | `ask(request)`（阻塞）与 `askTimed(request, callId, timeoutMs)`（返回答案或 `{ pending: true, callId }`）、`answer(agent, callId, answer)`。 | **`grill-me`** 的原生交互式多选问答能力！**关键约束：** 若由子代理调用（`origin === 'subagent'`，`dsh-user-questions/src/index.ts:164-169`），`assertLiveRoot()` 会抛出 `DELEGATED_CALLER`。必须在 **root** agent 上运行！ |
| **`ctx.workflowEngine`**（`dsh-workflow` + `dsh-workflow-ptc`，位于 `dsh-base`） | `start({ script, args, parent, signal })` + `workflow/*` 事件（`start`、`phase`、`log`、`agent-start`、`agent-end`、`end`）。 | 基于子代理的结构化 JS 编排引擎（`agent()`、`parallel()`、`pipeline()`、`phase()`、`log()`）。 |
| **`ctx.worktrees`**（`dsh-experimental-worktree` + `dsh-experimental-tool-worktree`，可选 bundle） | 在 `.agents/worktrees` 下 `create`、`enter`、`exit` Git worktree。 | 可选的按 worker 隔离工作区分支能力；默认未在 `dsh-base` 中启用。 |
| **Auto-Review**（`dsh-experimental-auto-review`，可选 bundle） | 基于 LLM 的 `tools/pre-execute` 授权门禁（`AUTO_PRESET = 'auto'`）。 | 通过 `tools/pre-execute` 实现自动化安全/质量门禁的参考范式。 |

### 3.10 UI / 客户端扩展接口（Web UI 与无内置 TUI）

已对照 [`dsh/docs/subsystems/client-modules.md`](../env/win/node_modules/@deepseek-ai/dsh/docs/subsystems/client-modules.md)、[`dsh-client-ui-agent-team/src/client/mount.ts`](../env/win/node_modules/@deepseek-ai/dsh-client-ui-agent-team/src/client/mount.ts)、[`dsh-client-ui-goal/src/client/index.ts`](../env/win/node_modules/@deepseek-ai/dsh-client-ui-goal/src/client/index.ts) 与 [`dsh-action-cards/src/index.ts`](../env/win/node_modules/@deepseek-ai/dsh-action-cards/src/index.ts) 验证：

- **`0.3.0-rc.4` 不内置 TUI 界面：** `dsh` 内置 Web UI（`web` + Desktop Electron）、单次 CLI（`headless`）、ACP（`acp`）、SDK（`sdk`/`sdk-preset`/`sdk-minimal`）和 `cua-mcp`。自定义终端/TUI 适配器可以作为界面层 bundle 消费 `ctx.agents`、`session/event` 与 `agent/assistant-stream` 实现。
- **一等公民的 Web UI 扩展面：**
  - 任意包含 `package.json -> dsh.client: { platform: 'web' }` 与 `exports["./client"]` 的包都会被 `ctx.clientModules` 自动发现、打包进 `/plugins` 并加载进浏览器端 Cordis 客户端上下文！
  - **宿主到客户端状态与 RPC：**
    - 在 `ctx.sessionProjections` 上注册带 `wire: { viewSchema, view }` 的 `ProjectionDefinition` -> 浏览器端通过 `useProjection(key)` 或 `sessions.binding(id).session.projections.faceOf(key)` 读取实时响应式状态。
    - 继承 `TypertRemoteService` 并标记 `@Remote` / `@Remote({ mode: 'stream' })` 方法 -> 自动经由 WebSocket 暴露到 `ctx.remote.<namespace>.*`（`dsh-typert-protocol`、`dsh-api-gateway`）。
  - **浏览器 UI 插槽（`ctx.slots.inject(slotName, ...)`）：**
    - `conversation.input.dock` — 输入框上方的实时状态栏 / 控制条（`GoalDock` 即使用此插槽！）。
    - `conversation.session.panel.activity.item.content` + `ctx.sessionPanelActivities.register({ id, order, title, observe })` — 右侧会话活动面板组件（`TeamBoard` / subagents / jobs 即使用此插槽！）。
    - `conversation.chat.commandview` — 斜杠命令调用（如 `/handoff`）的富交互渲染视图。
    - `conversation.chat.node` — 自定义对话时间线卡片（`ConversationNodeDefinition`）。
    - `conversation.input.model.options` / `conversation.input.model.pane` — 输入框模式切换开关与弹层。
    - `shell.overlay` — 模态框 / 确认遮罩层。
  - **Action Cards（`ctx.actionCards`）：** 注册回答后可交互操作卡片（`ActionCardKind`），支持 schema 校验动作。

### 3.11 权限、设置、凭据、存储、Skills、Shell 环境变量与命令行参数

- **`ctx.permissionPresets`**（`dsh-permission-presets`）：`read-only`、`workspace-write`、`danger-full-access`（以及可选的 `auto`），封装了 `setSandboxMode`（`dsh-sandbox-policy`）与 `setApprovalPolicy`（`dsh-user-approval`）。
- **`ctx.settings`**（`dsh-settings`）：基于 volatile `Config` 字段的实时表单投影（`describe`、`update`、`replace`、`mutate`、`configure({ auto: false })`）。
- **`ctx.credentials`**（`dsh-credentials-local`）：`resolve`、`describe`、`set`、`unset`、`readRecord`、`modifyRecord`。
- **`ctx.storage.domain` / `ctx.storageDomain`**（`dsh-storage-domain` + `dsh-storage-json`）：位于 `$DSH_HOME/storages/` 下经 schema 校验的持久化 KV 表（`defineDomain`、`ctx.storageDomain.open(spec)`）。
- **`ctx.skills`**（`dsh-skill` + `dsh-skill-filesystem`）：`registerProvider` 以及项目级/用户级/自定义 skill 发现。
- **`ctx.shellEnv`**（`dsh-shell-env`）：`register(contributor)` 向模型执行的 shell 环境注入自定义 `DSH_*` 环境变量。
- **`ctx.cmdlineArgs` / `ctx.appReady` / `ctx.appExit`**（`dsh-cmdline`）：读取 CLI 参数（`ctx.get('cmdlineArgs')?.get()`）、注册启动完成回调（`ctx.get('appReady')?.onReady(fn)`）、请求有界干净退出（`ctx.get('appExit')?.(code)`）。

---

## 4. 可直接复制的最小可运行冒烟插件蓝图

该蓝图**零外部依赖**（无需裸 `@deepseek-ai/*` 运行时导入），因此在**两种模式**下表现完全一致：
1. **Bundle 安装模式：** `dsh plugin --profile smoke-test add ./examples/smoke-plugin`（验证 `dsh.bundle`、`engines.dsh`、`pnpm` 链接以及 profile 协调）。
2. **直接 `--patch` 叠加模式：** `dsh --profile smoke-test --patch ./examples/smoke-plugin/cordis.patch.yml`。

它能在**零 API Key、零网络请求**的情况下实证验证：清单解析、Cordis 激活、`/smoke` 斜杠命令注册与执行、`smoke_ping` 工具注册 + `tools/pre-execute` hook 拦截与执行、`ctx.systemPrompt.section` 装配，以及干净有界退出。

### 文件 1：`examples/smoke-plugin/package.json`

```json
{
  "name": "dsh-smoke-plugin",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "main": "./index.js",
  "exports": {
    ".": "./index.js",
    "./package.json": "./package.json"
  },
  "engines": {
    "dsh": ">=0.3.0-rc.0 <0.4.0"
  },
  "dsh": {
    "manifestVersion": 1,
    "bundle": {
      "patch": "./cordis.patch.yml"
    }
  }
}
```

### 文件 2：`examples/smoke-plugin/cordis.patch.yml`

```yaml
- insert:
    - id: smoke-plugin
      name: ./index.js
      config:
        greeting: hello-from-smoke-plugin
```

*（说明：使用 `./index.js` 可同时兼容 `dsh plugin add ./examples/smoke-plugin` 和 `--patch ./examples/smoke-plugin/cordis.patch.yml`，因为 `anchorInsertedPluginNames` 在每一层都会相对于 `cordis.patch.yml` 解析 `./index.js`！请始终使用正斜杠 `./`，切勿使用 `.\`。）*

### 文件 3：`examples/smoke-plugin/index.js`

```js
export const name = 'smoke-plugin'
export const inject = ['commands', 'tools', 'systemPrompt', 'agents']

export function apply(ctx, config = {}) {
  const greeting = typeof config.greeting === 'string' ? config.greeting : 'hello-from-smoke-plugin'
  let hookSawSmokePing = false

  // 1. 注册斜杠命令（/smoke）
  ctx.commands.register({
    name: 'smoke',
    description: 'Smoke-test slash command',
    input: { hint: '[text]' },
    handler: ({ rawInput }) => ({
      kind: 'success',
      text: `${greeting}:${rawInput.trim() || 'ok'}`,
    }),
  })

  // 2. 使用原始 ToolDefinition 注册自定义工具（无需裸包名导入）
  ctx.tools.register({
    name: 'smoke_ping',
    host: 'independent',
    description: 'Echo a smoke-test message.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        message: { type: 'string', description: 'Message to echo' },
      },
      required: ['message'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          echo: { type: 'string' },
          greeting: { type: 'string' },
        },
        required: ['echo', 'greeting'],
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args) {
      return { echo: String(args.message), greeting }
    },
  })

  // 3. 注册 tools/pre-execute 瀑布流 hook
  ctx.on('tools/pre-execute', async (exec, next) => {
    if (exec.name === 'smoke_ping') hookSawSmokePing = true
    return next()
  })

  // 4. 注册系统提示词段落
  ctx.systemPrompt.section({
    name: 'smoke:section',
    order: 5000,
    interpolate: false,
    text: `SMOKE_PLUGIN_ACTIVE:${greeting}`,
  })

  // 5. 仅在传入 --smoke-self-test 时触发的可选自检测试框架
  const cliArgs = ctx.get('cmdlineArgs')?.get() ?? []
  if (!cliArgs.includes('--smoke-self-test')) return

  const ready = ctx.get('appReady')
  const exit = ctx.get('appExit')
  if (!ready || !exit) return

  ready.onReady(() => {
    void (async () => {
      let handle
      try {
        const ac = new AbortController()
        const sessionId = `smoke-${Date.now()}`
        handle = await ctx.agents.create({
          sessionId,
          meta: { cwd: process.cwd() },
        })
        const { agent } = handle

        const cmdList = ctx.commands.list(agent).map(c => c.name)
        const cmdExec = await ctx.commands.execute(agent, '/smoke ping', [], ac.signal)
        const toolBatch = await ctx.tools.execute({
          calls: [{
            type: 'tool-call',
            id: 'call-smoke-1',
            name: 'smoke_ping',
            arguments: JSON.stringify({ message: 'pong' }),
          }],
          agent,
          signal: ac.signal,
        })
        const assembly = await ctx.systemPrompt.assemble({
          scope: agent,
          agent,
          session: agent.session,
        })
        const sectionFound = assembly.sections.some(
          s => s.name === 'smoke:section' && s.text.includes(greeting),
        )
        const toolOutcome = toolBatch.results[0]?.result

        const report = {
          ok:
            cmdList.includes('smoke')
            && cmdExec?.result.kind === 'success'
            && cmdExec.result.text === `${greeting}:ping`
            && hookSawSmokePing === true
            && toolOutcome?.isError === false
            && toolOutcome.value?.echo === 'pong'
            && sectionFound === true,
          platform: process.platform,
          node: process.version,
          dshHome: ctx.get('profileContext')?.home,
          commandRegistered: cmdList.includes('smoke'),
          commandResult: cmdExec?.result,
          hookIntercepted: hookSawSmokePing,
          toolResult: toolOutcome?.isError ? toolOutcome.error : toolOutcome?.value,
          promptSectionFound: sectionFound,
        }
        process.stdout.write(`SMOKE_RESULT=${JSON.stringify(report)}\n`)
        await handle.dispose()
        handle = undefined
        exit(report.ok ? 0 : 1)
      } catch (err) {
        if (handle) await handle.dispose().catch(() => {})
        process.stderr.write(`SMOKE_ERROR=${err instanceof Error ? err.stack : String(err)}\n`)
        exit(1)
      }
    })()
  })
}
```

### 验证命令（Windows 与 WSL）

```powershell
# 1. 将 bundle 安装到隔离的自定义 profile 并验证清单/叠层合成：
.\scripts\dsh-win.ps1 plugin --profile smoke-test add .\examples\smoke-plugin
.\scripts\dsh-win.ps1 smoke-test --dump-config          # 必须显示 "# == dsh-smoke-plugin" 与行 "id: smoke-plugin"

# 2. 实时运行时执行实证（零 API Key，零网络）：
.\scripts\dsh-win.ps1 smoke-test --smoke-self-test      # 必须输出 SMOKE_RESULT={"ok":true,...} 且退出码为 0

# 3. 直接 --patch 叠加实证（不安装到 profile）：
.\scripts\dsh-win.ps1 headless --patch .\examples\smoke-plugin\cordis.patch.yml --dump-config
```

*（WSL2 启用后，同样命令可直接通过 `./scripts/dsh-wsl.sh` 或 `.\scripts\dsh-wsl.ps1` 运行。）*

---

## 5. `dsh-swarm` 可行性、能力与差距矩阵

`dsh-swarm` 旨在构建高质量的 `/handoff` 模式，通过持久化 handoff 内核融合 Antigravity 的 **`grill-me` + `boost` + `teamwork` + `swarm`**。以下为对照 `@deepseek-ai/dsh@0.3.0-rc.4` 验证后的能力映射表：

| `dsh-swarm` 需求 | `dsh@0.3.0-rc.4` 原生能力 | 支持等级 | 差距、约束与推荐内核设计 |
|---|---|---|---|
| **`/handoff` 斜杠命令入口与子命令**（`status`、`pause`、`resume`、`cancel`、`mode`） | `ctx.commands.register({ name: 'handoff', input: { hint, attachments: true }, handler })` | **原生（100%）** | 在 LLM 回合前执行；记录 `command/run` + `command/done`；适用于 Web UI 及所有支持命令的适配器。对于不交互解析 `/slash` 的 `headless` CLI，可暴露 `--handoff` 应用/补丁参数或在 `agent/pre-step` 中识别 `/handoff`。 |
| **持久化 Handoff 内核状态机**（`GRILL` -> `PLAN/SPLIT` -> `SWARM/EXECUTE` -> `VERIFY` -> `SYNTHESIZE`） | `PluginRecordMap` + `appendPluginRecord(session, 'plugin:dsh-swarm/handoff-state', data)` + `pluginRecordOf(event)` + `ctx.sessionProjections.register(...)` + `ctx.storageDomain.open(...)` | **原生（100%）** | 必须使用 `appendPluginRecord`（会设置 `ignorable: true`）——直接用 `session.append()` 写入未知类型会导致会话重载失败（`dsh-session-persistence/src/storage-contract.ts:75-77`）。`wire` 视图可自动驱动 Web UI 实时组件！ |
| **`grill-me`（交互式歧义澄清 / 结构化问答）** | `ctx.userQuestions.ask()` / `askTimed()` + `dsh-tool-ask-user` + `dsh-plan-mode` 模式 | **原生（仅限 Root）** | **关键约束：** 若由子代理调用（`origin === 'subagent'`，`dsh-user-questions/src/index.ts:164-169`），`UserQuestionService.assertLiveRoot()` 会抛出 `DELEGATED_CALLER`。**设计：** 将 `grill-me` 阶段严格限定在 **root** agent 上运行（通过 `AgentToolRegistry` + 阶段提示词段落渐进式披露工具）；在未挂载 UI 应答器的 `headless` 模式（`NO_PROVIDER`）下，应跳过/自动消解或给出清晰提示后退出。 |
| **`boost`（按阶段与任务难度动态路由模型/推理强度，兼顾质量与成本）** | `agent.model.select({ provider, model, reasoningEffort })` + `ctx.subagents.selectModel(childId, ...)` + `startActivation({ agentOptions })` + `ctx.llm.listModels()` | **原生（100%）** | 可按步骤和按 worker 将低成本/高速模型（`deepseek-flash` / 低推理强度）路由给机械性执行 worker，将深度推理模型路由给架构师/校验器/高难任务！切换前通过 `ctx.llm.resolveCallConfig()` 校验可用性，确保用户只配置了单个模型时也能优雅降级。 |
| **`teamwork`（共享任务 DAG、写作用域划分、CAS 认领）** | `ctx.agentTeams`（`setEnabled(root, true)`、`createTask`、`updateTask`、`listTasks`、`blockedBy`、`writeScopes`） | **原生（95%）** | **差距 1：** `writeScopes` 重叠仅作建议性警告（并非硬锁）-> 必须在插件内通过 `tools/pre-execute` 或 `ctx.tools.guard()` 对写文件工具实施严格的按 worker 写作用域校验！**差距 2：** 任务变更不会自动启动空闲负责人 -> handoff 内核必须监听 `session/event` / `subagent/end`，并通过 `ctx.subagents.sendMessage()` 或 `startActivation()` 派发就绪任务。 |
| **`swarm`（并行 worker、KV 缓存 fork、点对点消息、校验器闭环）** | `ctx.subagents.startActivation({ provider: 'spawn' \| 'fork', outputSchema, ... })`、`sendMessage`、`resolveName`、`interrupt`、`waitForTreeWork`、`drainDescendants` | **原生（90%）** | **差距 1：** 默认 `maxActiveSubagents = 8`、`maxDepth = 1`（volatile 设置）。必要时显式传入 `maxDepth`，并在内核中配合 `capacityOf(root)` 实现背压队列。**差距 2：** 节点之间无内置发布/订阅“共享消息板”（`send_message` 为点对点）-> 可通过 `appendPluginRecord()` 追加持久化 `'plugin:dsh-swarm/board-post'` 插件记录，并在 `AgentToolRegistry` 上提供 `board_post` / `board_read` 工具配合 `@mention` 自动经由 `ctx.subagents.sendMessage()` 唤醒（或采用基于 `ctx.agents` 的专用 worker 池；参见 `docs/antigravity-swarm-analysis.zh.md` §3.2 #1）！ |
| **隔离的 worker 工作区（Git worktree）** | `@deepseek-ai/dsh-experimental-worktree`（`ctx.worktrees`：`create`、`enter`、`exit`） | **可选 Bundle** | 默认未挂载于 `dsh-base`。`dsh-swarm` 应将 `ctx.worktrees` 视为可选依赖（`ctx.inject(['worktrees'], ...)`），在 worktree 不可用或非 Git 仓库时回退至严格的 `tools/pre-execute` 互不重叠写作用域守卫。 |
| **自治多轮续跑与停止门禁校验** | `agent/turn-stopping`（`agent.steer(...)`）+ `exec.concludeTurn()` + `ctx.goals` | **原生（100%）** | `agent/turn-stopping` 让内核能够阻止过早停止，直到所有 swarm 任务与校验器检查全部通过，同时配合硬性的轮次/预算熔断器！ |
| **上下文卫生（交接压缩与干净分叉）** | `ctx.compaction.compactNow()` / `compactRegion()` + `subagent_fork`（`inheritsParentContext: true`）+ `ctx.agents.create({ seed, parentSource })` | **原生（100%）** | 对独立 worker 使用 `spawn`（全新上下文 + 结构化交接简报）以削减 token 成本；当 worker 需要复用父节点探索 KV 缓存时使用 `fork`；上下文压力较高时在最终综合前压缩 root 上下文。 |
| **按阶段塑形系统提示词与工具集** | `ctx.systemPrompt.section({ name, order, text })` + `AgentToolRegistry.set(agent, ...)` + `agent.ctx.tools.restrict(...)` | **原生（100%）** | 动态塑形各阶段指令（`GRILL`、`PLAN`、`EXECUTE`、`VERIFY`），并通过 `agent.ctx.tools.restrict({ deny: [...] })` 禁止只读校验 worker 使用写工具！ |
| **实时状态 UI / 进度仪表盘** | Web UI：`dsh.client` + `ctx.slots`（`conversation.input.dock`、`conversation.session.panel.activity.item.content`、`conversation.chat.commandview`）+ `SessionProjection` + `@Remote` RPC | **Web 原生；无内置 TUI** | **差距：** `0.3.0-rc.4` 未内置 TUI。将 `dsh-swarm` 的实时仪表盘构建为 `dsh.client` Web UI 模块（停靠栏 + 会话活动面板 + `/handoff` 命令视图），同时在 `session/event` 上发出结构化进度事件，使 headless/ACP/SDK 客户端也能观察到清晰记录。 |
| **在 pre-execute hook 中改写工具参数** | `tools/pre-execute` 仅返回 `allow \| deny \| cancel \| ask`（参数已冻结） | **不支持（设计使然）** | 应通过拒绝并附带纠正反馈（或 `tools/post-execute` 结果增强 / `additionalContexts`）来执行策略，绝不尝试原地篡改工具参数。 |

---

## 6. Windows 与 WSL 插件开发规范

| 关注点 | 跨平台插件规范（`dsh-swarm` 与冒烟插件） | 源码位置 |
|---|---|---|
| **补丁文件路径** | 在 `cordis.patch.yml` 中始终使用 POSIX `./` / `../`（严禁 `.\`） | `dsh-app-boot/src/index.ts:569` |
| **平台声明** | 省略 `dsh.bundle.platforms`（即支持 Win、Linux、macOS、WSL）。仅在需要显式限制时设置 `['win32', 'linux', 'darwin', 'wsl']` | `dsh-app-boot/src/bundle-platform.ts:27-35` |
| **Shell 工具中立性** | 不要在守卫/限制逻辑中硬编码 `bash` 或 `pwsh` 工具名；在 `win32` 上 `dsh-base` 挂载 `tool-pwsh`（禁用 `tool-bash`），而在 Linux/WSL 上挂载 `tool-bash`（禁用 `tool-pwsh`）！请按工具能力检查或同时覆盖两者名称 | `dsh-base/cordis.patch.yml:300-306` |
| **编排工具的 host 声明** | 为 swarm/board/handoff 类工具设置 `host: 'independent'`，确保即使 agent 指向远端 exec host 也能保持行为一致 | `dsh-tools/src/contracts.ts:114-122` |
| **本地开发链接与 peer 依赖** | 在 **`peerDependencies` 与 `devDependencies`** 中同时声明 `@deepseek-ai/*` 运行时 API；通过 `dsh plugin --profile <name> add ./pkg` 安装/链接（Windows junction 与 Linux symlink 都会经 `realpathSync.native` 被记录进 `linkedRoots`） | `dsh-app-boot/src/profile.ts:269-318`, `resolver.ts:234-256` |
| **WSL 文件系统存放位置** | 在 WSL 中，将运行时和 profile 目录置于原生 ext4（`$HOME/.lingshu-swarm-clean/`），而非 `/mnt/f/...`，以保留 POSIX `0600` 权限位、symlink 性能及 `bwrap`/Landlock 兼容性 | `dsh-credentials-local/src/index.ts:127-146`, `dsh-sandbox-local/src/index.ts:88-94` |
| **换行符规范** | 所有 shell 脚本严格使用 LF（`\n`）；JS/TS/YAML/JSON 使用无 BOM 的 UTF-8 | 跨平台工程卫生标准 |
