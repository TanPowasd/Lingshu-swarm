"""Live, opt-in Windows smoke test. Uses an isolated DSH home, local model and headless Edge only."""
import contextlib
import json
import os
from pathlib import Path
import queue
import re
import shutil
import subprocess
import tempfile
import threading
import time
from playwright.sync_api import TimeoutError as PlaywrightTimeout, sync_playwright

MODULE = Path(__file__).resolve().parents[1]
REPO = MODULE.parents[1]
ENV = REPO / 'env' / 'win'
NODE = ENV / 'node' / 'node.exe'
BIN = ENV / 'node_modules/@deepseek-ai/dsh/lib/bin.js'
EDGE = Path(os.environ['ProgramFiles(x86)']) / 'Microsoft/Edge/Application/msedge.exe'
OUT = REPO / '.dsh-swarm/verification/skydive'
ARTIFACTS = REPO / '.dsh-swarm/artifacts'
MODEL = os.environ['SKYDIVE_TEST_MODEL']
PROVIDER = os.environ.get('SKYDIVE_TEST_PROVIDER', 'studio')
assert PROVIDER in ('studio', 'ollama')
RELEASE = Path(os.environ['SKYDIVE_RELEASE_DIR']).resolve() if 'SKYDIVE_RELEASE_DIR' in os.environ else None
PACKAGE = (RELEASE / 'modules/skydive.lingshu.json' if RELEASE else
           MODULE / 'dist' / (MODULE / 'dist/current.txt').read_text(encoding='utf8').strip())
SPEECH = os.environ.get('SKYDIVE_TEST_SPEECH', '1') == '1'
PREVIOUS = Path(os.environ['SKYDIVE_PREDECESSOR']).resolve() if 'SKYDIVE_PREDECESSOR' in os.environ else None
NO_WINDOW = getattr(subprocess, 'CREATE_NO_WINDOW', 0)


def launch(home):
    work = home / 'workspace'
    work.mkdir()
    env = {k: os.environ[k] for k in ('SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT', 'PROCESSOR_ARCHITECTURE',
           'NUMBER_OF_PROCESSORS', 'OS', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramData',
           'SystemDrive', 'ProgramW6432', 'ALLUSERSPROFILE', 'PUBLIC', 'USERNAME', 'COMPUTERNAME') if k in os.environ}
    for key, name in {'HOME': '.', 'USERPROFILE': '.', 'APPDATA': 'AppData/Roaming', 'LOCALAPPDATA': 'AppData/Local',
                      'TEMP': 'Temp', 'TMP': 'Temp', 'DSH_HOME': '.dsh', 'DSH_AGENTS_HOME': '.agents'}.items():
        (home / name).mkdir(parents=True, exist_ok=True)
        env[key] = str(home / name)
    env.update(PATH=os.pathsep.join(map(str, [NODE.parent, ENV / 'node_modules/.bin', ENV / 'pnpm/node_modules/.bin',
                                               os.environ['PATH']])), DSH_TELEMETRY_DISABLED='1', SKYDIVE_HOST=str(BIN),
               SKYDIVE_TEST_MODEL=MODEL, SKYDIVE_TEST_PROVIDER=PROVIDER, SKYDIVE_TEST_SPEECH='1' if SPEECH else '0', SKYDIVE_FIXTURE=str(work), npm_config_offline='true', pnpm_config_offline='true')
    def cmd(*args):
        subprocess.run([NODE, *args], env=env, cwd=work, check=True, timeout=75, creationflags=NO_WINDOW,
                       stdout=subprocess.DEVNULL)
    cmd(BIN, 'plugin', '--profile', 'web', 'add', ARTIFACTS / 'dsh-swarm-0.3.0.tgz')
    cmd((RELEASE or ARTIFACTS / 'lingshu-0.3.0') / 'stage-modules.mjs', '--profile', 'web', PREVIOUS or PACKAGE)
    shutil.copy(MODULE / 'test/fixtures/local-session.mjs', work)
    (work / 'fixture.patch.yml').write_text('- id: agent-default-model\n  config: {provider: sky-local, model: ' +
        json.dumps(MODEL) + '}\n- insert:\n    - id: skydive-fixture\n      name: ./local-session.mjs\n', encoding='utf8')
    child = subprocess.Popen([NODE, BIN, '--profile', 'web', '--patch', work / 'fixture.patch.yml',
                              '--no-open', '--host', '127.0.0.1', '--port', '0'], cwd=work, env=env,
                             stdout=subprocess.PIPE, stderr=subprocess.STDOUT, creationflags=NO_WINDOW)
    return child, work


