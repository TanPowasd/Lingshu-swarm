import { homedir, tmpdir } from 'node:os'

export const name = 'smoke-plugin'
export const inject = ['commands', 'tools', 'systemPrompt', 'agents', 'skills']

export function apply(ctx, config = {}) {
  const greeting = typeof config.greeting === 'string' ? config.greeting : 'hello-from-smoke-plugin'
  let preExecuteSawSmokePing = false
  let resultObserverSawSmokePing = false

  // 1. Register a human slash command (/smoke)
  ctx.commands.register({
    name: 'smoke',
    description: 'Smoke-test slash command for Phase 1 runtime verification',
    input: { hint: '[text]' },
    handler: ({ rawInput }) => ({
      kind: 'success',
      text: `${greeting}:${rawInput.trim() || 'ok'}`,
    }),
  })

  // 2. Register a custom model-callable tool using raw ToolDefinition (zero bare imports required)
  ctx.tools.register({
    name: 'smoke_ping',
    host: 'independent',
    description: 'Echo a smoke-test message through the DSH tool execution pipeline.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        message: { type: 'string', description: 'Message to echo' },
      },
      required: ['message'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          echo: { type: 'string' },
          greeting: { type: 'string' },
        },
        required: ['echo', 'greeting'],
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args) {
      return { echo: String(args.message), greeting }
    },
  })

  // 3. Register tools/pre-execute waterfall hook + tools/result observer hook
  ctx.on('tools/pre-execute', async (exec, next) => {
    if (exec.name === 'smoke_ping') preExecuteSawSmokePing = true
    return next()
  })

  ctx.on('tools/result', (exec, result) => {
    if (exec.name === 'smoke_ping' && result.isError === false) {
      resultObserverSawSmokePing = true
    }
  })

  // 4. Register a custom system-prompt section
  ctx.systemPrompt.section({
    name: 'smoke:section',
    order: 5000,
    interpolate: false,
    text: `SMOKE_PLUGIN_ACTIVE:${greeting}`,
  })

  // 5. Optional zero-network, zero-API-key runtime self-test triggered only by --smoke-self-test
  const cliArgs = ctx.get('cmdlineArgs')?.get() ?? []
  if (!cliArgs.includes('--smoke-self-test')) return

  const ready = ctx.get('appReady')
  const exit = ctx.get('appExit')
  if (!ready || !exit) return

  ready.onReady(() => {
    void (async () => {
      let handle
      try {
        const ac = new AbortController()
        const sessionId = `smoke-${Date.now()}`
        handle = await ctx.agents.create({
          sessionId,
          meta: { cwd: process.cwd() },
        })
        const { agent } = handle

        // Exercise slash command discovery, execution, and durable session-log recording
        const cmdList = ctx.commands.list(agent).map(c => c.name)
        const cmdExec = await ctx.commands.execute(agent, '/smoke ping', [], ac.signal)
        const sessionEventTypes = (await agent.session.readEvents()).map(e => e.type)
        const commandEventsLogged =
          sessionEventTypes.includes('command/run') && sessionEventTypes.includes('command/done')

        // Exercise custom tool execution + waterfall/emit hooks
        const toolBatch = await ctx.tools.execute({
          calls: [{
            type: 'tool-call',
            id: 'call-smoke-1',
            name: 'smoke_ping',
            arguments: JSON.stringify({ message: 'pong' }),
          }],
          agent,
          signal: ac.signal,
        })
        const toolOutcome = toolBatch.results[0]?.result

        // Exercise system prompt assembly + tool schema projection
        const assembly = await ctx.systemPrompt.assemble({
          scope: agent,
          agent,
          session: agent.session,
        })
        const sectionFound = assembly.sections.some(
          s => s.name === 'smoke:section' && s.text.includes(greeting),
        )
        const toolInAssembly = assembly.tools.some(t => t.name === 'smoke_ping')

        // Verify zero-leak skill isolation (0 user-dsh / user-agents skills leaked from host ~/.agents)
        const skillSnap = await ctx.skills.snapshot({
          scope: agent,
          cwd: process.cwd(),
          signal: ac.signal,
        })
        const leakedUserSkills = skillSnap.skills
          .filter(s => s.source === 'user-dsh' || s.source === 'user-agents')
          .map(s => s.name)

        const profileCtx = ctx.get('profileContext')
        const report = {
          ok:
            cmdList.includes('smoke')
            && cmdExec?.result.kind === 'success'
            && cmdExec.result.text === `${greeting}:ping`
            && commandEventsLogged === true
            && preExecuteSawSmokePing === true
            && resultObserverSawSmokePing === true
            && toolOutcome?.isError === false
            && toolOutcome.value?.echo === 'pong'
            && toolOutcome.value?.greeting === greeting
            && sectionFound === true
            && toolInAssembly === true
            && leakedUserSkills.length === 0,
          platform: process.platform,
          node: process.version,
          profile: profileCtx?.name,
          dshHome: profileCtx?.home,
          agentsHome: process.env.DSH_AGENTS_HOME,
          osHomedir: homedir(),
          osTmpdir: tmpdir(),
          telemetryDisabledEnv: profileCtx?.telemetryDisabledEnv,
          commandRegistered: cmdList.includes('smoke'),
          commandResult: cmdExec?.result,
          commandEventsLogged,
          hookIntercepted: preExecuteSawSmokePing,
          resultObserved: resultObserverSawSmokePing,
          toolResult: toolOutcome?.isError ? toolOutcome.error : toolOutcome?.value,
          promptSectionFound: sectionFound,
          toolInPromptAssembly: toolInAssembly,
          leakedUserSkills,
          cliArgs,
        }

        process.stdout.write(`SMOKE_RESULT=${JSON.stringify(report)}\n`)
        await handle.dispose()
        handle = undefined
        exit(report.ok ? 0 : 1)
      } catch (err) {
        if (handle) await handle.dispose().catch(() => {})
        process.stderr.write(`SMOKE_ERROR=${err instanceof Error ? err.stack : String(err)}\n`)
        exit(1)
      }
    })()
  })
}
