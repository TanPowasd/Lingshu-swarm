// src/index.ts
import { z as z4 } from "zod";

// src/platform/feature.ts
var MAX_PACKAGE_BYTES = 1024 * 1024;
var MAX_NATIVE_BYTES = 8 * MAX_PACKAGE_BYTES;
var PLATFORM_CHANNEL = "/lingshu";
var FEATURE_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
var RESERVED_IDS = /* @__PURE__ */ new Set(["help", "list", "features", "catalog", "modules", "constructor"]);
function orderFeatures(features, allowMissing = false) {
  const all = /* @__PURE__ */ new Map();
  for (const feature of features) {
    if (!FEATURE_ID.test(feature.id) || RESERVED_IDS.has(feature.id)) throw new Error("Invalid feature id: " + feature.id);
    if (feature.skill !== void 0 && feature.skill !== "lingshu-" + feature.id) {
      throw new Error("Unexpected skill name for feature: " + feature.id);
    }
    if (all.has(feature.id)) throw new Error("Duplicate feature: " + feature.id);
    all.set(feature.id, feature);
  }
  const ordered = [];
  const done = /* @__PURE__ */ new Set();
  const visit = (id, path) => {
    if (done.has(id)) return;
    const node = all.get(id);
    const chain = [...path, id];
    if (!node) throw new Error("Missing feature dependency: " + chain.join(" -> "));
    if (path.includes(id)) throw new Error("Feature dependency cycle: " + chain.join(" -> "));
    for (const dep of node.requires ?? []) if (!allowMissing || all.has(dep)) visit(dep, chain);
    for (const dep of node.after ?? []) if (all.has(dep)) visit(dep, chain);
    done.add(id);
    ordered.push(node);
  };
  for (const item of features) visit(item.id, []);
  return ordered;
}

// src/platform/packages.ts
import { createHash } from "node:crypto";
import { z } from "zod";
var ModuleError = class extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
};
var moduleId = z.string().max(52).regex(FEATURE_ID).refine((id) => !RESERVED_IDS.has(id));
var digest = z.string().regex(/^[a-f0-9]{64}$/);
var label = (max) => z.string().trim().min(1).max(max).regex(/^[^\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]+$/);
var fields = z.array(z.strictObject({
  name: z.string().regex(/^[a-z][a-z0-9_]{0,29}$/).refine((name2) => name2 !== "constructor" && name2 !== "prototype"),
  label: label(48),
  type: z.enum(["text", "textarea", "select"]),
  placeholder: label(200).optional(),
  choices: z.array(label(80)).min(1).max(32).optional(),
  initial: z.string().max(4096).optional(),
  required: z.boolean().optional()
}).refine((field) => field.type === "select" ? !!field.choices && (!field.initial || field.choices.includes(field.initial)) : !field.choices)).min(1).max(12).refine((values) => new Set(values.map((f) => f.name)).size === values.length);
var base = {
  format: z.literal("lingshu-module/v1"),
  id: moduleId,
  version: z.string().max(60).regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[a-zA-Z0-9.-]+)?$/),
  title: label(64),
  description: label(320),
  author: label(80).optional(),
  requires: z.array(moduleId).max(24).optional(),
  skill: z.strictObject({
    description: label(1024),
    content: z.string().trim().min(1).max(65536),
    references: z.record(
      z.string().regex(/^[a-z0-9][a-z0-9_-]{0,80}\.md$/),
      z.string().max(128 * 1024)
    ).refine((files) => Object.keys(files).length <= 48).optional()
  }).optional()
};
var program = z.string().min(1).max(MAX_PACKAGE_BYTES);
var packageSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    ...base,
    kind: z.literal("portable"),
    program,
    form: z.strictObject({ fields, action: label(28) }),
    tool: z.boolean().optional()
  }),
  z.strictObject({
    ...base,
    kind: z.literal("native"),
    server: z.string().min(1).max(MAX_NATIVE_BYTES),
    client: z.string().min(1).max(MAX_NATIVE_BYTES).optional(),
    style: z.string().max(1024 * 1024).optional(),
    inject: z.array(z.string().regex(/^[a-zA-Z][A-Za-z0-9_.-]{0,80}$/)).max(32).optional(),
    after: z.array(moduleId).max(24).optional()
  })
]).refine((pkg) => !pkg.requires?.includes(pkg.id) && new Set(pkg.requires).size === (pkg.requires?.length ?? 0));
var packageSource = z.union([z.strictObject({ file: program }), z.strictObject({ local: digest })]);
var revision = z.number().int().nonnegative();
var changeSchema = z.discriminatedUnion("op", [
  z.strictObject({ revision, op: z.literal("install"), source: packageSource, digest }),
  z.strictObject({ revision, op: z.literal("replace"), id: moduleId, source: packageSource, digest, previous: digest, trust: digest.optional() }),
  z.strictObject({ revision, op: z.enum(["restore", "disable", "uninstall"]), id: moduleId }),
  z.strictObject({ revision, op: z.literal("enable"), id: moduleId, trust: digest.optional() })
]);
function decodePackage(text) {
  const bytes = Buffer.byteLength(text);
  if (bytes > MAX_NATIVE_BYTES) throw new ModuleError("TOO_LARGE", "模块包超过 8 MiB。");
  let parsed;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new ModuleError("BAD_JSON", "无法解析文件。请选择 UTF-8 编码的 .lingshu.json 模块包。");
  }
  const result = packageSchema.safeParse(parsed);
  if (!result.success) {
    const field = result.error.issues[0]?.path.join(".") || "格式或依赖";
    throw new ModuleError("BAD_PACKAGE", "模块包校验失败，请检查 " + field + "。仅支持 lingshu-module/v1。");
  }
  if (result.data.kind === "portable" && bytes > MAX_PACKAGE_BYTES) throw new ModuleError("TOO_LARGE", "轻量模块包超过 1 MiB。");
  return result.data;
}
function fingerprint(pkg) {
  return createHash("sha256").update(JSON.stringify(pkg)).digest("hex");
}
function describePackage(pkg) {
  return {
    id: pkg.id,
    title: pkg.title,
    version: pkg.version,
    description: pkg.description,
    origin: pkg.kind,
    author: pkg.author,
    digest: fingerprint(pkg),
    requires: pkg.requires ?? [],
    ...pkg.skill ? { skill: "lingshu-" + pkg.id } : {},
    ...pkg.kind === "native" && pkg.client ? { customPanel: true } : {},
    ...pkg.kind === "portable" ? { form: pkg.form } : {},
    ...pkg.kind === "portable" && pkg.tool ? { tool: "lingshu_" + pkg.id.replaceAll("-", "_") } : {}
  };
}