def address(child):
    ready = queue.Queue()
    logs = []
    def follow():
        for data in child.stdout:
            line = data.decode('utf8', errors='replace')
            url = re.search(r'https?://127\.0\.0\.1:\d+\S*', line)
            if url and ready.empty():
                ready.put(url.group(0))
            if not url and len(line) < 800:
                logs.append(line)
        ready.put(None)
    threading.Thread(target=follow, daemon=True).start()
    url = ready.get(timeout=45)
    if not url:
        raise RuntimeError(''.join(logs[-12:]))
    return url, logs


def paired_browser(page, work, center, sky, click, shot, phase):
    helper = work / 'paired-edge.mjs'
    source = MODULE / 'test/fixtures/paired-edge.ts'
    extension = (RELEASE or MODULE) / 'browser-extension'
    build = """import {build} from 'esbuild';
await build({entryPoints:[process.argv[1]],outfile:process.argv[2],platform:'node',bundle:true,format:'esm',target:'node24'});"""
    subprocess.run([NODE, '--input-type=module', '-e', build, source, helper], cwd=REPO / 'packages/dsh-swarm',
                   check=True, timeout=25, creationflags=NO_WINDOW)
    peer = subprocess.Popen([NODE, helper, extension], cwd=work, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                            text=True, encoding='utf8', creationflags=NO_WINDOW)
    output = queue.Queue()
    def listen():
        for line in peer.stdout:
            output.put(json.loads(line))
        output.put(None)
    threading.Thread(target=listen, daemon=True).start()
    def command(action, **data):
        peer.stdin.write(json.dumps(dict(action=action, **data)) + '\n')
        peer.stdin.flush()
        reply = output.get(timeout=15)
        assert reply, 'Extension fixture exited'
        return reply
    try:
        assert output.get(timeout=15)['ready']
        click('真实标签页')
        click('生成一次性连接码')
        code = sky.get_by_label('一次性连接码', exact=True).input_value()
        assert command('connect', code=code)['paired']
        click('打开已授权标签页')
        phase('ready')
        click('后台操作')
        controls = sky.get_by_label('要操作的控件')
        def choose(text):
            option = controls.locator('option').filter(has_text=text).first
            controls.select_option(value=option.get_attribute('value'))
        def confirm():
            phase('review')
            click('确认在后台执行')
            phase('done')
            return command('check')
        choose('搜索词')
        sky.get_by_label('要输入的文字').fill('灵枢工作流')
        click('预览替换')
        assert command('check')['text'] == ''
        assert confirm()['text'] == '灵枢工作流'
        choose('查询订单')
        click('预览点击')
        assert confirm()['count'] == '1'
        assert '已派发' in sky.locator('.sky-receipts').inner_text()
        choose('订单列表')
        click('向下')
        sky.locator('.sky-receipts').get_by_text('订单列表', exact=False).wait_for()
        assert command('check')['top'] > 0
        choose('只看未结清')
        click('勾选')
        assert confirm()['checked']
        shot('tab')
        task = sky.get_by_label('指令', exact=True)
        task.fill('请点击「查询订单」按钮。')
        task.press('Control+Enter')
        phase('review')
        assert '查询订单' in sky.locator('.sky-review').inner_text()
        shot('tab-review')
        assert confirm()['count'] == '2'
        task.fill('把「搜索词」输入框的内容替换成「已结清订单」。')
        task.press('Control+Enter')
        assert confirm()['text'] == '已结清订单'
        task.fill('把订单列表滚动到顶部。')
        task.press('Control+Enter')
        assert confirm()['top'] == 0
        click('关闭工作区')
        sky.get_by_text('选择工作区', exact=True).wait_for()
        assert command('detached')['detached']
        print('Paired Edge manual + DSH inference passed. Front editor intact.')
    finally:
        if peer.poll() is None:
            peer.stdin.close()
        peer.wait(timeout=15)


