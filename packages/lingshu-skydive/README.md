# Skydive 1.1.0

Skydive is an independent Lingshu native module for DSH Web. It uses a real model to identify controls and propose changes. Each new workspace starts in guide mode. Handoff, memory, PTC and LLMnotBook are optional. This implementation is an independent project inspired by the desktop interaction pattern.

## Install

Install Lingshu core 0.3.0 once for the destination profile. The full distribution includes `dsh-swarm-0.3.0.tgz` for `dsh plugin --profile web add ./dsh-swarm-0.3.0.tgz`. With an existing core, run the following in the unpacked module distribution.

```sh
node stage-modules.mjs --profile web skydive
```

Use the same DSH host and `DSH_HOME` as the running profile. Alternatively, copy `modules/skydive.lingshu.json` to the local inbox shown by the installer. Open 灵枢功能中心 → 安装模块, refresh, inspect the source and normalized fingerprint in `MODULE-FINGERPRINTS.txt`, confirm installation, then trust and enable. Native code runs with host permissions. `SHA256SUMS` contains file hashes. Use the same center to replace, disable or uninstall the module. Download drafts first.

Open an active root session, choose Skydive and open the sample report. Review the listed fields and select a model. Ask “Which control changes the chart type?” in 只标注. Switch to 协助编辑 and ask “Change the chart to 柱状图 and show data labels.” Review the proposed values before applying. The panel reads back the fields, supports one group of draft undo, and offers an explicit download. Direct application and 600 ms demonstration pauses are optional for isolated drafts.

## Real browser tabs

1. On Windows with Edge or Chrome 120+, keep the extracted `browser-extension` folder on disk. Open `edge://extensions/` or `chrome://extensions/`, turn on developer mode, choose Load unpacked, select this folder and pin the extension. Reload it there when the browser companion changes. Browser extension installation and removal are separate from hot updates of the DSH module.
2. Choose 真实标签页 in Skydive. Generate a one-time code, copy it yourself, open the extension on the intended site, paste the code and authorize that page. Do not share the code with other people or models. Both endpoints need access to the same loopback interface.
3. Switch to a different tab **in the target browser window**. In Lingshu, check the site and open the authorized tab. Its existing browser login remains in use. Select 后台操作. Choose an element in the schematic or list, or ask the model for one step. Manual scrolling acts directly. Other operations require explicit confirmation, including model-planned scrolls.
4. Disconnect using the toolbar popup or close the workspace. The code expires after two minutes. Cross-origin navigation requires fresh authorization. When the page changes or is brought to the front, refresh the controls before continuing.

