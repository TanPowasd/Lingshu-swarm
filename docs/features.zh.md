# 功能中心与模块迁移

[English](features.md) · [热插拔开发](hot-modules.zh.md) · [核心](../packages/dsh-swarm/README.zh.md)

## 在同一配置安装所需功能

下面的命令从解压的 0.3.0 发行目录执行。核心每个配置只需安装一次。

```sh
dsh plugin --profile web add ./dsh-swarm-0.3.0.tgz
node stage-modules.mjs --profile web
dsh --profile web
```

第二行将 `modules/` 中的文件复制到指定配置的 `lingshu/inbox/`。可以省略并手动复制，或传入文件路径或发行包内的模块标识。`node stage-modules.mjs --profile web memory` 只准备项目记忆。必须和启动 DSH 时使用同一台宿主、同一个 `DSH_HOME`。使用开发沙盒时，以安装页显示的目录为准。

| 目标 | 需要启用的模块 | 确认方式 |
| --- | --- | --- |
| 只有功能中心 | 无 | `/lingshu` 正常，目录为空 |
| 协作、工作树与 AI 交接 | `handoff` | `/handoff help` 与「蜂群协作」面板 |
| 查证历史 | `memory` | `/lingshu memory` 查看当前入口，历史资料来自另装的 LLMnotBook |
| 协作中的查证回执和草稿 | `handoff` 与 `memory` | 活跃协作可收到简化回执，`/handoff memory` 只预览 |
| 用程序编排工具 | `ptc` | 新 Web 会话选择「灵枢 · PTC」 |
| 浏览器和 Windows 后台操作 | `skydive` | `/lingshu skydive` 查看状态。授权单个真实目标后可以手动操作，或选择 DSH 或本机模型 |

单装 Skydive 时运行 `node stage-modules.mjs --profile web skydive`。要控制真实标签页，在浏览器加载发行包中的 `browser-extension`，使用一次性连接码配对。Windows 窗口可用 `node skydive-windows.mjs --profile web --allow notepad` 临时授权。真实目标需要保持在后台。模型只接收本次指令和控件信息，手动控制无需模型。详见发行包中的 `SKYDIVE.zh.md`。

在「灵枢功能中心 → 安装模块」刷新列表。先核对作者声明、来源、摘要和指纹，确认安装，然后再启用。原生模块拥有宿主权限，指纹绑定的是这份内容，不能证明作者身份。轻量模块还可直接导入。技能注册跟随模块开关，无需编辑任何技能补丁。

## 迁移 0.2 或更早版本

1. 记录各配置正在使用的模块和预设。暂停活跃协作，等成员停止。退出相关宿主后，备份 `$DSH_HOME/profiles/<profile>/` 和重要项目改动。
2. 在相同配置升级主插件。保留 `id: dsh-swarm` 的设置。如果旧安装仍被识别为旧版本，只移除旧插件注册，再用上面的 `add` 命令安装新包。不要删除配置目录、模块注册表或已有会话。
3. 检查手工添加过的旧版补丁。停止加载旧版独立的技能注入、`lingshu-ptc` 预设和 `dsh-swarm/ptc` 入口，避免同名注册。0.3.0 的核心补丁只挂载框架。
4. 现有外部模块与偏好使用原有 v1 注册表。尚未安装的旧内置功能不再出现在目录里。依赖它们的包会保留，并显示依赖缺失。重新安装对应模块并启用即可。`config.features` 和旧偏好不能代替对新包的信任。
5. 只装需要的模块。要恢复使用 `lingshu-ptc` 的旧会话时，先在其他标准会话启用 PTC，或使用下面的离线命令。协作事件格式不变。先用 `/handoff status` 和 `/handoff brief` 对照现场，再决定是否 `/handoff resume`。

## Headless 和明确的离线启用

仅在目标配置的宿主已停止、且已核对包来源时使用 `--trust-and-enable`。它只安装并启用逐项列出的版本。多次执行相同命令不会重复安装。若已有同名不同内容，命令会停止。Web 用户请在功能中心复核更新。

```sh
dsh plugin --profile headless add ./dsh-swarm-0.3.0.tgz
node stage-modules.mjs --profile headless --trust-and-enable handoff
dsh --profile headless --patch ./headless-ptc.patch.yml "/handoff --fast 检查分页边界"
```

该补丁仅用于本次 Headless 调用。Web 的 `ptc` 是另一个独立模块。若需迁移完整 Web 工作流并已核对三个原生包，可在首次启动前运行 `node stage-modules.mjs --profile web --trust-and-enable handoff memory ptc`。手工指定带有目录的文件路径可使用发行包之外的模块。

### 无浏览器时的版本管理

在目标配置已停止时，可以用同一个离线工具管理安装副本。`--list` 输出 JSON，包含 `id`、`version`、`enabled`、`requires` 和 `digest`。下面是可分别使用的命令。替换时将占位符改为实际值。

```sh
node stage-modules.mjs --profile headless --list
node stage-modules.mjs --profile headless --trust-and-replace ./next/handoff.lingshu.json --previous "<当前 digest>"
node stage-modules.mjs --profile headless --disable handoff
node stage-modules.mjs --profile headless --uninstall handoff
```

离线替换保留旧开关和原包，仅在下次启动时读取新版，没有运行中的服务端启动回滚。需要回退时，重新读取当前指纹，使用保留在 `inbox` 的旧包再替换一次。运行中的 Web 配置请直接使用功能中心，它会检查正在使用的资源并保护活跃任务。

## 设置、替换和恢复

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

`notes` 是示例模块。配置只传给对应模块。Handoff 仍能读取旧版平铺设置，新命名空间同名字段优先。修改 Cordis 补丁后重启宿主。日常模块启停由功能中心即时处理。

- **更新** 先准备同 ID、同类型的新包，打开模块详情中的「更新模块」，比较版本及内容指纹并确认。已启用的原生模块需重新信任。服务端启动失败时尝试恢复上一个版本。外部写入和浏览器渲染错误无法自动撤销。
- **禁用** 停止该版本并撤下其命令、页面、样式、技能和工具，保留安装副本。活动协作和被占用的 PTC 预设会提示先停止使用。必需依赖有下游时先处理下游。
- **卸载** 移除安装副本和开关记录。候选包如果仍在 `inbox`，可以重新安装。各模块保留自己的业务数据，项目记忆不会修改独立笔记本或授权。
- **回退** 保留上一版安装包，在「更新模块」选择该版本即可。备份注册表时先停止相关进程。同一宿主的浏览器窗口通过事件和切回窗口同步，另一个进程共享同一配置时需重启该进程。
