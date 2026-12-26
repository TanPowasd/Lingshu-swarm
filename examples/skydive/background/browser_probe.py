"""Exercise only the local chart rehearsal and a dummy editor in two fresh headless contexts.

The OS observer counts differences, never reads titles, clipboard content or keyboard input,
and records neither pointer coordinates nor window handles. No existing browser is attached.
"""
import argparse
import ctypes
import json
import math
import os
import platform
import time
from collections import Counter
from ctypes import wintypes
from pathlib import Path
from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
PAGE = (HERE.parent / 'index.html').as_uri()


class Observer:
    def __init__(self):
        self.samples = 0
        self.changed = Counter(cursor=0, foreground=0, clipboard=0)
        self.unavailable = Counter(cursor=0, foreground=0, clipboard=0)
        self.previous = {}
        self.user32 = ctypes.WinDLL('user32') if os.name == 'nt' else None
        if self.user32:
            self.user32.GetForegroundWindow.restype = wintypes.HWND
            self.user32.GetClipboardSequenceNumber.restype = wintypes.DWORD
            self.user32.GetCursorPos.argtypes = [ctypes.POINTER(wintypes.POINT)]

    def sample(self, *, start=False):
        if start:
            self.previous = {}
        if not self.user32:
            return
        self.samples += 1
        pt = wintypes.POINT()
        point = (pt.x, pt.y) if self.user32.GetCursorPos(ctypes.byref(pt)) else None
        now = dict(cursor=point, foreground=self.user32.GetForegroundWindow(),
                   clipboard=self.user32.GetClipboardSequenceNumber() or None)
        for key, value in now.items():
            old = self.previous.get(key)
            if value is None:
                self.unavailable[key] += 1
            elif old is not None and value != old:
                self.changed[key] += 1
        self.previous = now

    def report(self):
        if self.user32 is None:
            return None
        return dict(samples=self.samples, changed=self.changed, unavailable=self.unavailable)


def stats(values):
    ordered = sorted(values)
    return dict(n=len(values), **{
        f'p{p}_ms': round(ordered[math.ceil(p * len(values) / 100) - 1], 2) for p in [50, 95]
    })


def browser_path():
    candidates = [Path(os.environ[root]) / 'Microsoft/Edge/Application/msedge.exe'
                  for root in ['ProgramFiles(x86)', 'ProgramFiles'] if os.environ.get(root)] if os.name == 'nt' else []
    return next((str(p) for p in candidates if p.is_file()), None)


def run(engine, path, rounds, control):
    observer, idle = Observer(), Observer()
    browser = engine.chromium.launch(executable_path=path, headless=True,
                                     args=['--disable-background-networking'])
    try:
        a, b = [browser.new_context(offline=True, reduced_motion='reduce') for _ in range(2)]
        editor, report = a.new_page(), b.new_page()
        unexpected = []
        for page in [editor, report]:
            page.set_default_timeout(3000)
            page.on('pageerror', lambda _: unexpected.append('page error'))
            page.on('request', lambda request: unexpected.append('external request') if request.url != PAGE else None)
        report.goto(PAGE)
        editor.set_content('<textarea id="scratch" spellcheck="false"></textarea>')
        editor.locator('#scratch').focus()
        editor.evaluate("""() => {
            window.blurCount = 0
            document.querySelector('#scratch').addEventListener('blur', () => window.blurCount++)
        }""")
        expected = ''
        action_times, flow_times = [], []
        for trial in range(rounds + 3):
            report.locator('#reset').click()
            elapsed = 0
            for op, phase in [('start', 'target'), ('next', 'hold'), ('redirect', 'draft'), ('next', 'done')]:
                # Interleave independent editing and simulated work. Never re-focus the editor.
                expected += 'a'
                editor.keyboard.insert_text('a')
                if trial >= 3:
                    observer.sample(start=True)
                before = time.perf_counter_ns()
                report.locator(f'#actions button[data-op="{op}"]').click()
                effect = report.evaluate("""() => [
                    document.querySelector('#lab').dataset.phase,
                    document.querySelectorAll('#plot rect').length,
                    document.querySelector('#fileState').textContent
                ]""")
                interval = (time.perf_counter_ns() - before) / 1e6
                if trial >= 3:
                    observer.sample()
                    if control:
                        # Matched pair, without browser calls in the second interval.
                        idle.sample(start=True)
                        time.sleep(interval / 1000)
                        idle.sample()
                if effect != [phase, 0 if phase == 'target' else 7, '本地草稿']:
                    raise RuntimeError('The target did not reach the expected safe state')
                if not editor.evaluate("""expected => {
                    const field = document.querySelector('#scratch')
                    return field === document.activeElement && window.blurCount === 0 &&
                        field.value === expected && field.selectionStart === expected.length &&
                        field.selectionEnd === expected.length
                }""", expected):
                    raise RuntimeError('Editor lost focus, text or caret position')
                elapsed += interval
                if trial >= 3:
                    action_times.append(interval)
            if trial >= 3:
                flow_times.append(elapsed)
        if unexpected:
            raise RuntimeError('Unexpected browser effects')
        return dict(platform=platform.system(), engine="edge" if path else "chromium", browser=browser.version,
                    headless=True, offline=True,
                    warmup_rounds=3, completed=rounds, editor_blurs=editor.evaluate('window.blurCount'),
                    action_readback=stats(action_times), four_action_sum=stats(flow_times),
                    os_observation=observer.report(), idle_comparison=idle.report() if control else None)
    finally:
        browser.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--rounds', type=int, default=30)
    parser.add_argument('--control', action='store_true', help='compare each action to a similar idle interval')
    parser.add_argument('--browser', choices=['auto', 'chromium'], default='auto',
                        help='Use chromium on both machines for a matched cross-platform test.')
    args = parser.parse_args()
    if not 1 <= args.rounds <= 500:
        parser.error('--rounds must be 1 to 500')
    engine_path = browser_path() if args.browser == 'auto' else None
    with sync_playwright() as playwright:
        print(json.dumps(run(playwright, engine_path, args.rounds, args.control), indent=2))
