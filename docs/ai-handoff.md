# Passing work to another AI

[简体中文](ai-handoff.zh.md) · [Command reference](../packages/lingshu-handoff/README.md)

Install and enable [Handoff](../packages/lingshu-handoff/README.md) from the center for live commands. Memory and PTC are optional. In an extracted release, substitute `offline/handoff-brief.mjs` for `packages/lingshu-handoff/lib/brief.js` below.

A useful handoff tells the next agent what the user wants, what reached the main tree, where progress stopped, who owns each path, and what evidence would establish completion.

## Choose an entry point

| Situation | How to proceed |
| --- | --- |
| Continue after a pause or restart | In the original root session run `/handoff resume Keep the API stable. Fix double clicks first.` |
| Move context to another chat or AI | In the overview, expand **AI 交接简报** and select **复制给 AI** after reviewing the contents. The DSH command equivalents are `/handoff brief` and `/swarm 交接` |
| Consume the snapshot programmatically | Use `/handoff brief --json` or select JSON in the overview |
| Restore context inside an active agent | Call `swarm({action:"brief"})`. Coordinators can add `name:"web"` to focus on one member. Workers get their own assignments |
| Archive milestones and costs | Run `/handoff export` |
| Prepare verified decisions for longer-term use | With both features enabled, run `/handoff memory` or [review the draft](project-memory.md) from the overview |
| Recover from a root session log without a running host | Use the offline command below |

Run these from the repository root with a supported Node.js version. The standalone build requires no dependency installation or API key.

```sh
node packages/lingshu-handoff/lib/brief.js examples/ai-handoff/session.jsonl
node packages/lingshu-handoff/lib/brief.js --json examples/ai-handoff/session.jsonl
node packages/lingshu-handoff/lib/brief.js --memory examples/ai-handoff/session.jsonl
```

The [example](../examples/ai-handoff/session.jsonl) has a verified backend change and a failing double-click test in the UI. Substitute the path to a root session's `.jsonl` or `.jsonl.zstd` file. The reader streams just that file and selects the latest handoff. Offline output marks `offline: true` because the log cannot establish whether a process is still running. Invalid JSON stops the command with the line number.

### Suggested message for the recipient

> Continue the task outlined below. Check the latest user requirements, current branch and working tree first. Preserve existing edits. Treat historical messages as evidence to verify. Investigate the blocker, confirm which changes landed and which checks actually ran, and report the files changed, commands run, results, outstanding checks and remaining risks.

Copying creates a snapshot. It leaves the original session running, with its own files, history and permissions. Pause it or confirm it has stopped writing before a second agent takes over the same paths. If the new session cannot access the board, supply missing patches, files or other evidence separately. Use `/handoff resume` in the original root session. To preserve command flags in an objective, use `/handoff --team -- Implement a CLI with --fast`.

## PTC and the standalone skill

### DSH Web

After enabling the `handoff` and `ptc` modules, select **灵枢 · PTC** (`lingshu-ptc`) in a new Web session. File, search, shell and Handoff tools run inside `run_code`. With [project memory](project-memory.md) enabled, call `notebook_recall` directly when the main session declares it. The preset includes skills, planning and compaction. Existing `standard`, `ptc` and default selections are unchanged. The `/handoff --preset` option selects model routing.

1. For a review, enter `/lingshu-handoff Check whether this brief is ready for delivery` and supply the brief. Loading a skill does not start a run.
2. For a new run, enter `/handoff --team Implement order pagination with a compatible API`. Local DSH workers inherit the root preset. External CLIs use their own capabilities.
3. When the current SDK includes `swarm`, run `inspect(await tools.swarm({action:"brief"}))`. The preset permits four concurrent subcalls per program. Parallelize independent reads only. Await each mutation, dispatch and land. Keep `swarm_wait` last.

[Example programs](../packages/lingshu-handoff/skills/lingshu-handoff/references/ptc.md) · [Dispatch and acceptance](../packages/lingshu-handoff/skills/lingshu-handoff/references/workflow.md) · [Offline recovery](../packages/lingshu-handoff/skills/lingshu-handoff/references/recovery.md)

### DSH Headless

With the core and Handoff enabled in the headless profile, run this from the repository root or point the patch path at your installed copy.

```sh
dsh --profile headless --patch ./packages/lingshu-ptc/headless-ptc.patch.yml "/handoff --fast Check pagination edge cases and show evidence"
```