// src/platform/module-store.ts
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, rename, unlink } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { z as z2 } from "zod";
var registrySchema = z2.strictObject({
  v: z2.literal(1),
  revision: z2.number().int().nonnegative(),
  preferences: z2.record(moduleId, z2.enum(["on", "off", "removed"])),
  packages: z2.array(z2.strictObject({ data: packageSchema, digest: z2.string().regex(/^[a-f0-9]{64}$/) })).max(128)
});
var emptyRegistry = () => ({ v: 1, revision: 0, preferences: {}, packages: [] });
var MAX_REGISTRY_BYTES = 32 * MAX_PACKAGE_BYTES;
var isMissing = (error) => error?.code === "ENOENT";
function validateRegistry(value) {
  const { data, success } = registrySchema.safeParse(value);
  if (!success || !data) throw new ModuleError("CORRUPT", "模块配置格式无效。");
  const seen = /* @__PURE__ */ new Set();
  for (const row of data.packages) {
    if (fingerprint(row.data) !== row.digest || seen.has(row.data.id) || Buffer.byteLength(JSON.stringify(row.data)) > (row.data.kind === "native" ? MAX_NATIVE_BYTES : MAX_PACKAGE_BYTES)) {
      throw new ModuleError("CORRUPT", "模块配置有重复项、超限或内容与指纹不一致。");
    }
    seen.add(row.data.id);
  }
  return data;
}
async function requireDirectory(dir) {
  const stat = await lstat(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new ModuleError("UNSAFE_PATH", "模块目录不能是链接。");
}
async function readRegularFile(file, limit) {
  const info = await lstat(file);
  if (!info.isFile() || info.isSymbolicLink() || info.size > limit) throw new ModuleError("BAD_FILE", "文件类型或大小无效。");
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const current = await handle.stat();
    if (!current.isFile() || current.dev !== info.dev || current.ino !== info.ino || current.size > limit) {
      throw new ModuleError("FILE_CHANGED", "文件已变更，请重新选择。");
    }
    const buffer = Buffer.alloc(current.size);
    let n = 0;
    while (n < buffer.length) {
      const count = (await handle.read(buffer, n, buffer.length - n, n)).bytesRead;
      if (!count) throw new ModuleError("FILE_CHANGED", "文件已变更，请重新选择。");
      n += count;
    }
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } finally {
    await handle.close();
  }
}
var lockedError = () => new ModuleError("BUSY", "另一宿主正在更新模块。请稍后重试。");
async function acquire(lock) {
  const exclusive = () => open(lock, "wx", 384);
  try {
    return await exclusive();
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  const record = await readRegularFile(lock, 128).catch(() => "");
  const match = /^lingshu-v1 (\d{1,10}) ([a-f0-9-]{36})$/.exec(record);
  if (!match) throw lockedError();
  const pid = Number(match[1]);
  if (pid <= 0 || pid > 2147483647) throw lockedError();
  try {
    process.kill(pid, 0);
    throw lockedError();
  } catch (error) {
    if (error.code !== "ESRCH") throw lockedError();
  }
  const recovery = lock + ".reclaim";
  const guard = await open(recovery, "wx", 384).catch(() => {
    throw lockedError();
  });
  try {
    if (await readRegularFile(lock, 128).catch(() => "") !== record) throw lockedError();
    await unlink(lock);
    return await exclusive().catch(() => {
      throw lockedError();
    });
  } finally {
    await guard.close().catch(() => {
    });
    await unlink(recovery).catch(() => {
    });
  }
}
var ModuleStore = class _ModuleStore {
  constructor(dir, profile = "临时会话") {
    this.dir = dir;
    this.profile = profile;
    if (dir) this.inbox = join(dir, "inbox");
  }
  inbox;
  memory = emptyRegistry();
  static fromHost(ctx) {
    const profile = ctx.get("profileContext");
    return profile?.dir && isAbsolute(profile.dir) ? new _ModuleStore(join(profile.dir, "lingshu"), profile.name) : new _ModuleStore();
  }
  async load() {
    if (!this.dir) return structuredClone(this.memory);
    try {
      await requireDirectory(this.dir);
      return validateRegistry(JSON.parse(await readRegularFile(join(this.dir, "registry.json"), MAX_REGISTRY_BYTES)));
    } catch (error) {
      if (isMissing(error)) return emptyRegistry();
      throw error;
    }
  }
  /** Prevent two windows or processes from replacing newer state with stale state. */
  async save(next, activate) {
    const validated = validateRegistry(next);
    const json = JSON.stringify(validated);
    if (Buffer.byteLength(json) > MAX_REGISTRY_BYTES) throw new ModuleError("TOO_LARGE", "已安装的模块超过 32 MiB。请先卸载不用的模块。");
    const check = (prior) => {
      if (prior.revision + 1 !== next.revision) throw new ModuleError("CONFLICT", "配置已在其他宿主中更改，请重新加载宿主后再试。");
    };
    if (!this.dir) {
      check(this.memory);
      await activate();
      this.memory = validated;
      return;
    }
    await mkdir(this.dir, { recursive: true, mode: 448 });
    await requireDirectory(this.dir);
    const lock = join(this.dir, "registry.lock");
    const nonce = randomUUID();
    const tmp = join(this.dir, "." + nonce + ".tmp");
    let file;
    const locked = await acquire(lock);
    try {
      await locked.writeFile("lingshu-v1 " + process.pid + " " + nonce);
      check(await this.load());
      file = await open(tmp, "wx", 384);
      await file.writeFile(json);
      await file.sync();
      await file.close();
      await activate();
      await rename(tmp, join(this.dir, "registry.json"));
      file = void 0;
    } finally {
      if (file) {
        await file.close().catch(() => {
        });
        await unlink(tmp).catch(() => {
        });
      }
      await locked.close().catch(() => {
      });
      await unlink(lock).catch(() => {
      });
    }
  }
  /** Only explicitly staged native code may run. No host path is accepted over RPC. */
  async available() {
    const modules = /* @__PURE__ */ new Map();
    let rejected = 0;
    const dir = this.inbox;
    if (dir && this.dir) {
      try {
        await requireDirectory(this.dir);
        await requireDirectory(dir);
        const files = (await readdir(dir)).filter((name2) => name2.endsWith(".lingshu.json")).sort();
        rejected += Math.max(0, files.length - 64);
        for (const name2 of files.slice(0, 64)) {
          try {
            const data = decodePackage(await readRegularFile(join(dir, name2), MAX_NATIVE_BYTES));
            modules.set(fingerprint(data), data);
          } catch {
            rejected++;
          }
        }
      } catch (error) {
        if (!isMissing(error)) rejected++;
      }
    }
    return { modules, rejected };
  }
  async resolve(source) {
    if ("file" in source) {
      const data = decodePackage(source.file);
      if (data.kind === "portable") return data;
      if (!(await this.available()).modules.has(fingerprint(data))) {
        throw new ModuleError("STAGE_REQUIRED", "原生模块须先放入当前配置的 inbox 文件夹，再从「本机模块」选择。");
      }
      return data;
    }
    const item = (await this.available()).modules.get(source.local);
    if (!item) throw new ModuleError("NOT_FOUND", "模块文件已更改或移除，请刷新后重新选择。");
    return item;
  }
};

// src/platform/manager.ts
import { z as z3 } from "zod";

// src/platform/external.ts
import { Worker } from "node:worker_threads";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

// src/platform/skill.ts
import { mkdtemp, mkdir as mkdir2, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join as join2 } from "node:path";
async function mountSkill(ctx, pkg) {
  if (!pkg.skill) return;
  const { description, content, references } = pkg.skill;
  const name2 = "lingshu-" + pkg.id;
  if (pkg.kind === "portable") {
    ctx.host.skills.register({
      name: name2,
      source: "runtime",
      description,
      content,
      resourceBase: { kind: "opaque", description: "灵枢 · " + pkg.title }
    });
    return;
  }
  const root = await mkdtemp(join2(tmpdir(), name2 + "-"));
  ctx.onDispose(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const file = join2(root, "SKILL.md");
  await writeFile(
    file,
    ["---", "name: " + name2, "description: " + JSON.stringify(description), "---", "", content, ""].join("\n"),
    { mode: 384, flag: "wx" }
  );
  if (references && Object.keys(references).length) {
    const folder = join2(root, "references");
    await mkdir2(folder, { mode: 448 });
    for (const [key, markdown] of Object.entries(references)) {
      await writeFile(join2(folder, key), markdown, { mode: 384, flag: "wx" });
    }
  }
  ctx.signal.throwIfAborted();
  ctx.host.skills.register({
    name: name2,
    description,
    content,
    source: "runtime",
    path: file,
    resourceBase: { kind: "directory", path: root }
  });
}

// src/platform/external.ts
var workerURL = new URL(import.meta.url.endsWith(".ts") ? "../../lib/module-worker.js" : "./module-worker.js", import.meta.url);
function resolvePeer(name2) {
  try {
    return import.meta.resolve(name2);
  } catch (error) {
    if (!/^@deepseek-ai\/[a-z0-9-]+(?:\/[a-z0-9.-]+)*$/.test(name2)) throw error;
    try {
      const sdk = createRequire(import.meta.resolve("@deepseek-ai/dsh-tools"));
      return pathToFileURL(sdk.resolve(name2)).href;
    } catch {
      throw new ModuleError("MISSING_PEER", "当前 DSH 缺少模块需要的宿主接口 " + name2 + "。");
    }
  }
}
function linkPeers(source) {
  return source.replace(
    /"lingshu-peer:((?:@deepseek-ai\/[a-z0-9-]+(?:\/[a-z0-9.-]+)*)|zod|dsh-swarm\/(?:hooks|platform))"/g,
    (_match, name2) => JSON.stringify(resolvePeer(name2))
  );
}
var ModuleRunner = class {
  constructor(nativeDeadlineMs = 1e4) {
    this.nativeDeadlineMs = nativeDeadlineMs;
  }
  running = 0;
  /** A trusted async entry that never settles must not hold the whole manager's write queue. */
  async native(ctx, pkg) {
    let timer;
    const activate = async () => {
      const source = linkPeers(pkg.server) + "\n//# sourceURL=lingshu://module/" + pkg.id + "/" + pkg.version + "/server.mjs";
      const exported = await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));
      if (typeof exported.default !== "function") throw new ModuleError("BAD_ENTRY", "服务端模块须默认导出 setup 函数。");
      const { defineTool } = await import("@deepseek-ai/dsh-tools");
      ctx.signal.throwIfAborted();
      await exported.default(ctx, { defineTool, resolvePeer });
    };
    try {
      await Promise.race([activate(), new Promise((_, reject) => {
        timer = setTimeout(() => reject(new ModuleError("START_TIMEOUT", "原生模块启动超时。")), this.nativeDeadlineMs);
      })]);
    } finally {
      clearTimeout(timer);
    }
  }
  async execute(program2, fields2, signal) {
    signal.throwIfAborted();
    if (this.running >= 4) throw new ModuleError("BUSY", "已有 4 个模块任务正在运行，请稍后重试。");
    const worker = new Worker(workerURL, {
      workerData: { program: program2, fields: fields2 },
      env: {},
      execArgv: [],
      resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 16 }
    });
    this.running++;
    try {
      const stop = AbortSignal.any([signal, AbortSignal.timeout(5e3)]);
      return await new Promise((resolve, reject) => {
        const fail = () => reject(new ModuleError("EXECUTION_FAILED", "模块执行中断或超时。"));
        worker.once("error", fail);
        worker.once("exit", fail);
        worker.once("message", (result) => {
          if (typeof result.text === "string") resolve(result.text);
          else reject(new ModuleError("EXECUTION_FAILED", result.error || "模块执行失败。"));
        });
        stop.addEventListener("abort", fail, { once: true });
        if (stop.aborted) fail();
      });
    } finally {
      try {
        await worker.terminate();
      } finally {
        this.running--;
      }
    }
  }
};
function readFields(pkg, input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new ModuleError("BAD_INPUT", "请输入字段。");
  const row = input;
  const result = {};
  let total = 0;
  for (const field of pkg.form.fields) {
    const value = row[field.name] ?? field.initial ?? field.choices?.[0] ?? "";
    if (typeof value !== "string" || field.required && !value.trim() || field.choices && !field.choices.includes(value)) throw new ModuleError("BAD_INPUT", "请检查「" + field.label + "」。");
    total += value.length;
    if (total > 65536) throw new ModuleError("BAD_INPUT", "总输入不能超过 65,536 个字符。");
    result[field.name] = value;
  }
  return result;
}
async function loadPortable(context, pkg, pool) {
  const lifetime = new AbortController();
  context.onDispose(() => lifetime.abort());
  await pool.execute(pkg.program, void 0, lifetime.signal);
  const run = (values, signal) => pool.execute(pkg.program, readFields(pkg, values), AbortSignal.any([signal, lifetime.signal]));
  context.command(async ({ rawInput, signal }) => {
    try {
      const key = pkg.form.fields[0].name;
      const text = await run(rawInput ? { [key]: rawInput } : {}, signal);
      return { kind: "success", text };
    } catch (error) {
      return { kind: "error", text: error instanceof ModuleError ? error.message : "模块任务已中断。" };
    }
  });
  context.rpc("run", async (payload, signal) => {
    const fields2 = payload?.fields;
    return { text: await run(fields2, signal) };
  });
  if (pkg.tool) {
    const { defineTool } = await import("@deepseek-ai/dsh-tools");
    const parameters = Object.fromEntries(pkg.form.fields.map((field) => [field.name, {
      type: "string",
      description: field.label,
      ...field.choices ? { enum: field.choices } : {},
      ...field.required && field.initial === void 0 ? { required: true } : {}
    }]));
    context.host.tools.register(defineTool({
      name: describePackage(pkg).tool,
      description: pkg.description,
      host: "independent",
      parameters,
      output: { schema: { type: "string" }, render: (_, text) => [{ type: "text", text }] },
      isConcurrencySafe: () => true,
      execute: (args, exec) => run(args, exec.signal)
    }));
  }
}
function externalFeature(pkg, pool) {
  const inject2 = pkg.kind === "native" ? pkg.inject ?? [] : pkg.tool ? ["tools"] : [];
  return {
    id: pkg.id,
    title: pkg.title,
    description: pkg.description,
    requires: pkg.requires,
    skill: pkg.skill ? "lingshu-" + pkg.id : void 0,
    after: pkg.kind === "native" ? pkg.after : void 0,
    inject: [.../* @__PURE__ */ new Set([...inject2, ...pkg.skill ? ["skills"] : []])],
    async setup(ctx) {
      if (pkg.kind === "portable") await loadPortable(ctx, pkg, pool);
      else await pool.native(ctx, pkg);
      await mountSkill(ctx, pkg);
    }
  };
}

