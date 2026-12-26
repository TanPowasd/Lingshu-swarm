"""Offline checks for the non-disruptive browser demo and recorded timings."""
import json
from pathlib import Path
from statistics import median

from playwright.sync_api import sync_playwright
from browser_probe import browser_path

HERE = Path(__file__).resolve().parent


def verify_results(page):
    sample = json.loads((HERE / 'sample.json').read_text(encoding='utf-8'))
    for scenario in ('invoke', 'value', 'scroll'):
        rows = [line['result'] for line in sample['trials'] if line['result']['scenario'] == scenario]
        tests = [row for row in rows if not row['auto_set_focus']]
        controls = [row for row in rows if row['auto_set_focus']]
        assert len(tests) == len(controls) == 3
        for row in tests:
            assert row['status'] == 'verified'
            assert row['effects'] == row['attempted'] == 205
            assert row['fresh']['n'] == row['retained']['n'] == 100
            assert row['editor_blurs'] == row['target_activations'] == 0
        assert all(row['status'] == 'editor_disrupted' and row['attempted'] == 1 for row in controls)
        figures = [median(row[key][metric] for row in tests)
                   for key, metric in [('fresh', 'p50_ms'), ('retained', 'p50_ms'), ('retained', 'p95_ms')]]
        assert page.locator(f'tr[data-test="{scenario}"] td').all_text_contents() == [f'{x:.2f}' for x in figures]
    chart = sample['browser']
    assert chart['completed'] * 4 == chart['action_readback']['n'] == 200
    assert chart['editor_blurs'] == 0
    for metric in ('p50_ms', 'p95_ms'):
        assert str(chart['action_readback'][metric]) in page.locator('.metrics').inner_text()


def verify_ui(p):
    url = (HERE / 'index.html').as_uri()
    b = p.chromium.launch(executable_path=browser_path(), headless=True, args=['--disable-background-networking'])
    page = b.new_page(reduced_motion='reduce', offline=True)
    page.set_default_timeout(4000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    page.on('request', lambda req: errors.append(req.url) if req.url != url else None)
    page.clock.install()
    page.goto(url)
    verify_results(page)

    def state(phase):
        assert page.locator('.work').get_attribute('data-state')==phase, page.locator('.work').get_attribute('data-state')
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth+1")
    memo=page.locator('#memo')
    for width,height in [(1440,950),(1024,768),(768,1024),(540,815),(390,844),(320,680)]:
        page.set_viewport_size(dict(width=width,height=height))
        page.locator('#reset').click()
        memo.fill('')
        page.locator('#reset').click()
        state('idle')
        memo.focus()
        page.keyboard.insert_text('这段文字留在我的便笺里。')
        state('working')
        memo.evaluate("el => el.setSelectionRange(2, 4)")
        page.clock.run_for(2900)
        state('working')
        assert page.locator('#chartName').inner_text()=='柱状图'
        assert memo.evaluate("el => document.activeElement === el && el.selectionStart === 2 && el.selectionEnd === 4")
        page.keyboard.insert_text('笔记')
        page.clock.run_for(2950)
        state('done')
        assert memo.input_value()=='这段笔记留在我的便笺里。'
        assert memo.evaluate("el=>el.selectionStart===4 && el.selectionEnd===4 && el===document.activeElement")
        assert page.locator('#blurs').inner_text()=='0'
        page.locator('#reset').click()
        assert memo.input_value()=='这段笔记留在我的便笺里。'
        memo.focus()
        page.keyboard.insert_text('新内容')
        page.clock.run_for(1200)
        page.locator('#heading').click()
        state('paused')
        page.clock.run_for(7000)
        assert page.locator('#count').inner_text()=='1 / 4'
        memo.focus()
        page.keyboard.press("Alt+Enter")
        state('working')
        page.keyboard.press('Escape')
        state('stopped')
        page.clock.run_for(8000)
        assert page.locator('#count').inner_text()=='1 / 4'
        print('PASS', width)
    page.locator('#reset').click()
    memo.focus()
    original=memo.input_value()
    memo.evaluate("el => el.setSelectionRange(1, 3)")
    session=page.context.new_cdp_session(page)
    session.send("Input.imeSetComposition",{"text":"周报","selectionStart":2,"selectionEnd":2})
    page.clock.run_for(6000)
    session.send("Input.insertText",{"text":"周报"})
    assert memo.input_value()==original[:1]+'周报'+original[3:]
    assert memo.evaluate("el=>el.selectionStart===3 && el.selectionEnd===3 && el===document.activeElement")
    assert page.locator('#blurs').inner_text()=='0'
    state('done')
    print('IME pass, browser/network errors', errors)
    assert not errors
    b.close()


if __name__ == '__main__':
    with sync_playwright() as pw:
        verify_ui(pw)
