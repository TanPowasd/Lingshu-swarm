# Lingshu

[简体中文](README.zh.md) · [Install and migrate](docs/features.md) · [Develop modules](docs/hot-modules.md) · [Runtime and releases](docs/module-runtime.md) · [AI handoff](docs/ai-handoff.md) · [Project memory](docs/project-memory.md)

Lingshu is a modular host for DeepSeek Harness. `dsh-swarm` 0.3.0 keeps the original plugin ID and supplies the runtime and module center. New profiles start with **zero application modules**. Install, update and remove each module independently without rebuilding the host.

| Package | What it adds | Requirements |
| --- | --- | --- |
| [Core and module center](packages/dsh-swarm/README.md) | `/lingshu`, discovery, installer, runtime and SDK | Runs on its own |
| [Handoff](packages/lingshu-handoff/README.md) | `/handoff`, panels, worktrees, verification, briefs and `/lingshu-handoff` | Memory and PTC are optional |
| [Project memory](packages/lingshu-memory/README.md) | `/lingshu memory`, latest recall status, notebook link and `/lingshu-memory` | Runs on its own. Historical recall uses a separate LLMnotBook installation |
| [Lingshu PTC](packages/lingshu-ptc/README.md) | `lingshu-ptc` for new Web sessions | Runs on its own. Defaults stay unchanged |
| [Skydive](packages/lingshu-skydive/README.md) | `/lingshu skydive`, background actions in real browser tabs and Windows apps, draft editing and `/lingshu-skydive` | Standalone. Starts in guide mode with no system input injection |
| [Task list](examples/hot-modules/task-list.lingshu.json) | Example form, text transform, command, skill and tool | Portable file import |

With the core already installed, stage [Skydive](packages/lingshu-skydive/README.md) using `node stage-modules.mjs --profile web skydive` and install it in the module center. The [design analysis](docs/skydive.md) and [offline rehearsal](examples/skydive/index.html) document the earlier research.

## Install a release

Extract the release and run the following with DSH installed. Use Node.js `^24.22.3 || >=26.13.1`. The tested DSH release is `0.3.0-rc.4`.

```sh
dsh plugin --profile web add ./dsh-swarm-0.3.0.tgz
node stage-modules.mjs --profile web
dsh --profile web
```

The second line only stages packages on the host. To stage a subset, use `node stage-modules.mjs --profile web handoff memory`. Open 灵枢功能中心 → 安装模块 in a conversation, check the source, permissions and content fingerprint, install and then enable. Changes apply to all sessions in the profile. Choose 更新模块 in module details to replace an existing version.

Native modules run inside the host process. Stage them in the local inbox shown in the installer. You can drag a portable module into the installer directly. The core, installer, module files and authoring kit can all be distributed separately. Use the same `DSH_HOME` and operating system as the target host.

**Upgrading from 0.2**　Pause active work and back up the profile. Upgrade the plugin once, then install the modules you want to keep. Collaboration events and project files stay in place. Enable PTC before resuming sessions that used `lingshu-ptc`. See [migration and Headless instructions](docs/features.md).

## Build from source

Run from the repository root. Core and module builds are separate steps.

```sh
npm --prefix packages/dsh-swarm ci --legacy-peer-deps
npm --prefix packages/dsh-swarm run build
npm --prefix packages/dsh-swarm run build:modules
dsh plugin --profile web add ./packages/dsh-swarm
```

Start DSH Web, copy the file named in a module's `dist/current.txt` to the folder shown in the installer, and refresh the list. For sandbox development, use `scripts/dev-web-win.ps1` or `scripts/dev-web-wsl.sh` with the corresponding runtime and inbox. See the [WSL guide](env/wsl/README.md).

To rebuild a single package, run e.g. `npm --prefix packages/lingshu-memory run build`. The standalone kit works outside this repository.

```sh
npm run module:new -- notes "Notes" --native --web --skill --tool
npm run module:pack -- extensions/notes --stage web
```

Run those two commands inside the kit. Omit `--stage web` to build a file without needing a local profile.

## Use and verify

- Enable memory for history checks. Use `/lingshu memory` to check access. Configure project, model and source permissions in LLMnotBook for retrieval.
- Enable Handoff for collaboration. Try `/handoff --team Implement pagination and test the last page`. Use `/handoff brief --json` before handing work over. With both modules enabled, `/handoff memory` prepares a draft for review.
- The optional PTC preset uses `run_code` to compose declared tools. Only the root session may call `notebook_recall` directly.
- Offline, run `node packages/lingshu-handoff/lib/brief.js --json examples/ai-handoff/session.jsonl`. A release includes `node offline/handoff-brief.mjs --json <session-log>`.
- Run `npm run check` and `npm run test:core` inside `packages/dsh-swarm` for the framework. `npm run check:all` and `npm run test:all` cover the repository, including [live integration tests](integration/test). Set `LINGSHU_DSH_RUNTIME_DIR` for a custom DSH SDK installation.

