# 灵枢模块运行时

[English](module-runtime.md) · [安装与升级](features.zh.md) · [开发指南](hot-modules.zh.md)

## 边界

`dsh-swarm` 0.3.0 的 [服务端入口](../packages/dsh-swarm/src/index.ts) 和 [浏览器入口](../packages/dsh-swarm/src/client.tsx) 使用空目录。构建核心时只打包框架、通用 SDK、工具注册桥、隔离执行器与功能中心。发行包里的 `modules/` 和离线工具单独交付，主插件不从这个目录自动执行任何代码。

| 责任 | 所在位置 | 是否随核心分发 |
| --- | --- | --- |
| 接入 DSH、所有者鉴权、目录和 `/lingshu` | [host.ts](../packages/dsh-swarm/src/platform/host.ts) | 是 |
| 安装副本、修订、文件锁与原子提交 | [module-store.ts](../packages/dsh-swarm/src/platform/module-store.ts) | 是 |
| 校验依赖、信任和回滚 | [manager.ts](../packages/dsh-swarm/src/platform/manager.ts) | 是 |
| 模块的 Cordis 作用域、资源释放和状态 | [runtime.ts](../packages/dsh-swarm/src/platform/runtime.ts) | 是 |
| 面板加载、清理与重试 | [catalog.ts](../packages/dsh-swarm/src/platform/catalog.ts) | 是 |
| 协作生命周期、看板、工作树、协议与技能 | [lingshu-handoff](../packages/lingshu-handoff/README.zh.md) | 否 |
| 项目查证状态、回执、技能和笔记本入口 | [lingshu-memory](../packages/lingshu-memory/README.zh.md) | 否 |
| 会话预设、程序工具策略与 Headless 补丁 | [lingshu-ptc](../packages/lingshu-ptc/README.zh.md) | 否 |
| 后台协作面板、模型规划与隔离执行 | [lingshu-skydive](../packages/lingshu-skydive/README.zh.md) | 否 |

## 一次更新如何生效

1. 所有者预览本机候选包或上传的轻量包。框架校验 `lingshu-module/v1` 并计算规范化内容的 SHA-256。这一步不会运行模块代码。
2. 安装复制包到当前配置的注册表并设为停用。启用原生版本需要确认其内容指纹。替换运行中的原生版本要同时匹配目录修订号、旧指纹、新指纹和本次信任。
3. 写操作按顺序处理。宿主取得锁并校验当前修订号，先将待写入的快照同步到临时文件。通过忙碌检查后，只销毁需要撤回的作用域。其余模块保留实例和会话状态。
4. 宿主在新的作用域加载服务，注册命令、RPC、工具和可选技能。目标就绪后提交快照。服务端启动或写入失败时，框架尝试恢复之前的版本。原生代码对外部系统的修改无法由框架撤销。
5. 浏览器重新读取目录，按模块 ID 和指纹撤下旧组件、样式及注册项。只有启用的原生包能返回匹配当前指纹的界面代码。面板加载异常可单独重试，服务端仍能管理该包。

`pending` 表示等待宿主服务，`blocked` 表示缺少必需依赖，`failed` 表示启动或界面挂载失败。目录保留错误条目，便于停用、更新或卸载。模型只看得到当前会话实际注册的工具和技能，不接收安装管理权限。

## 让两个可选模块协作

- `requires` 声明不可缺少的模块。`after` 仅在两个包都已安装时决定启动顺序。`inject` 声明必需的 Cordis 服务。可用 `ctx.host.inject` 接入会反复出现或消失的可选服务。
- 项目记忆提供 `lingshuMemory` v1。Handoff 校验收到的状态、计数、标志和时间，只有活跃主会话写入简化回执。没有服务或协议不兼容时，协作可继续。移除记忆模块后，旧记录仍属于原会话。
- PTC 通过通用 [entry 桥](../packages/dsh-swarm/src/entry.ts) 关联已激活的注册表。它按会话实际能力公开程序工具。安装任何模块都不会自动扩充第三方笔记本授权。
- 自定义界面可在 `mount(host, enabled, subscribe)` 中观察可选功能开关。用 `host.effect` 绑定清理。服务器使用 `ctx.onDispose`、`ctx.signal` 和 `ctx.beforeDisable` 管理生命周期。保持可变状态在 `setup` 内，避免模块加载时产生副作用。

## 独立交付

使用开发包里的 `examples/memory` 可以看到服务、RPC、面板、技能的最小组合。用 `module:new` 创建新标识。发布更新时保持原 ID 与类型，在 `module.json` 中设置版本，运行 `npm run build`，只分发 `dist/current.txt` 指向的文件。

在主仓库批量组装测试发行包时，从 `packages/dsh-swarm` 执行以下命令。两个输出目录需要可写，发行目录应为新目录。

```sh
npm run build
npm run build:modules
npm run check:all
npm test
npm pack
node ../../scripts/assemble-release.mjs ./dsh-swarm-0.3.0.tgz ./release-0.3.0
npm run export:modules -- ./development ../lingshu-handoff ../lingshu-memory ../lingshu-ptc ../lingshu-skydive
```

[批量构建器](../scripts/build-modules.mjs) 扫描 `packages/*/module.json`。额外交付文件可在模块自己的 `package.json` 中通过 `lingshu.releaseFiles` 声明，键是发行包内相对路径，值是模块内相对路径。开发包只复制显式指定的源码示例。批量构建和核心打包均不属于单模块更新流程。

[边界测试](../integration/test/separation.test.ts) 核对核心产物和独立编译结果。[空配置测试](../integration/test/fixtures/empty-probe.mjs) 通过真实 DSH 管理接口验证首次安装、信任、替换、资源回收和卸空。要测试解压后的发行包，可将 `DSH_SWARM_TEST_RELEASE_DIR` 指向其目录、`DSH_SWARM_TEST_TGZ` 指向目录中的核心压缩包，按需将 `DSH_SWARM_TEST_NOTEBOOK` 指向构建好的上游插件。