// src/platform/manager.ts
var clientQuery = z3.strictObject({ id: moduleId, digest: z3.string().regex(/^[a-f0-9]{64}$/) });
var invalid = () => new ModuleError("BAD_REQUEST", "模块请求格式有误。");
var missing = () => new ModuleError("NOT_FOUND", "该模块不存在，请刷新功能目录。");
function builtIn(feature) {
  const { id, title, description, requires = [], skill } = feature;
  return { id, title, description, requires, origin: "builtin", ...skill ? { skill } : {} };
}
var ModuleManager = class {
  constructor(runtime, entries, config, store, runner = new ModuleRunner()) {
    this.runtime = runtime;
    this.config = config;
    this.store = store;
    this.runner = runner;
    this.builtins = orderFeatures(entries);
  }
  builtins;
  registry = emptyRegistry();
  warning;
  queue = Promise.resolve();
  closed = false;
  async start() {
    try {
      this.registry = await this.store.load();
      this.plan(this.registry);
    } catch {
      this.warning = "模块配置损坏或无法读取。已暂停写入以保护原文件。请检查 lingshu/registry.json。";
      this.registry = emptyRegistry();
    }
    const ids = /* @__PURE__ */ new Set([...this.builtins.map((f) => f.id), ...this.registry.packages.map((p) => p.data.id)]);
    for (const key of Object.keys(this.config.features ?? {})) {
      if (this.builtins.length && !ids.has(key) && !this.warning) throw new Error("Unknown Lingshu feature: " + key);
    }
    await this.runtime.reconcile(this.plan(this.registry));
  }
  async close() {
    this.closed = true;
    await this.queue;
  }
  plan(state) {
    const external = new Map(state.packages.map((row) => [row.data.id, row.data]));
    const defs = [...this.builtins, ...state.packages.map((row) => externalFeature(row.data, this.runner))];
    const ordered = orderFeatures(defs, true);
    const plan = [];
    for (const feature of ordered) {
      const pkg = external.get(feature.id);
      const preference = state.preferences[feature.id];
      if (preference === "removed" && !pkg) continue;
      const summary = pkg ? describePackage(pkg) : builtIn(feature);
      const enabled = preference === "on" || !preference && !pkg && (this.config.features?.[feature.id] ?? feature.defaultEnabled ?? false);
      plan.push({ feature, summary, enabled });
    }
    return plan;
  }
  snapshot() {
    return {
      items: this.runtime.list(),
      revision: this.registry.revision,
      profile: this.store.profile,
      ...this.warning ? { warning: this.warning } : {}
    };
  }
  async inspect(source, allowReplace = false) {
    const pkg = await this.store.resolve(source);
    const existing = this.registry.packages.find((row) => row.data.id === pkg.id);
    if (this.builtins.some((f) => f.id === pkg.id) || existing && (!allowReplace || existing.digest === fingerprint(pkg))) {
      throw new ModuleError("DUPLICATE", "已有同名模块 " + pkg.id + "，不会覆盖现有版本。");
    }
    if (existing && existing.data.kind !== pkg.kind) throw new ModuleError("KIND_CHANGED", "无法用不同权限类型的包替换已安装模块。");
    if (!existing && this.registry.packages.length >= 128) throw new ModuleError("CAPACITY", "已安装 128 个外部模块，请先卸载不用的模块。");
    const ids = new Set(this.runtime.list().map((f) => f.id));
    const needs = pkg.requires?.filter((id) => !ids.has(id));
    if (needs?.length) throw new ModuleError("DEPENDENCY", "请先安装依赖 " + needs.join("、"));
    return pkg;
  }
  async prepare(change) {
    if (this.warning) throw new ModuleError("READ_ONLY", this.warning);
    if (change.revision !== this.registry.revision) throw new ModuleError("STALE", "模块列表已变化，请刷新后再试。");
    const next = structuredClone(this.registry);
    next.revision++;
    if (change.op === "install") {
      const data = await this.inspect(change.source);
      const digest2 = fingerprint(data);
      if (digest2 !== change.digest) throw new ModuleError("CHANGED", "模块预览已过期，请重新选择文件。");
      next.packages.push({ data, digest: digest2 });
      next.preferences[data.id] = "off";
      try {
        this.plan(next);
      } catch {
        throw new ModuleError("DEPENDENCY", "安装该模块会产生循环依赖。");
      }
      return next;
    }
    const { id, op } = change;
    const items = this.runtime.list();
    const item = items.find((f) => f.id === id);
    const builtin = this.builtins.some((f) => f.id === id);
    if (op === "restore") {
      if (item || !builtin || this.registry.preferences[id] !== "removed") throw missing();
      next.preferences[id] = "off";
      return next;
    }
    if (!item) throw missing();
    if (op === "replace") {
      const index = next.packages.findIndex((row) => row.data.id === id && row.digest === change.previous);
      if (index < 0 || builtin) throw missing();
      const data = await this.inspect(change.source, true);
      const digest2 = fingerprint(data);
      if (data.id !== id || digest2 !== change.digest) throw new ModuleError("CHANGED", "目标模块已改变，请重新预览。");
      if (item.enabled && data.kind === "native" && change.trust !== digest2) {
        throw new ModuleError("TRUST_REQUIRED", "新版原生代码需要重新确认信任。");
      }
      if (item.enabled && items.some((other) => other.enabled && other.requires.includes(id))) {
        throw new ModuleError("DEPENDENTS", "请先禁用依赖此模块的功能。");
      }
      next.packages[index] = { data, digest: digest2 };
      try {
        this.plan(next);
      } catch {
        throw new ModuleError("DEPENDENCY", "新版模块会产生循环依赖，安装已取消。");
      }
      return next;
    }
    if (op === "enable") {
      if (item.origin === "native" && (!item.digest || change.trust !== item.digest)) {
        throw new ModuleError("TRUST_REQUIRED", "请核对原生模块的来源和指纹，确认信任后再启用。");
      }
      const needs = item.requires.filter((dep) => !this.runtime.active(dep));
      if (needs.length) throw new ModuleError("DEPENDENCY", "请先启用依赖 " + needs.join("、"));
      next.preferences[id] = "on";
    } else {
      const users = items.filter((other) => other.requires.includes(id) && (op === "uninstall" || other.enabled));
      if (users.length) throw new ModuleError("DEPENDENTS", "请先" + (op === "uninstall" ? "卸载" : "禁用") + "依赖此模块的 " + users.map((f) => f.title).join("、"));
      if (op === "disable") next.preferences[id] = "off";
      else if (builtin) next.preferences[id] = "removed";
      else {
        next.packages = next.packages.filter((row) => row.data.id !== id);
        delete next.preferences[id];
      }
    }
    return next;
  }
  async apply(change, signal) {
    const next = await this.prepare(change);
    signal.throwIfAborted();
    if (this.closed) throw new ModuleError("CLOSED", "插件已关闭。");
    const target = change.op === "enable" || change.op === "replace" && next.preferences[change.id] === "on" ? change.id : void 0;
    let touched = false;
    try {
      await this.store.save(next, async () => {
        signal.throwIfAborted();
        touched = true;
        await this.runtime.reconcile(this.plan(next), target);
        if (target && !this.runtime.active(target)) {
          const item = this.runtime.list().find((f) => f.id === target);
          throw new ModuleError("START_FAILED", item?.reason || "模块未能就绪，已撤销本次启用。");
        }
        signal.throwIfAborted();
      });
      this.registry = next;
    } catch (error) {
      if (touched && !this.closed) {
        await this.runtime.reconcile(this.plan(this.registry), change.op === "replace" ? change.id : void 0, true);
      }
      throw error;
    }
    return this.snapshot();
  }
  async request(endpoint, payload, signal) {
    if (endpoint === "modules/change") {
      const parsed = changeSchema.safeParse(payload);
      if (!parsed.success) throw invalid();
      const task = this.queue.then(() => this.apply(parsed.data, signal));
      this.queue = task.then(() => {
      }, () => {
      });
      return task;
    }
    await this.queue;
    signal.throwIfAborted();
    if (endpoint === "catalog") {
      if (payload?.management) return this.snapshot();
      return this.runtime.list();
    }
    if (endpoint === "modules/available") {
      const { modules, rejected } = await this.store.available();
      const installed = new Map(this.runtime.list().map((f) => [f.id, f]));
      const available = [
        ...this.builtins.filter((f) => !installed.has(f.id)).map(builtIn),
        ...[...modules.values()].filter((pkg) => {
          const current = installed.get(pkg.id);
          return !current || pkg.kind === current.origin && fingerprint(pkg) !== current.digest;
        }).map(describePackage)
      ];
      return { modules: available, rejected, inbox: this.store.inbox };
    }
    if (endpoint === "modules/preview") {
      const input = packageSource.safeParse(payload);
      if (!input.success) throw invalid();
      const data = await this.inspect(input.data, true);
      return { ...describePackage(data), skillDescription: data.skill?.description, instructions: data.skill?.content };
    }
    if (endpoint === "modules/client") {
      const input = clientQuery.safeParse(payload);
      if (!input.success) throw invalid();
      const { id, digest: digest2 } = input.data;
      const pkg = this.registry.packages.find((row) => row.data.id === id && row.digest === digest2)?.data;
      if (!this.runtime.active(id) || pkg?.kind !== "native" || !pkg.client) throw missing();
      return { code: pkg.client, style: pkg.style, digest: digest2 };
    }
    return this.runtime.request(endpoint, payload, signal);
  }
};

