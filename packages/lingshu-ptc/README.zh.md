# 灵枢 · PTC

[English](README.md) · [预设定义](src/preset.json) · [Headless 补丁](headless-ptc.patch.yml)

这个原生模块向 Web 新会话注册 `lingshu-ptc`，保留 DSH 默认预设。Handoff 和项目记忆都是可选的。启用后在新会话的模式选择器中选择「灵枢 · PTC」。`/lingshu ptc` 可查看入口提示。

- `run_code` 使用本轮 SDK 中声明的工具。当前角色、宿主配置和已启用的其他模块共同决定可用集合。
- 已启用项目记忆且上游提供直接检索时，主会话还可以直接调用 `notebook_recall`。它不会进入程序或成员的 SDK。
- 只要运行中的会话仍在使用此预设，中心就会拒绝更新、禁用或卸载。先关闭相关会话。恢复旧会话前先重新启用预设。
- Headless 可按需用 `--patch ./headless-ptc.patch.yml` 切换该次运行的工具注册表，无需安装 Web 预设。
- 用 `npm run build` 单独构建。`dist/current.txt` 给出包名。独立开发包支持 `node scripts/modules.mjs pack <本目录> --stage web`。

`server.ts` 注册预设与模块的 Cordis 服务。`src/ptc.ts` 管理工具注册表。核心仅提供通用 `dsh-swarm/entry` 桥接，预设定义和工具策略随这个包单独更新。
