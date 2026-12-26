# 用 run_code 驱动交接

每段是一次 `run_code` 的 `code`。同时传简短的 `description`，如「核对交接简报」。先读本轮 SDK 声明。只使用已出现的绑定。独立的只读查询可以 `Promise.all`，有副作用的调用逐一等待。示例中的任务、路径和命令要换成当前仓库中已核对的值。

## 读取

若直接工具列表另有 `notebook_recall`，由主会话在程序外按 [项目记忆](memory.md) 查证。LLMnotBook 0.6 不接受程序内嵌套调用。不要通过终端、工作树或其他模型代读。

### 接手快照

```ts
inspect(await tools.swarm({ action: "brief" }))
```

协调者可加 `name: "api"` 获取指定成员的范围。需要知道成员确切状态和工作树位置时，读取 `action: "status"`。无需每轮重复取快照。

### 核实原帖

```ts
{
  const page = await tools.read_board({ seqs: [3] })
  inspect(page.posts.map(({ seq, author, tag, text }) => ({ seq, author, tag, text })))
}
```

将 3 换成实际引用的编号。定点取帖不会推进已读位置。增量查阅用 `since` 和返回的 `nextSince` 翻页，别把板头当成已读游标。

### 分批检查项目

```ts
{
  const files = ["README.md", "package.json"]
  const results = await Promise.allSettled(files.map(file_path => tools.read({ file_path })))
  inspect(results.map((r, i) => [files[i], r.status === "fulfilled"
    ? JSON.stringify(r.value).slice(0, 600)
    : String(r.reason).slice(0, 160)]))
}
```

先确定真实入口。按问题取相关行，不要把所有文件发回模型。技能资源相对于 `(await tools.skill({name:"lingshu-handoff"})).resourceBase`。若 `kind` 为 `"directory"` 且当前宿主可读，用 `resourceBase.path` 加上 `/references/workflow.md` 等相对路径传给 `tools.read`。

## 计划与派发

### 建立最小计划

```ts
inspect(await tools.swarm({
  action: "plan",
  planItems: [
    { id: "api", title: "订单 API 返回下一页游标", owner: "api",
      ownedPaths: ["src/orders.ts", "test/orders.test.ts"], acceptance: "npm run test:api" },
    { id: "web", title: "列表追加且保留选中项", owner: "web", blockedBy: ["api"],
      ownedPaths: ["src/list.tsx", "test/list.test.tsx"], acceptance: "npm run test:web" }
  ]
}))
```

### 派发就绪项

```ts
inspect(await tools.swarm({ action: "add", name: "api", brief: "保留 items 字段，末页 nextCursor 为空。" }))
```

先核对返回的工作区与降级提示。如果没有独立工作，再进入等待。派发多名成员也要逐一等待启动回执，实际工作由成员并行完成。

### 汇报后等待

```ts
{
  const receipt = await tools.post_message({
    text: "@coordinator [blocked] test/list.test.tsx 重复点击出现两次请求。下一步在请求期间禁用按钮。",
    meta: { taskId: "web" }
  })
  inspect(receipt)
  inspect(await tools.swarm_wait({}))
}
```

示例仅用于已经重现该失败的成员。若还有可推进的工作，继续处理，不必等待。独立等待直接用 `inspect(await tools.swarm_wait({}))`。不能在等待后安排必须执行的语句。返回 `wokeImmediately` 时，先看返回的 `posts`。

## 验证与收尾

### 合入一棵已就绪的树

```ts
inspect(await tools.swarm({ action: "land", name: "api" }))
```

等回执后再决定是否继续。多棵树互相依赖且都已就绪时可用逗号分隔成员名或 `"all"`。仅 `ok` 为真不能证明测试已经运行。核对 `fullyLanded`、`shadowVerify.phase`、`skippedVerify`、`landId` 和 `appliedFiles`，批量合入另查 `results`。再核对主树。

### 确认已验证的单项

```ts
inspect(await tools.swarm({ action: "plan", planItems: [{ id: "api", status: "done" }] }))
```

只在证据充分且该项尚未由系统完成时使用。

### 协调者收尾

确认计划、实际合入文件和主树验证结果一致后再执行。将摘要换成真实结果，不 @ 任何人。

```ts
{
  const receipt = await tools.post_message({ text: "[done] 已合入分页改动，主树 node verify.mjs 通过。" })
  inspect(receipt.blockedClose
    ? { closed: false, members: receipt.unlandedMembers, warning: receipt.warning }
    : { closed: receipt.tag === "done", seq: receipt.seq, lessons: receipt.architectureLessons })
}
```

若收尾被拦截，保留原树，检查尚未合入的文件和验证记录。不要重复发完成消息。成功收尾后直接向用户报告证据和仍待注意的问题，不再等待。

## 程序失败

工具可能抛出 `ToolCallError`，也可能正常返回 `ok: false`。预算耗尽、超时、输出截断或环境重置都不能证明先前操作没发生。先核对成员、任务、公共板与 Git 现场，只重试尚未生效的步骤。跨回合、压缩与重启不要依赖上一个程序里的变量。
