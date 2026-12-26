/**
 * Pure OpenAI `/v1/chat/completions` <-> DSH `llm` wire translation and
 * zero-secret WSL2 loopback proxy script builder.
 *
 * @module dsh-swarm/modules/runners/wsl-llm-wire
 */

import { randomBytes } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import {
  createAssistantMessage,
  createToolResultMessage,
  createUserMessage,
  type ContentBlock,
  type GenerateOptions,
  type ReasoningEffortId,
  type RequestMessage,
  type StreamChunk,
  type TokenUsage,
  type ToolCallId,
  type ToolSchema,
} from '@deepseek-ai/dsh-llm'
import type { ModelRoute } from '../../protocol/index.js'
import { asJsonRecord } from './cli-command.js'

export interface OpenAiWireUsage {
  readonly prompt_tokens: number
  readonly completion_tokens: number
  readonly total_tokens: number
  readonly prompt_tokens_details?: { readonly cached_tokens: number }
  readonly completion_tokens_details?: { readonly reasoning_tokens: number }
}

export interface OpenAiSseState {
  readonly id: string
  readonly model: string
  readonly created: number
  readonly includeUsage: boolean
  sentRole: boolean
  readonly toolIndices: Map<number, number>
  readonly sentToolNames: Set<number>
  nextToolIndex: number
  lastUsage?: OpenAiWireUsage
}

export function createOpenAiSseState(model: string, includeUsage = true): OpenAiSseState {
  return {
    id: `chatcmpl-${randomBytes(8).toString('hex')}`,
    model,
    created: Math.floor(Date.now() / 1000),
    includeUsage,
    sentRole: false,
    toolIndices: new Map(),
    sentToolNames: new Set(),
    nextToolIndex: 0,
  }
}

export function toOpenAiWireUsage(usage: TokenUsage): OpenAiWireUsage {
  const cached = usage.cacheReadTokens ?? 0
  const cacheWrite = usage.cacheWriteTokens ?? 0
  const promptTokens = usage.inputTokens + cached + cacheWrite
  const completionTokens = usage.outputTokens
  return {
    prompt_tokens: promptTokens,
    completion_tokens: completionTokens,
    total_tokens: usage.totalTokens ?? (promptTokens + completionTokens),
    ...(cached > 0 ? { prompt_tokens_details: { cached_tokens: cached } } : {}),
    ...(usage.reasoningTokens !== undefined && usage.reasoningTokens > 0
      ? { completion_tokens_details: { reasoning_tokens: usage.reasoningTokens } }
      : {}),
  }
}

function extractOpenAiContentText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const entry of content) {
    const obj = asJsonRecord(entry)
    if (obj?.type === 'text' && typeof obj.text === 'string') parts.push(obj.text)
  }
  return parts.join('')
}

