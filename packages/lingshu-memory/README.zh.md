# 项目记忆 · memory

[English](README.md) · [使用与隐私](../../docs/project-memory.zh.md) · [技能](skills/lingshu-memory/SKILL.md)

一个可单独安装的原生模块。无需 Handoff 或灵枢 PTC。Web 面板显示当前主会话的只读入口和最近一次查证状态，在同一配置存在 LLMnotBook 页面时提供跳转。`/lingshu memory` 可在命令栏查看状态。`/lingshu-memory` 按需载入 AI 指引。

## 使用

1. 先核对当前代码和用户最新要求。需要历史依据时，在 LLMnotBook 中核对项目、提供方、模型及允许使用的来源。
2. 仅由主会话直接使用本轮声明的 `notebook_recall`。工具可见并不能说明已经获得权限。没有直接入口时，使用用户提供的资料并保留不确定项。
3. 启用 Handoff 后可用 `/handoff memory` 生成记忆草稿。仅供人工复核。禁用本模块时，运行时状态与技能会撤回，已保存的协作事件与独立笔记本仍保留。

## 维护

- 在本目录执行 `npm run build`。`dist/current.txt` 指向单一交付文件。在独立开发包内也可执行 `node scripts/modules.mjs pack <本目录> --stage web`。
- `npm run export:skill -- <目标父目录>` 可单独导出 Codex 技能，保留已有同名目录。
- `src/server.ts` 仅在直接工具结果事件上生成状态，`src/notebook.ts` 负责摘要。`lingshuMemory.apiVersion` 为 1。`subscribe` 向订阅方提供会话代理和只读回执，回执只含状态、计数、标志与时间。可选消费者自行校验回执。原始摘录、查询与来源路径不会写入回执。模型自身的聊天记录可能包含工具原文。
- 卸载不会删除 LLMnotBook，也不会修改其授权。标准预设中的上游工具由上游管理。
