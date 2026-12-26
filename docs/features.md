# Module center and migration

[简体中文](features.zh.md) · [Develop modules](hot-modules.md) · [Core](../packages/dsh-swarm/README.md)

## Install in a single profile

Run these from an extracted 0.3.0 release. Install the core once per profile.

```sh
dsh plugin --profile web add ./dsh-swarm-0.3.0.tgz
node stage-modules.mjs --profile web
dsh --profile web
```

The staging command copies `modules/` files into the profile's `lingshu/inbox/`. You can copy them manually or specify file paths or release IDs. For instance, `node stage-modules.mjs --profile web memory` stages only memory. Use the same machine and `DSH_HOME` as the target DSH host. For isolated launchers, use the exact folder shown in the installer.

| Goal | Enable | Check |
| --- | --- | --- |
| Module center alone | Nothing | `/lingshu` and an empty directory |
| Collaboration, worktrees and AI handoff | `handoff` | `/handoff help` and the 蜂群协作 panel |
| Check historical evidence | `memory` | `/lingshu memory` reports availability. Install LLMnotBook separately for retrieval |
| Receipts and drafts during a run | `handoff` and `memory` | The run can receive compact receipts. `/handoff memory` previews a draft |
| Programmatic tools | `ptc` | Select 灵枢 · PTC for a new Web session |
| Background guidance and drafts | `skydive` | `/lingshu skydive` reports status. Select the DSH or a local model in the module center |

For Skydive alone run `node stage-modules.mjs --profile web skydive`. Load the unpacked `browser-extension` directory to pair a real browser tab. Temporarily grant Windows app names with `node skydive-windows.mjs --profile web --allow notepad` on the DSH host. Each live model action requires confirmation. Manual control is available without a model. See `SKYDIVE.md` in the release.

Open 灵枢功能中心 → 安装模块 and refresh. Check the source, author claim, capabilities and fingerprint. Confirm installation and enable separately. Native packages receive host privileges. A fingerprint identifies content only. Portable packages can also be dropped into the installer. Skill registration follows activation without manual patches.

## Migrate from 0.2 or earlier

1. Note the modules and presets in use. Pause work, wait for members to stop, exit the host and back up `$DSH_HOME/profiles/<profile>/` and important project changes.
2. Upgrade the core in the same profile. Keep settings on `id: dsh-swarm`. If DSH still lists the old version, remove just its plugin registration and repeat the add command. Preserve the profile, module registry and sessions.
3. Stop applying old manual skill injection patches, the previous `lingshu-ptc` preset and `dsh-swarm/ptc` entry to avoid duplicate registration. The core patch now loads only the framework.
4. Existing external packages and preferences keep their v1 registry. Previous built-ins disappear until explicitly installed. Their dependent packages remain visible as blocked. Install and enable the provider to recover. Legacy `config.features` or preferences cannot grant trust to new code.
5. Install only what is needed. Before resuming an older `lingshu-ptc` session, enable PTC in another standard session or use offline activation below. Collaboration events retain their format. Check `/handoff status` and `/handoff brief` before deciding whether to run `/handoff resume`.

## Headless and explicit offline activation

Use `--trust-and-enable` only with a stopped profile and verified sources. It requires an explicit list and is idempotent for identical packages. A different installed copy with the same ID stops the command. Review Web replacements in the module center.

```sh
dsh plugin --profile headless add ./dsh-swarm-0.3.0.tgz
node stage-modules.mjs --profile headless --trust-and-enable handoff
dsh --profile headless --patch ./headless-ptc.patch.yml "/handoff --fast Check pagination boundaries"
```

This overlay applies to one Headless invocation. Web `ptc` is a standalone module. To migrate a complete Web setup after verifying all three native packages, use `node stage-modules.mjs --profile web --trust-and-enable handoff memory ptc` before starting DSH. Supply explicit paths for third-party packages.

### Maintenance without a browser

Stop the target profile before changing installed copies. `--list` emits JSON with `id`, `version`, `enabled`, `requires` and `digest`. These are independent examples. Replace the placeholders with your own path and digest.

```sh
node stage-modules.mjs --profile headless --list
node stage-modules.mjs --profile headless --trust-and-replace ./next/handoff.lingshu.json --previous "<current digest>"
node stage-modules.mjs --profile headless --disable handoff
node stage-modules.mjs --profile headless --uninstall handoff
```

Offline replacement keeps the old package and activation preference. The next startup loads the new code without a live activation rollback. To revert, read the current digest and replace again using the previous file from `inbox`. Use the center on running Web hosts for active-work guards and live rollback.

## Settings and recovery

```yaml
- id: dsh-swarm
  config:
    featureOptions:
      handoff:
        maxActiveWorkers: 3
        defaultWorkspace: tree
      notes:
        format: markdown
```

`notes` is illustrative. Each module receives its settings. Handoff accepts older flat options, with namespaced fields taking precedence. Restart to reload Cordis patches. Module operations in the center apply live.

- **Update** Stage another package of the same ID and kind. Open 更新模块, compare the version and fingerprint and approve. A running native replacement requires new trust. Server startup failure triggers a rollback attempt. External writes and browser errors cannot be undone automatically.
- **Disable** Withdraw commands, surfaces, styles, skills and tools while preserving the installed package. Active runs and busy PTC sessions must stop first. Disable required dependents before their provider.
- **Uninstall** Remove the installed copy and preference. Inbox files remain available for reinstallation. The operation leaves sessions, project data and independent notebook permissions alone.
- **Rollback** Keep the previous package and choose it from 更新模块. Stop the host before restoring registry backups. Windows in the same browser context resync on changes and focus. Restart a stale separate process sharing a profile.
