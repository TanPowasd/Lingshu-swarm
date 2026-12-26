# Runs within the ephemeral DSH browser integration fixture.
def exercise_hot_center(page, center, light_shot):
    def click(name):
        center.get_by_role("button", name=name, exact=True).click(timeout=6500)

    def ready(text):
        center.get_by_text(text, exact=False).first.wait_for(state="visible", timeout=8000)

    def approve_native():
        center.get_by_role("checkbox").check(timeout=6000)
        click("信任并启用")

    def shot(key):
        assert center.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
        center.screenshot(path=light_shot.replace("-light.png", "-" + key + ".png"), animations="disabled")

    def installed():
        click("确认安装")
        ready("可在下方启用")
        assert not center.locator(".sw-module-form").count()

    def remove():
        click("卸载")
        click("确认卸载")
        ready("已卸载")

    def toggle(name, enabled):
        switch = center.get_by_role("switch", name=name + "启用状态")
        assert switch.get_attribute("aria-checked") != str(enabled).lower()
        switch.click(timeout=4000)
        if enabled and name in ("蜂群协作", "项目记忆"):
            approve_native()
        ready("「" + name + "」已" + ("启用" if enabled else "禁用"))
        if enabled and name in ("蜂群协作", "项目记忆"):
            click("← 功能目录")
        assert switch.get_attribute("aria-checked") == str(enabled).lower()

    try:
        click("安装模块")
        ready("任务清单")
        shot("installer")
        picker = center.locator('input[type="file"]')
        picker.set_input_files({"name": "invalid.lingshu.json", "mimeType": "application/json", "buffer": b"{broken"})
        ready("无法解析文件")
        picker.set_input_files(sys.argv[13])
        ready("安装预览")
        center.get_by_text("查看提供给 AI 的技能指引").click()
        ready("清单只是一份整理结果")
        shot("preview")
        installed()
        click("启用")
        ready("任务内容")
        center.locator('textarea[name="input"]').fill("检查分支\n- [x] 编写测试\n检查分支\n验证发布包")
        click("整理清单")
        output = center.get_by_label("处理结果", exact=True)
        output.wait_for(state="visible", timeout=8000)
        assert output.input_value() == "- [ ] 检查分支\n- [x] 编写测试\n- [ ] 验证发布包"
        shot("running-module")
        click("禁用")
        click("确认禁用")
        ready("已禁用")
        assert not center.locator(".sw-module-form").count()
        click("启用")
        ready("任务内容")
        click("← 功能目录")
        ready("/lingshu-task-list")
        shot("installed")
        toggle("任务清单", False)
        assert center.get_by_text("/lingshu-task-list", exact=True).count() == 0
        toggle("任务清单", True)
        center.locator("button.sw-center-card").filter(has_text="任务清单").click(timeout=4000)
        remove()
        assert not center.locator("button.sw-center-card").filter(has_text="任务清单").count()
        click("安装模块")
        picker.set_input_files(sys.argv[14])
        ready("安装预览")
        installed()
        click("启用")
        center.locator('textarea[name="input"]').fill(" hello \n   \n world  ")
        click("处理文本")
        output.wait_for(state="visible", timeout=8000)
        assert output.input_value() == "hello\nworld"
        click("← 功能目录")
        click("安装模块")
        with open(sys.argv[14], encoding="utf-8") as f:
            replacement = json.load(f)
        replacement.update({"version": "1.1.0", "program": "({ input }) => input.toUpperCase()"})
        picker.set_input_files({"name": "updated.lingshu.json", "mimeType": "application/json",
                                "buffer": json.dumps(replacement).encode("utf-8")})
        ready("替换预览")
        click("确认替换")
        ready("已替换为 v1.1.0")
        center.locator('textarea[name="input"]').fill("changed")
        click("处理文本")
        output.wait_for(state="visible", timeout=8000)
        assert output.input_value() == "CHANGED"
        remove()
        click("安装模块")
        center.locator("button.sw-center-card").filter(has_text="本机文本转换").click(timeout=5000)
        installed()
        click("启用")
        trust = center.get_by_role("button", name="信任并启用")
        assert trust.is_disabled()
        center.get_by_role("checkbox").check()
        trust.click()
        center.get_by_label("输入内容").fill("my project")
        click("处理文本")
        ready("MY PROJECT")
        assert page.locator('style[data-lingshu-module="native-probe"]').count() == 1
        shot("native-module")
        remove()
        assert not page.locator('style[data-lingshu-module="native-probe"]').count()
        center.locator("button.sw-center-card").filter(has_text="项目记忆").click(timeout=4000)
        click("禁用")
        click("确认禁用")
        ready("已禁用")
        assert not center.get_by_role("button", name="刷新状态").count()
        click("启用")
        approve_native()
        ready("刷新状态")
        click("← 功能目录")
        toggle("蜂群协作", False)
        assert not center.get_by_text("/lingshu-handoff", exact=True).count()
        toggle("蜂群协作", True)
        ready("/lingshu-handoff")
        center.locator("button.sw-center-card").filter(has_text="项目记忆").click(timeout=4000)
        remove()
        assert center.locator("button.sw-center-card").filter(has_text="项目记忆").count() == 0
        for name in ("蜂群协作", "灵枢 · PTC"):
            center.locator("button.sw-center-card").filter(has_text=name).click(timeout=4000)
            remove()
        ready("还没有安装模块")
        assert not page.locator("style[data-lingshu-module]").count()
        click("清除提示")
        shot("empty-core")
        for name in ("灵枢 · PTC", "蜂群协作", "项目记忆"):
            click("安装模块")
            ready("本机模块目录")
            if name == "灵枢 · PTC":
                shot("module-library")
            center.locator("button.sw-center-card").filter(has_text=name).click(timeout=6000)
            installed()
            click("启用")
            approve_native()
            ready("「" + name + "」已启用")
            if name != "项目记忆":
                click("← 功能目录")
        ready("刷新状态")
        click("更新模块")
        ready("没有发现其他版本")
        from pathlib import Path
        assert Path.cwd().name.startswith("dsh-swarm-e2e-web-")
        inbox = Path.cwd() / ".dsh" / "profiles" / "web" / "lingshu" / "inbox"
        original = json.loads((inbox / "memory.lingshu.json").read_text(encoding="utf-8"))
        original["version"] = "1.1.0"
        original["client"] = original["client"].replace("刷新状态", "刷新状态（新版）")
        (inbox / "memory-1.1.lingshu.json").write_text(json.dumps(original, ensure_ascii=False), encoding="utf-8")
        click("刷新列表")
        center.locator("button.sw-center-card").filter(has_text="比较并替换").click(timeout=5000)
        ready("替换预览")
        assert center.get_by_role("button", name="确认替换").is_disabled()
        center.get_by_role("checkbox").check()
        shot("module-update")
        click("确认替换")
        ready("已替换为 v1.1.0")
        ready("刷新状态（新版）")
        assert page.locator('style[data-lingshu-module="handoff"]').count() == 1
        ready("刷新状态")
        click("← 功能目录")
    except Exception:
        shot("hot-error")
        print("module center:", center.inner_text(), flush=True)
        raise