// src/kernel/types.ts
var HOOK_PHASE_ORDER = Object.freeze({
  guard: 0,
  policy: 10,
  bridge: 20,
  telemetry: 30
});

// src/kernel/hook-gateway.ts
function compareEntries(a, b) {
  const phaseDiff = HOOK_PHASE_ORDER[a.phase] - HOOK_PHASE_ORDER[b.phase];
  if (phaseDiff !== 0) return phaseDiff;
  const prioDiff = a.priority - b.priority;
  if (prioDiff !== 0) return prioDiff;
  return a.seq - b.seq;
}
function isPromiseLike(value) {
  return typeof value === "object" && value !== null && "then" in value && typeof value.then === "function";
}
function runWaterfall1(bucket, thisArg, arg, outerNext) {
  const snapshot = bucket.entries.slice();
  const dispatch = (index) => {
    let i = index;
    while (i < snapshot.length && snapshot[i].removed) {
      i += 1;
    }
    if (i >= snapshot.length) {
      return outerNext();
    }
    const entry = snapshot[i];
    return entry.handler.call(thisArg, arg, () => dispatch(i + 1));
  };
  return dispatch(0);
}
function runSerial1(bucket, thisArg, arg) {
  const snapshot = bucket.entries.slice();
  for (let i = 0; i < snapshot.length; i += 1) {
    const entry = snapshot[i];
    if (entry.removed) continue;
    const res = entry.handler.call(thisArg, arg);
    if (isPromiseLike(res)) {
      return (async () => {
        await res;
        for (let j = i + 1; j < snapshot.length; j += 1) {
          const nextEntry = snapshot[j];
          if (nextEntry.removed) continue;
          await nextEntry.handler.call(thisArg, arg);
        }
        return void 0;
      })();
    }
  }
  return void 0;
}
function runEmit1(event, bucket, thisArg, arg, onError) {
  const snapshot = bucket.entries.slice();
  for (const entry of snapshot) {
    if (entry.removed) continue;
    try {
      entry.handler.call(thisArg, arg);
    } catch (err) {
      onError(event, entry.label, err);
    }
  }
}
function runEmit2(event, bucket, thisArg, arg1, arg2, onError) {
  const snapshot = bucket.entries.slice();
  for (const entry of snapshot) {
    if (entry.removed) continue;
    try {
      entry.handler.call(thisArg, arg1, arg2);
    } catch (err) {
      onError(event, entry.label, err);
    }
  }
}
var EVENT_BINDERS = {
  "agent/pre-step": (ctx, bucket, prepend) => ctx.on("agent/pre-step", function(payload, next) {
    return runWaterfall1(bucket, this, payload, next);
  }, { prepend }),
  "agent/request-error": (ctx, bucket, prepend) => ctx.on("agent/request-error", function(payload, next) {
    return runWaterfall1(bucket, this, payload, next);
  }, { prepend }),
  "tools/execute": (ctx, bucket, prepend) => ctx.on("tools/execute", function(exec, next) {
    return runWaterfall1(bucket, this, exec, next);
  }, { prepend }),
  "user-questions/request": (ctx, bucket, prepend) => ctx.on("user-questions/request", function(request, next) {
    return runWaterfall1(bucket, this, request, next);
  }, { prepend }),
  "approval/request": (ctx, bucket, prepend) => ctx.on("approval/request", function(req, next) {
    return runWaterfall1(bucket, this, req, next);
  }, { prepend }),
  "llm/stream": (ctx, bucket, prepend) => ctx.on("llm/stream", function(options, next) {
    return runWaterfall1(bucket, this, options, next);
  }, { prepend }),
  "agent/created": (ctx, bucket, prepend) => ctx.on("agent/created", function(payload) {
    return runSerial1(bucket, this, payload);
  }, { prepend }),
  "agent/turn-stopping": (ctx, bucket, prepend) => ctx.on("agent/turn-stopping", function(payload) {
    return runSerial1(bucket, this, payload);
  }, { prepend }),
  "agent/disposed": (ctx, bucket, prepend, onError) => ctx.on("agent/disposed", function(payload) {
    runEmit1("agent/disposed", bucket, this, payload, onError);
  }, { prepend }),
  "agent/status": (ctx, bucket, prepend, onError) => ctx.on("agent/status", function(payload) {
    runEmit1("agent/status", bucket, this, payload, onError);
  }, { prepend }),
  "agent/error": (ctx, bucket, prepend, onError) => ctx.on("agent/error", function(payload) {
    runEmit1("agent/error", bucket, this, payload, onError);
  }, { prepend }),
  "agent/inbox/claimed": (ctx, bucket, prepend, onError) => ctx.on("agent/inbox/claimed", function(payload) {
    runEmit1("agent/inbox/claimed", bucket, this, payload, onError);
  }, { prepend }),
  "agent/assistant-stream": (ctx, bucket, prepend, onError) => ctx.on("agent/assistant-stream", function(payload) {
    runEmit1("agent/assistant-stream", bucket, this, payload, onError);
  }, { prepend }),
  "tools/result": (ctx, bucket, prepend, onError) => ctx.on("tools/result", function(exec, result) {
    runEmit2("tools/result", bucket, this, exec, result, onError);
    return void 0;
  }, { prepend }),
  "session/event": (ctx, bucket, prepend, onError) => ctx.on("session/event", function(session, event) {
    runEmit2("session/event", bucket, this, session, event, onError);
  }, { prepend })
};
function createEventStoreMap() {
  return {
    "agent/pre-step": /* @__PURE__ */ new WeakMap(),
    "agent/request-error": /* @__PURE__ */ new WeakMap(),
    "tools/execute": /* @__PURE__ */ new WeakMap(),
    "user-questions/request": /* @__PURE__ */ new WeakMap(),
    "approval/request": /* @__PURE__ */ new WeakMap(),
    "llm/stream": /* @__PURE__ */ new WeakMap(),
    "agent/created": /* @__PURE__ */ new WeakMap(),
    "agent/turn-stopping": /* @__PURE__ */ new WeakMap(),
    "agent/disposed": /* @__PURE__ */ new WeakMap(),
    "agent/status": /* @__PURE__ */ new WeakMap(),
    "agent/error": /* @__PURE__ */ new WeakMap(),
    "agent/inbox/claimed": /* @__PURE__ */ new WeakMap(),
    "agent/assistant-stream": /* @__PURE__ */ new WeakMap(),
    "tools/result": /* @__PURE__ */ new WeakMap(),
    "session/event": /* @__PURE__ */ new WeakMap()
  };
}
var DshHookGateway = class {
  rootCtx;
  onError;
  stores = createEventStoreMap();
  allDisposers = /* @__PURE__ */ new Set();
  scopeDisposers = /* @__PURE__ */ new Map();
  perEventCounts = /* @__PURE__ */ new Map();
  cordisBindingCount = 0;
  nextSeq = 1;
  disposed = false;
  constructor(rootCtx, onError) {
    this.rootCtx = rootCtx;
    this.onError = onError ?? (() => {
    });
  }
  /**
   * Register a phase-ordered DSH Cordis listener through the single gateway.
   * All modules MUST use this instead of raw `ctx.on(...)` / `agent.ctx.on(...)`.
   */
  on(event, handler, opts) {
    if (this.disposed) return () => false;
    const targetCtx = opts?.target ?? this.rootCtx;
    const phase = opts?.phase ?? "bridge";
    const priority = opts?.priority ?? 0;
    const scope = opts?.scope;
    const label2 = opts?.label ?? `${phase}:${event}`;
    const isGuard = phase === "guard";
    const store = this.stores[event];
    let pair = store.get(targetCtx);
    if (pair === void 0) {
      pair = {
        guard: { entries: [], disposeCordis: null },
        normal: { entries: [], disposeCordis: null }
      };
      store.set(targetCtx, pair);
    }
    const bucket = isGuard ? pair.guard : pair.normal;
    const entry = {
      seq: this.nextSeq++,
      phase,
      priority,
      label: label2,
      handler,
      removed: false
    };
    bucket.entries.push(entry);
    bucket.entries.sort(compareEntries);
    if (bucket.disposeCordis === null) {
      bucket.disposeCordis = EVENT_BINDERS[event](targetCtx, bucket, isGuard, this.onError);
      this.cordisBindingCount += 1;
    }
    this.perEventCounts.set(event, (this.perEventCounts.get(event) ?? 0) + 1);
    const dispose = () => {
      if (entry.removed) return false;
      entry.removed = true;
      const idx = bucket.entries.indexOf(entry);
      if (idx >= 0) bucket.entries.splice(idx, 1);
      const prevCount = this.perEventCounts.get(event) ?? 0;
      if (prevCount <= 1) this.perEventCounts.delete(event);
      else this.perEventCounts.set(event, prevCount - 1);
      if (bucket.entries.length === 0 && bucket.disposeCordis !== null) {
        const cordisOff = bucket.disposeCordis;
        bucket.disposeCordis = null;
        this.cordisBindingCount = Math.max(0, this.cordisBindingCount - 1);
        cordisOff();
      }
      this.allDisposers.delete(dispose);
      if (scope !== void 0) {
        this.untrackScopeDisposer(scope, dispose);
      }
      return true;
    };
    this.allDisposers.add(dispose);
    if (scope !== void 0) {
      this.trackScopeDisposer(scope, dispose);
    }
    return dispose;
  }
  /** Dispose every Cordis hook bound to `scope` and tear down emptied Cordis bridges immediately. */
  disposeScope(scope) {
    const set = this.scopeDisposers.get(scope);
    if (set === void 0) return 0;
    const disposers = Array.from(set);
    this.scopeDisposers.delete(scope);
    let removed = 0;
    for (const dispose of disposers) {
      if (dispose()) removed += 1;
    }
    return removed;
  }
  /** Tear down every active hook and Cordis bridge across root and scoped agent contexts. */
  dispose() {
    this.disposed = true;
    const disposers = Array.from(this.allDisposers);
    this.allDisposers.clear();
    this.scopeDisposers.clear();
    for (const dispose of disposers) {
      dispose();
    }
  }
  /** Diagnostic snapshot of active gateway handlers, Cordis bindings, and tracked scopes. */
  inspect() {
    const perEvent = {};
    let totalHandlers = 0;
    for (const [event, count] of this.perEventCounts.entries()) {
      perEvent[event] = count;
      totalHandlers += count;
    }
    return {
      totalHandlers,
      cordisBindings: this.cordisBindingCount,
      perEvent,
      activeScopes: Array.from(this.scopeDisposers.keys())
    };
  }
  trackScopeDisposer(scope, dispose) {
    let set = this.scopeDisposers.get(scope);
    if (set === void 0) {
      set = /* @__PURE__ */ new Set();
      this.scopeDisposers.set(scope, set);
    }
    set.add(dispose);
  }
  untrackScopeDisposer(scope, dispose) {
    const set = this.scopeDisposers.get(scope);
    if (set === void 0) return;
    set.delete(dispose);
    if (set.size === 0) this.scopeDisposers.delete(scope);
  }
};