/** Convert an OpenAI `/v1/chat/completions` JSON body into DSH `GenerateOptions`. */
export function convertOpenAiChatBodyToGenerateOptions(
  body: Record<string, unknown>,
  route: ModelRoute,
  signal?: AbortSignal,
): GenerateOptions {
  const rawMessages = Array.isArray(body.messages) ? body.messages : []
  const systemParts: string[] = []
  const messages: RequestMessage[] = []
  for (const item of rawMessages) {
    const msg = asJsonRecord(item)
    if (!msg) continue
    const role = String(msg.role ?? '')
    const text = extractOpenAiContentText(msg.content)
    if (role === 'system' || role === 'developer') {
      if (text.length > 0) systemParts.push(text)
    } else if (role === 'user') {
      messages.push(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
    } else if (role === 'assistant') {
      const blocks: ContentBlock[] = []
      if (typeof msg.reasoning_content === 'string' && msg.reasoning_content.length > 0) {
        blocks.push({ type: 'reasoning', text: msg.reasoning_content })
      }
      if (text.length > 0) blocks.push({ type: 'text', text })
      const rawCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : []
      for (const call of rawCalls) {
        const tc = asJsonRecord(call)
        const fn = asJsonRecord(tc?.function)
        if (!tc || !fn || typeof fn.name !== 'string') continue
        const argsStr = typeof fn.arguments === 'string'
          ? fn.arguments
          : JSON.stringify(fn.arguments ?? {})
        blocks.push({
          type: 'tool-call',
          id: brandString<ToolCallId>(typeof tc.id === 'string' ? tc.id : `call_${randomBytes(6).toString('hex')}`),
          name: fn.name,
          arguments: argsStr,
        })
      }
      if (blocks.length > 0) {
        messages.push(createAssistantMessage({ content: blocks, source: { provider: route.provider, model: route.model } }))
      }
    } else if (role === 'tool' && typeof msg.tool_call_id === 'string') {
      messages.push(createToolResultMessage({
        callId: brandString<ToolCallId>(msg.tool_call_id),
        content: [{ type: 'text', text }],
        isError: msg.is_error === true,
      }))
    }
  }

  const tools: ToolSchema[] = []
  if (Array.isArray(body.tools)) {
    for (const rawTool of body.tools) {
      const t = asJsonRecord(rawTool)
      const fn = asJsonRecord(t?.function)
      if (!fn || typeof fn.name !== 'string') continue
      tools.push({
        name: fn.name,
        description: typeof fn.description === 'string' ? fn.description : '',
        parameters: asJsonRecord(fn.parameters) ?? { type: 'object', properties: {} },
      })
    }
  }

  const rawTemp = typeof body.temperature === 'number' && Number.isFinite(body.temperature) ? body.temperature : undefined
  const rawMax = typeof body.max_completion_tokens === 'number' && body.max_completion_tokens > 0
    ? Math.trunc(body.max_completion_tokens)
    : (typeof body.max_tokens === 'number' && body.max_tokens > 0 ? Math.trunc(body.max_tokens) : undefined)
  const stop = typeof body.stop === 'string'
    ? [body.stop]
    : (Array.isArray(body.stop) ? body.stop.filter((s): s is string => typeof s === 'string') : undefined)

  return {
    provider: route.provider,
    model: route.model,
    ...(route.reasoningEffort ? { reasoningEffort: brandString<ReasoningEffortId>(route.reasoningEffort) } : {}),
    messages,
    ...(systemParts.length > 0 ? { system: systemParts.join('\n\n') } : {}),
    ...(tools.length > 0 ? { tools } : {}),
    ...(rawTemp !== undefined ? { temperature: rawTemp } : {}),
    ...(rawMax !== undefined ? { maxTokens: rawMax } : {}),
    ...(stop !== undefined && stop.length > 0 ? { stop } : {}),
    ...(signal !== undefined ? { signal } : {}),
  }
}

/** Translate one DSH `StreamChunk` into zero or more OpenAI SSE chunk strings. */
export function streamChunkToOpenAiSseEvents(
  chunk: StreamChunk,
  state: OpenAiSseState,
): { readonly events: string[]; readonly error?: string; readonly done?: boolean } {
  const mk = (choices: unknown[], usage?: OpenAiWireUsage): string =>
    `data: ${JSON.stringify({ id: state.id, object: 'chat.completion.chunk', created: state.created, model: state.model, choices, ...(usage ? { usage } : {}) })}\n\n`
  const roleField = (): { role?: 'assistant' } => {
    if (state.sentRole) return {}
    state.sentRole = true
    return { role: 'assistant' }
  }

  if (chunk.type === 'text-delta') {
    return { events: chunk.text.length > 0 ? [mk([{ index: 0, delta: { ...roleField(), content: chunk.text }, finish_reason: null }])] : [] }
  }
  if (chunk.type === 'reasoning-delta') {
    return { events: chunk.text.length > 0 ? [mk([{ index: 0, delta: { ...roleField(), reasoning_content: chunk.text }, finish_reason: null }])] : [] }
  }
  if (chunk.type === 'tool-call-delta') {
    let idx = state.toolIndices.get(chunk.index)
    const isNew = idx === undefined
    if (idx === undefined) {
      idx = state.nextToolIndex++
      state.toolIndices.set(chunk.index, idx)
    }
    const emitName = chunk.name !== undefined && chunk.name.length > 0 && !state.sentToolNames.has(chunk.index)
    if (emitName) state.sentToolNames.add(chunk.index)
    const call: Record<string, unknown> = {
      index: idx,
      ...(isNew ? { id: String(chunk.id), type: 'function' } : {}),
      function: { ...(emitName ? { name: chunk.name } : {}), arguments: chunk.argumentsDelta },
    }
    return { events: [mk([{ index: 0, delta: { ...roleField(), tool_calls: [call] }, finish_reason: null }])] }
  }
  if (chunk.type === 'block-end' && chunk.block.type === 'tool-call') {
    if (state.toolIndices.has(chunk.index)) return { events: [] }
    const idx = state.nextToolIndex++
    state.toolIndices.set(chunk.index, idx)
    state.sentToolNames.add(chunk.index)
    const call: Record<string, unknown> = {
      index: idx,
      id: String(chunk.block.id),
      type: 'function',
      function: { name: chunk.block.name, arguments: chunk.block.arguments },
    }
    return { events: [mk([{ index: 0, delta: { ...roleField(), tool_calls: [call] }, finish_reason: null }])] }
  }
  if (chunk.type === 'usage') {
    state.lastUsage = toOpenAiWireUsage(chunk.usage)
    return { events: [] }
  }
  if (chunk.type === 'finish') {
    if (chunk.reason.kind === 'error' || chunk.reason.kind === 'aborted') {
      return { events: [], error: chunk.reason.failure.message, done: true }
    }
    const finishReason = chunk.reason.kind === 'tool-calls'
      ? 'tool_calls'
      : (chunk.reason.kind === 'max-tokens' ? 'length' : 'stop')
    const events = [mk([{ index: 0, delta: {}, finish_reason: finishReason }])]
    if (state.includeUsage && state.lastUsage !== undefined) events.push(mk([], state.lastUsage))
    events.push('data: [DONE]\n\n')
    return { events, done: true }
  }
  return { events: [] }
}

/** Generate the self-contained WSL2 loopback proxy script (zero secrets embedded). */
export function buildWslBridgeProxySource(): string {
  return [
    'const http=require("node:http"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),crypto=require("node:crypto"),cp=require("node:child_process");',
    'try{if(process.env.LINGSHU_WSL_PROXY_FILE)fs.unlinkSync(process.env.LINGSHU_WSL_PROXY_FILE)}catch{}',
    'const emit=(m)=>process.stdout.write(JSON.stringify(m)+"\\n");',
    'const pending=new Map();let reqSeq=0,server=null,dsh=null,patchPath="",nonce="",cleaned=false,exiting=false,inBuf="";',
    'const cleanPatch=()=>{if(cleaned||!patchPath)return;cleaned=true;try{fs.unlinkSync(patchPath)}catch{}};',
    'const shutdown=(code)=>{if(exiting)return;exiting=true;cleanPatch();try{server?.close()}catch{}for(const r of pending.values()){try{r.end()}catch{}}pending.clear();process.exitCode=code;try{process.stdin.destroy()}catch{}const done=()=>process.exit(code);const t=setTimeout(done,500);t.unref?.();process.stdout.write("",done)};',
    'const safeAuth=(hdr)=>{if(typeof hdr!=="string")return false;const a=Buffer.from(hdr),b=Buffer.from("Bearer "+nonce);return a.length===b.length&&crypto.timingSafeEqual(a,b)};',
    'const start=async(init)=>{nonce=String(init.nonce||"");if(nonce.length<32){emit({t:"exit",code:1,err:"invalid bridge nonce"});return shutdown(1)}',
    'const cleanRoot=process.env.LINGSHU_WSL_CLEAN_ROOT||path.join(os.homedir(),".lingshu-swarm-clean");',
    'const dshHome=path.join(cleanRoot,"dsh-home"),tmpDir=path.join(cleanRoot,"runtime","tmp");',
    'fs.mkdirSync(dshHome,{recursive:true,mode:0o700});fs.mkdirSync(tmpDir,{recursive:true,mode:0o700});',
    'server=http.createServer((req,res)=>{const url=(req.url||"").split("?")[0];',
    'if(!safeAuth(req.headers.authorization)){res.writeHead(401,{"content-type":"application/json"});return res.end("{\\"error\\":{\\"message\\":\\"unauthorized\\"}}")}',
    'if(req.method==="GET"&&url.endsWith("/models")){res.writeHead(200,{"content-type":"application/json"});return res.end(JSON.stringify({object:"list",data:[{id:init.model,object:"model"}]}))}',
    'if(req.method!=="POST"||!(url==="/v1/chat/completions"||url==="/chat/completions")){res.writeHead(404);return res.end()}',
    'const chunks=[];let total=0,tooLarge=false;req.on("data",(c)=>{if(tooLarge)return;total+=c.length;if(total>16*1024*1024){tooLarge=true;if(!res.headersSent){res.writeHead(413,{"content-type":"application/json"});res.end("{\\"error\\":{\\"message\\":\\"payload too large\\"}}")}req.destroy();return}chunks.push(c)});',
    'req.on("end",()=>{if(tooLarge)return;let body;try{body=JSON.parse(Buffer.concat(chunks).toString("utf8"))}catch{res.writeHead(400);return res.end()}',
    'const id=++reqSeq;pending.set(id,res);res.on("close",()=>{if(!res.writableEnded&&pending.delete(id))emit({t:"abort",id})});emit({t:"req",id,body})})});',
    'await new Promise((r)=>server.listen(0,"127.0.0.1",r));const port=server.address().port;const mq=JSON.stringify(String(init.model));',
    'patchPath=path.join(tmpDir,"bridge-"+crypto.randomUUID()+".yml");',
    'const yml=["- id: session-title-llm","  disabled: true","- insert:","    - id: llm-pi-ai-lingshu-bridge","      name: \'@deepseek-ai/dsh-llm-pi-ai/provider\'","      config:","        provider: lingshu-bridge","        displayName: Lingshu Stdio Bridge","        apiKeyEnv: LINGSHU_WSL_BRIDGE_NONCE","        api: openai-completions","        baseURL: http://127.0.0.1:"+port+"/v1","        compat:","          supportsDeveloperRole: false","          supportsStore: false","          supportsUsageInStreaming: true","          requiresReasoningContentOnAssistantMessages: true","        models:","          - id: "+mq,"            contextWindow: "+Number(init.contextWindow||128000),"            maxTokens: "+Number(init.maxTokens||16384),"            input: [text]","- id: agent-default-model","  config:","    provider: lingshu-bridge","    model: "+mq].join("\\n")+"\\n";',
    'fs.writeFileSync(patchPath,yml,{mode:0o600});const mode=init.readOnly?"read-only":"workspace-write";',
    'const cn=path.join(cleanRoot,"node","bin","node"),cd=path.join(cleanRoot,"runtime","node_modules","@deepseek-ai","dsh","lib","bin.js");',
    'const cmd=(fs.existsSync(cn)&&fs.existsSync(cd))?[cn,cd]:["dsh"];',
    'const args=["--profile","headless","--patch",patchPath,"--json","--permission-mode",mode,"--approval-policy","never",...(init.resumeId?["--session-id",String(init.resumeId)]:[]),"-"];',
    'dsh=cp.spawn("bash",["-c","p=\\"$1\\"; shift; trap \'rm -f -- \\"$p\\"\' EXIT INT TERM; \\"$@\\"","_",patchPath,...cmd,...args],{env:{...process.env,DSH_HOME:dshHome,DSH_PERMISSION_MODE:mode,LINGSHU_WSL_BRIDGE_NONCE:nonce},stdio:["pipe","pipe","pipe"]});',
    'dsh.stdin.end(String(init.prompt||""),"utf8");',
    'const pipeLines=(st,tag)=>{st.setEncoding("utf8");let b="";st.on("data",(c)=>{b+=c;const ps=b.split(/\\r?\\n/);b=ps.pop()||"";for(const l of ps)emit({t:tag,line:l})});st.on("end",()=>{if(b)emit({t:tag,line:b})})};',
    'pipeLines(dsh.stdout,"ev");pipeLines(dsh.stderr,"err");',
    'dsh.on("error",(e)=>{emit({t:"err",line:String(e.message||e)});shutdown(1)});',
    'dsh.on("close",(code)=>shutdown(typeof code==="number"?code:1))};',
    'process.on("exit",cleanPatch);process.on("SIGTERM",()=>{try{dsh?.kill("SIGTERM")}catch{}shutdown(143)});process.on("SIGINT",()=>{try{dsh?.kill("SIGINT")}catch{}shutdown(130)});',
    'process.stdin.setEncoding("utf8");',
    'process.stdin.on("data",(c)=>{inBuf+=c;const ps=inBuf.split("\\n");inBuf=ps.pop()||"";for(const l of ps){if(!l.trim())continue;let m;try{m=JSON.parse(l)}catch{continue}',
    'if(m.t==="init"){start(m).catch((e)=>{emit({t:"err",line:String(e)});shutdown(1)});continue}',
    'const r=pending.get(m.id);if(!r)continue;',
    'if(m.t==="res_head"){if(!r.headersSent)r.writeHead(m.status||200,{"content-type":m.contentType||"text/event-stream","cache-control":"no-cache"})}',
    'else if(m.t==="res_chunk"){if(!r.writableEnded)r.write(m.data||"")}',
    'else if(m.t==="res_end"){if(!r.writableEnded)r.end();pending.delete(m.id)}',
    'else if(m.t==="res_err"){if(!r.headersSent){r.writeHead(m.status||502,{"content-type":"application/json"});r.end(JSON.stringify({error:{message:m.message||"bridge error"}}))}else if(!r.writableEnded)r.end();pending.delete(m.id)}}});',
    'process.stdin.on("end",()=>{try{dsh?.kill("SIGTERM")}catch{}shutdown(1)});',
  ].join('\n')
}

export async function forwardHostLlmRequest(params: {
  readonly llm: Context['llm']
  readonly route: ModelRoute
  readonly body: Record<string, unknown>
  readonly signal: AbortSignal
  readonly writeFrame: (frame: Record<string, unknown>) => void
  readonly reqId: number
  readonly onUsage: (usage: TokenUsage) => void
}): Promise<void> {
  const { llm, route, body, signal, writeFrame, reqId, onUsage } = params
  const streamMode = body.stream === true
  const streamOpts = asJsonRecord(body.stream_options)
  const includeUsage = streamOpts?.include_usage !== false
  const genOpts = convertOpenAiChatBodyToGenerateOptions(body, route, signal)
  const sseState = createOpenAiSseState(route.model, includeUsage)

  try {
    const prepared = await llm.prepareCall({
      provider: genOpts.provider,
      model: genOpts.model,
      ...(genOpts.reasoningEffort !== undefined ? { reasoningEffort: genOpts.reasoningEffort } : {}),
      ...(genOpts.temperature !== undefined ? { temperature: genOpts.temperature } : {}),
      ...(genOpts.maxTokens !== undefined ? { maxTokens: genOpts.maxTokens } : {}),
      ...(genOpts.stop !== undefined ? { stop: genOpts.stop } : {}),
    }, signal)
    const stream = prepared.stream({ ...genOpts, ...prepared.config })

    if (streamMode) {
      writeFrame({ t: 'res_head', id: reqId, status: 200, contentType: 'text/event-stream; charset=utf-8' })
      for await (const chunk of stream) {
        if (signal.aborted) break
        if (chunk.type === 'usage') onUsage(chunk.usage)
        const out = streamChunkToOpenAiSseEvents(chunk, sseState)
        if (out.error !== undefined) {
          writeFrame({ t: 'res_chunk', id: reqId, data: `data: ${JSON.stringify({ error: { message: out.error } })}\n\n` })
          writeFrame({ t: 'res_end', id: reqId })
          return
        }
        for (const ev of out.events) writeFrame({ t: 'res_chunk', id: reqId, data: ev })
        if (out.done) { writeFrame({ t: 'res_end', id: reqId }); return }
      }
      if (!signal.aborted) writeFrame({ t: 'res_chunk', id: reqId, data: 'data: [DONE]\n\n' })
      writeFrame({ t: 'res_end', id: reqId })
      return
    }

    let text = '', reasoning = '', finishReason = 'stop'
    const calls = new Map<number, { id: string; name: string; args: string }>()
    for await (const chunk of stream) {
      if (signal.aborted) break
      if (chunk.type === 'text-delta') text += chunk.text
      else if (chunk.type === 'reasoning-delta') reasoning += chunk.text
      else if (chunk.type === 'tool-call-delta') {
        const cur = calls.get(chunk.index) ?? { id: String(chunk.id), name: '', args: '' }
        if (chunk.name && !cur.name) cur.name = chunk.name
        cur.args += chunk.argumentsDelta
        calls.set(chunk.index, cur)
      } else if (chunk.type === 'block-end' && chunk.block.type === 'tool-call') {
        if (!calls.has(chunk.index)) {
          calls.set(chunk.index, { id: String(chunk.block.id), name: chunk.block.name, args: chunk.block.arguments })
        }
      } else if (chunk.type === 'usage') {
        sseState.lastUsage = toOpenAiWireUsage(chunk.usage)
        onUsage(chunk.usage)
      } else if (chunk.type === 'finish') {
        if (chunk.reason.kind === 'error' || chunk.reason.kind === 'aborted') {
          writeFrame({ t: 'res_err', id: reqId, status: 502, message: chunk.reason.failure.message })
          return
        }
        finishReason = chunk.reason.kind === 'tool-calls' ? 'tool_calls' : (chunk.reason.kind === 'max-tokens' ? 'length' : 'stop')
      }
    }
    const toolCalls = [...calls.values()].map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.args } }))
    const payload = {
      id: sseState.id, object: 'chat.completion', created: sseState.created, model: sseState.model,
      choices: [{
        index: 0, finish_reason: finishReason,
        message: { role: 'assistant', content: text || null, ...(reasoning ? { reasoning_content: reasoning } : {}), ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}) },
      }],
      ...(sseState.lastUsage ? { usage: sseState.lastUsage } : {}),
    }
    writeFrame({ t: 'res_head', id: reqId, status: 200, contentType: 'application/json' })
    writeFrame({ t: 'res_chunk', id: reqId, data: JSON.stringify(payload) })
    writeFrame({ t: 'res_end', id: reqId })
  } catch (err) {
    if (!signal.aborted) {
      writeFrame({ t: 'res_err', id: reqId, status: 502, message: err instanceof Error ? err.message : String(err) })
    }
  }
}
