/** One short-lived worker per call. User code is evaluated only by the WASM interpreter.
 * No host objects, filesystem, module resolver, tools, session or network API are injected. */
import { parentPort, workerData } from 'node:worker_threads'
import variant from '@jitl/quickjs-wasmfile-release-sync'
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core'

async function run() {
  const { program, fields } = workerData as { program: string; fields?: Record<string, string> }
  const engine = await newQuickJSWASMModuleFromVariant(variant)
  const vm = engine.newContext()
  const deadline = Date.now() + 350
  vm.runtime.setMemoryLimit(16 * 1024 * 1024)
  vm.runtime.setMaxStackSize(512 * 1024)
  vm.runtime.setInterruptHandler(() => Date.now() > deadline)
  try {
    // Validate the export on activation. User input only ever crosses as a JSON literal.
    const result = vm.evalCode(`"use strict"; const main = (\n${program}\n);\n` +
      (fields === undefined ? 'typeof main' : 'main(' + JSON.stringify(fields) + ')'), 'module.js', { type: 'global' })
    if (result.error) {
      result.error.dispose()
      return { error: Date.now() > deadline ? '运行超时，请检查循环或缩小输入。' : '模块执行失败，请检查代码和输入格式。' }
    }
    try {
      if (vm.typeof(result.value) !== 'string') return { error: '模块需要同步返回字符串。' }
      const text = vm.getString(result.value)
      if (fields === undefined && text !== 'function') return { error: '模块的默认导出必须是函数。' }
      if (text.length > 65536) return { error: '输出超过 65,536 个字符。' }
      return { text }
    } finally { result.value.dispose() }
  } finally { vm.dispose() }
}

run().then(result => parentPort?.postMessage(result), () => parentPort?.postMessage({ error: '无法启动模块运行环境。' }))