The companion uses [activeTab](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab) and [scripting](https://developer.chrome.com/docs/extensions/reference/api/scripting). The host permission `http://127.0.0.1/*` is for pairing and receiving commands on an ephemeral loopback-only listener. The link checks extension origin, rotates the pairing secret and requires one-time command claims. It never exposes a browser debugging port. Page scripts, selectors and URLs are not accepted as model actions.

The selected document can receive ordinary button and same-origin link clicks, text replacement and append, checkboxes, radio controls, selects, inline expansion and scrolling of the page or a nested container. The helper filters visible controls in the main document and accessible open shadow roots. New windows, external links, download controls, sensitive inputs, iframes, complex rich text, custom canvases and sites requiring trusted physical gestures may need manual operation. Page events can have real effects including saving or navigation. A dispatched click alone does not prove the site finished its work.

## Windows applications

The Windows x64 helper uses the inbox .NET Framework 4.8 compiler. Explicitly allow application process names on the DSH host, then select one visible, restored window in the panel. Its controls can expose Invoke, Value, Toggle, SelectionItem, Scroll and ExpandCollapse patterns. Controls that only support foreground input stay read-only. [Automatic UI Automation focus](https://learn.microsoft.com/en-us/windows/win32/api/uiautomationclient/nf-uiautomationclient-iuiautomation2-put_autosetfocus) is disabled. Foreground, keyboard owner, process and element identity are checked at dispatch. Applications may still activate themselves or autosave. There is no automatic undo for live actions, coordinate fallback, injected system input or clipboard paste.

For a temporary grant from the release folder, run the following with the profile's `DSH_HOME` or pass `--home` explicitly. Set a duration from 1 to 1440 minutes. A new grant replaces the old one. Revocation and expiry close the old workspace without a DSH restart. Use only trusted local profiles. A remote Web owner can operate allowed apps. Process names do not authenticate a publisher.

```powershell
node skydive-windows.mjs --profile web --allow notepad,excel --minutes 60
node skydive-windows.mjs --profile web --list
```

Revoke early with `node skydive-windows.mjs --profile web --revoke`. A fixed `windowsApps` setting or the environment variable `LINGSHU_SKYDIVE_WINDOWS` takes precedence over temporary grants.

## Processing and limits

- The default route uses the root session's current provider and model through `agent.ctx.llm.stream`. Local alternatives use an explicit selection on the DSH host. LM Studio uses `127.0.0.1:1234/v1/models` and `/v1/chat/completions` with structured output. Ollama uses `127.0.0.1:11434/api/tags` and `/api/chat` with JSON Schema. Check that your chosen model actually runs locally. There is no automatic provider fallback, user-supplied endpoint or credential field.
- The planner receives the instruction, control names, current values, types, IDs, options and length limits. Screen captures, window handles and chat history are excluded. Review the list before sending. Provider charges and retention policies still apply. If DSH has a ready speech controller and the browser supports recording, the panel identifies the selected speech service. Recording pauses dispatch. Finish explicitly to send up to 15 seconds of audio for transcription. Cancel and timeout discard the recording. Review the text before submitting.
- A dedicated headless Edge, Chrome or Chromium process renders an isolated report, a plain text document of up to 6000 characters or a sanitized static form. It uses its own temporary profile and private pipe. HTML imports accept UTF-8 up to 256 KiB and extract at most 36 labeled text inputs, single selects and checkboxes. No page scripts, login, form submission or access to personal tabs. Downloads are static HTML, TXT or JSON respectively. The sample data is fixed.
- Optional DSH launch patch settings are under `dsh-swarm.config.featureOptions.skydive`. `windowsApps` overrides the environment variable. `browserTabs` enables or disables the pairing listener. An empty list disables native access. `localModels` defaults to true. `pages` defaults to an empty list. Each configured item has a title and a fixed URL, read once with a credential-free GET on explicit selection. HTTPS or HTTP on 127.0.0.1 only. Redirects are refused. Only configure safe, read-only static pages.

```yaml
- id: dsh-swarm
  config:
    featureOptions:
      skydive:
        windowsApps: []
        localModels: true
        browserTabs: true
        pages: []
```

## Interrupt and verify

If the model repeats field names or selects invalid values, check the chat template. A raw GGUF import may only have a text prompt. Use a model with correctly configured system, user and assistant turns. A planning call can take up to 45 seconds on DSH or 120 seconds for a local service including cold starts. Stop remains available during inference.

Ctrl+Enter or Cmd+Enter submits within the instruction box. Esc within the panel or the stop button cancels pending work. Editing an instruction pauses the task. Resubmit to replan. No global input hooks. Proposals expire after 60 seconds. Confirmations are bound to one panel, session, observed surface and intent revision. A draft plan may change five separate controls. Live model actions are reviewed one at a time. A live target exposes up to 48 controls per observation. If an action was dispatched without a verified result, refresh and check the value before trying again. A readback alone makes no claim about saving, sending or remote submission.

One workspace per module instance. Leaving requests a pause. A missing heartbeat stops new work after 15 seconds. Loss of the session, 10 minutes disconnected, closing, disabling or uninstalling removes the in-memory workspace. Changes already accepted by a real app can persist.

## Development

Run `npm --prefix packages/lingshu-skydive run build` from the repository or set `LINGSHU_MODULE_KIT` and run `node pack.mjs` from the module. `dist/current.txt` identifies the package. `/lingshu skydive` reports status and `/lingshu-skydive` provides the AI usage guide.

Use `npm --prefix packages/dsh-swarm test -- skydive` for unit tests. Opt in with `SKYDIVE_BROWSER_TEST=1` for the product browser and `SKYDIVE_NATIVE_TEST=1` for both WinForms and WPF on the non-input Windows fixture after building it via `examples/skydive/background/windows/run.ps1`. Set `SKYDIVE_TEST_MODEL` to an explicitly loaded LM Studio model identifier for real inference. The Windows Web test in `test/web.py` uses a temporary profile, Playwright, an existing release of the core, a real local model and synthetic speech input.

Use `SKYDIVE_TEST_PROVIDER=ollama` with the full model name to test Ollama. The panel total includes observation, planning, optional pacing, execution, verification and preview. It excludes human review and client rendering. Readback verifies the target value. Review that value against the original intent.