def exercise(page, work):
    page.set_default_timeout(10000)
    page.get_by_text('Loading plugins', exact=False).first.wait_for(state='hidden', timeout=35000)
    page.wait_for_timeout(2700)
    for _ in range(6):
        for label in ['继续', '稍后配置', '稍后设置', '稍后', 'Configure later', '添加 API Key']:
            button = page.get_by_role('button', name=label, exact=True).first
            if button.is_visible():
                try:
                    button.click(timeout=1200)
                    page.wait_for_timeout(450)
                except PlaywrightTimeout:
                    pass
                break
        else:
            break
    assert (work / 'created.txt').is_file(), 'DSH test fixture did not create a session'
    unnamed = page.get_by_text('Skydive session', exact=False).first
    if not unnamed.is_visible() and page.get_by_text('未分组', exact=True).first.is_visible():
        page.get_by_text('未分组', exact=True).first.click()
        page.wait_for_timeout(500)
    unnamed.click()
    page.wait_for_timeout(800)
    page.locator('.sw-center-open').first.click()
    center = page.locator('.sw-center').first
    def click(name):
        center.get_by_role('button', name=name, exact=True).first.click()
    click('安装模块')
    center.locator('button').filter(has_text='Skydive').first.click()
    click('确认安装')
    click('启用')
    center.get_by_role('checkbox').first.check()
    click('信任并启用')
    sky = center.locator('.ls-sky')
    sky.wait_for()
    sky.get_by_text('选择工作区', exact=True).wait_for()
    if PREVIOUS:
        assert work.parent.name.startswith('skydive-live-')
        click('打开隔离草稿')
        sky.locator('.sky-image').wait_for(timeout=15000)
        inbox = work.parent / '.dsh/profiles/web/lingshu/inbox'
        shutil.copyfile(PACKAGE, inbox / 'skydive-new.lingshu.json')
        click('更新模块')
        center.locator('button.sw-center-card').filter(has_text='比较并替换').first.click()
        assert center.get_by_role('button', name='确认替换').is_disabled()
        center.get_by_role('checkbox').first.check()
        click('确认替换')
        sky.get_by_role('button', name='真实标签页', exact=True).wait_for()
        assert page.locator('style[data-lingshu-module="skydive"]').count() == 1
        print('Real upgrade from 1.0.0 passed')
    sky.screenshot(path=OUT / 'web-open.png', animations='disabled')
    click('Windows 窗口')
    sky.get_by_text('重新检查授权').wait_for()
    grant = (RELEASE / 'skydive-windows.mjs') if RELEASE else (MODULE / 'scripts/windows-access.mjs')
    for mode in (['--allow', 'SkydiveTestOnly'], ['--revoke']):
        subprocess.run([NODE, grant, '--home', work.parent / '.dsh', *mode], cwd=work, check=True,
                       creationflags=NO_WINDOW, stdout=subprocess.DEVNULL)
        if mode[0] == '--allow':
            click('重新检查授权')
            sky.get_by_text('SkydiveTestOnly', exact=True).wait_for(timeout=8000)
        else:
            sky.get_by_text('重新检查授权').wait_for(timeout=8000)
    click('周报图表')
    click('打开隔离草稿')
    sky.locator('.sky-image').wait_for(timeout=15000)
    print('Workspace opened')
    def shot(name):
        assert sky.evaluate('el => el.scrollWidth <= el.clientWidth + 1')
        sky.screenshot(path=OUT / ('web-' + name + '.png'), animations='disabled')
    def phase(name):
        sky.locator('[data-phase="' + name + '"]').wait_for(timeout=18000)
    shot('sky')
    task = sky.locator('textarea')
    if SPEECH:
        click('开始说话 · 最长 15 秒')
        sky.get_by_text('结束并转写', exact=True).wait_for()
        page.wait_for_timeout(600)
        click('取消语音')
        assert not (work / 'transcribed.txt').exists()
        click('开始说话 · 最长 15 秒')
        sky.get_by_text('结束并转写', exact=True).wait_for()
        page.wait_for_timeout(800)
        click('结束并转写')
        page.wait_for_function("document.querySelector('.ls-sky textarea').value === '测试转写的草稿指令'")
        assert (work / 'transcribed.txt').read_text() == 'ok'
        assert not (work / 'inference-count.txt').exists()
    else:
        assert sky.locator('.sky-voice').count() == 0
    task.fill('在哪里可以切换图表类型？')
    started = time.perf_counter()
    task.press('Control+Enter')
    phase('done')
    sky.locator('.sky-image').wait_for()
    print('guide UI ms', round((time.perf_counter() - started) * 1000))
    assert task.evaluate('el => document.activeElement === el')
    assert (work / 'inference-count.txt').read_text().strip()
    assert '图表类型' in sky.locator('.sky-receipts').inner_text()
    print('session', sky.locator('.sky-feedback').inner_text())
    shot('guide')
    click('协助编辑')
    sky.locator('select').first.select_option(PROVIDER)
    local = sky.get_by_label('本机模型')
    local.locator('option').filter(has_text=MODEL).first.wait_for(state='attached')
    local.select_option(MODEL)
    task.fill('把图表类型改成柱状图，开启数据标签。')
    task.press('Control+Enter')
    phase('review')
    changes = sky.locator('.sky-change ins').all_inner_texts()
    assert set(changes) == {'柱状图', '是'}, changes
    shot('review')
    click('应用到草稿')
    phase('done')
    assert sky.locator('.sky-receipts li').count() == 2
    print(PROVIDER, sky.locator('.sky-feedback').inner_text())
    shot('done')
    with page.expect_download() as capture:
        click('下载草稿')
    assert '柱状图' in capture.value.path().read_text(encoding='utf8')
    click('撤销上次修改')
    sky.get_by_text('已撤销上次草稿修改', exact=False).wait_for()
    # Model planning plus automatic isolated edits, with the original input remaining focused.
    sky.get_by_label('直接修改隔离草稿', exact=False).check()
    task.fill('将图表类型改成面积图，并把图表颜色改为靛蓝。')
    started = time.perf_counter()
    task.press('Control+Enter')
    sky.get_by_text('已回读草稿变更', exact=False).wait_for(timeout=15000)
    sky.locator('.sky-image').wait_for()
    print('automatic UI ms', round((time.perf_counter() - started) * 1000))
    assert task.evaluate('el => document.activeElement === el')
    assert sky.locator('.sky-receipts li').count() == 2
    shot('fast')
    page.evaluate("document.documentElement.style.colorScheme='dark'; document.body.setAttribute('data-ds-dark-theme', 'true')")
    page.wait_for_timeout(200)
    shot('dark')
    sky.evaluate("el => el.style.width = '316px'")
    assert sky.evaluate("el => el.scrollWidth <= 317")
    assert sky.locator('.sky-command').evaluate("el => el.clientWidth <= 317")
    sky.evaluate("el => el.style.width = ''")
    page.evaluate("document.documentElement.style.colorScheme='light'; document.body.removeAttribute('data-ds-dark-theme')")
    click('放大预览')
    assert sky.locator('.sky-preview').evaluate("el => el.clientWidth > 500")
    click('缩小预览')
    sky.get_by_label('逐步演示', exact=False).check()
    task.fill('改成折线图，并把图表颜色改为琥珀。')
    task.press('Control+Enter')
    phase('applying')
    task.fill('暂停，先不要改图。')
    phase('paused')
    page.wait_for_timeout(900)
    assert sky.locator('.sky-receipts li').count() == 0
    with page.expect_download() as capture:
        click('下载草稿')
    after = capture.value.path().read_text(encoding='utf8')
    assert '面积图' in after and '靛蓝' in after
    click('关闭工作区')
    click('确认关闭')
    sky.get_by_text('选择工作区', exact=True).wait_for()
    paired_browser(page, work, center, sky, click, shot, phase)
    click('禁用')
    click('确认禁用')
    sky.wait_for(state='detached')
    click('启用')
    if center.get_by_role('button', name='信任并启用').count():
        center.get_by_role('checkbox').first.check()
        click('信任并启用')
    sky.wait_for()
    click('打开隔离草稿')
    sky.locator('.sky-image').wait_for(timeout=15000)
    # Replace the active package from the isolated profile inbox with the same build under a test-only version.
    assert work.parent.name.startswith('skydive-live-')
    inbox = work.parent / '.dsh/profiles/web/lingshu/inbox'
    update = json.loads(PACKAGE.read_text(encoding='utf8'))
    update['version'] = '1.1.1-test'
    (inbox / 'skydive-update.lingshu.json').write_text(json.dumps(update, ensure_ascii=False), encoding='utf8')
    click('更新模块')
    center.locator('button.sw-center-card').filter(has_text='1.1.1-test').first.click()
    assert center.get_by_role('button', name='确认替换').is_disabled()
    center.get_by_role('checkbox').first.check()
    click('确认替换')
    sky.get_by_text('选择工作区', exact=True).wait_for()
    assert page.locator('style[data-lingshu-module="skydive"]').count() == 1
    click('打开隔离草稿')
    sky.locator('.sky-image').wait_for(timeout=15000)
    click('卸载')
    click('确认卸载')
    sky.wait_for(state='detached')
    assert not page.locator('style[data-lingshu-module="skydive"]').count()
    assert not list((work.parent / 'Temp').glob('lingshu-sky-*'))
    print('Skydive hot lifecycle passed')


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='skydive-live-', ignore_cleanup_errors=True) as tmp:
        child, work = launch(Path(tmp).resolve())
        try:
            url, logs = address(child)
            with sync_playwright() as p:
                browser = p.chromium.launch(executable_path=str(EDGE), headless=True, args=['--disable-gpu', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'])
                page = browser.new_page(viewport={'width': 1460, 'height': 990}, locale='zh-CN')
                page.on('requestfailed', lambda r: print('failed', r.resource_type, r.failure))
                page.on('pageerror', lambda error: print('UI error', str(error)[:120]))
                try:
                    page.goto(url, wait_until='networkidle', timeout=40000)
                    exercise(page, work)
                except Exception:
                    with contextlib.suppress(Exception):
                        print(re.sub(r'SKY1\.\S+', '[pairing]', page.locator('body').inner_text()[-700:]))
                        page.screenshot(path=OUT / 'web-debug.png', timeout=3000)
                        print(''.join(logs)[-480:])
                    raise
                finally:
                    browser.close()
        finally:
            if child.poll() is None:
                subprocess.run(['taskkill', '/PID', str(child.pid), '/T', '/F'], check=False, stdout=subprocess.DEVNULL,
                               creationflags=NO_WINDOW)
            child.wait(timeout=10)


if __name__ == '__main__':
    main()
