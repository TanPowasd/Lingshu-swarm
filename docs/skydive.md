# Skydive and the Lingshu desktop module

[完整中文分析](skydive.zh.md) · [Offline interaction demo in Chinese](../examples/skydive/index.html) · [Runtime](module-runtime.md)

This design note covers OpenAI Skydive as documented on December 26, 2026. The local baseline is Lingshu core 0.3.0 on Windows DSH 0.3.0-rc.4. [Skydive 1.1.0](../packages/lingshu-skydive/README.md) provides real model planning, authorized browser and Windows background controls and isolated drafts. The offline demo uses a synthetic report and deterministic state transitions.

## What the product demonstrates

A user can ask where a chart control is, request a change and then revise that request while the computer is working. An overlay can point at the relevant control. User input can temporarily take over, with possible automatic resumption. Stop, mute and changing direction have different effects. Background listening consumes usage. [ChatGPT Learn](https://learn.chatgpt.com/docs/features/skydive) and the [Help Center](https://help.openai.com/en/articles/20001745-using-skydive-on-mac-and-windows) document these interactions.

In voice mode, the system keeps receiving screen video while taking actions and consumes streaming audio tokens. The deployment documentation identifies GPT-6.1 Terra and a synchronous monitoring process in which fast checks escalate flagged cases for further reasoning. [Technical overview](https://openai.com/index/meet-skydive/) · [System card, section 10](https://deploymentsafety.openai.com/gpt-6-1-terra/skydive)

OpenAI reports a 17× or 26× improvement in seeing new information and clicking in response, depending on the speed tier. The comparison uses the same model on the prior Fast tier. For complete OSWorld 2.1 tasks, reported time at similar accuracy fell from roughly 11 to 2 minutes. These are different measures. Neither provides a latency guarantee for this project. [Benchmark description](https://openai.com/index/meet-skydive/)

OpenAI's media handling commitments are specific to its application. Safety investigations may retain textual records. A DSH screenshot can become a session attachment, and speech providers have their own processing and retention practices. [Privacy details](https://help.openai.com/en/articles/20001745-using-skydive-on-mac-and-windows) · [Safety details](https://openai.com/index/meet-skydive/)

The [Realtime guide](https://developers.openai.com/api/docs/guides/realtime-conversations), [voice activity detection](https://developers.openai.com/api/docs/guides/realtime-vad) and [computer use documentation](https://developers.openai.com/api/docs/guides/tools-computer-use) describe useful components. The sources reviewed do not specify a directly embeddable Skydive session, internal frame rate, scheduling algorithm or custom transport. The following architecture is a Lingshu proposal.

## Local findings

The [inspection script](../examples/skydive/inspect-host.mjs) runs configuration dumps in temporary profiles and identifies SDK source locations. A declared row alone tells us nothing conclusive about actual tool visibility, host readiness, model support or authorization.

| Finding | Design consequence |
| --- | --- |
| Fresh Web configuration includes conditional CUA providers, frame forwarding, app cast and animations. Those rows are absent from the default Headless dump. | Start with one selected window on native Windows. A Desktop texture preview does not feed video to the model. |
| The computer-use provider slot is exclusive. System input is blocked by default. Window-specific operations may still write. | Reuse the authorized provider. Remove all mutating operations in guidance mode. |
| Native CUA selection uses the preset ID `ptc`. The [Lingshu preset](../packages/lingshu-ptc/src/preset.json) is `lingshu-ptc`. | Check the actual bindings on each route. Never assume raw `tools.cua` or a callable nested `cua_run_code`. |
| `cua/operation-prepare` listener rejection cannot stop the action. Its payload can contain typed secrets. | Keep it out of the authorization path and never log raw input. Use pre-dispatch policy and a final scoped guard. |
| Speech input is optional. The checked API accepts an entire WAV recording. | Start with text. Add explicit push-to-talk transcription before considering live audio steering. |

## Module contract and interruption

The standalone native module uses ID `skydive`. Its own [module scope](../packages/dsh-swarm/src/platform/contracts.ts) owns UI, commands, callbacks and cleanup. Register optional services dynamically. Handoff, PTC and memory remain optional. Only an authorized root session can hold the active Lingshu control lease on one device.

Bind each action to a run, owner, device, selected window, grant epoch, intent revision, observation, expiry, operation and expected effect. Bind any approval to the exact action and final content. Recheck after waiting and consume approval once. Reject stale state. Read back a fresh result before claiming completion.

Interruptions must first disable new dispatch locally, independent of model completion and the [module manager's write queue](../packages/dsh-swarm/src/platform/manager.ts). Then cancel work and verify release of owned inputs. Requiring explicit resume after physical takeover is a conservative Lingshu choice. A submitted action without a receipt is uncertain. Never retry external effects automatically.

Handoff can request verification and receive a user-approved summary. Workers cannot inherit control. Project memory receives no raw captures, audio, clipboard or control trees by default. PTC can propose scoped requests only through the current authorization path.

## Rollout and tests

1. Ship guidance and highlighting inside a preview first. Verify zero writes, invalidation after window changes and clean unload.
2. Verify that each real input can be gated, stopped and confirmed in an isolated test application. Add reversible edits only when those checks pass.
3. Add speech interruption with visible microphone and usage state. An unfinished utterance cannot authorize a write.
4. Consider additional windows and explicit external submissions only after independent review of permissions, retention and retries.

Record task success, p50/p95 response and stop times, stale actions, duplicate submissions and input-release failures. Use zero stale or duplicate writes as a release gate. A provisional target of 100 ms p95 from stop to local dispatch inhibition is a proposal, not a device measurement.

```sh
node --test examples/skydive/rehearsal.test.mjs
node examples/skydive/inspect-host.mjs
```

The nine tests include 20,000 deterministic mixed events. Edge checks covered seven widths between 320 and 1440 pixels. No model, screen capture, microphone or desktop input was used by the prototype.

## Background interaction experiment

Try the [focus rehearsal](../examples/skydive/background/index.html) or inspect the [test sources](../examples/skydive/background/README.md) and [measurements](../examples/skydive/background/sample.json). The rehearsal runs locally inside the page. Its timing is intentionally slowed for readability.

A separate Windows x64 probe used two processes, two synthetic WinForms windows and an inactive test desktop. With [automatic UI Automation focus](https://learn.microsoft.com/en-us/windows/win32/api/uiautomationclient/nf-uiautomationclient-iuiautomation2-put_autosetfocus) disabled in the test client, 1,800 timed actions completed with verified results, zero editor focus losses and zero target activations. Enabling it caused the first action to disrupt the editor in each of nine control trials. Reusing stable control objects yielded median round p50 values of 2.93 ms for button invocation, 1.99 ms for setting text and 1.68 ms for control-level scrolling. Each trial rechecked results.

A separate headless Edge test ran 200 actions across two isolated contexts with p50 of 17.58 ms and p95 of 24.42 ms for click and state readback. The editor retained focus, text and selection. System cursor samples changed during both actions and idle periods and cannot identify the source of movement.

Use a dedicated browser or validated semantic controls. Do not silently fall back to system input. In particular, [DSH Windows CUA](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/computer-use/cua-windows/README.zh.md) documents that generic scrolling uses the system pointer. These experiments exclude model latency, a live DSH tool chain and third-party application behavior. No matched Mac benchmark was performed.