## Historical references

The reports below cover earlier architecture, design decisions and measurements. Use the current guides above for package paths and development interfaces.

| Topic | 简体中文 | English |
|---|---|---|
| **Phase D Four-Pillar Sign-Off Report** | [`docs/phase7-mira-ccswitch-signoff.md`](docs/phase7-mira-ccswitch-signoff.md) | [`docs/phase7-mira-ccswitch-signoff.zh.md`](docs/phase7-mira-ccswitch-signoff.zh.md) |
| **Phase C / v0.2 Final Sign-Off Report** | [`docs/phase6-v02-signoff.md`](docs/phase6-v02-signoff.md) | [`docs/phase6-v02-signoff.zh.md`](docs/phase6-v02-signoff.zh.md) |
| **Phase 5 Final Sign-Off Report** | [`docs/phase5-final-signoff.md`](docs/phase5-final-signoff.md) | [`docs/phase5-final-signoff.zh.md`](docs/phase5-final-signoff.zh.md) |
| **Four-Pillar Advisory (V1 baseline)** | [`docs/four-pillar-advisory.md`](docs/four-pillar-advisory.md) | [`docs/four-pillar-advisory.zh.md`](docs/four-pillar-advisory.zh.md) |
| **Phase 4 Baseline Verification Report** | [`docs/phase4-verification-report.md`](docs/phase4-verification-report.md) | [`docs/phase4-verification-report.zh.md`](docs/phase4-verification-report.zh.md) |
| **UI Design System (Dark & Light)** | [`docs/ui-design-system.md`](docs/ui-design-system.md) | [`docs/ui-design-system.zh.md`](docs/ui-design-system.zh.md) |
| **Security & Reliability Audit Report** | [`docs/security-and-reliability-audit.md`](docs/security-and-reliability-audit.md) | [`docs/security-and-reliability-audit.zh.md`](docs/security-and-reliability-audit.zh.md) |
| **`LLMnotBook` Compatibility & Token Benchmark** | [`docs/benchmark-and-llmnotbook-compat.md`](docs/benchmark-and-llmnotbook-compat.md) | [`docs/benchmark-and-llmnotbook-compat.zh.md`](docs/benchmark-and-llmnotbook-compat.zh.md) |
| **Prompt Contract & Multi-Turn Eval Report** | [`docs/prompt-benchmarks.md`](docs/prompt-benchmarks.md) | [`docs/prompt-benchmarks.zh.md`](docs/prompt-benchmarks.zh.md) |
| **`dsh-swarm` Architecture Spec (Phase E Microkernel + Phase 3 baseline)** | [`docs/dsh-swarm-architecture.md`](docs/dsh-swarm-architecture.md) | [`docs/dsh-swarm-architecture.zh.md`](docs/dsh-swarm-architecture.zh.md) |
| **Antigravity Swarm Analysis** | [`docs/antigravity-swarm-analysis.md`](docs/antigravity-swarm-analysis.md) | [`docs/antigravity-swarm-analysis.zh.md`](docs/antigravity-swarm-analysis.zh.md) |
| **`@deepseek-ai/dsh` Internals & Zero-Leak Isolation** | [`docs/dsh-internals-and-isolation.md`](docs/dsh-internals-and-isolation.md) | [`docs/dsh-internals-and-isolation.zh.md`](docs/dsh-internals-and-isolation.zh.md) |
| **`@deepseek-ai/dsh` Plugin SDK Guide** | [`docs/dsh-plugin-sdk-guide.md`](docs/dsh-plugin-sdk-guide.md) | [`docs/dsh-plugin-sdk-guide.zh.md`](docs/dsh-plugin-sdk-guide.zh.md) |
| **Phase 1 Environment Verification Report** | [`docs/env-verification-report.md`](docs/env-verification-report.md) | [`docs/env-verification-report.zh.md`](docs/env-verification-report.zh.md) |
| **WSL Clean Runtime Guide** | [`env/wsl/README.md`](env/wsl/README.md) | [`env/wsl/README.zh.md`](env/wsl/README.zh.md) |
| **Minimal Smoke Plugin Example** | [`examples/smoke-plugin/README.md`](examples/smoke-plugin/README.md) | [`examples/smoke-plugin/README.zh.md`](examples/smoke-plugin/README.zh.md) |
