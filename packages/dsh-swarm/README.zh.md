# 灵枢核心 · dsh-swarm

[English](README.md)

主插件只提供运行框架、功能中心和模块开发接口。全新配置启动后目录为空。每个模块都有自己的版本、代码、可选的界面、工具和技能。安装新模块或替换版本时不需要构建主插件。

## 安装

适配 DSH `>=0.3.0-rc.0 <0.4.0`，Node.js `^24.22.3 || >=26.13.1`。在解压后的发行目录中执行以下命令。只安装核心时可省略第二行。

```sh
dsh plugin --profile web add ./dsh-swarm-0.3.0.tgz
node stage-modules.mjs --profile web
dsh --profile web
```

第二行只把发行目录里 `modules/` 的包复制到当前配置的本机目录。也能直接复制一个包到「安装模块」页显示的路径。使用独立宿主、WSL 或沙盒时，以运行 DSH 的系统和 `DSH_HOME` 为准。

1. 在会话顶部打开「灵枢功能中心」，或用右侧栏的「＋ → 灵枢」。
2. 点「安装模块」。轻量模块可直接拖入。原生模块请从本机列表选择，必要时点「刷新列表」。
3. 核对来源、能力和内容指纹。确认安装后默认停用。只有进一步启用后才会加载代码。原生模块拥有宿主进程权限，指纹只用来核对内容。
4. 开关作用于当前配置的所有会话。模块详情可更新或卸载。选择相同 ID 的其他版本后，运行中的原生模块需要重新确认信任。启动失败时会尝试恢复上个版本。
5. 在 DSH 命令栏用 `/lingshu` 查看目录，`/lingshu <id> [参数]` 使用模块。只有工作区所有者可管理模块，管理操作不提供给模型。

## 配置与恢复

`$DSH_HOME/profiles/<profile>/lingshu/inbox/` 是候选包目录。相邻的 `registry.json` 保存实际安装副本、启用偏好和修订号。卸载会移除安装副本，原包、会话和项目文件保留。移除候选包不影响运行中的模块。不同配置互相独立。

模块参数写在 `cordis.patch.yml` 中的 `id: dsh-swarm` 下，使用 `config.featureOptions.<id>`。加载新配置需要重启相应的宿主。配置参数并不安装或信任模块。旧版内置功能需以独立模块安装。先暂停相关任务，备份已有配置，再更新核心和安装所需模块。

每个配置最多 128 个模块、32 MiB 安装数据。列表扫描排序后的前 64 个候选文件。出现冲突时刷新目录，多个宿主共用同一配置时重启持有旧版本的进程。损坏的注册表会暂停写入。停用该配置的宿主并备份整个 `lingshu` 目录后再恢复。

## 开发

- 核心包独立执行 `npm run build`、`npm run check`、`npm run test:core` 和 `npm pack`。类型检查、打包声明与测试需要对应的 DSH SDK，可通过 `LINGSHU_DSH_RUNTIME_DIR` 指定含 `node_modules` 的运行时目录。
- 独立开发包内用 `npm run module:new -- hello "示例" --native --web` 创建项目，再执行 `npm run module:pack -- extensions/hello`。完整交付物是一个 `.lingshu.json`。
- 在源码仓库运行 `npm run build:modules` 可批量构建独立包。`npm run check:all` 和 `npm run test:all` 覆盖跨包集成。发布单个模块不需要这些批量命令。
