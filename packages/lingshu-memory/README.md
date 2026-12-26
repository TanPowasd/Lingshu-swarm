# Project memory · memory

[简体中文](README.zh.md) · [Usage and privacy](../../docs/project-memory.md) · [Skill](skills/lingshu-memory/SKILL.md)

Install this native module on its own. Handoff and Lingshu PTC are optional. The panel shows direct recall availability and the last check for the current root session. It links to LLMnotBook if the same Web profile exposes its panel. Use `/lingshu memory` for status and `/lingshu-memory` to load the skill.

## Use

1. Check the working tree and the user's latest requirements first. For historical evidence, confirm the project, provider, model and sources in LLMnotBook.
2. Only a root session may use the directly declared `notebook_recall` tool. Visibility does not guarantee permission. When unavailable, use supplied materials and identify what remains unknown.
3. Handoff adds `/handoff memory` for a draft that needs human review. Disabling memory drops its transient state and skill while preserving prior events and independent notebooks.

## Maintenance

- Run `npm run build` here. `dist/current.txt` identifies the single package. The offline kit supports `node scripts/modules.mjs pack <this-directory> --stage web`.
- Run `npm run export:skill -- <parent-dir>` to export the Codex skill. Existing directories are preserved.
- `src/server.ts` observes direct tool results. `src/notebook.ts` summarizes them. `lingshuMemory.apiVersion` is 1. Subscribers receive the agent and an immutable receipt with status, counts, flags and time. Queries, excerpts and source paths stay out of the receipt. Chat history may still include raw tool results.
- Uninstall leaves LLMnotBook and its permissions alone. The upstream provider controls its tools in standard sessions.