// src/platform/runtime.ts
var readyService = (id) => "lingshu.feature." + id;
var statusText = { ready: "已启用", disabled: "已关闭", blocked: "缺少依赖", failed: "启动失败", pending: "等待服务" };
var FeatureRuntime = class {
  constructor(host, config, defaults) {
    this.host = host;
    this.config = config;
    this.defaults = defaults;
  }
  children = /* @__PURE__ */ new Map();
  catalog = /* @__PURE__ */ new Map();
  order = [];
  active = (id) => this.catalog.get(id)?.status === "ready";
  list = () => {
    const unavailable = /* @__PURE__ */ new Set();
    const result = [];
    for (const id of this.order) {
      const item = this.catalog.get(id);
      if (!item) continue;
      const missing2 = item.requires.filter((dep) => unavailable.has(dep));
      if (["disabled", "failed", "blocked"].includes(item.status)) unavailable.add(item.id);
      if (item.status === "pending" && missing2.length) {
        unavailable.add(item.id);
        result.push({ ...item, requires: [...item.requires], status: "blocked", reason: "依赖未就绪 " + missing2.join("、") });
      } else result.push({ ...item, requires: [...item.requires] });
    }
    return result;
  };
  async dispatch(invocation) {
    const input = invocation.rawInput.trim();
    const id = input.split(/\s+/, 1)[0];
    if (!id || ["list", "features", "help"].includes(id)) {
      const lines = this.list().map((f) => [
        `- ${f.title} · ${statusText[f.status]} · ${f.command}` + (f.skill ? " · 技能 /" + f.skill : ""),
        f.reason ?? f.description
      ].join("  "));
      return { kind: "success", text: ["灵枢 · 功能目录", ...lines].join("\n") };
    }
    const item = this.list().find((f) => f.id === id);
    if (!item) return { kind: "error", text: "未找到此功能。使用 /lingshu list 查看目录。" };
    if (item.status !== "ready") return { kind: "error", text: item.title + " · " + (item.reason ?? statusText[item.status]) };
    const child = this.children.get(id);
    if (!child?.command) return { kind: "success", text: item.description };
    const signal = child.signal ? AbortSignal.any([invocation.signal, child.signal]) : invocation.signal;
    try {
      return await child.command({ ...invocation, signal, rawInput: input.slice(id.length).trimStart() });
    } catch (error) {
      if (!signal.aborted) this.host.logger.warn("Lingshu command failed: " + id, error);
      return { kind: "error", text: signal.aborted ? "操作已取消。" : "模块命令执行失败，请检查输入和宿主日志。" };
    }
  }
  async request(endpoint, payload, signal) {
    const [id, name2, ...extra] = endpoint.split("/");
    const child = this.children.get(id);
    const method = child?.methods.get(name2);
    if (extra.length || !method || !this.active(id)) throw new ModuleError("NOT_FOUND", "功能或方法不可用。");
    const scope = child?.signal ? AbortSignal.any([signal, child.signal]) : signal;
    scope.throwIfAborted();
    const value = await method(payload, scope);
    scope.throwIfAborted();
    return value;
  }
  assertIdle(id) {
    const reason = this.children.get(id)?.guard?.();
    if (reason) throw new ModuleError("IN_USE", reason);
  }
  /** Keep unrelated child scopes alive. A provider goes away only after its dependents. */
  async reconcile(plan, retry, rollback = false) {
    const desired = new Map(plan.filter((p) => p.enabled).map((p) => [p.feature.id, p.summary.digest]));
    for (const id of [...this.order].reverse()) {
      if (desired.has(id) && desired.get(id) === this.catalog.get(id)?.digest) continue;
      const child = this.children.get(id);
      if (child) {
        if (!rollback) this.assertIdle(id);
        this.children.delete(id);
        this.catalog.delete(id);
        await child.dispose();
      }
    }
    this.order = plan.map((p) => p.feature.id);
    for (const id of this.catalog.keys()) if (!this.order.includes(id)) this.catalog.delete(id);
    for (const { feature, summary, enabled } of plan) {
      const { id, requires = [] } = feature;
      const setStatus = (status, reason) => {
        const { skill, tool, ...base2 } = summary;
        this.catalog.set(id, {
          ...base2,
          enabled,
          status,
          command: "/lingshu " + id,
          ...reason ? { reason } : {},
          ...status === "ready" && skill ? { skill } : {},
          ...status === "ready" && tool ? { tool } : {}
        });
      };
      if (!enabled) {
        setStatus("disabled");
        continue;
      }
      const previous = this.children.get(id);
      if (previous && this.catalog.get(id)?.status === "failed" && retry === id) {
        this.children.delete(id);
        await previous.dispose();
      } else if (previous) continue;
      if (this.catalog.get(id)?.status === "failed" && retry !== id) continue;
      const blocked = requires.filter((dep) => !this.active(dep) && this.catalog.get(dep)?.status !== "pending");
      if (blocked.length) {
        setStatus("blocked", "需要先启用 " + blocked.join("、"));
        continue;
      }
      const dependencies = [.../* @__PURE__ */ new Set([...feature.inject ?? [], ...requires.map(readyService)])];
      const missing2 = dependencies.filter((service) => this.host.get(service) === void 0);
      setStatus("pending", missing2.length ? "等待 " + missing2.join("、") : void 0);
      await this.activate(feature, dependencies, setStatus);
    }
  }
  async activate(feature, dependencies, set) {
    const { id } = feature;
    const activation = { methods: /* @__PURE__ */ new Map(), dispose: async () => fiber.dispose() };
    const failed = (error) => set(
      "failed",
      error instanceof ModuleError ? error.message : "启动失败，请检查模块和宿主日志。"
    );
    const fiber = this.host.plugin({
      name: "lingshu-" + id,
      inject: dependencies,
      apply: async (ctx) => {
        const lifetime = new AbortController();
        activation.signal = lifetime.signal;
        const onDispose = (fn) => {
          ctx.effect(() => async () => {
            await fn();
          }, "lingshu: " + id);
        };
        const hooks = new DshHookGateway(ctx);
        onDispose(() => {
          lifetime.abort();
          hooks.dispose();
          activation.command = void 0;
          activation.guard = void 0;
          activation.methods.clear();
          if (this.children.get(id) === activation && this.active(id)) set("pending");
        });
        try {
          const input = this.config.featureOptions?.[id] ?? {};
          const options = feature.parseSettings ? feature.parseSettings(input) : input;
          await feature.setup({
            id,
            host: ctx,
            settings: Object.freeze({ ...this.defaults[id], ...options }),
            active: this.active,
            hooks,
            onDispose,
            signal: lifetime.signal,
            legacyOption: (key) => Object.hasOwn(this.config.legacy ?? {}, key) ? this.config.legacy?.[key] : void 0,
            beforeDisable(check) {
              activation.guard = check;
            },
            command(handler) {
              if (activation.command) throw new Error("Duplicate feature command: " + id);
              activation.command = handler;
            },
            rpc(method, handler) {
              if (!FEATURE_ID.test(method) || activation.methods.has(method)) throw new Error("Invalid or duplicate RPC: " + method);
              activation.methods.set(method, handler);
            }
          });
          ctx.provide(readyService(id), true);
          set("ready");
        } catch (error) {
          failed(error);
          throw error;
        }
      }
    });
    this.children.set(id, activation);
    try {
      await fiber;
    } catch (error) {
      this.children.delete(id);
      await fiber.dispose();
      failed(error);
      this.host.logger.warn("Failed to start Lingshu feature " + id, error);
    }
  }
};

