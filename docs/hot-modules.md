# Hot modules for Lingshu

[简体中文](hot-modules.zh.md)

Core 0.3.0 ships without application modules. Handoff, memory, Lingshu PTC and Skydive use the native interface below. In a release run `node stage-modules.mjs --profile web` or copy selected files into 本机模块目录. The kit includes portable examples in `examples/`.

Install the hot-plug capable `dsh-swarm` once. Changes in the feature center apply to all sessions of the current DSH profile. No host rebuild, restart or page refresh is needed for a module installation, replacement, toggle or removal.

## Try an extension

1. Open **灵枢功能中心** in a session header or choose **＋ → 灵枢** in the sidebar.
2. Click **安装模块**. Select the staged **任务清单** example or drop one UTF-8 `.lingshu.json` package. Review the source, version, dependencies, capabilities and normalized content fingerprint. If a skill is included, expand its instructions before deciding. Confirm installation. New modules are disabled initially.
3. Click **启用** and paste a few tasks into the form. The task list module removes duplicates and preserves checked items. It also registers `/lingshu task-list <text>`, the `/lingshu-task-list` skill and `tools.lingshu_task_list` in compatible PTC sessions.
4. Toggle modules in the directory. Open a module to use it or select **卸载 → 确认卸载**. External installation copies are removed. Staged packages remain available for reinstallation. Source files, existing sessions and worktrees are retained.

Management operations require the workspace owner. They are unavailable as model tools. A model step in progress may retain its existing declarations. Recheck available tools on the next step.

## Build independently

Run commands in the repository's `packages/dsh-swarm` directory with development dependencies installed, or unpack the standalone kit and work inside `lingshu-module-kit`. The kit includes a cross-platform compiler and requires only Node.js `^24.22.3 || >=26.13.1`. It can build offline. The target machine must have Lingshu installed.

```sh
npm run module:new -- clean-notes "Clean notes" --tool --skill
npm run module:pack -- extensions/clean-notes
```

Edit `module.json` and `main.ts`, then package that directory. Drag the resulting file from `dist/` into the center. The generator refuses to overwrite an existing source directory. Use `--dir <parent>` with `module:new`, or `--out <directory>` with `module:pack`. The underlying script also accepts `node scripts/modules.mjs new ...` and `node scripts/modules.mjs pack ...`.

### Portable modules

The default export is a synchronous function receiving string fields and returning a string. The generated UI, command, RPC and optional tool share the function. The first field receives the remaining command text. Other fields use their starting values. `--tool` registers a tool named `lingshu_<id>` with hyphens converted to underscores. `--skill` contributes `lingshu-<id>`. Review and customize the tool description and skill content before sharing.

You can also hand-write a package without any compiler. Save this as `line-count.lingshu.json`.

```json
{
  "format": "lingshu-module/v1",
  "kind": "portable",
  "id": "line-count",
  "version": "1.0.0",
  "title": "Line count",
  "description": "Count non-empty lines.",
  "form": {
    "fields": [{ "name": "input", "type": "textarea", "label": "Text", "required": true }],
    "action": "Count"
  },
  "tool": true,
  "program": "({input}) => String(input.split(/\\r?\\n/).filter(s => s.trim()).length)"
}
```

IDs start with a lowercase letter and use lowercase letters, digits and hyphens, up to 52 characters. Use 1–12 fields. Each has a name, label and type (`text`, `textarea` or `select`). Optional properties include `required`, `initial`, `placeholder` and `choices` for a select.

Each execution gets a fresh QuickJS/WASM interpreter in a worker, with no injected Node.js, DOM, network or DSH APIs. Limits are 1 MiB per package, 65,536 UTF-16 units each for input and output, 16 MiB interpreter memory, about 350 ms computation and 5 seconds total worker time. Four calls may run concurrently. Avoid submitting private data. Tool outputs and skill instructions can influence a model.

Place the module directory beside an extracted `lingshu-module-kit` or point `LINGSHU_MODULE_KIT` at the kit root. Run `npm run build` in the module or `npm run build -- --stage web` to stage it too. The core source is optional. The scaffold includes this entry point. Set the release version in `module.json`.

### Trusted native modules

```sh
npm run module:new -- local-notes "Local notes" --native --web --tool --skill
npm run module:pack -- extensions/local-notes --stage web
```

Staging copies a build into an existing profile's inbox. It never activates the module. For another machine, omit `--stage` and copy the file to the precise folder displayed under **本机模块目录** on the target. Refresh the installer to see new packages. A native upload must match a package already staged on that host.

Native extensions can access files, network and host services and can run browser code. Verify the source before explicitly trusting each activation or running replacement. The normalized SHA-256 digest identifies content without verifying the publisher. Async startup times out after ten seconds. Synchronous code can still block the host. No package install scripts are run.

- `server.ts` exports an async or synchronous `setup(ctx, { defineTool, resolvePeer })` function. Declare required Cordis services under `inject`. Register commands, RPC methods, hooks and tools in setup. Validate all input and access scopes. Keep mutable state inside setup.
- Observe `ctx.signal` and register teardown with `ctx.onDispose`. Guard important pending work with `ctx.beforeDisable(() => busy ? 'Stop the job first' : undefined)`.
- `--web` generates a React panel and CSS. A panel uses `request('run', payload, signal)` to call its own RPC. Use unique CSS class prefixes. Browser code and styles load on activation. Type checking, behavioral tests and permission review remain the module author's responsibility.

### Rich native modules

- Native packages may be up to 8 MiB. Use `requires` for mandatory dependencies. Use `after` for ordering only when both packages are present. Subscribe to optional services via `ctx.host.inject`. Read `ctx.settings` and release all resources at disposal.
- The packer preserves `@deepseek-ai/*`, `zod`, `dsh-swarm/hooks` and `dsh-swarm/platform` as host imports. Install other dependencies in the module project and bundle them into the single ESM file. Use `resolvePeer()` to locate host resources.
- A client may also export `mount(host, enabled, subscribe)`. Use `host.effect` to register and release surfaces. Check `enabled.has(id)` for optional peers. `subscribe(notify)` returns an unsubscribe function. Styles are scoped to the lifetime of the version.
- A native package may include `skills/lingshu-<id>/SKILL.md` with one level of lowercase `references/*.md` files, or an inline `skill` in the manifest. Activation mounts skill resources and deactivation releases them.

## Updates, dependencies and recovery

Rebuild only your module. Open its details, choose 更新模块 and select the new file with the same ID. The installer presents a separate replacement review. The prior on/off state is preserved. If the new server fails to start, Lingshu attempts to reactivate the previous one. External effects and errors in a custom browser panel cannot be rolled back automatically.

List required module IDs under `requires`. Install and enable dependencies first. Disable or uninstall dependents before removing a provider. Duplicates, cycles, changes of privilege type and stale changes are rejected. Pause active Handoff sessions using `/handoff pause` before disabling collaboration.

The profile directory normally contains `lingshu/registry.json` and an optional `lingshu/inbox/`. The registry stores installation copies and preferences separately from chat and workspace state. Every package requires its own activation. The registry allows 128 external modules and up to 32 MiB. Changing an inbox file never silently updates an installed copy.

Browser windows synchronize the catalog or can refresh it explicitly. Concurrent host processes reject stale writes. Locks left by a confirmed dead writer are reclaimed. Unrecognized locks stay in place. Corrupt registry data is preserved and management becomes read-only. For recovery, stop the profile and back up its Lingshu directory before isolating it by renaming and reinstalling trusted modules.
