# Lingshu PTC

[简体中文](README.zh.md) · [Preset](src/preset.json) · [Headless overlay](headless-ptc.patch.yml)

This native module registers `lingshu-ptc` for new Web sessions, preserving the DSH default. Handoff and project memory are optional. Enable it, choose 灵枢 · PTC in a new session, or run `/lingshu ptc` for instructions.

- Use `run_code` only with tools declared by the current SDK. The role, profile and enabled modules determine that set.
- When memory is enabled and direct retrieval is available upstream, the root may also call `notebook_recall` directly. It stays out of programs and member SDKs.
- The center refuses to replace, disable or uninstall this preset while a live session uses it. Close those sessions first. Enable the preset before resuming older sessions that refer to it.
- Headless runs can use `--patch ./headless-ptc.patch.yml` to select the program registry for that invocation without installing the Web preset.
- Build with `npm run build`. `dist/current.txt` names the output. The offline kit supports `node scripts/modules.mjs pack <this-directory> --stage web`.

`server.ts` registers the preset and its Cordis service. `src/ptc.ts` manages the tool registry. The core exposes a generic `dsh-swarm/entry` bridge. The definition and tool policy ship in this package.
