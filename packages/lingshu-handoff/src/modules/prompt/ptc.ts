/** Translate the protocol's compact tool notation for PTC bindings. */
export const PTC_CALL_HINT = 'PTC：协作工具在 `run_code` 内调用本轮 SDK 声明的工具，如 `inspect(await tools.swarm({action:"brief"}))`。发帖用 `tools.post_message({text})`。逐项 await 写操作，`inspect(await tools.swarm_wait({}))` 放最后。'