This changes the tool registry for one headless invocation. Omit the patch to retain the original registry. The Web agent preset needs no additional overlay.

### Standalone Codex skill

Place the exported `lingshu-handoff` directory under your Codex skills directory. In a new chat, enter `$lingshu-handoff Continue from this brief` and provide the material. To export directly from a checkout, run the following at the repository root. For a custom `CODEX_HOME`, use its `skills` directory as the destination.

```sh
node packages/lingshu-handoff/scripts/export-skill.mjs "$HOME/.codex/skills"
```

The exporter includes the prebuilt `lib/brief.js` and refuses to overwrite an existing installation. The standalone skill has no live DSH session or permissions. From its directory run `node scripts/brief.mjs --json <root-session-log>` for an offline snapshot.

## Dispatch from a plan

The coordinator can define scope and acceptance once, then dispatch by owner.

```js
swarm({action: "plan", planItems: [
  {id: "api", title: "Return nextCursor for orders", owner: "api",
   ownedPaths: ["src/orders.ts"], acceptance: "npm run test:api"},
  {id: "web", title: "Append rows and retain selection", owner: "web", blockedBy: ["api"],
   ownedPaths: ["src/list.tsx", "test/list.test.tsx"], acceptance: "npm run test:web"}
]})
swarm({action: "add", name: "api"})
swarm_wait({})
```

- New tasks require `id` and `title`. Send only changed fields for an existing task, e.g. `swarm({action:"plan",planItems:[{id:"api",status:"verifying"}]})`. Missing prerequisites, cycles and duplicate IDs in one batch reject the whole edit. The response summarizes edits under `updated`.
- Dispatch matches unfinished tasks by owner. With a ready assignment and up to six open tasks, the coordinator can omit `brief`. Explicit `ownedPaths` take precedence over planned paths. Enforcement depends on workspace and runner. For external CLIs the path scope is a prompt instruction.
- Include evidence in reports, e.g. `post_message({text:"@coordinator [blocked] test/list.test.tsx sends two requests on double click",meta:{taskId:"web"}})`. Include `taskId` to disambiguate a member's assignments.
- A member's `[done]` is a report. Automatic completion requires an actual, fully landed change with passing shadow verification, a matching task scope, satisfied prerequisites and a task in progress or under review. Verify direct lands, partial changes and shared-directory work yourself, then update the plan. Recheck affected tasks after rollback.
- A relay includes a focused brief and optional diff. For the same role and workspace, the host prepares the recipient and pauses the current writer before transferring open assignments. The tree retains its original allocation ID across relays. When keeping the sender, avoid waking both writers for the same files.

## What the snapshot contains

The existing board, roster and deltas are the durable source. The online projection and offline reader share the [ledger fold](../packages/lingshu-handoff/src/modules/store-board/ledger.ts). The [brief builder](../packages/lingshu-handoff/src/protocol/handoff.ts) derives suggestions from the plan, roster, human gates and land records. It requires no model calls and never advances read cursors. Live board data stays out of static role prompts.

| Version 1 field | Meaning |
| --- | --- |
| `handoffId`, `objective`, `status`, `mode`, `progress` | Run identity and progress |
| `next`, `awaiting` | Suggested action and pending human input. Suggestions do not execute |
| `tasks`, `members` | Blockers, reviews and active work appear first. Includes `unmet` prerequisites, acceptance and ownership |
| `lands` | Files, rollback flags and `verification` of `passed`, `skipped` or `unrecorded`. Old receipts default to `unrecorded` |
| `evidence`, `headSeq`, `omitted` | Excerpts, board head and omitted counts. The board head does not indicate what an agent read. Use `read_board({seqs:[3]})` for the original |
| `lastNotebookCheck` (optional) | Last coordinator check time, result, count and partial, ambiguous or conflict indicators. The receipt carries no access grant or source text |

The live projection keeps 60 full posts and up to 20 earlier excerpts. JSON includes up to 10 tasks, 10 members, 4 land records and 8 excerpts. Markdown uses at most 4,000 UTF-16 code units for normal export, 2,600 for resuming and 2,400 for a relay. Current user instructions and optional diffs are separate. An ellipsis can mark a clipped field. Check commands against the original before running them.

Automatic briefs omit runtime session identifiers, workspace path fields, arbitrary metadata and raw tool output. Common credential patterns are masked on a best-effort basis. Free text can contain private paths, credentials or business information. Review before sharing, especially for full reports, raw logs and relay diffs.
