# Lingshu core · dsh-swarm

[简体中文](README.zh.md)

This package supplies the runtime, module center and public SDK. A new profile starts with an empty directory. Modules own their versions, code, optional UI, tools and skills. You can add or replace one without rebuilding the core.

## Installation

Use DSH `>=0.3.0-rc.0 <0.4.0` with Node.js `^24.22.3 || >=26.13.1`. Run these commands from an extracted release. Skip the second line for a core-only install.

```sh
dsh plugin --profile web add ./dsh-swarm-0.3.0.tgz
node stage-modules.mjs --profile web
dsh --profile web
```

The second line copies release files from `modules/` to this profile's inbox. You can also copy a single package to the folder shown under 安装模块. Use the same host and `DSH_HOME` as DSH, including inside WSL or an isolated environment.

1. Open 灵枢功能中心 in the conversation header or select ＋ → 灵枢 in the right sidebar.
2. Choose 安装模块. Drop a portable package, or select a native package from the local list. Use 刷新列表 to rescan.
3. Review the source, capabilities and fingerprint. Packages install disabled. Enable to load code. Native modules have host privileges. A fingerprint identifies the content only.
4. Switches apply to all sessions in this profile. Open a module to update or uninstall. An active native replacement needs fresh approval for that version. The manager tries to restore the previous version if startup fails.
5. Use `/lingshu` in the DSH command bar to list modules and `/lingshu <id> [input]` to use one. Only the workspace owner can manage modules. Management is unavailable to model tools.

## Configuration and recovery

`$DSH_HOME/profiles/<profile>/lingshu/inbox/` holds candidate files. The adjacent `registry.json` contains installed copies, preferences and a revision. Uninstall removes the installed copy and preserves the original file, sessions and project data. Removing a candidate has no effect on the running copy. Each profile is independent.

Set options under `config.featureOptions.<id>` on the `id: dsh-swarm` entry of `cordis.patch.yml`. Restart the host to reload changed configuration. Options confer no installation or trust. Before upgrading an older deployment, pause any work, back up the profile, upgrade the core, and install the former built-ins as separate packages.

A profile supports 128 installed modules and a 32 MiB registry. The inbox scans the first 64 sorted candidate files. Refresh after conflicts. Restart a stale host if several processes share one profile. Corrupt registries suspend writes. Stop the host and back up the entire `lingshu` directory before recovery.

## Development

- Build, check, test and pack the core alone with `npm run build`, `npm run check`, `npm run test:core` and `npm pack`. Type checks, declarations and tests need the DSH SDK. Set `LINGSHU_DSH_RUNTIME_DIR` to the runtime directory containing `node_modules`.
- In the offline authoring kit, run `npm run module:new -- hello "Hello" --native --web` and `npm run module:pack -- extensions/hello`. Distribute the single `.lingshu.json` file.
- In the source repository, `npm run build:modules` builds all external packages. `npm run check:all` and `npm run test:all` cover integration. These batch commands are optional for individual releases.
