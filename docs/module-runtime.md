# Lingshu module runtime

[简体中文](module-runtime.zh.md) · [Installation](features.md) · [Module development](hot-modules.md)

## Boundaries

The [server](../packages/dsh-swarm/src/index.ts) and [browser](../packages/dsh-swarm/src/client.tsx) entries in `dsh-swarm` 0.3.0 start with an empty directory. The host build includes the runtime, shared SDK, entry bridge, isolated executor and module center. Release files in `modules/` and offline tools ship separately. The host never automatically executes candidate files.

| Responsibility | Location | In core |
| --- | --- | --- |
| DSH registration, owner check, directory and `/lingshu` | [host.ts](../packages/dsh-swarm/src/platform/host.ts) | Yes |
| Installation copies, revisions, locking and atomic writes | [module-store.ts](../packages/dsh-swarm/src/platform/module-store.ts) | Yes |
| Dependencies, trust decisions and rollback | [manager.ts](../packages/dsh-swarm/src/platform/manager.ts) | Yes |
| Cordis scopes, resource disposal and state | [runtime.ts](../packages/dsh-swarm/src/platform/runtime.ts) | Yes |
| Browser loading, cleanup and retry | [catalog.ts](../packages/dsh-swarm/src/platform/catalog.ts) | Yes |
| Collaboration, board, worktrees, protocol and skill | [lingshu-handoff](../packages/lingshu-handoff/README.md) | No |
| Recall status, receipts, skill and notebook link | [lingshu-memory](../packages/lingshu-memory/README.md) | No |
| Session preset, tool policy and Headless patch | [lingshu-ptc](../packages/lingshu-ptc/README.md) | No |
| Background collaboration, model planning and isolated execution | [lingshu-skydive](../packages/lingshu-skydive/README.md) | No |

## What happens during an update

1. The owner previews a local candidate or portable upload. The framework validates `lingshu-module/v1` and calculates a SHA-256 digest over normalized content. Code remains inactive.
2. Installation stores a disabled copy in the profile registry. Enabling native code requires confirmation for that digest. Replacing a live native version checks the revision, old digest, new digest and current trust decision.
3. The host serializes writes, acquires a lock, verifies the revision and syncs a temporary snapshot. It checks for busy resources before disposing scopes that need to change. Other modules keep their instances and session state.
4. The new scope registers services, commands, RPC, tools and optional skills. The host commits the snapshot when the target is ready. It tries to restore the previous version after failed server startup or commit. External side effects of native code cannot be undone automatically.
5. The browser reloads the directory. IDs and digests identify components, styles and registrations to withdraw. Only active native packages serve their matching client code. A broken panel can be retried independently. Server management stays available.

`pending` indicates missing host services, `blocked` indicates unavailable module dependencies and `failed` indicates activation or UI failure. Those entries stay manageable. The model can use tools and skills exposed to its session. Management stays with the owner.

## Optional integrations

- Declare hard module dependencies in `requires`. Use `after` to order two installed packages without making either mandatory. Declare essential Cordis services in `inject`. Use `ctx.host.inject` to observe optional services appearing and disappearing.
- Project memory provides `lingshuMemory` v1. Handoff validates the status, counts, flags and time in a receipt before appending it to an active root session. Collaboration continues without that provider or with an incompatible contract. Earlier receipts stay in the original session.
- PTC uses the generic [entry bridge](../packages/dsh-swarm/src/entry.ts) to bind an active registry to the preset. Actual tools vary with the session. Installing a module grants no additional notebook access.
- Custom clients can observe optional peers through `mount(host, enabled, subscribe)`. Bind cleanup with `host.effect`. Servers use `ctx.onDispose`, `ctx.signal` and `ctx.beforeDisable`. Keep mutable state inside `setup` and avoid side effects at import time.

## Release workflow

See `examples/memory` in the kit for a small service, RPC, panel and skill. Start a new ID with `module:new`. For an update, retain the ID and kind, change the version in `module.json` and run `npm run build`. Distribute just the file named in `dist/current.txt`.

For a complete development release, run the following in `packages/dsh-swarm`. Use writable output locations and a new release directory.

```sh
npm run build
npm run build:modules
npm run check:all
npm test
npm pack
node ../../scripts/assemble-release.mjs ./dsh-swarm-0.3.0.tgz ./release-0.3.0
npm run export:modules -- ./development ../lingshu-handoff ../lingshu-memory ../lingshu-ptc ../lingshu-skydive
```

The [batch builder](../scripts/build-modules.mjs) discovers `packages/*/module.json`. Declare optional attachments under `lingshu.releaseFiles` in the module's own `package.json`. Keys are release paths and values are module-relative source paths. Kit export includes only explicitly requested source examples. Updating one module skips the batch and core build steps.

[Boundary tests](../integration/test/separation.test.ts) verify the host output and standalone compilation. The [empty-profile probe](../integration/test/fixtures/empty-probe.mjs) exercises real DSH management, trust, replacement and complete removal. To verify a distribution, set `DSH_SWARM_TEST_RELEASE_DIR` to the extracted release and `DSH_SWARM_TEST_TGZ` to the core archive inside it. Set `DSH_SWARM_TEST_NOTEBOOK` for an optional upstream build.
