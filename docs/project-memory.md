# Project memory

[简体中文](project-memory.zh.md) · [Feature settings](features.md) · [AI handoff](ai-handoff.md)

Install [memory](../packages/lingshu-memory/README.md) in the center and enable it. Add [PTC](../packages/lingshu-ptc/README.md) only if you want programmatic tools. A legacy `features.memory` setting cannot install or authorize native code.

Use project memory to check why a decision was made. Use Handoff to find current owners, unlanded work and pending reviews. Check the current tree and actual tests before making claims about delivery. Either feature runs independently.

## Check historical evidence

1. From the Web session header, open **灵枢功能中心 → 项目记忆** or enter `/lingshu memory`. Refreshing reports availability and the last check for this live session. It performs no query.
2. Install [LLMnotBook 0.6.0](https://github.com/TanPowasd/LLMnotBook/blob/030a14e9118d9d3171fd12a6ac35ee2a14f012ef/README.md) separately in the same Web profile if needed. In the notebook choose sources, check the project, provider, model and snapshot, then grant read access if appropriate. Sidebar Q&A, main-agent recall and automatic archival have separate controls and are off by default. [Upstream access and archive settings](https://github.com/TanPowasd/LLMnotBook/blob/030a14e9118d9d3171fd12a6ac35ee2a14f012ef/README.md#L57-L84)
3. If using the PTC module, choose **灵枢 · PTC** in a main session. Try `/lingshu-memory Why did we retain the items field? Cite the original and check whether the constraint still applies.` On a preset without skills, ask the question directly. Paste a returned citation back into the notebook search to see the original.

The upstream tool requires a direct model call from a local main session. The Lingshu preset leaves SDK tools in `run_code` and exposes the original `notebook_recall` separately when available. Nested and worker calls are ineligible. Tool visibility alone does not establish access. [Upstream checks](https://github.com/TanPowasd/LLMnotBook/blob/030a14e9118d9d3171fd12a6ac35ee2a14f012ef/src/recall.ts#L43-L66) · [Registry](../packages/lingshu-ptc/src/ptc.ts)

| Need | Direct tool parameter `query` |
| --- | --- |
| A particular decision | Project terms such as `orders nextCursor compatibility` |
| A previous task without keywords | `@recent`, then `@recent ` plus its full citation after resolving ambiguity |
| Original or surrounding text | A complete citation, optionally prefixed by `@around ` |
| Today's due commitments | `@due`. Reconfirm current intent before taking action |

For `evidence`, check the author, time, scope, partial excerpts, conflicts and replacement relationships. Recency alone does not settle a conflict. With `insufficient`, the current snapshot did not provide enough evidence. With `unavailable`, check identity, model and sources only if necessary. A route mismatch does not imply deletion of the grant. Unknown results establish no facts. Continue with available material in Headless mode or without a notebook.

## Share minimal context

Give members the verified constraints and acceptance criteria needed for their work. A check during active collaboration adds a `notebook_check` receipt. The root brief can restore `lastNotebookCheck` across restarts. It contains only time, outcome, count and flags for partial, ambiguous or conflicting evidence. Member briefs omit this field.

The receipt excludes the query, source identifiers and excerpts. DSH chat history can still contain raw responses. Board posts may also become part of a brief. When a requested member fork contains a notebook tool call, Lingshu switches to fresh context and returns a `contextNotice`. Revoking access cannot erase copies already in chat. Upstream automatic archival, if enabled, may include other sessions and agents in the same workspace. Disabling Lingshu memory leaves the external plugin's own native controls unchanged.

## Review a draft

With both features enabled, enter `/handoff memory` or choose **AI 交接简报 → 记忆草稿**. Edit or restore the local preview and copy what you want to keep before closing it. For offline use, run this command from the repository root.

```sh
node packages/lingshu-handoff/lib/brief.js --memory examples/ai-handoff/session.jsonl
```

The draft uses at most 3,000 UTF-16 units. It separates recorded user or coordinator decisions, landed changes, skipped checks, rollbacks, verifier reports and open tasks. Verify the main tree, add applicability and expiry conditions, and remove private information. To keep selected text, paste it through the notebook's **添加资料** action. Promoting a notebook Q&A draft and authorizing a new source are separate steps. [Upstream source workflow](https://github.com/TanPowasd/LLMnotBook/blob/030a14e9118d9d3171fd12a6ac35ee2a14f012ef/README.md#L5-L12)

## Verification

In `packages/dsh-swarm`, set `DSH_SWARM_TEST_NOTEBOOK` to a built upstream checkout and optionally `DSH_SWARM_TEST_TGZ` to the plugin archive. Run `npm test -- test/e2e-web.test.ts`. The suite uses temporary profiles, synthetic documents and a simulated model with real DSH tools. Keep personal profiles and grants out of the fixtures.

[Skill](../packages/lingshu-memory/skills/lingshu-memory/SKILL.md) · [Receipts](../packages/lingshu-memory/src/notebook.ts) · [Draft builder](../packages/lingshu-handoff/src/protocol/memory.ts) · [Integration probe](../integration/test/fixtures/notebook-probe.mjs)
