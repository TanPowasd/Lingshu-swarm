import { resolve } from 'node:path'
import ts from 'typescript'
import { packageDir, resolveDshRuntime } from './runtime.mjs'

const emit = process.argv.includes('--declarations')
const file = resolve(packageDir, emit ? 'tsconfig.types.json' : process.argv.includes('--all') ? 'tsconfig.all.json' : 'tsconfig.json')
const config = ts.getParsedCommandLineOfConfigFile(file, {}, {
  ...ts.sys,
  onUnRecoverableConfigFileDiagnostic: diagnostic => { throw new Error(String(diagnostic.messageText)) },
})
const runtime = resolveDshRuntime().replaceAll('\\', '/')
for (const targets of Object.values(config.options.paths ?? {})) {
  for (const [i, target] of targets.entries()) {
    targets[i] = target.replace(/^\.\.\/\.\.\/env\/win\//, () => runtime + '/')
  }
}
const program = ts.createProgram(config.fileNames, config.options)
const diagnostics = [...config.errors, ...ts.getPreEmitDiagnostics(program)]
if (emit && !diagnostics.length) diagnostics.push(...program.emit().diagnostics)
if (diagnostics.length) {
  console.error(ts.formatDiagnostics(diagnostics, {
    getCurrentDirectory: ts.sys.getCurrentDirectory,
    getCanonicalFileName: path => path,
    getNewLine: () => ts.sys.newLine,
  }))
  process.exitCode = 1
}