// src/platform/contracts.ts
function defineFeature(definition) {
  return definition;
}

// src/platform/host.ts
var failure = (code, message) => ({ ok: false, error: { code, message, details: {} } });
async function startPlatform(host, entries, config = {}, defaults = {}) {
  const runtime = new FeatureRuntime(host, config, defaults);
  const manager = new ModuleManager(runtime, entries, config, ModuleStore.fromHost(host));
  host.effect(() => () => manager.close(), "lingshu: module manager");
  await manager.start();
  host.commands.register({
    name: "lingshu",
    description: "灵枢功能目录与模块命令",
    recordInput: false,
    input: { hint: "list | <功能 ID> [参数]" },
    handler: (invocation) => runtime.dispatch(invocation)
  });
  host.inject(["connection", "webServer"], (ctx) => {
    ctx.connection.rpc.handle(PLATFORM_CHANNEL, async (endpoint, payload, signal, peer) => {
      if (peer?.principal?.kind !== "owner") return failure("FORBIDDEN", "仅工作区所有者可访问灵枢。");
      const method = endpoint.replace(/^\/?(?:lingshu\/)?/, "");
      try {
        signal.throwIfAborted();
        const value = await manager.request(method, payload, signal);
        return { ok: true, value: value ?? null };
      } catch (err) {
        if (signal.aborted) return failure("ABORTED", "请求已取消。");
        if (err instanceof ModuleError) return failure(err.code, err.message);
        ctx.logger.warn("Lingshu RPC failed: " + method, err);
        return failure("FEATURE_ERROR", "功能请求失败，请检查宿主日志。");
      }
    });
  });
  const directory = Object.freeze({ list: runtime.list, active: runtime.active });
  host.provide("lingshu.platform", directory);
  return directory;
}

// src/index.ts
var name = "dsh-swarm";
var inject = ["commands"];
var Config = z4.looseObject({
  features: z4.record(z4.string(), z4.boolean()).optional(),
  featureOptions: z4.record(z4.string(), z4.record(z4.string(), z4.unknown())).optional()
});
async function apply(ctx, config = {}) {
  const { features, featureOptions, ...legacy } = config;
  await startPlatform(ctx, [], { features, featureOptions, legacy });
}
export {
  Config,
  FEATURE_ID,
  MAX_NATIVE_BYTES,
  MAX_PACKAGE_BYTES,
  PLATFORM_CHANNEL,
  RESERVED_IDS,
  apply,
  decodePackage,
  defineFeature,
  describePackage,
  fingerprint,
  inject,
  moduleId,
  name,
  orderFeatures,
  startPlatform
};
//# sourceMappingURL=index.js.map
