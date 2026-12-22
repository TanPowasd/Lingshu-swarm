// src/adapter/index.ts
import { brandString as brandString11 } from "@deepseek-ai/dsh-brand";

// src/kernel/types.ts
function moduleScopeId(moduleId) {
  return `module:${moduleId}`;
}
function sessionScopeId(sessionId) {
  return `session:${sessionId}`;
}
function workerScopeId(sessionId, memberName) {
  return `worker:${sessionId}:${memberName}`;
}
var HOOK_PHASE_ORDER = Object.freeze({
  guard: 0,
  policy: 10,
  bridge: 20,
  telemetry: 30
});
function createServiceToken(id) {
  const trimmed = id.trim();
  if (trimmed.length === 0) {
    throw new Error("ServiceToken id must be a non-empty string");
  }
  return Object.freeze({ id: trimmed });
}
var SwarmActionError = class _SwarmActionError extends Error {
  code;
  details;
  constructor(code, message, details) {
    super(message);
    this.name = "SwarmActionError";
    this.code = code;
    this.details = details;
  }
  toJSON() {
    return this.details !== void 0 ? { code: this.code, message: this.message, details: this.details } : { code: this.code, message: this.message };
  }
  static badRequest(message, details) {
    return new _SwarmActionError("BAD_REQUEST", message, details);
  }
  static forbidden(message, details) {
    return new _SwarmActionError("FORBIDDEN", message, details);
  }
  static notFound(message, details) {
    return new _SwarmActionError("NOT_FOUND", message, details);
  }
  static conflict(message, details) {
    return new _SwarmActionError("CONFLICT", message, details);
  }
  static unlandedChanges(message, details) {
    return new _SwarmActionError("UNLANDED_CHANGES", message, details);
  }
  static methodNotFound(message, details) {
    return new _SwarmActionError("METHOD_NOT_FOUND", message, details);
  }
  static internal(message, details) {
    return new _SwarmActionError("INTERNAL", message, details);
  }
};
function isSwarmActionError(err) {
  return err instanceof SwarmActionError;
}

// src/kernel/event-bus.ts
function compareOrdered(a, b) {
  const phaseDiff = HOOK_PHASE_ORDER[a.phase] - HOOK_PHASE_ORDER[b.phase];
  if (phaseDiff !== 0) return phaseDiff;
  const prioDiff = a.priority - b.priority;
  if (prioDiff !== 0) return prioDiff;
  return a.seq - b.seq;
}
function isPromiseLike(value) {
  return typeof value === "object" && value !== null && "then" in value && typeof value.then === "function";
}
var SwarmEventBus = class {
  listeners = /* @__PURE__ */ new Map();
  waterfalls = /* @__PURE__ */ new Map();
  scopeDisposers = /* @__PURE__ */ new Map();
  onError;
  nextSeq = 1;
  disposed = false;
  constructor(onError) {
    this.onError = onError ?? (() => {
    });
  }
  /** Subscribe to a strongly-typed swarm domain event with deterministic phase ordering. */
  on(event, listener, opts) {
    return this.addListener(event, listener, false, opts);
  }
  /** Subscribe once to a strongly-typed swarm domain event; auto-disposes before invocation. */
  once(event, listener, opts) {
    return this.addListener(event, listener, true, opts);
  }
  /** Synchronously emit a domain event in deterministic phase order (isolating listener errors). */
  emit(event, payload) {
    const key = String(event);
    const list = this.listeners.get(key);
    if (list === void 0 || list.length === 0) return;
    const snapshot = list.slice();
    for (const entry of snapshot) {
      if (entry.removed) continue;
      if (entry.once) {
        this.removeListener(key, entry);
      }
      try {
        const result = entry.invoke(payload);
        if (isPromiseLike(result)) {
          result.then(void 0, (err) => {
            this.onError(key, entry.label, err);
          });
        }
      } catch (err) {
        this.onError(key, entry.label, err);
      }
    }
  }
  /** Serially emit and await all listeners in deterministic phase order (isolating listener errors). */
  async emitAsync(event, payload) {
    const key = String(event);
    const list = this.listeners.get(key);
    if (list === void 0 || list.length === 0) return;
    const snapshot = list.slice();
    for (const entry of snapshot) {
      if (entry.removed) continue;
      if (entry.once) {
        this.removeListener(key, entry);
      }
      try {
        await entry.invoke(payload);
      } catch (err) {
        this.onError(key, entry.label, err);
      }
    }
  }
  /** Register a phase-ordered middleware handler on an internal swarm waterfall hook. */
  hook(name2, handler, opts) {
    if (this.disposed) return () => false;
    const key = String(name2);
    const record = {
      seq: this.nextSeq++,
      phase: opts?.phase ?? "bridge",
      priority: opts?.priority ?? 0,
      scope: opts?.scope,
      label: opts?.label ?? key,
      invoke: (input, next) => handler(
        input,
        next
      ),
      removed: false
    };
    let list = this.waterfalls.get(key);
    if (list === void 0) {
      list = [];
      this.waterfalls.set(key, list);
    }
    list.push(record);
    list.sort(compareOrdered);
    const dispose = () => {
      if (record.removed) return false;
      record.removed = true;
      const current = this.waterfalls.get(key);
      if (current !== void 0) {
        const idx = current.indexOf(record);
        if (idx >= 0) current.splice(idx, 1);
        if (current.length === 0) this.waterfalls.delete(key);
      }
      if (record.scope !== void 0) {
        this.untrackScopeDisposer(record.scope, dispose);
      }
      return true;
    };
    if (record.scope !== void 0) {
      this.trackScopeDisposer(record.scope, dispose);
    }
    return dispose;
  }
  /** Execute a phase-ordered internal waterfall chain ending at `fallback`. */
  async waterfall(name2, input, fallback) {
    const key = String(name2);
    const list = this.waterfalls.get(key);
    if (list === void 0 || list.length === 0) {
      return await fallback(input);
    }
    const snapshot = list.slice();
    const runAt = async (index, currentInput) => {
      let i = index;
      while (i < snapshot.length && snapshot[i].removed) {
        i += 1;
      }
      if (i >= snapshot.length) {
        return await fallback(currentInput);
      }
      const entry = snapshot[i];
      return await entry.invoke(
        currentInput,
        (overrideInput) => runAt(i + 1, overrideInput !== void 0 ? overrideInput : currentInput)
      );
    };
    return await runAt(0, input);
  }
  /** Dispose every event listener and waterfall hook associated with `scope`. */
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
  /** Dispose all listeners, waterfall hooks, and scope bindings. */
  dispose() {
    this.disposed = true;
    for (const list of this.listeners.values()) {
      for (const entry of list) entry.removed = true;
    }
    for (const list of this.waterfalls.values()) {
      for (const entry of list) entry.removed = true;
    }
    this.listeners.clear();
    this.waterfalls.clear();
    this.scopeDisposers.clear();
  }
  /** Diagnostic snapshot of active listeners, waterfall hooks, and scopes. */
  inspect() {
    const eventListeners = {};
    let totalListeners = 0;
    for (const [k, list] of this.listeners.entries()) {
      eventListeners[k] = list.length;
      totalListeners += list.length;
    }
    const waterfallHooks = {};
    let totalWaterfalls = 0;
    for (const [k, list] of this.waterfalls.entries()) {
      waterfallHooks[k] = list.length;
      totalWaterfalls += list.length;
    }
    return {
      eventListeners,
      waterfallHooks,
      totalListeners,
      totalWaterfalls,
      activeScopes: Array.from(this.scopeDisposers.keys())
    };
  }
  addListener(event, listener, once, opts) {
    if (this.disposed) return () => false;
    const key = String(event);
    const record = {
      seq: this.nextSeq++,
      phase: opts?.phase ?? "bridge",
      priority: opts?.priority ?? 0,
      scope: opts?.scope,
      label: opts?.label ?? key,
      once,
      invoke: (payload) => listener(payload),
      removed: false
    };
    let list = this.listeners.get(key);
    if (list === void 0) {
      list = [];
      this.listeners.set(key, list);
    }
    list.push(record);
    list.sort(compareOrdered);
    const dispose = () => {
      if (record.removed) return false;
      this.removeListener(key, record);
      if (record.scope !== void 0) {
        this.untrackScopeDisposer(record.scope, dispose);
      }
      return true;
    };
    if (record.scope !== void 0) {
      this.trackScopeDisposer(record.scope, dispose);
    }
    return dispose;
  }
  removeListener(key, record) {
    record.removed = true;
    const list = this.listeners.get(key);
    if (list === void 0) return;
    const idx = list.indexOf(record);
    if (idx >= 0) list.splice(idx, 1);
    if (list.length === 0) this.listeners.delete(key);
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

// src/kernel/hook-gateway.ts
function compareEntries(a, b) {
  const phaseDiff = HOOK_PHASE_ORDER[a.phase] - HOOK_PHASE_ORDER[b.phase];
  if (phaseDiff !== 0) return phaseDiff;
  const prioDiff = a.priority - b.priority;
  if (prioDiff !== 0) return prioDiff;
  return a.seq - b.seq;
}
function isPromiseLike2(value) {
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
    if (isPromiseLike2(res)) {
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
    const label = opts?.label ?? `${phase}:${event}`;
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
      label,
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

// src/kernel/action-registry.ts
function normalizeBindings(bindings) {
  const rawRpc = bindings?.rpc;
  const rpc = rawRpc === void 0 ? [] : Array.isArray(rawRpc) ? [...rawRpc] : [rawRpc];
  return Object.freeze({
    rpc: Object.freeze(rpc),
    tool: bindings?.tool,
    command: bindings?.command
  });
}
function isAuthorized(auth, caller) {
  switch (auth) {
    case "public":
      return true;
    case "owner":
      return caller.source === "internal" || caller.isOwner === true;
    case "coordinator":
      return caller.source === "internal" || caller.isOwner === true || caller.isCoordinator === true;
    case "internal":
      return caller.source === "internal";
  }
}
function formatErrorMessage(err) {
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message;
  }
  return typeof err === "string" && err.trim().length > 0 ? err : "Unexpected action error";
}
var ActionRegistry = class {
  byName = /* @__PURE__ */ new Map();
  byRpc = /* @__PURE__ */ new Map();
  byTool = /* @__PURE__ */ new Map();
  byCommand = /* @__PURE__ */ new Map();
  scopeDisposers = /* @__PURE__ */ new Map();
  disposed = false;
  /**
   * Register one domain action and optionally bind it to RPC method(s), a tool name,
   * and/or a slash command name. Rejects duplicate action names or surface collisions.
   */
  define(def, opts) {
    if (this.disposed) {
      throw new Error(`Cannot define action "${def.name}" on a disposed ActionRegistry`);
    }
    const name2 = def.name.trim();
    if (name2.length === 0) {
      throw new Error("Action name must be a non-empty string");
    }
    if (this.byName.has(name2)) {
      throw new Error(`Duplicate action name "${name2}"`);
    }
    const bindings = normalizeBindings(def.bindings);
    for (const method of bindings.rpc) {
      if (this.byRpc.has(method)) {
        throw new Error(`Duplicate RPC binding "${method}" for action "${name2}"`);
      }
    }
    if (bindings.tool !== void 0 && this.byTool.has(bindings.tool)) {
      throw new Error(`Duplicate tool binding "${bindings.tool}" for action "${name2}"`);
    }
    if (bindings.command !== void 0 && this.byCommand.has(bindings.command)) {
      throw new Error(`Duplicate command binding "${bindings.command}" for action "${name2}"`);
    }
    const descriptor = Object.freeze({
      name: name2,
      description: def.description,
      auth: def.auth,
      bindings,
      scope: opts?.scope
    });
    const execute = async (rawInput, caller) => {
      let parsedInput;
      if (def.inputSchema !== void 0) {
        const parsed = def.inputSchema.safeParse(rawInput);
        if (!parsed.success) {
          const summary = parsed.error.issues.map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`).join("; ");
          throw SwarmActionError.badRequest(`Invalid input for "${name2}": ${summary}`, {
            action: name2,
            issues: parsed.error.issues
          });
        }
        parsedInput = parsed.data;
      } else {
        parsedInput = rawInput;
      }
      return await def.handler(parsedInput, caller);
    };
    const entry = {
      descriptor,
      execute,
      removed: false
    };
    this.byName.set(name2, entry);
    for (const method of bindings.rpc) {
      this.byRpc.set(method, entry);
    }
    if (bindings.tool !== void 0) {
      this.byTool.set(bindings.tool, entry);
    }
    if (bindings.command !== void 0) {
      this.byCommand.set(bindings.command, entry);
    }
    const dispose = () => {
      if (entry.removed) return false;
      entry.removed = true;
      this.byName.delete(name2);
      for (const method of bindings.rpc) {
        if (this.byRpc.get(method) === entry) this.byRpc.delete(method);
      }
      if (bindings.tool !== void 0 && this.byTool.get(bindings.tool) === entry) {
        this.byTool.delete(bindings.tool);
      }
      if (bindings.command !== void 0 && this.byCommand.get(bindings.command) === entry) {
        this.byCommand.delete(bindings.command);
      }
      if (opts?.scope !== void 0) {
        this.untrackScopeDisposer(opts.scope, dispose);
      }
      return true;
    };
    if (opts?.scope !== void 0) {
      this.trackScopeDisposer(opts.scope, dispose);
    }
    return dispose;
  }
  /** Invoke a registered action by canonical name and return a structured result envelope. */
  async invoke(name2, rawInput, caller) {
    const entry = this.byName.get(name2);
    if (entry === void 0 || entry.removed) {
      return {
        ok: false,
        error: {
          code: "METHOD_NOT_FOUND",
          message: `Unknown action "${name2}"`
        }
      };
    }
    return await this.runEntry(entry, rawInput, caller);
  }
  /** Invoke a registered action by canonical name, throwing `SwarmActionError` on failure. */
  async invokeOrThrow(name2, rawInput, caller) {
    const result = await this.invoke(name2, rawInput, caller);
    if (result.ok) return result.value;
    throw new SwarmActionError(result.error.code, result.error.message, result.error.details);
  }
  /** Invoke an action bound to a `/dsh-swarm` RPC method with full typed reply inference. */
  async invokeRpc(method, rawPayload, caller) {
    const entry = this.byRpc.get(method);
    if (entry === void 0 || entry.removed) {
      return {
        ok: false,
        error: {
          code: "METHOD_NOT_FOUND",
          message: `Unknown RPC method "${method}"`
        }
      };
    }
    return await this.runEntry(entry, rawPayload, {
      ...caller,
      source: "rpc"
    });
  }
  findByName(name2) {
    return this.byName.get(name2)?.descriptor;
  }
  findByRpc(method) {
    return this.byRpc.get(method)?.descriptor;
  }
  findByTool(toolName) {
    return this.byTool.get(toolName)?.descriptor;
  }
  findByCommand(commandName) {
    return this.byCommand.get(commandName)?.descriptor;
  }
  list() {
    return Array.from(this.byName.values(), (e) => e.descriptor);
  }
  listRpcMethods() {
    return Array.from(this.byRpc.keys());
  }
  /** Dispose all actions registered under `scope`. */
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
  /** Dispose every action binding. */
  dispose() {
    this.disposed = true;
    for (const entry of this.byName.values()) {
      entry.removed = true;
    }
    this.byName.clear();
    this.byRpc.clear();
    this.byTool.clear();
    this.byCommand.clear();
    this.scopeDisposers.clear();
  }
  async runEntry(entry, rawInput, caller) {
    if (!isAuthorized(entry.descriptor.auth, caller)) {
      return {
        ok: false,
        error: {
          code: "FORBIDDEN",
          message: `Action "${entry.descriptor.name}" requires "${entry.descriptor.auth}" authorization`
        }
      };
    }
    try {
      const value = await entry.execute(rawInput, caller);
      return { ok: true, value };
    } catch (err) {
      if (isSwarmActionError(err)) {
        return { ok: false, error: err.toJSON() };
      }
      return {
        ok: false,
        error: {
          code: "INTERNAL",
          message: formatErrorMessage(err)
        }
      };
    }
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

// src/kernel/kernel.ts
function resolveModuleBootOrder(modules) {
  const byId = /* @__PURE__ */ new Map();
  const indexById = /* @__PURE__ */ new Map();
  for (let i = 0; i < modules.length; i += 1) {
    byId.set(modules[i].id, modules[i]);
    indexById.set(modules[i].id, i);
  }
  const inDegree = /* @__PURE__ */ new Map();
  const dependents = /* @__PURE__ */ new Map();
  for (const mod of modules) {
    const deps = mod.dependsOn ?? [];
    const uniqueDeps = /* @__PURE__ */ new Set();
    for (const depId of deps) {
      if (depId === mod.id) {
        throw new Error(`SwarmModule "${mod.id}" cannot depend on itself`);
      }
      if (!byId.has(depId)) {
        throw new Error(`SwarmModule "${mod.id}" depends on unknown module "${depId}"`);
      }
      uniqueDeps.add(depId);
    }
    inDegree.set(mod.id, uniqueDeps.size);
    for (const depId of uniqueDeps) {
      let list = dependents.get(depId);
      if (list === void 0) {
        list = [];
        dependents.set(depId, list);
      }
      list.push(mod.id);
    }
  }
  const ready = [];
  for (const mod of modules) {
    if ((inDegree.get(mod.id) ?? 0) === 0) {
      ready.push(mod.id);
    }
  }
  const ordered = [];
  while (ready.length > 0) {
    ready.sort((a, b) => (indexById.get(a) ?? 0) - (indexById.get(b) ?? 0));
    const id = ready.shift();
    ordered.push(byId.get(id));
    for (const nextId of dependents.get(id) ?? []) {
      const nextDeg = (inDegree.get(nextId) ?? 1) - 1;
      inDegree.set(nextId, nextDeg);
      if (nextDeg === 0) {
        ready.push(nextId);
      }
    }
  }
  if (ordered.length !== modules.length) {
    const cycleMembers = modules.filter((m) => (inDegree.get(m.id) ?? 0) > 0).map((m) => m.id);
    throw new Error(`Circular dependency detected among SwarmModules: ${cycleMembers.join(" -> ")}`);
  }
  return ordered;
}
var SwarmKernel = class {
  ctx;
  events;
  hooks;
  actions;
  configGetter;
  onError;
  modules = [];
  moduleIds = /* @__PURE__ */ new Set();
  bootedModules = [];
  services = /* @__PURE__ */ new Map();
  servicesByModule = /* @__PURE__ */ new Map();
  scopeCleanups = /* @__PURE__ */ new Map();
  isBooted = false;
  isDisposed = false;
  constructor(options) {
    this.ctx = options.ctx;
    this.configGetter = options.getConfig;
    this.onError = options.onError ?? (() => {
    });
    this.events = new SwarmEventBus((eventName, label, err) => {
      this.onError(`event:${eventName}:${label}`, err);
    });
    this.hooks = new DshHookGateway(options.ctx, (event, label, err) => {
      this.onError(`hook:${event}:${label}`, err);
    });
    this.actions = new ActionRegistry();
  }
  get booted() {
    return this.isBooted;
  }
  get disposed() {
    return this.isDisposed;
  }
  getConfig() {
    return this.configGetter();
  }
  /** Register a `SwarmModule` prior to `boot()`. */
  use(mod) {
    if (this.isDisposed) {
      throw new Error(`Cannot register module "${mod.id}" on a disposed SwarmKernel`);
    }
    if (this.isBooted) {
      throw new Error(`Cannot register module "${mod.id}" after SwarmKernel.boot()`);
    }
    const id = mod.id.trim();
    if (id.length === 0) {
      throw new Error("SwarmModule id must be a non-empty string");
    }
    if (this.moduleIds.has(id)) {
      throw new Error(`Duplicate SwarmModule id "${id}"`);
    }
    this.moduleIds.add(id);
    this.modules.push(mod);
    return this;
  }
  /** Publish a strongly-typed service instance under `token`. */
  provide(token, instance) {
    if (this.isDisposed) {
      throw new Error(`Cannot provide service "${token.id}" on a disposed SwarmKernel`);
    }
    if (this.services.has(token.id)) {
      throw new Error(`ServiceToken "${token.id}" is already provided`);
    }
    this.services.set(token.id, instance);
    return this;
  }
  get(token) {
    return this.services.get(token.id);
  }
  require(token) {
    if (!this.services.has(token.id)) {
      throw new Error(`Required ServiceToken "${token.id}" is not registered in SwarmKernel`);
    }
    return this.services.get(token.id);
  }
  has(token) {
    return this.services.has(token.id);
  }
  /** Register a LIFO cleanup callback attached to `scope`. */
  registerCleanup(scope, cleanup) {
    if (this.isDisposed) return () => false;
    let list = this.scopeCleanups.get(scope);
    if (list === void 0) {
      list = [];
      this.scopeCleanups.set(scope, list);
    }
    const entry = { fn: cleanup, removed: false };
    list.push(entry);
    return () => {
      if (entry.removed) return false;
      entry.removed = true;
      const current = this.scopeCleanups.get(scope);
      if (current !== void 0) {
        const idx = current.indexOf(entry);
        if (idx >= 0) current.splice(idx, 1);
        if (current.length === 0) this.scopeCleanups.delete(scope);
      }
      return true;
    };
  }
  /**
   * Deterministically dispose all resources bound to `scope`:
   * 1. Custom cleanups in LIFO order
   * 2. Scoped actions in `ActionRegistry`
   * 3. Scoped DSH Cordis hooks in `DshHookGateway`
   * 4. Scoped event listeners / waterfalls in `SwarmEventBus`
   * 5. Emit `'scope:disposed'` notification (unless kernel itself is disposed)
   */
  async disposeScope(scope) {
    const cleanups = this.scopeCleanups.get(scope);
    this.scopeCleanups.delete(scope);
    if (cleanups !== void 0) {
      for (let i = cleanups.length - 1; i >= 0; i -= 1) {
        const entry = cleanups[i];
        if (entry.removed) continue;
        entry.removed = true;
        try {
          await entry.fn();
        } catch (err) {
          this.onError(`scope:cleanup:${scope}`, err);
        }
      }
    }
    this.actions.disposeScope(scope);
    this.hooks.disposeScope(scope);
    this.events.disposeScope(scope);
    if (!this.isDisposed) {
      this.events.emit("scope:disposed", { scope, ts: Date.now() });
    }
  }
  /**
   * Topologically sort and initialize all registered `SwarmModule`s.
   * Rolls back any partially initialized modules, services, and scoped resources if setup throws.
   */
  async boot() {
    if (this.isDisposed) {
      throw new Error("Cannot boot a disposed SwarmKernel");
    }
    if (this.isBooted) return;
    const ordered = resolveModuleBootOrder(this.modules);
    for (const mod of ordered) {
      const kctx = this.createModuleContext(mod.id);
      try {
        await mod.setup(kctx);
        this.bootedModules.push(mod);
      } catch (err) {
        await this.rollbackPartialBoot(mod);
        throw err;
      }
    }
    this.isBooted = true;
  }
  /** Deterministically tear down modules in reverse boot order plus all scopes and primitives. */
  async dispose() {
    if (this.isDisposed) return;
    this.isDisposed = true;
    while (this.bootedModules.length > 0) {
      const mod = this.bootedModules.pop();
      await this.teardownModule(mod);
    }
    const remainingScopes = Array.from(this.scopeCleanups.keys());
    for (const scope of remainingScopes) {
      await this.disposeScope(scope);
    }
    this.actions.dispose();
    this.hooks.dispose();
    this.events.dispose();
    this.services.clear();
    this.servicesByModule.clear();
    this.isBooted = false;
  }
  /** Diagnostic snapshot of kernel state, module order, services, scopes, and primitives. */
  inspect() {
    const scopeSet = new Set(this.scopeCleanups.keys());
    const eventInfo = this.events.inspect();
    const hookInfo = this.hooks.inspect();
    for (const s of eventInfo.activeScopes) scopeSet.add(s);
    for (const s of hookInfo.activeScopes) scopeSet.add(s);
    return {
      booted: this.isBooted,
      disposed: this.isDisposed,
      registeredModules: this.modules.map((m) => m.id),
      bootOrder: this.bootedModules.map((m) => m.id),
      services: Array.from(this.services.keys()),
      activeScopes: Array.from(scopeSet),
      actionCount: this.actions.list().length,
      events: eventInfo,
      hooks: hookInfo
    };
  }
  createModuleContext(moduleId) {
    const scope = moduleScopeId(moduleId);
    return {
      ctx: this.ctx,
      moduleId,
      scope,
      events: this.events,
      hooks: this.hooks,
      actions: this.actions,
      getConfig: () => this.getConfig(),
      provide: (token, instance) => {
        this.provide(token, instance);
        let list = this.servicesByModule.get(moduleId);
        if (list === void 0) {
          list = [];
          this.servicesByModule.set(moduleId, list);
        }
        list.push(token.id);
      },
      get: (token) => this.get(token),
      require: (token) => this.require(token),
      has: (token) => this.has(token),
      registerCleanup: (targetScope, cleanup) => this.registerCleanup(targetScope, cleanup),
      onDispose: (cleanup) => this.registerCleanup(scope, cleanup),
      disposeScope: (targetScope) => this.disposeScope(targetScope)
    };
  }
  async rollbackPartialBoot(failedModule) {
    await this.teardownModuleScopeAndServices(failedModule.id);
    while (this.bootedModules.length > 0) {
      const mod = this.bootedModules.pop();
      await this.teardownModule(mod);
    }
  }
  async teardownModule(mod) {
    if (mod.dispose !== void 0) {
      try {
        await mod.dispose();
      } catch (err) {
        this.onError(`module:dispose:${mod.id}`, err);
      }
    }
    await this.teardownModuleScopeAndServices(mod.id);
  }
  async teardownModuleScopeAndServices(moduleId) {
    await this.disposeScope(moduleScopeId(moduleId));
    const provided = this.servicesByModule.get(moduleId);
    if (provided !== void 0) {
      for (const tokenId of provided) {
        this.services.delete(tokenId);
      }
      this.servicesByModule.delete(moduleId);
    }
  }
};

// src/modules/auto-dispatch/index.ts
import { brandString as brandString3 } from "@deepseek-ai/dsh-brand";

// src/protocol/types.ts
import { z } from "zod";
var PLUGIN_NAME = "dsh-swarm";
var RPC_CHANNEL = "/dsh-swarm";
var ARTIFACT_ROUTE = "/api/dsh-swarm/artifact";
var TELEMETRY_SSE_ROUTE = "/api/dsh-swarm/events";
var PROJECTION_KEY = "dshSwarm";
var SUMMARY_PROJECTION_KEY = "dshSwarmSummary";
var BOARD_RECORD_TYPE = "plugin:dsh-swarm/board";
var ROSTER_RECORD_TYPE = "plugin:dsh-swarm/roster";
var DELTA_RECORD_TYPE = "plugin:dsh-swarm/delta";
var DISPATCH_MESSAGE_SOURCE_KIND = "dsh-swarm-dispatch";
var DEFAULT_CHANNEL = "main";
var BOARD_WIRE_LIMIT = 60;
var AUTO_BOOST_FAILURE_THRESHOLD = 2;
var DEFAULT_APPROVAL_TIMEOUT_MS = 6e4;
var DEFAULT_TELEMETRY_THROTTLE_MS = 500;
var DEFAULT_WORKER_SOFT_HEARTBEAT_STEPS = 20;
var DEFAULT_MAX_WORKER_STEPS = 25;
var DEFAULT_WORKER_SILENCE_TIMEOUT_MS = 18e4;
var DEFAULT_OSCILLATION_FAILURE_THRESHOLD = 3;
var DEFAULT_BUDGET_WARN_RATIO = 0.8;
var DEFAULT_CIRCUIT_BREAKER_THRESHOLD = 3;
var DEFAULT_CIRCUIT_BREAKER_COOLDOWN_MS = 6e4;
var DEFAULT_WSL_DISTRO = "Ubuntu-24.04";
var DEFAULT_MIN_FREE_MEM_MB = 1536;
var MEMBER_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,23}$/;
var RESERVED_MEMBER_NAMES = /* @__PURE__ */ new Set([
  "all",
  "coordinator",
  "human",
  "watchdog"
]);
var COMPETING_WORKER_DENY_TOOLS = [
  "ask_user_question",
  "create_goal",
  "update_goal",
  "get_goal",
  "subagent",
  "subagent_fork",
  "list_subagent_models",
  "send_message",
  "list_agents",
  "wait_agent",
  "interrupt_agent",
  "workflow",
  "team_task_create",
  "team_task_list",
  "team_task_get",
  "team_task_update",
  "notebook_recall"
];
var READONLY_ROLE_DENY_TOOLS = [
  "write",
  "edit",
  "apply_patch",
  "str_replace_editor"
];
var COORDINATOR_ACTIVE_DENY_TOOLS = [
  "create_goal",
  "update_goal",
  "get_goal",
  "subagent",
  "subagent_fork",
  "list_subagent_models",
  "send_message",
  "list_agents",
  "wait_agent",
  "interrupt_agent",
  "workflow",
  "team_task_create",
  "team_task_list",
  "team_task_get",
  "team_task_update"
];
var handoffModeSchema = z.enum(["swarm", "boost", "teamwork", "fast"]);
var handoffStatusSchema = z.enum(["idle", "active", "paused", "done", "cancelled"]);
var memberRoleSchema = z.enum(["coordinator", "worker", "verifier", "critic"]);
var workerRoleSchema = z.enum(["worker", "verifier", "critic"]);
var memberStateSchema = z.enum(["working", "waiting", "stopped", "killed"]);
var modelTierSchema = z.enum(["default", "boost"]);
var routingTierSchema = z.enum(["worker", "coordinator", "boost"]);
var workerContextModeSchema = z.enum(["diff", "fork", "fresh"]);
var workspaceModeSchema = z.enum(["tree", "inherit"]);
var wakeModeSchema = z.enum(["mentions", "all"]);
var taskStatusSchema = z.enum(["pending", "in_progress", "verifying", "done", "blocked"]);
var boardTagSchema = z.enum(["note", "done", "checkpoint", "blocked", "stall", "claim", "decision"]);
var approvalDecisionSchema = z.enum(["allow", "deny"]);
var shadowVerifyPhaseSchema = z.enum(["idle", "applying", "verifying", "passed", "failed"]);
var awaitingHumanKindSchema = z.enum(["question", "approval"]);
var agentEnvSchema = z.enum(["host", "wsl"]);
var externalAgentKindSchema = z.enum(["dsh", "claude", "codex", "gemini", "opencode", "acp"]);
var modelRouteSchema = z.object({
  provider: z.string().min(1),
  model: z.string().min(1),
  reasoningEffort: z.string().min(1).optional()
});
var rollbackEntrySchema = z.object({
  landId: z.string().min(1),
  member: z.string().min(1),
  landedAt: z.number().nonnegative(),
  files: z.array(z.string()),
  rolledBack: z.boolean().optional(),
  rolledBackAt: z.number().nonnegative().optional()
});
var awaitingHumanSchema = z.object({
  kind: awaitingHumanKindSchema,
  id: z.string().min(1).optional(),
  member: z.string().min(1).optional(),
  summary: z.string(),
  expiresAt: z.string().optional(),
  expiresAtMs: z.number().int().nonnegative().optional()
});
var tokenTotalsSchema = z.object({
  input: z.number().int().nonnegative(),
  cachedInput: z.number().int().nonnegative(),
  output: z.number().int().nonnegative(),
  reasoning: z.number().int().nonnegative(),
  estimatedCostUsd: z.number().nonnegative()
});
var EMPTY_TOKEN_TOTALS = Object.freeze({
  input: 0,
  cachedInput: 0,
  output: 0,
  reasoning: 0,
  estimatedCostUsd: 0
});
var workerTokenUsageSchema = z.object({
  input: z.number().int().nonnegative(),
  cachedInput: z.number().int().nonnegative(),
  output: z.number().int().nonnegative(),
  reasoning: z.number().int().nonnegative()
});
var liveWorkerActionSchema = z.object({
  tool: z.string().min(1),
  targetSummary: z.string(),
  startedAt: z.number().nonnegative(),
  finishedAt: z.number().nonnegative().optional(),
  ok: z.boolean().optional()
});
var liveWorkerPhaseSchema = z.enum(["idle", "thinking", "tool", "streaming"]);
var liveWorkerTelemetrySchema = z.object({
  member: z.string().min(1),
  phase: liveWorkerPhaseSchema.optional(),
  currentTool: z.string().nullable(),
  targetSummary: z.string().nullable(),
  step: z.number().int().nonnegative(),
  turnStartedAt: z.number().nonnegative().nullable(),
  lastActivityAt: z.number().nonnegative(),
  recentActions: z.array(liveWorkerActionSchema),
  tokens: workerTokenUsageSchema,
  oscillationCount: z.number().int().nonnegative()
});
var shadowVerifyStatusSchema = z.object({
  member: z.string().min(1),
  phase: shadowVerifyPhaseSchema,
  command: z.string().optional(),
  startedAt: z.number().nonnegative().optional(),
  finishedAt: z.number().nonnegative().optional(),
  summary: z.string().optional(),
  tailLines: z.array(z.string()).optional(),
  landId: z.string().optional()
});
var planTaskSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  owner: z.string().optional(),
  blockedBy: z.array(z.string()).optional(),
  ownedPaths: z.array(z.string()).optional(),
  acceptance: z.string().optional(),
  status: taskStatusSchema,
  attempts: z.number().int().nonnegative(),
  boosted: z.boolean().optional(),
  updatedAt: z.number().optional()
});
var rosterMemberSchema = z.object({
  name: z.string().min(1),
  role: memberRoleSchema,
  state: memberStateSchema,
  sessionId: z.string().min(1).optional(),
  spawnedBy: z.string().min(1),
  forkedFrom: z.string().min(1).optional(),
  workspaceMode: workspaceModeSchema,
  workspacePath: z.string(),
  baseSha: z.string().optional(),
  ownedPaths: z.array(z.string()).optional(),
  tier: modelTierSchema,
  model: modelRouteSchema.optional(),
  boostEffective: z.boolean().optional(),
  agentRuntime: z.string().min(1).max(64).optional(),
  agentEnv: agentEnvSchema.optional(),
  externalSessionId: z.string().min(1).optional(),
  routeProvider: z.string().min(1).optional(),
  routeModel: z.string().min(1).optional(),
  stickyRouteKey: z.string().min(1).optional(),
  contextMode: workerContextModeSchema.optional(),
  wakeMode: wakeModeSchema.optional(),
  waitSince: z.number().int().nonnegative().optional(),
  lastPostedSeq: z.number().int().nonnegative().optional(),
  landed: z.boolean().optional(),
  lastLandId: z.string().min(1).optional(),
  landHistory: z.array(rollbackEntrySchema).optional(),
  killReason: z.string().optional(),
  updatedAt: z.number()
});
var authorRoleSchema = z.enum(["coordinator", "worker", "verifier", "critic", "human", "system"]);
var boardRecordSchema = z.object({
  v: z.literal(1),
  handoffId: z.string().min(1),
  seq: z.number().int().positive(),
  author: z.string().min(1),
  authorRole: authorRoleSchema,
  text: z.string(),
  mentions: z.array(z.string()),
  tag: boardTagSchema,
  screenshots: z.array(z.string()),
  channel: z.string().min(1),
  meta: z.record(z.string(), z.unknown()).optional(),
  ts: z.number()
});
var swarmMetricsSchema = z.object({
  turnsUsed: z.number().int().nonnegative(),
  boostEscalations: z.number().int().nonnegative(),
  failovers: z.number().int().nonnegative(),
  stallNudges: z.number().int().nonnegative(),
  tokenUsage: tokenTotalsSchema.optional(),
  cacheHitRate: z.number().min(0).max(1).optional(),
  boostShare: z.number().min(0).max(1).optional(),
  budgetPct: z.number().nonnegative().optional()
});
var swarmMetricsDeltaSchema = z.object({
  turnsUsed: z.number().int().optional(),
  boostEscalations: z.number().int().optional(),
  failovers: z.number().int().optional(),
  stallNudges: z.number().int().optional()
});
var rosterSnapshotRecordSchema = z.object({
  v: z.literal(1),
  handoffId: z.string().min(1),
  status: handoffStatusSchema,
  mode: handoffModeSchema,
  title: z.string(),
  objective: z.string(),
  members: z.array(rosterMemberSchema),
  plan: z.array(planTaskSchema),
  metrics: swarmMetricsSchema,
  landHistory: z.array(rollbackEntrySchema).optional(),
  awaitingHuman: awaitingHumanSchema.nullable().optional(),
  updatedAt: z.number()
});
var rosterMemberPatchSchema = z.object({
  state: memberStateSchema.optional(),
  tier: modelTierSchema.optional(),
  model: modelRouteSchema.optional(),
  boostEffective: z.boolean().optional(),
  agentRuntime: z.string().min(1).max(64).optional(),
  agentEnv: agentEnvSchema.optional(),
  externalSessionId: z.string().min(1).optional(),
  routeProvider: z.string().min(1).optional(),
  routeModel: z.string().min(1).optional(),
  /** Empty string `''` clears `stickyRouteKey` in `applyMemberPatchFields`. */
  stickyRouteKey: z.string().optional(),
  contextMode: workerContextModeSchema.optional(),
  wakeMode: wakeModeSchema.optional(),
  waitSince: z.number().int().nonnegative().optional(),
  lastPostedSeq: z.number().int().nonnegative().optional(),
  landed: z.boolean().optional(),
  lastLandId: z.string().min(1).optional(),
  killReason: z.string().optional(),
  ownedPaths: z.array(z.string()).optional(),
  workspaceMode: workspaceModeSchema.optional(),
  workspacePath: z.string().optional(),
  baseSha: z.string().optional()
});
var swarmDeltaRecordSchema = z.discriminatedUnion("op", [
  z.object({
    v: z.literal(1),
    handoffId: z.string().min(1),
    op: z.literal("status"),
    status: handoffStatusSchema,
    mode: handoffModeSchema.optional(),
    title: z.string().optional(),
    objective: z.string().optional(),
    ts: z.number()
  }),
  z.object({
    v: z.literal(1),
    handoffId: z.string().min(1),
    op: z.literal("member_upsert"),
    member: rosterMemberSchema,
    metricsDelta: swarmMetricsDeltaSchema.optional(),
    ts: z.number()
  }),
  z.object({
    v: z.literal(1),
    handoffId: z.string().min(1),
    op: z.literal("member_patch"),
    name: z.string().min(1),
    patch: rosterMemberPatchSchema,
    metricsDelta: swarmMetricsDeltaSchema.optional(),
    ts: z.number()
  }),
  z.object({
    v: z.literal(1),
    handoffId: z.string().min(1),
    op: z.literal("plan_upsert"),
    items: z.array(planTaskSchema),
    replaceAll: z.boolean().optional(),
    ts: z.number()
  }),
  z.object({
    v: z.literal(1),
    handoffId: z.string().min(1),
    op: z.literal("land_record"),
    entry: rollbackEntrySchema,
    ts: z.number()
  }),
  z.object({
    v: z.literal(1),
    handoffId: z.string().min(1),
    op: z.literal("land_rollback"),
    landId: z.string().min(1),
    member: z.string().min(1).optional(),
    ts: z.number()
  }),
  z.object({
    v: z.literal(1),
    handoffId: z.string().min(1),
    op: z.literal("metrics_sync"),
    metricsDelta: swarmMetricsDeltaSchema.optional(),
    tokenUsage: tokenTotalsSchema.optional(),
    cacheHitRate: z.number().min(0).max(1).optional(),
    boostShare: z.number().min(0).max(1).optional(),
    budgetPct: z.number().nonnegative().optional(),
    ts: z.number()
  }),
  z.object({
    v: z.literal(1),
    handoffId: z.string().min(1),
    op: z.literal("awaiting_human"),
    awaitingHuman: awaitingHumanSchema.nullable(),
    ts: z.number()
  })
]);
var swarmSummaryViewSchema = z.object({
  handoffId: z.string().min(1),
  status: handoffStatusSchema,
  mode: handoffModeSchema,
  title: z.string(),
  activeCount: z.number().int().nonnegative(),
  waitingCount: z.number().int().nonnegative(),
  blockedCount: z.number().int().nonnegative(),
  unlandedCount: z.number().int().nonnegative(),
  doneTasks: z.number().int().nonnegative(),
  totalTasks: z.number().int().nonnegative(),
  awaitingHuman: awaitingHumanSchema.nullable(),
  tokenTotals: tokenTotalsSchema,
  budgetPct: z.number().nonnegative(),
  updatedAt: z.number()
});
var swarmStateViewSchema = z.object({
  handoffId: z.string().min(1),
  status: handoffStatusSchema,
  mode: handoffModeSchema,
  title: z.string(),
  objective: z.string(),
  members: z.array(rosterMemberSchema),
  plan: z.array(planTaskSchema),
  boardHeadSeq: z.number().int().nonnegative(),
  truncatedBeforeSeq: z.number().int().nonnegative(),
  board: z.array(boardRecordSchema),
  metrics: swarmMetricsSchema,
  landHistory: z.array(rollbackEntrySchema).optional(),
  awaitingHuman: awaitingHumanSchema.nullable().optional(),
  updatedAt: z.number()
});

// src/protocol/runtime.ts
import { z as z2 } from "zod";
var circuitBreakerStateSchema = z2.enum(["closed", "open", "half_open"]);
var defaultAgentEnvSchema = z2.enum(["auto", "wsl", "host"]);
var DEFAULT_AUTO_DISPATCH_THRESHOLD = 60;
var DEFAULT_AUTO_ESCALATION_CONTEXT_TOKENS = 6e4;
var DEFAULT_AUTO_ESCALATION_TEST_FAILURES = 2;
var autoDispatchModeSchema = z2.enum(["off", "suggest", "auto"]);
var autoDispatchVerdictSchema = z2.enum(["single", "suggest_swarm", "auto_swarm"]);
var autoDispatchDecisionSchema = z2.object({
  score: z2.number().min(0).max(100),
  threshold: z2.number().min(0).max(100),
  verdict: autoDispatchVerdictSchema,
  shouldUseSwarm: z2.boolean(),
  reasons: z2.array(z2.string()),
  recommendedMode: handoffModeSchema,
  recommendedWorkers: z2.number().int().min(1).max(16),
  savingsHint: z2.string(),
  forced: z2.boolean().optional(),
  downgradedFromHandoff: z2.boolean().optional(),
  evaluatedAt: z2.number().nonnegative(),
  elapsedMs: z2.number().nonnegative()
});
var autoEscalationTriggerSchema = z2.enum(["context_bloat", "test_oscillation"]);
var autoEscalationSignalSchema = z2.object({
  sessionId: z2.string().min(1),
  trigger: autoEscalationTriggerSchema,
  reason: z2.string().min(1),
  contextTokens: z2.number().int().nonnegative().optional(),
  consecutiveTestFailures: z2.number().int().nonnegative().optional(),
  failingCommand: z2.string().optional(),
  recommendedMode: handoffModeSchema,
  recommendedWorkers: z2.number().int().min(1).max(16),
  suggestedCommand: z2.string().min(1),
  triggeredAt: z2.number().nonnegative()
});
var autoDispatchConfigSummarySchema = z2.object({
  mode: autoDispatchModeSchema,
  threshold: z2.number().int().min(0).max(100),
  escalationEnabled: z2.boolean(),
  escalationContextTokens: z2.number().int().nonnegative(),
  escalationTestFailures: z2.number().int().positive()
});
var systemLoadPressureSchema = z2.enum(["normal", "elevated", "high", "critical"]);
var triageInboxStageSchema = z2.union([z2.literal(1), z2.literal(2), z2.literal(3)]);
var triageInboxKindSchema = z2.enum([
  "question",
  "approval",
  "blocked",
  "circuit_open",
  "ready_to_land"
]);
var providerTariffSchema = z2.object({
  inputPerMillionUsd: z2.number().nonnegative(),
  cachedInputPerMillionUsd: z2.number().nonnegative(),
  outputPerMillionUsd: z2.number().nonnegative(),
  reasoningPerMillionUsd: z2.number().nonnegative().optional()
});
var routeHealthSnapshotSchema = z2.object({
  routeKey: z2.string().min(1),
  provider: z2.string().min(1),
  model: z2.string().min(1),
  state: circuitBreakerStateSchema,
  consecutiveFailures: z2.number().int().nonnegative(),
  totalRequests: z2.number().int().nonnegative(),
  totalSuccesses: z2.number().int().nonnegative(),
  totalFailures: z2.number().int().nonnegative(),
  successRate: z2.number().min(0).max(1),
  avgTtftMs: z2.number().nonnegative().nullable(),
  avgTokensPerSec: z2.number().nonnegative().nullable(),
  lastLatencyMs: z2.number().nonnegative().nullable().optional(),
  lastError: z2.string().optional(),
  lastFailureAt: z2.number().nonnegative().optional(),
  lastSuccessAt: z2.number().nonnegative().optional(),
  cooldownUntil: z2.number().nonnegative().optional(),
  openedAt: z2.number().nonnegative().optional(),
  priority: z2.number().int().nonnegative().optional()
});
var routingPresetSchema = z2.object({
  id: z2.string().min(1).max(64),
  name: z2.string().min(1).max(64),
  description: z2.string().max(240),
  builtin: z2.boolean().optional(),
  workerModel: z2.string().min(1).optional(),
  workerProvider: z2.string().min(1).optional(),
  workerReasoningEffort: z2.string().min(1).optional(),
  boostModel: z2.string().min(1).optional(),
  boostProvider: z2.string().min(1).optional(),
  boostReasoningEffort: z2.string().min(1).optional(),
  fallbackChain: z2.array(z2.string().min(1)).optional(),
  roleAgents: z2.record(z2.string(), z2.string().min(1)).optional(),
  maxActiveWorkers: z2.number().int().min(1).max(16).optional(),
  circuitBreakerThreshold: z2.number().int().min(1).max(20).optional(),
  circuitBreakerCooldownMs: z2.number().int().min(5e3).optional()
});
var BUILTIN_ROUTING_PRESETS = Object.freeze([
  Object.freeze({
    id: "balanced",
    name: "均衡默认",
    description: "常规切片走高效工蜂档，验收与审计自动升配 Boost，兼顾速度、质量与成本。",
    builtin: true,
    maxActiveWorkers: 4,
    circuitBreakerThreshold: DEFAULT_CIRCUIT_BREAKER_THRESHOLD,
    circuitBreakerCooldownMs: DEFAULT_CIRCUIT_BREAKER_COOLDOWN_MS
  }),
  Object.freeze({
    id: "heterogeneous",
    name: "异构全栈",
    description: "按擅长自动混编外部 CLI（UI/重构优先 Claude、算法/验收优先 Codex，未安装自动回退 DSH）。",
    builtin: true,
    roleAgents: {
      worker: "dsh",
      verifier: "codex",
      critic: "claude"
    },
    maxActiveWorkers: 4,
    circuitBreakerThreshold: DEFAULT_CIRCUIT_BREAKER_THRESHOLD,
    circuitBreakerCooldownMs: DEFAULT_CIRCUIT_BREAKER_COOLDOWN_MS
  }),
  Object.freeze({
    id: "failover",
    name: "多商容灾",
    description: "高敏感 2 次失败快速熔断 + 45s 冷却探活，按优先级自动切备用线路并锁定单工蜂 KV 缓存。",
    builtin: true,
    maxActiveWorkers: 4,
    circuitBreakerThreshold: 2,
    circuitBreakerCooldownMs: 45e3
  }),
  Object.freeze({
    id: "economy",
    name: "极速省钱",
    description: "工蜂采用低推理开销快速并发，仅在失败升级或关键验收时切入高配模型。",
    builtin: true,
    workerReasoningEffort: "low",
    boostReasoningEffort: "medium",
    maxActiveWorkers: 4,
    circuitBreakerThreshold: DEFAULT_CIRCUIT_BREAKER_THRESHOLD,
    circuitBreakerCooldownMs: DEFAULT_CIRCUIT_BREAKER_COOLDOWN_MS
  })
]);
var providerLedgerEntrySchema = z2.object({
  routeKey: z2.string().min(1),
  provider: z2.string().min(1),
  model: z2.string().min(1),
  requests: z2.number().int().nonnegative(),
  inputTokens: z2.number().int().nonnegative(),
  cachedInputTokens: z2.number().int().nonnegative(),
  outputTokens: z2.number().int().nonnegative(),
  reasoningTokens: z2.number().int().nonnegative(),
  estimatedCostUsd: z2.number().nonnegative(),
  agentRuntime: z2.string().min(1).optional()
});
var routeProbeResultSchema = z2.object({
  routeKey: z2.string().min(1),
  provider: z2.string().min(1),
  model: z2.string().min(1),
  ok: z2.boolean(),
  latencyMs: z2.number().nonnegative().nullable(),
  ttftMs: z2.number().nonnegative().nullable().optional(),
  statusCode: z2.number().int().optional(),
  circuitState: circuitBreakerStateSchema,
  error: z2.string().optional(),
  probedAt: z2.number().nonnegative()
});
var ccSwitchProviderCandidateSchema = z2.object({
  id: z2.string().min(1),
  name: z2.string().min(1),
  appType: z2.string().min(1),
  protocol: z2.enum([
    "openai-completions",
    "openai-responses",
    "anthropic-messages",
    "google-generative-ai",
    "unknown"
  ]),
  baseUrl: z2.string().optional(),
  models: z2.array(z2.string()),
  hasApiKey: z2.boolean(),
  apiKeyMasked: z2.string().optional(),
  enabled: z2.boolean().optional(),
  priority: z2.number().int().nonnegative().optional(),
  selected: z2.boolean().optional()
});
var ccSwitchImportResultSchema = z2.object({
  ok: z2.boolean(),
  dryRun: z2.boolean(),
  dbPath: z2.string(),
  found: z2.boolean(),
  candidates: z2.array(ccSwitchProviderCandidateSchema),
  importedIds: z2.array(z2.string()),
  skippedIds: z2.array(z2.string()),
  warnings: z2.array(z2.string()),
  error: z2.string().optional()
});
var agentRuntimeInfoSchema = z2.object({
  id: z2.string().min(1),
  kind: externalAgentKindSchema,
  env: agentEnvSchema,
  displayName: z2.string().min(1),
  available: z2.boolean(),
  authenticated: z2.boolean().optional(),
  version: z2.string().optional(),
  executablePath: z2.string().optional(),
  supportsResume: z2.boolean(),
  supportsReadOnly: z2.boolean(),
  supportsStreaming: z2.boolean(),
  strengths: z2.string().optional(),
  error: z2.string().optional(),
  probedAt: z2.number().nonnegative().optional()
});
var wslEnvironmentStatusSchema = z2.object({
  platform: z2.enum(["win32", "linux", "darwin", "other"]),
  inWsl: z2.boolean(),
  enabled: z2.boolean(),
  available: z2.boolean(),
  distro: z2.string().optional(),
  cleanRoot: z2.string().optional(),
  isolatedEnvReady: z2.boolean(),
  nodeVersion: z2.string().optional(),
  gitVersion: z2.string().optional(),
  setupHint: z2.string().optional(),
  error: z2.string().optional(),
  checkedAt: z2.number().nonnegative()
});
var pwshEnvironmentStatusSchema = z2.object({
  required: z2.boolean(),
  available: z2.boolean(),
  bundled: z2.boolean(),
  path: z2.string().optional(),
  version: z2.string().optional(),
  majorVersion: z2.number().int().nonnegative().optional(),
  utf8Locked: z2.boolean(),
  curlAliasRemoved: z2.boolean().optional(),
  fallbackBlocked: z2.boolean(),
  shadowEngine: z2.enum(["pwsh7", "wsl-bash", "posix-sh", "fallback"]),
  setupHint: z2.string().optional(),
  error: z2.string().optional(),
  checkedAt: z2.number().nonnegative()
});
var systemLoadSnapshotSchema = z2.object({
  cpuPercent: z2.number().min(0).max(100),
  freeMemMb: z2.number().nonnegative(),
  totalMemMb: z2.number().nonnegative(),
  memUsedPercent: z2.number().min(0).max(100),
  rssMb: z2.number().nonnegative(),
  activeWorkers: z2.number().int().nonnegative(),
  configuredMaxWorkers: z2.number().int().positive(),
  recommendedMaxWorkers: z2.number().int().positive(),
  throttled: z2.boolean(),
  pressure: systemLoadPressureSchema,
  sampledAt: z2.number().nonnegative()
});
var pendingQuestionOptionSchema = z2.object({
  id: z2.string().min(1),
  label: z2.string().min(1),
  description: z2.string().optional(),
  value: z2.string().optional(),
  recommended: z2.boolean().optional()
});
var pendingQuestionStateSchema = z2.object({
  id: z2.string().min(1),
  callId: z2.string().min(1).optional(),
  sessionId: z2.string().min(1),
  member: z2.string().min(1).optional(),
  title: z2.string().optional(),
  prompt: z2.string().min(1),
  options: z2.array(pendingQuestionOptionSchema),
  allowFreeText: z2.boolean().optional(),
  multiSelect: z2.boolean().optional(),
  createdAt: z2.number().nonnegative(),
  timedOutInChat: z2.boolean().optional()
});
var triageInboxItemSchema = z2.object({
  id: z2.string().min(1),
  stage: triageInboxStageSchema,
  kind: triageInboxKindSchema,
  member: z2.string().min(1).optional(),
  taskId: z2.string().min(1).optional(),
  title: z2.string().min(1),
  summary: z2.string(),
  createdAt: z2.number().nonnegative(),
  expiresAtMs: z2.number().int().nonnegative().optional(),
  question: pendingQuestionStateSchema.optional(),
  approvalId: z2.string().min(1).optional(),
  routeKey: z2.string().min(1).optional(),
  agentRuntime: z2.string().min(1).optional()
});
var liveTelemetryFrameSchema = z2.object({
  v: z2.literal(1),
  sessionId: z2.string().min(1),
  handoffId: z2.string().optional(),
  seq: z2.number().int().nonnegative(),
  ts: z2.number().nonnegative(),
  workers: z2.record(z2.string(), liveWorkerTelemetrySchema),
  tokenTotals: tokenTotalsSchema,
  cacheHitRate: z2.number().min(0).max(1),
  boostShare: z2.number().min(0).max(1),
  budgetPct: z2.number().nonnegative(),
  shadowVerify: shadowVerifyStatusSchema.nullable(),
  awaitingHuman: awaitingHumanSchema.nullable(),
  systemLoad: systemLoadSnapshotSchema.nullable().optional(),
  routeHealth: z2.array(routeHealthSnapshotSchema).optional(),
  providerLedger: z2.array(providerLedgerEntrySchema).optional(),
  pendingQuestion: pendingQuestionStateSchema.nullable().optional(),
  triageCount: z2.number().int().nonnegative().optional()
});
var DEFAULT_SWARM_CONFIG = Object.freeze({
  maxActiveWorkers: 4,
  defaultWorkspace: "tree",
  watchdogIntervalMs: 3e4,
  idleEvictMs: 3e5,
  stallTimeoutMs: 12e4,
  workerSilenceTimeoutMs: DEFAULT_WORKER_SILENCE_TIMEOUT_MS,
  workerSoftHeartbeatSteps: DEFAULT_WORKER_SOFT_HEARTBEAT_STEPS,
  maxWorkerSteps: DEFAULT_MAX_WORKER_STEPS,
  maxSwarmTokens: 0,
  maxEstimatedCostUsd: 0,
  shadowIntegration: true,
  autoAdvanceDag: true,
  approvalTimeoutMs: DEFAULT_APPROVAL_TIMEOUT_MS,
  costPerMillionInputUsd: 0.28,
  costPerMillionCachedInputUsd: 0.028,
  costPerMillionOutputUsd: 0.42,
  boostCostMultiplier: 3,
  circuitBreakerThreshold: DEFAULT_CIRCUIT_BREAKER_THRESHOLD,
  circuitBreakerCooldownMs: DEFAULT_CIRCUIT_BREAKER_COOLDOWN_MS,
  externalAgentsEnabled: true,
  wslEnabled: true,
  defaultAgentEnv: "auto",
  wslDistro: DEFAULT_WSL_DISTRO,
  requirePwsh7: true,
  minFreeMemMb: DEFAULT_MIN_FREE_MEM_MB,
  autoDispatchMode: "suggest",
  autoDispatchThreshold: DEFAULT_AUTO_DISPATCH_THRESHOLD,
  autoEscalationEnabled: true,
  autoEscalationContextTokens: DEFAULT_AUTO_ESCALATION_CONTEXT_TOKENS,
  autoEscalationTestFailures: DEFAULT_AUTO_ESCALATION_TEST_FAILURES
});

// src/protocol/rpc.ts
var SWARM_RPC_METHODS = [
  "getState",
  "getTelemetry",
  "pause",
  "resume",
  "cancel",
  "postHumanMessage",
  "landWorker",
  "landMember",
  "previewLand",
  "getFileDiff",
  "rollbackLand",
  "boostWorker",
  "killWorker",
  "killMember",
  "steerWorker",
  "rejectAndRetryWorker",
  "resolveApproval",
  "getBoardPage",
  "exportReport",
  "getEnvironment",
  "applyRoutingPreset",
  "probeRoutes",
  "switchMemberModel",
  "importCcSwitch",
  "relayToWorker",
  "answerQuestion",
  "probeAgents",
  "evaluateAutoDispatch",
  "setAutoDispatchMode"
];

// src/protocol/tools.ts
import { z as z3 } from "zod";
var SWARM_TOOL_DESCRIPTIONS = Object.freeze({
  swarm: "Manage swarm roster, plan, and worktrees.",
  workerSwarm: "Manage helper workers and worktrees.",
  post_message: "Post to board and wake @mentioned members.",
  read_board: "Read board posts or roster status.",
  swarm_wait: "Sleep at zero tokens until matching board post."
});
var swarmActionSchema = z3.enum([
  "status",
  "models",
  "title",
  "plan",
  "add",
  "land",
  "model",
  "kill"
]).describe("Action");
var workerSwarmActionSchema = z3.enum([
  "status",
  "models",
  "add",
  "land",
  "model",
  "kill"
]).describe("Action");
var swarmPlanInputItemSchema = z3.object({
  id: z3.string().min(1),
  title: z3.string().min(1),
  owner: z3.string().optional(),
  blockedBy: z3.array(z3.string()).optional(),
  ownedPaths: z3.array(z3.string()).optional(),
  acceptance: z3.string().optional(),
  status: taskStatusSchema.optional(),
  attempts: z3.number().int().nonnegative().optional(),
  boosted: z3.boolean().optional()
});
var swarmToolArgsSchema = z3.object({
  action: swarmActionSchema,
  title: z3.string().optional().describe("Handoff title"),
  planItems: z3.array(swarmPlanInputItemSchema).optional().describe("Plan tasks (upsert by id)"),
  name: z3.string().optional().describe("Member name"),
  role: workerRoleSchema.optional().describe("Member role"),
  brief: z3.string().optional().describe("Task brief"),
  workspace: workspaceModeSchema.optional().describe("tree or inherit"),
  ownedPaths: z3.array(z3.string()).optional().describe("Owned paths"),
  fork: z3.string().optional().describe("Fork source"),
  tier: modelTierSchema.optional().describe("Model tier"),
  model: z3.string().optional().describe("Model id or provider/model"),
  agent: z3.string().min(1).max(64).optional().describe("Runner id (e.g. dsh, claude, codex, wsl:claude)"),
  n: z3.number().int().min(1).max(16).optional().describe("Replica count"),
  tasks: z3.array(z3.string()).max(16).optional().describe("Shard targets"),
  reason: z3.string().optional().describe("Kill reason"),
  force: z3.boolean().optional().describe("Force kill unlanded WIP")
});
var workerSwarmToolArgsSchema = swarmToolArgsSchema.omit({ title: true, planItems: true }).extend({ action: workerSwarmActionSchema });
var postMessageArgsSchema = z3.object({
  text: z3.string().min(1).describe("Message text"),
  tag: boardTagSchema.optional().describe("Optional tag"),
  meta: z3.record(z3.string(), z3.unknown()).optional().describe("Optional metadata")
});
var readBoardArgsSchema = z3.object({
  since: z3.number().int().nonnegative().optional().describe("After seq"),
  limit: z3.number().int().min(1).max(100).optional().describe("Max posts"),
  seqs: z3.array(z3.number().int().positive()).optional().describe("Exact seqs"),
  status: z3.boolean().optional().describe("Roster summary")
});
var swarmWaitArgsSchema = z3.object({
  since: z3.number().int().nonnegative().optional().describe("Last seen seq"),
  mentions_only: z3.boolean().optional().describe("Wake on @mentions only")
});
function isValidMemberName(name2) {
  if (!MEMBER_NAME_RE.test(name2)) return false;
  if (RESERVED_MEMBER_NAMES.has(name2)) return false;
  if (name2.startsWith("coordinator-")) return false;
  return true;
}
var ACP_SERVER_ID_RE = /^[a-z0-9][a-z0-9._-]{0,47}$/;
function parseAgentRuntimeSpec(raw) {
  if (raw === void 0) {
    return { id: "dsh", kind: "dsh", env: "host" };
  }
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.length === 0) {
    return { id: "dsh", kind: "dsh", env: "host" };
  }
  if (trimmed.length > 64) return null;
  let env = "host";
  let rest = trimmed;
  if (rest.startsWith("wsl:")) {
    env = "wsl";
    rest = rest.slice(4);
  } else if (rest.startsWith("host:")) {
    env = "host";
    rest = rest.slice(5);
  }
  const prefix = env === "wsl" ? "wsl:" : "";
  if (rest === "dsh") {
    return { id: `${prefix}dsh`, kind: "dsh", env };
  }
  if (rest === "claude" || rest === "claude-code") {
    return { id: `${prefix}claude`, kind: "claude", env };
  }
  if (rest === "codex") {
    return { id: `${prefix}codex`, kind: "codex", env };
  }
  if (rest === "gemini" || rest === "gemini-cli") {
    return { id: `${prefix}gemini`, kind: "gemini", env };
  }
  if (rest === "opencode") {
    return { id: `${prefix}opencode`, kind: "opencode", env };
  }
  if (rest.startsWith("acp:")) {
    const serverId = rest.slice(4);
    if (!ACP_SERVER_ID_RE.test(serverId)) return null;
    return { id: `${prefix}acp:${serverId}`, kind: "acp", env, acpServerId: serverId };
  }
  return null;
}
var MENTION_RE = /(?:^|(?<![A-Za-z0-9._-]))@([a-z0-9][a-z0-9_-]{0,23})(?![A-Za-z0-9_-]|\.[A-Za-z])/gi;
function parseMentions(text) {
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  MENTION_RE.lastIndex = 0;
  let match;
  while ((match = MENTION_RE.exec(text)) !== null) {
    const target = match[1].toLowerCase();
    if (!seen.has(target)) {
      seen.add(target);
      out.push(target);
    }
  }
  return out;
}
function memberMatchesMention(memberName, mention) {
  const name2 = memberName.toLowerCase();
  const target = mention.toLowerCase();
  if (target === "all" || target === name2) return true;
  if (name2.startsWith(`${target}-`)) {
    const suffix = name2.slice(target.length + 1);
    return /^\d+$/.test(suffix);
  }
  return false;
}
function shouldWakeMember(member, msg) {
  if (member.state === "killed") return false;
  if (msg.author.toLowerCase() === member.name.toLowerCase()) return false;
  if (msg.seq <= (member.waitSince ?? 0)) return false;
  if (member.wakeMode === "all") return true;
  return msg.mentions.some((m) => memberMatchesMention(member.name, m));
}
var LEADING_TAG_RE = /^\s*(?:@[a-z0-9][a-z0-9_-]{0,23}[\s,;:]*)+\[(done|checkpoint|blocked|stall|claim|decision)\]|^\s*\[(done|checkpoint|blocked|stall|claim|decision)\]/i;
function parseBoardTag(text) {
  const m = LEADING_TAG_RE.exec(text);
  const raw = (m?.[1] ?? m?.[2])?.toLowerCase();
  switch (raw) {
    case "done":
    case "checkpoint":
    case "blocked":
    case "stall":
    case "claim":
    case "decision":
      return raw;
    default:
      return "note";
  }
}
var SCREENSHOT_RE = /(?:^|[\s(\["'`])Screenshot:\s*((?:[A-Za-z]:[\\/]|\/|\.\.?[\\/])[^\s"'`<>|]+?\.(?:png|jpe?g|webp|svg))(?=$|[\s,;:)\]"'`])/gim;
function extractScreenshots(text) {
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  SCREENSHOT_RE.lastIndex = 0;
  let match;
  while ((match = SCREENSHOT_RE.exec(text)) !== null) {
    const p = match[1];
    if (!seen.has(p)) {
      seen.add(p);
      out.push(p);
    }
  }
  return out;
}
function isTaskReady(task, plan) {
  if (!task.blockedBy || task.blockedBy.length === 0) return true;
  const statusById = new Map(plan.map((t) => [t.id, t.status]));
  return task.blockedBy.every((depId) => statusById.get(depId) === "done");
}
function shouldAutoBoostTask(task) {
  return task.boosted === true || task.attempts >= AUTO_BOOST_FAILURE_THRESHOLD;
}
function applyTaskFailureAttempt(plan, taskId, now = Date.now()) {
  let updatedTask;
  let shouldEscalateBoost = false;
  const nextPlan = plan.map((item) => {
    if (item.id !== taskId) return item;
    const nextAttempts = item.attempts + 1;
    const nextBoosted = item.boosted === true || nextAttempts >= AUTO_BOOST_FAILURE_THRESHOLD;
    shouldEscalateBoost = nextBoosted;
    updatedTask = {
      ...item,
      attempts: nextAttempts,
      boosted: nextBoosted,
      updatedAt: now
    };
    return updatedTask;
  });
  return { plan: nextPlan, task: updatedTask, shouldEscalateBoost };
}
function mergePlanTasks(existing, incoming, replaceAll = false) {
  if (replaceAll) {
    return incoming.map((item) => ({ ...item }));
  }
  const byId = /* @__PURE__ */ new Map();
  const order = [];
  for (const prev of existing) {
    byId.set(prev.id, prev);
    order.push(prev.id);
  }
  for (const next of incoming) {
    if (!byId.has(next.id)) order.push(next.id);
    byId.set(next.id, next);
  }
  return order.map((id) => byId.get(id)).filter(Boolean);
}
function computeSwarmSummaryView(state, overrides) {
  let activeCount = 0;
  let waitingCount = 0;
  let unlandedCount = 0;
  for (const m of state.members) {
    if (m.state === "killed") continue;
    if (m.state === "working") activeCount += 1;
    else if (m.state === "waiting") waitingCount += 1;
    if (m.role !== "coordinator" && m.workspaceMode === "tree" && m.landed !== true) {
      unlandedCount += 1;
    }
  }
  let blockedCount = 0;
  let doneTasks = 0;
  for (const t of state.plan) {
    if (t.status === "blocked") blockedCount += 1;
    if (t.status === "done") doneTasks += 1;
  }
  const awaitingHuman = overrides?.awaitingHuman !== void 0 ? overrides.awaitingHuman : state.awaitingHuman ?? null;
  const tokenTotals = overrides?.tokenTotals ?? state.metrics.tokenUsage ?? { ...EMPTY_TOKEN_TOTALS };
  const budgetPct = overrides?.budgetPct ?? state.metrics.budgetPct ?? 0;
  return {
    handoffId: state.handoffId,
    status: state.status,
    mode: state.mode,
    title: state.title,
    activeCount,
    waitingCount,
    blockedCount,
    unlandedCount,
    doneTasks,
    totalTasks: state.plan.length,
    awaitingHuman,
    tokenTotals,
    budgetPct,
    updatedAt: state.updatedAt
  };
}
var BUILD_ARTIFACT_SEGMENT_RE = /^(?:dist|build|out|coverage|node_modules|\.vite|\.vite-temp|\.turbo|\.next|\.nuxt|\.cache|\.parcel-cache|__pycache__|\.pytest_cache|target)$/i;
var BUILD_ARTIFACT_FILE_RE = /(?:\.tsbuildinfo|\.log|\.tmp|\.swp|\.bak|\.map|\.pyc|\.pyo|\.DS_Store|Thumbs\.db)$/i;
function isBuildArtifactPath(relPosixPath) {
  const norm = relPosixPath.replace(/\\/g, "/").replace(/^\.\//, "").trim();
  if (!norm) return false;
  const parts = norm.split("/").filter(Boolean);
  for (const seg of parts.slice(0, -1)) {
    if (BUILD_ARTIFACT_SEGMENT_RE.test(seg)) return true;
  }
  const last = parts[parts.length - 1] ?? "";
  if (BUILD_ARTIFACT_SEGMENT_RE.test(last)) return true;
  return BUILD_ARTIFACT_FILE_RE.test(last);
}
function normalizePosixPrefix(raw) {
  return raw.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "").trim();
}
function isPathOutsideOwnedPaths(relPosixPath, ownedPaths) {
  if (!ownedPaths || ownedPaths.length === 0) return false;
  const target = normalizePosixPrefix(relPosixPath);
  if (!target) return false;
  for (const rawOwner of ownedPaths) {
    const cleaned = normalizePosixPrefix(rawOwner.replace(/\/\*+$/, ""));
    if (!cleaned || cleaned === "." || cleaned === "*") return false;
    if (target === cleaned || target.startsWith(`${cleaned}/`)) {
      return false;
    }
  }
  return true;
}

// src/modules/store-board/board.ts
import { brandString as brandString2 } from "@deepseek-ai/dsh-brand";

// src/modules/store-board/jsonl.ts
import { createUserMessage } from "@deepseek-ai/dsh-llm";
import { appendPluginRecord } from "@deepseek-ai/dsh-session-store";
function createSwarmDispatchMessage(input) {
  return createUserMessage({
    content: [{ type: "text", text: input.text }],
    source: {
      kind: DISPATCH_MESSAGE_SOURCE_KIND,
      handoffId: input.handoffId,
      reason: input.reason,
      ...input.fromSeq !== void 0 ? { fromSeq: input.fromSeq } : {},
      ...input.toSeq !== void 0 ? { toSeq: input.toSeq } : {}
    }
  });
}
function writeBoardRecord(session, input) {
  const record = {
    v: 1,
    handoffId: input.handoffId,
    seq: input.seq,
    author: input.author,
    authorRole: input.authorRole,
    text: input.text,
    mentions: parseMentions(input.text),
    tag: input.tag ?? parseBoardTag(input.text),
    screenshots: extractScreenshots(input.text),
    channel: input.channel ?? DEFAULT_CHANNEL,
    ...input.meta !== void 0 ? { meta: input.meta } : {},
    ts: input.ts ?? Date.now()
  };
  const eventSeq = appendPluginRecord(session, BOARD_RECORD_TYPE, record);
  return { eventSeq, record };
}
function writeRosterSnapshot(session, input) {
  const record = {
    v: 1,
    handoffId: input.handoffId,
    status: input.status,
    mode: input.mode,
    title: input.title,
    objective: input.objective,
    members: [...input.members],
    plan: [...input.plan],
    metrics: { ...input.metrics },
    ...input.landHistory !== void 0 ? { landHistory: [...input.landHistory] } : {},
    ...input.awaitingHuman !== void 0 ? { awaitingHuman: input.awaitingHuman } : {},
    updatedAt: input.updatedAt ?? Date.now()
  };
  const eventSeq = appendPluginRecord(session, ROSTER_RECORD_TYPE, record);
  return { eventSeq, record };
}
function writeDeltaRecord(session, delta) {
  const eventSeq = appendPluginRecord(session, DELTA_RECORD_TYPE, delta);
  return { eventSeq, record: delta };
}

// src/modules/store-board/board-routing.ts
var MAX_WATCHDOG_NUDGES = 3;
var MAX_COORDINATOR_STOP_NUDGES = 3;
var MAX_WORKER_STOP_NUDGES = 1;
var WAKEUP_PREVIEW_LIMIT = 500;
function syncTriageExtras(telemetry, rootSessionId, state) {
  if (telemetry === void 0 || state === null) return;
  const blockedTasks = state.plan.filter((t) => t.status === "blocked").length;
  const unlandedWorkers = state.members.filter(
    (m) => m.role !== "coordinator" && m.workspaceMode === "tree" && m.state !== "killed" && m.landed !== true
  ).length;
  telemetry.updateTriageExtras(rootSessionId, { blockedTasks, unlandedWorkers });
}
function mergeAndFilterUnreadPosts(diskPosts, livePosts, effectiveSince, lowerName, mentionsOnly) {
  const mergedBySeq = /* @__PURE__ */ new Map();
  for (const p of diskPosts) mergedBySeq.set(p.seq, p);
  for (const p of livePosts) mergedBySeq.set(p.seq, p);
  return [...mergedBySeq.values()].sort((a, b) => a.seq - b.seq).filter((p) => {
    if (p.seq <= effectiveSince) return false;
    if (p.author.toLowerCase() === lowerName) return false;
    if (!mentionsOnly) return true;
    return p.mentions.some((m) => memberMatchesMention(lowerName, m));
  });
}
function installStopGateViaGateway(params) {
  const lowerName = params.memberName.toLowerCase();
  const scope = workerScopeId(params.rootAgent.id, lowerName);
  const disposePreStep = params.hooks.on("agent/pre-step", async ({ agent }, next) => {
    params.clearParked(agent.id);
    return next();
  }, {
    target: params.agentCtx,
    phase: "policy",
    scope,
    label: `board:stop-gate-clear-parked:${lowerName}`
  });
  const disposeStopping = params.hooks.on("agent/turn-stopping", ({ agent, signal }) => {
    if (signal.aborted) return;
    if (params.isParked(agent.id)) return;
    const state = params.store.getState(params.rootAgent.session);
    if (state === null || state.status !== "active") return;
    if (lowerName === "coordinator") {
      const hasWorkingPeer = state.members.some((m) => m.role !== "coordinator" && m.state === "working");
      const hasOpenTasks = state.plan.some((t) => t.status !== "done");
      if (!hasWorkingPeer && !hasOpenTasks) return;
      const count2 = (params.stopGateNudges.get(agent.id) ?? 0) + 1;
      params.stopGateNudges.set(agent.id, count2);
      if (count2 > MAX_COORDINATOR_STOP_NUDGES) return;
      agent.steer(createSwarmDispatchMessage({
        handoffId: state.handoffId,
        reason: "stop-gate",
        text: "当前仍有工作中的成员或未完成任务。若需等待成员回报，请调用 swarm_wait；若所有验证与合入已完成，请在公共板发布不带 @ 的 `[done] <摘要>` 收尾后再向用户汇报。"
      }));
      return;
    }
    const member = state.members.find((m) => m.name === lowerName);
    if (member === void 0 || member.state === "killed") return;
    if (params.postedSinceWake.has(agent.id)) return;
    const count = (params.stopGateNudges.get(agent.id) ?? 0) + 1;
    params.stopGateNudges.set(agent.id, count);
    if (count > MAX_WORKER_STOP_NUDGES) return;
    agent.steer(createSwarmDispatchMessage({
      handoffId: state.handoffId,
      reason: "stop-gate",
      text: "你尚未在公共板汇报结果。请在同一轮内调用 post_message（以 `[done]` 或 `[blocked]` 开头并 `@目标成员`）并紧接着调用 swarm_wait 进入零成本等待。"
    }));
  }, {
    target: params.agentCtx,
    phase: "policy",
    scope,
    label: `board:stop-gate:${lowerName}`
  });
  return () => {
    disposeStopping();
    disposePreStep();
    for (const sid of params.parkedWaiters.keys()) {
      if (params.ctx.agents.get(sid) === void 0) params.cleanupAgent(sid);
    }
  };
}
async function sweepWatchdogRoots(deps) {
  const cfg = deps.getConfig();
  const stallThreshold = Math.max(5e3, cfg.stallTimeoutMs);
  for (const [rootId, tracked] of deps.activeRoots.entries()) {
    const state = deps.store.getState(tracked.rootAgent.session);
    if (state === null || state.status !== "active") continue;
    const workingMembers = state.members.filter((m) => m.role !== "coordinator" && m.state === "working").map((m) => m.name);
    if (deps.telemetry !== void 0) {
      deps.telemetry.setBudgetPolicy(rootId, {
        maxSwarmTokens: cfg.maxSwarmTokens,
        maxEstimatedCostUsd: cfg.maxEstimatedCostUsd
      });
      const alerts = deps.telemetry.inspectWatchdog(rootId, {
        workingMembers,
        workerSilenceTimeoutMs: cfg.workerSilenceTimeoutMs,
        softHeartbeatSteps: cfg.workerSoftHeartbeatSteps,
        maxWorkerSteps: cfg.maxWorkerSteps,
        now: deps.now
      });
      let trippedExceeded = false;
      for (const alert of alerts) {
        if (alert.kind === "budget_exceeded") {
          if (tracked.budgetExceededTripped) continue;
          tracked.budgetExceededTripped = true;
          trippedExceeded = true;
          const tok = deps.telemetry.getTokenSummary(rootId);
          deps.store.syncMetrics(tracked.rootAgent.session, state.handoffId, {
            tokenUsage: tok.tokenTotals,
            cacheHitRate: tok.cacheHitRate,
            boostShare: tok.boostShare,
            budgetPct: tok.budgetPct
          }, deps.now);
          deps.store.appendBoardPost(tracked.rootAgent.session, {
            handoffId: state.handoffId,
            author: "watchdog",
            authorRole: "system",
            tag: "checkpoint",
            text: `[checkpoint] ${alert.detail}`
          });
          if (deps.onBudgetExceeded !== void 0) await deps.onBudgetExceeded(tracked.rootAgent, alert);
          else await deps.sessions.pauseAllForRoot(tracked.rootAgent);
          break;
        }
        if (alert.kind === "budget_warn") {
          const tok = deps.telemetry.getTokenSummary(rootId);
          deps.store.syncMetrics(tracked.rootAgent.session, state.handoffId, {
            tokenUsage: tok.tokenTotals,
            cacheHitRate: tok.cacheHitRate,
            boostShare: tok.boostShare,
            budgetPct: tok.budgetPct
          }, deps.now);
          await deps.postMessage(tracked.rootAgent, {
            author: "watchdog",
            authorRole: "system",
            tag: "checkpoint",
            text: `[checkpoint] @coordinator ${alert.detail}`
          });
          continue;
        }
        if (alert.kind === "step_soft_heartbeat" && alert.member !== void 0) {
          const workerAgent = deps.sessions.getLiveWorker(rootId, alert.member);
          if (workerAgent !== void 0 && workerAgent.status === "running") {
            workerAgent.steer(createSwarmDispatchMessage({
              handoffId: state.handoffId,
              reason: "step-heartbeat",
              text: `[步数心跳提醒] ${alert.detail}`
            }));
          }
          continue;
        }
        if (alert.kind === "step_hard_limit" && alert.member !== void 0) {
          const lastAlert = tracked.hardLimitAlertsByMember.get(alert.member) ?? 0;
          if (deps.now - lastAlert < stallThreshold) continue;
          tracked.hardLimitAlertsByMember.set(alert.member, deps.now);
          const workerAgent = deps.sessions.getLiveWorker(rootId, alert.member);
          if (workerAgent !== void 0 && workerAgent.status === "running") {
            workerAgent.steer(createSwarmDispatchMessage({
              handoffId: state.handoffId,
              reason: "step-heartbeat",
              text: `[硬步数上限] ${alert.detail} 请立即停止额外探索，在公共板发布 [checkpoint] 或 [blocked] 并调用 swarm_wait 等待指令。`
            }));
          }
          await deps.postMessage(tracked.rootAgent, {
            author: "watchdog",
            authorRole: "system",
            tag: "stall",
            text: `[stall] @coordinator ${alert.detail}`
          });
          continue;
        }
        if (alert.kind === "oscillation_loop" && alert.member !== void 0) {
          await deps.postMessage(tracked.rootAgent, {
            author: "watchdog",
            authorRole: "system",
            tag: "stall",
            text: `[stall] @coordinator @${alert.member} ${alert.detail} 建议切换 Boost 推理或由协调者介入排查根因。`
          });
          continue;
        }
        if (alert.kind === "silent_worker" && alert.member !== void 0) {
          const rec = tracked.silentAlertsByMember.get(alert.member) ?? { count: 0, lastAt: 0 };
          if (rec.count >= MAX_WATCHDOG_NUDGES) continue;
          const silenceBackoff = Math.max(5e3, cfg.workerSilenceTimeoutMs) * Math.pow(2, rec.count);
          if (rec.lastAt > 0 && deps.now - rec.lastAt < silenceBackoff) continue;
          tracked.silentAlertsByMember.set(alert.member, { count: rec.count + 1, lastAt: deps.now });
          await deps.postMessage(tracked.rootAgent, {
            author: "watchdog",
            authorRole: "system",
            tag: "stall",
            text: `[stall] @coordinator ${alert.detail}`
          });
        }
      }
      if (trippedExceeded) continue;
    }
    const anyWorkerWorking = workingMembers.length > 0;
    const rootRunning = tracked.rootAgent.status === "running" && !deps.headlessCoordWaiters.has(rootId);
    if (anyWorkerWorking || rootRunning) {
      tracked.lastActivityAt = deps.now;
      continue;
    }
    const hasUnfinishedPlan = state.plan.some((t) => t.status !== "done");
    const hasWaitingWorkers = state.members.some((m) => m.role !== "coordinator" && m.state === "waiting");
    if (!hasUnfinishedPlan && !hasWaitingWorkers) continue;
    const backoff = stallThreshold * Math.pow(2, tracked.stallNudgeCount);
    const quietSince = Math.max(tracked.lastActivityAt, tracked.lastNudgeAt);
    if (deps.now - quietSince < backoff || tracked.stallNudgeCount >= MAX_WATCHDOG_NUDGES) continue;
    tracked.stallNudgeCount += 1;
    tracked.lastNudgeAt = deps.now;
    const pendingSummary = state.plan.filter((t) => t.status !== "done").slice(0, 5).map((t) => `${t.id}(${t.status}${t.owner ? `/@${t.owner}` : ""})`).join(", ");
    await deps.postMessage(tracked.rootAgent, {
      author: "watchdog",
      authorRole: "system",
      tag: "stall",
      text: `[stall] @coordinator 检测到全员均已停驻/休眠但协作尚未结束${pendingSummary ? `（未完成任务：${pendingSummary}）` : ""}，请检查进度、唤醒受阻成员或收尾发布 [done]。`
    });
  }
}

// src/modules/store-board/board-controls.ts
import { brandString } from "@deepseek-ai/dsh-brand";
async function runSteerWorker(deps, rootSessionId, memberName, message, channel) {
  const rootAgent = deps.resolveRootAgent(rootSessionId);
  if (rootAgent === void 0) throw new Error("dsh-swarm: root session is not active");
  const state = deps.store.getState(rootAgent.session);
  if (state === null) throw new Error("dsh-swarm: 当前会话没有活跃的 /handoff 协作");
  const lowerName = memberName.toLowerCase();
  const member = state.members.find((m) => m.name === lowerName);
  if (member === void 0) throw new Error(`dsh-swarm: unknown member "${memberName}"`);
  if (member.state === "killed") throw new Error(`dsh-swarm: cannot steer permanently killed member "${lowerName}"`);
  const cleanMessage = message.trim();
  if (!cleanMessage) throw new Error("dsh-swarm: steer message cannot be empty");
  const safeChannel = typeof channel === "string" && channel.trim().length > 0 ? channel.trim().slice(0, 64) : DEFAULT_CHANNEL;
  const boardText = `@${lowerName} ${cleanMessage}`;
  const record = deps.store.appendBoardPost(rootAgent.session, {
    handoffId: state.handoffId,
    author: "human",
    authorRole: "human",
    text: boardText,
    channel: safeChannel,
    meta: { kind: "steer" }
  });
  deps.touchActivity(rootAgent.id);
  const targetSid = member.role === "coordinator" ? rootAgent.id : member.sessionId ? brandString(member.sessionId) : void 0;
  if (targetSid !== void 0) {
    deps.clearParked(targetSid);
    deps.clearPostedOnWake(targetSid);
  }
  const delivery = await deps.sessions.steerMember(
    rootAgent,
    lowerName,
    `[人工即时改向 #${record.seq}] ${cleanMessage}`,
    "steer"
  );
  if (delivery !== "queued" && targetSid !== void 0 && boardText.length <= WAKEUP_PREVIEW_LIMIT) {
    deps.recordDeliveredSeq(targetSid, record.seq);
  }
  if (member.state !== "working") {
    deps.store.patchMember(rootAgent.session, state.handoffId, lowerName, { state: "working" });
  }
  return {
    ok: true,
    workerName: lowerName,
    delivery,
    seq: record.seq,
    state: deps.store.getState(rootAgent.session)
  };
}
async function runRejectAndRetryWorker(deps, rootSessionId, memberName, reason, forceBoostOrOptions) {
  const rootAgent = deps.resolveRootAgent(rootSessionId);
  if (rootAgent === void 0) throw new Error("dsh-swarm: root session is not active");
  const state = deps.store.getState(rootAgent.session);
  if (state === null) throw new Error("dsh-swarm: 当前会话没有活跃的 /handoff 协作");
  const lowerName = memberName.toLowerCase();
  const member = state.members.find((m) => m.name === lowerName);
  if (member === void 0 || member.role === "coordinator") {
    throw new Error(`dsh-swarm: unknown worker "${memberName}"`);
  }
  if (member.state === "killed") {
    throw new Error(`dsh-swarm: cannot reject permanently killed member "${lowerName}"`);
  }
  const forceBoost = typeof forceBoostOrOptions === "boolean" ? forceBoostOrOptions : forceBoostOrOptions?.forceBoost === true;
  const taskId = typeof forceBoostOrOptions === "object" && forceBoostOrOptions !== null ? forceBoostOrOptions.taskId : void 0;
  const esc = await deps.sessions.recordFailureAndEscalateIfNeeded(
    rootAgent,
    lowerName,
    { ...taskId !== void 0 ? { taskId } : {}, forceBoost }
  );
  const cleanReason = reason.trim() || "验收未通过，请按反馈修正后重新提交验证。";
  const boostNote = esc.escalated && esc.model ? `（已自动升档 Boost: ${esc.model.provider}/${esc.model.model}${esc.model.reasoningEffort ? `:${esc.model.reasoningEffort}` : ""}）` : "";
  const boardText = `@${lowerName} [blocked] 驳回重做（第 ${esc.attempts} 次）${boostNote}：${cleanReason}`;
  const record = deps.store.appendBoardPost(rootAgent.session, {
    handoffId: state.handoffId,
    author: "human",
    authorRole: "human",
    tag: "blocked",
    text: boardText,
    meta: {
      kind: "reject-retry",
      attempts: esc.attempts,
      escalated: esc.escalated,
      ...taskId !== void 0 ? { taskId } : {}
    }
  });
  deps.touchActivity(rootAgent.id);
  const targetSid = member.sessionId ? brandString(member.sessionId) : void 0;
  if (targetSid !== void 0) {
    deps.clearParked(targetSid);
    deps.clearPostedOnWake(targetSid);
  }
  const delivery = await deps.sessions.steerMember(
    rootAgent,
    lowerName,
    `[驳回重做 #${record.seq}] 第 ${esc.attempts} 次重试${boostNote}：${cleanReason}`,
    "reject-retry"
  );
  if (delivery !== "queued" && targetSid !== void 0 && boardText.length <= WAKEUP_PREVIEW_LIMIT) {
    deps.recordDeliveredSeq(targetSid, record.seq);
  }
  const latestMember = deps.store.getState(rootAgent.session)?.members.find((m) => m.name === lowerName);
  if (latestMember !== void 0 && latestMember.state !== "working") {
    deps.store.patchMember(rootAgent.session, state.handoffId, lowerName, { state: "working" });
  }
  return {
    ok: true,
    workerName: lowerName,
    attempts: esc.attempts,
    escalated: esc.escalated,
    delivery,
    ...esc.model !== void 0 ? { model: esc.model } : {},
    seq: record.seq,
    state: deps.store.getState(rootAgent.session)
  };
}

// src/modules/store-board/board.ts
var SwarmBoardRuntime = class {
  constructor(ctx, store, sessions, getConfig, onClosingDone, options = {}) {
    this.ctx = ctx;
    this.store = store;
    this.sessions = sessions;
    this.getConfig = getConfig;
    this.onClosingDone = onClosingDone;
    this.options = options;
    this.telemetry = options.telemetry;
    this.unlandedTreeChecker = options.getUnlandedTreeMembers;
    this.events = options.events;
    this.ownsHooks = options.hooks === void 0;
    this.hooks = options.hooks ?? new DshHookGateway(ctx);
  }
  parkedWaiters = /* @__PURE__ */ new Map();
  postedSinceWake = /* @__PURE__ */ new Set();
  stopGateNudges = /* @__PURE__ */ new Map();
  lastDeliveredSeqByAgent = /* @__PURE__ */ new Map();
  activeRoots = /* @__PURE__ */ new Map();
  headlessCoordWaiters = /* @__PURE__ */ new Map();
  hooks;
  ownsHooks;
  events;
  telemetry;
  unlandedTreeChecker;
  watchdogRunning = false;
  /** Bind live `BoardSessionPort` when microkernel constructs `store-board` before `orchestrator`. */
  bindSessions(sessions) {
    this.sessions = sessions;
  }
  /** Bind late-wired `getUnlandedTreeMembers` checker (e.g. `worktrees.hasUnlandedChanges` from `adapter`). */
  bindUnlandedTreeChecker(fn) {
    this.unlandedTreeChecker = fn;
  }
  /** Late-bind `LiveTelemetryHub` for standalone non-kernel wiring. */
  attachTelemetry(telemetry) {
    this.telemetry = telemetry;
  }
  trackRoot(rootAgent) {
    this.sessions.registerRoot(rootAgent);
    const cfg = this.getConfig();
    this.telemetry?.setBudgetPolicy(rootAgent.id, {
      maxSwarmTokens: cfg.maxSwarmTokens,
      maxEstimatedCostUsd: cfg.maxEstimatedCostUsd
    });
    if (this.store.isReady()) {
      try {
        syncTriageExtras(this.telemetry, rootAgent.id, this.store.getState(rootAgent.session));
      } catch {
      }
    }
    const existing = this.activeRoots.get(rootAgent.id);
    const now = Date.now();
    if (existing !== void 0) {
      existing.lastActivityAt = now;
      existing.stallNudgeCount = 0;
      existing.budgetExceededTripped = false;
      return;
    }
    this.activeRoots.set(rootAgent.id, {
      rootAgent,
      lastActivityAt: now,
      stallNudgeCount: 0,
      lastNudgeAt: 0,
      budgetExceededTripped: false,
      silentAlertsByMember: /* @__PURE__ */ new Map(),
      hardLimitAlertsByMember: /* @__PURE__ */ new Map()
    });
  }
  untrackRoot(rootSessionId) {
    this.sessions.unregisterRoot(rootSessionId);
    const waiter = this.headlessCoordWaiters.get(rootSessionId);
    if (waiter !== void 0) {
      this.headlessCoordWaiters.delete(rootSessionId);
      waiter.reject(new Error("dsh-swarm: /handoff 协作已结束或被终止"));
    }
    const tracked = this.activeRoots.get(rootSessionId);
    if (tracked !== void 0 && this.store.isReady()) {
      try {
        const st = this.store.getState(tracked.rootAgent.session);
        if (st !== null) {
          for (const m of st.members) {
            if (m.sessionId) this.cleanupAgent(brandString2(m.sessionId));
          }
        }
      } catch {
      }
    }
    this.activeRoots.delete(rootSessionId);
    this.cleanupAgent(rootSessionId);
    for (const [sid, w] of this.parkedWaiters.entries()) {
      if (w.rootSessionId === rootSessionId) this.cleanupAgent(sid);
    }
  }
  cleanupAgent(agentId) {
    this.parkedWaiters.delete(agentId);
    this.postedSinceWake.delete(agentId);
    this.stopGateNudges.delete(agentId);
    this.lastDeliveredSeqByAgent.delete(agentId);
  }
  recordDeliveredSeq(agentId, seq) {
    if (!Number.isFinite(seq) || seq <= 0) return;
    const intSeq = Math.trunc(seq);
    const prev = this.lastDeliveredSeqByAgent.get(agentId) ?? 0;
    if (intSeq > prev) this.lastDeliveredSeqByAgent.set(agentId, intSeq);
  }
  getDeliveredCursor(agentId) {
    return this.lastDeliveredSeqByAgent.get(agentId) ?? 0;
  }
  touchActivity(rootSessionId) {
    const tracked = this.activeRoots.get(rootSessionId);
    if (tracked !== void 0) {
      tracked.lastActivityAt = Date.now();
      tracked.stallNudgeCount = 0;
    }
  }
  isParkedOnSwarmWait(agentId) {
    return this.parkedWaiters.has(agentId);
  }
  clearParked(agentId) {
    this.parkedWaiters.delete(agentId);
  }
  markPosted(agentId) {
    this.postedSinceWake.add(agentId);
    this.stopGateNudges.set(agentId, 0);
  }
  clearPostedOnWake(agentId) {
    this.postedSinceWake.delete(agentId);
    this.stopGateNudges.set(agentId, 0);
  }
  clearMemberWatchdogAlerts(rootSessionId, memberName) {
    const tracked = this.activeRoots.get(rootSessionId);
    if (tracked === void 0) return;
    const key = memberName.toLowerCase();
    tracked.silentAlertsByMember.delete(key);
    tracked.hardLimitAlertsByMember.delete(key);
  }
  handleWorkerIdle(rootSessionId, memberName, agent) {
    this.touchActivity(rootSessionId);
    this.clearMemberWatchdogAlerts(rootSessionId, memberName);
    this.telemetry?.recordTurnIdle(rootSessionId, memberName);
    if (this.isParkedOnSwarmWait(agent.id)) return;
    const tracked = this.activeRoots.get(rootSessionId);
    if (tracked === void 0) return;
    const state = this.store.getState(tracked.rootAgent.session);
    if (state === null) return;
    const member = state.members.find((m) => m.name === memberName.toLowerCase());
    if (member === void 0 || member.state === "killed" || member.state === "waiting") return;
    this.store.patchMember(tracked.rootAgent.session, state.handoffId, memberName, { state: "waiting" });
    syncTriageExtras(this.telemetry, rootSessionId, this.store.getState(tracked.rootAgent.session));
  }
  resolveRootAgent(rootSessionId) {
    return this.activeRoots.get(rootSessionId)?.rootAgent ?? this.ctx.agents.get(rootSessionId);
  }
  async postMessage(rootAgent, input) {
    const state = this.store.getState(rootAgent.session);
    if (state === null) throw new Error("dsh-swarm: 当前会话没有活跃的 /handoff 协作");
    const safeChannel = typeof input.channel === "string" && input.channel.trim().length > 0 ? input.channel.trim().slice(0, 64) : DEFAULT_CHANNEL;
    const record = this.store.appendBoardPost(rootAgent.session, {
      handoffId: state.handoffId,
      author: input.author,
      authorRole: input.authorRole,
      text: input.text,
      tag: input.tag,
      channel: safeChannel,
      meta: input.meta
    });
    if (input.author !== "watchdog") this.touchActivity(rootAgent.id);
    const authorLower = input.author.toLowerCase();
    const authorMember = state.members.find((m) => m.name === authorLower);
    if (authorMember !== void 0) {
      this.clearMemberWatchdogAlerts(rootAgent.id, authorMember.name);
      const authorSid = authorMember.role === "coordinator" ? rootAgent.id : authorMember.sessionId ? brandString2(authorMember.sessionId) : void 0;
      if (authorSid !== void 0) this.markPosted(authorSid);
      if (authorMember.lastPostedSeq !== record.seq) {
        this.store.patchMember(rootAgent.session, state.handoffId, authorMember.name, { lastPostedSeq: record.seq });
      }
    }
    if (authorLower === "coordinator" && record.tag === "done" && record.mentions.length === 0) {
      if (input.meta?.discardUnlanded !== true) {
        const unlandedMembers = await this.findUnlandedTreeMembers(rootAgent, state);
        if (unlandedMembers.length > 0) {
          const warning = `无法收尾关闭：仍有未合入的 tree 工作树 [${unlandedMembers.join(", ")}]。请先执行 swarm{action:"land"} 合入，或确认放弃未合入修改后以 meta:{discardUnlanded:true} 再次发布 [done]。`;
          this.events?.emit("board:posted", { sessionId: rootAgent.id, handoffId: state.handoffId, post: record, woke: [], ts: record.ts });
          return { record, woke: [], blockedClose: true, unlandedMembers, warning };
        }
      }
      if (this.telemetry !== void 0) {
        const tok = this.telemetry.getTokenSummary(rootAgent.id);
        this.store.syncMetrics(rootAgent.session, state.handoffId, {
          tokenUsage: tok.tokenTotals,
          cacheHitRate: tok.cacheHitRate,
          boostShare: tok.boostShare,
          budgetPct: tok.budgetPct
        });
      }
      this.store.updateStatus(rootAgent.session, state.handoffId, "done");
      this.events?.emit("board:posted", { sessionId: rootAgent.id, handoffId: state.handoffId, post: record, woke: [], ts: record.ts });
      await this.onClosingDone?.(rootAgent);
      return { record, woke: [] };
    }
    const latestState = this.store.getState(rootAgent.session) ?? state;
    if (latestState.status !== "active") {
      this.events?.emit("board:posted", { sessionId: rootAgent.id, handoffId: latestState.handoffId, post: record, woke: [], ts: record.ts });
      return { record, woke: [] };
    }
    const wokeNames = [];
    let taggedVerifierOrCritic = false;
    const now = Date.now();
    for (const m of latestState.members) {
      if (m.name === authorLower || !shouldWakeMember(m, record)) continue;
      if (m.role === "verifier" || m.role === "critic") taggedVerifierOrCritic = true;
      const targetSid = m.role === "coordinator" ? rootAgent.id : m.sessionId ? brandString2(m.sessionId) : void 0;
      if (targetSid !== void 0) {
        this.clearParked(targetSid);
        this.clearPostedOnWake(targetSid);
      }
      if (m.state !== "working") {
        this.store.patchMember(rootAgent.session, latestState.handoffId, m.name, { state: "working" }, void 0, now);
      }
      wokeNames.push(m.name);
    }
    if (input.author === "watchdog") {
      this.store.syncMetrics(rootAgent.session, latestState.handoffId, { metricsDelta: { stallNudges: 1 } }, now);
    }
    if (this.getConfig().autoAdvanceDag !== false && taggedVerifierOrCritic) {
      const explicitTaskId = typeof input.meta?.taskId === "string" ? input.meta.taskId : void 0;
      const toVerify = latestState.plan.filter((task) => (explicitTaskId !== void 0 && task.id === explicitTaskId || authorLower !== "coordinator" && task.owner?.toLowerCase() === authorLower) && task.status === "in_progress").map((task) => ({ ...task, status: "verifying", updatedAt: now }));
      if (toVerify.length > 0) this.store.upsertPlan(rootAgent.session, latestState.handoffId, toVerify, false, now);
    }
    const isTruncated = record.text.length > WAKEUP_PREVIEW_LIMIT;
    const previewBody = isTruncated ? `${record.text.slice(0, WAKEUP_PREVIEW_LIMIT)}…（全文请调用 read_board{seqs:[${record.seq}]} 读取）` : record.text;
    const wakeupText = `[公共板新消息 #${record.seq}] @${record.author}${record.tag !== "note" ? ` [${record.tag}]` : ""}: ${previewBody}`;
    for (const targetName of wokeNames) {
      const targetMember = latestState.members.find((m) => m.name === targetName);
      const targetSid = targetMember?.role === "coordinator" ? rootAgent.id : targetMember?.sessionId ? brandString2(targetMember.sessionId) : void 0;
      if (targetName === "coordinator") {
        const headlessWaiter = this.headlessCoordWaiters.get(rootAgent.id);
        if (headlessWaiter !== void 0) {
          this.headlessCoordWaiters.delete(rootAgent.id);
          headlessWaiter.resolve();
          continue;
        }
      } else if (record.tag === "blocked" && (input.authorRole === "verifier" || input.authorRole === "critic")) {
        let rejectedTaskId;
        if (this.getConfig().autoAdvanceDag !== false) {
          const explicitTaskId = typeof input.meta?.taskId === "string" ? input.meta.taskId : void 0;
          const curState = this.store.getState(rootAgent.session) ?? latestState;
          const blockedTasks = curState.plan.filter((t) => explicitTaskId !== void 0 && t.id === explicitTaskId || t.owner?.toLowerCase() === targetName && (t.status === "verifying" || t.status === "in_progress"));
          if (blockedTasks.length > 0) {
            rejectedTaskId = blockedTasks[0].id;
            this.store.upsertPlan(
              rootAgent.session,
              latestState.handoffId,
              blockedTasks.map((t) => ({ ...t, status: "blocked", updatedAt: Date.now() })),
              false
            );
          }
        }
        try {
          await this.sessions.recordFailureAndEscalateIfNeeded(
            rootAgent,
            targetName,
            rejectedTaskId !== void 0 ? { taskId: rejectedTaskId } : void 0
          );
        } catch {
        }
      }
      try {
        const delivery = await this.sessions.dispatchMessage(
          rootAgent,
          targetName,
          wakeupText,
          input.author === "watchdog" ? "watchdog-nudge" : "board-wake",
          { fromSeq: record.seq, toSeq: record.seq }
        );
        if (delivery === "dispatched" && !isTruncated && targetSid !== void 0) {
          this.recordDeliveredSeq(targetSid, record.seq);
        }
      } catch {
      }
    }
    syncTriageExtras(this.telemetry, rootAgent.id, this.store.getState(rootAgent.session));
    this.events?.emit("board:posted", { sessionId: rootAgent.id, handoffId: latestState.handoffId, post: record, woke: wokeNames, ts: record.ts });
    return { record, woke: wokeNames };
  }
  async findUnlandedTreeMembers(rootAgent, state) {
    if (this.unlandedTreeChecker !== void 0) {
      return await this.unlandedTreeChecker(rootAgent, state);
    }
    return state.members.filter((m) => m.role !== "coordinator" && m.workspaceMode === "tree" && m.landed !== true && m.state !== "killed").map((m) => m.name);
  }
  async advanceDagOnLand(rootAgent, memberName, verified) {
    if (!verified || this.getConfig().autoAdvanceDag === false) {
      return { completedTaskIds: [], wokenTasks: [] };
    }
    const state = this.store.getState(rootAgent.session);
    if (state === null || state.plan.length === 0) return { completedTaskIds: [], wokenTasks: [] };
    const lowerName = memberName.toLowerCase();
    const now = Date.now();
    const prevReadyIds = new Set(state.plan.filter((t) => isTaskReady(t, state.plan)).map((t) => t.id));
    const completed = state.plan.filter((t) => t.owner?.toLowerCase() === lowerName && t.status !== "done").map((t) => ({ ...t, status: "done", updatedAt: now }));
    if (completed.length === 0) return { completedTaskIds: [], wokenTasks: [] };
    this.store.upsertPlan(rootAgent.session, state.handoffId, completed, false, now);
    this.sessions.resetMemberFailureCount(rootAgent.id, lowerName);
    const updatedState = this.store.getState(rootAgent.session) ?? state;
    const wokenTasks = [];
    const toStart = [];
    for (const t of updatedState.plan) {
      if (t.status !== "pending" || prevReadyIds.has(t.id) || !isTaskReady(t, updatedState.plan)) continue;
      if (t.owner && updatedState.members.some((m) => m.name === t.owner.toLowerCase() && m.state !== "killed")) {
        toStart.push({ ...t, status: "in_progress", updatedAt: now });
        wokenTasks.push({ taskId: t.id, owner: t.owner.toLowerCase() });
      }
    }
    if (toStart.length > 0) {
      this.store.upsertPlan(rootAgent.session, state.handoffId, toStart, false, now);
      for (const item of toStart) {
        const owner = item.owner.toLowerCase();
        await this.postMessage(rootAgent, {
          author: "watchdog",
          authorRole: "system",
          tag: "note",
          text: `@${owner} 前置任务已合入验证通过，下游任务 \`${item.id}\`（${item.title}）已自动解锁为进行中，请继续推进。`,
          meta: { taskId: item.id, autoUnlocked: true }
        });
      }
    }
    syncTriageExtras(this.telemetry, rootAgent.id, this.store.getState(rootAgent.session));
    return { completedTaskIds: completed.map((t) => t.id), wokenTasks };
  }
  controlDeps() {
    return {
      resolveRootAgent: (id) => this.resolveRootAgent(id),
      store: this.store,
      sessions: this.sessions,
      touchActivity: (id) => this.touchActivity(id),
      clearParked: (id) => this.clearParked(id),
      clearPostedOnWake: (id) => this.clearPostedOnWake(id),
      recordDeliveredSeq: (id, seq) => this.recordDeliveredSeq(id, seq)
    };
  }
  steerWorker(rootSessionId, memberName, message, channel) {
    return runSteerWorker(this.controlDeps(), rootSessionId, memberName, message, channel);
  }
  rejectAndRetryWorker(rootSessionId, memberName, reason, forceBoostOrOptions) {
    return runRejectAndRetryWorker(this.controlDeps(), rootSessionId, memberName, reason, forceBoostOrOptions);
  }
  async swarmWait(rootAgent, callerAgent, memberName, since, mentionsOnly, exec) {
    const state = this.store.getState(rootAgent.session);
    if (state === null) throw new Error("dsh-swarm: 当前会话没有活跃的 /handoff 协作");
    const allPosts = await this.store.readAllBoardPosts(rootAgent.session, state.handoffId);
    const freshState = this.store.getState(rootAgent.session);
    if (freshState === null || freshState.status !== "active") {
      this.clearParked(callerAgent.id);
      return { wokeImmediately: false, headSeq: freshState?.boardHeadSeq ?? state.boardHeadSeq, posts: [] };
    }
    const cursor = this.getDeliveredCursor(callerAgent.id);
    const effectiveSince = since === void 0 || !Number.isFinite(since) ? cursor : Math.min(Math.max(0, Math.trunc(since)), cursor);
    const lowerName = memberName.toLowerCase();
    const unread = mergeAndFilterUnreadPosts(allPosts, freshState.board, effectiveSince, lowerName, mentionsOnly);
    if (unread.length > 0) {
      this.clearParked(callerAgent.id);
      this.recordDeliveredSeq(callerAgent.id, unread[unread.length - 1].seq);
      return { wokeImmediately: true, headSeq: freshState.boardHeadSeq, posts: unread };
    }
    const isHeadlessOneShot = this.ctx.get("appExit") !== void 0 && this.ctx.get("webServer") === void 0;
    if (lowerName === "coordinator" && isHeadlessOneShot) {
      this.telemetry?.recordTurnIdle(rootAgent.id, lowerName);
      this.store.patchMember(rootAgent.session, freshState.handoffId, lowerName, {
        state: "waiting",
        wakeMode: mentionsOnly ? "mentions" : "all",
        waitSince: effectiveSince
      });
      await new Promise((resolve15, reject) => {
        const onAbort = () => {
          this.headlessCoordWaiters.delete(rootAgent.id);
          reject(exec.signal.reason ?? new Error("dsh-swarm: headless coordinator swarm_wait aborted"));
        };
        if (exec.signal.aborted) {
          onAbort();
          return;
        }
        exec.signal.addEventListener("abort", onAbort, { once: true });
        this.headlessCoordWaiters.set(rootAgent.id, {
          resolve: () => {
            exec.signal.removeEventListener("abort", onAbort);
            this.headlessCoordWaiters.delete(rootAgent.id);
            resolve15();
          },
          reject: (err) => {
            exec.signal.removeEventListener("abort", onAbort);
            this.headlessCoordWaiters.delete(rootAgent.id);
            reject(err);
          }
        });
      });
      const beforeReadState = this.store.getState(rootAgent.session) ?? state;
      const latestPosts = await this.store.readAllBoardPosts(rootAgent.session, beforeReadState.handoffId);
      const freshAfterWake = this.store.getState(rootAgent.session) ?? beforeReadState;
      const freshUnread = mergeAndFilterUnreadPosts(latestPosts, freshAfterWake.board, effectiveSince, lowerName, mentionsOnly);
      if (freshUnread.length > 0) this.recordDeliveredSeq(callerAgent.id, freshUnread[freshUnread.length - 1].seq);
      this.telemetry?.recordTurnStart(rootAgent.id, lowerName);
      this.store.patchMember(rootAgent.session, freshAfterWake.handoffId, lowerName, { state: "working" });
      return { wokeImmediately: true, headSeq: freshAfterWake.boardHeadSeq, posts: freshUnread };
    }
    this.parkedWaiters.set(callerAgent.id, { memberName: lowerName, rootSessionId: rootAgent.id, since: effectiveSince, mentionsOnly });
    this.stopGateNudges.set(callerAgent.id, 0);
    this.telemetry?.recordTurnIdle(rootAgent.id, lowerName);
    this.store.patchMember(rootAgent.session, freshState.handoffId, lowerName, {
      state: "waiting",
      wakeMode: mentionsOnly ? "mentions" : "all",
      waitSince: effectiveSince
    });
    exec.concludeTurn();
    return { wokeImmediately: false, headSeq: freshState.boardHeadSeq, posts: [] };
  }
  installStopGate(agentCtx, rootAgent, memberName) {
    return installStopGateViaGateway({
      hooks: this.hooks,
      ctx: this.ctx,
      agentCtx,
      rootAgent,
      memberName,
      store: this.store,
      isParked: (id) => this.isParkedOnSwarmWait(id),
      clearParked: (id) => this.clearParked(id),
      postedSinceWake: this.postedSinceWake,
      stopGateNudges: this.stopGateNudges,
      parkedWaiters: this.parkedWaiters,
      cleanupAgent: (id) => this.cleanupAgent(id)
    });
  }
  startWatchdog() {
    return this.ctx.effect(() => {
      const intervalMs = Math.max(2e3, this.getConfig().watchdogIntervalMs);
      const timer = setInterval(() => {
        if (!this.watchdogRunning) void this.tickWatchdog().catch(() => {
        });
      }, intervalMs);
      timer.unref?.();
      return () => {
        clearInterval(timer);
      };
    });
  }
  async tickWatchdog(now = Date.now()) {
    if (this.watchdogRunning || !this.store.isReady()) return;
    this.watchdogRunning = true;
    try {
      await sweepWatchdogRoots({
        activeRoots: this.activeRoots,
        store: this.store,
        sessions: this.sessions,
        telemetry: this.telemetry,
        getConfig: this.getConfig,
        headlessCoordWaiters: this.headlessCoordWaiters,
        onBudgetExceeded: this.options.onBudgetExceeded,
        postMessage: (rootAgent, input) => this.postMessage(rootAgent, input),
        now
      });
    } finally {
      this.watchdogRunning = false;
    }
  }
  dispose() {
    if (this.ownsHooks) this.hooks.dispose();
  }
};

// src/modules/store-board/store.ts
import { pluginRecordOf as pluginRecordOf3 } from "@deepseek-ai/dsh-session-store";

// src/modules/store-board/state-projection.ts
import { pluginRecordOf } from "@deepseek-ai/dsh-session-store";
function applyMetricsDelta(metrics, delta) {
  if (delta === void 0) return metrics;
  return {
    ...metrics,
    turnsUsed: Math.max(0, metrics.turnsUsed + (delta.turnsUsed ?? 0)),
    boostEscalations: Math.max(0, metrics.boostEscalations + (delta.boostEscalations ?? 0)),
    failovers: Math.max(0, metrics.failovers + (delta.failovers ?? 0)),
    stallNudges: Math.max(0, metrics.stallNudges + (delta.stallNudges ?? 0))
  };
}
function applyMemberPatchFields(member, patch, ts) {
  const next = {
    ...member,
    ...patch.state !== void 0 ? { state: patch.state } : {},
    ...patch.tier !== void 0 ? { tier: patch.tier } : {},
    ...patch.model !== void 0 ? { model: patch.model } : {},
    ...patch.boostEffective !== void 0 ? { boostEffective: patch.boostEffective } : {},
    ...patch.agentRuntime !== void 0 ? { agentRuntime: patch.agentRuntime } : {},
    ...patch.agentEnv !== void 0 ? { agentEnv: patch.agentEnv } : {},
    ...patch.externalSessionId !== void 0 ? { externalSessionId: patch.externalSessionId } : {},
    ...patch.routeProvider !== void 0 ? { routeProvider: patch.routeProvider } : {},
    ...patch.routeModel !== void 0 ? { routeModel: patch.routeModel } : {},
    ...patch.stickyRouteKey !== void 0 && patch.stickyRouteKey !== "" ? { stickyRouteKey: patch.stickyRouteKey } : {},
    ...patch.contextMode !== void 0 ? { contextMode: patch.contextMode } : {},
    ...patch.wakeMode !== void 0 ? { wakeMode: patch.wakeMode } : {},
    ...patch.waitSince !== void 0 ? { waitSince: patch.waitSince } : {},
    ...patch.lastPostedSeq !== void 0 ? { lastPostedSeq: patch.lastPostedSeq } : {},
    ...patch.landed !== void 0 ? { landed: patch.landed } : {},
    ...patch.lastLandId !== void 0 ? { lastLandId: patch.lastLandId } : {},
    ...patch.killReason !== void 0 ? { killReason: patch.killReason } : {},
    ...patch.ownedPaths !== void 0 ? { ownedPaths: [...patch.ownedPaths] } : {},
    ...patch.workspaceMode !== void 0 ? { workspaceMode: patch.workspaceMode } : {},
    ...patch.workspacePath !== void 0 ? { workspacePath: patch.workspacePath } : {},
    ...patch.baseSha !== void 0 ? { baseSha: patch.baseSha } : {},
    updatedAt: ts
  };
  if (patch.stickyRouteKey === "") {
    const { stickyRouteKey: _cleared, ...withoutSticky } = next;
    return withoutSticky;
  }
  return next;
}
function markRollbackInEntries(entries, landId, ts) {
  if (!entries || entries.length === 0) return { next: entries ? [...entries] : void 0, changed: false };
  let changed = false;
  const next = entries.map((e) => {
    if (e.landId !== landId || e.rolledBack === true) return e;
    changed = true;
    return { ...e, rolledBack: true, rolledBackAt: ts };
  });
  return { next, changed };
}
var swarmProjectionStateSchema = swarmStateViewSchema.nullable();
function applySwarmDelta(state, delta) {
  if (state === null || state.handoffId !== delta.handoffId) {
    if (delta.op !== "status") return state;
    return {
      handoffId: delta.handoffId,
      status: delta.status,
      mode: delta.mode ?? "swarm",
      title: delta.title ?? "",
      objective: delta.objective ?? "",
      members: [],
      plan: [],
      boardHeadSeq: 0,
      truncatedBeforeSeq: 0,
      board: [],
      metrics: { turnsUsed: 0, boostEscalations: 0, failovers: 0, stallNudges: 0 },
      updatedAt: delta.ts
    };
  }
  const nextUpdatedAt = Math.max(state.updatedAt, delta.ts);
  switch (delta.op) {
    case "status":
      return {
        ...state,
        status: delta.status,
        ...delta.mode !== void 0 ? { mode: delta.mode } : {},
        ...delta.title !== void 0 ? { title: delta.title } : {},
        ...delta.objective !== void 0 ? { objective: delta.objective } : {},
        updatedAt: nextUpdatedAt
      };
    case "member_upsert": {
      const targetName = delta.member.name.toLowerCase();
      const idx = state.members.findIndex((m) => m.name.toLowerCase() === targetName);
      const nextMembers = idx === -1 ? [...state.members, delta.member] : state.members.map((m, i) => i === idx ? delta.member : m);
      return {
        ...state,
        members: nextMembers,
        metrics: applyMetricsDelta(state.metrics, delta.metricsDelta),
        updatedAt: nextUpdatedAt
      };
    }
    case "member_patch": {
      const targetName = delta.name.toLowerCase();
      const idx = state.members.findIndex((m) => m.name.toLowerCase() === targetName);
      if (idx === -1) {
        if (delta.metricsDelta === void 0) return state;
        return {
          ...state,
          metrics: applyMetricsDelta(state.metrics, delta.metricsDelta),
          updatedAt: nextUpdatedAt
        };
      }
      const nextMembers = state.members.map(
        (m, i) => i === idx ? applyMemberPatchFields(m, delta.patch, delta.ts) : m
      );
      return {
        ...state,
        members: nextMembers,
        metrics: applyMetricsDelta(state.metrics, delta.metricsDelta),
        updatedAt: nextUpdatedAt
      };
    }
    case "plan_upsert":
      return {
        ...state,
        plan: mergePlanTasks(state.plan, delta.items, delta.replaceAll === true),
        updatedAt: nextUpdatedAt
      };
    case "land_record": {
      const entry = delta.entry;
      const targetName = entry.member.toLowerCase();
      const prevHistory = state.landHistory ?? [];
      const nextHistory = [...prevHistory, entry];
      const nextMembers = state.members.map((m) => {
        if (m.name.toLowerCase() !== targetName) return m;
        return {
          ...m,
          landed: true,
          lastLandId: entry.landId,
          landHistory: [...m.landHistory ?? [], entry],
          updatedAt: delta.ts
        };
      });
      return {
        ...state,
        members: nextMembers,
        landHistory: nextHistory,
        updatedAt: nextUpdatedAt
      };
    }
    case "land_rollback": {
      const histResult = markRollbackInEntries(state.landHistory, delta.landId, delta.ts);
      const targetName = delta.member?.toLowerCase();
      let anyMemberChanged = false;
      const nextMembers = state.members.map((m) => {
        const ownsEntry = targetName !== void 0 && m.name.toLowerCase() === targetName || (m.landHistory?.some((e) => e.landId === delta.landId) ?? false);
        if (!ownsEntry) return m;
        const memberHist = markRollbackInEntries(m.landHistory, delta.landId, delta.ts);
        const remaining = (memberHist.next ?? []).filter((e) => e.rolledBack !== true);
        const nextLanded = remaining.length > 0;
        const nextLastLandId = remaining.length > 0 ? remaining[remaining.length - 1].landId : void 0;
        const landedChanged = m.landed !== nextLanded || m.lastLandId !== nextLastLandId;
        if (!memberHist.changed && !landedChanged) return m;
        anyMemberChanged = true;
        const updated = {
          ...m,
          landed: nextLanded,
          ...memberHist.next !== void 0 ? { landHistory: memberHist.next } : {},
          updatedAt: delta.ts
        };
        if (nextLastLandId !== void 0) updated.lastLandId = nextLastLandId;
        else delete updated.lastLandId;
        return updated;
      });
      if (!histResult.changed && !anyMemberChanged) return state;
      return {
        ...state,
        members: nextMembers,
        ...histResult.next !== void 0 ? { landHistory: histResult.next } : {},
        updatedAt: nextUpdatedAt
      };
    }
    case "metrics_sync": {
      const nextMetrics = {
        ...applyMetricsDelta(state.metrics, delta.metricsDelta),
        ...delta.tokenUsage !== void 0 ? { tokenUsage: delta.tokenUsage } : {},
        ...delta.cacheHitRate !== void 0 ? { cacheHitRate: delta.cacheHitRate } : {},
        ...delta.boostShare !== void 0 ? { boostShare: delta.boostShare } : {},
        ...delta.budgetPct !== void 0 ? { budgetPct: delta.budgetPct } : {}
      };
      return {
        ...state,
        metrics: nextMetrics,
        updatedAt: nextUpdatedAt
      };
    }
    case "awaiting_human":
      return {
        ...state,
        awaitingHuman: delta.awaitingHuman,
        updatedAt: nextUpdatedAt
      };
  }
}
function applySwarmEvent(state, event) {
  const record = pluginRecordOf(event);
  if (record === void 0) return state;
  if (record.type === ROSTER_RECORD_TYPE) {
    const parsed = rosterSnapshotRecordSchema.safeParse(record.data);
    if (!parsed.success) return state;
    const snap = parsed.data;
    const sameHandoff = state !== null && state.handoffId === snap.handoffId;
    const landHistory = snap.landHistory ?? (sameHandoff ? state.landHistory : void 0);
    const awaitingHuman = snap.awaitingHuman !== void 0 ? snap.awaitingHuman : sameHandoff ? state.awaitingHuman : void 0;
    return {
      handoffId: snap.handoffId,
      status: snap.status,
      mode: snap.mode,
      title: snap.title,
      objective: snap.objective,
      members: snap.members,
      plan: snap.plan,
      boardHeadSeq: sameHandoff ? state.boardHeadSeq : 0,
      truncatedBeforeSeq: sameHandoff ? state.truncatedBeforeSeq : 0,
      board: sameHandoff ? state.board : [],
      metrics: snap.metrics,
      ...landHistory !== void 0 ? { landHistory } : {},
      ...awaitingHuman !== void 0 ? { awaitingHuman } : {},
      updatedAt: snap.updatedAt
    };
  }
  if (record.type === DELTA_RECORD_TYPE) {
    const parsed = swarmDeltaRecordSchema.safeParse(record.data);
    if (!parsed.success) return state;
    return applySwarmDelta(state, parsed.data);
  }
  if (record.type === BOARD_RECORD_TYPE) {
    const parsed = boardRecordSchema.safeParse(record.data);
    if (!parsed.success) return state;
    const post = parsed.data;
    if (state === null || state.handoffId !== post.handoffId) {
      return {
        handoffId: post.handoffId,
        status: "active",
        mode: "swarm",
        title: "",
        objective: "",
        members: [],
        plan: [],
        boardHeadSeq: post.seq,
        truncatedBeforeSeq: 0,
        board: [post],
        metrics: { turnsUsed: 0, boostEscalations: 0, failovers: 0, stallNudges: 0 },
        updatedAt: post.ts
      };
    }
    const nextBoard = state.board.length >= BOARD_WIRE_LIMIT ? [...state.board.slice(state.board.length - BOARD_WIRE_LIMIT + 1), post] : [...state.board, post];
    const truncatedBeforeSeq = nextBoard.length > 0 && nextBoard[0].seq > 1 ? nextBoard[0].seq : state.truncatedBeforeSeq;
    return {
      ...state,
      boardHeadSeq: Math.max(state.boardHeadSeq, post.seq),
      truncatedBeforeSeq,
      board: nextBoard,
      updatedAt: Math.max(state.updatedAt, post.ts)
    };
  }
  return state;
}
var swarmProjectionDefinition = {
  key: PROJECTION_KEY,
  stateVersion: 2,
  stateSchema: swarmProjectionStateSchema,
  init: () => null,
  apply: applySwarmEvent,
  wire: {
    summary: false,
    viewSchema: swarmProjectionStateSchema,
    view: (state) => state
  }
};

// src/modules/store-board/summary-projection.ts
import { pluginRecordOf as pluginRecordOf2 } from "@deepseek-ai/dsh-session-store";
import { z as z4 } from "zod";
var summaryMemberMetaSchema = z4.object({
  role: memberRoleSchema,
  state: memberStateSchema,
  workspaceMode: workspaceModeSchema,
  landed: z4.boolean(),
  activeLandIds: z4.array(z4.string())
});
var swarmSummaryInternalSchema = z4.object({
  handoffId: z4.string().min(1),
  status: handoffStatusSchema,
  mode: handoffModeSchema,
  title: z4.string(),
  members: z4.record(z4.string(), summaryMemberMetaSchema),
  plan: z4.record(z4.string(), taskStatusSchema),
  awaitingHuman: awaitingHumanSchema.nullable(),
  tokenTotals: tokenTotalsSchema,
  budgetPct: z4.number().nonnegative(),
  updatedAt: z4.number(),
  view: swarmSummaryViewSchema
}).nullable();
function buildSummaryViewFromInternal(handoffId, status, mode, title, members, plan, awaitingHuman, tokenTotals, budgetPct, updatedAt) {
  let activeCount = 0;
  let waitingCount = 0;
  let unlandedCount = 0;
  for (const m of Object.values(members)) {
    if (m.state === "killed") continue;
    if (m.state === "working") activeCount += 1;
    else if (m.state === "waiting") waitingCount += 1;
    if (m.role !== "coordinator" && m.workspaceMode === "tree" && !m.landed) {
      unlandedCount += 1;
    }
  }
  let blockedCount = 0;
  let doneTasks = 0;
  const planValues = Object.values(plan);
  for (const st of planValues) {
    if (st === "blocked") blockedCount += 1;
    if (st === "done") doneTasks += 1;
  }
  return {
    handoffId,
    status,
    mode,
    title,
    activeCount,
    waitingCount,
    blockedCount,
    unlandedCount,
    doneTasks,
    totalTasks: planValues.length,
    awaitingHuman,
    tokenTotals,
    budgetPct,
    updatedAt
  };
}
function applySwarmSummaryEvent(state, event) {
  const record = pluginRecordOf2(event);
  if (record === void 0) return state;
  if (record.type === ROSTER_RECORD_TYPE) {
    const parsed = rosterSnapshotRecordSchema.safeParse(record.data);
    if (!parsed.success) return state;
    const snap = parsed.data;
    const sameHandoff = state !== null && state.handoffId === snap.handoffId;
    const members = {};
    for (const m of snap.members) {
      members[m.name.toLowerCase()] = {
        role: m.role,
        state: m.state,
        workspaceMode: m.workspaceMode,
        landed: m.landed === true,
        activeLandIds: (m.landHistory ?? []).filter((e) => e.rolledBack !== true).map((e) => e.landId)
      };
    }
    const plan = {};
    for (const t of snap.plan) plan[t.id] = t.status;
    const awaitingHuman = snap.awaitingHuman !== void 0 ? snap.awaitingHuman : sameHandoff ? state.awaitingHuman : null;
    const tokenTotals = snap.metrics.tokenUsage ?? (sameHandoff ? state.tokenTotals : { ...EMPTY_TOKEN_TOTALS });
    const budgetPct = snap.metrics.budgetPct ?? (sameHandoff ? state.budgetPct : 0);
    const view = buildSummaryViewFromInternal(
      snap.handoffId,
      snap.status,
      snap.mode,
      snap.title,
      members,
      plan,
      awaitingHuman,
      tokenTotals,
      budgetPct,
      snap.updatedAt
    );
    return {
      handoffId: snap.handoffId,
      status: snap.status,
      mode: snap.mode,
      title: snap.title,
      members,
      plan,
      awaitingHuman,
      tokenTotals,
      budgetPct,
      updatedAt: snap.updatedAt,
      view
    };
  }
  if (record.type === DELTA_RECORD_TYPE) {
    const parsed = swarmDeltaRecordSchema.safeParse(record.data);
    if (!parsed.success) return state;
    const delta = parsed.data;
    if (state === null || state.handoffId !== delta.handoffId) {
      if (delta.op !== "status") return state;
      const mode2 = delta.mode ?? "swarm";
      const title2 = delta.title ?? "";
      const tokenTotals2 = { ...EMPTY_TOKEN_TOTALS };
      const view2 = buildSummaryViewFromInternal(
        delta.handoffId,
        delta.status,
        mode2,
        title2,
        {},
        {},
        null,
        tokenTotals2,
        0,
        delta.ts
      );
      return {
        handoffId: delta.handoffId,
        status: delta.status,
        mode: mode2,
        title: title2,
        members: {},
        plan: {},
        awaitingHuman: null,
        tokenTotals: tokenTotals2,
        budgetPct: 0,
        updatedAt: delta.ts,
        view: view2
      };
    }
    let status = state.status;
    let mode = state.mode;
    let title = state.title;
    let members = state.members;
    let plan = state.plan;
    let awaitingHuman = state.awaitingHuman;
    let tokenTotals = state.tokenTotals;
    let budgetPct = state.budgetPct;
    const updatedAt = Math.max(state.updatedAt, delta.ts);
    switch (delta.op) {
      case "status":
        status = delta.status;
        if (delta.mode !== void 0) mode = delta.mode;
        if (delta.title !== void 0) title = delta.title;
        break;
      case "member_upsert": {
        const key = delta.member.name.toLowerCase();
        members = {
          ...members,
          [key]: {
            role: delta.member.role,
            state: delta.member.state,
            workspaceMode: delta.member.workspaceMode,
            landed: delta.member.landed === true,
            activeLandIds: (delta.member.landHistory ?? []).filter((e) => e.rolledBack !== true).map((e) => e.landId)
          }
        };
        break;
      }
      case "member_patch": {
        const key = delta.name.toLowerCase();
        const prev = members[key];
        if (prev === void 0) return state;
        const nextState = delta.patch.state ?? prev.state;
        const nextMode = delta.patch.workspaceMode ?? prev.workspaceMode;
        const nextLanded = delta.patch.landed ?? prev.landed;
        if (nextState === prev.state && nextMode === prev.workspaceMode && nextLanded === prev.landed) {
          return state;
        }
        members = { ...members, [key]: { ...prev, state: nextState, workspaceMode: nextMode, landed: nextLanded } };
        break;
      }
      case "plan_upsert": {
        if (delta.replaceAll === true) {
          const nextPlan = {};
          for (const item of delta.items) nextPlan[item.id] = item.status;
          plan = nextPlan;
        } else {
          let changed = false;
          const nextPlan = { ...plan };
          for (const item of delta.items) {
            if (nextPlan[item.id] !== item.status) {
              nextPlan[item.id] = item.status;
              changed = true;
            }
          }
          if (!changed) return state;
          plan = nextPlan;
        }
        break;
      }
      case "land_record": {
        const key = delta.entry.member.toLowerCase();
        const prev = members[key];
        if (prev === void 0) return state;
        members = {
          ...members,
          [key]: { ...prev, landed: true, activeLandIds: [...prev.activeLandIds, delta.entry.landId] }
        };
        break;
      }
      case "land_rollback": {
        const nextMembers = { ...members };
        let changed = false;
        for (const [key, prev] of Object.entries(members)) {
          if (!prev.activeLandIds.includes(delta.landId) && key !== delta.member?.toLowerCase()) continue;
          const remaining = prev.activeLandIds.filter((id) => id !== delta.landId);
          const nextLanded = remaining.length > 0;
          if (remaining.length === prev.activeLandIds.length && nextLanded === prev.landed) continue;
          nextMembers[key] = { ...prev, landed: nextLanded, activeLandIds: remaining };
          changed = true;
        }
        if (!changed) return state;
        members = nextMembers;
        break;
      }
      case "metrics_sync":
        if (delta.tokenUsage === void 0 && delta.budgetPct === void 0) return state;
        if (delta.tokenUsage !== void 0) tokenTotals = delta.tokenUsage;
        if (delta.budgetPct !== void 0) budgetPct = delta.budgetPct;
        break;
      case "awaiting_human":
        awaitingHuman = delta.awaitingHuman;
        break;
    }
    const view = buildSummaryViewFromInternal(
      state.handoffId,
      status,
      mode,
      title,
      members,
      plan,
      awaitingHuman,
      tokenTotals,
      budgetPct,
      updatedAt
    );
    return {
      handoffId: state.handoffId,
      status,
      mode,
      title,
      members,
      plan,
      awaitingHuman,
      tokenTotals,
      budgetPct,
      updatedAt,
      view
    };
  }
  return state;
}
var swarmSummaryProjectionDefinition = {
  key: SUMMARY_PROJECTION_KEY,
  stateVersion: 1,
  stateSchema: swarmSummaryInternalSchema,
  init: () => null,
  apply: applySwarmSummaryEvent,
  wire: {
    summary: true,
    viewSchema: swarmSummaryViewSchema.nullable(),
    view: (state) => state?.view ?? null
  }
};

// src/modules/store-board/store.ts
function normalizeDoubleEscapedNewlines(text) {
  if (!text.includes("\\n") || text.includes("\n")) return text;
  let out = "";
  let i = 0;
  while (i < text.length) {
    if (text[i] === "`") {
      let tickLen = 1;
      while (i + tickLen < text.length && text[i + tickLen] === "`") tickLen += 1;
      const fence = "`".repeat(tickLen);
      let search = i + tickLen;
      let close = -1;
      while (search < text.length) {
        const hit = text.indexOf(fence, search);
        if (hit === -1) break;
        const prevTick = hit > 0 && text[hit - 1] === "`";
        const nextTick = hit + tickLen < text.length && text[hit + tickLen] === "`";
        if (!prevTick && !nextTick) {
          close = hit;
          break;
        }
        search = hit + 1;
      }
      if (close !== -1) {
        out += text.slice(i, close + tickLen);
        i = close + tickLen;
      } else {
        out += fence;
        i += tickLen;
      }
      continue;
    }
    if (text[i] === "\\") {
      let bs = 1;
      while (i + bs < text.length && text[i + bs] === "\\") bs += 1;
      if (bs % 2 === 1 && text[i + bs] === "n") {
        out += "\\".repeat(bs - 1) + "\n";
        i += bs + 1;
      } else {
        out += "\\".repeat(bs);
        i += bs;
      }
      continue;
    }
    out += text[i];
    i += 1;
  }
  return out;
}
var SwarmStore = class {
  constructor(ctx, events) {
    this.ctx = ctx;
    this.events = events;
  }
  handle;
  summaryHandle;
  async init() {
    if (this.handle !== void 0) return this.handle;
    this.handle = await this.ctx.sessionProjections.register(swarmProjectionDefinition);
    this.summaryHandle = await this.ctx.sessionProjections.register(swarmSummaryProjectionDefinition);
    return this.handle;
  }
  async dispose() {
    const h = this.handle;
    const sh = this.summaryHandle;
    this.handle = void 0;
    this.summaryHandle = void 0;
    if (sh !== void 0) await sh.dispose();
    if (h !== void 0) await h.dispose();
  }
  isReady() {
    return this.handle !== void 0;
  }
  getState(session) {
    if (this.handle === void 0) {
      throw new Error("dsh-swarm: SwarmStore.init() must be called before getState()");
    }
    return this.handle.stateOf(session);
  }
  getSummaryView(session, overrides) {
    if (this.handle === void 0) {
      throw new Error("dsh-swarm: SwarmStore.init() must be called before getSummaryView()");
    }
    const base = this.summaryHandle?.stateOf(session)?.view ?? null;
    if (base !== null) {
      if (overrides === void 0) return base;
      return {
        ...base,
        awaitingHuman: overrides.awaitingHuman !== void 0 ? overrides.awaitingHuman : base.awaitingHuman,
        tokenTotals: overrides.tokenTotals ?? base.tokenTotals,
        budgetPct: overrides.budgetPct ?? base.budgetPct
      };
    }
    const full = this.handle.stateOf(session);
    return full !== null ? computeSwarmSummaryView(full, overrides) : null;
  }
  appendBoardPost(session, input) {
    const current = this.getState(session);
    const nextSeq = input.seq ?? (current?.handoffId === input.handoffId ? current.boardHeadSeq : 0) + 1;
    return writeBoardRecord(session, {
      ...input,
      text: normalizeDoubleEscapedNewlines(input.text),
      seq: nextSeq
    }).record;
  }
  saveRoster(session, input) {
    const record = writeRosterSnapshot(session, input).record;
    this.events?.emit("handoff:started", {
      sessionId: session.id,
      handoffId: record.handoffId,
      mode: record.mode,
      objective: record.objective,
      ts: record.updatedAt
    });
    return record;
  }
  appendDelta(session, delta) {
    return writeDeltaRecord(session, delta).record;
  }
  updateStatus(session, handoffId, status, extra, ts = Date.now()) {
    const delta = this.appendDelta(session, {
      v: 1,
      handoffId,
      op: "status",
      status,
      ...extra?.mode !== void 0 ? { mode: extra.mode } : {},
      ...extra?.title !== void 0 ? { title: extra.title } : {},
      ...extra?.objective !== void 0 ? { objective: extra.objective } : {},
      ts
    });
    this.events?.emit("handoff:status", { sessionId: session.id, handoffId, status, ts });
    return delta;
  }
  upsertMember(session, handoffId, member, metricsDelta, ts = Date.now()) {
    const delta = this.appendDelta(session, {
      v: 1,
      handoffId,
      op: "member_upsert",
      member,
      ...metricsDelta !== void 0 ? { metricsDelta } : {},
      ts
    });
    this.events?.emit("member:added", { sessionId: session.id, handoffId, member, ts });
    return delta;
  }
  patchMember(session, handoffId, name2, patch, metricsDelta, ts = Date.now()) {
    const lower = name2.toLowerCase();
    const delta = this.appendDelta(session, {
      v: 1,
      handoffId,
      op: "member_patch",
      name: lower,
      patch,
      ...metricsDelta !== void 0 ? { metricsDelta } : {},
      ts
    });
    if (patch.state === "killed") {
      this.events?.emit("member:killed", {
        sessionId: session.id,
        handoffId,
        name: lower,
        reason: patch.killReason,
        ts
      });
    } else {
      this.events?.emit("member:updated", { sessionId: session.id, handoffId, name: lower, patch, ts });
    }
    return delta;
  }
  upsertPlan(session, handoffId, items, replaceAll = false, ts = Date.now()) {
    const delta = this.appendDelta(session, {
      v: 1,
      handoffId,
      op: "plan_upsert",
      items: [...items],
      ...replaceAll ? { replaceAll: true } : {},
      ts
    });
    const state = this.getState(session);
    if (state !== null) {
      this.events?.emit("plan:updated", { sessionId: session.id, handoffId, plan: state.plan, ts });
    }
    return delta;
  }
  recordLand(session, handoffId, entry, ts = Date.now()) {
    return this.appendDelta(session, { v: 1, handoffId, op: "land_record", entry, ts });
  }
  recordRollback(session, handoffId, landId, member, ts = Date.now()) {
    return this.appendDelta(session, {
      v: 1,
      handoffId,
      op: "land_rollback",
      landId,
      ...member !== void 0 ? { member: member.toLowerCase() } : {},
      ts
    });
  }
  syncMetrics(session, handoffId, payload, ts = Date.now()) {
    return this.appendDelta(session, {
      v: 1,
      handoffId,
      op: "metrics_sync",
      ...payload.metricsDelta !== void 0 ? { metricsDelta: payload.metricsDelta } : {},
      ...payload.tokenUsage !== void 0 ? { tokenUsage: payload.tokenUsage } : {},
      ...payload.cacheHitRate !== void 0 ? { cacheHitRate: payload.cacheHitRate } : {},
      ...payload.boostShare !== void 0 ? { boostShare: payload.boostShare } : {},
      ...payload.budgetPct !== void 0 ? { budgetPct: payload.budgetPct } : {},
      ts
    });
  }
  setAwaitingHuman(session, handoffId, awaitingHuman, ts = Date.now()) {
    const delta = this.appendDelta(session, { v: 1, handoffId, op: "awaiting_human", awaitingHuman, ts });
    this.events?.emit("human:awaiting", { sessionId: session.id, awaiting: awaitingHuman, ts });
    return delta;
  }
  recordTaskFailure(session, taskId, now = Date.now()) {
    const state = this.getState(session);
    if (state === null) return { task: void 0, shouldEscalateBoost: false };
    const result = applyTaskFailureAttempt(state.plan, taskId, now);
    if (result.task === void 0) return { task: void 0, shouldEscalateBoost: false };
    this.upsertPlan(session, state.handoffId, [result.task], false, now);
    return { task: result.task, shouldEscalateBoost: result.shouldEscalateBoost };
  }
  reconcileAfterRestart(session, liveMemberNames = /* @__PURE__ */ new Set()) {
    const state = this.getState(session);
    if (state === null) {
      return { recovered: false, state: null, stoppedMembers: [] };
    }
    const now = Date.now();
    const stoppedMembers = [];
    for (const member of state.members) {
      if (member.state === "killed") continue;
      if (member.role === "coordinator") {
        if (member.state === "working") {
          this.patchMember(session, state.handoffId, member.name, { state: "waiting" }, void 0, now);
        }
        continue;
      }
      if (liveMemberNames.has(member.name)) continue;
      if (member.state === "working" || member.state === "waiting") {
        this.patchMember(session, state.handoffId, member.name, { state: "stopped" }, void 0, now);
        stoppedMembers.push({ ...member, state: "stopped", updatedAt: now });
      }
    }
    const updatedState = this.getState(session);
    return {
      recovered: updatedState !== null && (updatedState.status === "active" || updatedState.status === "paused"),
      state: updatedState,
      stoppedMembers
    };
  }
  async readAllBoardPosts(session, handoffId) {
    const state = this.getState(session);
    const targetHandoff = handoffId ?? state?.handoffId;
    if (!targetHandoff) return [];
    if (state !== null && state.handoffId === targetHandoff && state.truncatedBeforeSeq === 0) {
      return [...state.board];
    }
    const events = await session.readEvents();
    const posts = [];
    for (const event of events) {
      const rec = pluginRecordOf3(event);
      if (rec?.type !== BOARD_RECORD_TYPE) continue;
      const parsed = boardRecordSchema.safeParse(rec.data);
      if (parsed.success && parsed.data.handoffId === targetHandoff) {
        posts.push(parsed.data);
      }
    }
    return posts;
  }
  async getBoardPage(session, beforeSeq, limit = 50) {
    const safeLimit = typeof limit === "number" && Number.isFinite(limit) ? Math.trunc(limit) : 50;
    const capped = Math.max(1, Math.min(safeLimit, 200));
    const safeBeforeSeq = typeof beforeSeq === "number" && Number.isFinite(beforeSeq) ? beforeSeq : void 0;
    const all = await this.readAllBoardPosts(session);
    const filtered = safeBeforeSeq !== void 0 ? all.filter((p) => p.seq < safeBeforeSeq) : all;
    const start = Math.max(0, filtered.length - capped);
    return { posts: filtered.slice(start), hasMore: start > 0 };
  }
};

// src/modules/store-board/index.ts
var STORE_TOKEN = createServiceToken("swarm.store");
var BOARD_TOKEN = createServiceToken("swarm.board");
var UNBOUND_SESSION_PORT = {
  registerRoot: () => {
  },
  unregisterRoot: () => {
  },
  dispatchMessage: async () => "queued",
  steerMember: async () => "queued",
  recordFailureAndEscalateIfNeeded: async () => ({ escalated: false, attempts: 0 }),
  resetMemberFailureCount: () => {
  },
  pauseAllForRoot: async () => {
  },
  getLiveWorker: () => void 0
};
function createStoreBoardModule() {
  let store;
  let board;
  return {
    id: "store-board",
    dependsOn: [],
    description: "Durable JSONL store, dual projections (dshSwarm + dshSwarmSummary), public board runtime, stop-gate, and 2-tier watchdog.",
    async setup(kctx) {
      store = new SwarmStore(kctx.ctx, kctx.events);
      await store.init();
      board = new SwarmBoardRuntime(
        kctx.ctx,
        store,
        UNBOUND_SESSION_PORT,
        () => kctx.getConfig(),
        void 0,
        { hooks: kctx.hooks, events: kctx.events }
      );
      kctx.provide(STORE_TOKEN, store);
      kctx.provide(BOARD_TOKEN, board);
      kctx.onDispose(async () => {
        board?.dispose();
        board = void 0;
        if (store !== void 0) {
          await store.dispose();
          store = void 0;
        }
      });
    }
  };
}

// src/modules/telemetry-sse/gates.ts
import { randomUUID } from "node:crypto";

// src/modules/telemetry-sse/types.ts
var MAX_RECENT_ACTIONS = 12;
var MAX_SHADOW_TAIL_LINES = 30;
var MAX_SHADOW_LINE_CHARS = 240;
var MAX_TARGET_SUMMARY_CHARS = 160;
function clampNonNegInt(n) {
  if (typeof n !== "number" || !Number.isFinite(n) || n <= 0) return 0;
  return Math.trunc(n);
}
function roundUsd(v) {
  return Math.round(v * 1e6) / 1e6;
}
function roundRatio(v) {
  if (!Number.isFinite(v) || v <= 0) return 0;
  if (v >= 1) return 1;
  return Math.round(v * 1e4) / 1e4;
}
function roundBudgetPct(v) {
  if (!Number.isFinite(v) || v <= 0) return 0;
  return Math.round(v * 1e4) / 1e4;
}
function truncateText(text, maxChars) {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, Math.max(0, maxChars - 1))}…`;
}
function awaitingKey(state) {
  if (state === null) return "null";
  return `${state.kind}|${state.id ?? ""}|${state.member ?? ""}|${state.summary}|${state.expiresAt ?? ""}`;
}
function clonePendingQuestion(q) {
  return {
    ...q,
    options: q.options.map((o) => ({ ...o }))
  };
}
function cloneRouteHealth(routes) {
  return routes.map((r) => ({ ...r }));
}
function cloneProviderLedger(map) {
  const entries = [];
  for (const entry of map.values()) {
    entries.push({ ...entry, estimatedCostUsd: roundUsd(entry.estimatedCostUsd) });
  }
  return entries;
}

// src/modules/telemetry-sse/metrics.ts
var TEST_CMD_RE = /\b(?:vitest|jest|pytest|mocha|ava|cargo\s+test|go\s+test|npm\s+test|pnpm\s+test|tsc(?:\s|$)|eslint|biome|mypy|ruff|phpunit|rspec)\b/i;
function isLikelyTestToolCall(toolName, targetSummary) {
  const lowerTool = toolName.toLowerCase();
  if (lowerTool !== "bash" && lowerTool !== "pwsh" && lowerTool !== "run_command" && lowerTool !== "shell") {
    return false;
  }
  return typeof targetSummary === "string" && TEST_CMD_RE.test(targetSummary);
}
function createEmptySessionState(sessionId, handoffId) {
  return {
    sessionId,
    ...handoffId !== void 0 ? { handoffId } : {},
    frameSeq: 0,
    workers: /* @__PURE__ */ new Map(),
    totals: {
      input: 0,
      cachedInput: 0,
      output: 0,
      reasoning: 0,
      estimatedCostUsd: 0,
      totalBilledTokens: 0,
      boostBilledTokens: 0
    },
    budget: {
      maxSwarmTokens: 0,
      maxEstimatedCostUsd: 0,
      warnRatio: DEFAULT_BUDGET_WARN_RATIO,
      warnEmitted: false
    },
    shadowVerify: null,
    questionAwaiting: null,
    pendingQuestion: null,
    pendingApprovals: [],
    providerLedger: /* @__PURE__ */ new Map(),
    triageExtras: {
      blockedTasks: 0,
      unlandedWorkers: 0
    },
    lastPublishedAwaitingKey: "null",
    subscribers: /* @__PURE__ */ new Set(),
    flushTimer: null,
    dirty: false
  };
}
function createInitialWorkerState(key, now) {
  return {
    member: key,
    phase: "idle",
    currentTool: null,
    targetSummary: null,
    step: 0,
    turnStartedAt: null,
    lastActivityAt: now,
    recentActions: [],
    tokens: { input: 0, cachedInput: 0, output: 0, reasoning: 0 },
    lastFailureSig: null,
    oscillationCount: 0,
    softHeartbeatFiredTurnAt: null,
    hardLimitFiredTurnAt: null,
    oscillationAlertedAtCount: 0
  };
}
function computeAwaitingHuman(st) {
  const activeApproval = st.pendingApprovals.find((a) => !a.settled);
  if (activeApproval !== void 0) {
    return {
      kind: "approval",
      id: activeApproval.record.id,
      member: activeApproval.record.member,
      summary: activeApproval.record.summary,
      expiresAt: activeApproval.record.expiresAtIso,
      expiresAtMs: activeApproval.record.expiresAt
    };
  }
  return st.questionAwaiting;
}
function computeDerivedMetrics(st) {
  const t = st.totals;
  const promptTotal = t.input + t.cachedInput;
  const cacheHitRate = promptTotal > 0 ? roundRatio(t.cachedInput / promptTotal) : 0;
  const boostShare = t.totalBilledTokens > 0 ? roundRatio(t.boostBilledTokens / t.totalBilledTokens) : 0;
  const tokenRatio = st.budget.maxSwarmTokens > 0 ? t.totalBilledTokens / st.budget.maxSwarmTokens : 0;
  const costRatio = st.budget.maxEstimatedCostUsd > 0 ? t.estimatedCostUsd / st.budget.maxEstimatedCostUsd : 0;
  const budgetPct = roundBudgetPct(Math.max(tokenRatio, costRatio));
  return {
    tokenTotals: {
      input: t.input,
      cachedInput: t.cachedInput,
      output: t.output,
      reasoning: t.reasoning,
      estimatedCostUsd: roundUsd(t.estimatedCostUsd)
    },
    cacheHitRate,
    boostShare,
    budgetPct
  };
}
function computeTriageCountForState(st, globalRouteHealth, extras) {
  let count = 0;
  if (st !== void 0) {
    for (const appr of st.pendingApprovals) {
      if (!appr.settled) count += 1;
    }
    if (st.pendingQuestion !== null && !st.pendingQuestion.settled || st.questionAwaiting !== null) {
      count += 1;
    }
    for (const w of st.workers.values()) {
      if (w.oscillationCount >= DEFAULT_OSCILLATION_FAILURE_THRESHOLD) {
        count += 1;
      }
    }
  }
  const routes = st !== void 0 && st.routeHealth !== void 0 ? st.routeHealth : globalRouteHealth;
  for (const r of routes) {
    if (r.state === "open") count += 1;
  }
  const blockedTasks = Math.max(0, Math.trunc(extras?.blockedTasks ?? st?.triageExtras.blockedTasks ?? 0));
  const unlandedWorkers = Math.max(0, Math.trunc(extras?.unlandedWorkers ?? st?.triageExtras.unlandedWorkers ?? 0));
  return count + blockedTasks + unlandedWorkers;
}
function recordWorkerToolEnd(w, toolName, ok, now, options) {
  const prevTarget = w.targetSummary ?? "";
  for (let i = w.recentActions.length - 1; i >= 0; i -= 1) {
    const a = w.recentActions[i];
    if (a.tool === toolName && a.finishedAt === void 0) {
      w.recentActions[i] = { ...a, finishedAt: now, ok };
      break;
    }
  }
  if (w.currentTool === toolName) {
    w.currentTool = null;
    w.targetSummary = null;
  }
  w.phase = "thinking";
  w.lastActivityAt = now;
  const threshold = Math.max(2, options?.oscillationThreshold ?? DEFAULT_OSCILLATION_FAILURE_THRESHOLD);
  const isTest = options?.isTestCommand ?? isLikelyTestToolCall(toolName, options?.commandSignature ?? prevTarget);
  const sig = (options?.commandSignature ?? `${toolName}:${prevTarget}`).trim().toLowerCase();
  if (isTest || !ok) {
    if (ok) {
      if (isTest || w.lastFailureSig !== null && sig === w.lastFailureSig) {
        w.oscillationCount = 0;
        w.lastFailureSig = null;
        w.oscillationAlertedAtCount = 0;
      }
    } else if (isTest) {
      if (w.lastFailureSig === sig) {
        w.oscillationCount += 1;
      } else {
        w.lastFailureSig = sig;
        w.oscillationCount = 1;
        w.oscillationAlertedAtCount = 0;
      }
    }
  }
  return {
    oscillationCount: w.oscillationCount,
    oscillationTriggered: w.oscillationCount >= threshold
  };
}
function applyTokenUsageSample(st, w, usage, tier, pricing, now, route) {
  const input = clampNonNegInt(usage.inputTokens);
  const cachedInput = clampNonNegInt(usage.cacheReadTokens);
  const cacheWrite = clampNonNegInt(usage.cacheWriteTokens);
  const output = clampNonNegInt(usage.outputTokens);
  const reasoning = clampNonNegInt(usage.reasoningTokens);
  const uncachedInput = input + cacheWrite;
  w.tokens.input += uncachedInput;
  w.tokens.cachedInput += cachedInput;
  w.tokens.output += output;
  w.tokens.reasoning += reasoning;
  w.lastActivityAt = now;
  st.totals.input += uncachedInput;
  st.totals.cachedInput += cachedInput;
  st.totals.output += output;
  st.totals.reasoning += reasoning;
  const billedDelta = uncachedInput + cachedInput + output;
  st.totals.totalBilledTokens += billedDelta;
  if (tier === "boost") {
    st.totals.boostBilledTokens += billedDelta;
  }
  let deltaUsd;
  if (route?.tariff !== void 0) {
    const tariff = route.tariff;
    const reasoningRate = tariff.reasoningPerMillionUsd ?? 0;
    deltaUsd = (uncachedInput * tariff.inputPerMillionUsd + cachedInput * tariff.cachedInputPerMillionUsd + output * tariff.outputPerMillionUsd + reasoning * reasoningRate) / 1e6;
  } else {
    const tierMultiplier = tier === "boost" ? pricing.boostMultiplier : tier === "fast" ? 0.4 : 1;
    deltaUsd = (uncachedInput * pricing.inputPerMillionUsd + cachedInput * pricing.cachedInputPerMillionUsd + output * pricing.outputPerMillionUsd) * tierMultiplier / 1e6;
  }
  st.totals.estimatedCostUsd += deltaUsd;
  const provider = route?.provider?.trim();
  const model = route?.model?.trim();
  if (provider && model) {
    const routeKey = `${provider}/${model}`;
    const prev = st.providerLedger.get(routeKey);
    if (prev === void 0) {
      st.providerLedger.set(routeKey, {
        routeKey,
        provider,
        model,
        requests: 1,
        inputTokens: uncachedInput,
        cachedInputTokens: cachedInput,
        outputTokens: output,
        reasoningTokens: reasoning,
        estimatedCostUsd: deltaUsd,
        ...route?.agentRuntime ? { agentRuntime: route.agentRuntime } : {}
      });
    } else {
      st.providerLedger.set(routeKey, {
        ...prev,
        requests: prev.requests + 1,
        inputTokens: prev.inputTokens + uncachedInput,
        cachedInputTokens: prev.cachedInputTokens + cachedInput,
        outputTokens: prev.outputTokens + output,
        reasoningTokens: prev.reasoningTokens + reasoning,
        estimatedCostUsd: prev.estimatedCostUsd + deltaUsd,
        ...route?.agentRuntime ? { agentRuntime: route.agentRuntime } : {}
      });
    }
  }
  const derived = computeDerivedMetrics(st);
  let budgetWarningDue = false;
  if (derived.budgetPct >= st.budget.warnRatio && derived.budgetPct < 1 && !st.budget.warnEmitted) {
    st.budget.warnEmitted = true;
    budgetWarningDue = true;
  }
  return {
    ...derived,
    budgetWarningDue,
    budgetExceeded: derived.budgetPct >= 1
  };
}
function buildLiveTelemetryFrame(st, incrementSeq, now, globalSystemLoad, globalRouteHealth) {
  if (incrementSeq) st.frameSeq += 1;
  const workers = {};
  for (const [k, w] of st.workers.entries()) {
    workers[k] = {
      member: w.member,
      phase: w.phase,
      currentTool: w.currentTool,
      targetSummary: w.targetSummary,
      step: w.step,
      turnStartedAt: w.turnStartedAt,
      lastActivityAt: w.lastActivityAt,
      recentActions: w.recentActions.map((a) => ({ ...a })),
      tokens: { ...w.tokens },
      oscillationCount: w.oscillationCount
    };
  }
  const derived = computeDerivedMetrics(st);
  const providerLedger = cloneProviderLedger(st.providerLedger);
  const pendingQuestion = st.pendingQuestion !== null && !st.pendingQuestion.settled ? clonePendingQuestion(st.pendingQuestion.state) : null;
  const effLoad = st.systemLoad !== void 0 ? st.systemLoad : globalSystemLoad;
  const effRoutes = st.routeHealth !== void 0 ? st.routeHealth : globalRouteHealth;
  return {
    v: 1,
    sessionId: st.sessionId,
    ...st.handoffId !== void 0 ? { handoffId: st.handoffId } : {},
    seq: st.frameSeq,
    ts: now,
    workers,
    tokenTotals: derived.tokenTotals,
    cacheHitRate: derived.cacheHitRate,
    boostShare: derived.boostShare,
    budgetPct: derived.budgetPct,
    shadowVerify: st.shadowVerify ? { ...st.shadowVerify, ...st.shadowVerify.tailLines ? { tailLines: [...st.shadowVerify.tailLines] } : {} } : null,
    awaitingHuman: computeAwaitingHuman(st),
    systemLoad: effLoad ? { ...effLoad } : null,
    routeHealth: cloneRouteHealth(effRoutes),
    ...providerLedger.length > 0 ? { providerLedger } : {},
    pendingQuestion,
    triageCount: computeTriageCountForState(st, globalRouteHealth)
  };
}

// src/modules/telemetry-sse/gates.ts
function notifyAwaitingChangeIfNeeded(st, gctx) {
  const next = computeAwaitingHuman(st);
  const key = awaitingKey(next);
  if (key === st.lastPublishedAwaitingKey) return;
  st.lastPublishedAwaitingKey = key;
  gctx.events?.emit("human:awaiting", { sessionId: st.sessionId, awaiting: next, ts: gctx.now() });
  if (gctx.onAwaitingHumanChange !== void 0) {
    try {
      gctx.onAwaitingHumanChange(st.sessionId, next);
    } catch {
    }
  }
}
function settleAllApprovalsInState(st, decision) {
  for (const entry of [...st.pendingApprovals]) {
    entry.resolve(decision);
  }
  st.pendingApprovals.length = 0;
}
function settlePendingQuestionInState(st, answer) {
  const entry = st.pendingQuestion;
  if (entry !== null && !entry.settled) {
    entry.settle(answer);
  }
  st.pendingQuestion = null;
}
function mountPendingQuestionInState(st, input, gctx) {
  if (input === null) {
    settlePendingQuestionInState(st, null);
    st.questionAwaiting = null;
    notifyAwaitingChangeIfNeeded(st, gctx);
    gctx.scheduleEmit(st, true);
    gctx.events?.emit("question:updated", { sessionId: st.sessionId, question: null, ts: gctx.now() });
    return null;
  }
  settlePendingQuestionInState(st, null);
  const id = (input.id ?? input.callId ?? `q-${randomUUID().slice(0, 8)}`).trim() || `q-${randomUUID().slice(0, 8)}`;
  const createdAt = gctx.now();
  const options = (input.options ?? []).map((opt, idx) => ({
    id: opt.id.trim() || `opt-${idx + 1}`,
    label: truncateText(opt.label, 120),
    ...opt.description !== void 0 ? { description: truncateText(opt.description, 240) } : {},
    ...opt.value !== void 0 ? { value: opt.value } : {},
    ...opt.recommended === true ? { recommended: true } : {}
  }));
  const state = {
    id,
    ...input.callId ? { callId: input.callId } : {},
    sessionId: st.sessionId,
    ...input.member ? { member: input.member.toLowerCase() } : {},
    ...input.title ? { title: truncateText(input.title, 120) } : {},
    prompt: truncateText(input.prompt, 1e3),
    options,
    ...input.allowFreeText !== void 0 ? { allowFreeText: input.allowFreeText } : {},
    ...input.multiSelect !== void 0 ? { multiSelect: input.multiSelect } : {},
    createdAt,
    ...input.timedOutInChat !== void 0 ? { timedOutInChat: input.timedOutInChat } : {}
  };
  if (input.signal?.aborted === true) {
    return {
      id,
      state: clonePendingQuestion(state),
      promise: Promise.resolve(null),
      clear: () => {
      }
    };
  }
  let resolveAnswer;
  const promise = new Promise((resolve15) => {
    resolveAnswer = resolve15;
  });
  let entry;
  const settle = (answer) => {
    if (entry.settled) return;
    entry.settled = true;
    entry.cleanupAbort?.();
    if (st.pendingQuestion === entry) {
      st.pendingQuestion = null;
      st.questionAwaiting = null;
    }
    notifyAwaitingChangeIfNeeded(st, gctx);
    gctx.scheduleEmit(st, true);
    gctx.events?.emit("question:updated", { sessionId: st.sessionId, question: null, ts: gctx.now() });
    resolveAnswer(answer);
  };
  let cleanupAbort = null;
  if (input.signal !== void 0) {
    const onAbort = () => {
      settle(null);
    };
    input.signal.addEventListener("abort", onAbort, { once: true });
    cleanupAbort = () => {
      input.signal?.removeEventListener("abort", onAbort);
    };
  }
  entry = { state, settle, cleanupAbort, settled: false };
  st.pendingQuestion = entry;
  st.questionAwaiting = {
    kind: "question",
    id: state.id,
    ...state.member ? { member: state.member } : {},
    summary: truncateText(state.title ?? state.prompt, 240)
  };
  notifyAwaitingChangeIfNeeded(st, gctx);
  gctx.scheduleEmit(st, true);
  gctx.events?.emit("question:updated", { sessionId: st.sessionId, question: clonePendingQuestion(state), ts: gctx.now() });
  return {
    id: state.id,
    state: clonePendingQuestion(state),
    promise,
    clear: () => {
      settle(null);
    }
  };
}
function requestApprovalInState(st, input, gctx) {
  const id = `appr-${randomUUID().slice(0, 8)}`;
  const createdAt = gctx.now();
  const timeoutMs = Math.max(0, Math.trunc(input.timeoutMs ?? DEFAULT_APPROVAL_TIMEOUT_MS));
  const expiresAt = createdAt + timeoutMs;
  const record = {
    id,
    sessionId: st.sessionId,
    member: input.member.toLowerCase(),
    toolName: input.toolName,
    summary: truncateText(input.summary, 240),
    createdAt,
    expiresAt,
    expiresAtIso: new Date(expiresAt).toISOString()
  };
  if (input.headless === true || timeoutMs === 0 || input.signal?.aborted === true) {
    return { id, record, promise: Promise.resolve("deny") };
  }
  let resolveDecision;
  const promise = new Promise((resolve15) => {
    resolveDecision = resolve15;
  });
  let entry;
  const finish = (decision) => {
    if (entry.settled) return;
    entry.settled = true;
    if (entry.timer !== null) clearTimeout(entry.timer);
    entry.cleanupAbort?.();
    const idx = st.pendingApprovals.indexOf(entry);
    if (idx !== -1) st.pendingApprovals.splice(idx, 1);
    notifyAwaitingChangeIfNeeded(st, gctx);
    gctx.scheduleEmit(st, true);
    resolveDecision(decision);
  };
  const timer = setTimeout(() => {
    finish("deny");
  }, timeoutMs);
  timer.unref?.();
  let cleanupAbort = null;
  if (input.signal !== void 0) {
    const onAbort = () => {
      finish("deny");
    };
    input.signal.addEventListener("abort", onAbort, { once: true });
    cleanupAbort = () => {
      input.signal?.removeEventListener("abort", onAbort);
    };
  }
  entry = { record, resolve: finish, timer, cleanupAbort, settled: false };
  st.pendingApprovals.push(entry);
  notifyAwaitingChangeIfNeeded(st, gctx);
  gctx.scheduleEmit(st, true);
  return { id, record, promise };
}

// src/modules/telemetry-sse/watchdog.ts
function evaluateSessionWatchdog(st, options, now) {
  const alerts = [];
  const silenceMs = Math.max(5e3, options.workerSilenceTimeoutMs ?? DEFAULT_WORKER_SILENCE_TIMEOUT_MS);
  const softSteps = Math.max(1, options.softHeartbeatSteps ?? DEFAULT_WORKER_SOFT_HEARTBEAT_STEPS);
  const hardSteps = Math.max(softSteps, options.maxWorkerSteps ?? DEFAULT_MAX_WORKER_STEPS);
  const oscThreshold = Math.max(2, options.oscillationThreshold ?? DEFAULT_OSCILLATION_FAILURE_THRESHOLD);
  for (const rawName of options.workingMembers) {
    const name2 = rawName.toLowerCase();
    const w = st.workers.get(name2);
    if (w === void 0) continue;
    const silentFor = Math.max(0, now - w.lastActivityAt);
    if (silentFor >= silenceMs) {
      alerts.push({
        kind: "silent_worker",
        member: name2,
        silentMs: silentFor,
        detail: `成员 @${name2} 已连续静默 ${Math.round(silentFor / 1e3)}s 未产生工具或流式输出${w.currentTool ? `（停留在 ${w.currentTool}）` : ""}。`
      });
    }
    if (w.step >= hardSteps) {
      alerts.push({
        kind: "step_hard_limit",
        member: name2,
        steps: w.step,
        detail: `成员 @${name2} 单轮步数达到上限（${w.step}/${hardSteps}），疑似陷入循环。`
      });
    } else if (w.step >= softSteps && w.softHeartbeatFiredTurnAt !== w.turnStartedAt) {
      w.softHeartbeatFiredTurnAt = w.turnStartedAt;
      alerts.push({
        kind: "step_soft_heartbeat",
        member: name2,
        steps: w.step,
        detail: `成员 @${name2} 单轮已执行 ${w.step} 步，建议立即汇报阶段进展或收敛收尾。`
      });
    }
    if (w.oscillationCount >= oscThreshold && w.oscillationAlertedAtCount < w.oscillationCount) {
      w.oscillationAlertedAtCount = w.oscillationCount;
      alerts.push({
        kind: "oscillation_loop",
        member: name2,
        oscillationCount: w.oscillationCount,
        detail: `成员 @${name2} 同一测试/构建命令连续失败 ${w.oscillationCount} 次，疑似陷入改错振荡循环。`
      });
    }
  }
  const derived = computeDerivedMetrics(st);
  if (derived.budgetPct >= 1) {
    alerts.push({
      kind: "budget_exceeded",
      budgetPct: derived.budgetPct,
      detail: `协作已达到预算上限（${Math.round(derived.budgetPct * 100)}%），触发安全熔断暂停并保留所有工作树现场。`
    });
  } else if (derived.budgetPct >= st.budget.warnRatio && !st.budget.warnEmitted) {
    st.budget.warnEmitted = true;
    alerts.push({
      kind: "budget_warn",
      budgetPct: derived.budgetPct,
      detail: `协作预算消耗已达 ${Math.round(derived.budgetPct * 100)}%，请尽快收敛验证并合入结果。`
    });
  }
  return alerts;
}

// src/modules/telemetry-sse/hub.ts
var LiveTelemetryHub = class {
  sessions = /* @__PURE__ */ new Map();
  throttleMs;
  pricing;
  now;
  gateCtx;
  globalSystemLoad = null;
  globalRouteHealth = [];
  constructor(options = {}) {
    this.throttleMs = Math.max(16, Math.trunc(options.throttleMs ?? DEFAULT_TELEMETRY_THROTTLE_MS));
    this.pricing = {
      inputPerMillionUsd: options.pricing?.inputPerMillionUsd ?? DEFAULT_SWARM_CONFIG.costPerMillionInputUsd,
      cachedInputPerMillionUsd: options.pricing?.cachedInputPerMillionUsd ?? DEFAULT_SWARM_CONFIG.costPerMillionCachedInputUsd,
      outputPerMillionUsd: options.pricing?.outputPerMillionUsd ?? DEFAULT_SWARM_CONFIG.costPerMillionOutputUsd,
      boostMultiplier: options.pricing?.boostMultiplier ?? DEFAULT_SWARM_CONFIG.boostCostMultiplier
    };
    this.now = options.now ?? (() => Date.now());
    this.gateCtx = {
      now: this.now,
      events: options.events,
      onAwaitingHumanChange: options.onAwaitingHumanChange,
      scheduleEmit: (st, immediate) => {
        this.scheduleEmit(st, immediate);
      }
    };
  }
  getOrCreate(sessionId, handoffId) {
    let st = this.sessions.get(sessionId);
    if (st === void 0) {
      st = createEmptySessionState(sessionId, handoffId);
      this.sessions.set(sessionId, st);
    } else if (handoffId !== void 0 && st.handoffId !== handoffId) {
      st.handoffId = handoffId;
    }
    return st;
  }
  getOrCreateWorker(st, memberName) {
    const key = memberName.toLowerCase();
    let w = st.workers.get(key);
    if (w === void 0) {
      w = createInitialWorkerState(key, this.now());
      st.workers.set(key, w);
    }
    return w;
  }
  getEffectiveSystemLoad(st) {
    const raw = st !== void 0 && st.systemLoad !== void 0 ? st.systemLoad : this.globalSystemLoad;
    return raw ? { ...raw } : null;
  }
  getEffectiveRouteHealth(st) {
    const raw = st !== void 0 && st.routeHealth !== void 0 ? st.routeHealth : this.globalRouteHealth;
    return cloneRouteHealth(raw);
  }
  scheduleEmit(st, immediate = false) {
    st.dirty = true;
    if (st.subscribers.size === 0) return;
    if (immediate) {
      this.flushSessionState(st);
      return;
    }
    if (st.flushTimer !== null) return;
    st.flushTimer = setTimeout(() => {
      st.flushTimer = null;
      if (!st.dirty || st.subscribers.size === 0) return;
      this.flushSessionState(st);
    }, this.throttleMs);
    st.flushTimer.unref?.();
  }
  flushSessionState(st) {
    if (st.flushTimer !== null) {
      clearTimeout(st.flushTimer);
      st.flushTimer = null;
    }
    st.dirty = false;
    if (st.subscribers.size === 0) return;
    const frame = buildLiveTelemetryFrame(st, true, this.now(), this.globalSystemLoad, this.globalRouteHealth);
    for (const listener of [...st.subscribers]) {
      try {
        listener(frame);
      } catch {
      }
    }
  }
  // -------------------------------------------------------------------------
  // Session Initialization, Snapshot & Subscription API
  // -------------------------------------------------------------------------
  ensureSession(sessionId, handoffId) {
    const existing = this.sessions.get(sessionId);
    if (existing !== void 0 && handoffId !== void 0 && existing.handoffId !== void 0 && existing.handoffId !== handoffId) {
      const prevSubscribers = existing.subscribers;
      const prevTimer = existing.flushTimer;
      if (prevTimer !== null) clearTimeout(prevTimer);
      settleAllApprovalsInState(existing, "deny");
      settlePendingQuestionInState(existing, null);
      this.sessions.delete(sessionId);
      const fresh = this.getOrCreate(sessionId, handoffId);
      for (const s of prevSubscribers) fresh.subscribers.add(s);
      this.scheduleEmit(fresh, true);
      return;
    }
    this.getOrCreate(sessionId, handoffId);
  }
  setBudgetPolicy(sessionId, policy) {
    const st = this.getOrCreate(sessionId);
    if (policy.maxSwarmTokens !== void 0) {
      st.budget.maxSwarmTokens = Math.max(0, Math.trunc(policy.maxSwarmTokens));
    }
    if (policy.maxEstimatedCostUsd !== void 0) {
      st.budget.maxEstimatedCostUsd = Math.max(0, policy.maxEstimatedCostUsd);
    }
    if (policy.warnRatio !== void 0 && Number.isFinite(policy.warnRatio) && policy.warnRatio > 0 && policy.warnRatio < 1) {
      st.budget.warnRatio = policy.warnRatio;
    }
    this.scheduleEmit(st);
  }
  getSnapshot(sessionId) {
    const existing = this.sessions.get(sessionId);
    if (existing === void 0) {
      return {
        v: 1,
        sessionId,
        seq: 0,
        ts: this.now(),
        workers: {},
        tokenTotals: { ...EMPTY_TOKEN_TOTALS },
        cacheHitRate: 0,
        boostShare: 0,
        budgetPct: 0,
        shadowVerify: null,
        awaitingHuman: null,
        systemLoad: this.getEffectiveSystemLoad(void 0),
        routeHealth: this.getEffectiveRouteHealth(void 0),
        pendingQuestion: null,
        triageCount: computeTriageCountForState(void 0, this.globalRouteHealth)
      };
    }
    return buildLiveTelemetryFrame(existing, false, this.now(), this.globalSystemLoad, this.globalRouteHealth);
  }
  subscribe(sessionId, listener) {
    const st = this.getOrCreate(sessionId);
    st.subscribers.add(listener);
    try {
      listener(buildLiveTelemetryFrame(st, false, this.now(), this.globalSystemLoad, this.globalRouteHealth));
    } catch {
    }
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      st.subscribers.delete(listener);
      if (st.subscribers.size === 0 && st.flushTimer !== null) {
        clearTimeout(st.flushTimer);
        st.flushTimer = null;
      }
    };
  }
  flushNow(sessionId) {
    const st = this.sessions.get(sessionId);
    if (st === void 0) return;
    this.flushSessionState(st);
  }
  subscriberCount(sessionId) {
    return this.sessions.get(sessionId)?.subscribers.size ?? 0;
  }
  // -------------------------------------------------------------------------
  // Ephemeral Worker Activity & Token Telemetry API
  // -------------------------------------------------------------------------
  recordTurnStart(sessionId, memberName) {
    const st = this.getOrCreate(sessionId);
    const w = this.getOrCreateWorker(st, memberName);
    const now = this.now();
    w.phase = "thinking";
    w.currentTool = null;
    w.targetSummary = null;
    w.step = 0;
    w.turnStartedAt = now;
    w.lastActivityAt = now;
    w.softHeartbeatFiredTurnAt = null;
    w.hardLimitFiredTurnAt = null;
    this.scheduleEmit(st);
  }
  recordPreStep(sessionId, memberName, options) {
    const st = this.getOrCreate(sessionId);
    const w = this.getOrCreateWorker(st, memberName);
    const now = this.now();
    if (w.turnStartedAt === null) {
      w.turnStartedAt = now;
      w.step = 0;
      w.softHeartbeatFiredTurnAt = null;
      w.hardLimitFiredTurnAt = null;
    }
    w.step = options?.step !== void 0 && Number.isInteger(options.step) && options.step >= 0 ? options.step : w.step + 1;
    w.phase = "thinking";
    w.lastActivityAt = now;
    const softThreshold = Math.max(1, options?.softHeartbeatSteps ?? DEFAULT_WORKER_SOFT_HEARTBEAT_STEPS);
    const hardThreshold = Math.max(softThreshold, options?.maxWorkerSteps ?? DEFAULT_MAX_WORKER_STEPS);
    let softHeartbeatDue = false;
    if (w.step >= softThreshold && w.step < hardThreshold && w.softHeartbeatFiredTurnAt !== w.turnStartedAt) {
      w.softHeartbeatFiredTurnAt = w.turnStartedAt;
      softHeartbeatDue = true;
    }
    const hardLimitReached = w.step >= hardThreshold;
    if (hardLimitReached) {
      w.hardLimitFiredTurnAt = w.turnStartedAt;
    }
    this.scheduleEmit(st);
    return { step: w.step, softHeartbeatDue, hardLimitReached };
  }
  recordStreamActivity(sessionId, memberName, phase = "streaming") {
    const st = this.getOrCreate(sessionId);
    const w = this.getOrCreateWorker(st, memberName);
    w.phase = phase;
    w.lastActivityAt = this.now();
    this.scheduleEmit(st);
  }
  recordToolStart(sessionId, memberName, toolName, targetSummary = "") {
    const st = this.getOrCreate(sessionId);
    const w = this.getOrCreateWorker(st, memberName);
    const now = this.now();
    const cleanTarget = truncateText(targetSummary, MAX_TARGET_SUMMARY_CHARS);
    if (w.turnStartedAt === null) w.turnStartedAt = now;
    w.phase = "tool";
    w.currentTool = toolName;
    w.targetSummary = cleanTarget || null;
    w.lastActivityAt = now;
    w.recentActions.push({
      tool: toolName,
      targetSummary: cleanTarget,
      startedAt: now
    });
    if (w.recentActions.length > MAX_RECENT_ACTIONS) {
      w.recentActions.splice(0, w.recentActions.length - MAX_RECENT_ACTIONS);
    }
    this.scheduleEmit(st);
  }
  recordToolEnd(sessionId, memberName, toolName, ok, options) {
    const st = this.getOrCreate(sessionId);
    const w = this.getOrCreateWorker(st, memberName);
    const res = recordWorkerToolEnd(w, toolName, ok, this.now(), options);
    this.scheduleEmit(st);
    return res;
  }
  recordTurnIdle(sessionId, memberName) {
    const st = this.getOrCreate(sessionId);
    const w = this.getOrCreateWorker(st, memberName);
    w.phase = "idle";
    w.currentTool = null;
    w.targetSummary = null;
    w.turnStartedAt = null;
    w.lastActivityAt = this.now();
    this.scheduleEmit(st);
  }
  clearWorkerActivity(sessionId, memberName) {
    const st = this.sessions.get(sessionId);
    if (st === void 0) return;
    const w = st.workers.get(memberName.toLowerCase());
    if (w === void 0) return;
    w.phase = "idle";
    w.currentTool = null;
    w.targetSummary = null;
    w.turnStartedAt = null;
    w.oscillationCount = 0;
    w.lastFailureSig = null;
    this.scheduleEmit(st);
  }
  recordTokenUsage(sessionId, memberName, usage, tier = "default", route) {
    const st = this.getOrCreate(sessionId);
    const w = this.getOrCreateWorker(st, memberName);
    const result = applyTokenUsageSample(st, w, usage, tier, this.pricing, this.now(), route);
    this.scheduleEmit(st);
    return result;
  }
  getTokenSummary(sessionId) {
    const st = this.sessions.get(sessionId);
    if (st === void 0) {
      return {
        tokenTotals: { ...EMPTY_TOKEN_TOTALS },
        cacheHitRate: 0,
        boostShare: 0,
        budgetPct: 0
      };
    }
    return computeDerivedMetrics(st);
  }
  getWorkerTokens(sessionId, memberName) {
    const w = this.sessions.get(sessionId)?.workers.get(memberName.toLowerCase());
    if (w === void 0) return void 0;
    return { ...w.tokens };
  }
  getProviderLedger(sessionId) {
    const st = this.sessions.get(sessionId);
    if (st === void 0) return [];
    return cloneProviderLedger(st.providerLedger);
  }
  updateSystemLoad(sessionIdOrSnapshot, maybeSnapshot) {
    if (typeof sessionIdOrSnapshot === "string") {
      const st = this.getOrCreate(sessionIdOrSnapshot);
      const snap = maybeSnapshot ?? null;
      st.systemLoad = snap ? { ...snap } : null;
      this.scheduleEmit(st);
      return;
    }
    this.globalSystemLoad = sessionIdOrSnapshot ? { ...sessionIdOrSnapshot } : null;
    for (const st of this.sessions.values()) {
      if (st.systemLoad === void 0) {
        this.scheduleEmit(st);
      }
    }
  }
  getSystemLoad(sessionId) {
    const st = sessionId !== void 0 ? this.sessions.get(sessionId) : void 0;
    return this.getEffectiveSystemLoad(st);
  }
  updateRouteHealth(sessionIdOrRoutes, maybeRoutes) {
    if (typeof sessionIdOrRoutes === "string") {
      const st = this.getOrCreate(sessionIdOrRoutes);
      st.routeHealth = cloneRouteHealth(maybeRoutes ?? []);
      this.scheduleEmit(st);
      return;
    }
    this.globalRouteHealth = cloneRouteHealth(sessionIdOrRoutes);
    for (const st of this.sessions.values()) {
      if (st.routeHealth === void 0) {
        this.scheduleEmit(st);
      }
    }
  }
  getRouteHealth(sessionId) {
    const st = sessionId !== void 0 ? this.sessions.get(sessionId) : void 0;
    return this.getEffectiveRouteHealth(st);
  }
  updateTriageExtras(sessionId, extras) {
    const st = this.getOrCreate(sessionId);
    if (extras.blockedTasks !== void 0) {
      st.triageExtras.blockedTasks = Math.max(0, Math.trunc(extras.blockedTasks));
    }
    if (extras.unlandedWorkers !== void 0) {
      st.triageExtras.unlandedWorkers = Math.max(0, Math.trunc(extras.unlandedWorkers));
    }
    this.scheduleEmit(st);
  }
  computeTriageCount(sessionId, extras) {
    return computeTriageCountForState(this.sessions.get(sessionId), this.globalRouteHealth, extras);
  }
  updateShadowVerify(sessionId, status) {
    const st = this.getOrCreate(sessionId);
    if (status === null) {
      st.shadowVerify = null;
      this.scheduleEmit(st, true);
      return;
    }
    const boundedTail = status.tailLines ? status.tailLines.slice(-MAX_SHADOW_TAIL_LINES).map((l) => truncateText(l, MAX_SHADOW_LINE_CHARS)) : void 0;
    st.shadowVerify = {
      ...status,
      ...boundedTail !== void 0 ? { tailLines: boundedTail } : {}
    };
    const immediate = status.phase === "passed" || status.phase === "failed" || status.phase === "idle";
    this.scheduleEmit(st, immediate);
  }
  // -------------------------------------------------------------------------
  // Human Attention Gates & Watchdog Evaluation
  // -------------------------------------------------------------------------
  setAwaitingQuestion(sessionId, summary, id) {
    const st = this.getOrCreate(sessionId);
    if (summary === null || summary.trim().length === 0) {
      settlePendingQuestionInState(st, null);
      st.questionAwaiting = null;
    } else {
      st.questionAwaiting = {
        kind: "question",
        ...id ? { id } : {},
        summary: truncateText(summary, 240)
      };
    }
    notifyAwaitingChangeIfNeeded(st, this.gateCtx);
    this.scheduleEmit(st, true);
  }
  setPendingQuestion(sessionId, input) {
    return mountPendingQuestionInState(this.getOrCreate(sessionId), input, this.gateCtx);
  }
  answerPendingQuestion(sessionId, questionId, answer, selectedOptionIds) {
    const st = this.sessions.get(sessionId);
    const entry = st?.pendingQuestion;
    if (st === void 0 || entry === null || entry === void 0 || entry.settled) {
      return false;
    }
    if (entry.state.id !== questionId && entry.state.callId !== questionId) {
      return false;
    }
    entry.settle({
      questionId: entry.state.id,
      answer,
      ...selectedOptionIds && selectedOptionIds.length > 0 ? { selectedOptionIds: [...selectedOptionIds] } : {},
      answeredAt: this.now()
    });
    return true;
  }
  getPendingQuestion(sessionId) {
    const entry = this.sessions.get(sessionId)?.pendingQuestion;
    if (entry === null || entry === void 0 || entry.settled) return null;
    return clonePendingQuestion(entry.state);
  }
  requestApproval(sessionId, input) {
    return requestApprovalInState(this.getOrCreate(sessionId), input, this.gateCtx);
  }
  resolveApproval(sessionId, approvalId, decision) {
    const st = this.sessions.get(sessionId);
    if (st === void 0) return false;
    const entry = st.pendingApprovals.find((a) => a.record.id === approvalId && !a.settled);
    if (entry === void 0) return false;
    entry.resolve(decision);
    return true;
  }
  getPendingApprovals(sessionId) {
    const st = this.sessions.get(sessionId);
    if (st === void 0) return [];
    return st.pendingApprovals.filter((a) => !a.settled).map((a) => a.record);
  }
  getAwaitingHuman(sessionId) {
    const st = this.sessions.get(sessionId);
    if (st === void 0) return null;
    return computeAwaitingHuman(st);
  }
  inspectWatchdog(sessionId, options) {
    const st = this.sessions.get(sessionId);
    if (st === void 0) return [];
    return evaluateSessionWatchdog(st, options, options.now ?? this.now());
  }
  clearSessionGates(sessionId) {
    const st = this.sessions.get(sessionId);
    if (st === void 0) return;
    settleAllApprovalsInState(st, "deny");
    settlePendingQuestionInState(st, null);
    st.questionAwaiting = null;
    notifyAwaitingChangeIfNeeded(st, this.gateCtx);
    this.scheduleEmit(st, true);
  }
  disposeSession(sessionId) {
    const st = this.sessions.get(sessionId);
    if (st === void 0) return;
    if (st.flushTimer !== null) {
      clearTimeout(st.flushTimer);
      st.flushTimer = null;
    }
    settleAllApprovalsInState(st, "deny");
    settlePendingQuestionInState(st, null);
    st.questionAwaiting = null;
    notifyAwaitingChangeIfNeeded(st, this.gateCtx);
    st.subscribers.clear();
    st.workers.clear();
    st.providerLedger.clear();
    this.sessions.delete(sessionId);
  }
  disposeAll() {
    for (const sessionId of [...this.sessions.keys()]) {
      this.disposeSession(sessionId);
    }
    this.globalSystemLoad = null;
    this.globalRouteHealth = [];
  }
};

// src/modules/telemetry-sse/sse.ts
var MAX_SSE_CONNECTIONS = 32;
function sendJsonError(res, status, message) {
  if (res.headersSent) return;
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  });
  res.end(JSON.stringify({ error: message }));
}
function registerTelemetrySseRoute(webServer, deps) {
  if (typeof webServer.register !== "function") {
    return () => {
    };
  }
  const activeSseCleanups = /* @__PURE__ */ new Set();
  const formatFrame = deps.withPersistedMetricsFallback ?? ((frame) => frame);
  const disposeRoute = webServer.register({
    kind: "exact",
    path: TELEMETRY_SSE_ROUTE,
    auth: "required",
    handler(req, res, peer) {
      if (peer?.principal?.kind !== "owner" || peer?.signal?.aborted) {
        sendJsonError(res, 403, "FORBIDDEN");
        return;
      }
      if (req.method !== "GET") {
        res.writeHead(405, { allow: "GET", "x-content-type-options": "nosniff" });
        res.end();
        return;
      }
      if (activeSseCleanups.size >= MAX_SSE_CONNECTIONS) {
        sendJsonError(res, 429, "Too many active telemetry SSE streams");
        return;
      }
      const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
      const sessionIdStr = (reqUrl.searchParams.get("sessionId") ?? "").trim();
      if (!sessionIdStr || sessionIdStr.length > 256) {
        sendJsonError(res, 400, "Missing or invalid sessionId");
        return;
      }
      const { session } = deps.resolveSession(sessionIdStr);
      if (session !== void 0 && session.header.origin !== void 0) {
        sendJsonError(res, 403, "Telemetry stream is restricted to root sessions");
        return;
      }
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
        "x-accel-buffering": "no",
        "x-content-type-options": "nosniff"
      });
      res.flushHeaders?.();
      res.write("retry: 3000\n\n");
      let closed = false;
      let unsubscribe;
      let heartbeat;
      const onReqClose = () => {
        if (!req.complete || req.aborted || req.socket?.destroyed === true) {
          cleanup();
        }
      };
      const cleanup = () => {
        if (closed) return;
        closed = true;
        activeSseCleanups.delete(cleanup);
        if (heartbeat !== void 0) {
          clearInterval(heartbeat);
          heartbeat = void 0;
        }
        unsubscribe?.();
        unsubscribe = void 0;
        peer?.signal?.removeEventListener("abort", cleanup);
        req.off("close", onReqClose);
        req.off("aborted", cleanup);
        req.off("error", cleanup);
        res.off("close", cleanup);
        res.off("error", cleanup);
        if (!res.writableEnded && !res.destroyed) {
          try {
            res.end();
          } catch {
          }
        }
      };
      activeSseCleanups.add(cleanup);
      peer?.signal?.addEventListener("abort", cleanup, { once: true });
      req.on("close", onReqClose);
      req.on("aborted", cleanup);
      req.on("error", cleanup);
      res.on("close", cleanup);
      res.on("error", cleanup);
      unsubscribe = deps.telemetry.subscribe(sessionIdStr, (frame) => {
        if (closed || res.writableEnded || res.destroyed) {
          cleanup();
          return;
        }
        try {
          const currentSession = deps.resolveSession(sessionIdStr).session;
          const outFrame = formatFrame(frame, currentSession);
          res.write(`id: ${outFrame.seq}
data: ${JSON.stringify(outFrame)}

`);
        } catch {
          cleanup();
        }
      });
      heartbeat = setInterval(() => {
        if (closed || res.writableEnded || res.destroyed) {
          cleanup();
          return;
        }
        try {
          res.write(": keepalive\n\n");
        } catch {
          cleanup();
        }
      }, 15e3);
      heartbeat.unref?.();
    }
  });
  return () => {
    for (const cleanup of [...activeSseCleanups]) {
      cleanup();
    }
    disposeRoute();
  };
}

// src/modules/telemetry-sse/index.ts
var TELEMETRY_TOKEN = createServiceToken("swarm.telemetry");
function createTelemetrySseModule(options = {}) {
  let hub = null;
  return {
    id: "telemetry-sse",
    dependsOn: ["proc", "store-board", "router"],
    description: "Ephemeral in-memory telemetry hub, watchdog evaluator, and coalesced SSE stream",
    setup(kctx) {
      const cfg = kctx.getConfig();
      hub = new LiveTelemetryHub({
        events: kctx.events,
        pricing: {
          inputPerMillionUsd: cfg.costPerMillionInputUsd,
          cachedInputPerMillionUsd: cfg.costPerMillionCachedInputUsd,
          outputPerMillionUsd: cfg.costPerMillionOutputUsd,
          boostMultiplier: cfg.boostCostMultiplier
        },
        onAwaitingHumanChange: options.onAwaitingHumanChange
      });
      kctx.provide(TELEMETRY_TOKEN, hub);
      kctx.events.on("sysload:sampled", (ev) => {
        hub?.updateSystemLoad(ev.snapshot);
      }, { phase: "telemetry", scope: kctx.scope, label: "telemetry-sse:sysload" });
      kctx.events.on("shadow:status", (ev) => {
        hub?.updateShadowVerify(ev.sessionId, ev.status);
      }, { phase: "telemetry", scope: kctx.scope, label: "telemetry-sse:shadow" });
      kctx.events.on("router:health", (ev) => {
        if (!hub) return;
        const prev = hub.getRouteHealth();
        const idx = prev.findIndex((r) => r.routeKey === ev.routeKey);
        const next = idx === -1 ? [...prev, ev.snapshot] : prev.map((r, i) => i === idx ? ev.snapshot : r);
        hub.updateRouteHealth(next);
      }, { phase: "telemetry", scope: kctx.scope, label: "telemetry-sse:router-health" });
      kctx.events.on("scope:disposed", (ev) => {
        if (ev.scope.startsWith("session:")) {
          const sid = ev.scope.slice("session:".length);
          if (sid) hub?.clearSessionGates(sid);
        }
      }, { phase: "telemetry", scope: kctx.scope, label: "telemetry-sse:scope-cleanup" });
      kctx.onDispose(() => {
        hub?.disposeAll();
        hub = null;
      });
    },
    dispose() {
      hub?.disposeAll();
      hub = null;
    }
  };
}

// src/modules/auto-dispatch/escalation.ts
var ESCALATION_COOLDOWN_MS = 15 * 6e4;
var EXTRA_TEST_CMD_RE = /\b(?:node\s+--test|npm\s+run\s+(?:test|build|typecheck|check|lint)|pnpm\s+(?:test|build|typecheck|check|lint))\b/i;
var SHELL_TOOL_NAMES = /* @__PURE__ */ new Set(["bash", "pwsh", "run_command", "shell"]);
function extractCommandString(args) {
  if (typeof args !== "object" || args === null || Array.isArray(args)) return "";
  const rec = args;
  for (const key of ["command", "CommandLine", "cmd"]) {
    const val = rec[key];
    if (typeof val === "string" && val.trim().length > 0) return val.trim().slice(0, 160);
  }
  return "";
}
function isVerificationCommand(toolName, command) {
  if (isLikelyTestToolCall(toolName, command)) return true;
  return SHELL_TOOL_NAMES.has(toolName.toLowerCase()) && EXTRA_TEST_CMD_RE.test(command);
}
function readContextTokensFromUsage(usage) {
  if (typeof usage !== "object" || usage === null || Array.isArray(usage)) return void 0;
  const u = usage;
  const input = typeof u.inputTokens === "number" && Number.isFinite(u.inputTokens) ? Math.max(0, Math.trunc(u.inputTokens)) : void 0;
  if (input === void 0) return void 0;
  const cacheRead = typeof u.cacheReadTokens === "number" && Number.isFinite(u.cacheReadTokens) ? Math.max(0, Math.trunc(u.cacheReadTokens)) : 0;
  const cacheWrite = typeof u.cacheWriteTokens === "number" && Number.isFinite(u.cacheWriteTokens) ? Math.max(0, Math.trunc(u.cacheWriteTokens)) : 0;
  return input + cacheRead + cacheWrite;
}
var AutoEscalationMonitor = class {
  constructor(options) {
    this.options = options;
    this.now = options.now ?? (() => Date.now());
    this.install();
  }
  disposers = [];
  failCounts = /* @__PURE__ */ new Map();
  lastFiredAt = /* @__PURE__ */ new Map();
  now;
  cooldownKey(sessionId, trigger) {
    return `${sessionId}::${trigger}`;
  }
  canFire(sessionId, trigger, ts) {
    const prev = this.lastFiredAt.get(this.cooldownKey(sessionId, trigger));
    if (prev !== void 0 && ts - prev < ESCALATION_COOLDOWN_MS) return false;
    return true;
  }
  emitSignal(signal) {
    this.lastFiredAt.set(this.cooldownKey(signal.sessionId, signal.trigger), signal.triggeredAt);
    this.options.onSignal(signal);
  }
  isEligibleSession(sessionId, origin) {
    if (origin === "side" || origin === "subagent") return false;
    const cfg = this.options.getConfig();
    if (!cfg.escalationEnabled || cfg.mode === "off") return false;
    if (this.options.isSwarmActive(sessionId)) return false;
    return true;
  }
  install() {
    this.disposers.push(
      this.options.hooks.on("session/event", (session, event) => {
        if (event.type !== "assistant/message") return;
        if (!this.isEligibleSession(session.id, session.header.origin)) return;
        const ctxTokens = readContextTokensFromUsage(event.data.usage);
        if (ctxTokens === void 0) return;
        const cfg = this.options.getConfig();
        const ts = this.now();
        if (ctxTokens >= cfg.escalationContextTokens && this.canFire(session.id, "context_bloat", ts)) {
          this.emitSignal({
            sessionId: session.id,
            trigger: "context_bloat",
            reason: `单代理当前请求上下文已达 ${ctxTokens.toLocaleString("en-US")} tokens（阈值 ${cfg.escalationContextTokens.toLocaleString("en-US")}），建议切换 Swarm 隔离工作树降低上下文污染。`,
            contextTokens: ctxTokens,
            recommendedMode: "teamwork",
            recommendedWorkers: 3,
            suggestedCommand: "/handoff --team 继续完成当前任务并隔离验证",
            triggeredAt: ts
          });
        }
      }, { phase: "telemetry", scope: this.options.scope, label: "auto-dispatch:session-tokens" })
    );
    this.disposers.push(
      this.options.hooks.on("tools/result", (exec, result) => {
        const agent = exec.agent;
        if (agent === void 0) return;
        if (!this.isEligibleSession(agent.id, agent.session.header.origin)) return;
        const command = extractCommandString(exec.arguments);
        if (!isVerificationCommand(exec.name, command)) return;
        const sig = `${exec.name.toLowerCase()}:${command.slice(0, 120)}`;
        let map = this.failCounts.get(agent.id);
        if (!result.isError) {
          map?.delete(sig);
          if (map !== void 0 && map.size === 0) this.failCounts.delete(agent.id);
          return;
        }
        if (map === void 0) {
          map = /* @__PURE__ */ new Map();
          this.failCounts.set(agent.id, map);
        }
        const count = (map.get(sig) ?? 0) + 1;
        map.set(sig, count);
        const cfg = this.options.getConfig();
        const ts = this.now();
        if (count >= cfg.escalationTestFailures && this.canFire(agent.id, "test_oscillation", ts)) {
          this.emitSignal({
            sessionId: agent.id,
            trigger: "test_oscillation",
            reason: `验证命令连续失败 ${count} 次（\`${command.slice(0, 80)}\`），建议升级 Swarm 启动独立只读审查与隔离修复。`,
            consecutiveTestFailures: count,
            failingCommand: command.slice(0, 160),
            recommendedMode: "boost",
            recommendedWorkers: 2,
            suggestedCommand: "/handoff --boost 独立排查并修复连续失败的验证命令",
            triggeredAt: ts
          });
        }
      }, { phase: "telemetry", scope: this.options.scope, label: "auto-dispatch:tool-result" })
    );
  }
  clearSession(sessionId) {
    this.failCounts.delete(sessionId);
    this.lastFiredAt.delete(this.cooldownKey(sessionId, "context_bloat"));
    this.lastFiredAt.delete(this.cooldownKey(sessionId, "test_oscillation"));
  }
  dispose() {
    for (const d of this.disposers.reverse()) {
      try {
        d();
      } catch {
      }
    }
    this.disposers.length = 0;
    this.failCounts.clear();
    this.lastFiredAt.clear();
  }
};

// src/modules/auto-dispatch/scorer.ts
import { readdirSync } from "node:fs";
import { join } from "node:path";
var REPO_SCAN_CACHE_TTL_MS = 6e4;
var REPO_SCAN_MAX_FILES = 250;
var REPO_SCAN_MAX_DEPTH = 3;
var SKIP_DIRS = /* @__PURE__ */ new Set(["node_modules", ".git", ".dsh-swarm", "dist", "lib", "build", "coverage", ".next", "target"]);
var EXPLICIT_REFUSAL_RE = /(?:不要开蜂群|不用蜂群|别开蜂群|关闭蜂群|单代理|仅用单代理|no\s+swarm|don'?t\s+use\s+swarm|single\s+agent\s+only)/i;
var MOD_VERB_RE = /(?:修改|实现|修复|新增|添加|重构|重写|拆分|构建|编写|优化|删除|移除|迁移|集成|落地|同步|更新|开发|部署|调试|完善|改造|审查|审计|排查|压测|fix|implement|add|refactor|build|write|create|update|migrate|integrate|remove|delete|rename|port|patch|optimize|debug|audit)/i;
var QA_CUE_RE = /(?:是什么|为什么|怎么|如何|解释|介绍|总结一下|进度|状态|查看|看一下|含义|区别|explain|what\s+is|why\s+does|how\s+do|summarize|status|\?$|\？$)/i;
var PARALLEL_RE = /(?:并行|并发|多代理|蜂群|拆成|分工|异构|(?<![A-Za-z0-9_-])(?:swarm|parallel|concurrent|multi-?agent|verifier|critic)(?![A-Za-z0-9_-])|claude\s*\+\s*codex|codex.*review)/i;
var MULTI_MODULE_RE = /(?:多模块|多个文件|多个模块|各模块|前后端|全栈|端到端|三切片|四模块|切片|multiple\s+(?:files|modules)|across\s+\d+|full-?stack|end-?to-?end|frontend.*backend|api.*ui)/i;
var FILE_REF_RE = /[\w./-]+\.(?:ts|tsx|js|mjs|cjs|py|go|rs|java|css|yml|yaml|json)\b/gi;
var LIST_ITEM_RE = /(?:^|\n)\s*(?:\d+[.)、]|[-*]\s+)/g;
var REFACTOR_ARCH_RE = /(?:重构|迁移|架构|refactor|migrate|architecture)/i;
var SECURITY_AUDIT_RE = /(?:安全审计|漏洞|竞态|原型污染|盲审|隔离|回滚|工作树|回归|压测|security\s+audit|race\s+condition|prototype\s+pollution|isolation|rollback|regression|stress\s+test)/i;
var INDEPENDENT_REVIEW_RE = /(?:独立审查|对抗|盲审|独立验收|(?<![A-Za-z0-9_-])(?:adversarial|blind\s+(?:review|audit)|critic|verifier)(?![A-Za-z0-9_-]))/i;
var LAYER_PATTERNS = [
  { label: "backend", re: /(?:后端|接口|服务|内核|协议|数据库|backend|api|server|kernel|protocol|schema|db)/i },
  { label: "frontend", re: /(?:前端|界面|页面|样式|组件|抽屉|frontend|ui|css|component|drawer|dag)/i },
  { label: "tests", re: /(?:单测|测试|回归|验收|e2e|test|vitest|jest|pytest|spec)/i },
  { label: "docs", re: /(?:文档|说明|readme|docs|documentation|changelog)/i }
];
var repoSizeCache = /* @__PURE__ */ new Map();
function countRepoFilesCached(cwd, now = Date.now()) {
  const key = cwd.trim();
  if (!key) return void 0;
  const hit = repoSizeCache.get(key);
  if (hit !== void 0 && now < hit.expiresAt) return hit.count;
  let count = 0;
  const queue = [{ dir: key, depth: 0 }];
  try {
    while (queue.length > 0 && count < REPO_SCAN_MAX_FILES) {
      const current = queue.shift();
      const entries = readdirSync(current.dir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory()) {
          if (current.depth < REPO_SCAN_MAX_DEPTH && !SKIP_DIRS.has(entry.name)) {
            queue.push({ dir: join(current.dir, entry.name), depth: current.depth + 1 });
          }
        } else {
          count += 1;
          if (count >= REPO_SCAN_MAX_FILES) break;
        }
      }
    }
  } catch {
    return void 0;
  }
  repoSizeCache.set(key, { count, expiresAt: now + REPO_SCAN_CACHE_TTL_MS });
  if (repoSizeCache.size > 64) {
    const oldest = repoSizeCache.keys().next().value;
    if (oldest !== void 0) repoSizeCache.delete(oldest);
  }
  return count;
}
function clampScore(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}
function uniqueFileMentions(prompt) {
  const matches = prompt.match(FILE_REF_RE);
  if (!matches) return 0;
  return new Set(matches.map((m) => m.toLowerCase())).size;
}
function buildSavingsHint(verdict) {
  if (verdict === "single") {
    return "实测单代理在小型/单模块任务上更快更省（~104k–386k tok，谷价约 $0.01–$0.016）。";
  }
  return "预计多模块隔离与联合影子验证收益高于并行开销（注：Swarm 通常增加约 6–13× Token，谷价单次约 $0.05–$0.09）。";
}
function evaluateTaskForSwarm(input) {
  const t0 = performance.now();
  const now = Date.now();
  const prompt = input.prompt.trim();
  const mode = input.modeOverride ?? input.config?.autoDispatchMode ?? DEFAULT_SWARM_CONFIG.autoDispatchMode;
  const threshold = clampScore(input.config?.autoDispatchThreshold ?? DEFAULT_AUTO_DISPATCH_THRESHOLD);
  const finalize = (partial) => ({
    score: clampScore(partial.score),
    threshold,
    verdict: partial.verdict,
    shouldUseSwarm: partial.shouldUseSwarm,
    reasons: partial.reasons,
    recommendedMode: partial.recommendedMode,
    recommendedWorkers: Math.max(2, Math.min(4, partial.recommendedWorkers)),
    savingsHint: buildSavingsHint(partial.verdict),
    ...partial.forced === true ? { forced: true } : {},
    ...partial.downgradedFromHandoff === true ? { downgradedFromHandoff: true } : {},
    evaluatedAt: now,
    elapsedMs: Math.round(Math.max(0, performance.now() - t0) * 100) / 100
  });
  if (input.force === true) {
    return finalize({
      score: 100,
      verdict: "auto_swarm",
      shouldUseSwarm: true,
      reasons: ["已显式指定强制启动 Swarm（--force）"],
      recommendedMode: SECURITY_AUDIT_RE.test(prompt) ? "boost" : "teamwork",
      recommendedWorkers: 3,
      forced: true
    });
  }
  if (prompt.length === 0) {
    return finalize({ score: 0, verdict: "single", shouldUseSwarm: false, reasons: ["任务文本为空，保持单代理"], recommendedMode: "fast", recommendedWorkers: 2 });
  }
  if (EXPLICIT_REFUSAL_RE.test(prompt)) {
    return finalize({ score: 0, verdict: "single", shouldUseSwarm: false, reasons: ["用户显式要求单代理执行（硬否决）"], recommendedMode: "fast", recommendedWorkers: 2 });
  }
  const hasParallel = PARALLEL_RE.test(prompt);
  const hasModVerb = MOD_VERB_RE.test(prompt);
  const hasQaCue = QA_CUE_RE.test(prompt);
  const listCount = prompt.match(LIST_ITEM_RE)?.length ?? 0;
  const fileCount = uniqueFileMentions(prompt);
  const hasMultiModule = MULTI_MODULE_RE.test(prompt);
  const hasRefactor = REFACTOR_ARCH_RE.test(prompt);
  const hasSecurity = SECURITY_AUDIT_RE.test(prompt);
  const hasIndependentReview = INDEPENDENT_REVIEW_RE.test(prompt);
  const matchedLayers = LAYER_PATTERNS.filter((l) => l.re.test(prompt)).length;
  if (!hasModVerb && hasQaCue) {
    return finalize({ score: 0, verdict: "single", shouldUseSwarm: false, reasons: ["纯问答/状态查询（无代码修改意图），无需蜂群"], recommendedMode: "fast", recommendedWorkers: 2 });
  }
  if (prompt.length < 24 && !hasParallel && !hasMultiModule && !hasRefactor && !hasSecurity && fileCount < 2 && listCount < 2) {
    return finalize({
      score: 0,
      verdict: "single",
      shouldUseSwarm: false,
      reasons: ["极短指令且无多模块/并行信号，保持单代理更省更快"],
      recommendedMode: "fast",
      recommendedWorkers: 2,
      ...input.fromHandoff && mode === "auto" ? { downgradedFromHandoff: true } : {}
    });
  }
  let score = 0;
  const reasons = [];
  if (hasParallel) {
    score += 45;
    reasons.push("含显式并行/多代理/异构协作信号（+45）");
  }
  let structureBonus = 0;
  if (listCount >= 3) {
    structureBonus = Math.max(structureBonus, 35);
    reasons.push(`检测到 ${listCount} 项编号/列表子任务（+35）`);
  } else if (listCount === 2) {
    structureBonus = Math.max(structureBonus, 20);
    reasons.push("检测到 2 项列表子任务（+20）");
  }
  if (fileCount >= 3) {
    const pts = 30;
    if (pts >= structureBonus) reasons.push(`涉及 ${fileCount} 个具体源码/配置文件（+30）`);
    structureBonus = Math.max(structureBonus, pts);
  } else if (fileCount === 2 && structureBonus < 15) {
    structureBonus = 15;
    reasons.push("涉及 2 个具体文件（+15）");
  }
  if (hasMultiModule && structureBonus < 25) {
    structureBonus = 25;
    reasons.push("涉及多模块/全栈/切片协作（+25）");
  } else if (hasMultiModule && structureBonus < 40) {
    structureBonus = Math.min(40, structureBonus + 5);
    reasons.push("叠加多模块解耦边界信号（+5）");
  }
  score += Math.min(40, structureBonus);
  if (matchedLayers >= 3) {
    score += 30;
    reasons.push(`跨 ${matchedLayers} 个工程层级（如代码/测试/文档/UI）（+30）`);
  } else if (matchedLayers === 2) {
    score += 20;
    reasons.push("跨 2 个工程层级协作（+20）");
  } else if (hasRefactor) {
    score += 15;
    reasons.push("涉及架构重构/迁移改动（+15）");
  }
  if (hasSecurity) {
    const pts = hasIndependentReview ? 25 : 20;
    score += pts;
    reasons.push(hasIndependentReview ? "涉及安全审计/回归与独立盲审验收（+25）" : "涉及安全审计/隔离回滚/回归验证（+20）");
  }
  if (score > 0) {
    const repoFiles = input.repoFileCount ?? (input.cwd ? countRepoFilesCached(input.cwd, now) : void 0);
    if (repoFiles !== void 0 && repoFiles >= 60) {
      score += 10;
      reasons.push(`仓库规模较大（>=${repoFiles} 文件，+10）`);
    } else if (repoFiles !== void 0 && repoFiles >= 25) {
      score += 5;
      reasons.push(`仓库规模中等（${repoFiles} 文件，+5）`);
    }
  }
  score = clampScore(score);
  if (reasons.length === 0) reasons.push("单一局部改动，无明显并行收益");
  const recommendedMode = score >= 80 || hasSecurity && hasMultiModule ? "teamwork" : hasSecurity || hasIndependentReview ? "boost" : score < 50 ? "fast" : "swarm";
  const recommendedWorkers = score >= 85 ? 4 : score >= 70 ? 3 : 2;
  let verdict = "single";
  let shouldUseSwarm = false;
  let downgradedFromHandoff = false;
  if (mode === "off") {
    verdict = "single";
    shouldUseSwarm = false;
  } else if (mode === "suggest") {
    if (score >= threshold) {
      verdict = "suggest_swarm";
      shouldUseSwarm = true;
    }
  } else {
    const autoThreshold = Math.min(100, Math.max(threshold + 10, 70));
    if (score >= autoThreshold) {
      verdict = "auto_swarm";
      shouldUseSwarm = true;
    } else if (input.fromHandoff && score < 35) {
      verdict = "single";
      shouldUseSwarm = false;
      downgradedFromHandoff = true;
      reasons.push(`全自动模式下评分 ${score} < 35，已自动降级单代理以节省开销（可加 --force 强制）`);
    }
  }
  return finalize({
    score,
    verdict,
    shouldUseSwarm,
    reasons,
    recommendedMode,
    recommendedWorkers,
    ...downgradedFromHandoff ? { downgradedFromHandoff: true } : {}
  });
}

// src/modules/auto-dispatch/index.ts
function readMessageText(content) {
  return content.filter((b) => b.type === "text" && typeof b.text === "string").map((b) => b.text).join("");
}
function isOwnCardId(id) {
  return id.startsWith("autodisp-") || id.startsWith("autoesc-");
}
var AutoDispatchService = class {
  constructor(kctx, store, telemetry) {
    this.kctx = kctx;
    this.store = store;
    this.telemetry = telemetry;
    this.installHooks();
  }
  lastDecisions = /* @__PURE__ */ new Map();
  dismissedSessions = /* @__PURE__ */ new Set();
  trackedAgents = /* @__PURE__ */ new Map();
  startingSessions = /* @__PURE__ */ new Set();
  suppressedNextChat = /* @__PURE__ */ new Set();
  runtimeOverrides = {};
  starter = null;
  monitor = null;
  disposers = [];
  getEffectiveConfig() {
    const cfg = this.kctx.getConfig();
    return {
      mode: this.runtimeOverrides.mode ?? cfg.autoDispatchMode ?? DEFAULT_SWARM_CONFIG.autoDispatchMode,
      threshold: this.runtimeOverrides.threshold ?? cfg.autoDispatchThreshold ?? DEFAULT_AUTO_DISPATCH_THRESHOLD,
      escalationEnabled: this.runtimeOverrides.escalationEnabled ?? cfg.autoEscalationEnabled ?? true,
      escalationContextTokens: this.runtimeOverrides.escalationContextTokens ?? cfg.autoEscalationContextTokens ?? DEFAULT_AUTO_ESCALATION_CONTEXT_TOKENS,
      escalationTestFailures: this.runtimeOverrides.escalationTestFailures ?? cfg.autoEscalationTestFailures ?? DEFAULT_AUTO_ESCALATION_TEST_FAILURES
    };
  }
  updateRuntimeConfig(patch) {
    const next = { ...this.runtimeOverrides };
    if (patch.mode !== void 0) next.mode = patch.mode;
    if (patch.threshold !== void 0 && Number.isFinite(patch.threshold)) next.threshold = Math.max(0, Math.min(100, Math.round(patch.threshold)));
    if (patch.escalationEnabled !== void 0) next.escalationEnabled = patch.escalationEnabled;
    if (patch.escalationContextTokens !== void 0 && Number.isFinite(patch.escalationContextTokens)) next.escalationContextTokens = Math.max(0, Math.trunc(patch.escalationContextTokens));
    if (patch.escalationTestFailures !== void 0 && Number.isFinite(patch.escalationTestFailures)) next.escalationTestFailures = Math.max(1, Math.trunc(patch.escalationTestFailures));
    this.runtimeOverrides = next;
    return this.getEffectiveConfig();
  }
  bindStarter(starter) {
    this.starter = starter;
  }
  dismissSession(sessionId) {
    this.dismissedSessions.add(sessionId);
  }
  suppressNextChatCheck(sessionId) {
    this.suppressedNextChat.add(sessionId);
  }
  getLastDecision(sessionId) {
    return this.lastDecisions.get(sessionId);
  }
  evaluate(request) {
    const eff = this.getEffectiveConfig();
    const effectiveMode = request.modeOverride ?? eff.mode;
    const threshold = request.thresholdOverride !== void 0 && Number.isFinite(request.thresholdOverride) ? Math.max(0, Math.min(100, Math.round(request.thresholdOverride))) : eff.threshold;
    const decision = evaluateTaskForSwarm({
      ...request,
      modeOverride: effectiveMode,
      config: { autoDispatchMode: effectiveMode, autoDispatchThreshold: threshold }
    });
    if (request.sessionId !== void 0) this.lastDecisions.set(request.sessionId, decision);
    this.kctx.events.emit("autoDispatch:evaluated", {
      ...request.sessionId !== void 0 ? { sessionId: request.sessionId } : {},
      mode: effectiveMode,
      decision,
      source: request.source ?? "rpc",
      ts: decision.evaluatedAt
    });
    return decision;
  }
  resolveLiveAgent(sessionId) {
    const tracked = this.trackedAgents.get(sessionId);
    if (tracked !== void 0) return tracked;
    try {
      return this.kctx.ctx.get("agents")?.get(brandString3(sessionId));
    } catch {
      return void 0;
    }
  }
  isSwarmActiveForSession(session) {
    if (!this.store.isReady()) return false;
    try {
      const state = this.store.getState(session);
      return state !== null && (state.status === "active" || state.status === "paused");
    } catch {
      return false;
    }
  }
  isSwarmActiveForSessionId(sessionId) {
    if (this.startingSessions.has(sessionId)) return true;
    const agent = this.resolveLiveAgent(sessionId);
    if (agent !== void 0) return this.isSwarmActiveForSession(agent.session);
    try {
      const session = this.kctx.ctx.get("sessions")?.get(brandString3(sessionId));
      return session !== void 0 ? this.isSwarmActiveForSession(session) : false;
    } catch {
      return false;
    }
  }
  isMockProvider(agent) {
    const provider = agent.model.current()?.provider.trim().toLowerCase() ?? "";
    return provider === "mock" || provider === "test" || provider.startsWith("mock-");
  }
  clearOwnPendingCard(sessionId) {
    const pending = this.telemetry.getPendingQuestion(sessionId);
    if (pending !== null && isOwnCardId(pending.id)) {
      this.telemetry.setPendingQuestion(sessionId, null);
    }
  }
  invokeStarter(agent, prompt, decision) {
    if (this.starter === null || this.startingSessions.has(agent.id) || this.isSwarmActiveForSession(agent.session)) return;
    this.clearOwnPendingCard(agent.id);
    this.startingSessions.add(agent.id);
    void Promise.resolve(this.starter(agent, prompt, decision)).catch(() => {
    }).finally(() => {
      this.startingSessions.delete(agent.id);
    });
  }
  mountSuggestionCard(agent, prompt, decision) {
    if (this.telemetry.getPendingQuestion(agent.id) !== null || this.startingSessions.has(agent.id)) return;
    const handle = this.telemetry.setPendingQuestion(agent.id, {
      id: `autodisp-${Date.now()}`,
      title: `检测到适合 Swarm 并行协作的任务（评分 ${decision.score}）`,
      prompt: `${decision.reasons.slice(0, 3).join("；")}
推荐模式：${decision.recommendedMode}（${decision.recommendedWorkers} 工蜂）。${decision.savingsHint}`,
      options: [
        { id: "start", label: `一键启动 Swarm（推荐 ${decision.recommendedWorkers} 工蜂）`, recommended: true },
        { id: "single", label: "继续单代理" },
        { id: "dismiss", label: "本次会话不再提示" }
      ],
      allowFreeText: false
    });
    void handle.promise.then((answer) => {
      if (answer === null) return;
      const picked = answer.selectedOptionIds?.[0] ?? answer.answer;
      if (picked === "dismiss") this.dismissSession(agent.id);
      else if (picked === "start") this.invokeStarter(agent, prompt, decision);
    });
  }
  handleEscalation(signal) {
    this.kctx.events.emit("autoDispatch:escalation", { sessionId: signal.sessionId, signal, ts: signal.triggeredAt });
    const eff = this.getEffectiveConfig();
    if (!eff.escalationEnabled || eff.mode === "off" || this.dismissedSessions.has(signal.sessionId)) return;
    if (this.startingSessions.has(signal.sessionId) || this.isSwarmActiveForSessionId(signal.sessionId)) return;
    const agent = this.resolveLiveAgent(signal.sessionId);
    if (agent === void 0 || this.telemetry.getPendingQuestion(signal.sessionId) !== null) return;
    const handle = this.telemetry.setPendingQuestion(signal.sessionId, {
      id: `autoesc-${signal.trigger}-${signal.triggeredAt}`,
      title: signal.trigger === "context_bloat" ? "单代理上下文偏高，建议升级 Swarm" : "检测到测试连挂振荡，建议升级 Swarm",
      prompt: `${signal.reason}
建议命令：\`${signal.suggestedCommand}\``,
      options: [
        { id: "escalate", label: "升级 Swarm 独立审查/隔离修复", recommended: true },
        { id: "single", label: "继续单代理" },
        { id: "dismiss", label: "本次会话不再提示" }
      ],
      allowFreeText: false
    });
    void handle.promise.then((answer) => {
      if (answer === null) return;
      const picked = answer.selectedOptionIds?.[0] ?? answer.answer;
      if (picked === "dismiss") this.dismissSession(signal.sessionId);
      else if (picked === "escalate") {
        const dec = {
          score: 80,
          threshold: eff.threshold,
          verdict: "auto_swarm",
          shouldUseSwarm: true,
          reasons: [signal.reason],
          recommendedMode: signal.recommendedMode,
          recommendedWorkers: signal.recommendedWorkers,
          savingsHint: "动态升级可隔离修复并引入独立只读审查，避免上下文继续膨胀或振荡。",
          evaluatedAt: Date.now(),
          elapsedMs: 0
        };
        this.invokeStarter(agent, signal.suggestedCommand, dec);
      }
    });
  }
  installHooks() {
    this.disposers.push(
      this.kctx.events.on("handoff:started", (ev) => {
        this.clearOwnPendingCard(ev.sessionId);
      }, { phase: "bridge", scope: this.kctx.scope, label: "auto-dispatch:handoff-clear-card" }),
      this.kctx.hooks.on("agent/inbox/claimed", ({ agent, message }) => {
        const origin = agent.session.header.origin;
        if (origin === "side" || origin === "subagent") return;
        this.trackedAgents.set(agent.id, agent);
        const eff = this.getEffectiveConfig();
        if (eff.mode === "off" || this.dismissedSessions.has(agent.id) || this.startingSessions.has(agent.id) || this.isSwarmActiveForSession(agent.session)) return;
        if (message.source?.kind !== "user") return;
        const text = readMessageText(message.content).trim();
        if (!text || text.startsWith("/")) return;
        if (this.suppressedNextChat.delete(agent.id)) return;
        const decision = this.evaluate({ prompt: text, cwd: agent.session.header.cwd, sessionId: agent.id, source: "chat" });
        if (decision.verdict === "suggest_swarm") this.mountSuggestionCard(agent, text, decision);
        else if (decision.verdict === "auto_swarm" && !this.isMockProvider(agent)) this.invokeStarter(agent, text, decision);
      }, { phase: "policy", scope: this.kctx.scope, label: "auto-dispatch:inbox" }),
      this.kctx.hooks.on("agent/disposed", ({ agent }) => {
        this.clearSession(agent.id);
      }, { phase: "telemetry", scope: this.kctx.scope, label: "auto-dispatch:agent-disposed" }),
      this.kctx.events.on("scope:disposed", (ev) => {
        if (ev.scope.startsWith("session:")) {
          const sid = ev.scope.slice("session:".length);
          if (sid) this.clearSession(sid);
        }
      }, { phase: "bridge", scope: this.kctx.scope, label: "auto-dispatch:scope-cleanup" })
    );
    this.monitor = new AutoEscalationMonitor({
      hooks: this.kctx.hooks,
      scope: this.kctx.scope,
      getConfig: () => this.getEffectiveConfig(),
      isSwarmActive: (sid) => this.isSwarmActiveForSessionId(sid),
      onSignal: (signal) => this.handleEscalation(signal)
    });
  }
  clearSession(sessionId) {
    this.trackedAgents.delete(sessionId);
    this.lastDecisions.delete(sessionId);
    this.dismissedSessions.delete(sessionId);
    this.startingSessions.delete(sessionId);
    this.suppressedNextChat.delete(sessionId);
    this.monitor?.clearSession(sessionId);
  }
  dispose() {
    this.monitor?.dispose();
    this.monitor = null;
    for (const d of this.disposers.reverse()) {
      try {
        d();
      } catch {
      }
    }
    this.disposers.length = 0;
    this.trackedAgents.clear();
    this.lastDecisions.clear();
    this.dismissedSessions.clear();
    this.startingSessions.clear();
    this.suppressedNextChat.clear();
    this.starter = null;
  }
};
var AUTO_DISPATCH_TOKEN = createServiceToken("swarm.autoDispatch");
function createAutoDispatchModule() {
  let service = null;
  return {
    id: "auto-dispatch",
    dependsOn: ["store-board", "human-loop", "telemetry-sse"],
    description: "Zero-token pre-turn task scoring, 1-click Choice Card suggestions, guarded auto-start, and solo-session dynamic escalation.",
    setup(kctx) {
      service = new AutoDispatchService(kctx, kctx.require(STORE_TOKEN), kctx.require(TELEMETRY_TOKEN));
      kctx.provide(AUTO_DISPATCH_TOKEN, service);
      kctx.onDispose(() => {
        service?.dispose();
        service = null;
      });
    },
    dispose() {
      service?.dispose();
      service = null;
    }
  };
}

// src/modules/human-loop/approvals.ts
var HumanApprovalBridge = class {
  constructor(telemetry) {
    this.telemetry = telemetry;
  }
  /** Bind a scoped `approval/request` guard hook onto a worker's `Context`. */
  attachWorkerApprovalHook(options) {
    return options.hooks.on("approval/request", async (req) => {
      const isHeadless = options.ctx.get("appExit") !== void 0 && options.ctx.get("webServer") === void 0;
      const cfg = options.getConfig();
      const handle = this.telemetry.requestApproval(options.rootSessionId, {
        member: options.memberName,
        toolName: req.toolName,
        summary: req.reason ?? `@${options.memberName} 请求执行 ${req.toolName}`,
        timeoutMs: cfg.approvalTimeoutMs,
        headless: isHeadless,
        signal: req.signal
      });
      const decision = await handle.promise;
      return decision === "allow" ? "allowed-once" : "rejected";
    }, {
      phase: "guard",
      target: options.workerCtx,
      scope: options.scope,
      label: `human-loop:approval:${options.memberName}`
    });
  }
  /** Resolve a pending worker approval from `/dsh-swarm` `resolveApproval` RPC. */
  resolveApproval(sessionId, approvalId, decision) {
    const resolved = this.telemetry.resolveApproval(sessionId, approvalId, decision);
    return {
      ok: true,
      approvalId,
      decision,
      resolved
    };
  }
  /** List currently pending approvals for `sessionId`. */
  listPendingApprovals(sessionId) {
    return this.telemetry.getPendingApprovals(sessionId);
  }
};

// src/modules/human-loop/questions.ts
import { randomUUID as randomUUID2 } from "node:crypto";
import { brandString as brandString4 } from "@deepseek-ai/dsh-brand";
function extractQuestionSummary(rawArgs) {
  let obj = rawArgs;
  if (typeof rawArgs === "string") {
    try {
      obj = JSON.parse(rawArgs);
    } catch {
      return "等待您确认需求澄清问题";
    }
  }
  if (typeof obj !== "object" || obj === null) {
    return "等待您确认需求澄清问题";
  }
  const questions = obj.questions;
  if (!Array.isArray(questions) || questions.length === 0) {
    return "等待您确认需求澄清问题";
  }
  const first = questions[0];
  if (typeof first !== "object" || first === null) {
    return "等待您确认需求澄清问题";
  }
  const header = typeof first.header === "string" ? first.header.trim() : "";
  const question = typeof first.question === "string" ? first.question.trim() : "";
  if (header && question) return `${header}: ${question}`;
  return question || header || "等待您确认需求澄清问题";
}
function isPendingQuestionResult(result) {
  if (typeof result !== "object" || result === null) return false;
  const rec = result;
  const payload = rec.value ?? rec.output;
  if (typeof payload === "object" && payload !== null) {
    return payload.pending === true;
  }
  if (typeof payload === "string") {
    try {
      const parsed = JSON.parse(payload);
      return parsed?.pending === true;
    } catch {
      return false;
    }
  }
  return false;
}
function isTimedOutQuestionError(error) {
  if (typeof error !== "object" || error === null) return false;
  return error.code === "ASK_TIMED_OUT";
}
var HumanQuestionBridge = class {
  constructor(telemetry) {
    this.telemetry = telemetry;
  }
  pendingMeta = /* @__PURE__ */ new Map();
  /** Attach all coordinator question hooks onto `rootAgent.ctx` strictly through `DshHookGateway`. */
  attachCoordinatorHooks(hooks, rootAgent, scope) {
    const disposers = [];
    disposers.push(hooks.on("tools/execute", async (exec, next) => {
      if (exec.name !== "ask_user_question") {
        return next();
      }
      if (this.telemetry.getPendingQuestion(rootAgent.id) === null) {
        this.telemetry.setAwaitingQuestion(rootAgent.id, extractQuestionSummary(exec.arguments), String(exec.callId));
      }
      try {
        return await next();
      } catch (err) {
        if (!isTimedOutQuestionError(err) && this.telemetry.getPendingQuestion(rootAgent.id) === null) {
          this.telemetry.setAwaitingQuestion(rootAgent.id, null);
        }
        throw err;
      }
    }, {
      phase: "bridge",
      target: rootAgent.ctx,
      scope,
      label: "human-loop:question-tool-exec"
    }));
    disposers.push(hooks.on("tools/result", (exec, result) => {
      if (exec.name === "ask_user_question" && !isPendingQuestionResult(result) && this.telemetry.getPendingQuestion(rootAgent.id) === null) {
        this.telemetry.setAwaitingQuestion(rootAgent.id, null);
      }
    }, {
      phase: "telemetry",
      target: rootAgent.ctx,
      scope,
      label: "human-loop:question-tool-result"
    }));
    disposers.push(hooks.on("user-questions/request", async (req, next) => {
      const questions = req.questions ?? [];
      const firstQ = questions[0];
      const summary = firstQ ? firstQ.header ? `${firstQ.header}: ${firstQ.question}` : firstQ.question : "等待您确认需求澄清问题";
      const optionsById = /* @__PURE__ */ new Map();
      const options = (firstQ?.options ?? []).map((opt, idx) => {
        const optId = opt.label.trim() || `opt-${idx + 1}`;
        optionsById.set(optId, opt.label);
        return {
          id: optId,
          label: opt.label,
          ...opt.description !== void 0 ? { description: opt.description } : {},
          value: opt.label,
          ...idx === 0 && /推荐|\(recommended\)/i.test(opt.label) ? { recommended: true } : {}
        };
      });
      const callId = req.wait?.callId;
      const qId = (callId ?? firstQ?.id ?? `q-${randomUUID2().slice(0, 8)}`).trim();
      const isApprovalIntent = firstQ?.intent?.kind === "approval";
      const metaEntry = {
        ...callId !== void 0 ? { callId } : {},
        questionIds: questions.map((q) => q.id),
        optionsById
      };
      this.pendingMeta.set(rootAgent.id, metaEntry);
      const mountQuestion = (timedOutInChat) => this.telemetry.setPendingQuestion(rootAgent.id, {
        id: qId,
        ...callId !== void 0 ? { callId: String(callId) } : {},
        ...firstQ?.header ? { title: firstQ.header } : {},
        prompt: firstQ?.question ?? summary,
        options,
        allowFreeText: !isApprovalIntent,
        ...firstQ?.multiSelect !== void 0 ? { multiSelect: firstQ.multiSelect } : {},
        ...timedOutInChat ? { timedOutInChat: true } : { signal: req.signal }
      });
      const handle = mountQuestion(false);
      let keepPending = false;
      const nextPromise = next();
      void nextPromise.catch(() => {
      });
      const cardAnswerPromise = new Promise((resolveCard) => {
        void handle.promise.then((ans) => {
          if (ans !== null) resolveCard({ kind: "card", ans });
        });
      });
      try {
        const winner = await Promise.race([
          nextPromise.then((res) => ({ kind: "next", res })),
          cardAnswerPromise
        ]);
        if (winner.kind === "next") {
          handle.clear();
          return winner.res;
        }
        const selectedLabels = (winner.ans.selectedOptionIds ?? []).map((id) => optionsById.get(id) ?? id).filter((s) => s.trim().length > 0);
        const textAns = winner.ans.answer.trim();
        const resolvedSelected = selectedLabels.length > 0 ? selectedLabels : textAns ? [textAns] : [];
        const isCustom = selectedLabels.length === 0 && textAns.length > 0;
        const answerPayload = {
          answers: (questions.length > 0 ? questions : [{ id: qId }]).map((q, idx) => idx === 0 ? { id: q.id, selected: resolvedSelected, ...isCustom ? { custom: textAns } : {} } : { id: q.id, selected: textAns ? [textAns] : [] })
        };
        return answerPayload;
      } catch (err) {
        if (req.wait?.timed === true && isTimedOutQuestionError(err)) {
          keepPending = true;
          this.pendingMeta.set(rootAgent.id, metaEntry);
          mountQuestion(true);
        }
        throw err;
      } finally {
        if (!keepPending) {
          this.pendingMeta.delete(rootAgent.id);
          handle.clear();
          this.telemetry.setPendingQuestion(rootAgent.id, null);
        }
      }
    }, {
      phase: "guard",
      target: rootAgent.ctx,
      scope,
      label: "human-loop:user-questions-bridge"
    }));
    disposers.push(hooks.on("agent/inbox/claimed", ({ agent, message }) => {
      if (agent.id === rootAgent.id && message.source.kind === "user-question-reply") {
        this.pendingMeta.delete(rootAgent.id);
        this.telemetry.setPendingQuestion(rootAgent.id, null);
      }
    }, {
      phase: "bridge",
      target: rootAgent.ctx,
      scope,
      label: "human-loop:question-reply-claimed"
    }));
    return () => {
      let removed = false;
      for (const d of disposers) {
        if (d()) removed = true;
      }
      return removed;
    };
  }
  /** Deliver a user reply from Swarm Choice Cards (`answerQuestion` RPC). */
  answerQuestion(params) {
    const { ctx, sessionId, liveAgent, questionId, rawAnswer, selectedOptionIds } = params;
    const effectiveAnswer = rawAnswer || (selectedOptionIds?.join(", ") ?? "");
    const sid = brandString4(sessionId);
    const pendingBefore = this.telemetry.getPendingQuestion(sessionId);
    const meta = this.pendingMeta.get(sid);
    const callIdStr = pendingBefore?.callId ?? (meta?.callId !== void 0 ? String(meta.callId) : void 0);
    const uqSvc = ctx.get("userQuestions");
    if (liveAgent !== void 0 && uqSvc !== void 0 && callIdStr !== void 0) {
      const resolvedLabels = (selectedOptionIds ?? []).map((id) => meta?.optionsById.get(id) ?? id).filter((s) => s.trim().length > 0);
      const selected = resolvedLabels.length > 0 ? resolvedLabels : [effectiveAnswer];
      const isCustom = resolvedLabels.length === 0 && rawAnswer.length > 0;
      const questionIds = meta?.questionIds && meta.questionIds.length > 0 ? meta.questionIds : [questionId];
      const answerBatch = {
        answers: questionIds.map((qid, idx) => idx === 0 ? { id: qid, selected, ...isCustom ? { custom: rawAnswer } : {} } : { id: qid, selected: [effectiveAnswer] })
      };
      try {
        const delivered = uqSvc.answer(liveAgent, brandString4(callIdStr), answerBatch);
        if (delivered) {
          this.telemetry.answerPendingQuestion(sessionId, questionId, effectiveAnswer, selectedOptionIds);
          this.pendingMeta.delete(sid);
          return {
            ok: true,
            questionId,
            resolved: true,
            deliveredVia: "userQuestions"
          };
        }
      } catch (err) {
        if (pendingBefore?.timedOutInChat === true) {
          throw SwarmActionError.badRequest(err instanceof Error ? err.message : String(err));
        }
      }
    }
    const resolved = this.telemetry.answerPendingQuestion(sessionId, questionId, effectiveAnswer, selectedOptionIds);
    if (resolved) {
      this.pendingMeta.delete(sid);
    }
    const deliveredVia = !resolved ? "none" : pendingBefore !== null && !pendingBefore.timedOutInChat && meta !== void 0 ? "foreground" : "telemetry";
    return {
      ok: true,
      questionId,
      resolved,
      deliveredVia
    };
  }
  clearSession(sessionId) {
    const sid = brandString4(sessionId);
    this.pendingMeta.delete(sid);
    this.telemetry.setPendingQuestion(sessionId, null);
  }
  disposeAll() {
    this.pendingMeta.clear();
  }
};

// src/modules/human-loop/index.ts
var HUMAN_LOOP_TOKEN = createServiceToken("swarm.humanLoop");
function createHumanLoopModule() {
  let service = null;
  return {
    id: "human-loop",
    dependsOn: ["store-board", "telemetry-sse"],
    description: "Worker approval guard hooks and bidirectional Choice Cards question bridge",
    setup(kctx) {
      const telemetry = kctx.require(TELEMETRY_TOKEN);
      const approvals = new HumanApprovalBridge(telemetry);
      const questions = new HumanQuestionBridge(telemetry);
      service = { approvals, questions };
      kctx.provide(HUMAN_LOOP_TOKEN, service);
      kctx.events.on("scope:disposed", (ev) => {
        if (ev.scope.startsWith("session:")) {
          const sid = ev.scope.slice("session:".length);
          if (sid) questions.clearSession(sid);
        }
      }, { phase: "bridge", scope: kctx.scope, label: "human-loop:scope-cleanup" });
      kctx.onDispose(() => {
        questions.disposeAll();
        service = null;
      });
    },
    dispose() {
      service?.questions.disposeAll();
      service = null;
    }
  };
}

// src/modules/proc/exec.ts
import { execFile as execFile3, spawn as spawn2 } from "node:child_process";
import { existsSync as existsSync3, readFileSync as readFileSync2 } from "node:fs";
import { dirname as dirname2, join as join4, resolve as resolve2 } from "node:path";

// src/modules/proc/distro.ts
import { existsSync, readFileSync } from "node:fs";
var SAFE_WSL_DISTRO_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
function assertSafeWslDistro(distro) {
  const d = distro.trim() || DEFAULT_WSL_DISTRO;
  if (!SAFE_WSL_DISTRO_RE.test(d)) {
    throw new Error(`dsh-swarm: 非法 WSL 发行版名称 "${distro}"`);
  }
  return d;
}
function safeWslDistro(raw) {
  const candidate = raw?.trim() || DEFAULT_WSL_DISTRO;
  return SAFE_WSL_DISTRO_RE.test(candidate) ? candidate : DEFAULT_WSL_DISTRO;
}
function assertSafeWslWorktreePath(wslPath) {
  if (!wslPath || wslPath.includes("\0") || !wslPath.startsWith("/")) {
    throw new Error(`dsh-swarm: 非法 WSL 工作树路径 "${wslPath}"`);
  }
  const parts = wslPath.split("/");
  if (parts.some((p) => p === ".." || p === ".")) {
    throw new Error(`dsh-swarm: 拒绝含越界段的 WSL 工作树路径 "${wslPath}"`);
  }
}
function isWslPlatform() {
  if (process.platform !== "linux") return false;
  if (process.env.WSL_DISTRO_NAME || process.env.WSL_INTEROP) return true;
  try {
    if (!existsSync("/proc/version")) return false;
    return /microsoft|wsl/i.test(readFileSync("/proc/version", "utf8"));
  } catch {
    return false;
  }
}
function windowsPathToWslPath(winPath) {
  const cleaned = winPath.trim().replace(/^(?:\\\\\?\\|\/\/\?\/)(?=[A-Za-z]:[\\/])/, "").replace(/\\/g, "/");
  if (cleaned.startsWith("/")) return cleaned;
  const driveWithRest = /^([A-Za-z]):\/(.*)$/.exec(cleaned);
  if (driveWithRest) {
    const drive = driveWithRest[1].toLowerCase();
    const rest = driveWithRest[2].replace(/\/+$/, "");
    return rest ? `/mnt/${drive}/${rest}` : `/mnt/${drive}`;
  }
  const driveOnly = /^([A-Za-z]):$/.exec(cleaned);
  if (driveOnly) return `/mnt/${driveOnly[1].toLowerCase()}`;
  return cleaned;
}
function wslPathToWindowsPath(wslPath, distro = DEFAULT_WSL_DISTRO) {
  const cleaned = wslPath.trim().replace(/\\/g, "/");
  const mntMatch = /^\/mnt\/([a-zA-Z])(?:\/(.*))?$/.exec(cleaned);
  if (mntMatch) {
    const drive = mntMatch[1].toUpperCase();
    const rest = (mntMatch[2] ?? "").replace(/\//g, "\\");
    return rest ? `${drive}:\\${rest}` : `${drive}:\\`;
  }
  if (cleaned.startsWith("/")) {
    const safeDistro = safeWslDistro(distro);
    return `\\\\wsl.localhost\\${safeDistro}${cleaned.replace(/\//g, "\\")}`;
  }
  return wslPath;
}

// src/modules/proc/env.ts
var SECRET_ENV_KEY_RE = /(?:KEY|PASSWORD|SECRET|TOKEN)/i;
var DSH_ENV_KEY_RE = /^DSH_/i;
var COMMON_SAFE_ENV_KEYS = /* @__PURE__ */ new Set([
  "PATH",
  "PATHEXT",
  "SYSTEMROOT",
  "WINDIR",
  "COMSPEC",
  "TEMP",
  "TMP",
  "TMPDIR",
  "HOME",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "XDG_CACHE_HOME",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_STATE_HOME",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TERM",
  "NO_COLOR",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "no_proxy",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "NODE_EXTRA_CA_CERTS",
  "USER",
  "USERNAME",
  "SHELL",
  "PROGRAMFILES",
  "PROGRAMFILES(X86)",
  "COMMONPROGRAMFILES"
]);
var VENDOR_ALLOWED_ENV_PREFIXES = {
  dsh: ["DEEPSEEK_", "OPENAI_", "ANTHROPIC_", "GEMINI_", "GOOGLE_API_KEY"],
  claude: ["ANTHROPIC_", "CLAUDE_"],
  codex: ["OPENAI_", "CODEX_"],
  gemini: ["GEMINI_", "GOOGLE_API_KEY", "GOOGLE_GENAI_"],
  opencode: ["OPENCODE_", "OPENAI_", "ANTHROPIC_", "DEEPSEEK_", "GEMINI_"],
  acp: ["ACP_"]
};
function scrubVerifyEnv(baseEnv = process.env) {
  const clean = {};
  for (const [k, v] of Object.entries(baseEnv)) {
    if (v === void 0) continue;
    if (SECRET_ENV_KEY_RE.test(k) || DSH_ENV_KEY_RE.test(k)) continue;
    clean[k] = v;
  }
  clean.CI = "1";
  clean.PYTHONUTF8 = "1";
  clean.LANG = clean.LANG || "C.UTF-8";
  return clean;
}
function scrubExternalEnv(kind, baseEnv = process.env) {
  const out = { CI: "1", PYTHONUTF8: "1", LANG: "C.UTF-8" };
  const allowedPrefixes = VENDOR_ALLOWED_ENV_PREFIXES[kind];
  for (const [key, val] of Object.entries(baseEnv)) {
    if (val === void 0) continue;
    const upper = key.toUpperCase();
    if (upper.startsWith("DSH_") || upper.startsWith("LINGSHU_")) continue;
    if (COMMON_SAFE_ENV_KEYS.has(upper)) {
      out[key] = val;
      continue;
    }
    if (allowedPrefixes.some((prefix) => upper.startsWith(prefix))) {
      out[key] = val;
    }
  }
  return out;
}

// src/modules/proc/prune.ts
import { randomBytes } from "node:crypto";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join as join2 } from "node:path";
var ANSI_ESCAPE_RE = /\x1B\[[0-9;?]*[ -/]*[@-~]|\x1B\][^\x07]*(?:\x07|\x1B\\)|\x1B[@-Z\\-_]/g;
var ERROR_SIGNAL_RE = /(?:^|\s)(?:error|fail(?:ed|ure)?|exception|assertionerror|typeerror|referenceerror|syntaxerror|traceback|panic|err!|ts\d{4}|enoent|eacces|ebusy|eperm|eisdir|killed|timeout|✗|×)/i;
var SAFE_LOG_LABEL_RE = /[^a-zA-Z0-9_-]+/g;
var DEFAULT_MAX_PRUNE_CHARS = 4e3;
var DEFAULT_MAX_TAIL_LINES = 30;
var DEFAULT_MAX_LINE_CHARS = 240;
function normalizeTerminalLine(line, maxLineChars = DEFAULT_MAX_LINE_CHARS) {
  const segs = line.split("\r");
  const latest = segs[segs.length - 1] ?? "";
  const stripped = latest.replace(ANSI_ESCAPE_RE, "").replace(/\t/g, "  ");
  if (stripped.length <= maxLineChars) return stripped;
  return `${stripped.slice(0, Math.max(0, maxLineChars - 1))}…`;
}
function collapseDuplicateLines(lines) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const cur = lines[i];
    let count = 1;
    while (i + count < lines.length && lines[i + count] === cur) {
      count += 1;
    }
    if (count >= 3 && cur.trim().length > 0) {
      out.push(`${cur} (×${count})`);
    } else {
      for (let k = 0; k < count; k += 1) out.push(cur);
    }
    i += count;
  }
  return out;
}
function persistRawLogAtomic(logDir, label, raw) {
  const safeLabel = (label || "verify").replace(SAFE_LOG_LABEL_RE, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "verify";
  const fileName = `${safeLabel}-${Date.now()}-${randomBytes(3).toString("hex")}.log`;
  const targetPath = join2(logDir, fileName);
  const tmpPath = `${targetPath}.tmp-${process.pid}`;
  try {
    mkdirSync(logDir, { recursive: true });
    writeFileSync(tmpPath, raw.replace(/\r\n/g, "\n"), "utf8");
    renameSync(tmpPath, targetPath);
    return targetPath;
  } catch {
    try {
      rmSync(tmpPath, { force: true });
    } catch {
    }
    return void 0;
  }
}
function smartPruneCommandOutput(raw, options = {}) {
  const maxChars = Math.max(256, Math.trunc(options.maxChars ?? DEFAULT_MAX_PRUNE_CHARS));
  const maxTailLines = Math.max(1, Math.trunc(options.maxTailLines ?? DEFAULT_MAX_TAIL_LINES));
  const maxLineChars = Math.max(40, Math.trunc(options.maxLineChars ?? DEFAULT_MAX_LINE_CHARS));
  const normalizedLines = raw.replace(/\r\n/g, "\n").split("\n").map((l) => normalizeTerminalLine(l, maxLineChars)).filter((l) => l.trim().length > 0);
  const collapsed = collapseDuplicateLines(normalizedLines);
  const fullClean = collapsed.join("\n");
  if (fullClean.length <= maxChars) {
    return {
      text: fullClean,
      tailLines: collapsed.slice(-maxTailLines),
      truncated: false,
      originalChars: raw.length,
      prunedChars: fullClean.length
    };
  }
  const logPath = options.logDir ? persistRawLogAtomic(options.logDir, options.label ?? "verify", raw) : void 0;
  const firstErrIdx = collapsed.findIndex((l) => ERROR_SIGNAL_RE.test(l));
  const usedIndices = /* @__PURE__ */ new Set();
  let errText = "";
  if (firstErrIdx >= 0) {
    const start = Math.max(0, firstErrIdx - 2);
    const end = Math.min(collapsed.length, firstErrIdx + 22);
    const errBlock = [];
    for (let i = start; i < end; i += 1) {
      usedIndices.add(i);
      errBlock.push(collapsed[i]);
    }
    errText = errBlock.join("\n");
  }
  const tailStart = Math.max(0, collapsed.length - Math.min(18, maxTailLines));
  const tailBlock = [];
  for (let i = tailStart; i < collapsed.length; i += 1) {
    if (!usedIndices.has(i)) tailBlock.push(collapsed[i]);
  }
  const tailText = tailBlock.join("\n");
  const footer = logPath ? `
[完整原始日志: ${logPath}]` : "\n[输出已智能截断以节省上下文]";
  const sep2 = "\n... [已智能折叠中间输出] ...\n";
  const budget = Math.max(128, maxChars - footer.length);
  let body;
  if (errText && tailText) {
    const innerBudget = Math.max(64, budget - sep2.length);
    const errCap = Math.max(64, Math.floor(innerBudget * 0.58));
    const tailCap = Math.max(64, innerBudget - Math.min(errText.length, errCap));
    const trimmedErr = errText.length > errCap ? `${errText.slice(0, Math.max(0, errCap - 1))}…` : errText;
    const trimmedTail = tailText.length > tailCap ? `…${tailText.slice(tailText.length - Math.max(0, tailCap - 1))}` : tailText;
    body = `${trimmedErr}${sep2}${trimmedTail}`;
  } else if (errText) {
    body = errText.length > budget ? `${errText.slice(0, Math.max(0, budget - 1))}…` : errText;
  } else if (tailText) {
    body = tailText.length > budget ? `…${tailText.slice(tailText.length - Math.max(0, budget - 1))}` : tailText;
  } else {
    body = fullClean.slice(0, budget);
  }
  const text = `${body}${footer}`;
  const tailLines = collapsed.slice(-maxTailLines);
  if (logPath) {
    tailLines.push(`[完整日志] ${logPath}`);
  }
  return {
    text,
    tailLines: tailLines.slice(-maxTailLines),
    truncated: true,
    ...logPath ? { logPath } : {},
    originalChars: raw.length,
    prunedChars: text.length
  };
}

// src/modules/proc/pwsh.ts
import { execFile } from "node:child_process";
import { existsSync as existsSync2 } from "node:fs";
import { dirname, join as join3, resolve } from "node:path";
import { fileURLToPath } from "node:url";
var PWSH_PROBE_TTL_MS = 3e4;
var SETUP_HINT_WIN = "未检测到 PowerShell 7.x，已禁用回退至 cmd.exe / PowerShell 5.1。请运行 scripts/setup-pwsh7-win.ps1 安装项目隔离便携版 PowerShell 7.4 LTS。";
var QUOTED_EXE_START_RE = /^(\s*)(["'])([^"']+)\2(\s+)(.*)$/s;
var PWSH_BINARY_OP_START_RE = /^(?:&&|\|\||\||;|>>|>|2>&1|\+|-eq\b|-ne\b|-lt\b|-le\b|-gt\b|-ge\b|-like\b|-notlike\b|-match\b|-notmatch\b|-contains\b|-in\b|-replace\b|-split\b|-join\b|-and\b|-or\b|-xor\b|-band\b|-bor\b|-bxor\b|-is\b|-as\b|-f\b)/i;
var EXE_PATH_HINT_RE = /(?:[\\/]|(?:\.(?:exe|cmd|bat|ps1|com))$)/i;
var PWSH7_SETUP_HINT_WIN = SETUP_HINT_WIN;
var cachedPwshProbe = null;
function findBundledPwsh7(startDir) {
  const exeName = process.platform === "win32" ? "pwsh.exe" : "pwsh";
  const roots = [];
  if (startDir) roots.push(resolve(startDir));
  try {
    roots.push(dirname(fileURLToPath(import.meta.url)));
  } catch {
  }
  roots.push(resolve(process.cwd()));
  const seen = /* @__PURE__ */ new Set();
  for (const start of roots) {
    let cursor = start;
    for (let depth = 0; depth < 8; depth += 1) {
      if (seen.has(cursor)) break;
      seen.add(cursor);
      const candidate = join3(cursor, "env", "win", "pwsh", exeName);
      if (existsSync2(candidate)) return candidate;
      const parent = dirname(cursor);
      if (parent === cursor) break;
      cursor = parent;
    }
  }
  return null;
}
function findPwshOnPath() {
  const pathEnv = process.env.PATH ?? process.env.Path ?? "";
  if (!pathEnv) return null;
  const sep2 = process.platform === "win32" ? ";" : ":";
  const exeNames = process.platform === "win32" ? ["pwsh.exe", "pwsh"] : ["pwsh"];
  for (const rawDir of pathEnv.split(sep2)) {
    const dir = rawDir.trim().replace(/^"|"$/g, "");
    if (!dir) continue;
    for (const exe of exeNames) {
      const candidate = join3(dir, exe);
      if (existsSync2(candidate)) return candidate;
    }
  }
  return null;
}
function probePwshVersion(candidatePath) {
  return new Promise((resolvePromise) => {
    execFile(
      candidatePath,
      ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", "$PSVersionTable.PSVersion.ToString()"],
      { windowsHide: true, timeout: 4e3, encoding: "utf8" },
      (error, stdout, stderr) => {
        if (error) {
          resolvePromise({ ok: false, error: (stderr || error.message).trim() });
          return;
        }
        const version = (stdout ?? "").trim().split(/\r?\n/)[0]?.trim() ?? "";
        const m = /^(\d+)\.\d+/.exec(version);
        const major = m ? Number(m[1]) : void 0;
        if (!version || major === void 0 || !Number.isFinite(major)) {
          resolvePromise({ ok: false, error: `无法解析 PowerShell 版本输出: "${version}"` });
          return;
        }
        resolvePromise({ ok: true, version, major });
      }
    );
  });
}
async function probePwshEnvironment(configPwsh7Path, options = {}) {
  const isWin = process.platform === "win32";
  const required = options.requirePwsh7 ?? isWin;
  const cacheKey = `${process.platform}|${required ? "1" : "0"}|${configPwsh7Path ?? ""}|${process.env.LINGSHU_PWSH7_PATH ?? ""}|${process.env.DSH_PWSH_PATH ?? ""}`;
  const now = Date.now();
  if (!options.forceRefresh && cachedPwshProbe && cachedPwshProbe.key === cacheKey && cachedPwshProbe.expiresAt > now) {
    return cachedPwshProbe.status;
  }
  const bundledPath = findBundledPwsh7();
  const candidates = [];
  const seen = /* @__PURE__ */ new Set();
  const pushCandidate = (rawPath, bundled) => {
    const trimmed = rawPath?.trim();
    if (!trimmed) return;
    const key = isWin ? resolve(trimmed).toLowerCase() : resolve(trimmed);
    if (seen.has(key)) return;
    seen.add(key);
    if (existsSync2(trimmed)) {
      candidates.push({ path: resolve(trimmed), bundled });
    }
  };
  pushCandidate(configPwsh7Path, false);
  pushCandidate(process.env.LINGSHU_PWSH7_PATH, bundledPath !== null && process.env.LINGSHU_PWSH7_PATH !== void 0 && resolve(process.env.LINGSHU_PWSH7_PATH).toLowerCase() === bundledPath.toLowerCase());
  pushCandidate(process.env.DSH_PWSH_PATH, bundledPath !== null && process.env.DSH_PWSH_PATH !== void 0 && resolve(process.env.DSH_PWSH_PATH).toLowerCase() === bundledPath.toLowerCase());
  pushCandidate(bundledPath, true);
  pushCandidate(findPwshOnPath(), false);
  let lastError;
  for (const cand of candidates) {
    const res = await probePwshVersion(cand.path);
    if (!res.ok) {
      lastError = res.error;
      continue;
    }
    if ((res.major ?? 0) >= 7) {
      const status2 = {
        required,
        available: true,
        bundled: cand.bundled,
        path: cand.path,
        version: res.version,
        majorVersion: res.major,
        utf8Locked: true,
        curlAliasRemoved: true,
        fallbackBlocked: required,
        shadowEngine: isWin ? "pwsh7" : isWslPlatform() ? "wsl-bash" : "posix-sh",
        checkedAt: now
      };
      cachedPwshProbe = { key: cacheKey, status: status2, expiresAt: now + PWSH_PROBE_TTL_MS };
      return status2;
    }
    lastError = `检测到 PowerShell ${res.version ?? "unknown"}（低于 7.0），已拒绝作为 pwsh7 使用`;
  }
  const fallbackEngine = isWin ? "fallback" : isWslPlatform() ? "wsl-bash" : "posix-sh";
  const status = {
    required,
    available: false,
    bundled: false,
    utf8Locked: !isWin,
    curlAliasRemoved: !isWin,
    fallbackBlocked: required,
    shadowEngine: fallbackEngine,
    ...isWin ? { setupHint: SETUP_HINT_WIN } : {},
    ...lastError ? { error: lastError } : isWin ? { error: "未找到可用的 PowerShell 7.x 可执行文件" } : {},
    checkedAt: now
  };
  cachedPwshProbe = { key: cacheKey, status, expiresAt: now + PWSH_PROBE_TTL_MS };
  return status;
}
function normalizePwsh7QuotedCommand(command) {
  const m = QUOTED_EXE_START_RE.exec(command);
  if (!m) return command;
  const [, indent, quote, exePath, ws, rest] = m;
  if (!EXE_PATH_HINT_RE.test(exePath)) return command;
  if (!rest || PWSH_BINARY_OP_START_RE.test(rest.trimStart())) return command;
  return `${indent}& ${quote}${exePath}${quote}${ws}${rest}`;
}
function buildPwsh7CommandArgs(command, options = {}) {
  const utf8NoBom = options.utf8NoBom ?? true;
  const removeCurlAlias = options.removeCurlAlias ?? true;
  const encoded = options.encoded ?? true;
  const normalizedCommand = normalizePwsh7QuotedCommand(command);
  const lines = [];
  if (utf8NoBom) {
    lines.push(
      "[Console]::InputEncoding = [Console]::OutputEncoding = $OutputEncoding = [System.Text.UTF8Encoding]::new($false)",
      "$PSDefaultParameterValues['*:Encoding'] = 'utf8NoBOM'"
    );
  }
  if (removeCurlAlias) {
    lines.push("Remove-Item Alias:curl -ErrorAction SilentlyContinue");
  }
  lines.push(
    "$global:LASTEXITCODE = 0",
    normalizedCommand,
    "$__dshOk = $?",
    "if ($LASTEXITCODE -is [int] -and $LASTEXITCODE -ne 0) { exit $LASTEXITCODE }",
    "if (-not $__dshOk) { exit 1 }"
  );
  const script = lines.join("\n");
  if (encoded) {
    return ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")];
  }
  return ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script];
}

// src/modules/proc/wsl.ts
import { execFile as execFile2, spawn } from "node:child_process";
var WSL_PROBE_TTL_MS = 3e4;
var WSL_CLEAN_ROOT_GUARD = [
  'REAL_HOME="$(getent passwd "$(id -u)" 2>/dev/null | cut -d: -f6 || printf "%s" "${HOME:-}")"',
  'CLEAN_ROOT="${LINGSHU_WSL_CLEAN_ROOT:-$REAL_HOME/.lingshu-swarm-clean}"',
  'case "$CLEAN_ROOT" in',
  '  "$REAL_HOME"|"$REAL_HOME/"|"$REAL_HOME/.dsh"|"$REAL_HOME/.dsh/"*|"$REAL_HOME/.agents"|"$REAL_HOME/.agents/"*|"/")',
  '    printf "ERROR: unsafe CLEAN_ROOT=%s\\n" "$CLEAN_ROOT" >&2; exit 2 ;;',
  "  /mnt/[a-zA-Z]|/mnt/[a-zA-Z]/*)",
  '    printf "ERROR: CLEAN_ROOT must be native ext4, got %s\\n" "$CLEAN_ROOT" >&2; exit 2 ;;',
  "esac"
].join("\n");
var WSL_WORKTREE_SCOPE_GUARD = [
  WSL_CLEAN_ROOT_GUARD,
  'case "$WT" in',
  '  "$CLEAN_ROOT/wt/"*) ;;',
  '  *) printf "ERROR: refusing WSL worktree outside %s/wt/: %s\\n" "$CLEAN_ROOT" "$WT" >&2; exit 2 ;;',
  "esac",
  'case "$WT" in',
  '  */../*|*/..|./*) printf "ERROR: refusing traversal path: %s\\n" "$WT" >&2; exit 2 ;;',
  "esac"
].join("\n");
var WSL_EXECUTABLE = "wsl.exe";
var cachedWslProbe = null;
function decodeWslConsole(buf) {
  const text = buf.includes(0) ? buf.toString("utf16le") : buf.toString("utf8");
  return text.replace(/^\uFEFF/, "").replace(/\uFEFF/g, "").replace(/\0/g, "");
}
function buildWslInvocation(distro, args, options) {
  const safe = assertSafeWslDistro(distro);
  const prefix = ["-d", safe];
  if (options?.cwd) prefix.push("--cd", options.cwd);
  return {
    executable: WSL_EXECUTABLE,
    args: [...prefix, "--exec", ...args]
  };
}
function runWslBash(distro, script, args = [], options) {
  const safe = assertSafeWslDistro(distro);
  return new Promise((resolvePromise) => {
    const isLinux = process.platform === "linux";
    const hasBinaryInput = Boolean(options?.input && options.input.byteLength > 0);
    const file = isLinux ? "bash" : WSL_EXECUTABLE;
    let cmdArgs;
    let stdinPayload;
    if (isLinux) {
      cmdArgs = ["-c", script, "dsh-wsl-bridge", ...args];
      stdinPayload = hasBinaryInput ? options.input : void 0;
    } else if (hasBinaryInput) {
      const b64 = Buffer.from(script, "utf8").toString("base64");
      cmdArgs = ["-d", safe, "--exec", "bash", "-c", `source <(printf %s ${b64} | base64 -d)`, "dsh-wsl-bridge", ...args];
      stdinPayload = options.input;
    } else {
      cmdArgs = ["-d", safe, "--exec", "bash", "-s", "--", ...args];
      stdinPayload = Buffer.from(script, "utf8");
    }
    const child = spawn(file, cmdArgs, {
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"]
    });
    const outChunks = [];
    const errChunks = [];
    let outLen = 0;
    let errLen = 0;
    let settled = false;
    const timer = options?.timeoutMs ? setTimeout(() => {
      if (settled) return;
      try {
        child.kill("SIGKILL");
      } catch {
      }
    }, options.timeoutMs) : null;
    timer?.unref?.();
    child.stdout?.on("data", (chunk) => {
      if (outLen < 64 * 1024 * 1024) {
        outChunks.push(chunk);
        outLen += chunk.byteLength;
      }
    });
    child.stderr?.on("data", (chunk) => {
      if (errLen < 2 * 1024 * 1024) {
        errChunks.push(chunk);
        errLen += chunk.byteLength;
      }
    });
    const finish = (code, errMsg) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolvePromise({
        code,
        stdout: Buffer.concat(outChunks),
        stderr: errMsg ? `${Buffer.concat(errChunks).toString("utf8")}
${errMsg}`.trim() : Buffer.concat(errChunks).toString("utf8")
      });
    };
    child.once("error", (err) => finish(1, err.message));
    child.once("close", (code) => finish(typeof code === "number" ? code : 1));
    if (child.stdin) {
      if (stdinPayload && stdinPayload.byteLength > 0) {
        child.stdin.end(stdinPayload);
      } else {
        child.stdin.end();
      }
    }
  });
}
async function probeWslEnvironment(distro = DEFAULT_WSL_DISTRO, options = {}) {
  const enabled = options.enabled ?? true;
  const safeDistro = safeWslDistro(distro);
  const cacheKey = `${process.platform}|${enabled ? "1" : "0"}|${safeDistro}|${process.env.LINGSHU_WSL_CLEAN_ROOT ?? ""}`;
  const now = Date.now();
  if (!options.forceRefresh && cachedWslProbe && cachedWslProbe.key === cacheKey && cachedWslProbe.expiresAt > now) {
    return cachedWslProbe.status;
  }
  const plat = process.platform === "win32" || process.platform === "linux" || process.platform === "darwin" ? process.platform : "other";
  if (!enabled) {
    const status2 = {
      platform: plat,
      inWsl: isWslPlatform(),
      enabled: false,
      available: false,
      distro: safeDistro,
      isolatedEnvReady: false,
      checkedAt: now
    };
    cachedWslProbe = { key: cacheKey, status: status2, expiresAt: now + WSL_PROBE_TTL_MS };
    return status2;
  }
  if (process.platform !== "win32" && process.platform !== "linux") {
    const status2 = {
      platform: plat,
      inWsl: false,
      enabled: true,
      available: false,
      isolatedEnvReady: false,
      setupHint: "当前系统不支持内置 WSL2 执行底座。",
      checkedAt: now
    };
    cachedWslProbe = { key: cacheKey, status: status2, expiresAt: now + WSL_PROBE_TTL_MS };
    return status2;
  }
  if (process.platform === "win32") {
    const listRes = await new Promise((resolvePromise) => {
      execFile2(WSL_EXECUTABLE, ["-l", "-q"], { windowsHide: true, timeout: 6e3, encoding: "buffer" }, (err, stdout, stderr) => {
        const outBuf = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout ?? "");
        const errStr = Buffer.isBuffer(stderr) ? decodeWslConsole(stderr) : String(stderr ?? "");
        resolvePromise({ code: err ? 1 : 0, stdout: outBuf, stderr: err ? errStr || err.message : errStr });
      });
    });
    if (listRes.code !== 0) {
      const status2 = {
        platform: plat,
        inWsl: false,
        enabled: true,
        available: false,
        distro: safeDistro,
        isolatedEnvReady: false,
        setupHint: "未检测到 WSL2，请先运行 `wsl --install -d Ubuntu-24.04`（当前自动使用 Windows 本机工作树）。",
        error: listRes.stderr.trim() || "wsl.exe 不可用",
        checkedAt: now
      };
      cachedWslProbe = { key: cacheKey, status: status2, expiresAt: now + WSL_PROBE_TTL_MS };
      return status2;
    }
    const distros = decodeWslConsole(listRes.stdout).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    if (!distros.some((d) => d.toLowerCase() === safeDistro.toLowerCase())) {
      const status2 = {
        platform: plat,
        inWsl: false,
        enabled: true,
        available: false,
        distro: safeDistro,
        isolatedEnvReady: false,
        setupHint: `未找到 WSL2 发行版 "${safeDistro}"（已安装：${distros.join(", ") || "无"}）。`,
        checkedAt: now
      };
      cachedWslProbe = { key: cacheKey, status: status2, expiresAt: now + WSL_PROBE_TTL_MS };
      return status2;
    }
  }
  const probeScript = [
    'REAL_HOME="$(getent passwd "$(id -u)" 2>/dev/null | cut -d: -f6 || printf "%s" "${HOME:-}")"',
    'CLEAN_ROOT="${LINGSHU_WSL_CLEAN_ROOT:-$REAL_HOME/.lingshu-swarm-clean}"',
    'GIT_V="$(git --version 2>/dev/null || true)"',
    'NODE_V="$("$CLEAN_ROOT/node/bin/node" --version 2>/dev/null || true)"',
    "DSH_OK=0",
    '[ -f "$CLEAN_ROOT/runtime/node_modules/@deepseek-ai/dsh/lib/bin.js" ] && DSH_OK=1',
    'printf "CLEAN_ROOT=%s\\nGIT=%s\\nNODE=%s\\nDSH=%s\\n" "$CLEAN_ROOT" "$GIT_V" "$NODE_V" "$DSH_OK"'
  ].join("\n");
  const probeRes = await runWslBash(safeDistro, probeScript, [], { timeoutMs: 8e3 });
  if (probeRes.code !== 0) {
    const status2 = {
      platform: plat,
      inWsl: isWslPlatform(),
      enabled: true,
      available: false,
      distro: safeDistro,
      isolatedEnvReady: false,
      error: probeRes.stderr.trim() || "WSL2 探针执行失败",
      setupHint: "请确认 WSL2 可正常启动，并运行 `scripts/dsh-wsl.ps1 -Setup` 初始化隔离环境。",
      checkedAt: now
    };
    cachedWslProbe = { key: cacheKey, status: status2, expiresAt: now + WSL_PROBE_TTL_MS };
    return status2;
  }
  const kv = {};
  for (const line of probeRes.stdout.toString("utf8").split(/\r?\n/)) {
    const eq = line.indexOf("=");
    if (eq > 0) kv[line.slice(0, eq)] = line.slice(eq + 1).trim();
  }
  const cleanRoot = kv.CLEAN_ROOT || void 0;
  const gitVersion = kv.GIT || void 0;
  const nodeVersion = kv.NODE || void 0;
  const isolatedEnvReady = kv.DSH === "1" && Boolean(nodeVersion);
  const status = {
    platform: plat,
    inWsl: isWslPlatform(),
    enabled: true,
    available: true,
    distro: safeDistro,
    ...cleanRoot ? { cleanRoot } : {},
    isolatedEnvReady,
    ...nodeVersion ? { nodeVersion } : {},
    ...gitVersion ? { gitVersion } : {},
    ...!isolatedEnvReady ? { setupHint: "WSL2 已就绪，但隔离运行时未初始化；运行 `scripts/dsh-wsl.ps1 -Setup` 即可启用 `wsl:dsh`。" } : {},
    checkedAt: now
  };
  cachedWslProbe = { key: cacheKey, status, expiresAt: now + WSL_PROBE_TTL_MS };
  return status;
}

// src/modules/proc/exec.ts
var DEFAULT_MAX_TAIL_LINES2 = 30;
var DEFAULT_MAX_LINE_CHARS2 = 240;
var DEFAULT_MAX_CAPTURE_BYTES = 2 * 1024 * 1024;
var DEFAULT_TIMEOUT_MS = 12e4;
var MAX_PENDING_LINE_CHARS = 64 * 1024;
function quotePwshSingle(arg) {
  return `'${arg.replace(/'/g, "''")}'`;
}
function shellQuotePosix(arg) {
  return `'${arg.replace(/'/g, "'\\''")}'`;
}
function killProcessTree(pid, onFallback) {
  if (!pid || !Number.isInteger(pid) || pid <= 0) {
    onFallback?.();
    return;
  }
  if (process.platform === "win32") {
    try {
      execFile3("taskkill", ["/T", "/F", "/PID", String(pid)], { windowsHide: true, timeout: 5e3 }, (err) => {
        if (err) onFallback?.();
      });
    } catch {
      onFallback?.();
    }
    return;
  }
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
    }
  }
}
async function killChildProcessTree(child) {
  const pid = child.pid;
  if (pid === void 0 || child.exitCode !== null) return;
  if (process.platform === "win32") {
    await new Promise((resolvePromise) => {
      try {
        const killer = execFile3("taskkill", ["/T", "/F", "/PID", String(pid)], { windowsHide: true, timeout: 5e3 }, () => {
          resolvePromise();
        });
        killer.on("error", () => {
          try {
            child.kill("SIGKILL");
          } catch {
          }
          resolvePromise();
        });
      } catch {
        try {
          child.kill("SIGKILL");
        } catch {
        }
        resolvePromise();
      }
    });
    return;
  }
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    try {
      child.kill("SIGKILL");
    } catch {
    }
  }
}
function parseCmdShimJsEntry(shimPath) {
  try {
    const content = readFileSync2(shimPath, "utf8").slice(0, 16384);
    const dir = dirname2(shimPath);
    const dp0Re = /%(?:~dp0|dp0%)\\([^"'\r\n]+?\.(?:mjs|cjs|js))/gi;
    let m;
    while ((m = dp0Re.exec(content)) !== null) {
      const candidate = resolve2(dir, m[1].replace(/\//g, "\\"));
      if (existsSync3(candidate)) return candidate;
    }
    const baseRe = /\$basedir\/([^"'\r\n]+?\.(?:mjs|cjs|js))/gi;
    while ((m = baseRe.exec(content)) !== null) {
      const candidate = resolve2(dir, m[1]);
      if (existsSync3(candidate)) return candidate;
    }
  } catch {
  }
  return null;
}
function resolveWin32Command(executable, args, env) {
  if (process.platform !== "win32" || executable.toLowerCase() === WSL_EXECUTABLE) {
    return { executable, args: [...args] };
  }
  const hasSep = executable.includes("\\") || executable.includes("/");
  const lower = executable.toLowerCase();
  if (hasSep) {
    if (lower.endsWith(".cmd") || lower.endsWith(".bat")) {
      const js = parseCmdShimJsEntry(executable);
      if (js !== null) return { executable: process.execPath, args: [js, ...args] };
      const pwsh = findBundledPwsh7() ?? "pwsh";
      const cmdStr = `& ${quotePwshSingle(executable)} ${args.map(quotePwshSingle).join(" ")}`;
      return { executable: pwsh, args: buildPwsh7CommandArgs(cmdStr) };
    }
    return { executable, args: [...args] };
  }
  const pathEnv = env?.PATH ?? env?.Path ?? process.env.PATH ?? process.env.Path ?? "";
  const dirs = pathEnv.split(";").map((d) => d.trim().replace(/^"|"$/g, "")).filter(Boolean);
  for (const dir of dirs) {
    for (const ext of [".exe", ".com"]) {
      const candidate = join4(dir, executable.toLowerCase().endsWith(ext) ? executable : `${executable}${ext}`);
      if (existsSync3(candidate)) return { executable: candidate, args: [...args] };
    }
  }
  for (const dir of dirs) {
    for (const ext of [".cmd", ".bat"]) {
      const candidate = join4(dir, executable.toLowerCase().endsWith(ext) ? executable : `${executable}${ext}`);
      if (existsSync3(candidate)) {
        const js = parseCmdShimJsEntry(candidate);
        if (js !== null) return { executable: process.execPath, args: [js, ...args] };
        const pwsh = findBundledPwsh7() ?? "pwsh";
        const cmdStr = `& ${quotePwshSingle(candidate)} ${args.map(quotePwshSingle).join(" ")}`;
        return { executable: pwsh, args: buildPwsh7CommandArgs(cmdStr) };
      }
    }
  }
  return { executable, args: [...args] };
}
function attachLineReader(stream, kind, onChunk, onLine, maxPendingChars = MAX_PENDING_LINE_CHARS) {
  if (!stream) return;
  let pending = "";
  stream.on("data", (chunk) => {
    const str = Buffer.isBuffer(chunk) ? chunk.toString("utf8") : chunk;
    onChunk(str);
    if (!onLine) return;
    pending += str;
    if (pending.length > maxPendingChars && !pending.includes("\n")) {
      try {
        onLine(pending.slice(0, maxPendingChars), kind);
      } catch {
      }
      pending = pending.slice(maxPendingChars);
    }
    const parts = pending.split(/\r?\n/);
    pending = parts.pop() ?? "";
    for (const line of parts) {
      try {
        onLine(line, kind);
      } catch {
      }
    }
  });
  stream.on("end", () => {
    if (onLine && pending.length > 0) {
      try {
        onLine(pending, kind);
      } catch {
      }
      pending = "";
    }
  });
}
async function execDualEngineCommand(options) {
  const startedAt = Date.now();
  const isWin = process.platform === "win32";
  const engine = options.engine ?? (isWin ? "pwsh7" : "posix-sh");
  const timeoutMs = Math.max(1e3, Math.trunc(options.timeoutMs ?? DEFAULT_TIMEOUT_MS));
  const shouldScrub = options.scrubEnv ?? true;
  const env = shouldScrub ? scrubVerifyEnv(options.env ?? process.env) : { ...options.env ?? process.env };
  if (options.signal?.aborted) {
    return {
      code: 1,
      engine,
      timedOut: false,
      aborted: true,
      stdout: "",
      stderr: "",
      prunedOutput: "验证已取消（AbortSignal）",
      tailLines: ["验证已取消（AbortSignal）"],
      durationMs: 0
    };
  }
  let file;
  let args;
  let spawnCwd = options.cwd;
  let detached = false;
  let wslStdinScript;
  if (engine === "pwsh7") {
    const requirePwsh7 = options.requirePwsh7 ?? isWin;
    const probe = await probePwshEnvironment(options.pwsh7Path, { requirePwsh7 });
    if (!probe.available || !probe.path) {
      const msg = probe.setupHint ?? probe.error ?? PWSH7_SETUP_HINT_WIN;
      return {
        code: 1,
        engine: "fallback",
        timedOut: false,
        aborted: false,
        stdout: "",
        stderr: msg,
        prunedOutput: msg,
        tailLines: [msg],
        durationMs: Date.now() - startedAt,
        error: msg
      };
    }
    file = probe.path;
    args = buildPwsh7CommandArgs(options.command, { utf8NoBom: true, removeCurlAlias: true, encoded: true });
  } else if (engine === "wsl-bash") {
    const distro = options.wslDistro?.trim() || DEFAULT_WSL_DISTRO;
    if (!SAFE_WSL_DISTRO_RE.test(distro)) {
      const msg = `非法 WSL 发行版名称 "${distro}"，已拒绝执行`;
      return {
        code: 1,
        engine: "fallback",
        timedOut: false,
        aborted: false,
        stdout: "",
        stderr: msg,
        prunedOutput: msg,
        tailLines: [msg],
        durationMs: Date.now() - startedAt,
        error: msg
      };
    }
    const wslNodePathBootstrap = 'clean="${LINGSHU_WSL_CLEAN_ROOT:-$HOME/.lingshu-swarm-clean}"; [ -d "$clean/node/bin" ] && export PATH="$clean/node/bin:$PATH"';
    if (process.platform === "linux") {
      file = "bash";
      args = ["-lc", `${wslNodePathBootstrap}
${options.command}`];
      detached = true;
    } else {
      const inv = buildWslInvocation(distro, ["bash", "-l", "-s"], { cwd: windowsPathToWslPath(options.cwd) });
      file = inv.executable;
      args = inv.args;
      wslStdinScript = `${wslNodePathBootstrap}
${options.command}
`;
      spawnCwd = void 0;
    }
  } else {
    file = "bash";
    args = ["-lc", options.command];
    detached = process.platform !== "win32";
  }
  return new Promise((resolvePromise) => {
    const child = spawn2(file, args, {
      ...spawnCwd ? { cwd: spawnCwd } : {},
      windowsHide: true,
      detached,
      stdio: [wslStdinScript !== void 0 ? "pipe" : "ignore", "pipe", "pipe"],
      env
    });
    if (wslStdinScript !== void 0 && child.stdin) {
      child.stdin.end(wslStdinScript, "utf8");
    }
    let stdoutBuf = "";
    let stderrBuf = "";
    let combinedBuf = "";
    let settled = false;
    let timedOut = false;
    let aborted = false;
    const appendCap = (prev, chunk) => {
      const next = prev + chunk;
      return next.length > DEFAULT_MAX_CAPTURE_BYTES ? next.slice(next.length - DEFAULT_MAX_CAPTURE_BYTES) : next;
    };
    attachLineReader(child.stdout, "stdout", (c) => {
      stdoutBuf = appendCap(stdoutBuf, c);
      combinedBuf = appendCap(combinedBuf, c);
    }, options.onLine);
    attachLineReader(child.stderr, "stderr", (c) => {
      stderrBuf = appendCap(stderrBuf, c);
      combinedBuf = appendCap(combinedBuf, c);
    }, options.onLine);
    const killAndSettle = () => {
      killProcessTree(child.pid, () => {
        try {
          child.kill();
        } catch {
        }
      });
    };
    const onAbort = () => {
      if (!settled) {
        aborted = true;
        killAndSettle();
      }
    };
    options.signal?.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => {
      if (!settled) {
        timedOut = true;
        killAndSettle();
      }
    }, timeoutMs);
    timer.unref?.();
    const finish = (code, error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      const pruned = smartPruneCommandOutput(combinedBuf || error || "", {
        maxChars: options.maxOutputChars,
        maxTailLines: options.maxTailLines,
        logDir: options.logDir,
        label: options.logLabel
      });
      const tailLines = [...pruned.tailLines];
      if (timedOut) tailLines.push(`[timeout] 验证命令超过 ${timeoutMs}ms，已强制终止进程树`);
      else if (aborted) tailLines.push("[aborted] 验证命令已中止并回收进程树");
      else if (error && tailLines.length === 0) tailLines.push(normalizeTerminalLine(error, DEFAULT_MAX_LINE_CHARS2));
      resolvePromise({
        code,
        engine,
        timedOut,
        aborted,
        stdout: stdoutBuf,
        stderr: stderrBuf,
        prunedOutput: pruned.text,
        tailLines: tailLines.slice(-(options.maxTailLines ?? DEFAULT_MAX_TAIL_LINES2)),
        ...pruned.logPath ? { logPath: pruned.logPath } : {},
        durationMs: Date.now() - startedAt,
        ...error ? { error } : {}
      });
    };
    child.once("error", (err) => finish(1, err.message));
    child.once("close", (code) => finish(typeof code === "number" ? code : 1));
  });
}

// src/modules/proc/sysload.ts
import { cpus, freemem, totalmem } from "node:os";
function computeCpuPercent(prev, next) {
  const len = Math.min(prev.length, next.length);
  if (len === 0) return 0;
  let idleDelta = 0;
  let totalDelta = 0;
  for (let i = 0; i < len; i += 1) {
    const a = prev[i].times;
    const b = next[i].times;
    const aTotal = a.user + a.nice + a.sys + a.idle + a.irq;
    const bTotal = b.user + b.nice + b.sys + b.idle + b.irq;
    const diffTotal = bTotal - aTotal;
    const diffIdle = b.idle - a.idle;
    if (diffTotal > 0) {
      totalDelta += diffTotal;
      idleDelta += Math.max(0, diffIdle);
    }
  }
  if (totalDelta <= 0) return 0;
  const busy = Math.max(0, Math.min(1, 1 - idleDelta / totalDelta));
  return Math.round(busy * 1e3) / 10;
}
var DEFAULT_SAMPLE_INTERVAL_MS = 5e3;
var ELEVATED_CPU_PCT = 80;
var CRITICAL_CPU_PCT = 95;
var SystemLoadMonitor = class {
  constructor(options) {
    this.options = options;
    this.telemetry = options.telemetry;
    this.events = options.events;
    this.sampleIntervalMs = Math.max(1e3, Math.trunc(options.sampleIntervalMs ?? DEFAULT_SAMPLE_INTERVAL_MS));
    this.now = options.now ?? (() => Date.now());
    this.readCpus = options.readCpus ?? (() => cpus());
    this.readMemory = options.readMemory ?? (() => ({
      freeBytes: freemem(),
      totalBytes: totalmem(),
      rssBytes: process.memoryUsage().rss
    }));
  }
  sampleIntervalMs;
  now;
  readCpus;
  readMemory;
  telemetry;
  events;
  timer = null;
  prevCpus = null;
  latest = null;
  activeSwarms = 0;
  /** Legacy late-bind helper kept for standalone callers outside `SwarmKernel`. */
  attachTelemetry(telemetry) {
    this.telemetry = telemetry;
    if (this.latest !== null) {
      telemetry.updateSystemLoad(this.latest);
    }
  }
  /** Acquire one active-swarm sampling lease (starts timer on `0 -> 1`). */
  acquire() {
    this.activeSwarms += 1;
    if (this.activeSwarms === 1) this.start();
  }
  /** Release one active-swarm sampling lease (stops timer on `1 -> 0`). */
  release() {
    this.activeSwarms = Math.max(0, this.activeSwarms - 1);
    if (this.activeSwarms === 0) this.stop();
  }
  /** Start periodic sampling (idempotent). */
  start() {
    if (this.timer !== null) return;
    this.prevCpus = this.readCpus();
    this.sampleNow();
    this.timer = setInterval(() => {
      this.sampleNow();
    }, this.sampleIntervalMs);
    this.timer.unref?.();
  }
  /** Stop periodic sampling cleanly. */
  stop() {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.prevCpus = null;
  }
  /** Take one immediate cross-platform sample and publish via EventBus + optional sink. */
  sampleNow() {
    const nextCpus = this.readCpus();
    const cpuPercent = this.prevCpus !== null ? computeCpuPercent(this.prevCpus, nextCpus) : 0;
    this.prevCpus = nextCpus;
    const mem = this.readMemory();
    const totalMemMb = Math.max(1, Math.round(mem.totalBytes / (1024 * 1024)));
    const freeMemMb = Math.max(0, Math.round(mem.freeBytes / (1024 * 1024)));
    const rssMb = Math.max(0, Math.round(mem.rssBytes / (1024 * 1024)));
    const memUsedPercent = Math.max(0, Math.min(100, Math.round((totalMemMb - freeMemMb) / totalMemMb * 1e3) / 10));
    const minFreeMemMb = Math.max(0, this.options.getMinFreeMemMb());
    const configuredMaxWorkers = Math.max(1, Math.trunc(this.options.getConfiguredMaxWorkers()));
    const activeWorkers = Math.max(0, Math.trunc(this.options.getActiveWorkers()));
    let pressure = "normal";
    if (freeMemMb < minFreeMemMb || cpuPercent >= CRITICAL_CPU_PCT) pressure = "critical";
    else if (freeMemMb < Math.round(minFreeMemMb * 1.5) || cpuPercent >= ELEVATED_CPU_PCT) pressure = "elevated";
    const throttled = freeMemMb < minFreeMemMb || pressure === "critical";
    const recommendedMaxWorkers = pressure === "critical" ? 1 : pressure === "elevated" ? Math.max(1, Math.floor(configuredMaxWorkers / 2)) : configuredMaxWorkers;
    const snapshot = {
      cpuPercent,
      freeMemMb,
      totalMemMb,
      memUsedPercent,
      rssMb,
      activeWorkers,
      configuredMaxWorkers,
      recommendedMaxWorkers,
      throttled,
      pressure,
      sampledAt: this.now()
    };
    this.latest = snapshot;
    this.telemetry?.updateSystemLoad(snapshot);
    this.events?.emit("sysload:sampled", { snapshot, ts: snapshot.sampledAt });
    return snapshot;
  }
  /** Return `true` when free memory is below threshold or system pressure is `'critical'`. */
  shouldBackpressure() {
    return (this.latest ?? this.sampleNow()).throttled;
  }
  /** Read the most recent snapshot (`null` before first sample). */
  getLatest() {
    return this.latest ? { ...this.latest } : null;
  }
  /** Dispose sampling timer and release references cleanly. */
  dispose() {
    this.stop();
    this.activeSwarms = 0;
  }
};

// src/modules/proc/index.ts
var PROC_SHELL_TOKEN = createServiceToken("swarm.proc.shell");
var PROC_WSL_TOKEN = createServiceToken("swarm.proc.wsl");
var PROC_SYSLOAD_TOKEN = createServiceToken("swarm.proc.sysload");
function createProcModule(options = {}) {
  return {
    id: "proc",
    description: "Single-exit OS primitives (pwsh7, wsl.exe, taskkill, env scrub, output pruner, sysload)",
    setup(kctx) {
      kctx.provide(PROC_SHELL_TOKEN, {
        probePwshEnvironment,
        findBundledPwsh7,
        buildPwsh7CommandArgs,
        execDualEngineCommand,
        smartPruneCommandOutput,
        resolveWin32Command,
        killProcessTree,
        killChildProcessTree
      });
      kctx.provide(PROC_WSL_TOKEN, {
        probeWslEnvironment,
        buildWslInvocation,
        runWslBash
      });
      const loadMonitor = new SystemLoadMonitor({
        events: kctx.events,
        getMinFreeMemMb: () => kctx.getConfig().minFreeMemMb,
        getConfiguredMaxWorkers: () => kctx.getConfig().maxActiveWorkers,
        getActiveWorkers: options.getActiveWorkers ?? (() => 0)
      });
      kctx.provide(PROC_SYSLOAD_TOKEN, loadMonitor);
      kctx.onDispose(() => loadMonitor.dispose());
    }
  };
}

// src/modules/router/cc-switch-import.ts
import { existsSync as existsSync4, statSync } from "node:fs";
import { homedir } from "node:os";
import { extname, join as join5 } from "node:path";

// src/modules/router/circuit.ts
var DEFAULT_MODEL_TARIFFS = [
  {
    pattern: /deepseek.*(?:reasoner|r1)/i,
    tariff: { inputPerMillionUsd: 0.55, cachedInputPerMillionUsd: 0.14, outputPerMillionUsd: 2.19 }
  },
  {
    pattern: /deepseek-v4(?:\.\d+)?-flash/i,
    tariff: { inputPerMillionUsd: 0.15, cachedInputPerMillionUsd: 3e-3, outputPerMillionUsd: 0.6 }
  },
  {
    pattern: /deepseek/i,
    tariff: { inputPerMillionUsd: 0.28, cachedInputPerMillionUsd: 0.028, outputPerMillionUsd: 0.42 }
  },
  {
    pattern: /claude.*opus/i,
    tariff: { inputPerMillionUsd: 15, cachedInputPerMillionUsd: 1.5, outputPerMillionUsd: 75 }
  },
  {
    pattern: /claude.*haiku/i,
    tariff: { inputPerMillionUsd: 0.8, cachedInputPerMillionUsd: 0.08, outputPerMillionUsd: 4 }
  },
  {
    pattern: /claude/i,
    tariff: { inputPerMillionUsd: 3, cachedInputPerMillionUsd: 0.3, outputPerMillionUsd: 15 }
  },
  {
    pattern: /(?:o1|o3)/i,
    tariff: { inputPerMillionUsd: 10, cachedInputPerMillionUsd: 2.5, outputPerMillionUsd: 40 }
  },
  {
    pattern: /gpt-4o-mini|codex-mini/i,
    tariff: { inputPerMillionUsd: 0.15, cachedInputPerMillionUsd: 0.075, outputPerMillionUsd: 0.6 }
  },
  {
    pattern: /gpt|openai|codex/i,
    tariff: { inputPerMillionUsd: 2.5, cachedInputPerMillionUsd: 1.25, outputPerMillionUsd: 10 }
  },
  {
    pattern: /gemini.*flash/i,
    tariff: { inputPerMillionUsd: 0.15, cachedInputPerMillionUsd: 0.0375, outputPerMillionUsd: 0.6 }
  },
  {
    pattern: /gemini/i,
    tariff: { inputPerMillionUsd: 1.25, cachedInputPerMillionUsd: 0.31, outputPerMillionUsd: 10 }
  },
  {
    pattern: /kimi|moonshot/i,
    tariff: { inputPerMillionUsd: 0.6, cachedInputPerMillionUsd: 0.15, outputPerMillionUsd: 2.5 }
  },
  {
    pattern: /glm|zhipu/i,
    tariff: { inputPerMillionUsd: 0.5, cachedInputPerMillionUsd: 0.1, outputPerMillionUsd: 2 }
  }
];
function resolveRouteTariff(provider, model, customPricing) {
  const fullKey = `${provider}/${model}`;
  if (customPricing !== void 0) {
    if (customPricing[fullKey] !== void 0) return customPricing[fullKey];
    if (customPricing[model] !== void 0) return customPricing[model];
    if (customPricing[provider] !== void 0) return customPricing[provider];
  }
  const needle = `${provider} ${model}`;
  for (const entry of DEFAULT_MODEL_TARIFFS) {
    if (entry.pattern.test(needle)) return entry.tariff;
  }
  return void 0;
}
function maskApiKey(raw) {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return "";
  if (trimmed.length <= 8) return `${trimmed.slice(0, 2)}***`;
  return `${trimmed.slice(0, 4)}...${trimmed.slice(-4)}`;
}
function routeKeyOf(provider, model) {
  return `${provider}/${model}`;
}
function parseRouteSpec(spec, fallbackProvider) {
  const trimmed = spec.trim();
  const slash = trimmed.indexOf("/");
  if (slash > 0 && slash < trimmed.length - 1) {
    return { provider: trimmed.slice(0, slash), model: trimmed.slice(slash + 1) };
  }
  return { provider: fallbackProvider, model: trimmed };
}
function matchesAllowlist(provider, model, allowlist) {
  if (allowlist.length === 0) return true;
  const full = `${provider}/${model}`.toLowerCase();
  const prov = provider.toLowerCase();
  const mod = model.toLowerCase();
  for (const raw of allowlist) {
    const entry = raw.trim().toLowerCase();
    if (!entry) continue;
    if (entry === "*" || entry === full || entry === mod || entry === prov || entry === `${prov}/*`) {
      return true;
    }
  }
  return false;
}
var RouteCircuitBreaker = class {
  constructor(options) {
    this.options = options;
  }
  routes = /* @__PURE__ */ new Map();
  threshold() {
    return Math.max(1, Math.trunc(this.options.getThreshold() ?? DEFAULT_CIRCUIT_BREAKER_THRESHOLD));
  }
  cooldownMs() {
    return Math.max(5e3, Math.trunc(this.options.getCooldownMs() ?? DEFAULT_CIRCUIT_BREAKER_COOLDOWN_MS));
  }
  getOrCreateStats(provider, model, priority = 100) {
    const key = routeKeyOf(provider, model);
    let st = this.routes.get(key);
    if (st === void 0) {
      st = {
        routeKey: key,
        provider,
        model,
        state: "closed",
        consecutiveFailures: 0,
        totalRequests: 0,
        totalSuccesses: 0,
        totalFailures: 0,
        ttftSumMs: 0,
        ttftSamples: 0,
        tpsSum: 0,
        tpsSamples: 0,
        lastLatencyMs: null,
        halfOpenProbeInFlight: false,
        priority
      };
      this.routes.set(key, st);
    }
    return st;
  }
  isAllowed(provider, model) {
    return matchesAllowlist(provider, model, this.options.getAllowlist());
  }
  recordSuccess(provider, model, metrics) {
    const st = this.getOrCreateStats(provider, model);
    const now = this.options.now();
    const prevState = st.state;
    st.state = "closed";
    st.consecutiveFailures = 0;
    st.halfOpenProbeInFlight = false;
    st.halfOpenProbeStartedAt = void 0;
    st.cooldownUntil = void 0;
    st.openedAt = void 0;
    st.totalRequests += 1;
    st.totalSuccesses += 1;
    st.lastSuccessAt = now;
    if (metrics?.latencyMs !== void 0 && Number.isFinite(metrics.latencyMs)) {
      st.lastLatencyMs = Math.max(0, Math.round(metrics.latencyMs));
    }
    if (metrics?.ttftMs !== void 0 && Number.isFinite(metrics.ttftMs) && metrics.ttftMs >= 0) {
      st.ttftSumMs += metrics.ttftMs;
      st.ttftSamples += 1;
    }
    if (metrics?.tokensPerSec !== void 0 && Number.isFinite(metrics.tokensPerSec) && metrics.tokensPerSec > 0) {
      st.tpsSum += metrics.tokensPerSec;
      st.tpsSamples += 1;
    }
    const snap = this.toSnapshot(st);
    if (prevState !== "closed") {
      this.options.onTransition?.(snap, "closed");
    }
    this.options.onChanged?.(this.getSnapshots());
    return snap;
  }
  recordFailure(provider, model, errorMessage, latencyMs) {
    const st = this.getOrCreateStats(provider, model);
    const now = this.options.now();
    const prevState = st.state;
    st.totalRequests += 1;
    st.totalFailures += 1;
    st.consecutiveFailures += 1;
    st.lastFailureAt = now;
    st.lastError = errorMessage.slice(0, 240);
    if (latencyMs !== void 0 && Number.isFinite(latencyMs)) {
      st.lastLatencyMs = Math.max(0, Math.round(latencyMs));
    }
    if (st.state === "half_open" || st.consecutiveFailures >= this.threshold()) {
      st.state = "open";
      st.openedAt = now;
      st.cooldownUntil = now + this.cooldownMs();
      st.halfOpenProbeInFlight = false;
      st.halfOpenProbeStartedAt = void 0;
      const snap2 = this.toSnapshot(st);
      if (prevState !== "open") {
        this.options.onTransition?.(snap2, "open", st.lastError);
      }
      this.options.onChanged?.(this.getSnapshots());
      return snap2;
    }
    const snap = this.toSnapshot(st);
    this.options.onChanged?.(this.getSnapshots());
    return snap;
  }
  canAttempt(provider, model, now = this.options.now()) {
    if (!this.isAllowed(provider, model)) return false;
    const st = this.routes.get(routeKeyOf(provider, model));
    if (st === void 0 || st.state === "closed") return true;
    if (st.state === "open") {
      if (st.cooldownUntil !== void 0 && now >= st.cooldownUntil) {
        st.state = "half_open";
        st.halfOpenProbeInFlight = true;
        st.halfOpenProbeStartedAt = now;
        const snap = this.toSnapshot(st);
        this.options.onTransition?.(snap, "half_open");
        this.options.onChanged?.(this.getSnapshots());
        return true;
      }
      return false;
    }
    const probeTimeoutMs = Math.min(this.cooldownMs(), 3e4);
    const probeTimedOut = st.halfOpenProbeInFlight && st.halfOpenProbeStartedAt !== void 0 && now - st.halfOpenProbeStartedAt >= probeTimeoutMs;
    if (!st.halfOpenProbeInFlight || probeTimedOut) {
      st.halfOpenProbeInFlight = true;
      st.halfOpenProbeStartedAt = now;
      return true;
    }
    return false;
  }
  releaseHalfOpenProbe(provider, model) {
    const st = this.routes.get(routeKeyOf(provider, model));
    if (st === void 0 || st.state !== "half_open") return;
    st.halfOpenProbeInFlight = false;
    st.halfOpenProbeStartedAt = void 0;
  }
  selectNextHealthy(candidates, options) {
    const now = options?.now ?? this.options.now();
    if (options?.stickyKey && options.stickyKey !== options.failedKey) {
      const sticky = candidates.find((c) => routeKeyOf(c.provider, c.model) === options.stickyKey);
      if (sticky !== void 0 && this.canAttempt(sticky.provider, sticky.model, now)) {
        return sticky;
      }
    }
    for (const candidate of candidates) {
      const k = routeKeyOf(candidate.provider, candidate.model);
      if (options?.failedKey && k === options.failedKey) continue;
      if (this.canAttempt(candidate.provider, candidate.model, now)) {
        return candidate;
      }
    }
    return void 0;
  }
  getSnapshots() {
    return [...this.routes.values()].sort((a, b) => a.priority - b.priority || a.routeKey.localeCompare(b.routeKey)).map((s) => this.toSnapshot(s));
  }
  toSnapshot(st) {
    const successRate = st.totalRequests > 0 ? Math.round(st.totalSuccesses / st.totalRequests * 1e4) / 1e4 : 1;
    return {
      routeKey: st.routeKey,
      provider: st.provider,
      model: st.model,
      state: st.state,
      consecutiveFailures: st.consecutiveFailures,
      totalRequests: st.totalRequests,
      totalSuccesses: st.totalSuccesses,
      totalFailures: st.totalFailures,
      successRate,
      avgTtftMs: st.ttftSamples > 0 ? Math.round(st.ttftSumMs / st.ttftSamples * 10) / 10 : null,
      avgTokensPerSec: st.tpsSamples > 0 ? Math.round(st.tpsSum / st.tpsSamples * 100) / 100 : null,
      lastLatencyMs: st.lastLatencyMs,
      ...st.lastError !== void 0 ? { lastError: st.lastError } : {},
      ...st.lastFailureAt !== void 0 ? { lastFailureAt: st.lastFailureAt } : {},
      ...st.lastSuccessAt !== void 0 ? { lastSuccessAt: st.lastSuccessAt } : {},
      ...st.cooldownUntil !== void 0 ? { cooldownUntil: st.cooldownUntil } : {},
      ...st.openedAt !== void 0 ? { openedAt: st.openedAt } : {},
      priority: st.priority
    };
  }
};

// src/modules/router/cc-switch-import.ts
var MAX_CC_SWITCH_DB_BYTES = 64 * 1024 * 1024;
var ALLOWED_SQLITE_EXTS = /* @__PURE__ */ new Set([".db", ".sqlite", ".sqlite3"]);
function validateSqliteDbPath(dbPath) {
  if (dbPath.includes("\0")) {
    return "数据库路径包含非法空字节。";
  }
  if (dbPath.startsWith("\\\\") || dbPath.startsWith("//")) {
    return "拒绝访问 UNC 网络共享路径（防止凭据外泄）。";
  }
  const colonIdx = dbPath.indexOf(":");
  if (colonIdx !== -1) {
    const isWinDrive = colonIdx === 1 && /^[a-zA-Z]$/.test(dbPath[0]);
    if (!isWinDrive || dbPath.indexOf(":", colonIdx + 1) !== -1) {
      return "拒绝访问包含 NTFS 备用数据流或非法冒号的路径。";
    }
  }
  const segments = dbPath.split(/[/\\]/);
  if (segments.some((seg) => seg === "..")) {
    return '拒绝包含 ".." 目录穿越段的数据库路径。';
  }
  const ext = extname(dbPath).toLowerCase();
  if (!ALLOWED_SQLITE_EXTS.has(ext)) {
    return `仅允许只读打开 .db / .sqlite / .sqlite3 文件（收到 "${ext || "无扩展名"}"）。`;
  }
  return void 0;
}
function parseJsonObjectSafe(raw) {
  if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
    return raw;
  }
  if (typeof raw !== "string" || raw.trim().length === 0) return {};
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      return parsed;
    }
    return {};
  } catch {
    return {};
  }
}
function detectCcSwitchProtocol(appType, baseUrl, settings) {
  const explicit = typeof settings.protocol === "string" ? settings.protocol : typeof settings.api === "string" ? settings.api : "";
  const haystack = `${appType} ${explicit} ${baseUrl ?? ""}`.toLowerCase();
  if (haystack.includes("anthropic") || appType.toLowerCase() === "claude") return "anthropic-messages";
  if (haystack.includes("gemini") || haystack.includes("generativelanguage")) return "google-generative-ai";
  if (haystack.includes("responses") || appType.toLowerCase() === "codex") return "openai-responses";
  if (haystack.includes("openai") || haystack.includes("deepseek") || haystack.includes("chat/completions")) {
    return "openai-completions";
  }
  return "unknown";
}
function extractModelsFromSettings(settings) {
  const models = [];
  const pushIfString = (v) => {
    if (typeof v === "string" && v.trim().length > 0 && !models.includes(v.trim())) {
      models.push(v.trim());
    }
  };
  pushIfString(settings.model);
  pushIfString(settings.defaultModel);
  if (Array.isArray(settings.models)) {
    for (const item of settings.models) {
      if (typeof item === "string") pushIfString(item);
      else if (typeof item === "object" && item !== null && "id" in item) pushIfString(item.id);
    }
  }
  if (typeof settings.env === "object" && settings.env !== null) {
    const env = settings.env;
    pushIfString(env.ANTHROPIC_MODEL);
    pushIfString(env.ANTHROPIC_SMALL_FAST_MODEL);
    pushIfString(env.OPENAI_MODEL);
    pushIfString(env.GEMINI_MODEL);
  }
  return models;
}
function extractBaseUrlAndKey(settings) {
  let baseUrl;
  let apiKey;
  const env = typeof settings.env === "object" && settings.env !== null ? settings.env : {};
  for (const cand of [
    settings.baseUrl,
    settings.baseURL,
    settings.base_url,
    settings.endpoint,
    env.ANTHROPIC_BASE_URL,
    env.OPENAI_BASE_URL,
    env.GOOGLE_GEMINI_BASE_URL
  ]) {
    if (typeof cand === "string" && cand.trim().length > 0) {
      baseUrl = cand.trim();
      break;
    }
  }
  for (const cand of [
    settings.apiKey,
    settings.api_key,
    settings.authToken,
    env.ANTHROPIC_AUTH_TOKEN,
    env.ANTHROPIC_API_KEY,
    env.OPENAI_API_KEY,
    env.GEMINI_API_KEY,
    env.DEEPSEEK_API_KEY
  ]) {
    if (typeof cand === "string" && cand.trim().length > 0) {
      apiKey = cand.trim();
      break;
    }
  }
  return { baseUrl, apiKey };
}
async function importFromCcSwitchDb(options, deps) {
  const dbPath = options?.dbPath && options.dbPath.trim().length > 0 ? options.dbPath.trim() : join5(homedir(), ".cc-switch", "cc-switch.db");
  const dryRun = options?.dryRun !== false;
  const fail = (found, error) => ({
    ok: false,
    dryRun,
    dbPath,
    found,
    candidates: [],
    importedIds: [],
    skippedIds: [],
    warnings: [],
    error
  });
  const pathError = validateSqliteDbPath(dbPath);
  if (pathError !== void 0) return fail(false, pathError);
  if (!existsSync4(dbPath)) {
    return {
      ok: true,
      dryRun,
      dbPath,
      found: false,
      candidates: [],
      importedIds: [],
      skippedIds: [],
      warnings: ["未找到指定的 CC Switch SQLite 数据库文件。"]
    };
  }
  try {
    const st = statSync(dbPath);
    if (!st.isFile()) return fail(true, "指定路径不是常规文件。");
    if (st.size > MAX_CC_SWITCH_DB_BYTES) {
      return fail(true, `数据库文件超过 ${MAX_CC_SWITCH_DB_BYTES / (1024 * 1024)} MiB 安全上限。`);
    }
  } catch (err) {
    return fail(false, err instanceof Error ? err.message : String(err));
  }
  let db;
  const warnings = [];
  const candidates = [];
  try {
    const sqliteMod = await import("node:sqlite");
    db = new sqliteMod.DatabaseSync(dbPath, { readOnly: true });
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
    if (!tables.some((t) => String(t.name ?? "") === "providers")) {
      return {
        ok: true,
        dryRun,
        dbPath,
        found: true,
        candidates: [],
        importedIds: [],
        skippedIds: [],
        warnings: ["数据库不含 providers 表，未读取到可导入供应商。"]
      };
    }
    const cols = db.prepare("PRAGMA table_info(providers)").all();
    const colSet = new Set(cols.map((c) => String(c.name ?? "")));
    const selectCols = ["id", "name"];
    for (const optCol of ["app_type", "settings_config", "category", "is_current", "sort_index", "enabled", "meta"]) {
      if (colSet.has(optCol)) selectCols.push(optCol);
    }
    const rows = db.prepare(`SELECT ${selectCols.join(", ")} FROM providers`).all();
    const selectedSet = options?.selectedIds ? new Set(options.selectedIds) : void 0;
    for (const row of rows) {
      const id = String(row.id ?? "").trim();
      if (!id) continue;
      const name2 = String(row.name ?? id).trim() || id;
      const appType = String(row.app_type ?? "unknown").trim() || "unknown";
      const settings = parseJsonObjectSafe(row.settings_config);
      const { baseUrl, apiKey } = extractBaseUrlAndKey(settings);
      const protocol = detectCcSwitchProtocol(appType, baseUrl, settings);
      const models = extractModelsFromSettings(settings);
      const enabled = row.enabled === void 0 ? true : Boolean(row.enabled);
      const priority = typeof row.sort_index === "number" && Number.isFinite(row.sort_index) ? Math.max(0, Math.trunc(row.sort_index)) : void 0;
      candidates.push({
        id,
        name: name2,
        appType,
        protocol,
        ...baseUrl !== void 0 ? { baseUrl } : {},
        models,
        hasApiKey: apiKey !== void 0 && apiKey.length > 0,
        ...apiKey !== void 0 && apiKey.length > 0 ? { apiKeyMasked: maskApiKey(apiKey) } : {},
        enabled,
        ...priority !== void 0 ? { priority } : {},
        selected: selectedSet !== void 0 ? selectedSet.has(id) : enabled
      });
    }
  } catch (err) {
    return fail(true, err instanceof Error ? err.message : String(err));
  } finally {
    try {
      db?.close();
    } catch {
    }
  }
  const importedIds = [];
  const skippedIds = [];
  if (!dryRun) {
    const selectedSet = options?.selectedIds ? new Set(options.selectedIds) : void 0;
    const fallbackModels = [];
    for (const c of candidates) {
      const chosen = selectedSet !== void 0 ? selectedSet.has(c.id) : c.enabled !== false;
      if (!chosen) {
        skippedIds.push(c.id);
        continue;
      }
      importedIds.push(c.id);
      for (const m of c.models) {
        const spec = `${c.name}/${m}`;
        if (!fallbackModels.includes(spec)) fallbackModels.push(spec);
      }
    }
    if (importedIds.length > 0) {
      deps.onImportedPreset({
        id: "cc-switch-imported",
        name: "CC Switch 导入",
        description: `由只读 SQLite 导入 ${importedIds.length} 个供应商元数据（密钥仍需在 DSH 配置中安全管理）。`,
        ...fallbackModels.length > 0 ? { fallbackChain: fallbackModels } : {},
        circuitBreakerThreshold: deps.threshold,
        circuitBreakerCooldownMs: deps.cooldownMs
      });
      warnings.push("已仅导入脱敏供应商元数据与模型优先级，明文 API Key 未写入日志或仓库。");
    }
  }
  return {
    ok: true,
    dryRun,
    dbPath,
    found: true,
    candidates,
    importedIds,
    skippedIds,
    warnings
  };
}

// src/modules/router/ledger.ts
import { existsSync as existsSync5, mkdirSync as mkdirSync2, readFileSync as readFileSync3, renameSync as renameSync2, writeFileSync as writeFileSync2 } from "node:fs";
import { dirname as dirname3 } from "node:path";
var ProviderLedgerStore = class {
  constructor(ledgerPath) {
    this.ledgerPath = ledgerPath;
    this.load();
  }
  ledger = /* @__PURE__ */ new Map();
  record(entry) {
    const prev = this.ledger.get(entry.routeKey);
    if (prev === void 0) {
      this.ledger.set(entry.routeKey, { ...entry });
    } else {
      this.ledger.set(entry.routeKey, {
        ...prev,
        requests: prev.requests + entry.requests,
        inputTokens: prev.inputTokens + entry.inputTokens,
        cachedInputTokens: prev.cachedInputTokens + entry.cachedInputTokens,
        outputTokens: prev.outputTokens + entry.outputTokens,
        reasoningTokens: prev.reasoningTokens + entry.reasoningTokens,
        estimatedCostUsd: prev.estimatedCostUsd + entry.estimatedCostUsd,
        ...entry.agentRuntime ? { agentRuntime: entry.agentRuntime } : {}
      });
    }
    this.persist();
  }
  summarize(liveEntries = []) {
    const merged = /* @__PURE__ */ new Map();
    for (const [k, v] of this.ledger.entries()) merged.set(k, { ...v });
    for (const live of liveEntries) {
      const prev = merged.get(live.routeKey);
      if (prev === void 0) {
        merged.set(live.routeKey, { ...live });
      } else {
        merged.set(live.routeKey, {
          ...prev,
          requests: Math.max(prev.requests, live.requests),
          inputTokens: Math.max(prev.inputTokens, live.inputTokens),
          cachedInputTokens: Math.max(prev.cachedInputTokens, live.cachedInputTokens),
          outputTokens: Math.max(prev.outputTokens, live.outputTokens),
          reasoningTokens: Math.max(prev.reasoningTokens, live.reasoningTokens),
          estimatedCostUsd: Math.max(prev.estimatedCostUsd, live.estimatedCostUsd)
        });
      }
    }
    return [...merged.values()].sort(
      (a, b) => b.estimatedCostUsd - a.estimatedCostUsd || a.routeKey.localeCompare(b.routeKey)
    );
  }
  load() {
    if (!this.ledgerPath || !existsSync5(this.ledgerPath)) return;
    try {
      const raw = readFileSync3(this.ledgerPath, "utf8");
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;
      for (const item of parsed) {
        if (typeof item !== "object" || item === null) continue;
        const obj = item;
        if (typeof obj.routeKey === "string" && typeof obj.provider === "string" && typeof obj.model === "string") {
          this.ledger.set(obj.routeKey, {
            routeKey: obj.routeKey,
            provider: obj.provider,
            model: obj.model,
            requests: Math.max(0, Math.trunc(obj.requests ?? 0)),
            inputTokens: Math.max(0, Math.trunc(obj.inputTokens ?? 0)),
            cachedInputTokens: Math.max(0, Math.trunc(obj.cachedInputTokens ?? 0)),
            outputTokens: Math.max(0, Math.trunc(obj.outputTokens ?? 0)),
            reasoningTokens: Math.max(0, Math.trunc(obj.reasoningTokens ?? 0)),
            estimatedCostUsd: Math.max(0, Number(obj.estimatedCostUsd ?? 0)),
            ...typeof obj.agentRuntime === "string" ? { agentRuntime: obj.agentRuntime } : {}
          });
        }
      }
    } catch {
    }
  }
  persist() {
    if (!this.ledgerPath) return;
    try {
      mkdirSync2(dirname3(this.ledgerPath), { recursive: true });
      const tmp = `${this.ledgerPath}.${process.pid}.tmp`;
      writeFileSync2(tmp, JSON.stringify([...this.ledger.values()], null, 2), "utf8");
      renameSync2(tmp, this.ledgerPath);
    } catch {
    }
  }
};

// src/modules/router/presets.ts
var RoutingPresetManager = class {
  constructor(ctx, getConfig, onPresetApplied) {
    this.ctx = ctx;
    this.getConfig = getConfig;
    this.onPresetApplied = onPresetApplied;
  }
  activePresetOverride = null;
  customImportedPresets = [];
  getPresets() {
    const byId = /* @__PURE__ */ new Map();
    for (const p of BUILTIN_ROUTING_PRESETS) byId.set(p.id, { ...p });
    for (const p of this.getConfig().routingPresets ?? []) byId.set(p.id, { ...p });
    for (const p of this.customImportedPresets) byId.set(p.id, { ...p });
    return [...byId.values()];
  }
  getActivePresetId() {
    return this.activePresetOverride?.id ?? this.getConfig().activePreset ?? "balanced";
  }
  getActivePreset() {
    const id = this.getActivePresetId();
    return this.getPresets().find((p) => p.id === id) ?? BUILTIN_ROUTING_PRESETS[0];
  }
  upsertCustomPreset(preset) {
    const idx = this.customImportedPresets.findIndex((p) => p.id === preset.id);
    if (idx === -1) this.customImportedPresets.push(preset);
    else this.customImportedPresets[idx] = preset;
  }
  async applyPreset(presetId, customPreset, persist = true) {
    const targetPreset = customPreset ? { ...customPreset, id: customPreset.id || presetId } : this.getPresets().find((p) => p.id === presetId);
    if (targetPreset === void 0) {
      throw new Error(`dsh-swarm: unknown routing preset "${presetId}"`);
    }
    if (customPreset !== void 0) {
      this.upsertCustomPreset(targetPreset);
    }
    this.activePresetOverride = targetPreset;
    let persisted = false;
    let warning;
    if (persist) {
      const editor = this.ctx.get("configEditor");
      if (editor !== void 0) {
        try {
          const entry = editor.entries().find(
            (e) => e.options.id === "dsh-swarm" || e.options.name === "dsh-swarm"
          );
          if (entry !== void 0) {
            await editor.edit(entry, (current) => ({
              ...current,
              activePreset: targetPreset.id,
              ...targetPreset.workerModel !== void 0 ? { workerModel: targetPreset.workerModel } : {},
              ...targetPreset.workerProvider !== void 0 ? { workerProvider: targetPreset.workerProvider } : {},
              ...targetPreset.workerReasoningEffort !== void 0 ? { workerReasoningEffort: targetPreset.workerReasoningEffort } : {},
              ...targetPreset.boostModel !== void 0 ? { boostModel: targetPreset.boostModel } : {},
              ...targetPreset.boostProvider !== void 0 ? { boostProvider: targetPreset.boostProvider } : {},
              ...targetPreset.boostReasoningEffort !== void 0 ? { boostReasoningEffort: targetPreset.boostReasoningEffort } : {},
              ...targetPreset.fallbackChain !== void 0 ? { fallbackChain: [...targetPreset.fallbackChain] } : {},
              ...targetPreset.maxActiveWorkers !== void 0 ? { maxActiveWorkers: targetPreset.maxActiveWorkers } : {},
              ...targetPreset.circuitBreakerThreshold !== void 0 ? { circuitBreakerThreshold: targetPreset.circuitBreakerThreshold } : {},
              ...targetPreset.circuitBreakerCooldownMs !== void 0 ? { circuitBreakerCooldownMs: targetPreset.circuitBreakerCooldownMs } : {}
            }));
            persisted = true;
          } else {
            warning = "未在当前 profile 中找到 dsh-swarm 配置项，已仅在运行时生效。";
          }
        } catch (err) {
          warning = `配置持久化失败（已在运行时生效）：${err instanceof Error ? err.message : String(err)}`;
        }
      } else {
        warning = "当前环境未挂载 configEditor，已仅在运行时生效。";
      }
    }
    this.onPresetApplied?.(targetPreset.id);
    return {
      ok: true,
      activePreset: targetPreset.id,
      applied: targetPreset,
      persisted,
      ...warning !== void 0 ? { warning } : {}
    };
  }
};

// src/modules/router/probe.ts
function attachStreamProbe(hooks, circuit, now) {
  const dispose = hooks.on("llm/stream", (options, next) => {
    const provider = options.provider;
    const model = options.model;
    const startedAt = now();
    let ttftMs;
    let outputTokens = 0;
    let deltaChars = 0;
    let finishedWithError;
    async function* observed() {
      let settled = false;
      let stream;
      try {
        stream = next();
      } catch (err) {
        settled = true;
        circuit.recordFailure(
          provider,
          model,
          err instanceof Error ? err.message : String(err),
          Math.max(0, now() - startedAt)
        );
        throw err;
      }
      try {
        for await (const chunk of stream) {
          if (ttftMs === void 0 && (chunk.type === "text-delta" || chunk.type === "reasoning-delta" || chunk.type === "tool-call-delta")) {
            ttftMs = Math.max(0, now() - startedAt);
          }
          if (chunk.type === "text-delta" || chunk.type === "reasoning-delta") {
            deltaChars += chunk.text.length;
          } else if (chunk.type === "usage") {
            outputTokens = Math.max(outputTokens, chunk.usage.outputTokens);
          } else if (chunk.type === "finish" && chunk.reason.kind === "error") {
            finishedWithError = `${chunk.reason.failure.code}: ${chunk.reason.failure.message}`;
          }
          yield chunk;
        }
        const latencyMs = Math.max(0, now() - startedAt);
        settled = true;
        if (finishedWithError !== void 0) {
          circuit.recordFailure(provider, model, finishedWithError, latencyMs);
        } else {
          const effectiveOut = outputTokens > 0 ? outputTokens : Math.round(deltaChars / 4);
          const tps = latencyMs > 0 && effectiveOut > 0 ? Math.round(effectiveOut / (latencyMs / 1e3) * 100) / 100 : void 0;
          circuit.recordSuccess(provider, model, {
            ...ttftMs !== void 0 ? { ttftMs } : {},
            ...tps !== void 0 ? { tokensPerSec: tps } : {},
            latencyMs
          });
        }
      } catch (err) {
        settled = true;
        circuit.recordFailure(
          provider,
          model,
          err instanceof Error ? err.message : String(err),
          Math.max(0, now() - startedAt)
        );
        throw err;
      } finally {
        if (!settled) {
          circuit.releaseHalfOpenProbe(provider, model);
        }
      }
    }
    return observed();
  }, {
    phase: "telemetry",
    scope: moduleScopeId("router"),
    label: "router:llm-stream-probe"
  });
  return () => {
    dispose();
  };
}
async function runRouteProbes(ctx, getConfig, circuit, now, options) {
  const targets = [];
  const seen = /* @__PURE__ */ new Set();
  const addTarget = (provider, model, priority) => {
    if (!provider || !model) return;
    const key = routeKeyOf(provider, model);
    if (seen.has(key)) return;
    seen.add(key);
    targets.push({ provider, model, priority });
  };
  const providers = ctx.llm.listProviders();
  const defaultProvider = providers[0]?.id ?? "default";
  if (options?.routeKeys && options.routeKeys.length > 0) {
    options.routeKeys.forEach((spec, idx) => {
      const parsed = parseRouteSpec(spec, defaultProvider);
      addTarget(parsed.provider, parsed.model, idx);
    });
  } else {
    const cfg = getConfig();
    if (cfg.workerModel) {
      const r = parseRouteSpec(cfg.workerModel, cfg.workerProvider ?? defaultProvider);
      addTarget(r.provider, r.model, 10);
    }
    if (cfg.boostModel) {
      const r = parseRouteSpec(cfg.boostModel, cfg.boostProvider ?? defaultProvider);
      addTarget(r.provider, r.model, 20);
    }
    for (const [i, spec] of (cfg.fallbackChain ?? []).entries()) {
      const r = parseRouteSpec(spec, defaultProvider);
      addTarget(r.provider, r.model, 30 + i);
    }
    for (const p of providers) {
      try {
        const models = await ctx.llm.listModels(p.id);
        for (const m of models.slice(0, 4)) {
          addTarget(p.id, m.id, 50);
        }
      } catch {
      }
    }
  }
  const timeoutMs = Math.max(500, Math.min(options?.timeoutMs ?? 5e3, 3e4));
  const results = [];
  for (const t of targets) {
    const st = circuit.getOrCreateStats(t.provider, t.model, t.priority);
    const started = now();
    const registered = providers.some((p) => p.id === t.provider);
    if (!registered) {
      const snap = circuit.recordFailure(t.provider, t.model, `Provider "${t.provider}" is not registered`, 0);
      results.push({
        routeKey: st.routeKey,
        provider: t.provider,
        model: t.model,
        ok: false,
        latencyMs: null,
        circuitState: snap.state,
        error: `Provider "${t.provider}" is not registered`,
        probedAt: now()
      });
      continue;
    }
    let timer;
    try {
      await Promise.race([
        ctx.llm.resolveModelInfo(t.provider, t.model),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error(`Probe timeout after ${timeoutMs}ms`)), timeoutMs);
          timer.unref?.();
        })
      ]);
      const latencyMs = Math.max(0, now() - started);
      const snap = circuit.recordSuccess(t.provider, t.model, { latencyMs });
      results.push({
        routeKey: st.routeKey,
        provider: t.provider,
        model: t.model,
        ok: true,
        latencyMs,
        ttftMs: snap.avgTtftMs,
        circuitState: snap.state,
        probedAt: now()
      });
    } catch (err) {
      const latencyMs = Math.max(0, now() - started);
      const msg = err instanceof Error ? err.message : String(err);
      const snap = circuit.recordFailure(t.provider, t.model, msg, latencyMs);
      results.push({
        routeKey: st.routeKey,
        provider: t.provider,
        model: t.model,
        ok: false,
        latencyMs,
        circuitState: snap.state,
        error: msg.slice(0, 240),
        probedAt: now()
      });
    } finally {
      if (timer !== void 0) clearTimeout(timer);
    }
  }
  return results;
}

// src/modules/router/router.ts
var SwarmRouter = class {
  constructor(ctx, getConfig, options = {}) {
    this.ctx = ctx;
    this.getConfig = getConfig;
    this.telemetry = options.telemetry;
    this.now = options.now ?? (() => Date.now());
    this.events = options.events;
    this.ownsHooks = options.hooks === void 0;
    this.hooks = options.hooks ?? new DshHookGateway(ctx);
    this.ledger = new ProviderLedgerStore(options.ledgerPath);
    this.circuit = new RouteCircuitBreaker({
      now: this.now,
      getThreshold: () => this.getConfig().circuitBreakerThreshold,
      getCooldownMs: () => this.getConfig().circuitBreakerCooldownMs,
      getAllowlist: () => this.getConfig().modelAllowlist ?? [],
      onTransition: (snapshot, state, error) => {
        options.onRouteEvent?.({ routeKey: snapshot.routeKey, state, error });
        this.events?.emit("router:health", { routeKey: snapshot.routeKey, snapshot, ts: this.now() });
      },
      onChanged: (snapshots) => {
        this.telemetry?.updateRouteHealth(snapshots);
      }
    });
    this.presets = new RoutingPresetManager(ctx, getConfig, (presetId) => {
      this.events?.emit("router:preset", { presetId, ts: this.now() });
    });
  }
  now;
  hooks;
  ownsHooks;
  events;
  circuit;
  presets;
  ledger;
  telemetry;
  streamProbeDispose = null;
  /** Late-bind `LiveTelemetryHub` for standalone non-kernel tests. */
  attachTelemetry(telemetry) {
    this.telemetry = telemetry;
    telemetry.updateRouteHealth(this.getRouteHealth());
  }
  /** Install passive zero-mutation `llm/stream` probe through `DshHookGateway`. */
  installStreamProbe() {
    if (this.streamProbeDispose !== null) return this.streamProbeDispose;
    const dispose = attachStreamProbe(this.hooks, this.circuit, this.now);
    this.streamProbeDispose = () => {
      dispose();
      this.streamProbeDispose = null;
    };
    return this.streamProbeDispose;
  }
  recordRouteSuccess(provider, model, metrics) {
    return this.circuit.recordSuccess(provider, model, metrics);
  }
  recordRouteFailure(provider, model, errorMessage, latencyMs) {
    return this.circuit.recordFailure(provider, model, errorMessage, latencyMs);
  }
  isAllowedByAllowlist(provider, model) {
    return this.circuit.isAllowed(provider, model);
  }
  canAttemptRoute(provider, model, now = this.now()) {
    return this.circuit.canAttempt(provider, model, now);
  }
  releaseHalfOpenProbe(provider, model) {
    this.circuit.releaseHalfOpenProbe(provider, model);
  }
  selectNextHealthyRoute(candidates, options) {
    return this.circuit.selectNextHealthy(candidates, options);
  }
  getRouteHealth() {
    return this.circuit.getSnapshots();
  }
  getPresets() {
    return this.presets.getPresets();
  }
  getActivePresetId() {
    return this.presets.getActivePresetId();
  }
  getActivePreset() {
    return this.presets.getActivePreset();
  }
  getRoutingState() {
    return {
      activePreset: this.getActivePresetId(),
      presets: this.getPresets(),
      routeHealth: this.getRouteHealth(),
      modelAllowlist: [...this.getConfig().modelAllowlist ?? []]
    };
  }
  applyRoutingPreset(presetId, customPreset, persist = true) {
    return this.presets.applyPreset(presetId, customPreset, persist);
  }
  async probeRoutes(options) {
    const results = await runRouteProbes(this.ctx, this.getConfig, this.circuit, this.now, options);
    this.telemetry?.updateRouteHealth(this.getRouteHealth());
    return results;
  }
  recordLedgerUsage(entry) {
    this.ledger.record(entry);
  }
  getLedgerSummary(sessionId) {
    const live = sessionId !== void 0 && this.telemetry !== void 0 ? this.telemetry.getProviderLedger(sessionId) : [];
    return this.ledger.summarize(live);
  }
  importFromCcSwitchDb(options) {
    return importFromCcSwitchDb(options, {
      threshold: this.circuit.threshold(),
      cooldownMs: this.circuit.cooldownMs(),
      onImportedPreset: (preset) => this.presets.upsertCustomPreset(preset)
    });
  }
  dispose() {
    this.streamProbeDispose?.();
    this.streamProbeDispose = null;
    if (this.ownsHooks) {
      this.hooks.dispose();
    }
  }
};

// src/modules/router/index.ts
var ROUTER_TOKEN = createServiceToken("swarm.router");
function createRouterModule(options = {}) {
  let router;
  return {
    id: "router",
    dependsOn: [],
    description: "CC Switch multi-model router, 3-state circuit breaker, passive stream probe, presets, ledger, and read-only SQLite importer.",
    setup(kctx) {
      router = new SwarmRouter(kctx.ctx, () => kctx.getConfig(), {
        hooks: kctx.hooks,
        events: kctx.events,
        ledgerPath: options.ledgerPath,
        now: options.now
      });
      router.installStreamProbe();
      kctx.provide(ROUTER_TOKEN, router);
      kctx.onDispose(() => {
        router?.dispose();
        router = void 0;
      });
    }
  };
}

// src/modules/runners/cli-runner.ts
import { spawn as spawn5 } from "node:child_process";

// src/modules/runners/acp-runner.ts
import { spawn as spawn3 } from "node:child_process";

// src/modules/runners/clean-tree.ts
import { execFile as execFile4 } from "node:child_process";
import { rmSync as rmSync2 } from "node:fs";
import { isAbsolute, resolve as resolve3, sep } from "node:path";
function isSafeRepoRelPath(relPath) {
  if (!relPath || relPath.includes("\0") || isAbsolute(relPath) || relPath.startsWith("/") || relPath.startsWith("\\")) {
    return false;
  }
  const segments = relPath.split(/[/\\]/);
  if (segments.some((s) => s === "" || s === "." || s === "..")) return false;
  const first = segments[0].toLowerCase();
  if (first === ".git" || first === "node_modules") return false;
  return true;
}
function execGitText(cwd, args, wsl) {
  return new Promise((resolvePromise) => {
    const inv = wsl ? buildWslInvocation(safeWslDistro(wsl.distro), ["git", "-c", "core.quotepath=false", ...args], { cwd: wsl.workspacePath }) : { executable: "git", args: ["-c", "core.quotepath=false", ...args] };
    execFile4(
      inv.executable,
      inv.args,
      { cwd: wsl ? void 0 : cwd, windowsHide: true, timeout: 1e4, maxBuffer: 4 * 1024 * 1024, encoding: "utf8" },
      (err, stdout) => {
        if (err) {
          const code = typeof err.code === "number" ? Number(err.code) : 1;
          resolvePromise({ code, stdout: stdout ?? "" });
          return;
        }
        resolvePromise({ code: 0, stdout: stdout ?? "" });
      }
    );
  });
}
async function snapshotDirtyFiles(cwd, wsl) {
  const map = /* @__PURE__ */ new Map();
  const res = await execGitText(cwd, ["status", "--porcelain", "-z"], wsl);
  if (res.code !== 0) return map;
  const parts = res.stdout.split("\0").filter(Boolean);
  for (let i = 0; i < parts.length; i += 1) {
    const entry = parts[i];
    if (entry.length < 4) continue;
    const code = entry.slice(0, 2);
    const relPath = entry.slice(3);
    if (code.startsWith("R") || code.startsWith("C")) i += 1;
    map.set(relPath, code);
  }
  return map;
}
async function removeUntrackedSafe(cwd, relPath, wsl) {
  if (!isSafeRepoRelPath(relPath)) return;
  if (wsl) {
    const inv = buildWslInvocation(safeWslDistro(wsl.distro), ["rm", "-rf", "--", relPath], { cwd: wsl.workspacePath });
    await new Promise((resolvePromise) => {
      execFile4(inv.executable, inv.args, { windowsHide: true, timeout: 1e4 }, () => resolvePromise());
    });
    return;
  }
  const absRoot = resolve3(cwd);
  const target = resolve3(absRoot, relPath);
  if (!target.startsWith(`${absRoot}${sep}`)) return;
  try {
    rmSync2(target, { recursive: true, force: true });
  } catch {
  }
}
async function enforceReadOnlyCleanTree(cwd, before, wsl) {
  const after = await snapshotDirtyFiles(cwd, wsl);
  const unexpectedFiles = [];
  for (const [relPath, code] of after.entries()) {
    if (before.get(relPath) !== code) {
      unexpectedFiles.push(relPath);
      if (!isSafeRepoRelPath(relPath)) continue;
      if (code[0] !== " " && code[0] !== "?") {
        await execGitText(cwd, ["reset", "-q", "HEAD", "--", relPath], wsl);
      }
      if (code === "??" || code.startsWith("A")) {
        await removeUntrackedSafe(cwd, relPath, wsl);
      } else {
        await execGitText(cwd, ["checkout", "--", relPath], wsl);
      }
    }
  }
  return { violation: unexpectedFiles.length > 0, unexpectedFiles };
}
async function collectChangedFilesAfterTurn(cwd, beforeDirty, readOnly, wsl) {
  if (readOnly) {
    const check = await enforceReadOnlyCleanTree(cwd, beforeDirty, wsl);
    return { changedFiles: check.unexpectedFiles, readOnlyViolation: check.violation };
  }
  const after = await snapshotDirtyFiles(cwd, wsl);
  const changedFiles = [];
  for (const [p, code] of after.entries()) {
    if (beforeDirty.get(p) !== code) changedFiles.push(p);
  }
  return { changedFiles, readOnlyViolation: false };
}

// src/modules/runners/cli-command.ts
import { execFile as execFile5 } from "node:child_process";
var DEFAULT_AGENT_PROBE_TTL_MS = 6e4;
var AGENT_STRENGTHS_ZH = {
  dsh: "原生深度集成、共享 DSH 工具与零开销工作树",
  claude: "擅长复杂架构重构、长上下文与高质感 UI 实现",
  codex: "擅长算法排查、严谨单测编写与独立验收审校",
  gemini: "擅长多模态阅读、文档综合与大跨度检索",
  opencode: "轻量开源多模型 CLI 执行体"
};
function buildCliCommand(rawSpec, options) {
  const env = scrubExternalEnv(rawSpec.kind, options.baseEnv);
  const useWsl = rawSpec.env === "wsl" && process.platform === "win32";
  let innerExecutable;
  let innerArgs;
  switch (rawSpec.kind) {
    case "claude":
      innerExecutable = "claude";
      innerArgs = [
        "-p",
        options.prompt,
        "--output-format",
        "stream-json",
        "--verbose",
        ...options.readOnly ? ["--permission-mode", "plan", "--allowed-tools", "Read,Grep,Glob,Bash(git diff *)"] : ["--permission-mode", "acceptEdits"],
        ...options.resumeId ? ["--resume", options.resumeId] : []
      ];
      break;
    case "codex":
      innerExecutable = "codex";
      innerArgs = [
        "exec",
        "--json",
        "--sandbox",
        options.readOnly ? "read-only" : "workspace-write",
        ...options.resumeId ? ["resume", options.resumeId, options.prompt] : [options.prompt]
      ];
      break;
    case "gemini":
      innerExecutable = "gemini";
      innerArgs = [
        "-p",
        options.prompt,
        "--output-format",
        "stream-json",
        ...options.resumeId ? ["--resume", options.resumeId] : []
      ];
      break;
    case "opencode":
      innerExecutable = "opencode";
      innerArgs = [
        "run",
        "--format",
        "json",
        ...options.resumeId ? ["--session", options.resumeId] : [],
        options.prompt
      ];
      break;
    case "acp":
      innerExecutable = rawSpec.acpServerId ?? "acp-agent";
      innerArgs = [];
      break;
    case "dsh":
      innerExecutable = "dsh";
      innerArgs = useWsl ? [
        "--profile",
        "headless",
        "--json",
        "--permission-mode",
        options.readOnly ? "read-only" : "workspace-write",
        "--approval-policy",
        "never",
        ...options.resumeId ? ["--session-id", options.resumeId] : [],
        "--",
        options.prompt
      ] : [options.prompt];
      break;
  }
  if (useWsl) {
    const distro = safeWslDistro(options.wslDistro);
    const cdPath = options.wslWorkspacePath?.trim();
    const cleanRootExpr = "${LINGSHU_WSL_CLEAN_ROOT:-$HOME/.lingshu-swarm-clean}";
    const quotedArgs = innerArgs.map(shellQuotePosix).join(" ");
    const bashScript = rawSpec.kind === "dsh" ? `clean="${cleanRootExpr}"; export PATH="$clean/node/bin:$PATH"; if [ -x "$clean/node/bin/node" ] && [ -f "$clean/runtime/node_modules/@deepseek-ai/dsh/lib/bin.js" ]; then exec "$clean/node/bin/node" "$clean/runtime/node_modules/@deepseek-ai/dsh/lib/bin.js" ${quotedArgs}; else exec dsh ${quotedArgs}; fi` : `export PATH="${cleanRootExpr}/node/bin:$PATH"; exec ${[innerExecutable, ...innerArgs].map(shellQuotePosix).join(" ")}`;
    const inv = buildWslInvocation(distro, ["bash", "-lc", bashScript], cdPath ? { cwd: cdPath } : void 0);
    return { executable: inv.executable, args: inv.args, env, useWsl: true };
  }
  return { executable: innerExecutable, args: innerArgs, env, useWsl: false };
}
function asJsonRecord(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? v : void 0;
}
function readNum(v) {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.trunc(v) : void 0;
}
function extractTargetFromInput(obj) {
  if (!obj) return "";
  for (const key of ["command", "cmd", "path", "file_path", "pattern", "query", "description"]) {
    const v = obj[key];
    if (typeof v === "string" && v.trim().length > 0) return v.trim().slice(0, 160);
  }
  return "";
}
function parseCliStreamEvent(kind, rawLine) {
  const trimmed = rawLine.trim();
  if (!trimmed || !trimmed.startsWith("{")) return null;
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  const obj = asJsonRecord(parsed);
  if (!obj) return null;
  const externalSessionId = typeof obj.session_id === "string" ? obj.session_id : typeof obj.thread_id === "string" ? obj.thread_id : typeof obj.sessionId === "string" ? obj.sessionId : void 0;
  const type = String(obj.type ?? "").toLowerCase();
  if (kind === "claude") {
    if (type === "assistant") {
      const msg = asJsonRecord(obj.message);
      const content = Array.isArray(msg?.content) ? msg.content : [];
      let textDelta;
      let toolStart;
      for (const block of content) {
        const b = asJsonRecord(block);
        if (!b) continue;
        if (b.type === "text" && typeof b.text === "string") textDelta = (textDelta ?? "") + b.text;
        else if (b.type === "tool_use" && typeof b.name === "string") {
          toolStart = { name: b.name, targetSummary: extractTargetFromInput(asJsonRecord(b.input)) };
        }
      }
      const usageObj = asJsonRecord(msg?.usage);
      const usage = usageObj && readNum(usageObj.input_tokens) !== void 0 ? {
        inputTokens: readNum(usageObj.input_tokens) ?? 0,
        outputTokens: readNum(usageObj.output_tokens) ?? 0,
        ...readNum(usageObj.cache_read_input_tokens) !== void 0 ? { cacheReadTokens: readNum(usageObj.cache_read_input_tokens) } : {}
      } : void 0;
      return { externalSessionId, textDelta, toolStart, usage };
    }
    if (type === "result") {
      const usageObj = asJsonRecord(obj.usage);
      const usage = usageObj ? {
        inputTokens: readNum(usageObj.input_tokens) ?? 0,
        outputTokens: readNum(usageObj.output_tokens) ?? 0,
        ...readNum(usageObj.cache_read_input_tokens) !== void 0 ? { cacheReadTokens: readNum(usageObj.cache_read_input_tokens) } : {}
      } : void 0;
      const isErr = obj.is_error === true;
      return {
        externalSessionId,
        textDelta: typeof obj.result === "string" ? obj.result : void 0,
        usage,
        finished: true,
        ...isErr ? { error: typeof obj.result === "string" ? obj.result : "claude returned error" } : {}
      };
    }
    if (type === "user") {
      const msg = asJsonRecord(obj.message);
      const content = Array.isArray(msg?.content) ? msg.content : [];
      for (const block of content) {
        const b = asJsonRecord(block);
        if (b?.type === "tool_result") return { externalSessionId, toolEnd: { name: "tool", ok: b.is_error !== true } };
      }
    }
  }
  if (kind === "codex") {
    if (type === "thread.started") return { externalSessionId };
    if (type === "item.started" || type === "item.completed") {
      const item = asJsonRecord(obj.item);
      const itemType = String(item?.type ?? "").toLowerCase();
      if (itemType === "command_execution") {
        const cmd = typeof item?.command === "string" ? item.command.slice(0, 160) : "";
        if (type === "item.started") return { externalSessionId, toolStart: { name: "shell", targetSummary: cmd } };
        return { externalSessionId, toolEnd: { name: "shell", ok: item?.exit_code === void 0 || item.exit_code === 0 } };
      }
      if (itemType === "agent_message" && typeof item?.text === "string") return { externalSessionId, textDelta: item.text };
      if (itemType === "reasoning" && typeof item?.text === "string") return { externalSessionId, reasoningDelta: item.text };
    }
    if (type === "turn.completed") {
      const usageObj = asJsonRecord(obj.usage);
      const usage = usageObj ? {
        inputTokens: readNum(usageObj.input_tokens) ?? 0,
        outputTokens: readNum(usageObj.output_tokens) ?? 0,
        ...readNum(usageObj.cached_input_tokens) !== void 0 ? { cacheReadTokens: readNum(usageObj.cached_input_tokens) } : {}
      } : void 0;
      return { externalSessionId, usage, finished: true };
    }
    if (type === "turn.failed" || type === "error") {
      const errObj = asJsonRecord(obj.error);
      return {
        externalSessionId,
        error: typeof errObj?.message === "string" ? errObj.message : String(obj.message ?? "codex failed"),
        finished: true
      };
    }
  }
  if (kind === "dsh") {
    if (type === "session") return externalSessionId !== void 0 ? { externalSessionId } : null;
    if (type === "status") {
      const phase = String(obj.phase ?? "").toLowerCase();
      if (phase === "step_end") {
        const usageObj = asJsonRecord(obj.usage);
        const inputTokens = readNum(usageObj?.inputTokens ?? usageObj?.input_tokens);
        const outputTokens = readNum(usageObj?.outputTokens ?? usageObj?.output_tokens);
        if (usageObj !== void 0 && inputTokens !== void 0 && outputTokens !== void 0) {
          const cacheReadTokens = readNum(usageObj.cacheReadTokens ?? usageObj.cache_read_input_tokens);
          const reasoningTokens = readNum(usageObj.reasoningTokens ?? usageObj.reasoning_tokens);
          return {
            externalSessionId,
            usage: {
              inputTokens,
              outputTokens,
              ...cacheReadTokens !== void 0 ? { cacheReadTokens } : {},
              ...reasoningTokens !== void 0 ? { reasoningTokens } : {}
            }
          };
        }
      }
      return externalSessionId !== void 0 ? { externalSessionId } : null;
    }
    if (type === "thinking") {
      return typeof obj.text === "string" ? { externalSessionId, reasoningDelta: obj.text } : null;
    }
    if (type === "text") {
      return typeof obj.text === "string" ? { externalSessionId, textDelta: obj.text } : null;
    }
    if (type === "tool_call") {
      const name2 = String(obj.tool ?? obj.tool_name ?? obj.name ?? "tool");
      const target = extractTargetFromInput(asJsonRecord(obj.input ?? obj.parameters ?? obj.arguments));
      return { externalSessionId, toolStart: { name: name2, targetSummary: target } };
    }
    if (type === "tool_result") {
      const ok = obj.status !== "error" && obj.is_error !== true && obj.error === void 0;
      return { externalSessionId, toolEnd: { name: "tool", ok } };
    }
    if (type === "final") {
      const reasonObj = asJsonRecord(obj.reason);
      const reasonKind = String(reasonObj?.kind ?? "").toLowerCase();
      const errObj = asJsonRecord(reasonObj?.error);
      const isErr = reasonKind === "error" || reasonKind === "aborted";
      const finalText = typeof obj.text === "string" && obj.text.length > 0 ? obj.text : void 0;
      return {
        externalSessionId,
        ...finalText !== void 0 ? { finalText } : {},
        finished: true,
        ...isErr ? { error: typeof errObj?.message === "string" ? errObj.message : `dsh headless ${reasonKind}` } : {}
      };
    }
    if (type === "error") {
      return {
        externalSessionId,
        finished: true,
        error: typeof obj.message === "string" ? obj.message : "dsh headless error"
      };
    }
  }
  if (type === "tool_use" || type === "tool_call") {
    const name2 = String(obj.tool_name ?? obj.name ?? "tool");
    const target = extractTargetFromInput(asJsonRecord(obj.parameters ?? obj.arguments ?? obj.input));
    return { externalSessionId, toolStart: { name: name2, targetSummary: target } };
  }
  if (type === "tool_result") {
    const name2 = String(obj.tool_name ?? obj.name ?? "tool");
    return { externalSessionId, toolEnd: { name: name2, ok: obj.status !== "error" && obj.is_error !== true } };
  }
  if (type === "message" || type === "text") {
    const content = typeof obj.content === "string" ? obj.content : typeof obj.text === "string" ? obj.text : void 0;
    if (content !== void 0) return { externalSessionId, textDelta: content };
  }
  if (type === "result" || type === "done") {
    const stats = asJsonRecord(obj.stats ?? obj.usage);
    const usage = stats ? {
      inputTokens: readNum(stats.input_tokens ?? stats.inputTokens) ?? 0,
      outputTokens: readNum(stats.output_tokens ?? stats.outputTokens) ?? 0,
      ...readNum(stats.cached ?? stats.cache_read_input_tokens) !== void 0 ? { cacheReadTokens: readNum(stats.cached ?? stats.cache_read_input_tokens) } : {}
    } : void 0;
    return { externalSessionId, usage, finished: true };
  }
  return externalSessionId !== void 0 ? { externalSessionId } : null;
}
function defaultProbeExec(executable, args, timeoutMs) {
  const resolved = resolveWin32Command(executable, args);
  return new Promise((resolvePromise) => {
    try {
      execFile5(
        resolved.executable,
        resolved.args,
        { windowsHide: true, timeout: timeoutMs, encoding: "utf8", maxBuffer: 512 * 1024 },
        (err, stdout, stderr) => {
          if (err) resolvePromise({ ok: false, stdout: stdout ?? "", stderr: stderr || err.message });
          else resolvePromise({ ok: true, stdout: stdout ?? "", stderr: stderr ?? "" });
        }
      );
    } catch (err) {
      resolvePromise({ ok: false, stdout: "", stderr: err instanceof Error ? err.message : String(err) });
    }
  });
}
var cachedProbes = null;
async function probeAvailableAgents(options = {}) {
  const wslEnabled = options.wslEnabled !== false;
  const wslDistro = safeWslDistro(options.wslDistro);
  const timeoutMs = Math.max(500, options.timeoutMs ?? 3e3);
  const cacheKey = `${wslEnabled ? "1" : "0"}:${wslDistro}`;
  const now = Date.now();
  if (!options.forceRefresh && options.execCommand === void 0 && cachedProbes !== null && cachedProbes.key === cacheKey && now - cachedProbes.ts < DEFAULT_AGENT_PROBE_TTL_MS) {
    return cachedProbes.items.map((i) => ({ ...i }));
  }
  const runExec = options.execCommand ?? defaultProbeExec;
  const cliKinds = [
    { kind: "claude", display: "Claude Code", supportsResume: true, supportsReadOnly: true },
    { kind: "codex", display: "Codex CLI", supportsResume: true, supportsReadOnly: true },
    { kind: "gemini", display: "Gemini CLI", supportsResume: true, supportsReadOnly: false },
    { kind: "opencode", display: "OpenCode", supportsResume: true, supportsReadOnly: false }
  ];
  const results = [{
    id: "dsh",
    kind: "dsh",
    env: "host",
    displayName: "DSH 原生",
    available: true,
    supportsResume: true,
    supportsReadOnly: true,
    supportsStreaming: true,
    strengths: AGENT_STRENGTHS_ZH.dsh,
    probedAt: now
  }];
  const hostProbes = await Promise.all(cliKinds.map(async (entry) => {
    const res = await runExec(entry.kind, ["--version"], timeoutMs);
    const verLine = res.stdout.trim().split(/\r?\n/)[0]?.slice(0, 64);
    return {
      id: entry.kind,
      kind: entry.kind,
      env: "host",
      displayName: entry.display,
      available: res.ok,
      ...res.ok && verLine ? { version: verLine } : {},
      supportsResume: entry.supportsResume,
      supportsReadOnly: entry.supportsReadOnly,
      supportsStreaming: true,
      strengths: AGENT_STRENGTHS_ZH[entry.kind],
      ...!res.ok ? { error: res.stderr.trim().slice(0, 120) || "未检测到可执行文件" } : {},
      probedAt: now
    };
  }));
  results.push(...hostProbes);
  if (wslEnabled && process.platform === "win32") {
    const inv = buildWslInvocation(wslDistro, [
      "bash",
      "-lc",
      'clean="${LINGSHU_WSL_CLEAN_ROOT:-$HOME/.lingshu-swarm-clean}"; export PATH="$clean/node/bin:$PATH"; for c in dsh claude codex gemini opencode; do if command -v "$c" >/dev/null 2>&1; then v="$("$c" --version 2>/dev/null | head -n1)"; echo "$c|1|$v"; else echo "$c|0|"; fi; done'
    ]);
    const wslBatch = await runExec(inv.executable, inv.args, Math.max(timeoutMs, 5e3));
    if (wslBatch.ok) {
      const seenWsl = /* @__PURE__ */ new Map();
      for (const line of wslBatch.stdout.split(/\r?\n/)) {
        const [cmd, okFlag, ver] = line.split("|");
        if (cmd) seenWsl.set(cmd.trim(), { ok: okFlag === "1", ver: (ver ?? "").trim().slice(0, 64) });
      }
      const dshInfo = seenWsl.get("dsh");
      if (dshInfo?.ok) {
        results.push({
          id: "wsl:dsh",
          kind: "dsh",
          env: "wsl",
          displayName: "DSH (WSL2)",
          available: true,
          ...dshInfo.ver ? { version: dshInfo.ver } : {},
          supportsResume: true,
          supportsReadOnly: true,
          supportsStreaming: true,
          strengths: "WSL2 ext4 原生 bash 与高 I/O 速度",
          probedAt: now
        });
      }
      for (const entry of cliKinds) {
        const info = seenWsl.get(entry.kind);
        if (!info?.ok) continue;
        results.push({
          id: `wsl:${entry.kind}`,
          kind: entry.kind,
          env: "wsl",
          displayName: `${entry.display} (WSL2)`,
          available: true,
          ...info.ver ? { version: info.ver } : {},
          supportsResume: entry.supportsResume,
          supportsReadOnly: entry.supportsReadOnly,
          supportsStreaming: true,
          strengths: `${AGENT_STRENGTHS_ZH[entry.kind]}（WSL2 ext4）`,
          probedAt: now
        });
      }
    }
  }
  if (options.execCommand === void 0) {
    cachedProbes = { ts: now, key: cacheKey, items: results };
  }
  return results.map((i) => ({ ...i }));
}

// src/modules/runners/acp-runner.ts
var MAX_SUMMARY_CHARS = 4e3;
var MAX_LINE_BUFFER_CHARS = 2 * 1024 * 1024;
function runAcpTurn(params) {
  const { activeProcs, key, spec, plan, input, readOnly, beforeDirty, wslTarget, startedAt, timeoutMs } = params;
  const resolvedCmd = plan.useWsl ? { executable: plan.executable, args: plan.args } : resolveWin32Command(plan.executable, plan.args, plan.env);
  const acpCwd = spec.env === "wsl" ? input.wslWorkspacePath ?? input.workspacePath : input.workspacePath;
  return new Promise((resolvePromise) => {
    let child;
    try {
      child = spawn3(resolvedCmd.executable, resolvedCmd.args, {
        cwd: spec.env === "wsl" ? void 0 : input.workspacePath,
        env: plan.env,
        windowsHide: true,
        detached: process.platform !== "win32",
        stdio: ["pipe", "pipe", "pipe"]
      });
    } catch (err) {
      input.telemetry?.recordTurnIdle(input.rootSessionId, input.memberName);
      resolvePromise({
        ok: false,
        exitCode: null,
        summaryText: "",
        changedFiles: [],
        readOnlyViolation: false,
        error: err instanceof Error ? err.message : String(err),
        durationMs: Math.max(0, Date.now() - startedAt)
      });
      return;
    }
    let nextId = 1;
    let buf = "";
    let bufOverflow = false;
    let summaryText = "";
    let sessionId = input.resumeId;
    let settled = false;
    let cancelled = false;
    const pending = /* @__PURE__ */ new Map();
    const activeEntry = {
      child,
      markCancelled: () => {
        cancelled = true;
      }
    };
    activeProcs.set(key, activeEntry);
    const send = (payload) => {
      if (!child.stdin || child.stdin.destroyed) return;
      child.stdin.write(`${JSON.stringify(payload)}
`, "utf8");
    };
    const rpc = (method, rpcParams) => {
      const id = nextId++;
      return new Promise((resolve15, reject) => {
        pending.set(id, { resolve: resolve15, reject });
        send({ jsonrpc: "2.0", id, method, params: rpcParams });
      });
    };
    const finish = async (ok, exitCode, errMsg) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      input.signal?.removeEventListener("abort", onAbort);
      if (activeProcs.get(key) === activeEntry) activeProcs.delete(key);
      for (const p of pending.values()) p.reject(new Error(errMsg ?? "ACP process closed"));
      pending.clear();
      await killChildProcessTree(child);
      input.telemetry?.recordTurnIdle(input.rootSessionId, input.memberName);
      const { changedFiles, readOnlyViolation } = await collectChangedFilesAfterTurn(
        input.workspacePath,
        beforeDirty,
        readOnly,
        wslTarget
      );
      resolvePromise({
        ok: !cancelled && ok && !readOnlyViolation,
        exitCode,
        ...sessionId ? { externalSessionId: sessionId } : {},
        summaryText: summaryText.trim().slice(-MAX_SUMMARY_CHARS),
        changedFiles,
        readOnlyViolation,
        ...cancelled ? { cancelled: true } : {},
        ...readOnlyViolation ? { error: `只读角色 ${input.role} 违规修改文件，已丢弃：${changedFiles.join(", ")}` } : errMsg ? { error: errMsg } : {},
        durationMs: Math.max(0, Date.now() - startedAt)
      });
    };
    const timer = setTimeout(() => {
      void finish(false, null, `ACP 执行体超时（${timeoutMs}ms）`);
    }, timeoutMs);
    timer.unref?.();
    const onAbort = () => {
      cancelled = true;
      void finish(false, null, "ACP 任务被取消");
    };
    input.signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout?.on("data", (chunk) => {
      const text = chunk.toString("utf8");
      let pos = 0;
      while (pos < text.length) {
        const nl = text.indexOf("\n", pos);
        if (nl === -1) {
          if (!bufOverflow) {
            const tail = text.slice(pos);
            if (buf.length + tail.length > MAX_LINE_BUFFER_CHARS) {
              buf = "";
              bufOverflow = true;
            } else buf += tail;
          }
          break;
        }
        const segment = text.slice(pos, nl);
        pos = nl + 1;
        if (bufOverflow) {
          bufOverflow = false;
          buf = "";
          continue;
        }
        const line = (buf + segment).trim();
        buf = "";
        if (line.length <= MAX_LINE_BUFFER_CHARS && line.startsWith("{")) {
          try {
            const msg = JSON.parse(line);
            if (typeof msg.id === "number" && !("method" in msg)) {
              const waiter = pending.get(msg.id);
              if (waiter) {
                pending.delete(msg.id);
                if (msg.error) waiter.reject(new Error(JSON.stringify(msg.error)));
                else waiter.resolve(msg.result);
              }
            } else if (msg.method === "session/request_permission" && typeof msg.id === "number") {
              const decision = readOnly ? { outcome: { outcome: "cancelled" } } : { outcome: { outcome: "selected", optionId: "allow_once" } };
              send({ jsonrpc: "2.0", id: msg.id, result: decision });
            } else if (msg.method === "session/update") {
              const content = asJsonRecord(asJsonRecord(asJsonRecord(msg.params)?.update)?.content);
              if (typeof content?.text === "string") {
                summaryText += content.text;
                if (summaryText.length > MAX_SUMMARY_CHARS * 2) summaryText = summaryText.slice(-MAX_SUMMARY_CHARS);
                input.telemetry?.recordStreamActivity(input.rootSessionId, input.memberName, "streaming");
              }
            }
          } catch {
          }
        }
      }
    });
    child.on("error", (err) => {
      void finish(false, null, err.message);
    });
    child.on("close", (code) => {
      if (!settled) void finish(code === 0, code);
    });
    void (async () => {
      try {
        await rpc("initialize", { protocolVersion: 1, clientCapabilities: {} });
        if (sessionId) {
          try {
            await rpc("session/load", { sessionId, cwd: acpCwd, mcpServers: [] });
          } catch {
            const created = asJsonRecord(await rpc("session/new", { cwd: acpCwd, mcpServers: [] }));
            sessionId = typeof created?.sessionId === "string" ? created.sessionId : void 0;
          }
        } else {
          const created = asJsonRecord(await rpc("session/new", { cwd: acpCwd, mcpServers: [] }));
          if (typeof created?.sessionId === "string") sessionId = created.sessionId;
        }
        await rpc("session/prompt", {
          sessionId: sessionId ?? "default",
          prompt: [{ type: "text", text: input.prompt }]
        });
        await finish(true, 0);
      } catch (err) {
        await finish(false, null, err instanceof Error ? err.message : String(err));
      }
    })();
  });
}

// src/modules/runners/wsl-llm-bridge.ts
import { spawn as spawn4 } from "node:child_process";
import { randomBytes as randomBytes3 } from "node:crypto";

// src/modules/runners/types.ts
function formatRuntimeEnvLabel(env) {
  return env === "wsl" ? "WSL2 ext4" : "宿主机";
}
function computeUsageCostUsd(usage, tariff) {
  if (tariff === void 0) return 0;
  const cached = usage.cacheReadTokens ?? 0;
  const reasoning = usage.reasoningTokens ?? 0;
  return (usage.inputTokens * tariff.inputPerMillionUsd + cached * tariff.cachedInputPerMillionUsd + usage.outputTokens * tariff.outputPerMillionUsd + reasoning * (tariff.reasoningPerMillionUsd ?? 0)) / 1e6;
}

// src/modules/runners/wsl-llm-wire.ts
import { randomBytes as randomBytes2 } from "node:crypto";
import { brandString as brandString5 } from "@deepseek-ai/dsh-brand";
import {
  createAssistantMessage,
  createToolResultMessage,
  createUserMessage as createUserMessage2
} from "@deepseek-ai/dsh-llm";
function createOpenAiSseState(model, includeUsage = true) {
  return {
    id: `chatcmpl-${randomBytes2(8).toString("hex")}`,
    model,
    created: Math.floor(Date.now() / 1e3),
    includeUsage,
    sentRole: false,
    toolIndices: /* @__PURE__ */ new Map(),
    sentToolNames: /* @__PURE__ */ new Set(),
    nextToolIndex: 0
  };
}
function toOpenAiWireUsage(usage) {
  const cached = usage.cacheReadTokens ?? 0;
  const cacheWrite = usage.cacheWriteTokens ?? 0;
  const promptTokens = usage.inputTokens + cached + cacheWrite;
  const completionTokens = usage.outputTokens;
  return {
    prompt_tokens: promptTokens,
    completion_tokens: completionTokens,
    total_tokens: usage.totalTokens ?? promptTokens + completionTokens,
    ...cached > 0 ? { prompt_tokens_details: { cached_tokens: cached } } : {},
    ...usage.reasoningTokens !== void 0 && usage.reasoningTokens > 0 ? { completion_tokens_details: { reasoning_tokens: usage.reasoningTokens } } : {}
  };
}
function extractOpenAiContentText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts = [];
  for (const entry of content) {
    const obj = asJsonRecord(entry);
    if (obj?.type === "text" && typeof obj.text === "string") parts.push(obj.text);
  }
  return parts.join("");
}
function convertOpenAiChatBodyToGenerateOptions(body, route, signal) {
  const rawMessages = Array.isArray(body.messages) ? body.messages : [];
  const systemParts = [];
  const messages = [];
  for (const item of rawMessages) {
    const msg = asJsonRecord(item);
    if (!msg) continue;
    const role = String(msg.role ?? "");
    const text = extractOpenAiContentText(msg.content);
    if (role === "system" || role === "developer") {
      if (text.length > 0) systemParts.push(text);
    } else if (role === "user") {
      messages.push(createUserMessage2({ content: [{ type: "text", text }], source: { kind: "user" } }));
    } else if (role === "assistant") {
      const blocks = [];
      if (typeof msg.reasoning_content === "string" && msg.reasoning_content.length > 0) {
        blocks.push({ type: "reasoning", text: msg.reasoning_content });
      }
      if (text.length > 0) blocks.push({ type: "text", text });
      const rawCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
      for (const call of rawCalls) {
        const tc = asJsonRecord(call);
        const fn = asJsonRecord(tc?.function);
        if (!tc || !fn || typeof fn.name !== "string") continue;
        const argsStr = typeof fn.arguments === "string" ? fn.arguments : JSON.stringify(fn.arguments ?? {});
        blocks.push({
          type: "tool-call",
          id: brandString5(typeof tc.id === "string" ? tc.id : `call_${randomBytes2(6).toString("hex")}`),
          name: fn.name,
          arguments: argsStr
        });
      }
      if (blocks.length > 0) {
        messages.push(createAssistantMessage({ content: blocks, source: { provider: route.provider, model: route.model } }));
      }
    } else if (role === "tool" && typeof msg.tool_call_id === "string") {
      messages.push(createToolResultMessage({
        callId: brandString5(msg.tool_call_id),
        content: [{ type: "text", text }],
        isError: msg.is_error === true
      }));
    }
  }
  const tools = [];
  if (Array.isArray(body.tools)) {
    for (const rawTool of body.tools) {
      const t = asJsonRecord(rawTool);
      const fn = asJsonRecord(t?.function);
      if (!fn || typeof fn.name !== "string") continue;
      tools.push({
        name: fn.name,
        description: typeof fn.description === "string" ? fn.description : "",
        parameters: asJsonRecord(fn.parameters) ?? { type: "object", properties: {} }
      });
    }
  }
  const rawTemp = typeof body.temperature === "number" && Number.isFinite(body.temperature) ? body.temperature : void 0;
  const rawMax = typeof body.max_completion_tokens === "number" && body.max_completion_tokens > 0 ? Math.trunc(body.max_completion_tokens) : typeof body.max_tokens === "number" && body.max_tokens > 0 ? Math.trunc(body.max_tokens) : void 0;
  const stop = typeof body.stop === "string" ? [body.stop] : Array.isArray(body.stop) ? body.stop.filter((s) => typeof s === "string") : void 0;
  return {
    provider: route.provider,
    model: route.model,
    ...route.reasoningEffort ? { reasoningEffort: brandString5(route.reasoningEffort) } : {},
    messages,
    ...systemParts.length > 0 ? { system: systemParts.join("\n\n") } : {},
    ...tools.length > 0 ? { tools } : {},
    ...rawTemp !== void 0 ? { temperature: rawTemp } : {},
    ...rawMax !== void 0 ? { maxTokens: rawMax } : {},
    ...stop !== void 0 && stop.length > 0 ? { stop } : {},
    ...signal !== void 0 ? { signal } : {}
  };
}
function streamChunkToOpenAiSseEvents(chunk, state) {
  const mk = (choices, usage) => `data: ${JSON.stringify({ id: state.id, object: "chat.completion.chunk", created: state.created, model: state.model, choices, ...usage ? { usage } : {} })}

`;
  const roleField = () => {
    if (state.sentRole) return {};
    state.sentRole = true;
    return { role: "assistant" };
  };
  if (chunk.type === "text-delta") {
    return { events: chunk.text.length > 0 ? [mk([{ index: 0, delta: { ...roleField(), content: chunk.text }, finish_reason: null }])] : [] };
  }
  if (chunk.type === "reasoning-delta") {
    return { events: chunk.text.length > 0 ? [mk([{ index: 0, delta: { ...roleField(), reasoning_content: chunk.text }, finish_reason: null }])] : [] };
  }
  if (chunk.type === "tool-call-delta") {
    let idx = state.toolIndices.get(chunk.index);
    const isNew = idx === void 0;
    if (idx === void 0) {
      idx = state.nextToolIndex++;
      state.toolIndices.set(chunk.index, idx);
    }
    const emitName = chunk.name !== void 0 && chunk.name.length > 0 && !state.sentToolNames.has(chunk.index);
    if (emitName) state.sentToolNames.add(chunk.index);
    const call = {
      index: idx,
      ...isNew ? { id: String(chunk.id), type: "function" } : {},
      function: { ...emitName ? { name: chunk.name } : {}, arguments: chunk.argumentsDelta }
    };
    return { events: [mk([{ index: 0, delta: { ...roleField(), tool_calls: [call] }, finish_reason: null }])] };
  }
  if (chunk.type === "block-end" && chunk.block.type === "tool-call") {
    if (state.toolIndices.has(chunk.index)) return { events: [] };
    const idx = state.nextToolIndex++;
    state.toolIndices.set(chunk.index, idx);
    state.sentToolNames.add(chunk.index);
    const call = {
      index: idx,
      id: String(chunk.block.id),
      type: "function",
      function: { name: chunk.block.name, arguments: chunk.block.arguments }
    };
    return { events: [mk([{ index: 0, delta: { ...roleField(), tool_calls: [call] }, finish_reason: null }])] };
  }
  if (chunk.type === "usage") {
    state.lastUsage = toOpenAiWireUsage(chunk.usage);
    return { events: [] };
  }
  if (chunk.type === "finish") {
    if (chunk.reason.kind === "error" || chunk.reason.kind === "aborted") {
      return { events: [], error: chunk.reason.failure.message, done: true };
    }
    const finishReason = chunk.reason.kind === "tool-calls" ? "tool_calls" : chunk.reason.kind === "max-tokens" ? "length" : "stop";
    const events = [mk([{ index: 0, delta: {}, finish_reason: finishReason }])];
    if (state.includeUsage && state.lastUsage !== void 0) events.push(mk([], state.lastUsage));
    events.push("data: [DONE]\n\n");
    return { events, done: true };
  }
  return { events: [] };
}
function buildWslBridgeProxySource() {
  return [
    'const http=require("node:http"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),crypto=require("node:crypto"),cp=require("node:child_process");',
    "try{if(process.env.LINGSHU_WSL_PROXY_FILE)fs.unlinkSync(process.env.LINGSHU_WSL_PROXY_FILE)}catch{}",
    'const emit=(m)=>process.stdout.write(JSON.stringify(m)+"\\n");',
    'const pending=new Map();let reqSeq=0,server=null,dsh=null,patchPath="",nonce="",cleaned=false,exiting=false,inBuf="";',
    "const cleanPatch=()=>{if(cleaned||!patchPath)return;cleaned=true;try{fs.unlinkSync(patchPath)}catch{}};",
    'const shutdown=(code)=>{if(exiting)return;exiting=true;cleanPatch();try{server?.close()}catch{}for(const r of pending.values()){try{r.end()}catch{}}pending.clear();process.exitCode=code;try{process.stdin.destroy()}catch{}const done=()=>process.exit(code);const t=setTimeout(done,500);t.unref?.();process.stdout.write("",done)};',
    'const safeAuth=(hdr)=>{if(typeof hdr!=="string")return false;const a=Buffer.from(hdr),b=Buffer.from("Bearer "+nonce);return a.length===b.length&&crypto.timingSafeEqual(a,b)};',
    'const start=async(init)=>{nonce=String(init.nonce||"");if(nonce.length<32){emit({t:"exit",code:1,err:"invalid bridge nonce"});return shutdown(1)}',
    'const cleanRoot=process.env.LINGSHU_WSL_CLEAN_ROOT||path.join(os.homedir(),".lingshu-swarm-clean");',
    'const dshHome=path.join(cleanRoot,"dsh-home"),tmpDir=path.join(cleanRoot,"runtime","tmp");',
    "fs.mkdirSync(dshHome,{recursive:true,mode:0o700});fs.mkdirSync(tmpDir,{recursive:true,mode:0o700});",
    'server=http.createServer((req,res)=>{const url=(req.url||"").split("?")[0];',
    'if(!safeAuth(req.headers.authorization)){res.writeHead(401,{"content-type":"application/json"});return res.end("{\\"error\\":{\\"message\\":\\"unauthorized\\"}}")}',
    'if(req.method==="GET"&&url.endsWith("/models")){res.writeHead(200,{"content-type":"application/json"});return res.end(JSON.stringify({object:"list",data:[{id:init.model,object:"model"}]}))}',
    'if(req.method!=="POST"||!(url==="/v1/chat/completions"||url==="/chat/completions")){res.writeHead(404);return res.end()}',
    'const chunks=[];let total=0,tooLarge=false;req.on("data",(c)=>{if(tooLarge)return;total+=c.length;if(total>16*1024*1024){tooLarge=true;if(!res.headersSent){res.writeHead(413,{"content-type":"application/json"});res.end("{\\"error\\":{\\"message\\":\\"payload too large\\"}}")}req.destroy();return}chunks.push(c)});',
    'req.on("end",()=>{if(tooLarge)return;let body;try{body=JSON.parse(Buffer.concat(chunks).toString("utf8"))}catch{res.writeHead(400);return res.end()}',
    'const id=++reqSeq;pending.set(id,res);res.on("close",()=>{if(!res.writableEnded&&pending.delete(id))emit({t:"abort",id})});emit({t:"req",id,body})})});',
    'await new Promise((r)=>server.listen(0,"127.0.0.1",r));const port=server.address().port;const mq=JSON.stringify(String(init.model));',
    'patchPath=path.join(tmpDir,"bridge-"+crypto.randomUUID()+".yml");',
    `const yml=["- id: session-title-llm","  disabled: true","- insert:","    - id: llm-pi-ai-lingshu-bridge","      name: '@deepseek-ai/dsh-llm-pi-ai/provider'","      config:","        provider: lingshu-bridge","        displayName: Lingshu Stdio Bridge","        apiKeyEnv: LINGSHU_WSL_BRIDGE_NONCE","        api: openai-completions","        baseURL: http://127.0.0.1:"+port+"/v1","        compat:","          supportsDeveloperRole: false","          supportsStore: false","          supportsUsageInStreaming: true","          requiresReasoningContentOnAssistantMessages: true","        models:","          - id: "+mq,"            contextWindow: "+Number(init.contextWindow||128000),"            maxTokens: "+Number(init.maxTokens||16384),"            input: [text]","- id: agent-default-model","  config:","    provider: lingshu-bridge","    model: "+mq].join("\\n")+"\\n";`,
    'fs.writeFileSync(patchPath,yml,{mode:0o600});const mode=init.readOnly?"read-only":"workspace-write";',
    'const cn=path.join(cleanRoot,"node","bin","node"),cd=path.join(cleanRoot,"runtime","node_modules","@deepseek-ai","dsh","lib","bin.js");',
    'const cmd=(fs.existsSync(cn)&&fs.existsSync(cd))?[cn,cd]:["dsh"];',
    'const args=["--profile","headless","--patch",patchPath,"--json","--permission-mode",mode,"--approval-policy","never",...(init.resumeId?["--session-id",String(init.resumeId)]:[]),"-"];',
    `dsh=cp.spawn("bash",["-c","p=\\"$1\\"; shift; trap 'rm -f -- \\"$p\\"' EXIT INT TERM; \\"$@\\"","_",patchPath,...cmd,...args],{env:{...process.env,DSH_HOME:dshHome,DSH_PERMISSION_MODE:mode,LINGSHU_WSL_BRIDGE_NONCE:nonce},stdio:["pipe","pipe","pipe"]});`,
    'dsh.stdin.end(String(init.prompt||""),"utf8");',
    'const pipeLines=(st,tag)=>{st.setEncoding("utf8");let b="";st.on("data",(c)=>{b+=c;const ps=b.split(/\\r?\\n/);b=ps.pop()||"";for(const l of ps)emit({t:tag,line:l})});st.on("end",()=>{if(b)emit({t:tag,line:b})})};',
    'pipeLines(dsh.stdout,"ev");pipeLines(dsh.stderr,"err");',
    'dsh.on("error",(e)=>{emit({t:"err",line:String(e.message||e)});shutdown(1)});',
    'dsh.on("close",(code)=>shutdown(typeof code==="number"?code:1))};',
    'process.on("exit",cleanPatch);process.on("SIGTERM",()=>{try{dsh?.kill("SIGTERM")}catch{}shutdown(143)});process.on("SIGINT",()=>{try{dsh?.kill("SIGINT")}catch{}shutdown(130)});',
    'process.stdin.setEncoding("utf8");',
    'process.stdin.on("data",(c)=>{inBuf+=c;const ps=inBuf.split("\\n");inBuf=ps.pop()||"";for(const l of ps){if(!l.trim())continue;let m;try{m=JSON.parse(l)}catch{continue}',
    'if(m.t==="init"){start(m).catch((e)=>{emit({t:"err",line:String(e)});shutdown(1)});continue}',
    "const r=pending.get(m.id);if(!r)continue;",
    'if(m.t==="res_head"){if(!r.headersSent)r.writeHead(m.status||200,{"content-type":m.contentType||"text/event-stream","cache-control":"no-cache"})}',
    'else if(m.t==="res_chunk"){if(!r.writableEnded)r.write(m.data||"")}',
    'else if(m.t==="res_end"){if(!r.writableEnded)r.end();pending.delete(m.id)}',
    'else if(m.t==="res_err"){if(!r.headersSent){r.writeHead(m.status||502,{"content-type":"application/json"});r.end(JSON.stringify({error:{message:m.message||"bridge error"}}))}else if(!r.writableEnded)r.end();pending.delete(m.id)}}});',
    'process.stdin.on("end",()=>{try{dsh?.kill("SIGTERM")}catch{}shutdown(1)});'
  ].join("\n");
}
async function forwardHostLlmRequest(params) {
  const { llm, route, body, signal, writeFrame, reqId, onUsage } = params;
  const streamMode = body.stream === true;
  const streamOpts = asJsonRecord(body.stream_options);
  const includeUsage = streamOpts?.include_usage !== false;
  const genOpts = convertOpenAiChatBodyToGenerateOptions(body, route, signal);
  const sseState = createOpenAiSseState(route.model, includeUsage);
  try {
    const prepared = await llm.prepareCall({
      provider: genOpts.provider,
      model: genOpts.model,
      ...genOpts.reasoningEffort !== void 0 ? { reasoningEffort: genOpts.reasoningEffort } : {},
      ...genOpts.temperature !== void 0 ? { temperature: genOpts.temperature } : {},
      ...genOpts.maxTokens !== void 0 ? { maxTokens: genOpts.maxTokens } : {},
      ...genOpts.stop !== void 0 ? { stop: genOpts.stop } : {}
    }, signal);
    const stream = prepared.stream({ ...genOpts, ...prepared.config });
    if (streamMode) {
      writeFrame({ t: "res_head", id: reqId, status: 200, contentType: "text/event-stream; charset=utf-8" });
      for await (const chunk of stream) {
        if (signal.aborted) break;
        if (chunk.type === "usage") onUsage(chunk.usage);
        const out = streamChunkToOpenAiSseEvents(chunk, sseState);
        if (out.error !== void 0) {
          writeFrame({ t: "res_chunk", id: reqId, data: `data: ${JSON.stringify({ error: { message: out.error } })}

` });
          writeFrame({ t: "res_end", id: reqId });
          return;
        }
        for (const ev of out.events) writeFrame({ t: "res_chunk", id: reqId, data: ev });
        if (out.done) {
          writeFrame({ t: "res_end", id: reqId });
          return;
        }
      }
      if (!signal.aborted) writeFrame({ t: "res_chunk", id: reqId, data: "data: [DONE]\n\n" });
      writeFrame({ t: "res_end", id: reqId });
      return;
    }
    let text = "", reasoning = "", finishReason = "stop";
    const calls = /* @__PURE__ */ new Map();
    for await (const chunk of stream) {
      if (signal.aborted) break;
      if (chunk.type === "text-delta") text += chunk.text;
      else if (chunk.type === "reasoning-delta") reasoning += chunk.text;
      else if (chunk.type === "tool-call-delta") {
        const cur = calls.get(chunk.index) ?? { id: String(chunk.id), name: "", args: "" };
        if (chunk.name && !cur.name) cur.name = chunk.name;
        cur.args += chunk.argumentsDelta;
        calls.set(chunk.index, cur);
      } else if (chunk.type === "block-end" && chunk.block.type === "tool-call") {
        if (!calls.has(chunk.index)) {
          calls.set(chunk.index, { id: String(chunk.block.id), name: chunk.block.name, args: chunk.block.arguments });
        }
      } else if (chunk.type === "usage") {
        sseState.lastUsage = toOpenAiWireUsage(chunk.usage);
        onUsage(chunk.usage);
      } else if (chunk.type === "finish") {
        if (chunk.reason.kind === "error" || chunk.reason.kind === "aborted") {
          writeFrame({ t: "res_err", id: reqId, status: 502, message: chunk.reason.failure.message });
          return;
        }
        finishReason = chunk.reason.kind === "tool-calls" ? "tool_calls" : chunk.reason.kind === "max-tokens" ? "length" : "stop";
      }
    }
    const toolCalls = [...calls.values()].map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: c.args } }));
    const payload = {
      id: sseState.id,
      object: "chat.completion",
      created: sseState.created,
      model: sseState.model,
      choices: [{
        index: 0,
        finish_reason: finishReason,
        message: { role: "assistant", content: text || null, ...reasoning ? { reasoning_content: reasoning } : {}, ...toolCalls.length > 0 ? { tool_calls: toolCalls } : {} }
      }],
      ...sseState.lastUsage ? { usage: sseState.lastUsage } : {}
    };
    writeFrame({ t: "res_head", id: reqId, status: 200, contentType: "application/json" });
    writeFrame({ t: "res_chunk", id: reqId, data: JSON.stringify(payload) });
    writeFrame({ t: "res_end", id: reqId });
  } catch (err) {
    if (!signal.aborted) {
      writeFrame({ t: "res_err", id: reqId, status: 502, message: err instanceof Error ? err.message : String(err) });
    }
  }
}

// src/modules/runners/wsl-llm-bridge.ts
var MAX_SUMMARY_CHARS2 = 4e3;
var MAX_FRAME_LINE_CHARS = 18 * 1024 * 1024;
function runWslBridgedDshTurn(params) {
  const { activeProcs, key, input, llm, route, readOnly, beforeDirty, wslTarget, startedAt, timeoutMs } = params;
  const distro = safeWslDistro(input.wslDistro);
  const cdPath = (input.wslWorkspacePath ?? input.workspacePath)?.trim();
  const b64Proxy = Buffer.from(buildWslBridgeProxySource(), "utf8").toString("base64");
  const innerBootstrap = [
    WSL_CLEAN_ROOT_GUARD,
    'export PATH="$CLEAN_ROOT/node/bin:$PATH"',
    'nb="$CLEAN_ROOT/node/bin/node"',
    '[ -x "$nb" ] || nb="$(command -v node)"',
    '[ -n "$nb" ] || { echo "node not found in WSL2" >&2; exit 127; }',
    'tmp_dir="$CLEAN_ROOT/runtime/tmp"',
    'mkdir -p "$tmp_dir" && chmod 700 "$tmp_dir"',
    'proxy_js="$(mktemp "$tmp_dir/bridge-proxy-XXXXXX.cjs")"',
    `trap 'rm -f -- "$proxy_js"' EXIT INT TERM`,
    `chmod 600 "$proxy_js" && printf %s '${b64Proxy}' | base64 -d > "$proxy_js"`,
    'LINGSHU_WSL_CLEAN_ROOT="$CLEAN_ROOT" LINGSHU_WSL_PROXY_FILE="$proxy_js" "$nb" "$proxy_js"'
  ].join("\n");
  const b64Boot = Buffer.from(innerBootstrap, "utf8").toString("base64");
  const inv = buildWslInvocation(
    distro,
    ["bash", "-lc", `source <(printf %s ${b64Boot} | base64 -d)`],
    cdPath ? { cwd: cdPath } : void 0
  );
  const env = scrubExternalEnv("dsh");
  const nonce = randomBytes3(32).toString("hex");
  return new Promise((resolvePromise) => {
    let child;
    try {
      child = spawn4(inv.executable, inv.args, { env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    } catch (err) {
      input.telemetry?.recordTurnIdle(input.rootSessionId, input.memberName);
      resolvePromise({
        ok: false,
        exitCode: null,
        summaryText: "",
        changedFiles: [],
        readOnlyViolation: false,
        error: err instanceof Error ? err.message : String(err),
        durationMs: Math.max(0, Date.now() - startedAt)
      });
      return;
    }
    let settled = false;
    let cancelled = false;
    let timedOut = false;
    let stderrText = "";
    let summaryText = "";
    let finalText = "";
    let externalSessionId = input.resumeId;
    let lastError;
    let lastToolName;
    const reqControllers = /* @__PURE__ */ new Map();
    const writeFrame = (frame) => {
      if (!child.stdin || child.stdin.destroyed) return;
      try {
        child.stdin.write(`${JSON.stringify(frame)}
`, "utf8");
      } catch {
      }
    };
    const activeEntry = { child, markCancelled: () => {
      cancelled = true;
    } };
    activeProcs.set(key, activeEntry);
    const timer = setTimeout(() => {
      timedOut = true;
      void killChildProcessTree(child);
    }, timeoutMs);
    timer.unref?.();
    const onAbort = () => {
      cancelled = true;
      void killChildProcessTree(child);
    };
    input.signal?.addEventListener("abort", onAbort, { once: true });
    const reportUsage = (u) => {
      const tariff = resolveRouteTariff(route.provider, route.model, input.providerPricing);
      input.telemetry?.recordTokenUsage(
        input.rootSessionId,
        input.memberName,
        u,
        readOnly ? "boost" : "default",
        { provider: route.provider, model: route.model, agentRuntime: "wsl:dsh", ...tariff !== void 0 ? { tariff } : {} }
      );
      input.onUsage?.({
        provider: route.provider,
        model: route.model,
        agentRuntime: "wsl:dsh",
        inputTokens: u.inputTokens,
        cachedInputTokens: u.cacheReadTokens ?? 0,
        outputTokens: u.outputTokens,
        reasoningTokens: u.reasoningTokens ?? 0,
        estimatedCostUsd: computeUsageCostUsd(u, tariff)
      });
    };
    const handleDshLine = (raw) => {
      const ev = parseCliStreamEvent("dsh", raw);
      if (ev === null) return;
      if (ev.externalSessionId) externalSessionId = ev.externalSessionId;
      if (ev.toolStart) {
        lastToolName = ev.toolStart.name;
        input.telemetry?.recordToolStart(input.rootSessionId, input.memberName, ev.toolStart.name, ev.toolStart.targetSummary);
      }
      if (ev.toolEnd) {
        input.telemetry?.recordToolEnd(
          input.rootSessionId,
          input.memberName,
          ev.toolEnd.name === "tool" && lastToolName ? lastToolName : ev.toolEnd.name,
          ev.toolEnd.ok
        );
      }
      if (ev.reasoningDelta) input.telemetry?.recordStreamActivity(input.rootSessionId, input.memberName, "thinking");
      if (ev.textDelta) {
        summaryText += ev.textDelta;
        if (summaryText.length > MAX_SUMMARY_CHARS2 * 2) summaryText = summaryText.slice(-MAX_SUMMARY_CHARS2);
        input.telemetry?.recordStreamActivity(input.rootSessionId, input.memberName, "streaming");
      }
      if (ev.finalText) finalText = ev.finalText;
      if (ev.error) lastError = ev.error;
    };
    const finalize = async (exitCode, spawnErr) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      input.signal?.removeEventListener("abort", onAbort);
      if (activeProcs.get(key) === activeEntry) activeProcs.delete(key);
      for (const ac of reqControllers.values()) ac.abort();
      reqControllers.clear();
      await killChildProcessTree(child);
      input.telemetry?.recordTurnIdle(input.rootSessionId, input.memberName);
      const { changedFiles, readOnlyViolation } = await collectChangedFilesAfterTurn(input.workspacePath, beforeDirty, readOnly, wslTarget);
      const error = cancelled ? "外部执行体任务已取消" : spawnErr ?? (timedOut ? `外部执行体超时（${timeoutMs}ms）` : void 0) ?? (readOnlyViolation ? `只读角色 ${input.role} 发生违规文件修改，已自动丢弃：${changedFiles.join(", ")}` : void 0) ?? lastError ?? (exitCode !== 0 ? stderrText.trim().slice(0, 400) || `进程退出码 ${String(exitCode)}` : void 0);
      resolvePromise({
        ok: !cancelled && !spawnErr && !timedOut && !readOnlyViolation && exitCode === 0 && !lastError,
        exitCode,
        ...externalSessionId ? { externalSessionId } : {},
        summaryText: (finalText || summaryText).trim().slice(-MAX_SUMMARY_CHARS2),
        changedFiles,
        readOnlyViolation,
        ...cancelled ? { cancelled: true } : {},
        ...error ? { error } : {},
        durationMs: Math.max(0, Date.now() - startedAt)
      });
    };
    attachLineReader(child.stdout, "stdout", () => {
    }, (line) => {
      if (!line.trim().startsWith("{")) return;
      let frame;
      try {
        frame = asJsonRecord(JSON.parse(line));
      } catch {
        return;
      }
      if (!frame) return;
      if (frame.t === "ev" && typeof frame.line === "string") handleDshLine(frame.line);
      else if (frame.t === "err" && typeof frame.line === "string") stderrText = (stderrText + frame.line + "\n").slice(-4096);
      else if (frame.t === "abort" && typeof frame.id === "number") {
        reqControllers.get(frame.id)?.abort();
        reqControllers.delete(frame.id);
      } else if (frame.t === "req" && typeof frame.id === "number") {
        const id = frame.id;
        const body = asJsonRecord(frame.body);
        if (!body) {
          writeFrame({ t: "res_err", id, status: 400, message: "invalid request body" });
          return;
        }
        const ac = new AbortController();
        reqControllers.set(id, ac);
        void forwardHostLlmRequest({ llm, route, body, signal: ac.signal, writeFrame, reqId: id, onUsage: reportUsage }).finally(() => {
          reqControllers.delete(id);
        });
      } else if (frame.t === "exit") {
        void finalize(typeof frame.code === "number" ? frame.code : 1, typeof frame.err === "string" ? frame.err : void 0);
      }
    }, MAX_FRAME_LINE_CHARS);
    attachLineReader(child.stderr, "stderr", (c) => {
      stderrText = (stderrText + c).slice(-4096);
    });
    child.once("error", (err) => {
      void finalize(null, err.message);
    });
    child.once("close", (code) => {
      void finalize(code);
    });
    writeFrame({
      t: "init",
      nonce,
      model: route.model,
      prompt: input.prompt,
      readOnly,
      ...input.resumeId ? { resumeId: input.resumeId } : {},
      contextWindow: 128e3,
      maxTokens: 16384
    });
  });
}

// src/modules/runners/cli-runner.ts
var DEFAULT_CLI_TURN_TIMEOUT_MS = 10 * 6e4;
var MAX_SUMMARY_CHARS3 = 4e3;
var MAX_LINE_BUFFER_CHARS2 = 2 * 1024 * 1024;
var ExternalCliWorkerRunner = class {
  id = "external-cli-acp";
  activeProcs = /* @__PURE__ */ new Map();
  supports(spec) {
    const isWslDshOnWin = spec.kind === "dsh" && spec.env === "wsl" && process.platform === "win32";
    return spec.kind !== "dsh" || isWslDshOnWin;
  }
  keyOf(rootSessionId, memberName) {
    return `${rootSessionId}::${memberName.toLowerCase()}`;
  }
  async cancel(rootSessionId, memberName) {
    const key = this.keyOf(rootSessionId, memberName);
    const entry = this.activeProcs.get(key);
    if (entry === void 0) return;
    this.activeProcs.delete(key);
    entry.markCancelled();
    await killChildProcessTree(entry.child);
  }
  async cancelAllForRoot(rootSessionId) {
    const prefix = `${rootSessionId}::`;
    const targets = [...this.activeProcs.entries()].filter(([k]) => k.startsWith(prefix));
    await Promise.allSettled(targets.map(async ([k, entry]) => {
      this.activeProcs.delete(k);
      entry.markCancelled();
      await killChildProcessTree(entry.child);
    }));
  }
  async disposeAll() {
    const targets = [...this.activeProcs.entries()];
    this.activeProcs.clear();
    await Promise.allSettled(targets.map(async ([, entry]) => {
      entry.markCancelled();
      await killChildProcessTree(entry.child);
    }));
  }
  async runTurn(input) {
    const spec = typeof input.runtimeSpec === "string" ? parseAgentRuntimeSpec(input.runtimeSpec) : input.runtimeSpec;
    if (spec === null || !this.supports(spec)) {
      return {
        ok: false,
        exitCode: null,
        summaryText: "",
        changedFiles: [],
        readOnlyViolation: false,
        error: `无效的外部执行体规格：${String(input.runtimeSpec)}`,
        durationMs: 0
      };
    }
    const readOnly = input.role === "verifier" || input.role === "critic";
    const startedAt = Date.now();
    const key = this.keyOf(input.rootSessionId, input.memberName);
    const wslTarget = spec.env === "wsl" && process.platform === "win32" ? { distro: safeWslDistro(input.wslDistro), workspacePath: input.wslWorkspacePath ?? input.workspacePath } : void 0;
    const beforeDirty = await snapshotDirtyFiles(input.workspacePath, wslTarget);
    const plan = buildCliCommand(spec, {
      prompt: input.prompt,
      readOnly,
      resumeId: input.resumeId,
      wslWorkspacePath: input.wslWorkspacePath,
      wslDistro: safeWslDistro(input.wslDistro)
    });
    const timeoutMs = Math.max(1e3, input.timeoutMs ?? DEFAULT_CLI_TURN_TIMEOUT_MS);
    input.telemetry?.recordTurnStart(input.rootSessionId, input.memberName);
    if (spec.kind === "acp") {
      return runAcpTurn({
        activeProcs: this.activeProcs,
        key,
        spec,
        plan,
        input,
        readOnly,
        beforeDirty,
        wslTarget,
        startedAt,
        timeoutMs
      });
    }
    if (spec.kind === "dsh" && spec.env === "wsl" && process.platform === "win32" && input.llm !== void 0 && input.route !== void 0) {
      return runWslBridgedDshTurn({
        activeProcs: this.activeProcs,
        key,
        input,
        llm: input.llm,
        route: input.route,
        readOnly,
        beforeDirty,
        wslTarget,
        startedAt,
        timeoutMs
      });
    }
    const resolvedCmd = plan.useWsl ? { executable: plan.executable, args: plan.args } : resolveWin32Command(plan.executable, plan.args, plan.env);
    return new Promise((resolvePromise) => {
      let child;
      let settled = false;
      let cancelled = false;
      let timedOut = false;
      let stdoutBuf = "";
      let stdoutOverflow = false;
      let stderrText = "";
      let summaryText = "";
      let finalText = "";
      let externalSessionId = input.resumeId;
      let lastError;
      let lastToolName;
      try {
        child = spawn5(resolvedCmd.executable, resolvedCmd.args, {
          cwd: spec.env === "wsl" ? void 0 : input.workspacePath,
          env: plan.env,
          windowsHide: true,
          detached: process.platform !== "win32",
          stdio: ["ignore", "pipe", "pipe"]
        });
      } catch (err) {
        input.telemetry?.recordTurnIdle(input.rootSessionId, input.memberName);
        resolvePromise({
          ok: false,
          exitCode: null,
          summaryText: "",
          changedFiles: [],
          readOnlyViolation: false,
          error: err instanceof Error ? err.message : String(err),
          durationMs: Math.max(0, Date.now() - startedAt)
        });
        return;
      }
      const activeEntry = {
        child,
        markCancelled: () => {
          cancelled = true;
        }
      };
      this.activeProcs.set(key, activeEntry);
      const timer = setTimeout(() => {
        timedOut = true;
        void killChildProcessTree(child);
      }, timeoutMs);
      timer.unref?.();
      const onAbort = () => {
        cancelled = true;
        void killChildProcessTree(child);
      };
      input.signal?.addEventListener("abort", onAbort, { once: true });
      const handleLine = (line) => {
        const ev = parseCliStreamEvent(spec.kind, line);
        if (ev === null) return;
        if (ev.externalSessionId) externalSessionId = ev.externalSessionId;
        if (ev.toolStart) {
          lastToolName = ev.toolStart.name;
          input.telemetry?.recordToolStart(input.rootSessionId, input.memberName, ev.toolStart.name, ev.toolStart.targetSummary);
        }
        if (ev.toolEnd) {
          input.telemetry?.recordToolEnd(
            input.rootSessionId,
            input.memberName,
            ev.toolEnd.name === "tool" && lastToolName ? lastToolName : ev.toolEnd.name,
            ev.toolEnd.ok
          );
        }
        if (ev.reasoningDelta) input.telemetry?.recordStreamActivity(input.rootSessionId, input.memberName, "thinking");
        if (ev.textDelta) {
          summaryText += ev.textDelta;
          if (summaryText.length > MAX_SUMMARY_CHARS3 * 2) summaryText = summaryText.slice(-MAX_SUMMARY_CHARS3);
          input.telemetry?.recordStreamActivity(input.rootSessionId, input.memberName, "streaming");
        }
        if (ev.finalText) finalText = ev.finalText;
        if (ev.usage) {
          const tariff = resolveRouteTariff(spec.kind, spec.id, input.providerPricing);
          input.telemetry?.recordTokenUsage(
            input.rootSessionId,
            input.memberName,
            ev.usage,
            readOnly ? "boost" : "default",
            { provider: spec.kind, model: spec.id, agentRuntime: spec.id, ...tariff !== void 0 ? { tariff } : {} }
          );
          input.onUsage?.({
            provider: spec.kind,
            model: spec.id,
            agentRuntime: spec.id,
            inputTokens: ev.usage.inputTokens,
            cachedInputTokens: ev.usage.cacheReadTokens ?? 0,
            outputTokens: ev.usage.outputTokens,
            reasoningTokens: ev.usage.reasoningTokens ?? 0,
            estimatedCostUsd: computeUsageCostUsd(ev.usage, tariff)
          });
        }
        if (ev.error) lastError = ev.error;
      };
      child.stdout?.on("data", (chunk) => {
        const text = chunk.toString("utf8");
        let pos = 0;
        while (pos < text.length) {
          const nl = text.indexOf("\n", pos);
          if (nl === -1) {
            if (!stdoutOverflow) {
              const tail = text.slice(pos);
              if (stdoutBuf.length + tail.length > MAX_LINE_BUFFER_CHARS2) {
                stdoutBuf = "";
                stdoutOverflow = true;
              } else stdoutBuf += tail;
            }
            break;
          }
          const segment = text.slice(pos, nl);
          pos = nl + 1;
          if (stdoutOverflow) {
            stdoutOverflow = false;
            stdoutBuf = "";
            continue;
          }
          const line = stdoutBuf + segment;
          stdoutBuf = "";
          if (line.length <= MAX_LINE_BUFFER_CHARS2) handleLine(line);
        }
      });
      child.stderr?.on("data", (chunk) => {
        stderrText += chunk.toString("utf8");
        if (stderrText.length > 4096) stderrText = stderrText.slice(-4096);
      });
      const finalize = async (exitCode, spawnErr) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        input.signal?.removeEventListener("abort", onAbort);
        if (this.activeProcs.get(key) === activeEntry) this.activeProcs.delete(key);
        if (!stdoutOverflow && stdoutBuf.trim().length > 0 && stdoutBuf.length <= MAX_LINE_BUFFER_CHARS2) {
          handleLine(stdoutBuf);
        }
        input.telemetry?.recordTurnIdle(input.rootSessionId, input.memberName);
        const { changedFiles, readOnlyViolation } = await collectChangedFilesAfterTurn(
          input.workspacePath,
          beforeDirty,
          readOnly,
          wslTarget
        );
        const error = cancelled ? "外部执行体任务已取消" : spawnErr ?? (timedOut ? `外部执行体超时（${timeoutMs}ms）` : void 0) ?? (readOnlyViolation ? `只读角色 ${input.role} 发生违规文件修改，已自动丢弃：${changedFiles.join(", ")}` : void 0) ?? lastError ?? (exitCode !== 0 ? stderrText.trim().slice(0, 400) || `进程退出码 ${String(exitCode)}` : void 0);
        resolvePromise({
          ok: !cancelled && !spawnErr && !timedOut && !readOnlyViolation && exitCode === 0 && !lastError,
          exitCode,
          ...externalSessionId ? { externalSessionId } : {},
          summaryText: (finalText || summaryText).trim().slice(-MAX_SUMMARY_CHARS3),
          changedFiles,
          readOnlyViolation,
          ...cancelled ? { cancelled: true } : {},
          ...error ? { error } : {},
          durationMs: Math.max(0, Date.now() - startedAt)
        });
      };
      child.on("error", (err) => {
        void finalize(null, err.message);
      });
      child.on("close", (code) => {
        void finalize(code);
      });
    });
  }
};

// src/modules/runners/registry.ts
var WorkerRunnerRegistry = class {
  runners = [];
  register(runner) {
    const idx = this.runners.findIndex((r) => r.id === runner.id);
    if (idx === -1) this.runners.push(runner);
    else this.runners[idx] = runner;
  }
  resolve(spec) {
    return this.runners.find((r) => r.supports(spec));
  }
  list() {
    return [...this.runners];
  }
  async cancelAllForRoot(rootSessionId) {
    await Promise.allSettled(this.runners.map((r) => r.cancelAllForRoot(rootSessionId)));
  }
  async disposeAll() {
    await Promise.allSettled(this.runners.map((r) => r.disposeAll()));
  }
};

// src/modules/runners/index.ts
var CLI_RUNNER_TOKEN = createServiceToken("swarm.cliRunner");
var RUNNER_REGISTRY_TOKEN = createServiceToken("swarm.runnerRegistry");
function createRunnersModule() {
  let cliRunner;
  let registry;
  return {
    id: "runners",
    dependsOn: ["proc"],
    description: "Unified WorkerRunner registry for heterogeneous external CLI & ACP workers (host & WSL2 ext4).",
    setup(kctx) {
      cliRunner = new ExternalCliWorkerRunner();
      registry = new WorkerRunnerRegistry();
      registry.register(cliRunner);
      kctx.provide(CLI_RUNNER_TOKEN, cliRunner);
      kctx.provide(RUNNER_REGISTRY_TOKEN, registry);
      kctx.onDispose(async () => {
        await registry?.disposeAll();
        cliRunner = void 0;
        registry = void 0;
      });
    }
  };
}

// src/modules/orchestrator/manager.ts
import { brandString as brandString9 } from "@deepseek-ai/dsh-brand";

// src/modules/orchestrator/dispatch.ts
import { brandString as brandString7 } from "@deepseek-ai/dsh-brand";
import { installModelSelection } from "@deepseek-ai/dsh-agent";

// src/modules/orchestrator/helpers.ts
import { brandString as brandString6 } from "@deepseek-ai/dsh-brand";

// src/modules/orchestrator/types.ts
var MAX_FAILOVERS_PER_TURN = 2;
var DEFAULT_COOLDOWN_MS = 6e4;
var MAX_DIFF_BRIEF_BYTES = 16 * 1024;
var COMPACTION_PRESSURE_TOKENS = 12e4;
var SAFE_GIT_SHA_RE = /^[0-9a-f]{40,64}$/i;
var REASONING_MODEL_RE = /(?:reasoner|r1|thinking|opus|o1|o3|pro|max)/i;

// src/modules/orchestrator/helpers.ts
function trimToBalancedTurnBoundary(events, maxCount) {
  const limit = Math.min(events.length, maxCount ?? events.length);
  let inTurn = false;
  let lastBalanced = 0;
  for (let i = 0; i < limit; i++) {
    const ev = events[i];
    if (ev.type === "turn/start") inTurn = true;
    else if (ev.type === "turn/end") {
      inTurn = false;
      lastBalanced = i + 1;
    } else if (!inTurn) lastBalanced = i + 1;
  }
  return events.slice(0, lastBalanced);
}
async function listAvailableModels(ctx) {
  const providers = ctx.llm.listProviders();
  const entries = [];
  for (const p of providers) {
    let models;
    try {
      models = await ctx.llm.listModels(p.id);
    } catch {
      continue;
    }
    for (const m of models) {
      let reasoningEfforts;
      let contextWindow;
      try {
        const info = await ctx.llm.resolveModelInfo(p.id, m.id);
        if (info.reasoning?.efforts.length) reasoningEfforts = info.reasoning.efforts.map((e) => String(e.id));
        if (info.context?.contextWindow !== void 0) contextWindow = info.context.contextWindow;
      } catch {
      }
      entries.push({
        provider: p.id,
        model: m.id,
        name: m.name,
        ...reasoningEfforts !== void 0 ? { reasoningEfforts } : {},
        ...contextWindow !== void 0 ? { contextWindow } : {}
      });
    }
  }
  return entries;
}
function toModelSelection(route) {
  return {
    provider: route.provider,
    model: route.model,
    ...route.reasoningEffort !== void 0 && route.reasoningEffort.length > 0 ? { reasoningEffort: brandString6(route.reasoningEffort) } : {}
  };
}
function fromModelSelection(sel) {
  return {
    provider: sel.provider,
    model: sel.model,
    ...sel.reasoningEffort !== void 0 ? { reasoningEffort: String(sel.reasoningEffort) } : {}
  };
}
function routesEqual(a, b) {
  if (a === void 0 || b === void 0) return false;
  return a.provider === b.provider && a.model === b.model;
}
function isFailoverEligibleFailure(failure) {
  if (failure.status === 429 || failure.status === 502 || failure.status === 503 || failure.status === 529) {
    return true;
  }
  const code = failure.code.toUpperCase();
  return code === "RATE_LIMIT" || code === "QUOTA_EXCEEDED" || code === "QUOTA" || code === "OVERLOADED" || code === "SERVICE_UNAVAILABLE" || code === "BAD_GATEWAY" || code === "GATEWAY_TIMEOUT" || code.includes("QUOTA") || code.includes("OVERLOAD") || code.includes("429");
}
function parseModelSpec(spec, fallbackProvider, defaultEffort) {
  const trimmed = spec.trim();
  const slash = trimmed.indexOf("/");
  if (slash > 0 && slash < trimmed.length - 1) {
    return {
      provider: trimmed.slice(0, slash),
      model: trimmed.slice(slash + 1),
      ...defaultEffort ? { reasoningEffort: defaultEffort } : {}
    };
  }
  return {
    provider: fallbackProvider,
    model: trimmed,
    ...defaultEffort ? { reasoningEffort: defaultEffort } : {}
  };
}
function supportsToolCalling(info) {
  if (typeof info !== "object" || info === null) return true;
  if ("toolCalling" in info && info.toolCalling === false) return false;
  if ("supportsTools" in info && info.supportsTools === false) return false;
  if ("tools" in info && info.tools === false) return false;
  if ("capabilities" in info && typeof info.capabilities === "object" && info.capabilities !== null) {
    const caps = info.capabilities;
    if ("toolCalling" in caps && caps.toolCalling === false) return false;
    if ("tools" in caps && caps.tools === false) return false;
  }
  return true;
}
function extractToolTargetSummary(rawArgs) {
  if (rawArgs === void 0 || rawArgs === null) return "";
  let parsed = rawArgs;
  if (typeof rawArgs === "string") {
    if (!rawArgs) return "";
    try {
      parsed = JSON.parse(rawArgs);
    } catch {
      return rawArgs.slice(0, 120);
    }
  }
  if (typeof parsed === "string") return parsed.slice(0, 120);
  if (typeof parsed !== "object" || parsed === null) return "";
  const obj = parsed;
  for (const key of ["command", "CommandLine", "cmd", "path", "Path", "file_path", "filePath", "pattern", "query", "action", "name", "url", "text"]) {
    const val = obj[key];
    if (typeof val === "string" && val.trim().length > 0) return val.trim().slice(0, 160);
  }
  return "";
}
async function buildReadOnlyDiffBrief(sourceMember, explicitSummary, wslDistro) {
  const parts = [
    `[独立只读 Diff 复核上下文 · 来源 @${sourceMember.name}]`,
    "你是干净会话的独立复核者（未继承原作者第一人称历史），请以对抗视角独立审查变更是否存在缺陷、边界漏洞、安全隐患或违背契约之处。"
  ];
  if (sourceMember.ownedPaths && sourceMember.ownedPaths.length > 0) {
    parts.push(`职责路径契约：${sourceMember.ownedPaths.join(", ")}`);
  }
  if (explicitSummary !== void 0 && explicitSummary.trim().length > 0) {
    parts.push(explicitSummary.trim().slice(0, MAX_DIFF_BRIEF_BYTES));
    return parts.join("\n\n");
  }
  if (sourceMember.workspacePath.length > 0) {
    const wslTarget = sourceMember.agentEnv === "wsl" && process.platform === "win32" ? { distro: wslDistro, workspacePath: sourceMember.workspacePath } : void 0;
    const statusRes = await execGitText(sourceMember.workspacePath, ["status", "--short"], wslTarget);
    const diffArgs = sourceMember.baseSha && SAFE_GIT_SHA_RE.test(sourceMember.baseSha) ? ["diff", sourceMember.baseSha] : ["diff"];
    const diffRes = await execGitText(sourceMember.workspacePath, diffArgs, wslTarget);
    if (statusRes.code === 0 && statusRes.stdout.trim().length > 0) {
      parts.push(`变更文件列表：
\`\`\`
${statusRes.stdout.trim().slice(0, 4096)}
\`\`\``);
    }
    if (diffRes.code === 0 && diffRes.stdout.trim().length > 0) {
      const capped = diffRes.stdout.length > MAX_DIFF_BRIEF_BYTES ? `${diffRes.stdout.slice(0, MAX_DIFF_BRIEF_BYTES)}
…（diff 已截断，如需全文请自行只读检查工作树 ${sourceMember.workspacePath}）` : diffRes.stdout;
      parts.push(`Git Diff：
\`\`\`diff
${capped}
\`\`\``);
    }
  }
  return parts.join("\n\n");
}
function resolveCrossEnvPaths(params) {
  const sourceIsWsl = params.source.agentEnv === "wsl";
  const distro = safeWslDistro(params.wslDistro);
  let targetHostPath = params.explicitWorkspacePath?.trim() || params.source.workspacePath;
  if (!params.explicitWorkspacePath?.trim() && sourceIsWsl && !params.targetIsWsl && process.platform === "win32") {
    const cleaned = params.source.workspacePath.trim().replace(/\\/g, "/");
    if (distro === DEFAULT_WSL_DISTRO || /^\/mnt\/[a-zA-Z](?:\/|$)/.test(cleaned)) {
      targetHostPath = wslPathToWindowsPath(params.source.workspacePath);
    } else if (cleaned.startsWith("/")) {
      targetHostPath = `\\\\wsl.localhost\\${distro}${cleaned.replace(/\//g, "\\")}`;
    }
  }
  const targetWslPath = params.targetIsWsl ? params.explicitWslWorkspacePath?.trim() || (sourceIsWsl ? params.source.workspacePath : process.platform === "win32" ? windowsPathToWslPath(params.source.workspacePath) : params.source.workspacePath) : void 0;
  return { targetHostPath, targetWslPath };
}
function detectNotebookRecall(rootAgent) {
  try {
    const toolsSvc = rootAgent.ctx.get("tools");
    return toolsSvc?.list?.().some((t) => t.name === "notebook_recall") ?? false;
  } catch {
    return false;
  }
}
function applyDelegatedSandboxAndApproval(ctx, telemetry, rootAgent, workerAgent, member) {
  const sandboxPolicy = ctx.get("sandboxPolicy");
  if (sandboxPolicy !== void 0) {
    let targetMode = "workspace-write";
    if (member.role === "verifier" || member.role === "critic") targetMode = "read-only";
    else {
      try {
        if (sandboxPolicy.overrideOf(rootAgent.session) === "read-only") targetMode = "read-only";
      } catch {
      }
    }
    try {
      workerAgent.session.append("sandbox/mode", { mode: targetMode, source: "delegation" });
    } catch {
    }
  }
  const approval = ctx.get("approval");
  if (approval !== void 0) {
    const isHeadless = ctx.get("appExit") !== void 0 && ctx.get("webServer") === void 0;
    let rootPolicy;
    try {
      rootPolicy = approval.overrideOf(rootAgent.session);
    } catch {
      rootPolicy = void 0;
    }
    const targetPolicy = !isHeadless && telemetry !== void 0 && rootPolicy !== "never" ? "ask" : "never";
    try {
      workerAgent.session.append("approval/policy", { policy: targetPolicy, source: "delegation" });
    } catch {
    }
  }
}

// src/modules/orchestrator/failover.ts
async function resolveModelForRoleWithMeta(oc, rootAgent, role, tier, explicitModel) {
  const cfg = oc.getConfig();
  const router = oc.getRouter();
  const preset = router?.getActivePreset();
  const effectiveWorkerModel = preset?.workerModel ?? cfg.workerModel;
  const effectiveWorkerProvider = preset?.workerProvider ?? cfg.workerProvider;
  const effectiveWorkerEffort = preset?.workerReasoningEffort ?? cfg.workerReasoningEffort;
  const effectiveBoostModel = preset?.boostModel ?? cfg.boostModel;
  const effectiveBoostProvider = preset?.boostProvider ?? cfg.boostProvider;
  const effectiveBoostEffort = preset?.boostReasoningEffort ?? cfg.boostReasoningEffort;
  const baseline = oc.getRootBaselineRoute(rootAgent);
  const wantsBoost = tier === "boost" || role === "verifier" || role === "critic";
  let workerBaseline = baseline;
  if (effectiveWorkerModel !== void 0 && effectiveWorkerModel.trim().length > 0) {
    const workerCandidate = parseModelSpec(
      effectiveWorkerModel,
      effectiveWorkerProvider ?? baseline.provider,
      effectiveWorkerEffort
    );
    if (oc.isProviderRegistered(workerCandidate.provider) && (router === void 0 || router.isAllowedByAllowlist(workerCandidate.provider, workerCandidate.model))) {
      workerBaseline = workerCandidate;
    }
  }
  if (explicitModel !== void 0 && explicitModel.trim().length > 0) {
    const route = parseModelSpec(
      explicitModel,
      baseline.provider,
      wantsBoost ? effectiveBoostEffort : effectiveWorkerEffort ?? baseline.reasoningEffort
    );
    const distinct = !routesEqual(route, workerBaseline) || route.reasoningEffort !== void 0 && route.reasoningEffort !== workerBaseline.reasoningEffort;
    return { route, boostEffective: wantsBoost ? distinct : false, routingTier: wantsBoost ? "boost" : "worker" };
  }
  if (!wantsBoost) {
    return { route: workerBaseline, boostEffective: false, routingTier: "worker" };
  }
  if (effectiveBoostModel !== void 0 && effectiveBoostModel.trim().length > 0) {
    const candidate = parseModelSpec(
      effectiveBoostModel,
      effectiveBoostProvider ?? baseline.provider,
      effectiveBoostEffort
    );
    if (oc.isProviderRegistered(candidate.provider) && (router === void 0 || router.isAllowedByAllowlist(candidate.provider, candidate.model))) {
      const distinct = !routesEqual(candidate, workerBaseline) || candidate.reasoningEffort !== void 0 && candidate.reasoningEffort !== workerBaseline.reasoningEffort;
      return { route: candidate, boostEffective: distinct, routingTier: "boost" };
    }
  }
  if (effectiveBoostEffort !== void 0 && effectiveBoostEffort.length > 0) {
    const candidate = { ...baseline, reasoningEffort: effectiveBoostEffort };
    const effective = effectiveBoostEffort !== workerBaseline.reasoningEffort || !routesEqual(baseline, workerBaseline);
    return { route: candidate, boostEffective: effective, routingTier: "boost" };
  }
  try {
    const info = await oc.ctx.llm.resolveModelInfo(baseline.provider, baseline.model);
    const efforts = info.reasoning?.efforts;
    if (efforts !== void 0 && efforts.length > 0) {
      const highest = String(efforts[efforts.length - 1].id);
      if (highest !== baseline.reasoningEffort) {
        return { route: { ...baseline, reasoningEffort: highest }, boostEffective: true, routingTier: "boost" };
      }
    }
  } catch {
  }
  try {
    const models = await oc.ctx.llm.listModels(baseline.provider);
    const stronger = models.find((m) => m.id !== baseline.model && REASONING_MODEL_RE.test(`${m.id} ${m.name}`));
    if (stronger !== void 0) {
      return { route: { provider: baseline.provider, model: stronger.id }, boostEffective: true, routingTier: "boost" };
    }
  } catch {
  }
  return { route: baseline, boostEffective: !routesEqual(baseline, workerBaseline), routingTier: "boost" };
}
async function selectFailoverRoute(oc, rootAgent, role, failed, minContextTokens = 0) {
  const now = Date.now();
  const cfg = oc.getConfig();
  const router = oc.getRouter();
  const baseline = oc.getRootBaselineRoute(rootAgent);
  const checked = /* @__PURE__ */ new Set();
  const isEligible = async (candidate) => {
    const k = routeKeyOf(candidate.provider, candidate.model);
    if (checked.has(k)) return false;
    checked.add(k);
    if (candidate.provider === failed.provider && candidate.model === failed.model) return false;
    const until = oc.cooldowns.get(k);
    if (until !== void 0 && until > now) return false;
    if (!oc.isProviderRegistered(candidate.provider)) return false;
    if (router !== void 0 && !router.canAttemptRoute(candidate.provider, candidate.model, now)) return false;
    try {
      const info = await oc.ctx.llm.resolveModelInfo(candidate.provider, candidate.model);
      if (!supportsToolCalling(info)) return false;
      if (minContextTokens > 0 && info.context?.contextWindow !== void 0 && info.context.contextWindow < minContextTokens) {
        return false;
      }
    } catch {
    }
    return true;
  };
  const presetChain = router?.getActivePreset()?.fallbackChain;
  const activeFallbackChain = presetChain !== void 0 && presetChain.length > 0 ? presetChain : cfg.fallbackChain;
  if (activeFallbackChain !== void 0 && activeFallbackChain.length > 0) {
    for (const spec of activeFallbackChain) {
      if (!spec.trim()) continue;
      const candidate = parseModelSpec(spec, baseline.provider);
      if (await isEligible(candidate)) return candidate;
    }
  }
  if (await isEligible(baseline)) return baseline;
  const boostCandidate = (await resolveModelForRoleWithMeta(oc, rootAgent, role, "boost")).route;
  if (await isEligible(boostCandidate)) return boostCandidate;
  const catalog = await listAvailableModels(oc.ctx);
  for (const entry of catalog) {
    const candidate = { provider: entry.provider, model: entry.model };
    if (await isEligible(candidate)) return candidate;
  }
  return void 0;
}
async function switchWorkerModelImpl(oc, rootAgent, memberName, target) {
  const name2 = memberName.toLowerCase();
  if (name2 === "coordinator" || name2 === String(rootAgent.id).toLowerCase()) {
    throw new Error("dsh-swarm: 禁止切换根协调者模型（以保护 LLMnotBook 的主代理模型路由授权）；仅可切换 worker/verifier/critic 成员模型。");
  }
  const state = oc.store.getState(rootAgent.session);
  if (state === null) throw new Error("dsh-swarm: no active handoff state");
  const member = state.members.find((m) => m.name === name2);
  if (member === void 0 || member.role === "coordinator") {
    throw new Error(`dsh-swarm: unknown worker "${memberName}"`);
  }
  if (member.state === "killed") {
    throw new Error(`dsh-swarm: cannot switch model of permanently killed member "${name2}"`);
  }
  const nextTier = target.tier ?? member.tier;
  let nextRoute;
  let boostEffective = member.boostEffective ?? false;
  if (target.model !== void 0 && target.model.trim().length > 0) {
    const baseProvider = target.provider ?? member.model?.provider ?? oc.getRootBaselineRoute(rootAgent).provider;
    nextRoute = parseModelSpec(target.model, baseProvider, target.reasoningEffort);
    boostEffective = nextTier === "boost" ? !routesEqual(nextRoute, member.model) || nextRoute.reasoningEffort !== member.model?.reasoningEffort : false;
  } else if (target.tier !== void 0) {
    const resolved = await resolveModelForRoleWithMeta(oc, rootAgent, member.role, nextTier);
    nextRoute = target.reasoningEffort !== void 0 ? { ...resolved.route, reasoningEffort: target.reasoningEffort } : resolved.route;
    boostEffective = nextTier === "boost" ? resolved.boostEffective : false;
  } else if (target.reasoningEffort !== void 0 && member.model !== void 0) {
    nextRoute = { ...member.model, reasoningEffort: target.reasoningEffort };
    boostEffective = nextTier === "boost" && target.reasoningEffort !== member.model.reasoningEffort;
  } else {
    throw new Error("dsh-swarm: switchWorkerModel requires tier, model, or reasoningEffort");
  }
  const router = oc.getRouter();
  if (router !== void 0 && !router.isAllowedByAllowlist(nextRoute.provider, nextRoute.model)) {
    throw new Error(`dsh-swarm: route "${nextRoute.provider}/${nextRoute.model}" is blocked by modelAllowlist`);
  }
  const liveAgent = oc.getLiveWorker(rootAgent.id, name2);
  if (liveAgent !== void 0) liveAgent.model.select(toModelSelection(nextRoute));
  const now = Date.now();
  const stickyRouteKey = target.pinSticky !== false ? routeKeyOf(nextRoute.provider, nextRoute.model) : void 0;
  const { stickyRouteKey: _prevSticky, ...memberWithoutSticky } = member;
  const updated = {
    ...memberWithoutSticky,
    tier: nextTier,
    model: nextRoute,
    routeProvider: nextRoute.provider,
    routeModel: nextRoute.model,
    ...stickyRouteKey !== void 0 ? { stickyRouteKey } : {},
    boostEffective,
    updatedAt: now
  };
  const incrementBoost = nextTier === "boost" && member.tier !== "boost" ? 1 : 0;
  oc.store.patchMember(
    rootAgent.session,
    state.handoffId,
    name2,
    {
      tier: nextTier,
      model: nextRoute,
      routeProvider: nextRoute.provider,
      routeModel: nextRoute.model,
      stickyRouteKey: stickyRouteKey ?? "",
      boostEffective
    },
    incrementBoost > 0 ? { boostEscalations: incrementBoost } : void 0,
    now
  );
  return { member: updated, model: nextRoute, boostEffective };
}
async function switchMemberModelImpl(oc, rootAgent, memberName, target) {
  const name2 = memberName.toLowerCase();
  const prev = oc.store.getState(rootAgent.session)?.members.find((m) => m.name === name2)?.model;
  try {
    const res = await switchWorkerModelImpl(oc, rootAgent, name2, target);
    const stickyRouteKey = target.pinSticky === false ? void 0 : routeKeyOf(res.model.provider, res.model.model);
    return {
      ok: true,
      workerName: name2,
      member: res.member,
      model: res.model,
      ...prev !== void 0 ? { previousModel: prev } : {},
      ...stickyRouteKey !== void 0 ? { stickyRouteKey } : {}
    };
  } catch (err) {
    return { ok: false, workerName: name2, error: err instanceof Error ? err.message : String(err) };
  }
}
async function recordFailureAndEscalateImpl(oc, rootAgent, memberName, options) {
  const name2 = memberName.toLowerCase();
  const key = oc.keyOf(rootAgent.id, name2);
  let attempts = (oc.memberFailureCounts.get(key) ?? 0) + 1;
  oc.memberFailureCounts.set(key, attempts);
  if (options?.taskId !== void 0) {
    const taskResult = oc.store.recordTaskFailure(rootAgent.session, options.taskId);
    if (taskResult.task !== void 0) {
      attempts = Math.max(attempts, taskResult.task.attempts);
      oc.memberFailureCounts.set(key, attempts);
    }
  }
  const shouldBoost = options?.forceBoost === true || attempts >= AUTO_BOOST_FAILURE_THRESHOLD;
  if (!shouldBoost || name2 === "coordinator") return { attempts, shouldBoost, escalated: false };
  const state = oc.store.getState(rootAgent.session);
  const member = state?.members.find((m) => m.name === name2);
  if (member === void 0 || member.role === "coordinator" || member.state === "killed") {
    return { attempts, shouldBoost, escalated: false };
  }
  if (member.tier === "boost" && options?.forceBoost !== true) {
    return { attempts, shouldBoost: true, escalated: false, member, model: member.model, boostEffective: member.boostEffective };
  }
  const switched = await switchWorkerModelImpl(oc, rootAgent, name2, { tier: "boost" });
  return {
    attempts,
    shouldBoost: true,
    escalated: true,
    member: switched.member,
    model: switched.model,
    boostEffective: switched.boostEffective
  };
}

// src/modules/orchestrator/hooks.ts
function findSwarmMemberForWorkerSession(oc, workerSessionId) {
  if (!oc.store.isReady()) return void 0;
  for (const rootAgent of oc.trackedRoots.values()) {
    let state;
    try {
      state = oc.store.getState(rootAgent.session);
    } catch {
      continue;
    }
    if (state === null) continue;
    const member = state.members.find((m) => m.sessionId === workerSessionId);
    if (member !== void 0) return { rootAgent, handoffId: state.handoffId, member };
  }
  return void 0;
}
function attachKilledTombstoneGuard(oc, agentCtx, rootSessionId, memberName) {
  agentCtx.tools.restrict({ deny: [...COMPETING_WORKER_DENY_TOOLS, ...READONLY_ROLE_DENY_TOOLS] });
  agentCtx.tools.guard?.(() => "dsh-swarm: member was permanently killed and cannot execute tools");
  oc.gateway.on("agent/pre-step", async () => ({ kind: "reject" }), {
    target: agentCtx,
    phase: "guard",
    scope: workerScopeId(rootSessionId, `${memberName}:tombstone`),
    label: `orchestrator:killed-tombstone:${memberName}`
  });
}
function installExternalResumeGuardImpl(oc) {
  const scope = moduleScopeId("orchestrator");
  const disposeCreated = oc.gateway.on("agent/created", async ({ agent, source }) => {
    if (source !== "resume") return void 0;
    if (agent.session.header.origin !== "side") return void 0;
    if (oc.selfResumingSessionIds.has(agent.id)) return void 0;
    if (oc.liveBySessionId.has(agent.id)) return void 0;
    const match = findSwarmMemberForWorkerSession(oc, agent.id);
    if (match === void 0) return void 0;
    const { rootAgent, handoffId, member } = match;
    if (member.state === "killed") {
      attachKilledTombstoneGuard(oc, agent.ctx, rootAgent.id, member.name);
      oc.externalResumed.set(agent.id, {
        rootSessionId: rootAgent.id,
        handoffId,
        memberName: member.name,
        role: member.role,
        agent,
        killed: true,
        failoverCount: 0,
        pendingFailoverContinue: null,
        wasRunning: false
      });
      return void 0;
    }
    oc.externalResumed.set(agent.id, {
      rootSessionId: rootAgent.id,
      handoffId,
      memberName: member.name,
      role: member.role,
      agent,
      killed: false,
      failoverCount: 0,
      pendingFailoverContinue: null,
      wasRunning: false
    });
    await oc.configureWorkerScope(agent.ctx, agent, { rootAgent, handoffId, member, isResume: true });
    return void 0;
  }, { phase: "guard", scope, label: "orchestrator:external-resume-guard" });
  const disposeDisposed = oc.gateway.on("agent/disposed", ({ agent }) => {
    const ext = oc.externalResumed.get(agent.id);
    oc.externalResumed.delete(agent.id);
    oc.sessionUsageTargets.delete(agent.id);
    if (ext !== void 0) {
      oc.gateway.disposeScope(workerScopeId(ext.rootSessionId, ext.memberName));
      if (ext.killed) {
        oc.gateway.disposeScope(workerScopeId(ext.rootSessionId, `${ext.memberName}:tombstone`));
      }
    }
  }, { phase: "telemetry", scope, label: "orchestrator:external-disposed-cleanup" });
  return () => {
    disposeCreated();
    disposeDisposed();
  };
}
function installSessionUsageListenerImpl(oc) {
  return oc.gateway.on("session/event", (session, event) => {
    const telemetry = oc.getTelemetry();
    if (telemetry === void 0 || event.type !== "assistant/message") return;
    const target = oc.sessionUsageTargets.get(session.id);
    if (target === void 0 || event.data.usage === void 0) return;
    const usage = event.data.usage;
    const route = target.getRoute();
    const tariff = route?.provider && route.model ? resolveRouteTariff(route.provider, route.model, oc.getConfig().providerPricing) : void 0;
    const res = telemetry.recordTokenUsage(
      target.rootSessionId,
      target.memberName,
      usage,
      target.getTier(),
      route ? { ...route, ...tariff !== void 0 ? { tariff } : {} } : void 0
    );
    if (route?.provider && route.model) {
      const uncachedInput = Math.max(0, Math.trunc((usage.inputTokens ?? 0) + (usage.cacheWriteTokens ?? 0)));
      const cachedInput = Math.max(0, Math.trunc(usage.cacheReadTokens ?? 0));
      const output = Math.max(0, Math.trunc(usage.outputTokens ?? 0));
      const reasoning = Math.max(0, Math.trunc(usage.reasoningTokens ?? 0));
      const costUsd = tariff !== void 0 ? (uncachedInput * tariff.inputPerMillionUsd + cachedInput * tariff.cachedInputPerMillionUsd + output * tariff.outputPerMillionUsd + reasoning * (tariff.reasoningPerMillionUsd ?? 0)) / 1e6 : 0;
      oc.getRouter()?.recordLedgerUsage({
        routeKey: routeKeyOf(route.provider, route.model),
        provider: route.provider,
        model: route.model,
        requests: 1,
        inputTokens: uncachedInput,
        cachedInputTokens: cachedInput,
        outputTokens: output,
        reasoningTokens: reasoning,
        estimatedCostUsd: costUsd,
        ...route.agentRuntime ? { agentRuntime: route.agentRuntime } : {}
      });
    }
    if (res.budgetWarningDue || res.budgetExceeded) {
      const kind = res.budgetExceeded ? "exceeded" : "warn";
      queueMicrotask(() => {
        if (oc.isDisposed()) return;
        void oc.hooks.onBudgetAlert?.(target.rootAgent, kind, res.budgetPct);
      });
    }
  }, { phase: "telemetry", scope: moduleScopeId("orchestrator"), label: "orchestrator:session-usage" });
}
function installTelemetryListenersImpl(oc, agentCtx, targetSessionId, rootSessionId, memberName, getTier, rootAgent, ensureSessionUsage) {
  const telemetry = oc.getTelemetry();
  if (telemetry === void 0) return () => {
  };
  ensureSessionUsage();
  oc.sessionUsageTargets.set(targetSessionId, {
    rootSessionId,
    memberName,
    getTier,
    rootAgent,
    getRoute: () => {
      const liveAgent = targetSessionId === rootSessionId ? rootAgent : oc.getLiveWorker(rootSessionId, memberName);
      const sel = liveAgent?.model.current();
      return sel !== void 0 ? { provider: sel.provider, model: sel.model, agentRuntime: "dsh" } : void 0;
    }
  });
  const scope = targetSessionId === rootSessionId ? sessionScopeId(rootSessionId) : workerScopeId(rootSessionId, memberName);
  const disposers = [
    oc.gateway.on("agent/pre-step", async ({ agent, step }, next) => {
      const cfg = oc.getConfig();
      const res = telemetry.recordPreStep(rootSessionId, memberName, {
        step,
        softHeartbeatSteps: cfg.workerSoftHeartbeatSteps,
        maxWorkerSteps: cfg.maxWorkerSteps
      });
      if (memberName !== "coordinator" && res.softHeartbeatDue) {
        try {
          const st = oc.store.isReady() ? oc.store.getState(rootAgent.session) : null;
          if (st !== null) {
            agent.inject(createSwarmDispatchMessage({
              handoffId: st.handoffId,
              reason: "step-heartbeat",
              text: `[步数心跳提醒] 本轮已执行 ${res.step} 步，请尽快收敛、在公共板汇报进度并调用 swarm_wait。`
            }));
          }
        } catch {
        }
      }
      return next();
    }, { target: agentCtx, phase: "telemetry", scope, label: `orchestrator:pre-step:${memberName}` }),
    oc.gateway.on("agent/assistant-stream", ({ frame }) => {
      if (frame.type === "chunk") {
        telemetry.recordStreamActivity(rootSessionId, memberName, frame.chunk.type === "reasoning-delta" ? "thinking" : "streaming");
      }
    }, { target: agentCtx, phase: "telemetry", scope, label: `orchestrator:stream:${memberName}` }),
    oc.gateway.on("tools/execute", async (exec, next) => {
      telemetry.recordToolStart(rootSessionId, memberName, exec.name, extractToolTargetSummary(exec.arguments));
      return next();
    }, { target: agentCtx, phase: "telemetry", scope, label: `orchestrator:tool-start:${memberName}` }),
    oc.gateway.on("tools/result", (exec, result) => {
      const target = extractToolTargetSummary(exec.arguments);
      telemetry.recordToolEnd(rootSessionId, memberName, exec.name, !result.isError, {
        commandSignature: `${exec.name}:${target}`
      });
    }, { target: agentCtx, phase: "telemetry", scope, label: `orchestrator:tool-result:${memberName}` })
  ];
  return () => {
    oc.sessionUsageTargets.delete(targetSessionId);
    for (const d of disposers.reverse()) {
      try {
        d();
      } catch {
      }
    }
  };
}
function installCoordinatorGuardsImpl(oc, rootAgent, ensureSessionUsage, options) {
  const disposers = [];
  oc.registerRoot(rootAgent);
  disposers.push(installTelemetryListenersImpl(
    oc,
    rootAgent.ctx,
    rootAgent.id,
    rootAgent.id,
    "coordinator",
    () => "default",
    rootAgent,
    ensureSessionUsage
  ));
  const hasNotebookRecall = options?.hasNotebookRecall ?? detectNotebookRecall(rootAgent);
  if (!hasNotebookRecall) {
    const scope = sessionScopeId(rootAgent.id);
    let coordFailoverCount = 0;
    let pendingCoordContinue = null;
    let coordFailoverInFlight = false;
    let coordDisposed = false;
    const scheduleCoordContinue = (text) => {
      queueMicrotask(() => {
        if (coordDisposed || oc.isDisposed() || !oc.store.isReady()) return;
        const latest = oc.store.getState(rootAgent.session);
        if (latest === null || latest.status !== "active") return;
        try {
          rootAgent.followup(createSwarmDispatchMessage({ handoffId: latest.handoffId, reason: "failover-continue", text }));
        } catch {
        }
      });
    };
    disposers.push(() => {
      coordDisposed = true;
      pendingCoordContinue = null;
    });
    disposers.push(oc.gateway.on("agent/request-error", async ({ agent, provider, failure }, next) => {
      if (!isFailoverEligibleFailure(failure) || coordFailoverCount >= MAX_FAILOVERS_PER_TURN) return next();
      const currentSel = agent.model.current();
      if (currentSel === void 0) return next();
      const currentRoute = fromModelSelection(currentSel);
      oc.cooldowns.set(routeKeyOf(provider, currentRoute.model), Date.now() + (failure.providerRetryAfterMs ?? DEFAULT_COOLDOWN_MS));
      let fallback;
      coordFailoverInFlight = true;
      try {
        fallback = await selectFailoverRoute(oc, rootAgent, "worker", currentRoute);
      } finally {
        coordFailoverInFlight = false;
      }
      if (coordDisposed || oc.isDisposed() || fallback === void 0) return next();
      coordFailoverCount += 1;
      agent.model.select(toModelSelection(fallback));
      const continueText = `[系统故障转移] 协调者模型 ${currentRoute.provider}/${currentRoute.model} 触发 ${failure.code}${failure.status ? `(${failure.status})` : ""}，已切换至 ${fallback.provider}/${fallback.model}，请继续推进当前协作。`;
      pendingCoordContinue = continueText;
      queueMicrotask(() => {
        if (coordDisposed || oc.isDisposed() || !oc.store.isReady()) return;
        try {
          const st = oc.store.getState(rootAgent.session);
          if (st !== null) oc.store.syncMetrics(rootAgent.session, st.handoffId, { metricsDelta: { failovers: 1 } });
          oc.hooks.onFailover?.(rootAgent.id, "coordinator", currentRoute, fallback);
        } catch {
        }
      });
      if (agent.status === "idle") {
        pendingCoordContinue = null;
        scheduleCoordContinue(continueText);
      }
      return void 0;
    }, { target: rootAgent.ctx, phase: "guard", scope, label: "orchestrator:coord-failover" }));
    disposers.push(oc.gateway.on("agent/status", ({ status }) => {
      if (status !== "idle") return;
      if (pendingCoordContinue !== null) {
        const text = pendingCoordContinue;
        pendingCoordContinue = null;
        scheduleCoordContinue(text);
        return;
      }
      if (!coordFailoverInFlight) coordFailoverCount = 0;
    }, { target: rootAgent.ctx, phase: "bridge", scope, label: "orchestrator:coord-status" }));
  }
  return () => {
    for (const d of disposers.reverse()) {
      try {
        d();
      } catch {
      }
    }
  };
}
function resolveTrackedWorker(oc, agentId) {
  const managed = oc.liveBySessionId.get(agentId);
  if (managed !== void 0 && managed.disposing === null) {
    return {
      managed,
      ext: void 0,
      rootSessionId: managed.rootSessionId,
      handoffId: managed.handoffId,
      name: managed.name,
      role: managed.role,
      getFailoverCount: () => managed.failoverCount,
      setFailoverCount: (v) => {
        managed.failoverCount = v;
      },
      getPendingContinue: () => managed.pendingFailoverContinue,
      setPendingContinue: (v) => {
        managed.pendingFailoverContinue = v;
      },
      getWasRunning: () => managed.wasRunning,
      setWasRunning: (v) => {
        managed.wasRunning = v;
      },
      isClosed: () => managed.disposing !== null
    };
  }
  const ext = oc.externalResumed.get(agentId);
  if (ext !== void 0 && !ext.killed) {
    return {
      managed: void 0,
      ext,
      rootSessionId: ext.rootSessionId,
      handoffId: ext.handoffId,
      name: ext.memberName,
      role: ext.role,
      getFailoverCount: () => ext.failoverCount,
      setFailoverCount: (v) => {
        ext.failoverCount = v;
      },
      getPendingContinue: () => ext.pendingFailoverContinue,
      setPendingContinue: (v) => {
        ext.pendingFailoverContinue = v;
      },
      getWasRunning: () => ext.wasRunning,
      setWasRunning: (v) => {
        ext.wasRunning = v;
      },
      isClosed: () => ext.killed
    };
  }
  return void 0;
}

// src/modules/orchestrator/dispatch.ts
var ROLE_LABEL_ZH = {
  worker: "执行者",
  verifier: "验证者",
  critic: "评审者"
};
function clearIdleTimer(entry) {
  if (entry.idleTimer !== null) {
    clearTimeout(entry.idleTimer);
    entry.idleTimer = null;
  }
}
function claimSlot(oc, entry) {
  if (!entry.holdsSlot) {
    entry.holdsSlot = true;
    oc.setActiveRunning(oc.getActiveRunning() + 1);
  }
}
function releaseSlot(oc, entry) {
  if (entry.holdsSlot) {
    entry.holdsSlot = false;
    oc.setActiveRunning(Math.max(0, oc.getActiveRunning() - 1));
  }
}
function armIdleEviction(oc, entry, settle) {
  clearIdleTimer(entry);
  const ms = oc.getConfig().idleEvictMs;
  if (!Number.isFinite(ms) || ms <= 0) return;
  entry.idleTimer = setTimeout(() => {
    entry.idleTimer = null;
    if (entry.disposing !== null || entry.handle.agent.status !== "idle") return;
    void settle(entry.rootSessionId, entry.name, "stopped");
  }, ms);
  entry.idleTimer.unref?.();
}
function maybeCompactIdleWorker(oc, entry) {
  const compaction = oc.ctx.get("compaction");
  const telemetry = oc.getTelemetry();
  if (compaction === void 0 || telemetry === void 0) return;
  const usage = telemetry.getWorkerTokens(entry.rootSessionId, entry.name);
  if (usage === void 0 || usage.input + usage.cachedInput < COMPACTION_PRESSURE_TOKENS) return;
  const agent = entry.handle.agent;
  if (agent.status !== "idle" || entry.disposing !== null || oc.isDisposed()) return;
  const sel = agent.model.current();
  void compaction.compactIfNeeded(
    {
      session: agent.session,
      options: {
        ...sel?.provider !== void 0 ? { provider: sel.provider } : {},
        ...sel?.model !== void 0 ? { model: sel.model } : {}
      }
    },
    "pressure",
    AbortSignal.timeout(3e4)
  ).catch(() => {
  });
}
function getCurrentMemberTier(oc, rootAgent, memberName, fallbackTier) {
  if (!oc.store.isReady()) return fallbackTier;
  try {
    return oc.store.getState(rootAgent.session)?.members.find((m) => m.name === memberName.toLowerCase())?.tier ?? fallbackTier;
  } catch {
    return fallbackTier;
  }
}
async function configureWorkerScopeImpl(oc, agentCtx, workerAgent, info, cbs) {
  const { member, isResume } = info;
  const scope = workerScopeId(info.rootAgent.id, member.name);
  if (!isResume) {
    const label = ROLE_LABEL_ZH[member.role] ?? member.role;
    workerAgent.session.append("session/title", {
      title: `@${member.name} · ${label}`,
      messageSeqs: [],
      source: { kind: "user" }
    });
    applyDelegatedSandboxAndApproval(oc.ctx, oc.getTelemetry(), info.rootAgent, workerAgent, member);
  }
  const humanLoop = oc.getHumanLoop();
  if (humanLoop !== void 0) {
    humanLoop.approvals.attachWorkerApprovalHook({
      hooks: oc.gateway,
      ctx: oc.ctx,
      workerCtx: agentCtx,
      rootSessionId: info.rootAgent.id,
      memberName: member.name,
      scope,
      getConfig: oc.getConfig
    });
  } else if (oc.getTelemetry() !== void 0) {
    oc.gateway.on("approval/request", async (req, next) => {
      const telemetry = oc.getTelemetry();
      if (telemetry === void 0) return next();
      const isHeadless = oc.ctx.get("appExit") !== void 0 && oc.ctx.get("webServer") === void 0;
      const handle = telemetry.requestApproval(info.rootAgent.id, {
        member: member.name,
        toolName: req.toolName,
        summary: req.reason ?? `@${member.name} 请求执行 ${req.toolName}`,
        timeoutMs: oc.getConfig().approvalTimeoutMs,
        headless: isHeadless,
        signal: req.signal
      });
      return await handle.promise === "allow" ? "allowed-once" : "rejected";
    }, { target: agentCtx, phase: "guard", scope, label: `orchestrator:approval:${member.name}` });
  }
  installModelSelection(agentCtx);
  const denyTools = [...COMPETING_WORKER_DENY_TOOLS];
  if (member.role === "verifier" || member.role === "critic") denyTools.push(...READONLY_ROLE_DENY_TOOLS);
  agentCtx.tools.restrict({ deny: denyTools });
  installTelemetryListenersImpl(
    oc,
    agentCtx,
    workerAgent.id,
    info.rootAgent.id,
    member.name,
    () => getCurrentMemberTier(oc, info.rootAgent, member.name, member.tier),
    info.rootAgent,
    cbs.ensureSessionUsage
  );
  let workerFailoverInFlight = false;
  const scheduleContinue = (agent, tracked, text) => {
    queueMicrotask(() => {
      if (oc.isDisposed() || !oc.store.isReady() || tracked.isClosed()) {
        if (tracked.managed !== void 0) {
          releaseSlot(oc, tracked.managed);
          drainQueue(oc, cbs);
        }
        return;
      }
      const st = oc.store.getState(info.rootAgent.session);
      if (st === null || st.status !== "active") {
        if (tracked.managed !== void 0) {
          releaseSlot(oc, tracked.managed);
          drainQueue(oc, cbs);
        }
        return;
      }
      try {
        agent.followup(createSwarmDispatchMessage({ handoffId: tracked.handoffId, reason: "failover-continue", text }));
      } catch {
        if (agent.status !== "running" && tracked.managed !== void 0) {
          releaseSlot(oc, tracked.managed);
          drainQueue(oc, cbs);
        }
      }
    });
  };
  oc.gateway.on("agent/request-error", async ({ agent, provider, failure }, next) => {
    if (!isFailoverEligibleFailure(failure)) return next();
    const tracked = resolveTrackedWorker(oc, agent.id);
    if (tracked === void 0 || tracked.getFailoverCount() >= MAX_FAILOVERS_PER_TURN) return next();
    const currentSel = agent.model.current();
    const currentRoute = currentSel !== void 0 ? fromModelSelection(currentSel) : { provider, model: member.model?.model ?? "" };
    oc.cooldowns.set(routeKeyOf(provider, currentRoute.model), Date.now() + (failure.providerRetryAfterMs ?? DEFAULT_COOLDOWN_MS));
    let fallback;
    workerFailoverInFlight = true;
    try {
      fallback = await selectFailoverRoute(oc, info.rootAgent, tracked.role, currentRoute);
    } finally {
      workerFailoverInFlight = false;
    }
    if (oc.isDisposed() || tracked.isClosed() || fallback === void 0) {
      if (fallback === void 0 && !oc.isDisposed() && !tracked.isClosed() && agent.status === "idle") {
        tracked.setFailoverCount(0);
        if (tracked.managed !== void 0) {
          releaseSlot(oc, tracked.managed);
          armIdleEviction(oc, tracked.managed, cbs.settleAndDisposeWorker);
          maybeCompactIdleWorker(oc, tracked.managed);
        }
        oc.hooks.onWorkerIdle?.(tracked.rootSessionId, tracked.name, agent);
        if (tracked.managed !== void 0) drainQueue(oc, cbs);
      }
      return next();
    }
    tracked.setFailoverCount(tracked.getFailoverCount() + 1);
    agent.model.select(toModelSelection(fallback));
    const continueText = `[系统故障转移] 模型 ${currentRoute.provider}/${currentRoute.model} 触发限流/服务故障（${failure.code}${failure.status ? `/${failure.status}` : ""}），已切换至 ${fallback.provider}/${fallback.model}，请继续完成当前工作并在完成后汇报消息板。`;
    tracked.setPendingContinue({ text: continueText });
    queueMicrotask(() => {
      if (oc.isDisposed() || !oc.store.isReady() || tracked.isClosed()) return;
      try {
        const currentState = oc.store.getState(info.rootAgent.session);
        const existing = currentState?.members.find((m) => m.name === tracked.name);
        if (currentState !== null && existing !== void 0 && existing.state !== "killed") {
          oc.store.patchMember(
            info.rootAgent.session,
            currentState.handoffId,
            tracked.name,
            { model: fallback, routeProvider: fallback.provider, routeModel: fallback.model, stickyRouteKey: routeKeyOf(fallback.provider, fallback.model) },
            { failovers: 1 }
          );
        }
        oc.hooks.onFailover?.(info.rootAgent.id, tracked.name, currentRoute, fallback);
      } catch {
      }
    });
    if (agent.status === "idle") {
      tracked.setPendingContinue(null);
      scheduleContinue(agent, tracked, continueText);
    }
    return void 0;
  }, { target: agentCtx, phase: "guard", scope, label: `orchestrator:worker-failover:${member.name}` });
  oc.gateway.on("agent/status", ({ agent, status }) => {
    const tracked = resolveTrackedWorker(oc, agent.id);
    if (tracked === void 0) return;
    if (status === "running") {
      if (tracked.managed !== void 0) {
        clearIdleTimer(tracked.managed);
        claimSlot(oc, tracked.managed);
      }
      if (!tracked.getWasRunning()) {
        tracked.setWasRunning(true);
        oc.getTelemetry()?.recordTurnStart(tracked.rootSessionId, tracked.name);
      }
      return;
    }
    tracked.setWasRunning(false);
    const pendingContinue = tracked.getPendingContinue();
    if (pendingContinue !== null) {
      tracked.setPendingContinue(null);
      scheduleContinue(agent, tracked, pendingContinue.text);
      return;
    }
    if (workerFailoverInFlight) return;
    tracked.setFailoverCount(0);
    if (tracked.managed !== void 0) {
      releaseSlot(oc, tracked.managed);
      armIdleEviction(oc, tracked.managed, cbs.settleAndDisposeWorker);
      maybeCompactIdleWorker(oc, tracked.managed);
    }
    oc.hooks.onWorkerIdle?.(tracked.rootSessionId, tracked.name, agent);
    if (tracked.managed !== void 0) drainQueue(oc, cbs);
  }, { target: agentCtx, phase: "bridge", scope, label: `orchestrator:worker-status:${member.name}` });
  oc.gateway.on("agent/error", ({ agent, error }) => {
    const tracked = resolveTrackedWorker(oc, agent.id);
    if (tracked === void 0 || tracked.getPendingContinue() !== null) return;
    oc.hooks.onWorkerError?.(tracked.rootSessionId, tracked.name, error);
  }, { target: agentCtx, phase: "bridge", scope, label: `orchestrator:worker-error:${member.name}` });
  await oc.hooks.setupWorker?.(agentCtx, workerAgent, info);
}
function dispatchExternalWorker(oc, rootAgent, member, handoffId, text, reason, meta, cbs) {
  const runner = oc.getCliRunner();
  if (runner === void 0) return;
  const key = oc.keyOf(rootAgent.id, member.name);
  oc.externalActiveKeys.add(key);
  if (member.state !== "working") oc.store.patchMember(rootAgent.session, handoffId, member.name, { state: "working" });
  const cfg = oc.getConfig();
  const isWsl = member.agentEnv === "wsl";
  let bridgeRoute;
  if (member.model !== void 0 && oc.isProviderRegistered(member.model.provider)) {
    bridgeRoute = member.model;
  } else {
    try {
      bridgeRoute = oc.getRootBaselineRoute(rootAgent);
    } catch {
      bridgeRoute = void 0;
    }
  }
  const hostLlm = oc.ctx.get("llm");
  void runner.runTurn({
    rootSessionId: rootAgent.id,
    memberName: member.name,
    role: member.role,
    runtimeSpec: member.agentRuntime ?? "claude",
    workspacePath: member.workspacePath,
    ...isWsl ? { wslWorkspacePath: member.workspacePath } : {},
    wslDistro: cfg.wslDistro,
    prompt: text,
    resumeId: member.externalSessionId,
    telemetry: oc.getTelemetry(),
    providerPricing: cfg.providerPricing,
    ...hostLlm !== void 0 && bridgeRoute !== void 0 ? { llm: hostLlm, route: bridgeRoute } : {},
    onUsage: (ev) => {
      oc.getRouter()?.recordLedgerUsage({
        routeKey: routeKeyOf(ev.provider, ev.model),
        provider: ev.provider,
        model: ev.model,
        requests: 1,
        inputTokens: ev.inputTokens,
        cachedInputTokens: ev.cachedInputTokens,
        outputTokens: ev.outputTokens,
        reasoningTokens: ev.reasoningTokens,
        estimatedCostUsd: ev.estimatedCostUsd,
        agentRuntime: ev.agentRuntime
      });
    }
  }).then(async (result) => {
    if (oc.isDisposed() || !oc.store.isReady()) return;
    const freshState = oc.store.getState(rootAgent.session);
    const freshMember = freshState?.members.find((m) => m.name === member.name);
    if (freshState !== null && freshMember !== void 0 && freshMember.state !== "killed") {
      oc.store.patchMember(rootAgent.session, freshState.handoffId, member.name, {
        state: "waiting",
        ...result.externalSessionId ? { externalSessionId: result.externalSessionId } : {}
      });
    }
    if (result.cancelled) return;
    if (reason === "brief" && meta?.toSeq !== void 0 && member.sessionId) {
      oc.hooks.onInitialBriefDelivered?.(brandString7(member.sessionId), meta.toSeq);
    }
    if (oc.hooks.onExternalTurnComplete !== void 0) {
      await oc.hooks.onExternalTurnComplete(rootAgent, member.name, result);
    } else if (freshState !== null) {
      const tag = result.ok ? "done" : "blocked";
      const fileNote = result.changedFiles.length > 0 ? `
变更文件：${result.changedFiles.join(", ")}` : "";
      const body = result.ok ? `@coordinator [done] (${member.agentRuntime}) ${result.summaryText || "已完成外部执行体任务。"}${fileNote}` : `@coordinator [blocked] (${member.agentRuntime}) ${result.error ?? "外部执行体执行失败"}${fileNote}`;
      oc.store.appendBoardPost(rootAgent.session, {
        handoffId: freshState.handoffId,
        author: member.name,
        authorRole: member.role,
        tag,
        text: body
      });
    }
  }).catch((err) => {
    oc.hooks.onWorkerError?.(rootAgent.id, member.name, err);
  }).finally(() => {
    oc.externalActiveKeys.delete(key);
    drainQueue(oc, cbs);
  });
}
async function deliverNow(oc, rootAgent, member, handoffId, text, reason, meta, cbs) {
  const key = oc.keyOf(rootAgent.id, member.name);
  let claimedEntry;
  try {
    const entry = await cbs.ensureLiveWorker(rootAgent, member, handoffId);
    const freshState = !oc.isDisposed() && oc.store.isReady() ? oc.store.getState(rootAgent.session) : null;
    const freshMember = freshState?.members.find((m) => m.name === member.name);
    if (oc.isDisposed() || freshState === null || freshState.handoffId !== handoffId || freshState.status !== "active" || freshMember === void 0 || freshMember.state === "killed" || entry.disposing !== null) {
      oc.pendingSlots.delete(key);
      if (oc.isDisposed() || freshMember?.state === "killed") await cbs.settleAndDisposeWorker(rootAgent.id, member.name, "killed");
      else drainQueue(oc, cbs);
      return;
    }
    clearIdleTimer(entry);
    claimSlot(oc, entry);
    claimedEntry = entry;
    oc.pendingSlots.delete(key);
    if (freshMember.state !== "working") oc.store.patchMember(rootAgent.session, handoffId, member.name, { state: "working" });
    entry.handle.agent.followup(createSwarmDispatchMessage({
      handoffId,
      reason,
      text,
      fromSeq: meta?.fromSeq,
      toSeq: meta?.toSeq
    }));
    if (reason === "brief" && meta?.toSeq !== void 0) {
      oc.hooks.onInitialBriefDelivered?.(entry.handle.agent.id, meta.toSeq);
    }
  } catch (err) {
    oc.pendingSlots.delete(key);
    if (claimedEntry !== void 0 && claimedEntry.handle.agent.status !== "running") releaseSlot(oc, claimedEntry);
    drainQueue(oc, cbs);
    throw err;
  }
}
function enqueueCoalesced(oc, item) {
  const existing = oc.wakeQueue.find((q) => q.rootAgent.id === item.rootAgent.id && q.memberName === item.memberName);
  if (existing !== void 0) {
    existing.texts.push(...item.texts);
    if (item.toSeq !== void 0) existing.toSeq = existing.toSeq !== void 0 ? Math.max(existing.toSeq, item.toSeq) : item.toSeq;
    if (item.fromSeq !== void 0 && existing.fromSeq === void 0) existing.fromSeq = item.fromSeq;
    return;
  }
  if (item.role === "verifier" || item.role === "critic") {
    const idx = oc.wakeQueue.findIndex((q) => q.role === "worker");
    if (idx === -1) oc.wakeQueue.push(item);
    else oc.wakeQueue.splice(idx, 0, item);
  } else {
    oc.wakeQueue.push(item);
  }
}
function drainQueue(oc, cbs) {
  const maxActive = Math.max(1, oc.getConfig().maxActiveWorkers);
  const deferred = [];
  while (oc.currentConcurrency() < maxActive && oc.wakeQueue.length > 0) {
    if (oc.getLoadMonitor()?.shouldBackpressure() === true && oc.currentConcurrency() >= 1) break;
    const next = oc.wakeQueue.shift();
    const state = oc.store.getState(next.rootAgent.session);
    const member = state?.members.find((m) => m.name === next.memberName);
    if (state === null || member === void 0 || member.state === "killed" || state.status !== "active") continue;
    const key = oc.keyOf(next.rootAgent.id, next.memberName);
    if (oc.isExternalCliMember(member)) {
      if (oc.externalActiveKeys.has(key)) {
        deferred.push(next);
        continue;
      }
      dispatchExternalWorker(oc, next.rootAgent, member, next.handoffId, next.texts.join("\n\n"), next.reason, { fromSeq: next.fromSeq, toSeq: next.toSeq }, cbs);
      continue;
    }
    const live = oc.liveByKey.get(key);
    if (oc.pendingSlots.has(key)) {
      deferred.push(next);
      continue;
    }
    if (live !== void 0 && live.holdsSlot && live.handle.agent.status === "running") {
      live.handle.agent.followup(createSwarmDispatchMessage({
        handoffId: next.handoffId,
        reason: next.reason,
        text: next.texts.join("\n\n"),
        fromSeq: next.fromSeq,
        toSeq: next.toSeq
      }));
      if (next.reason === "brief" && next.toSeq !== void 0) oc.hooks.onInitialBriefDelivered?.(live.handle.agent.id, next.toSeq);
      continue;
    }
    oc.pendingSlots.add(key);
    void deliverNow(oc, next.rootAgent, member, next.handoffId, next.texts.join("\n\n"), next.reason, { fromSeq: next.fromSeq, toSeq: next.toSeq }, cbs).catch((err) => {
      oc.hooks.onWorkerError?.(next.rootAgent.id, next.memberName, err);
    });
  }
  if (deferred.length > 0) oc.wakeQueue.unshift(...deferred);
}

// src/modules/orchestrator/lifecycle.ts
import { randomUUID as randomUUID3 } from "node:crypto";
import { brandString as brandString8 } from "@deepseek-ai/dsh-brand";
import { SessionLogOffset } from "@deepseek-ai/dsh-session";
async function buildForkSeed(oc, sourceSessionId, signal) {
  const query = oc.ctx.get("sessionQuery");
  if (query === void 0) throw new Error("dsh-swarm: fork requires ctx.sessionQuery; omit fork to spawn a fresh worker");
  const obs = await query.observeSession(sourceSessionId, { projectionMode: "none", signal });
  try {
    const rawEvents = await obs.data.readEvents();
    const cleanPrefix = trimToBalancedTurnBoundary(rawEvents, obs.persistedEventCount);
    const endSeq = SessionLogOffset(cleanPrefix.length);
    return {
      sourceSessionId,
      seed: cleanPrefix,
      inheritedEventCount: endSeq,
      parentSource: { sessionId: sourceSessionId, endSeq }
    };
  } finally {
    obs[Symbol.dispose]();
  }
}
async function spawnWorkerImpl(oc, options, cbs) {
  const name2 = options.name.toLowerCase();
  if (!isValidMemberName(name2)) {
    throw new Error(`dsh-swarm: invalid member name "${options.name}" (must match /^[a-z0-9][a-z0-9_-]{0,23}$/, not reserved)`);
  }
  const runtimeSpec = parseAgentRuntimeSpec(options.agent);
  if (runtimeSpec === null) throw new Error(`dsh-swarm: invalid agent runtime "${options.agent}"`);
  const state = oc.store.getState(options.rootAgent.session);
  if (state === null || state.handoffId !== options.handoffId) {
    throw new Error(`dsh-swarm: active handoff "${options.handoffId}" not found on root session`);
  }
  const existing = state.members.find((m) => m.name === name2);
  if (existing !== void 0) {
    if (existing.state === "killed") {
      throw new Error(`dsh-swarm: member "${name2}" was permanently killed and cannot be revived; choose a new name`);
    }
    throw new Error(`dsh-swarm: member "${name2}" already exists in roster`);
  }
  if (oc.isDisposed() || !oc.store.isReady()) throw new Error("dsh-swarm: session manager is disposed");
  const spawnKey = oc.keyOf(options.rootAgent.id, name2);
  if (oc.spawningKeys.has(spawnKey)) throw new Error(`dsh-swarm: member "${name2}" is already being spawned`);
  oc.spawningKeys.add(spawnKey);
  oc.registerRoot(options.rootAgent);
  try {
    const effectiveTier = options.tier ?? (options.role === "verifier" || options.role === "critic" ? "boost" : "default");
    if (oc.isExternalSpec(runtimeSpec)) {
      if (oc.getCliRunner() === void 0) {
        throw new Error(`dsh-swarm: external agent "${runtimeSpec.id}" requires ExternalCliWorkerRunner`);
      }
      if (runtimeSpec.kind !== "dsh" && oc.getConfig().externalAgentsEnabled === false) {
        throw new Error("dsh-swarm: external agents are disabled by configuration (externalAgentsEnabled: false)");
      }
      const extSessionId = brandString8(`swarm-ext-${options.handoffId.slice(0, 8)}-${name2}-${randomUUID3().slice(0, 8)}`);
      const now2 = Date.now();
      const extMember = {
        name: name2,
        role: options.role,
        state: "waiting",
        sessionId: extSessionId,
        spawnedBy: options.spawnedBy,
        workspaceMode: options.workspaceMode,
        workspacePath: options.wslWorkspacePath ?? options.workspacePath,
        ...options.baseSha ? { baseSha: options.baseSha } : {},
        ...options.ownedPaths ? { ownedPaths: [...options.ownedPaths] } : {},
        tier: effectiveTier,
        agentRuntime: runtimeSpec.id,
        agentEnv: runtimeSpec.env,
        contextMode: options.contextMode ?? "fresh",
        wakeMode: "mentions",
        waitSince: 0,
        updatedAt: now2
      };
      oc.store.upsertMember(options.rootAgent.session, options.handoffId, extMember, void 0, now2);
      const combinedExtBrief = [options.diffSummary?.trim(), options.initialBrief?.trim()].filter((s) => s !== void 0 && s.length > 0).join("\n\n");
      if (combinedExtBrief.length > 0) {
        await cbs.dispatchMessage(options.rootAgent, name2, combinedExtBrief, "brief", {
          fromSeq: options.initialBriefFromSeq,
          toSeq: options.initialBriefFromSeq
        });
      }
      return { member: oc.store.getState(options.rootAgent.session)?.members.find((m) => m.name === name2) ?? extMember };
    }
    const resolvedModel = await resolveModelForRoleWithMeta(oc, options.rootAgent, options.role, effectiveTier, options.model);
    const initialModel = resolvedModel.route;
    const boostEffective = effectiveTier === "boost" ? resolvedModel.boostEffective : false;
    let forkMember;
    let forkName;
    if (options.fork !== void 0 && options.fork.trim().length > 0) {
      forkName = options.fork.trim().toLowerCase();
      forkMember = forkName === "coordinator" ? state.members.find((m) => m.role === "coordinator") : state.members.find((m) => m.name === forkName);
      if (forkName !== "coordinator" && forkMember === void 0) {
        throw new Error(`dsh-swarm: fork source "${options.fork}" does not exist or has no session`);
      }
    }
    const sourceRoute = forkName === "coordinator" ? oc.getRootBaselineRoute(options.rootAgent) : forkMember?.model;
    const isCrossModelReview = (options.role === "critic" || options.role === "verifier") && forkName !== void 0 && !routesEqual(initialModel, sourceRoute);
    const effectiveContextMode = options.contextMode ?? (forkName === void 0 ? "fresh" : isCrossModelReview ? "diff" : "fork");
    let forkData;
    let diffPreamble;
    if (effectiveContextMode === "fork" && forkName !== void 0) {
      const sourceSessionId = forkName === "coordinator" ? options.rootAgent.id : forkMember?.sessionId;
      if (sourceSessionId === void 0) throw new Error(`dsh-swarm: fork source "${options.fork}" does not exist or has no session`);
      forkData = await buildForkSeed(oc, sourceSessionId, options.signal);
    } else if (effectiveContextMode === "diff" && forkMember !== void 0) {
      diffPreamble = await buildReadOnlyDiffBrief(forkMember, options.diffSummary, oc.getConfig().wslDistro);
    } else if (effectiveContextMode === "diff" && options.diffSummary !== void 0) {
      diffPreamble = options.diffSummary.trim();
    }
    const workerSessionId = brandString8(`swarm-${options.handoffId.slice(0, 8)}-${name2}-${randomUUID3().slice(0, 8)}`);
    const now = Date.now();
    const member = {
      name: name2,
      role: options.role,
      state: "waiting",
      sessionId: workerSessionId,
      spawnedBy: options.spawnedBy,
      ...forkName !== void 0 ? { forkedFrom: forkName } : {},
      workspaceMode: options.workspaceMode,
      workspacePath: options.workspacePath,
      ...options.baseSha ? { baseSha: options.baseSha } : {},
      ...options.ownedPaths ? { ownedPaths: [...options.ownedPaths] } : {},
      tier: effectiveTier,
      model: initialModel,
      ...effectiveTier === "boost" ? { boostEffective } : {},
      agentRuntime: runtimeSpec.id,
      agentEnv: runtimeSpec.env,
      routeProvider: initialModel.provider,
      routeModel: initialModel.model,
      contextMode: effectiveContextMode,
      wakeMode: "mentions",
      waitSince: 0,
      updatedAt: now
    };
    const handle = await oc.ctx.agents.create({
      sessionId: workerSessionId,
      meta: {
        origin: "side",
        parentSession: forkData?.sourceSessionId ?? options.rootAgent.id,
        cwd: options.workspacePath,
        delegationDepth: (options.rootAgent.session.header.delegationDepth ?? 0) + 1,
        ...forkData !== void 0 ? { isSeeded: true } : {}
      },
      ...forkData !== void 0 ? { seed: forkData.seed, inheritedEventCount: forkData.inheritedEventCount, parentSource: forkData.parentSource } : {},
      agentOptions: toModelSelection(initialModel),
      signal: options.signal,
      setup: async (agentCtx, workerAgent) => {
        await oc.configureWorkerScope(agentCtx, workerAgent, { rootAgent: options.rootAgent, handoffId: options.handoffId, member, isResume: false });
      }
    });
    const postCreateState = oc.store.isReady() ? oc.store.getState(options.rootAgent.session) : null;
    if (oc.isDisposed() || postCreateState === null || postCreateState.handoffId !== options.handoffId || postCreateState.status !== "active" || postCreateState.members.some((m) => m.name === name2)) {
      if (handle.agent.status === "running") handle.agent.cancel({ kind: "parent" });
      await handle.agent.whenIdle();
      await handle.dispose();
      oc.gateway.disposeScope(workerScopeId(options.rootAgent.id, name2));
      throw new Error(`dsh-swarm: spawn of "${name2}" aborted because handoff state changed concurrently`);
    }
    const entry = cbs.registerLiveHandle(options.rootAgent, options.handoffId, member, handle);
    oc.store.upsertMember(options.rootAgent.session, options.handoffId, member, void 0, now);
    const combinedBrief = [diffPreamble, options.initialBrief?.trim()].filter((s) => s !== void 0 && s.length > 0).join("\n\n");
    if (combinedBrief.length > 0) {
      await cbs.dispatchMessage(options.rootAgent, name2, combinedBrief, "brief", {
        fromSeq: options.initialBriefFromSeq,
        toSeq: options.initialBriefFromSeq
      });
    } else {
      armIdleEviction(oc, entry, cbs.settleAndDisposeWorker);
    }
    const latestMember = oc.store.getState(options.rootAgent.session)?.members.find((m) => m.name === name2) ?? member;
    return { member: latestMember, agent: handle.agent };
  } finally {
    oc.spawningKeys.delete(spawnKey);
  }
}
async function relayToWorkerImpl(oc, rootAgent, options, cbs, killWorker) {
  const state = oc.store.getState(rootAgent.session);
  if (state === null) {
    return { ok: false, fromWorker: options.fromWorker, toWorker: options.toWorker ?? "", targetAgent: options.targetAgent ?? "dsh", state: null, error: "当前会话没有活跃的 /handoff 协作" };
  }
  const fromName = options.fromWorker.trim().toLowerCase();
  const source = state.members.find((m) => m.name === fromName);
  if (source === void 0 || source.role === "coordinator") {
    return { ok: false, fromWorker: fromName, toWorker: options.toWorker ?? "", targetAgent: options.targetAgent ?? "dsh", state, error: `未找到源成员 "${options.fromWorker}"` };
  }
  const runtimeSpec = parseAgentRuntimeSpec(options.targetAgent ?? source.agentRuntime ?? "dsh");
  if (runtimeSpec === null) {
    return { ok: false, fromWorker: fromName, toWorker: options.toWorker ?? "", targetAgent: options.targetAgent ?? "", state, error: `非法目标执行体 "${options.targetAgent}"` };
  }
  let targetName = options.toWorker?.trim().toLowerCase() ?? "";
  if (!targetName) {
    let candidate = `${fromName.slice(0, 16)}-r`;
    let suffix = 2;
    while (state.members.some((m) => m.name === candidate && m.state === "killed")) {
      const suf = String(suffix++);
      candidate = `${fromName.slice(0, Math.max(1, 22 - suf.length))}-r${suf}`;
    }
    targetName = candidate;
  }
  if (!isValidMemberName(targetName)) {
    return { ok: false, fromWorker: fromName, toWorker: targetName, targetAgent: runtimeSpec.id, state, error: `非法目标成员名 "${targetName}"（仅支持小写字母/数字/-/_，最长 24 字符且不得使用保留名）` };
  }
  const cfg = oc.getConfig();
  const targetIsWsl = runtimeSpec.env === "wsl";
  const { targetHostPath, targetWslPath } = resolveCrossEnvPaths({
    source,
    targetIsWsl,
    wslDistro: cfg.wslDistro,
    explicitWorkspacePath: options.workspacePath,
    explicitWslWorkspacePath: options.wslWorkspacePath
  });
  const diffPreamble = options.includeDiff !== false ? await buildReadOnlyDiffBrief(source, void 0, cfg.wslDistro) : `[跨 Agent 接力 · 来源 @${source.name}]`;
  const relayPrompt = [
    diffPreamble,
    options.note?.trim() ? `交接指示：${options.note.trim()}` : "请基于以上上下文继续完成并汇报公共板。"
  ].join("\n\n");
  const existingTarget = state.members.find((m) => m.name === targetName);
  let targetMember;
  try {
    if (existingTarget !== void 0 && existingTarget.state !== "killed") {
      if (options.targetModel) {
        await switchWorkerModelImpl(oc, rootAgent, targetName, { model: options.targetModel, provider: options.targetProvider });
      }
      await cbs.dispatchMessage(rootAgent, targetName, relayPrompt, "brief");
      targetMember = oc.store.getState(rootAgent.session)?.members.find((m) => m.name === targetName);
    } else {
      const explicitModel = options.targetModel ? options.targetProvider ? `${options.targetProvider}/${options.targetModel}` : options.targetModel : void 0;
      const spawned = await spawnWorkerImpl(oc, {
        rootAgent,
        handoffId: state.handoffId,
        name: targetName,
        role: source.role === "verifier" || source.role === "critic" ? source.role : "worker",
        spawnedBy: "human",
        workspaceMode: source.workspaceMode,
        workspacePath: targetHostPath,
        ...targetWslPath !== void 0 ? { wslWorkspacePath: targetWslPath } : {},
        ...targetIsWsl ? { wslDistro: cfg.wslDistro } : {},
        baseSha: source.baseSha,
        ownedPaths: source.ownedPaths,
        contextMode: "diff",
        diffSummary: diffPreamble,
        model: explicitModel,
        agent: runtimeSpec.id,
        initialBrief: options.note?.trim() || `承接 @${fromName} 的工作并继续推进。`
      }, cbs);
      targetMember = spawned.member;
    }
  } catch (err) {
    return {
      ok: false,
      fromWorker: fromName,
      toWorker: targetName,
      targetAgent: runtimeSpec.id,
      state: oc.store.getState(rootAgent.session),
      error: err instanceof Error ? err.message : String(err)
    };
  }
  const boardPost = oc.store.appendBoardPost(rootAgent.session, {
    handoffId: state.handoffId,
    author: "human",
    authorRole: "human",
    tag: "note",
    text: `@${targetName} [跨 Agent 接力 <- @${fromName} · ${runtimeSpec.id}] ${options.note?.trim() || "继续推进该切片任务。"}`,
    meta: { kind: "relay", fromWorker: fromName, targetAgent: runtimeSpec.id }
  });
  if (options.keepSource === false && source.state !== "killed") {
    await killWorker(rootAgent, fromName, `relayed-to-${targetName}`);
  }
  return {
    ok: true,
    fromWorker: fromName,
    toWorker: targetName,
    targetAgent: runtimeSpec.id,
    seq: boardPost.seq,
    ...targetMember !== void 0 ? { member: targetMember } : {},
    state: oc.store.getState(rootAgent.session)
  };
}
function recoverFromPersistedStateImpl(oc, rootAgent) {
  oc.registerRoot(rootAgent);
  const liveNames = /* @__PURE__ */ new Set();
  for (const entry of oc.liveByKey.values()) {
    if (entry.rootSessionId === rootAgent.id && entry.disposing === null) liveNames.add(entry.name);
  }
  const { recovered, state } = oc.store.reconcileAfterRestart(rootAgent.session, liveNames);
  if (state === null) return { recovered: false, state: null, resumableMembers: [], existingWorktrees: [] };
  const resumableMembers = state.members.filter((m) => m.role !== "coordinator" && m.state !== "killed" && m.sessionId !== void 0);
  const existingWorktrees = resumableMembers.filter((m) => m.workspacePath.length > 0).map((m) => ({
    name: m.name,
    workspaceMode: m.workspaceMode,
    workspacePath: m.workspacePath,
    ...m.baseSha !== void 0 ? { baseSha: m.baseSha } : {},
    ...m.ownedPaths !== void 0 ? { ownedPaths: [...m.ownedPaths] } : {}
  }));
  return { recovered, state, resumableMembers, existingWorktrees };
}
async function pauseAllForRootImpl(oc, rootAgent, cbs) {
  for (let i = oc.wakeQueue.length - 1; i >= 0; i--) {
    if (oc.wakeQueue[i].rootAgent.id === rootAgent.id) oc.wakeQueue.splice(i, 1);
  }
  const entries = [...oc.liveByKey.values()].filter((e) => e.rootSessionId === rootAgent.id);
  await Promise.all(entries.map(async (entry) => {
    clearIdleTimer(entry);
    entry.pendingFailoverContinue = null;
    const agent = entry.handle.agent;
    if (agent.status === "running" || agent.inbox.nextTurn.length > 0 || agent.inbox.nextStep.length > 0) {
      agent.cancel({ kind: "parent" });
    }
    await agent.whenIdle();
    releaseSlot(oc, entry);
    oc.getTelemetry()?.recordTurnIdle(rootAgent.id, entry.name);
  }));
  await oc.getCliRunner()?.cancelAllForRoot(rootAgent.id);
  if (!oc.isDisposed() && oc.store.isReady()) {
    const state = oc.store.getState(rootAgent.session);
    if (state !== null && state.status === "active") {
      const now = Date.now();
      for (const m of state.members) {
        if (m.state === "working") oc.store.patchMember(rootAgent.session, state.handoffId, m.name, { state: "waiting" }, void 0, now);
      }
      oc.store.updateStatus(rootAgent.session, state.handoffId, "paused", void 0, now);
    }
  }
  drainQueue(oc, cbs);
}
async function killWorkerImpl(oc, rootAgent, memberName, reason, settle) {
  const name2 = memberName.toLowerCase();
  const state = oc.store.getState(rootAgent.session);
  if (state === null) throw new Error("dsh-swarm: no active handoff state");
  const member = state.members.find((m) => m.name === name2);
  if (member === void 0) throw new Error(`dsh-swarm: unknown member "${memberName}"`);
  if (member.role === "coordinator") throw new Error("dsh-swarm: cannot kill coordinator");
  const key = oc.keyOf(rootAgent.id, name2);
  for (let i = oc.wakeQueue.length - 1; i >= 0; i--) {
    if (oc.wakeQueue[i].rootAgent.id === rootAgent.id && oc.wakeQueue[i].memberName === name2) oc.wakeQueue.splice(i, 1);
  }
  oc.pendingSlots.delete(key);
  const now = Date.now();
  const tombstone = { ...member, state: "killed", ...reason ? { killReason: reason } : {}, updatedAt: now };
  oc.store.patchMember(rootAgent.session, state.handoffId, name2, { state: "killed", ...reason ? { killReason: reason } : {} }, void 0, now);
  if (member.sessionId !== void 0) {
    const ext = oc.externalResumed.get(brandString8(member.sessionId));
    if (ext !== void 0) {
      if (ext.agent.status === "running") ext.agent.cancel({ kind: "parent" });
      attachKilledTombstoneGuard(oc, ext.agent.ctx, rootAgent.id, name2);
      ext.killed = true;
    }
  }
  const inflight = oc.inFlightResumes.get(key);
  if (inflight !== void 0) await inflight.catch(() => {
  });
  await oc.getCliRunner()?.cancel(rootAgent.id, name2);
  await settle(rootAgent.id, name2, "killed");
  oc.memberFailureCounts.delete(key);
  oc.getTelemetry()?.clearWorkerActivity(rootAgent.id, name2);
  return tombstone;
}
async function settleAndDisposeWorkerImpl(oc, rootSessionId, memberName, nextState, cbs) {
  const key = oc.keyOf(rootSessionId, memberName);
  const entry = oc.liveByKey.get(key);
  if (entry === void 0) return;
  if (entry.disposing !== null) {
    await entry.disposing;
    return;
  }
  entry.disposing = (async () => {
    clearIdleTimer(entry);
    entry.pendingFailoverContinue = null;
    const agent = entry.handle.agent;
    if (agent.status === "running" || agent.inbox.nextTurn.length > 0 || agent.inbox.nextStep.length > 0) {
      agent.cancel({ kind: "parent" });
    }
    await agent.whenIdle();
    oc.liveByKey.delete(key);
    oc.liveBySessionId.delete(agent.id);
    oc.sessionUsageTargets.delete(agent.id);
    releaseSlot(oc, entry);
    oc.getTelemetry()?.clearWorkerActivity(rootSessionId, entry.name);
    await entry.handle.dispose();
    oc.gateway.disposeScope(workerScopeId(rootSessionId, entry.name));
    if (nextState === "stopped" && !oc.isDisposed() && oc.store.isReady()) {
      const rootAgent = oc.ctx.agents.get(rootSessionId);
      if (rootAgent !== void 0) {
        const st = oc.store.getState(rootAgent.session);
        const existing = st?.members.find((m) => m.name === entry.name);
        if (st !== null && existing !== void 0 && existing.state !== "killed") {
          oc.store.patchMember(rootAgent.session, st.handoffId, entry.name, { state: "stopped" });
        }
      }
    }
  })();
  try {
    await entry.disposing;
  } finally {
    drainQueue(oc, cbs);
  }
}
async function disposeAllForRootImpl(oc, rootSessionId, settle, unregisterRoot) {
  for (let i = oc.wakeQueue.length - 1; i >= 0; i--) {
    if (oc.wakeQueue[i].rootAgent.id === rootSessionId) oc.wakeQueue.splice(i, 1);
  }
  const prefix = `${rootSessionId}::`;
  for (const k of [...oc.pendingSlots]) if (k.startsWith(prefix)) oc.pendingSlots.delete(k);
  const inflight = [...oc.inFlightResumes.entries()].filter(([k]) => k.startsWith(prefix)).map(([, p]) => p);
  if (inflight.length > 0) await Promise.allSettled(inflight);
  await oc.getCliRunner()?.cancelAllForRoot(rootSessionId);
  const entries = [...oc.liveByKey.values()].filter((e) => e.rootSessionId === rootSessionId);
  await Promise.allSettled(entries.map((e) => settle(rootSessionId, e.name)));
  for (const k of [...oc.memberFailureCounts.keys()]) if (k.startsWith(prefix)) oc.memberFailureCounts.delete(k);
  unregisterRoot(rootSessionId);
}

// src/modules/orchestrator/manager.ts
var SwarmSessionManager = class {
  constructor(ctx, store, getConfig, hooks = {}, telemetry, options = {}) {
    this.ctx = ctx;
    this.store = store;
    this.getConfig = getConfig;
    this.hooks = hooks;
    this.telemetry = telemetry;
    this.ownsGateway = options.gateway === void 0;
    this.gateway = options.gateway ?? new DshHookGateway(ctx);
    this.events = options.events;
    this.humanLoop = options.humanLoop;
    this.router = options.router;
    this.cliRunner = options.cliRunner;
    this.loadMonitor = options.loadMonitor;
    this.oc = {
      ctx,
      store,
      getConfig,
      hooks,
      gateway: this.gateway,
      events: this.events,
      getTelemetry: () => this.telemetry,
      getHumanLoop: () => this.humanLoop,
      getRouter: () => this.router,
      getCliRunner: () => this.cliRunner,
      getLoadMonitor: () => this.loadMonitor,
      liveByKey: this.liveByKey,
      liveBySessionId: this.liveBySessionId,
      trackedRoots: this.trackedRoots,
      selfResumingSessionIds: this.selfResumingSessionIds,
      externalResumed: this.externalResumed,
      sessionUsageTargets: this.sessionUsageTargets,
      externalActiveKeys: this.externalActiveKeys,
      wakeQueue: this.wakeQueue,
      cooldowns: this.cooldowns,
      inFlightResumes: this.inFlightResumes,
      spawningKeys: this.spawningKeys,
      memberFailureCounts: this.memberFailureCounts,
      pendingSlots: this.pendingSlots,
      isDisposed: () => this.disposed,
      setDisposed: (v) => {
        this.disposed = v;
      },
      getActiveRunning: () => this.activeRunning,
      setActiveRunning: (v) => {
        this.activeRunning = v;
      },
      keyOf: (rootId, name2) => this.keyOf(rootId, name2),
      currentConcurrency: () => this.currentConcurrency(),
      isExternalSpec: (spec) => this.isExternalSpec(spec),
      isExternalCliMember: (member) => this.isExternalCliMember(member),
      getRootBaselineRoute: (rootAgent) => this.getRootBaselineRoute(rootAgent),
      isProviderRegistered: (provider) => this.isProviderRegistered(provider),
      getLiveWorker: (rootId, name2) => this.getLiveWorker(rootId, name2),
      registerRoot: (rootAgent) => this.registerRoot(rootAgent),
      configureWorkerScope: (agentCtx, workerAgent, info) => this.configureWorkerScope(agentCtx, workerAgent, info)
    };
    this.dispatchCbs = {
      ensureSessionUsage: () => this.ensureSessionUsageListener(),
      ensureLiveWorker: (rootAgent, member, handoffId) => this.ensureLiveWorker(rootAgent, member, handoffId),
      settleAndDisposeWorker: (rootId, name2, nextState) => this.settleAndDisposeWorker(rootId, name2, nextState)
    };
    this.lifecycleCbs = {
      ...this.dispatchCbs,
      dispatchMessage: (rootAgent, name2, text, reason, meta) => this.dispatchMessage(rootAgent, name2, text, reason, meta),
      registerLiveHandle: (rootAgent, handoffId, member, handle) => this.registerLiveHandle(rootAgent, handoffId, member, handle)
    };
  }
  liveByKey = /* @__PURE__ */ new Map();
  liveBySessionId = /* @__PURE__ */ new Map();
  trackedRoots = /* @__PURE__ */ new Map();
  selfResumingSessionIds = /* @__PURE__ */ new Set();
  externalResumed = /* @__PURE__ */ new Map();
  sessionUsageTargets = /* @__PURE__ */ new Map();
  externalActiveKeys = /* @__PURE__ */ new Set();
  wakeQueue = [];
  cooldowns = /* @__PURE__ */ new Map();
  inFlightResumes = /* @__PURE__ */ new Map();
  spawningKeys = /* @__PURE__ */ new Set();
  memberFailureCounts = /* @__PURE__ */ new Map();
  pendingSlots = /* @__PURE__ */ new Set();
  gateway;
  ownsGateway;
  events;
  humanLoop;
  router;
  cliRunner;
  loadMonitor;
  externalGuardDispose = null;
  sessionUsageDispose = null;
  disposed = false;
  activeRunning = 0;
  oc;
  dispatchCbs;
  lifecycleCbs;
  /** Legacy standalone setter shims (kernel boot injects all dependencies via constructor options). */
  attachTelemetry(telemetry) {
    this.telemetry = telemetry;
  }
  attachRouter(router) {
    this.router = router;
  }
  attachCliRunner(runner) {
    this.cliRunner = runner;
  }
  attachLoadMonitor(monitor) {
    this.loadMonitor = monitor;
  }
  getActiveWorkerCount() {
    return this.activeRunning + this.externalActiveKeys.size;
  }
  registerRoot(rootAgent) {
    const isNew = !this.trackedRoots.has(rootAgent.id);
    this.trackedRoots.set(rootAgent.id, rootAgent);
    if (isNew) this.loadMonitor?.acquire();
    this.installExternalResumeGuard();
  }
  unregisterRoot(rootSessionId) {
    if (this.trackedRoots.delete(rootSessionId)) this.loadMonitor?.release();
    for (const [sid, t] of this.sessionUsageTargets.entries()) {
      if (t.rootSessionId === rootSessionId) this.sessionUsageTargets.delete(sid);
    }
    for (const [sid, ext] of this.externalResumed.entries()) {
      if (ext.rootSessionId === rootSessionId) this.externalResumed.delete(sid);
    }
  }
  installExternalResumeGuard() {
    if (this.externalGuardDispose !== null) return this.externalGuardDispose;
    const dispose = installExternalResumeGuardImpl(this.oc);
    this.externalGuardDispose = () => {
      dispose();
      this.externalGuardDispose = null;
    };
    return this.externalGuardDispose;
  }
  installCoordinatorGuards(rootAgent, options) {
    return installCoordinatorGuardsImpl(this.oc, rootAgent, () => this.ensureSessionUsageListener(), options);
  }
  ensureSessionUsageListener() {
    if (this.sessionUsageDispose !== null) return;
    const dispose = installSessionUsageListenerImpl(this.oc);
    this.sessionUsageDispose = () => {
      dispose();
      this.sessionUsageDispose = null;
    };
  }
  keyOf(rootSessionId, memberName) {
    return `${rootSessionId}::${memberName.toLowerCase()}`;
  }
  currentConcurrency() {
    return this.activeRunning + this.pendingSlots.size + this.externalActiveKeys.size;
  }
  isExternalSpec(spec) {
    return spec.kind !== "dsh" || spec.env === "wsl" && process.platform === "win32";
  }
  isExternalCliMember(member) {
    const spec = parseAgentRuntimeSpec(member.agentRuntime);
    return spec !== null && this.isExternalSpec(spec);
  }
  getRootBaselineRoute(rootAgent) {
    const current = rootAgent.model.current();
    if (current !== void 0) return fromModelSelection(current);
    const fallback = this.ctx.get("agentDefaultModel")?.currentSelection();
    if (fallback !== void 0) return fromModelSelection(fallback);
    throw new Error("dsh-swarm: root session has no configured provider/model");
  }
  isProviderRegistered(provider) {
    try {
      return this.ctx.llm.listProviders().some((p) => p.id === provider);
    } catch {
      return false;
    }
  }
  resolveModelForRoleWithMeta(rootAgent, role, tier, explicitModel) {
    return resolveModelForRoleWithMeta(this.oc, rootAgent, role, tier, explicitModel);
  }
  async resolveModelForRole(rootAgent, role, tier, explicitModel) {
    return (await resolveModelForRoleWithMeta(this.oc, rootAgent, role, tier, explicitModel)).route;
  }
  spawnWorker(options) {
    return spawnWorkerImpl(this.oc, options, this.lifecycleCbs);
  }
  getLiveWorker(rootSessionId, name2) {
    const lower = name2.toLowerCase();
    const managed = this.liveByKey.get(this.keyOf(rootSessionId, lower));
    if (managed !== void 0) return managed.handle.agent;
    for (const ext of this.externalResumed.values()) {
      if (ext.rootSessionId === rootSessionId && ext.memberName === lower && !ext.killed) return ext.agent;
    }
    return void 0;
  }
  getLiveWorkerBySessionId(workerSessionId) {
    const entry = this.liveBySessionId.get(workerSessionId);
    if (entry !== void 0) return { rootSessionId: entry.rootSessionId, memberName: entry.name, agent: entry.handle.agent };
    const ext = this.externalResumed.get(workerSessionId);
    if (ext !== void 0 && !ext.killed) return { rootSessionId: ext.rootSessionId, memberName: ext.memberName, agent: ext.agent };
    return void 0;
  }
  async steerMember(rootAgent, memberName, text, reason = "steer") {
    const name2 = memberName.toLowerCase();
    const state = this.store.getState(rootAgent.session);
    if (state === null) throw new Error("dsh-swarm: no active handoff state on root session");
    const member = state.members.find((m) => m.name === name2);
    if (member === void 0) throw new Error(`dsh-swarm: unknown member "${name2}"`);
    if (member.role === "coordinator") {
      if (rootAgent.status === "running") {
        rootAgent.steer(createSwarmDispatchMessage({ handoffId: state.handoffId, reason, text }));
        return "steered";
      }
      rootAgent.followup(createSwarmDispatchMessage({ handoffId: state.handoffId, reason, text }));
      return "dispatched";
    }
    if (member.state === "killed") throw new Error(`dsh-swarm: cannot steer permanently killed member "${name2}"`);
    const liveAgent = this.getLiveWorker(rootAgent.id, name2);
    if (liveAgent !== void 0 && liveAgent.status === "running") {
      liveAgent.steer(createSwarmDispatchMessage({ handoffId: state.handoffId, reason, text }));
      return "steered";
    }
    if (this.isExternalCliMember(member) && this.externalActiveKeys.has(this.keyOf(rootAgent.id, name2))) {
      await this.cliRunner?.cancel(rootAgent.id, name2);
    }
    return await this.dispatchMessage(rootAgent, name2, text, reason);
  }
  async dispatchMessage(rootAgent, memberName, text, reason, meta) {
    const name2 = memberName.toLowerCase();
    const state = this.store.getState(rootAgent.session);
    if (state === null) throw new Error("dsh-swarm: no active handoff state on root session");
    const member = state.members.find((m) => m.name === name2);
    if (member === void 0) throw new Error(`dsh-swarm: unknown member "${name2}"`);
    if (member.role === "coordinator") {
      rootAgent.followup(createSwarmDispatchMessage({ handoffId: state.handoffId, reason, text, fromSeq: meta?.fromSeq, toSeq: meta?.toSeq }));
      return "dispatched";
    }
    if (member.state === "killed") throw new Error(`dsh-swarm: cannot wake permanently killed member "${name2}"`);
    const key = this.keyOf(rootAgent.id, name2);
    const live = this.liveByKey.get(key);
    if (live !== void 0 && live.holdsSlot && live.handle.agent.status === "running") {
      live.handle.agent.followup(createSwarmDispatchMessage({ handoffId: state.handoffId, reason, text, fromSeq: meta?.fromSeq, toSeq: meta?.toSeq }));
      if (reason === "brief" && meta?.toSeq !== void 0) this.hooks.onInitialBriefDelivered?.(live.handle.agent.id, meta.toSeq);
      return "dispatched";
    }
    if (member.sessionId !== void 0) {
      const ext = this.externalResumed.get(brandString9(member.sessionId));
      if (ext !== void 0 && !ext.killed) {
        if (member.state !== "working") this.store.patchMember(rootAgent.session, state.handoffId, name2, { state: "working" });
        ext.agent.followup(createSwarmDispatchMessage({ handoffId: state.handoffId, reason, text, fromSeq: meta?.fromSeq, toSeq: meta?.toSeq }));
        if (reason === "brief" && meta?.toSeq !== void 0) this.hooks.onInitialBriefDelivered?.(ext.agent.id, meta.toSeq);
        return "dispatched";
      }
    }
    const maxActive = Math.max(1, this.getConfig().maxActiveWorkers);
    const backpressured = this.loadMonitor?.shouldBackpressure() === true && this.currentConcurrency() >= 1;
    if (this.pendingSlots.has(key) || this.externalActiveKeys.has(key) || this.currentConcurrency() >= maxActive || backpressured) {
      enqueueCoalesced(this.oc, { rootAgent, memberName: name2, role: member.role, handoffId: state.handoffId, texts: [text], reason, fromSeq: meta?.fromSeq, toSeq: meta?.toSeq });
      return "queued";
    }
    if (this.isExternalCliMember(member)) {
      dispatchExternalWorker(this.oc, rootAgent, member, state.handoffId, text, reason, meta, this.dispatchCbs);
      return "dispatched";
    }
    this.pendingSlots.add(key);
    await deliverNow(this.oc, rootAgent, member, state.handoffId, text, reason, meta, this.dispatchCbs);
    return "dispatched";
  }
  switchWorkerModel(rootAgent, memberName, target) {
    return switchWorkerModelImpl(this.oc, rootAgent, memberName, target);
  }
  switchMemberModel(rootAgent, memberName, target) {
    return switchMemberModelImpl(this.oc, rootAgent, memberName, target);
  }
  relayToWorker(rootAgent, options) {
    return relayToWorkerImpl(this.oc, rootAgent, options, this.lifecycleCbs, (r, m, reason) => this.killWorker(r, m, reason));
  }
  recoverFromPersistedState(rootAgent) {
    return recoverFromPersistedStateImpl(this.oc, rootAgent);
  }
  getMemberFailureCount(rootSessionId, memberName) {
    return this.memberFailureCounts.get(this.keyOf(rootSessionId, memberName)) ?? 0;
  }
  resetMemberFailureCount(rootSessionId, memberName) {
    this.memberFailureCounts.delete(this.keyOf(rootSessionId, memberName));
  }
  recordFailureAndEscalateIfNeeded(rootAgent, memberName, options) {
    return recordFailureAndEscalateImpl(this.oc, rootAgent, memberName, options);
  }
  pauseAllForRoot(rootAgent) {
    return pauseAllForRootImpl(this.oc, rootAgent, this.dispatchCbs);
  }
  killWorker(rootAgent, memberName, reason) {
    return killWorkerImpl(this.oc, rootAgent, memberName, reason, (r, n, s) => this.settleAndDisposeWorker(r, n, s));
  }
  settleAndDisposeWorker(rootSessionId, memberName, nextState) {
    return settleAndDisposeWorkerImpl(this.oc, rootSessionId, memberName, nextState, this.dispatchCbs);
  }
  disposeAllForRoot(rootSessionId) {
    return disposeAllForRootImpl(this.oc, rootSessionId, (r, n, s) => this.settleAndDisposeWorker(r, n, s), (id) => this.unregisterRoot(id));
  }
  async disposeAll() {
    this.disposed = true;
    this.wakeQueue.length = 0;
    this.pendingSlots.clear();
    this.memberFailureCounts.clear();
    this.cooldowns.clear();
    this.externalGuardDispose?.();
    this.sessionUsageDispose?.();
    if (this.ownsGateway) {
      this.gateway.dispose();
      await this.cliRunner?.disposeAll();
      this.router?.dispose();
      this.loadMonitor?.dispose();
    }
    if (this.inFlightResumes.size > 0) await Promise.allSettled([...this.inFlightResumes.values()]);
    const entries = [...this.liveByKey.values()];
    await Promise.allSettled(entries.map((e) => this.settleAndDisposeWorker(e.rootSessionId, e.name)));
    this.trackedRoots.clear();
    this.externalResumed.clear();
    this.sessionUsageTargets.clear();
    this.selfResumingSessionIds.clear();
  }
  configureWorkerScope(agentCtx, workerAgent, info) {
    return configureWorkerScopeImpl(this.oc, agentCtx, workerAgent, info, this.dispatchCbs);
  }
  registerLiveHandle(rootAgent, handoffId, member, handle) {
    const entry = {
      rootSessionId: rootAgent.id,
      handoffId,
      name: member.name,
      role: member.role,
      handle,
      holdsSlot: false,
      pendingFailoverContinue: null,
      failoverCount: 0,
      idleTimer: null,
      disposing: null,
      wasRunning: false
    };
    this.liveByKey.set(this.keyOf(rootAgent.id, member.name), entry);
    this.liveBySessionId.set(handle.agent.id, entry);
    return entry;
  }
  async ensureLiveWorker(rootAgent, member, handoffId) {
    const key = this.keyOf(rootAgent.id, member.name);
    const existing = this.liveByKey.get(key);
    if (existing !== void 0 && existing.disposing === null) return existing;
    const pendingResume = this.inFlightResumes.get(key);
    if (pendingResume !== void 0) return pendingResume;
    if (member.sessionId === void 0) throw new Error(`dsh-swarm: member "${member.name}" has no persisted sessionId to resume`);
    const resumeSessionId = brandString9(member.sessionId);
    const resumePromise = (async () => {
      this.selfResumingSessionIds.add(resumeSessionId);
      try {
        const handle = await this.ctx.agents.resume({
          resumeSessionId,
          ...member.model !== void 0 ? { agentOptions: toModelSelection(member.model) } : {},
          setup: async (agentCtx, workerAgent) => {
            await this.configureWorkerScope(agentCtx, workerAgent, { rootAgent, handoffId, member, isResume: true });
          }
        });
        return this.registerLiveHandle(rootAgent, handoffId, member, handle);
      } finally {
        this.selfResumingSessionIds.delete(resumeSessionId);
      }
    })();
    this.inFlightResumes.set(key, resumePromise);
    try {
      return await resumePromise;
    } finally {
      this.inFlightResumes.delete(key);
    }
  }
};

// src/modules/orchestrator/index.ts
var ORCHESTRATOR_TOKEN = createServiceToken("swarm.orchestrator");
function createOrchestratorModule(options = {}) {
  let manager;
  return {
    id: "orchestrator",
    dependsOn: [
      "proc",
      "workspace",
      "shadow-verify",
      "prompt",
      "store-board",
      "router",
      "runners",
      "telemetry-sse",
      "human-loop"
    ],
    description: "Worker lifecycle, scope delegation, 3-tier routing, failover, backpressure, and cross-Agent relay orchestrator.",
    setup(kctx) {
      const store = kctx.require(STORE_TOKEN);
      const board = kctx.require(BOARD_TOKEN);
      const router = kctx.require(ROUTER_TOKEN);
      const cliRunner = kctx.require(CLI_RUNNER_TOKEN);
      const loadMonitor = kctx.require(PROC_SYSLOAD_TOKEN);
      const telemetry = kctx.require(TELEMETRY_TOKEN);
      const humanLoop = kctx.get(HUMAN_LOOP_TOKEN);
      manager = new SwarmSessionManager(
        kctx.ctx,
        store,
        () => kctx.getConfig(),
        options.hooks ?? {},
        telemetry,
        {
          gateway: kctx.hooks,
          events: kctx.events,
          humanLoop,
          router,
          cliRunner,
          loadMonitor
        }
      );
      board.bindSessions(manager);
      kctx.provide(ORCHESTRATOR_TOKEN, manager);
      kctx.onDispose(async () => {
        await manager?.disposeAll();
        manager = void 0;
      });
    }
  };
}

// src/modules/prompt/notebook.ts
var PROMPT_SECTION_NAME = "dsh-swarm:protocol";
var PROMPT_SECTION_ORDER = 80;
var PROMPT_CONTEXT_NAME = "dsh-swarm:state";
var PROMPT_CONTEXT_ORDER = 90;
var COORDINATOR_RETIREMENT_NOTE = "本次 /handoff 协作已结束，dsh-swarm 协调者指令已卸载。";
var NOTEBOOK_CITATION_RE = /\[(?:LLMnotBook|notebook|记忆)(?::([^\]\r\n]{1,120}))?\]/gi;
function formatOwnedPathsList(ownedPaths) {
  if (!ownedPaths || ownedPaths.length === 0) return null;
  return ownedPaths.map((p) => `\`${p}\``).join(", ");
}
function formatMemberStateTag(member) {
  const runtimeTag = member.agentRuntime && member.agentRuntime !== "dsh" ? `/${member.agentRuntime}` : "";
  const treeTag = member.workspaceMode === "tree" ? "/tree" : "";
  const boostTag = member.tier === "boost" ? "/boost" : "";
  const landedTag = member.landed ? "/已合入" : "";
  return `${member.name}(${member.role}${runtimeTag}${treeTag}${boostTag}${landedTag})`;
}
function formatPlanProgressLines(plan, maxItems = 12) {
  if (plan.length === 0) {
    return "（尚未录入任务清单）";
  }
  return plan.slice(0, Math.max(1, maxItems)).map((t) => {
    const deps = t.blockedBy && t.blockedBy.length > 0 ? ` [依赖:${t.blockedBy.join(",")}]` : "";
    const owner = t.owner ? ` (@${t.owner})` : "";
    const boost = t.boosted ? " [Boost]" : "";
    const fails = t.attempts > 0 ? ` [失败${t.attempts}次]` : "";
    return `- [${t.status}] ${t.id}: ${t.title}${owner}${deps}${boost}${fails}`;
  }).join("\n");
}
function formatStateContext(state, selfName = "coordinator", extraHints) {
  if (state === null) return "";
  const liveMembers = state.members.filter((m) => m.state !== "killed");
  const killedCount = state.members.length - liveMembers.length;
  const memberParts = liveMembers.map(formatMemberStateTag);
  if (killedCount > 0) {
    memberParts.push(`已终止:${killedCount}`);
  }
  const activeMembers = memberParts.join(", ");
  const planLines = formatPlanProgressLines(state.plan, 12);
  return [
    `<dsh_swarm_state self="@${selfName}" handoff="${state.handoffId}" status="${state.status}" mode="${state.mode}">`,
    `目标：${state.objective || state.title}`,
    `成员：${activeMembers || "coordinator"}`,
    `任务进度：
${planLines}`,
    extraHints ? `运行提示：${extraHints}` : "",
    `</dsh_swarm_state>`
  ].filter(Boolean).join("\n");
}
function extractNotebookCitations(text) {
  if (!text) return [];
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  NOTEBOOK_CITATION_RE.lastIndex = 0;
  let match;
  while ((match = NOTEBOOK_CITATION_RE.exec(text)) !== null) {
    const topic = (match[1] ?? "recent").trim() || "recent";
    const key = topic.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(topic);
    }
  }
  return out;
}
function formatNotebookCapabilityHint(hasNotebookRecall) {
  return hasNotebookRecall ? "记忆工具：`notebook_recall` 可用" : "记忆工具：无 `notebook_recall`";
}

// src/modules/prompt/coordinator.ts
var COORDINATOR_PROTOCOL = `## dsh-swarm (/handoff) 协调者协议

你是 /handoff **协调者 (@coordinator)**（Swarm + Teamwork + Boost + Grill-Me）：

### 1. 记忆检索与先探查后澄清（LLMnotBook + Grill-Me）
- **先查记忆：** 若有 \`notebook_recall\`，先查 \`@recent\` 或历史决策并写入简报。**严禁切换协调者自身模型**（防吊销授权）。
- **先探查再澄清（Grill-Me）：** 提问前**必先快速探查**配置与入口，**代码可查事实禁问**！仅交互且存高影响歧义时用 \`ask_user_question\` 提 **最多 3 个**选择题（推荐标 \`(推荐)\`）；\`--fast\`、明确或非交互直接跳过。

### 2. 规模法则、增量计划与任务纪律（Swarm + Teamwork）
- **1 / 2 / 3+ 自适应规模：** 1 文件小改直接自改自验；2 切片派 1–2 worker；3+ 并行拆互斥切片并配只读 \`verifier\` 全契约验收。
- **禁侦察兵与增量 \`plan\`：** 严禁派纯读 \`explorer\`/\`scout\`；自查后用 \`swarm{action:'plan'}\` 按 \`id\` 增量 upsert DAG 再 \`add\`。2+ 切片先定共享接口，核心切片先发可编译 \`[checkpoint]\` 联调。
- **自包含简报与唯一通道：** \`add\` 冷启动（默认底座**省略 \`agent\`**，勿传 \`agent:"dsh"\`），简报写清 \`ownedPaths\`/禁改、契约/记忆与验收命令。**严禁混用外部 subagent/team/workflow**。\`waiting\` 优先 \`@name\` 复用；\`kill\` 永久删树（禁作暂停）。

### 3. Boost 攻坚四步闭环（去偏见 \`diff\` 质询）
- \`boost\` 模式、强耦合难题或连败 **2 次** (\`attempts >= 2\`)：调 \`swarm{action:'add', role:'critic', tier:'boost'}\`（跨模型由内核自动注入 \`diff\`；同模型可 \`fork:'<worker>'\`，可 \`swarm{action:'model', name:'<worker>', tier:'boost'}\` 升档作者，禁切协调者），走 **编写 -> Critic 对抗找茬 (\`@<作者> [blocked]\` + \`file:line\` + \`#seq\`) -> 修复 -> \`land\` 后只读 \`verifier\` (\`tier:'boost'\`) 重跑完整测试集**。

### 4. 先合入再验收、零消耗等待与双向记忆收尾
- **先联合 \`land\` 再 \`inherit\` 验收与 \`kill\`：** 多 \`tree\` 工蜂完活后，**优先**调 \`swarm{action:'land', name:'all'}\`（单树传 \`<name>\`）一次性联合影子验证并合入全部工作树（防跨模块单树死锁），**再**以 \`workspace:'inherit'\` 派只读 \`verifier\` 验收（禁 \`land\` 前派），全绿后 \`kill\`（未合入裸 \`kill\` 拦截，废弃传 \`force:true\`；回滚走 \`/handoff 撤销合入\`）。
- **派完即 \`swarm_wait\`（严禁轮询）与 \`#seq\`：** 派完成员**立刻调 \`swarm_wait\` 零消耗休眠**（内核自动按你实际已读最大 \`#seq\` 钳制游标，\`since\` 可省略），**严禁 \`sleep\`/\`Start-Sleep\`、循环调 \`status\` 或偷读未合入工作树**！引用写 \`#seq\` 并用 \`read_board{seqs:[...]}\` 读；\`@name\` 仅作唤醒门铃（禁抄送 CC）。
- **收尾与记忆反哺：** 工作树全部合入/清理且验收全绿后，发不带 \`@\` 的 \`[done] <摘要>\` 收尾，汇报修改文件、验证结果、残留风险及 \`## 架构决策与避坑记录\`（反哺记忆）。`;
var DEFAULT_AGENT_STRENGTH = {
  claude: "前端UI/跨文件重构",
  codex: "算法/单测/代码审计",
  gemini: "长上下文探查",
  opencode: "工程协作",
  acp: "外部ACP代理",
  dsh: "WSL2 ext4/Linux构建"
};
function normalizePromptMode(mode) {
  if (mode === "auto") return "swarm";
  if (mode === "team") return "teamwork";
  return mode;
}
function formatAvailableAgentsHint(availableAgents, effectiveDefaultEnvOrOpts) {
  const effectiveEnv = typeof effectiveDefaultEnvOrOpts === "string" ? effectiveDefaultEnvOrOpts : effectiveDefaultEnvOrOpts?.effectiveDefaultEnv;
  const defaultLabel = effectiveEnv === "wsl" ? "默认 `wsl:dsh`（省略 `agent` 即走 WSL2 ext4）" : "默认 `dsh`（省略 `agent`）";
  const extras = (availableAgents ?? []).filter((a) => a.available && a.id !== "dsh");
  if (extras.length === 0) {
    return effectiveEnv === "wsl" ? `- 执行底座：${defaultLabel}。` : null;
  }
  const items = extras.slice(0, 6).map((a) => {
    const rawStrength = (a.strengths ?? DEFAULT_AGENT_STRENGTH[a.kind] ?? "专项协作").trim();
    const cleanStrength = rawStrength.length > 12 ? rawStrength.slice(0, 12) : rawStrength;
    const wslSuffix = a.env === "wsl" && !/wsl|linux/i.test(cleanStrength) ? "/WSL2" : "";
    return `\`${a.id}\`(${cleanStrength}${wslSuffix})`;
  });
  return [
    `- 可用异构执行体（\`add\` 可选 \`agent\`，${defaultLabel}）：${items.join(" | ")}。`,
    "- 异构纪律：按专长选 `agent`（Linux 构建优先 `wsl:*`）；单轮结束自动回帖 `#seq`，`@name` 原位续接并走 `land` 验证。"
  ].join("\n");
}
function resolveModeRule(normalized) {
  switch (normalized) {
    case "fast":
      return "模式要求 (`--fast`)：跳过 `grill-me` (`ask_user_question`)，先快速探查代码后直接锁定合理假设，优先内联或最小切片极速交付并自验。";
    case "boost":
      return '模式要求 (`--boost`)：核心切片与验收启用 `tier: "boost"`，强制执行 **编写 -> Critic 对抗找茬（内核自动注入 `diff` 直审或去偏见 `fork`） -> 修复 -> `land` 后全契约 Verifier** 四步闭环。';
    case "teamwork":
      return '模式要求 (`--teamwork`)：`add` 前必调 `swarm{action:"plan"}` 录入 DAG（`id`/`title`/`owner`/`blockedBy`/`ownedPaths`/`acceptance`/`status`），按 `blockedBy` 与 `[checkpoint]` 推进至 `done`。';
    default:
      return "模式要求 (`swarm`)：严格按 `1 / 2 / 3+` 自适应规模推进；若同一切片连续失败 2 次，自动升档 `boost` + `critic` 闭环攻坚。";
  }
}
function buildModeOverlay(mode, options) {
  const modeRule = resolveModeRule(normalizePromptMode(mode));
  const caps = [];
  if (options?.hasUserQuestions !== void 0) {
    caps.push(
      options.hasUserQuestions ? "交互能力：`ask_user_question` 可用" : "交互能力：非交互模式（自动跳过澄清并锁定合理假设）"
    );
  }
  if (options?.hasNotebookRecall !== void 0) {
    caps.push(formatNotebookCapabilityHint(options.hasNotebookRecall));
  }
  const agentsHint = formatAvailableAgentsHint(options?.availableAgents, options?.effectiveDefaultEnv);
  const lines = [
    caps.length > 0 || agentsHint ? "### 5. 运行模式与环境" : "### 5. 运行模式",
    `- ${modeRule}`,
    ...caps.length > 0 ? [`- ${caps.join("；")}。`] : [],
    ...agentsHint ? [agentsHint] : []
  ];
  return lines.join("\n");
}
function buildCoordinatorProtocol(options) {
  return `${COORDINATOR_PROTOCOL}

${buildModeOverlay(options.mode, {
    hasUserQuestions: options.hasUserQuestions,
    hasNotebookRecall: options.hasNotebookRecall,
    availableAgents: options.availableAgents,
    effectiveDefaultEnv: options.effectiveDefaultEnv
  })}`;
}
function mountCoordinatorPromptText(rootCtx, staticProtocol, getState) {
  const disposeSection = rootCtx.systemPrompt.section({
    name: PROMPT_SECTION_NAME,
    order: PROMPT_SECTION_ORDER,
    interpolate: false,
    text: staticProtocol,
    retirement: COORDINATOR_RETIREMENT_NOTE
  });
  const disposeContext = rootCtx.systemPrompt.context({
    name: PROMPT_CONTEXT_NAME,
    order: PROMPT_CONTEXT_ORDER,
    interpolate: false,
    required: true,
    text: () => formatStateContext(getState(), "coordinator")
  });
  return () => {
    disposeContext();
    disposeSection();
  };
}
function installCoordinatorPrompt(rootCtx, options, getState) {
  return mountCoordinatorPromptText(rootCtx, buildCoordinatorProtocol(options), getState);
}

// src/modules/prompt/worker.ts
function buildWorkerRoleSection(desc) {
  if (desc.role === "verifier") {
    return [
      `你是只读 **独立验证者 (@${desc.name})**（硬只读沙箱，无写权限，严禁改码）。`,
      "- **1–3 步极速直验：** 直读目标改动文件并**一次跑完**简报验收命令，1–3 步内直接给出结论；**严禁**全仓漫游、禁止查代理列表（`list_agents`）或重复重跑已绿测试。",
      "- **全契约验收：** 核查公共接口、错误/边界路径、跨切片联动与完整测试命令输出，绝不只跑 happy-path。",
      '- **强制 `[blocked]` 驳回与闭环：** 发现缺陷必须以 `@<作者> [blocked]` 开头附 `file:line` 与 `#seq` 直连作者（禁抄送 `@coordinator`）；作者修复后必须**重跑完整测试集**；全绿后**同回合** `post_message("@coordinator [done] PASS <命令与证据>")` + `swarm_wait`（若在外部单轮 CLI 无 `post_message`，直接输出 `PASS <命令与证据>` 结束）。'
    ].join("\n");
  }
  if (desc.role === "critic") {
    const diffRef = desc.baseSha ? `git diff ${desc.baseSha.slice(0, 12)}` : "git diff <baseSha>";
    const criticModeTag = desc.contextMode === "diff" ? '，当前为 `contextMode:"diff"` 零历史偏见模式' : desc.contextMode === "fork" ? "，当前为 `fork` 分叉上下文模式" : "";
    return [
      `你是只读 **Boost 对抗评审专家 (@${desc.name})**（硬只读沙箱，无写权限${criticModeTag}）。`,
      `- **去偏见独立复核：** 支持 \`contextMode:"diff"\` 直审真实 \`${diffRef}\` 与契约摘要；若由 \`fork\` 继承历史，须警惕原作者第一人称自证偏见，必先独立核查真实变更 diff 与至少 1 条失败边界，禁止橡皮图章，禁止挑剔纯代码风格。`,
      "- **专抓高危根因与 `[blocked]` 输出：** 聚焦并发竞态、未跟踪文件/数据丢失、路径越界与契约漂移；发现实质阻塞缺陷必须以 `@<作者> [blocked]` 开头附 `file:line` + `#seq` + 最小修复方案直连作者（禁抄送 `@coordinator`）；无实质阻塞则发 `NO_BLOCKING_DEFECTS`，并**同回合**调用 `swarm_wait`。"
    ].join("\n");
  }
  return [
    `你是并行 **执行者 (@${desc.name})**，端到端负责分配给你的垂直切片。`,
    "- **聚焦直办禁过度探索：** 仅读简报与 `ownedPaths` 直接相关文件，小改动一步实现并跑通一次验收即汇报 `[done]`，严禁全仓漫游或反复空转。",
    ...desc.tier === "boost" ? ["- **Boost 高推理自检：** 提交前自行复核边界条件、并发锁与错误恢复路径。"] : [],
    `- **子助手管理：** 若用 \`swarm{action:"add"}\` 生成 helper，须令其向 \`@${desc.name}\` 汇报，且你发 \`[done]\` 前必须先 \`land\` 并 \`kill\` 全部子 helper。`
  ].join("\n");
}
function buildWorkerWorkspaceSection(desc) {
  const ownedList = formatOwnedPathsList(desc.ownedPaths);
  if (desc.workspaceMode === "tree") {
    return `- **隔离 Git 工作树与职责路径：** 位于 \`${desc.workspacePath}\`（\`node_modules\` 已链接，**严禁**运行 \`npm/pnpm install\`）；静态 \`ownedPaths\`: ${ownedList ?? "（按任务简报分配范围）"}${ownedList ? "（越界共享改动须先发 `[decision] @coordinator` 协商）" : ""}。`;
  }
  return `- **共享写范围约束：** 位于 \`${desc.workspacePath}\`，仅可修改静态 \`ownedPaths\`: ${ownedList ?? "（未分配写范围）"}。`;
}
function buildWorkerProtocol(desc) {
  const roleBlock = buildWorkerRoleSection(desc);
  const workspaceRule = buildWorkerWorkspaceSection(desc);
  return `## dsh-swarm 成员协议 (@${desc.name} · ${desc.role} · tier:${desc.tier})

${roleBlock}

### 公共板与防漏唤醒纪律
- **零寒暄直入工作：** 禁发“收到”“你好”；首条消息须为 \`[claim]\`、问题、\`[checkpoint]\`、\`[blocked]\` 或 \`[done]\`。
- **\`#seq\` 指针与非 CC 门铃：** 引用前文写 \`#seq\`（用 \`read_board{seqs:[...]}\` 读取）；同伴互交只 \`@\` 下一步目标（禁 CC \`@coordinator\`），仅最终 \`[done]\`、可运行 \`[checkpoint]\` 或 \`[blocked]\` 时 \`@coordinator\`。
- **同回合汇报 + \`swarm_wait\`：** 汇报后必须在**同一轮**先调 \`post_message\` 再调 \`swarm_wait\`（内核自动钳制已读 \`#seq\` 游标，\`since\` 可省略或传实际已读最大 \`#seq\`）。
- **检查点与视觉证据：** 落地可运行入口发 \`[checkpoint]\`；UI 截图附 \`Screenshot: <路径> | <10字内说明>\`。
${workspaceRule}
- **中文汇报：** 用简洁简体中文汇报，保留精确路径、符号与命令输出。`;
}
function mountWorkerProtocolText(workerCtx, staticProtocol) {
  const disposeSection = workerCtx.systemPrompt.section({
    name: PROMPT_SECTION_NAME,
    order: PROMPT_SECTION_ORDER,
    interpolate: false,
    text: staticProtocol
  });
  return () => {
    disposeSection();
  };
}
function installWorkerPrompt(workerCtx, descriptor, _getState) {
  return mountWorkerProtocolText(workerCtx, buildWorkerProtocol(descriptor));
}

// src/modules/prompt/index.ts
var PROMPT_MODULE_ID = "prompt";
var PROMPT_TOKEN = createServiceToken("swarm.prompt");
function bindScopedCleanup(rawDispose, scope, registerCleanup) {
  let disposed = false;
  let untrack;
  const idempotentDispose = () => {
    if (disposed) return;
    disposed = true;
    untrack?.();
    untrack = void 0;
    rawDispose();
  };
  if (registerCleanup !== void 0) {
    untrack = registerCleanup(scope, idempotentDispose);
  }
  return idempotentDispose;
}
function createPromptService(deps) {
  const events = deps?.events;
  const registerCleanup = deps?.registerCleanup;
  const enrichPrompt = async (input) => {
    if (events === void 0) {
      return input.basePrompt;
    }
    const enriched = await events.waterfall(
      "prompt:enrich",
      input,
      (finalInput) => finalInput.basePrompt
    );
    return typeof enriched === "string" && enriched.trim().length > 0 ? enriched : input.basePrompt;
  };
  const resolveCoordinatorProtocol = async (sessionId, options) => {
    const basePrompt = buildCoordinatorProtocol(options);
    return await enrichPrompt({
      sessionId,
      role: "coordinator",
      memberName: "coordinator",
      basePrompt
    });
  };
  const resolveWorkerProtocol = async (sessionId, descriptor) => {
    const basePrompt = buildWorkerProtocol(descriptor);
    return await enrichPrompt({
      sessionId,
      role: descriptor.role,
      memberName: descriptor.name,
      basePrompt
    });
  };
  return {
    buildCoordinatorProtocol,
    buildWorkerProtocol,
    formatStateContext,
    enrichPrompt,
    resolveCoordinatorProtocol,
    resolveWorkerProtocol,
    installCoordinator(req) {
      const targetScope = req.scope ?? sessionScopeId(req.sessionId);
      const rawDispose = mountCoordinatorPromptText(
        req.rootCtx,
        buildCoordinatorProtocol(req.options),
        req.getState
      );
      return bindScopedCleanup(rawDispose, targetScope, registerCleanup);
    },
    async installCoordinatorEnriched(req) {
      const targetScope = req.scope ?? sessionScopeId(req.sessionId);
      const staticProtocol = await resolveCoordinatorProtocol(req.sessionId, req.options);
      const rawDispose = mountCoordinatorPromptText(req.rootCtx, staticProtocol, req.getState);
      return bindScopedCleanup(rawDispose, targetScope, registerCleanup);
    },
    installWorker(req) {
      const targetScope = req.scope ?? workerScopeId(req.sessionId, req.descriptor.name);
      const rawDispose = mountWorkerProtocolText(
        req.workerCtx,
        buildWorkerProtocol(req.descriptor)
      );
      return bindScopedCleanup(rawDispose, targetScope, registerCleanup);
    },
    async installWorkerEnriched(req) {
      const targetScope = req.scope ?? workerScopeId(req.sessionId, req.descriptor.name);
      const staticProtocol = await resolveWorkerProtocol(req.sessionId, req.descriptor);
      const rawDispose = mountWorkerProtocolText(req.workerCtx, staticProtocol);
      return bindScopedCleanup(rawDispose, targetScope, registerCleanup);
    }
  };
}
function createPromptModule() {
  return {
    id: PROMPT_MODULE_ID,
    dependsOn: [],
    description: "KV-cache-stable coordinator & worker SystemPrompt builders with LLMnotBook state projection",
    setup(kctx) {
      const service = createPromptService({
        events: kctx.events,
        registerCleanup: (scope, cleanup) => kctx.registerCleanup(scope, cleanup)
      });
      kctx.provide(PROMPT_TOKEN, service);
    }
  };
}

// src/modules/shadow-verify/batch.ts
import { existsSync as existsSync15, mkdirSync as mkdirSync10, rmSync as rmSync11, writeFileSync as writeFileSync10 } from "node:fs";
import { dirname as dirname12, join as join18 } from "node:path";

// src/modules/workspace/manager.ts
import { copyFileSync as copyFileSync2, existsSync as existsSync12, lstatSync as lstatSync5, mkdirSync as mkdirSync8, readdirSync as readdirSync5, rmSync as rmSync9, unlinkSync as unlinkSync2 } from "node:fs";
import { dirname as dirname9, join as join14, resolve as resolve10, win32 } from "node:path";

// src/modules/workspace/git-local.ts
import { execFile as execFile6 } from "node:child_process";
import {
  copyFileSync,
  existsSync as existsSync7,
  lstatSync as lstatSync2,
  mkdirSync as mkdirSync5,
  mkdtempSync,
  readFileSync as readFileSync6,
  rmSync as rmSync5,
  statSync as statSync3,
  utimesSync,
  writeFileSync as writeFileSync5
} from "node:fs";
import { tmpdir as tmpdir2 } from "node:os";
import { dirname as dirname6, join as join8, resolve as resolve5 } from "node:path";

// src/modules/workspace/lock.ts
import { createHash, randomBytes as randomBytes4 } from "node:crypto";
import {
  chmodSync,
  lstatSync,
  mkdirSync as mkdirSync3,
  readFileSync as readFileSync4,
  readdirSync as readdirSync2,
  renameSync as renameSync3,
  rmSync as rmSync3,
  rmdirSync,
  statSync as statSync2,
  writeFileSync as writeFileSync3
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname as dirname4, isAbsolute as isAbsolute2, join as join6, relative, resolve as resolve4 } from "node:path";

// src/modules/workspace/types.ts
var SWARM_WORKTREE_DIR = ".dsh-swarm";
var WORKTREES_SUBDIR = "worktrees";
var ROLLBACKS_SUBDIR = "rollbacks";
var SLOT_REGISTRY_FILE = ".wt-slots.json";
var UNTRACKED_MANIFEST_PREFIX = ".wt-untracked-";
var UNTRACKED_BASE_PREFIX = ".wt-base-";
var MAX_UNTRACKED_COPY_BYTES = 2 * 1024 * 1024;
var MAX_PREVIEW_DIFF_CHARS = 64 * 1024;
var DEFAULT_MAX_SLOTS = 16;
var MAX_NODE_MODULES_DEPTH = 2;
var MAX_SYMLINK_DEPTH = 16;
var SAFE_WORKTREE_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
var SAFE_LAND_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
var SAFE_BACKUP_FILE_RE = /^[0-9]+\.bak$/;
var SAFE_SLOT_NAME_RE = /^slot-[1-9][0-9]{0,3}$/;
var SAFE_GIT_SHA_RE2 = /^[0-9a-f]{40,64}$/i;
var SAFE_REPO_HASH_RE = /^[0-9a-f]{8,32}$/i;

// src/modules/workspace/lock.ts
var repoLocks = /* @__PURE__ */ new Map();
function resolveManagedWorktreeRoots(rootCwd) {
  const resolvedRootCwd = resolve4(rootCwd);
  const isWslMount = process.platform === "linux" && /^\/mnt\/[a-z](?:\/|$)/i.test(resolvedRootCwd);
  if (!isWslMount) {
    return { rootCwd: resolvedRootCwd, nativeWtRoot: null };
  }
  const cacheBase = process.env.XDG_CACHE_HOME && isAbsolute2(process.env.XDG_CACHE_HOME) ? process.env.XDG_CACHE_HOME : tmpdir();
  const hash = createHash("sha256").update(resolvedRootCwd).digest("hex").slice(0, 16);
  return {
    rootCwd: resolvedRootCwd,
    nativeWtRoot: join6(cacheBase, "dsh-swarm", "wt", hash)
  };
}
function resolveWorktreesBaseDir(rootCwd) {
  const roots = resolveManagedWorktreeRoots(rootCwd);
  return roots.nativeWtRoot !== null ? join6(roots.nativeWtRoot, WORKTREES_SUBDIR) : join6(roots.rootCwd, SWARM_WORKTREE_DIR, WORKTREES_SUBDIR);
}
async function withRepoLock(rootCwd, fn) {
  const key = cmpPath(resolve4(rootCwd));
  const prev = repoLocks.get(key) ?? Promise.resolve();
  let release;
  const gate = new Promise((r) => {
    release = r;
  });
  const chain = prev.then(() => gate, () => gate);
  repoLocks.set(key, chain);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (repoLocks.get(key) === chain) {
      repoLocks.delete(key);
    }
  }
}
function sha256Buffer(buf) {
  return createHash("sha256").update(buf).digest("hex");
}
function sha256File(filePath) {
  try {
    return sha256Buffer(readFileSync4(filePath));
  } catch {
    return void 0;
  }
}
function toPosixRel(relPath) {
  return relPath.replace(/\\/g, "/");
}
function normalizeSlashes(p) {
  return p.replace(/^\\\\\?\\/, "").replace(/\\/g, "/");
}
function cmpPath(p) {
  const stripped = normalizeSlashes(p).replace(/\/+$/, "");
  return process.platform === "win32" ? stripped.toLowerCase() : stripped;
}
function isInsideRoot(candidate, root) {
  const c = cmpPath(candidate);
  const r = cmpPath(root);
  return c === r || c.startsWith(`${r}/`);
}
function isForbiddenWinPath(rawPath) {
  if (rawPath.includes("\0")) return true;
  const stripped = rawPath.replace(/^(?:\\\\\?\\|\/\/\?\/)(?=[A-Za-z]:[\\/])/, "");
  if (stripped.startsWith("\\\\") || stripped.startsWith("//")) return true;
  const afterDrive = /^[A-Za-z]:/.test(stripped) ? stripped.slice(2) : stripped;
  return afterDrive.includes(":");
}
function lstatExists(targetPath) {
  try {
    lstatSync(targetPath);
    return true;
  } catch {
    return false;
  }
}
function assertSafeWorktreeName(workerName) {
  if (!SAFE_WORKTREE_NAME_RE.test(workerName)) {
    throw new Error(`dsh-swarm: 非法工作树成员名称 "${workerName}"`);
  }
}
function assertSafeLandId(landId) {
  if (!SAFE_LAND_ID_RE.test(landId)) {
    throw new Error(`dsh-swarm: 非法合入记录编号 "${landId}"`);
  }
}
function generateLandId() {
  return `land-${Date.now()}-${randomBytes4(4).toString("hex")}`;
}
function normalizeRepoRelativePath(rootCwd, rawPath) {
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes("\0")) {
    throw new Error(`dsh-swarm: 非法相对路径 "${rawPath}"`);
  }
  if (isForbiddenWinPath(trimmed) || isAbsolute2(trimmed) || /^[A-Za-z]:/.test(trimmed)) {
    throw new Error(`dsh-swarm: 禁止绝对或设备路径 "${rawPath}"`);
  }
  const posix = toPosixRel(trimmed).replace(/^\.\//, "").replace(/\/+$/, "");
  if (!posix || posix === ".") {
    throw new Error(`dsh-swarm: 非法相对路径 "${rawPath}"`);
  }
  const segments = posix.split("/");
  if (segments.some((seg) => seg === "" || seg === "." || seg === "..")) {
    throw new Error(`dsh-swarm: 路径包含越界或非法段 "${rawPath}"`);
  }
  if (segments[0] === ".git" || segments[0] === SWARM_WORKTREE_DIR || segments[0] === "node_modules") {
    throw new Error(`dsh-swarm: 禁止操作内部受保护目录 "${rawPath}"`);
  }
  const resolvedRoot = resolve4(rootCwd);
  const resolvedTarget = resolve4(resolvedRoot, posix);
  if (!isInsideRoot(resolvedTarget, resolvedRoot) || cmpPath(resolvedTarget) === cmpPath(resolvedRoot)) {
    throw new Error(`dsh-swarm: 路径越界仓库根目录 "${rawPath}"`);
  }
  return posix;
}
function isBinaryBuffer(buf) {
  return buf.subarray(0, 8192).includes(0);
}
function buffersMatchContent(a, b) {
  if (a.equals(b)) return true;
  if (isBinaryBuffer(a) || isBinaryBuffer(b)) return false;
  return a.toString("utf8").replace(/\r\n/g, "\n") === b.toString("utf8").replace(/\r\n/g, "\n");
}
function getFileMode(filePath) {
  try {
    return statSync2(filePath).mode & 511;
  } catch {
    return void 0;
  }
}
function writeFileAtomic(dstPath, buf, mode) {
  mkdirSync3(dirname4(dstPath), { recursive: true });
  const tmpName = `${dstPath}.dsh-tmp-${process.pid}-${randomBytes4(4).toString("hex")}`;
  let renamed = false;
  try {
    writeFileSync3(tmpName, buf);
    if (mode !== void 0 && process.platform !== "win32") {
      try {
        chmodSync(tmpName, mode);
      } catch {
      }
    }
    renameSync3(tmpName, dstPath);
    renamed = true;
  } catch (err) {
    if (lstatExists(tmpName)) {
      try {
        rmSync3(tmpName, { force: true });
      } catch {
      }
    }
    if (!renamed) throw err;
  }
}
function removeEmptyParentDirs(rootCwd, filePath) {
  const resolvedRoot = resolve4(rootCwd);
  let dir = dirname4(resolve4(filePath));
  while (isInsideRoot(dir, resolvedRoot) && cmpPath(dir) !== cmpPath(resolvedRoot)) {
    const rel = toPosixRel(relative(resolvedRoot, dir));
    if (!rel || rel === ".git" || rel.startsWith(".git/") || rel === SWARM_WORKTREE_DIR || rel.startsWith(`${SWARM_WORKTREE_DIR}/`)) {
      break;
    }
    try {
      if (readdirSync2(dir).length > 0) break;
      rmdirSync(dir);
    } catch {
      break;
    }
    dir = dirname4(dir);
  }
}

// src/modules/workspace/manifest.ts
import { existsSync as existsSync6, mkdirSync as mkdirSync4, readFileSync as readFileSync5, readdirSync as readdirSync3, rmSync as rmSync4, writeFileSync as writeFileSync4 } from "node:fs";
import { dirname as dirname5, join as join7 } from "node:path";
function manifestPath(rootCwd, workerName) {
  assertSafeWorktreeName(workerName);
  return join7(rootCwd, SWARM_WORKTREE_DIR, `${UNTRACKED_MANIFEST_PREFIX}${workerName}.json`);
}
function baseSnapshotDir(rootCwd, workerName) {
  assertSafeWorktreeName(workerName);
  return join7(rootCwd, SWARM_WORKTREE_DIR, `${UNTRACKED_BASE_PREFIX}${workerName}`);
}
function baseSnapshotFile(rootCwd, workerName, sha256) {
  return join7(baseSnapshotDir(rootCwd, workerName), sha256);
}
function slotRegistryPath(rootCwd) {
  return join7(rootCwd, SWARM_WORKTREE_DIR, SLOT_REGISTRY_FILE);
}
function rollbacksDir(rootCwd) {
  return join7(rootCwd, SWARM_WORKTREE_DIR, ROLLBACKS_SUBDIR);
}
function rollbackBundleDir(rootCwd, landId) {
  assertSafeLandId(landId);
  return join7(rollbacksDir(rootCwd), landId);
}
function readUntrackedManifest(rootCwd, workerName) {
  if (!SAFE_WORKTREE_NAME_RE.test(workerName)) return void 0;
  const file = manifestPath(rootCwd, workerName);
  if (!existsSync6(file)) return void 0;
  try {
    return JSON.parse(readFileSync5(file, "utf8"));
  } catch {
    return void 0;
  }
}
function writeUntrackedManifest(rootCwd, workerName, manifest) {
  const file = manifestPath(rootCwd, workerName);
  mkdirSync4(dirname5(file), { recursive: true });
  writeFileSync4(file, JSON.stringify(manifest, null, 2), "utf8");
}
function removeUntrackedManifest(rootCwd, workerName) {
  if (!SAFE_WORKTREE_NAME_RE.test(workerName)) return;
  const file = manifestPath(rootCwd, workerName);
  try {
    if (lstatExists(file)) rmSync4(file, { force: true });
  } catch {
  }
  const snapDir = baseSnapshotDir(rootCwd, workerName);
  try {
    if (lstatExists(snapDir)) rmSync4(snapDir, { recursive: true, force: true });
  } catch {
  }
}
function readSlotRegistry(rootCwd) {
  const file = slotRegistryPath(rootCwd);
  if (!existsSync6(file)) return { slots: {} };
  try {
    const parsed = JSON.parse(readFileSync5(file, "utf8"));
    if (parsed && typeof parsed.slots === "object" && parsed.slots !== null) {
      return { slots: { ...parsed.slots } };
    }
  } catch {
  }
  return { slots: {} };
}
function writeSlotRegistry(rootCwd, registry) {
  const file = slotRegistryPath(rootCwd);
  mkdirSync4(dirname5(file), { recursive: true });
  writeFileSync4(file, JSON.stringify(registry, null, 2), "utf8");
}
function findWorkerForSlot(rootCwd, slotName) {
  const owner = readSlotRegistry(rootCwd).slots[slotName];
  return typeof owner === "string" && owner.length > 0 ? owner : void 0;
}
function findSlotForWorker(rootCwd, workerName) {
  for (const [slot, owner] of Object.entries(readSlotRegistry(rootCwd).slots)) {
    if (owner === workerName) return slot;
  }
  return void 0;
}
function allocateSlot(rootCwd, workerName, maxSlots) {
  const slots = { ...readSlotRegistry(rootCwd).slots };
  for (const [slot, owner] of Object.entries(slots)) {
    if (owner === workerName && SAFE_SLOT_NAME_RE.test(slot)) return slot;
  }
  for (let i = 1; i <= maxSlots; i += 1) {
    const candidate = `slot-${i}`;
    const owner = slots[candidate];
    if (owner === void 0 || owner === null) {
      slots[candidate] = workerName;
      writeSlotRegistry(rootCwd, { slots });
      return candidate;
    }
  }
  return null;
}
function releaseSlot2(rootCwd, slotName, workerName) {
  if (!SAFE_SLOT_NAME_RE.test(slotName)) return;
  const reg = readSlotRegistry(rootCwd);
  if (!Object.hasOwn(reg.slots, slotName)) return;
  const currentOwner = reg.slots[slotName];
  if (workerName !== void 0 && currentOwner !== workerName && currentOwner !== null) return;
  writeSlotRegistry(rootCwd, { slots: { ...reg.slots, [slotName]: null } });
}
function deleteSlotEntry(rootCwd, slotName) {
  if (!SAFE_SLOT_NAME_RE.test(slotName)) return;
  const reg = readSlotRegistry(rootCwd);
  if (!Object.hasOwn(reg.slots, slotName)) return;
  const slots = { ...reg.slots };
  delete slots[slotName];
  writeSlotRegistry(rootCwd, { slots });
}
function readRollbackManifest(rootCwd, landId) {
  if (!SAFE_LAND_ID_RE.test(landId)) return void 0;
  const file = join7(rollbackBundleDir(rootCwd, landId), "manifest.json");
  if (!existsSync6(file)) return void 0;
  try {
    return JSON.parse(readFileSync5(file, "utf8"));
  } catch {
    return void 0;
  }
}
function writeRollbackManifest(rootCwd, manifest) {
  const dir = rollbackBundleDir(rootCwd, manifest.landId);
  mkdirSync4(dir, { recursive: true });
  writeFileAtomic(join7(dir, "manifest.json"), Buffer.from(JSON.stringify(manifest, null, 2), "utf8"));
}
function toRollbackEntry(manifest) {
  return {
    landId: manifest.landId,
    member: manifest.member,
    landedAt: manifest.landedAt,
    files: [...manifest.files],
    ...manifest.rolledBack ? { rolledBack: true } : {},
    ...manifest.rolledBackAt !== void 0 ? { rolledBackAt: manifest.rolledBackAt } : {}
  };
}
function listRollbackEntries(rootCwd) {
  const base = rollbacksDir(rootCwd);
  if (!existsSync6(base)) return [];
  const out = [];
  for (const entry of readdirSync3(base, { withFileTypes: true })) {
    if (!entry.isDirectory() || !SAFE_LAND_ID_RE.test(entry.name)) continue;
    const manifest = readRollbackManifest(rootCwd, entry.name);
    if (manifest !== void 0) out.push(toRollbackEntry(manifest));
  }
  out.sort((a, b) => b.landedAt - a.landedAt);
  return out;
}
function readRollbackEntry(rootCwd, landId) {
  const manifest = readRollbackManifest(rootCwd, landId);
  return manifest !== void 0 ? toRollbackEntry(manifest) : void 0;
}

// src/modules/workspace/git-local.ts
async function runGit(cwd, args, inputOrOpts) {
  const opts = typeof inputOrOpts === "string" || Buffer.isBuffer(inputOrOpts) ? { input: inputOrOpts } : inputOrOpts ?? {};
  return new Promise((resolvePromise) => {
    const child = execFile6(
      "git",
      ["-c", "core.quotepath=false", ...args],
      {
        cwd,
        windowsHide: true,
        maxBuffer: 32 * 1024 * 1024,
        encoding: "utf8",
        ...opts.env ? { env: opts.env } : {}
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolvePromise({ code: 0, stdout: stdout ?? "", stderr: stderr ?? "" });
          return;
        }
        const err = error;
        resolvePromise({
          code: typeof err.code === "number" ? err.code : 1,
          stdout: stdout ?? "",
          stderr: stderr || err.message
        });
      }
    );
    if (opts.input !== void 0 && child.stdin) {
      child.stdin.end(opts.input);
    }
  });
}
async function runGitBinary(cwd, args, env) {
  return new Promise((resolvePromise) => {
    execFile6(
      "git",
      ["-c", "core.quotepath=false", ...args],
      {
        cwd,
        windowsHide: true,
        maxBuffer: 64 * 1024 * 1024,
        encoding: "buffer",
        ...env ? { env } : {}
      },
      (error, stdout, stderr) => {
        const outBuf = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout ?? "");
        const errStr = Buffer.isBuffer(stderr) ? stderr.toString("utf8") : String(stderr ?? "");
        if (!error) {
          resolvePromise({ code: 0, stdout: outBuf, stderr: errStr });
          return;
        }
        const err = error;
        resolvePromise({
          code: typeof err.code === "number" ? err.code : 1,
          stdout: outBuf,
          stderr: errStr || err.message
        });
      }
    );
  });
}
async function withTempGitIndex(workspacePath, fn) {
  const tmpDir = mkdtempSync(join8(tmpdir2(), "dsh-swarm-idx-"));
  const tmpIndex = join8(tmpDir, "index");
  try {
    const idxRes = await runGit(workspacePath, ["rev-parse", "--git-path", "index"]);
    if (idxRes.code === 0 && idxRes.stdout.trim().length > 0) {
      const realIndexPath = resolve5(workspacePath, idxRes.stdout.trim());
      if (existsSync7(realIndexPath)) {
        const realSt = statSync3(realIndexPath);
        copyFileSync(realIndexPath, tmpIndex);
        utimesSync(tmpIndex, realSt.atime, realSt.mtime);
      }
    }
    const indexEnv = { ...process.env, GIT_INDEX_FILE: tmpIndex };
    return await fn(indexEnv);
  } finally {
    try {
      rmSync5(tmpDir, { recursive: true, force: true });
    } catch {
    }
  }
}
function parseNameStatusZ(stdout) {
  const tokens = stdout.split("\0");
  if (tokens.length > 0 && tokens[tokens.length - 1] === "") tokens.pop();
  const ops = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const statusTok = tokens[i];
    if (!statusTok) continue;
    const code = statusTok[0];
    if (code === "R" || code === "C") {
      const oldPath = tokens[i + 1] ?? "";
      const newPath = tokens[i + 2] ?? "";
      i += 2;
      if (newPath) ops.push({ code, oldPath, newPath });
    } else {
      const filePath = tokens[i + 1] ?? "";
      i += 1;
      if (filePath) ops.push({ code, oldPath: filePath, newPath: filePath });
    }
  }
  return ops;
}
async function ensureGitExclude(rootCwd) {
  const res = await runGit(rootCwd, ["rev-parse", "--git-common-dir"]);
  if (res.code !== 0) return;
  const gitCommonDir = resolve5(rootCwd, res.stdout.trim());
  const infoDir = join8(gitCommonDir, "info");
  const excludePath = join8(infoDir, "exclude");
  mkdirSync5(infoDir, { recursive: true });
  const existing = existsSync7(excludePath) ? readFileSync6(excludePath, "utf8") : "";
  const lines = existing.split(/\r?\n/).map((l) => l.trim());
  if (lines.includes(`${SWARM_WORKTREE_DIR}/`) || lines.includes(SWARM_WORKTREE_DIR)) return;
  const suffix = existing.length > 0 && !existing.endsWith("\n") ? "\n" : "";
  writeFileSync5(excludePath, `${existing}${suffix}${SWARM_WORKTREE_DIR}/
`, "utf8");
}
async function snapshotTrackedWorkingTree(rootCwd, headSha) {
  const dirtyStatus = await runGit(rootCwd, ["status", "--porcelain", "--untracked-files=no"]);
  const hasDirtyTracked = dirtyStatus.code === 0 && dirtyStatus.stdout.trim().length > 0;
  let stash = await runGit(rootCwd, [
    "-c",
    "user.name=dsh-swarm",
    "-c",
    "user.email=dsh-swarm@local",
    "stash",
    "create"
  ]);
  for (let attempt = 0; attempt < 3 && stash.code !== 0; attempt += 1) {
    await new Promise((r) => setTimeout(r, 50 * (attempt + 1)));
    stash = await runGit(rootCwd, [
      "-c",
      "user.name=dsh-swarm",
      "-c",
      "user.email=dsh-swarm@local",
      "stash",
      "create"
    ]);
  }
  if (hasDirtyTracked && stash.code !== 0) {
    return {
      ok: false,
      reason: `git stash create 失败（未静默丢弃未提交改动）：${stash.stderr.trim()}`
    };
  }
  const baseSha = stash.code === 0 && stash.stdout.trim().length > 0 ? stash.stdout.trim() : headSha;
  return { ok: true, baseSha };
}
async function copySmallUntrackedFiles(rootCwd, targetDir, onCopied) {
  const copiedFiles = {};
  const untracked = await runGit(rootCwd, ["ls-files", "--others", "--exclude-standard", "-z"]);
  if (untracked.code !== 0 || untracked.stdout.length === 0) return copiedFiles;
  const items = untracked.stdout.split("\0").filter(Boolean);
  for (const item of items) {
    const relPosix = toPosixRel(item);
    if (relPosix.startsWith(`${SWARM_WORKTREE_DIR}/`) || relPosix === SWARM_WORKTREE_DIR) continue;
    if (relPosix === "node_modules" || relPosix.startsWith("node_modules/") || relPosix.includes("/node_modules/")) continue;
    const srcFile = join8(rootCwd, item);
    const dstFile = join8(targetDir, item);
    try {
      const st = lstatSync2(srcFile);
      if (!st.isFile() || st.size > MAX_UNTRACKED_COPY_BYTES) continue;
      mkdirSync5(dirname6(dstFile), { recursive: true });
      copyFileSync(srcFile, dstFile);
      const hash = sha256File(dstFile);
      if (hash !== void 0) {
        copiedFiles[relPosix] = hash;
        onCopied?.(relPosix, dstFile, hash);
      }
    } catch {
    }
  }
  return copiedFiles;
}
async function inspectWorktreeChanges(rootCwd, workerName, workspacePath, explicitBaseSha) {
  const manifest = readUntrackedManifest(rootCwd, workerName);
  let baseSha = explicitBaseSha ?? manifest?.baseSha;
  if (!baseSha) {
    const headRes = await runGit(workspacePath, ["rev-parse", "--verify", "HEAD"]);
    if (headRes.code !== 0) {
      return {
        ok: false,
        summary: `无法解析工作树 ${workerName} 的基准提交`,
        conflict: headRes.stderr.trim()
      };
    }
    baseSha = headRes.stdout.trim();
  }
  if (!SAFE_GIT_SHA_RE2.test(baseSha)) {
    return {
      ok: false,
      summary: `非法的基准提交 SHA：${baseSha}`,
      conflict: "Invalid baseSha format"
    };
  }
  const untracked = await runGit(workspacePath, ["ls-files", "--others", "--exclude-standard", "-z"]);
  const copiedHashes = manifest?.files ?? {};
  const brandNewToStage = [];
  const modifiedPreExisting = [];
  if (untracked.code === 0 && untracked.stdout.length > 0) {
    const items = untracked.stdout.split("\0").filter(Boolean);
    for (const item of items) {
      const relPosix = toPosixRel(item);
      if (relPosix === "node_modules" || relPosix.startsWith("node_modules/") || relPosix.includes("/node_modules/")) continue;
      if (relPosix === SWARM_WORKTREE_DIR || relPosix.startsWith(`${SWARM_WORKTREE_DIR}/`)) continue;
      const initialHash = copiedHashes[relPosix];
      if (initialHash === void 0) {
        if (manifest === void 0 && existsSync7(join8(rootCwd, item))) {
          modifiedPreExisting.push(item);
        } else {
          brandNewToStage.push(item);
        }
      } else {
        const currentWtHash = sha256File(join8(workspacePath, item));
        if (currentWtHash !== void 0 && currentWtHash !== initialHash) {
          modifiedPreExisting.push(item);
        }
      }
    }
  }
  return { ok: true, baseSha, brandNewToStage, modifiedPreExisting, manifest };
}
async function stageBrandNewInTempIndex(workspacePath, indexEnv, brandNewToStage) {
  if (brandNewToStage.length === 0) return { ok: true };
  const addRes = await runGit(workspacePath, ["add", "-N", "--", ...brandNewToStage], { env: indexEnv });
  if (addRes.code !== 0) {
    return {
      ok: false,
      summary: `git add -N（临时索引）失败：${addRes.stderr.trim()}`,
      conflict: addRes.stderr.trim()
    };
  }
  return { ok: true };
}

// src/modules/workspace/git-wsl.ts
import { createHash as createHash2, randomBytes as randomBytes5 } from "node:crypto";
import { lstatSync as lstatSync3, mkdtempSync as mkdtempSync2, readFileSync as readFileSync7, rmSync as rmSync6 } from "node:fs";
import { tmpdir as tmpdir3 } from "node:os";
import { join as join9, resolve as resolve7 } from "node:path";

// src/modules/workspace/tar.ts
import { chmodSync as chmodSync2, mkdirSync as mkdirSync6, writeFileSync as writeFileSync6 } from "node:fs";
import { dirname as dirname7, resolve as resolve6 } from "node:path";
function validateSafeArchiveRelPosix(rawPath) {
  const norm = rawPath.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "").trim();
  if (!norm || norm.includes("\0") || norm.startsWith("/") || /^[A-Za-z]:/.test(norm)) return null;
  const parts = norm.split("/");
  if (parts.some((p) => p === "" || p === "." || p === ".." || p.includes(":"))) return null;
  if (parts[0] === ".git" || parts[0] === SWARM_WORKTREE_DIR || parts[0] === "node_modules") return null;
  return norm;
}
function writeOctalField(header, offset, length, value) {
  const oct = Math.max(0, Math.trunc(value)).toString(8);
  const padded = oct.padStart(length - 1, "0").slice(-(length - 1));
  header.write(padded, offset, length - 1, "ascii");
  header[offset + length - 1] = 0;
}
function finalizeTarHeader(header) {
  header.fill(32, 148, 156);
  let sum = 0;
  for (let i = 0; i < 512; i += 1) sum += header[i];
  header.write(sum.toString(8).padStart(6, "0").slice(-6), 148, 6, "ascii");
  header[154] = 0;
  header[155] = 32;
}
function pad512(buf) {
  const rem = buf.byteLength % 512;
  return rem === 0 ? buf : Buffer.concat([buf, Buffer.alloc(512 - rem)]);
}
function buildPaxHeaderRecord(key, value) {
  const body = `${key}=${value}
`;
  let len = Buffer.byteLength(body, "utf8") + 2;
  while (true) {
    const candidate = `${len} ${body}`;
    const actual = Buffer.byteLength(candidate, "utf8");
    if (actual === len) return Buffer.from(candidate, "utf8");
    len = actual;
  }
}
function createUstarHeader(name2, size, mode, typeflag) {
  const h = Buffer.alloc(512);
  Buffer.from(name2, "utf8").subarray(0, 100).copy(h, 0);
  writeOctalField(h, 100, 8, mode & 4095);
  writeOctalField(h, 108, 8, 0);
  writeOctalField(h, 116, 8, 0);
  writeOctalField(h, 124, 12, size);
  writeOctalField(h, 136, 12, Math.floor(Date.now() / 1e3));
  h[156] = typeflag.charCodeAt(0);
  h.write("ustar\0", 257, 6, "ascii");
  h.write("00", 263, 2, "ascii");
  finalizeTarHeader(h);
  return h;
}
function buildTarArchive(entries) {
  const chunks = [];
  for (const entry of entries) {
    const rel = entry.relPosix.replace(/\\/g, "/").replace(/^\.\//, "");
    const nameBytes = Buffer.from(rel, "utf8");
    const needsPax = nameBytes.byteLength > 100 || nameBytes.some((b) => b >= 128);
    const fallbackName = needsPax ? `pax-${sha256Buffer(nameBytes).slice(0, 12)}` : rel;
    if (needsPax) {
      const paxPayload = buildPaxHeaderRecord("path", rel);
      chunks.push(createUstarHeader(`PaxHeaders/${fallbackName}`, paxPayload.byteLength, 420, "x"));
      chunks.push(pad512(paxPayload));
    }
    chunks.push(createUstarHeader(fallbackName, entry.buf.byteLength, entry.mode ?? 420, "0"));
    if (entry.buf.byteLength > 0) chunks.push(pad512(entry.buf));
  }
  chunks.push(Buffer.alloc(1024));
  return Buffer.concat(chunks);
}
function parsePaxRecords(buf) {
  const out = {};
  let pos = 0;
  while (pos < buf.byteLength) {
    const sp = buf.indexOf(32, pos);
    if (sp <= pos) break;
    const len = Number(buf.subarray(pos, sp).toString("ascii"));
    if (!Number.isInteger(len) || len <= 0 || pos + len > buf.byteLength) break;
    const recBuf = buf.subarray(pos, pos + len);
    const eq = recBuf.indexOf(61);
    if (eq > sp - pos) {
      const key = recBuf.subarray(sp - pos + 1, eq).toString("utf8");
      const val = recBuf.subarray(eq + 1).toString("utf8").replace(/\n$/, "");
      out[key] = val;
    }
    pos += len;
  }
  return out;
}
function extractTarArchiveToDir(tarBuf, destDir) {
  const resolvedDest = resolve6(destDir);
  mkdirSync6(resolvedDest, { recursive: true });
  const extracted = [];
  let offset = 0;
  let nextPaxPath;
  let nextGnuLongName;
  while (offset + 512 <= tarBuf.byteLength) {
    const header = tarBuf.subarray(offset, offset + 512);
    offset += 512;
    if (header.every((b) => b === 0)) break;
    const sizeStr = header.subarray(124, 136).toString("ascii").replace(/\0.*$/, "").trim();
    const size = sizeStr ? parseInt(sizeStr, 8) : 0;
    if (!Number.isFinite(size) || size < 0) break;
    const modeStr = header.subarray(100, 108).toString("ascii").replace(/\0.*$/, "").trim();
    const mode = modeStr ? parseInt(modeStr, 8) : 420;
    const typeflag = String.fromCharCode(header[156] || 48);
    const rawName = header.subarray(0, 100).toString("utf8").replace(/\0.*$/, "");
    const prefix = header.subarray(345, 500).toString("utf8").replace(/\0.*$/, "");
    const data = tarBuf.subarray(offset, offset + size);
    offset += Math.ceil(size / 512) * 512;
    if (typeflag === "x") {
      const recs = parsePaxRecords(data);
      if (typeof recs.path === "string" && recs.path.length > 0) nextPaxPath = recs.path;
      continue;
    }
    if (typeflag === "L") {
      nextGnuLongName = data.toString("utf8").replace(/\0.*$/, "");
      continue;
    }
    if (typeflag === "g") continue;
    const fullName = nextPaxPath ?? nextGnuLongName ?? (prefix ? `${prefix}/${rawName}` : rawName);
    nextPaxPath = void 0;
    nextGnuLongName = void 0;
    if (typeflag !== "0" && typeflag !== "\0") continue;
    const safeRel = validateSafeArchiveRelPosix(fullName);
    if (!safeRel) continue;
    const targetPath = resolve6(resolvedDest, safeRel);
    const normTarget = process.platform === "win32" ? targetPath.toLowerCase() : targetPath;
    const normDest = process.platform === "win32" ? resolvedDest.toLowerCase() : resolvedDest;
    if (!normTarget.startsWith(`${normDest}${process.platform === "win32" ? "\\" : "/"}`)) continue;
    mkdirSync6(dirname7(targetPath), { recursive: true });
    writeFileSync6(targetPath, data);
    if (process.platform !== "win32" && Number.isFinite(mode) && mode > 0) {
      try {
        chmodSync2(targetPath, mode & 511);
      } catch {
      }
    }
    extracted.push(safeRel);
  }
  return extracted;
}

// src/modules/workspace/git-wsl.ts
function assertSafeSha(sha) {
  if (!SAFE_GIT_SHA_RE2.test(sha)) {
    throw new Error(`dsh-swarm: 非法 Git SHA "${sha}"`);
  }
}
function assertSafeRepoHash(repoHash) {
  if (!SAFE_REPO_HASH_RE.test(repoHash)) {
    throw new Error(`dsh-swarm: 非法仓库哈希 "${repoHash}"`);
  }
}
function computeRepoHash(rootCwd) {
  return createHash2("sha256").update(resolve7(rootCwd)).digest("hex").slice(0, 16);
}
function parseWslOps(stdout) {
  return parseNameStatusZ(stdout).map((op) => ({
    code: op.code === "R" ? "R" : op.code === "C" ? "C" : op.code === "A" ? "A" : op.code === "D" ? "D" : "M",
    oldPath: op.oldPath,
    newPath: op.newPath
  }));
}
async function resolveWslSafeBaseSha(rootCwd, explicitBaseSha) {
  if (explicitBaseSha && SAFE_GIT_SHA_RE2.test(explicitBaseSha)) return explicitBaseSha;
  const headRes = await runGitBinary(rootCwd, ["rev-parse", "--verify", "HEAD"]);
  if (headRes.code !== 0) {
    throw new Error(`dsh-swarm: 无法解析主仓 HEAD：${headRes.stderr.trim()}`);
  }
  const headSha = headRes.stdout.toString("utf8").trim();
  const dirtyRes = await runGitBinary(rootCwd, ["status", "--porcelain", "--untracked-files=no"]);
  const hasDirty = dirtyRes.code === 0 && dirtyRes.stdout.toString("utf8").trim().length > 0;
  const stashRes = await runGitBinary(rootCwd, [
    "-c",
    "user.name=dsh-swarm",
    "-c",
    "user.email=dsh-swarm@local",
    "stash",
    "create"
  ]);
  if (hasDirty && stashRes.code !== 0) {
    throw new Error(`dsh-swarm: git stash create 失败：${stashRes.stderr.trim()}`);
  }
  const stashSha = stashRes.stdout.toString("utf8").trim();
  return stashSha && SAFE_GIT_SHA_RE2.test(stashSha) ? stashSha : headSha;
}
async function collectSmallUntrackedEntries(rootCwd) {
  const entries = [];
  const hashes = {};
  const listRes = await runGitBinary(rootCwd, ["ls-files", "--others", "--exclude-standard", "-z"]);
  if (listRes.code !== 0 || listRes.stdout.byteLength === 0) return { entries, hashes };
  for (const raw of listRes.stdout.toString("utf8").split("\0").filter(Boolean)) {
    const safeRel = validateSafeArchiveRelPosix(raw);
    if (!safeRel) continue;
    const abs = join9(rootCwd, safeRel);
    try {
      const st = lstatSync3(abs);
      if (!st.isFile() || st.size > MAX_UNTRACKED_COPY_BYTES) continue;
      const buf = readFileSync7(abs);
      entries.push({ relPosix: safeRel, buf, mode: 420 });
      hashes[safeRel] = sha256Buffer(buf);
    } catch {
    }
  }
  return { entries, hashes };
}
async function createWslExt4Worktree(params) {
  assertSafeWorktreeName(params.workerName);
  const distro = assertSafeWslDistro(params.distro ?? DEFAULT_WSL_DISTRO);
  const repoHash = computeRepoHash(params.rootCwd);
  const baseSha = await resolveWslSafeBaseSha(params.rootCwd, params.baseSha);
  assertSafeSha(baseSha);
  const initScript = [
    "set -euo pipefail",
    WSL_CLEAN_ROOT_GUARD,
    'REPO_HASH="$1"; BASE_SHA="$2"',
    'BARE="$CLEAN_ROOT/wt-repos/$REPO_HASH.git"',
    'mkdir -p "$CLEAN_ROOT/wt-repos" "$CLEAN_ROOT/wt/$REPO_HASH"',
    'if [ ! -d "$BARE" ]; then git init --bare -q "$BARE"; fi',
    "HAS_BASE=0",
    'if git -C "$BARE" cat-file -e "${BASE_SHA}^{commit}" 2>/dev/null; then HAS_BASE=1; fi',
    'LATEST="$(git -C "$BARE" rev-parse --verify -q refs/dsh-swarm/latest 2>/dev/null || true)"',
    'printf "CLEAN_ROOT=%s\\nBARE=%s\\nHAS_BASE=%s\\nLATEST=%s\\n" "$CLEAN_ROOT" "$BARE" "$HAS_BASE" "$LATEST"'
  ].join("\n");
  const initRes = await runWslBash(distro, initScript, [repoHash, baseSha], { timeoutMs: 2e4 });
  if (initRes.code !== 0) {
    throw new Error(`dsh-swarm: 初始化 WSL2 ext4 裸仓失败：${initRes.stderr.trim()}`);
  }
  const kv = {};
  for (const line of initRes.stdout.toString("utf8").split(/\r?\n/)) {
    const eq = line.indexOf("=");
    if (eq > 0) kv[line.slice(0, eq)] = line.slice(eq + 1).trim();
  }
  const cleanRoot = kv.CLEAN_ROOT;
  const bareRepoPath = kv.BARE;
  const hasBase = kv.HAS_BASE === "1";
  const prevLatest = kv.LATEST && SAFE_GIT_SHA_RE2.test(kv.LATEST) ? kv.LATEST : void 0;
  if (!cleanRoot || !bareRepoPath) {
    throw new Error("dsh-swarm: WSL2 裸仓探针返回缺少 CLEAN_ROOT 或 BARE");
  }
  if (!hasBase) {
    const tmpRef = `refs/dsh-swarm/tmp-bundle-${randomBytes5(4).toString("hex")}`;
    const bundleDir = mkdtempSync2(join9(tmpdir3(), "dsh-wsl-bundle-"));
    const bundleWinPath = join9(bundleDir, "sync.bundle");
    try {
      const upd = await runGitBinary(params.rootCwd, ["update-ref", tmpRef, baseSha]);
      if (upd.code !== 0) {
        throw new Error(`dsh-swarm: 创建临时 bundle ref 失败：${upd.stderr.trim()}`);
      }
      let useIncremental = false;
      if (prevLatest && prevLatest !== baseSha) {
        const anc = await runGitBinary(params.rootCwd, ["merge-base", "--is-ancestor", prevLatest, baseSha]);
        if (anc.code === 0) useIncremental = true;
      }
      let bundleRes = useIncremental ? await runGitBinary(params.rootCwd, ["bundle", "create", bundleWinPath, `^${prevLatest}`, tmpRef]) : await runGitBinary(params.rootCwd, ["bundle", "create", bundleWinPath, tmpRef]);
      if (bundleRes.code !== 0 && useIncremental) {
        bundleRes = await runGitBinary(params.rootCwd, ["bundle", "create", bundleWinPath, tmpRef]);
      }
      if (bundleRes.code !== 0) {
        throw new Error(`dsh-swarm: git bundle create 失败：${bundleRes.stderr.trim()}`);
      }
      const bundleWslPath = windowsPathToWslPath(bundleWinPath);
      const fetchScript = [
        "set -euo pipefail",
        'BARE="$1"; BUNDLE="$2"; TMP_REF="$3"; BASE_SHA="$4"',
        'git -C "$BARE" fetch --quiet --force "$BUNDLE" "$TMP_REF:refs/dsh-swarm/bases/$BASE_SHA"',
        'git -C "$BARE" update-ref refs/dsh-swarm/latest "$BASE_SHA"'
      ].join("\n");
      let fetchRes = await runWslBash(distro, fetchScript, [bareRepoPath, bundleWslPath, tmpRef, baseSha], { timeoutMs: 6e4 });
      if (fetchRes.code !== 0 && useIncremental) {
        const fullRes = await runGitBinary(params.rootCwd, ["bundle", "create", bundleWinPath, tmpRef]);
        if (fullRes.code === 0) {
          fetchRes = await runWslBash(distro, fetchScript, [bareRepoPath, bundleWslPath, tmpRef, baseSha], { timeoutMs: 6e4 });
        }
      }
      if (fetchRes.code !== 0) {
        throw new Error(`dsh-swarm: WSL2 fetch git bundle 失败：${fetchRes.stderr.trim()}`);
      }
    } finally {
      await runGitBinary(params.rootCwd, ["update-ref", "-d", tmpRef]).catch(() => {
      });
      try {
        rmSync6(bundleDir, { recursive: true, force: true });
      } catch {
      }
    }
  }
  const wslWorkspacePath = `${cleanRoot}/wt/${repoHash}/${params.workerName}`;
  const wtScript = [
    "set -euo pipefail",
    'BARE="$1"; WT="$2"; BASE_SHA="$3"',
    'if [ -e "$WT" ] || [ -L "$WT" ]; then',
    '  find "$WT" -maxdepth 3 -type l -name node_modules -delete 2>/dev/null || true',
    '  git -C "$BARE" worktree remove --force "$WT" 2>/dev/null || rm -rf "$WT"',
    "fi",
    'git -C "$BARE" worktree prune',
    'git -C "$BARE" worktree add --quiet --detach "$WT" "$BASE_SHA"'
  ].join("\n");
  const wtRes = await runWslBash(distro, wtScript, [bareRepoPath, wslWorkspacePath, baseSha], { timeoutMs: 3e4 });
  if (wtRes.code !== 0) {
    throw new Error(`dsh-swarm: 创建 WSL2 ext4 worktree 失败：${wtRes.stderr.trim()}`);
  }
  let copiedFiles = {};
  const collected = params.untrackedFiles ? {
    entries: params.untrackedFiles.filter((e) => e.buf.byteLength <= MAX_UNTRACKED_COPY_BYTES),
    hashes: Object.fromEntries(
      params.untrackedFiles.filter((e) => e.buf.byteLength <= MAX_UNTRACKED_COPY_BYTES).map((e) => [e.relPosix, sha256Buffer(e.buf)])
    )
  } : await collectSmallUntrackedEntries(params.rootCwd);
  if (collected.entries.length > 0) {
    const tarBuf = buildTarArchive(collected.entries);
    const extractRes = await runWslBash(
      distro,
      'set -euo pipefail; mkdir -p "$1"; tar -xf - -C "$1"',
      [wslWorkspacePath],
      { input: tarBuf, timeoutMs: 3e4 }
    );
    if (extractRes.code === 0) copiedFiles = collected.hashes;
  }
  return {
    handle: {
      wslWorkspacePath,
      baseSha,
      repoHash,
      distro,
      cleanRoot,
      bareRepoPath,
      createdAt: Date.now()
    },
    copiedFiles
  };
}
var WSL_TEMP_INDEX_SETUP = [
  'TMP_DIR="$(mktemp -d)"',
  `trap 'rm -rf "$TMP_DIR"' EXIT`,
  'IDX_PATH="$(git -C "$WT" rev-parse --git-path index)"',
  'case "$IDX_PATH" in /*) ;; *) IDX_PATH="$WT/$IDX_PATH" ;; esac',
  'if [ -f "$IDX_PATH" ]; then cp -p "$IDX_PATH" "$TMP_DIR/index"; fi',
  'export GIT_INDEX_FILE="$TMP_DIR/index"',
  'git -C "$WT" -c core.quotepath=false ls-files --others --exclude-standard -z > "$TMP_DIR/untracked.z"',
  'if [ -s "$TMP_DIR/untracked.z" ]; then',
  '  tr "\\0" "\\n" < "$TMP_DIR/untracked.z" | grep -vE "^(node_modules(/|$)|\\.dsh-swarm(/|$)|.*/node_modules(/|$))" | tr "\\n" "\\0" > "$TMP_DIR/stage.z" || true',
  '  if [ -s "$TMP_DIR/stage.z" ]; then git -C "$WT" -c core.quotepath=false add -N --pathspec-from-file="$TMP_DIR/stage.z" --pathspec-file-nul; fi',
  "fi"
].join("\n");
function emptyWslPreviewFailure(workerName, baseSha, err) {
  return {
    ok: false,
    workerName,
    baseSha,
    added: [],
    modified: [],
    deleted: [],
    files: [],
    fileEntries: [],
    stat: "",
    diff: "",
    truncated: false,
    hasConflict: true,
    summary: err,
    conflict: err
  };
}
async function computeWslUnchangedHashes(distro, wslWorkspacePath, paths, copiedFiles) {
  const unchanged = /* @__PURE__ */ new Set();
  const modified = [];
  if (paths.length === 0) return { unchanged, modified };
  const hashRes = await runWslBash(
    distro,
    'WT="$1"; shift; for p in "$@"; do if [ -f "$WT/$p" ]; then sha256sum -- "$WT/$p"; fi; done',
    [wslWorkspacePath, ...paths],
    { timeoutMs: 15e3 }
  );
  if (hashRes.code === 0) {
    for (const line of hashRes.stdout.toString("utf8").split(/\r?\n/)) {
      const m = /^([0-9a-f]{64})\s+\*?(.+)$/i.exec(line.trim());
      if (!m) continue;
      const full = m[2];
      const rel = full.startsWith(`${wslWorkspacePath}/`) ? full.slice(wslWorkspacePath.length + 1) : full;
      if (copiedFiles[rel]?.toLowerCase() === m[1].toLowerCase()) unchanged.add(rel);
      else modified.push(rel);
    }
  }
  return { unchanged, modified };
}
async function previewWslExt4Diff(params) {
  const distro = assertSafeWslDistro(params.distro ?? DEFAULT_WSL_DISTRO);
  assertSafeSha(params.baseSha);
  assertSafeWslWorktreePath(params.wslWorkspacePath);
  const includeSet = params.includeFiles !== void 0 ? new Set(params.includeFiles.map((p) => p.replace(/\\/g, "/").replace(/^\.\//, "").trim()).filter(Boolean)) : void 0;
  const previewScript = [
    "set -euo pipefail",
    'WT="$1"; BASE_SHA="$2"',
    WSL_WORKTREE_SCOPE_GUARD,
    'if [ ! -d "$WT" ]; then printf "MISSING_WT=1\\n"; exit 0; fi',
    WSL_TEMP_INDEX_SETUP,
    'printf "__DSH_NS__\\n"',
    'git -C "$WT" -c core.quotepath=false diff --name-status -z "$BASE_SHA" | base64 -w0',
    'printf "\\n__DSH_STAT__\\n"',
    'git -C "$WT" -c core.quotepath=false diff --stat "$BASE_SHA"',
    'printf "\\n__DSH_DIFF__\\n"',
    'git -C "$WT" -c core.quotepath=false diff "$BASE_SHA"'
  ].join("\n");
  const res = await runWslBash(distro, previewScript, [params.wslWorkspacePath, params.baseSha], { timeoutMs: 3e4 });
  if (res.code !== 0) {
    const err = res.stderr.trim() || "WSL2 差异预览失败";
    return { ...emptyWslPreviewFailure(params.workerName, params.baseSha, err), summary: `预览 WSL2 工作树 ${params.workerName} 失败：${err}` };
  }
  const out = res.stdout.toString("utf8");
  if (out.startsWith("MISSING_WT=1")) {
    return {
      ok: true,
      workerName: params.workerName,
      baseSha: params.baseSha,
      added: [],
      modified: [],
      deleted: [],
      files: [],
      fileEntries: [],
      stat: "",
      diff: "",
      truncated: false,
      hasConflict: false,
      summary: `WSL2 工作树 ${params.workerName} 不存在，无可预览差异。`
    };
  }
  const nsIdx = out.indexOf("__DSH_NS__\n");
  const statIdx = out.indexOf("\n__DSH_STAT__\n");
  const diffIdx = out.indexOf("\n__DSH_DIFF__\n");
  if (nsIdx < 0 || statIdx < 0 || diffIdx < 0) {
    return emptyWslPreviewFailure(params.workerName, params.baseSha, "WSL2 差异输出格式异常");
  }
  const nsB64 = out.slice(nsIdx + "__DSH_NS__\n".length, statIdx).trim();
  const nsStdout = nsB64 ? Buffer.from(nsB64, "base64").toString("utf8") : "";
  const statText = out.slice(statIdx + "\n__DSH_STAT__\n".length, diffIdx).trim();
  const rawDiff = out.slice(diffIdx + "\n__DSH_DIFF__\n".length);
  const truncated = rawDiff.length > MAX_PREVIEW_DIFF_CHARS;
  const diff = truncated ? rawDiff.slice(0, MAX_PREVIEW_DIFF_CHARS) : rawDiff;
  const copiedFiles = params.copiedFiles ?? {};
  const { unchanged: unchangedPre } = await computeWslUnchangedHashes(distro, params.wslWorkspacePath, Object.keys(copiedFiles), copiedFiles);
  const added = [];
  const modified = [];
  const deleted = [];
  const fileEntries = [];
  const seen = /* @__PURE__ */ new Set();
  for (const op of parseWslOps(nsStdout)) {
    const rel = op.newPath.replace(/\\/g, "/").trim();
    if (!rel || unchangedPre.has(rel)) continue;
    if (rel === SWARM_WORKTREE_DIR || rel.startsWith(`${SWARM_WORKTREE_DIR}/`)) continue;
    if (rel === "node_modules" || rel.startsWith("node_modules/") || rel.includes("/node_modules/")) continue;
    if (includeSet !== void 0 && !includeSet.has(rel)) continue;
    if (seen.has(rel)) continue;
    seen.add(rel);
    const status = op.code === "A" ? "A" : op.code === "D" ? "D" : op.code === "R" ? "R" : "M";
    if (status === "A") added.push(rel);
    else if (status === "D") deleted.push(rel);
    else modified.push(rel);
    const ownedPathWarning = isPathOutsideOwnedPaths(rel, params.ownedPaths);
    const buildArtifactWarning = isBuildArtifactPath(rel);
    fileEntries.push({
      status,
      path: rel,
      ...ownedPathWarning ? { ownedPathWarning: true } : {},
      ...buildArtifactWarning ? { buildArtifactWarning: true } : {},
      ...truncated ? { truncated: true } : {}
    });
  }
  const files = [...seen];
  const summary = files.length === 0 ? `WSL2 工作树 ${params.workerName} 暂无待合入改动。` : `WSL2 工作树 ${params.workerName} 待合入 ${files.length} 个文件（新增 ${added.length} / 修改 ${modified.length} / 删除 ${deleted.length}）`;
  return { ok: true, workerName: params.workerName, baseSha: params.baseSha, added, modified, deleted, files, fileEntries, stat: statText, diff, truncated, hasConflict: false, summary };
}
async function getWslExt4FileDiff(params) {
  const distro = assertSafeWslDistro(params.distro ?? DEFAULT_WSL_DISTRO);
  assertSafeSha(params.baseSha);
  assertSafeWslWorktreePath(params.wslWorkspacePath);
  const safeRel = validateSafeArchiveRelPosix(params.filePath);
  if (!safeRel) {
    return { ok: false, workerName: params.workerName, filePath: params.filePath, diff: "", truncated: false, error: `非法文件路径 "${params.filePath}"` };
  }
  const script = [
    "set -euo pipefail",
    'WT="$1"; BASE_SHA="$2"; TARGET="$3"',
    WSL_WORKTREE_SCOPE_GUARD,
    'TMP_DIR="$(mktemp -d)"',
    `trap 'rm -rf "$TMP_DIR"' EXIT`,
    'IDX_PATH="$(git -C "$WT" rev-parse --git-path index)"',
    'case "$IDX_PATH" in /*) ;; *) IDX_PATH="$WT/$IDX_PATH" ;; esac',
    'if [ -f "$IDX_PATH" ]; then cp -p "$IDX_PATH" "$TMP_DIR/index"; fi',
    'export GIT_INDEX_FILE="$TMP_DIR/index"',
    'if [ -e "$WT/$TARGET" ] && ! git -C "$WT" ls-files --error-unmatch -- "$TARGET" >/dev/null 2>&1; then',
    '  git -C "$WT" -c core.quotepath=false add -N -- "$TARGET"',
    "fi",
    'git -C "$WT" -c core.quotepath=false diff "$BASE_SHA" -- "$TARGET"'
  ].join("\n");
  const res = await runWslBash(distro, script, [params.wslWorkspacePath, params.baseSha, safeRel], { timeoutMs: 25e3 });
  if (res.code !== 0) {
    return { ok: false, workerName: params.workerName, filePath: safeRel, diff: "", truncated: false, error: res.stderr.trim() || "读取 WSL2 单文件差异失败" };
  }
  return { ok: true, workerName: params.workerName, filePath: safeRel, diff: res.stdout.toString("utf8"), truncated: false };
}
async function exportWslExt4ChangesToStaging(params) {
  const distro = assertSafeWslDistro(params.distro ?? DEFAULT_WSL_DISTRO);
  assertSafeSha(params.baseSha);
  assertSafeWslWorktreePath(params.wslWorkspacePath);
  const includeSet = params.includeFiles !== void 0 ? new Set(params.includeFiles.map((p) => p.replace(/\\/g, "/").replace(/^\.\//, "").trim()).filter(Boolean)) : void 0;
  const listScript = [
    "set -euo pipefail",
    'WT="$1"; BASE_SHA="$2"',
    WSL_WORKTREE_SCOPE_GUARD,
    'if [ ! -d "$WT" ]; then exit 44; fi',
    WSL_TEMP_INDEX_SETUP,
    'git -C "$WT" -c core.quotepath=false diff --name-status -z "$BASE_SHA"'
  ].join("\n");
  const listRes = await runWslBash(distro, listScript, [params.wslWorkspacePath, params.baseSha], { timeoutMs: 3e4 });
  if (listRes.code === 44) return { ok: true, ops: [], files: [], deleted: [], modifiedPreExisting: [] };
  if (listRes.code !== 0) {
    return { ok: false, ops: [], files: [], deleted: [], modifiedPreExisting: [], error: listRes.stderr.trim() || "列举 WSL2 变更失败" };
  }
  const copiedFiles = params.copiedFiles ?? {};
  const allOps = parseWslOps(listRes.stdout.toString("utf8"));
  const copiedToCheck = allOps.filter((op) => op.code === "A" && Object.hasOwn(copiedFiles, op.newPath.replace(/\\/g, "/"))).map((op) => op.newPath.replace(/\\/g, "/"));
  const { unchanged: unchangedPre, modified: modifiedPreExisting } = await computeWslUnchangedHashes(distro, params.wslWorkspacePath, copiedToCheck, copiedFiles);
  const filteredOps = [];
  const toExport = [];
  const deleted = [];
  for (const op of allOps) {
    const newRel = validateSafeArchiveRelPosix(op.newPath);
    if (!newRel || unchangedPre.has(newRel)) continue;
    const oldRel = validateSafeArchiveRelPosix(op.oldPath) ?? newRel;
    const keepNew = includeSet === void 0 || includeSet.has(newRel);
    const keepOld = op.code === "R" && (includeSet === void 0 || includeSet.has(oldRel));
    if (!keepNew && !keepOld) continue;
    if (op.code === "R" && !keepNew && keepOld) {
      filteredOps.push({ code: "D", oldPath: oldRel, newPath: oldRel });
      deleted.push(oldRel);
      continue;
    }
    filteredOps.push({ code: op.code, oldPath: oldRel, newPath: newRel });
    if (op.code === "D") deleted.push(newRel);
    else {
      toExport.push(newRel);
      if (op.code === "R" && oldRel !== newRel && keepOld) deleted.push(oldRel);
    }
  }
  if (toExport.length > 0) {
    const tarScript = [
      "set -euo pipefail",
      'WT="$1"; shift',
      WSL_WORKTREE_SCOPE_GUARD,
      'TMP_LIST="$(mktemp)"',
      `trap 'rm -f "$TMP_LIST"' EXIT`,
      'printf "%s\\0" "$@" > "$TMP_LIST"',
      'tar -C "$WT" --verbatim-files-from --null -T "$TMP_LIST" -cf -'
    ].join("\n");
    const tarRes = await runWslBash(distro, tarScript, [params.wslWorkspacePath, ...toExport], { timeoutMs: 45e3 });
    if (tarRes.code !== 0) {
      return { ok: false, ops: [], files: [], deleted: [], modifiedPreExisting: [], error: tarRes.stderr.trim() || "导出 WSL2 变更流失败" };
    }
    extractTarArchiveToDir(tarRes.stdout, params.stagingDir);
  }
  return {
    ok: true,
    ops: filteredOps,
    files: [.../* @__PURE__ */ new Set([...toExport, ...deleted])],
    deleted: [...new Set(deleted)],
    modifiedPreExisting: [...new Set(modifiedPreExisting)]
  };
}
async function removeWslExt4Worktree(params) {
  const distro = assertSafeWslDistro(params.distro ?? DEFAULT_WSL_DISTRO);
  assertSafeRepoHash(params.repoHash);
  const script = [
    "set -euo pipefail",
    WSL_CLEAN_ROOT_GUARD,
    'REPO_HASH="$1"; WT="$2"',
    'ALLOWED_PREFIX="$CLEAN_ROOT/wt/$REPO_HASH/"',
    'case "$WT" in "$ALLOWED_PREFIX"*) ;; *) printf "ERROR: refusing path outside %s: %s\\n" "$ALLOWED_PREFIX" "$WT" >&2; exit 2 ;; esac',
    'BARE="$CLEAN_ROOT/wt-repos/$REPO_HASH.git"',
    'if [ -e "$WT" ] || [ -L "$WT" ]; then',
    '  if [ -L "$WT" ]; then rm -f "$WT"; else',
    '    find "$WT" -maxdepth 3 -type l -name node_modules -delete 2>/dev/null || true',
    '    if [ -d "$BARE" ]; then git -C "$BARE" worktree remove --force "$WT" 2>/dev/null || rm -rf "$WT"; else rm -rf "$WT"; fi',
    "  fi",
    "fi",
    'if [ -d "$BARE" ]; then git -C "$BARE" worktree prune; fi'
  ].join("\n");
  await runWslBash(distro, script, [params.repoHash, params.wslWorkspacePath], { timeoutMs: 2e4 });
}

// src/modules/workspace/merge.ts
import { existsSync as existsSync8, mkdtempSync as mkdtempSync3, readFileSync as readFileSync8, rmSync as rmSync7, statSync as statSync4, writeFileSync as writeFileSync7 } from "node:fs";
import { tmpdir as tmpdir4 } from "node:os";
import { join as join10 } from "node:path";
function normalizeIncludeSet(rootCwd, includeFiles) {
  if (includeFiles === void 0) return { ok: true, set: void 0 };
  const set = /* @__PURE__ */ new Set();
  for (const raw of includeFiles) {
    try {
      set.add(normalizeRepoRelativePath(rootCwd, raw));
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }
  return { ok: true, set };
}
async function mergeTextThreeWay(tmpDir, counter, relPosix, curBuf, baseBuf, wtBuf) {
  const curLf = curBuf.toString("utf8").replace(/\r\n/g, "\n");
  const baseLf = baseBuf.toString("utf8").replace(/\r\n/g, "\n");
  const wtLf = wtBuf.toString("utf8").replace(/\r\n/g, "\n");
  if (curLf === baseLf) return { ok: true, buf: wtBuf };
  if (curLf === wtLf) return { ok: true, buf: curBuf };
  const curTmp = join10(tmpDir, `cur-${counter}`);
  const baseTmp = join10(tmpDir, `base-${counter}`);
  const wtTmp = join10(tmpDir, `wt-${counter}`);
  writeFileSync7(curTmp, curLf, "utf8");
  writeFileSync7(baseTmp, baseLf, "utf8");
  writeFileSync7(wtTmp, wtLf, "utf8");
  const mergeRes = await runGitBinary(tmpDir, ["merge-file", "-p", curTmp, baseTmp, wtTmp]);
  if (mergeRes.code !== 0) {
    const preview = mergeRes.stdout.toString("utf8").slice(0, 800);
    return {
      ok: false,
      conflict: `3-way 合并冲突 (${relPosix})：
${preview || mergeRes.stderr.trim()}`
    };
  }
  const mergedLf = mergeRes.stdout.toString("utf8");
  const useCrlf = curBuf.includes("\r\n") || !curBuf.includes("\n") && wtBuf.includes("\r\n");
  return { ok: true, buf: Buffer.from(useCrlf ? mergedLf.replace(/\r?\n/g, "\r\n") : mergedLf, "utf8") };
}
function findTruncatedFilesFromDiff(rawDiff, limit) {
  const truncated = /* @__PURE__ */ new Set();
  if (rawDiff.length <= limit) return truncated;
  const headerRe = /^diff --git a\/.+? b\/(.+)$/gm;
  const seen = [];
  let match;
  while ((match = headerRe.exec(rawDiff)) !== null) {
    seen.push({ path: toPosixRel(match[1].trim()), index: match.index });
  }
  for (let i = 0; i < seen.length; i += 1) {
    const start = seen[i].index;
    const end = i + 1 < seen.length ? seen[i + 1].index : rawDiff.length;
    if (end > limit || start >= limit) truncated.add(seen[i].path);
  }
  return truncated;
}
function rewriteNoIndexDiffHeaders(rawDiff, relPosix) {
  return rawDiff.split(/\r?\n/).map((line) => {
    if (line.startsWith("diff --git ")) return `diff --git a/${relPosix} b/${relPosix}`;
    if (line.startsWith("--- ")) return `--- a/${relPosix}`;
    if (line.startsWith("+++ ")) return `+++ b/${relPosix}`;
    return line;
  }).join("\n");
}
async function planDeleteOp(baseRepoCwd, baseSha, targetDir, oldPosix, relPosix) {
  const dstPath = join10(targetDir, relPosix);
  if (!existsSync8(dstPath)) return { ok: true, shouldDelete: false };
  const baseShow = await runGitBinary(baseRepoCwd, ["show", `${baseSha}:${oldPosix}`]);
  if (baseShow.code !== 0) {
    return { ok: false, summary: `删除冲突：${oldPosix}`, conflict: `删除冲突：无法读取基准文件 ${oldPosix}` };
  }
  let curBuf;
  try {
    curBuf = readFileSync8(dstPath);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, summary: `删除冲突：${relPosix}`, conflict: `无法读取主工作树文件 ${relPosix}：${msg}` };
  }
  if (!buffersMatchContent(curBuf, baseShow.stdout)) {
    return { ok: false, summary: `删除冲突：${relPosix}`, conflict: `删除冲突：主工作树已修改 ${relPosix}` };
  }
  return { ok: true, shouldDelete: true };
}
async function planModifiedPreExisting(rootCwd, targetDir, workerName, relPosix, wtBuf, wtMode, initialHash, tmpDir, nextCounter, writes, appliedSet, missingHashReject) {
  const dstPath = join10(targetDir, relPosix);
  if (!existsSync8(dstPath)) {
    if (initialHash !== void 0) {
      return { ok: false, summary: `未跟踪文件并发冲突：${relPosix}`, conflict: `3-way 合并冲突：主工作树已删除 ${relPosix}，而工作树修改了它` };
    }
    writes.set(relPosix, { buf: wtBuf, mode: wtMode });
    appliedSet.add(relPosix);
    return { ok: true };
  }
  let curBuf;
  try {
    if (!statSync4(dstPath).isFile()) {
      return { ok: false, summary: `类型冲突：${relPosix}`, conflict: `主工作树路径 ${relPosix} 不是常规文件` };
    }
    curBuf = readFileSync8(dstPath);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, summary: `读取主工作树未跟踪文件失败：${relPosix}`, conflict: `无法读取主工作树文件 ${relPosix}：${msg}` };
  }
  if (buffersMatchContent(curBuf, wtBuf)) return { ok: true };
  if (initialHash !== void 0 && sha256Buffer(curBuf) === initialHash) {
    writes.set(relPosix, { buf: wtBuf, mode: wtMode });
    appliedSet.add(relPosix);
    return { ok: true };
  }
  if (missingHashReject && initialHash === void 0) {
    return { ok: false, summary: `未跟踪文件并发冲突：${relPosix}`, conflict: `并发修改冲突 (${relPosix})：缺少初始未跟踪基准哈希，拒绝盲目覆盖主工作树` };
  }
  const snapPath = initialHash ? baseSnapshotFile(rootCwd, workerName, initialHash) : "";
  if (!snapPath || !existsSync8(snapPath)) {
    return { ok: false, summary: `未跟踪文件并发冲突：${relPosix}`, conflict: `并发修改冲突 (${relPosix})：主工作树与工作树均修改了该未跟踪文件，且缺少基准快照` };
  }
  const baseBuf = readFileSync8(snapPath);
  if (isBinaryBuffer(curBuf) || isBinaryBuffer(baseBuf) || isBinaryBuffer(wtBuf)) {
    return { ok: false, summary: `二进制未跟踪文件并发冲突：${relPosix}`, conflict: `二进制文件 3-way 合并冲突 (${relPosix})` };
  }
  const merged = await mergeTextThreeWay(tmpDir, nextCounter(), relPosix, curBuf, baseBuf, wtBuf);
  if (!merged.ok) return { ok: false, summary: `未跟踪文件 3-way 合并冲突：${relPosix}`, conflict: merged.conflict };
  writes.set(relPosix, { buf: merged.buf, mode: getFileMode(dstPath) ?? wtMode });
  appliedSet.add(relPosix);
  return { ok: true };
}
async function planWriteOp(baseRepoCwd, baseSha, targetDir, workerName, opCode, oldPosix, relPosix, wtBuf, wtMode, includeSet, tmpDir, nextCounter, writes, deletes, appliedSet, onRenameDeleteOld, labelPrefix = "") {
  const dstPath = join10(targetDir, relPosix);
  if (opCode === "A" && !existsSync8(dstPath)) {
    writes.set(relPosix, { buf: wtBuf, mode: wtMode });
    appliedSet.add(relPosix);
    return { ok: true };
  }
  const oldDstPath = join10(targetDir, oldPosix);
  const curSrcPath = existsSync8(dstPath) ? dstPath : opCode === "R" && existsSync8(oldDstPath) ? oldDstPath : dstPath;
  const curExists = existsSync8(curSrcPath);
  if (opCode !== "A" && !curExists) {
    return {
      ok: false,
      summary: `修改/删除冲突：${relPosix}`,
      conflict: `3-way 合并冲突：主工作树已删除 ${opCode === "R" ? oldPosix : relPosix}，而${labelPrefix}工作树修改了它`
    };
  }
  let curBuf = Buffer.alloc(0);
  if (curExists) {
    try {
      if (!statSync4(curSrcPath).isFile()) {
        return { ok: false, summary: `类型冲突：${relPosix}`, conflict: `主工作树路径 ${relPosix} 不是常规文件` };
      }
      curBuf = readFileSync8(curSrcPath);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false, summary: `读取主工作树文件失败：${relPosix}`, conflict: `无法读取主工作树文件 ${relPosix}：${msg}` };
    }
  }
  if (curExists && curBuf.equals(wtBuf)) {
    if (opCode === "R" && oldPosix !== relPosix && (includeSet === void 0 || includeSet.has(oldPosix)) && existsSync8(oldDstPath)) {
      deletes.push(oldPosix);
      appliedSet.add(oldPosix);
      onRenameDeleteOld?.(oldPosix);
    }
    return { ok: true };
  }
  let baseBuf = Buffer.alloc(0);
  if (opCode !== "A") {
    const baseShow = await runGitBinary(baseRepoCwd, ["show", `${baseSha}:${oldPosix}`]);
    if (baseShow.code === 0) baseBuf = baseShow.stdout;
  }
  const isBinary = isBinaryBuffer(curBuf) || isBinaryBuffer(baseBuf) || isBinaryBuffer(wtBuf);
  if (!isBinary) {
    if (existsSync8(dstPath) && buffersMatchContent(curBuf, baseBuf)) {
      writes.set(relPosix, { buf: wtBuf, mode: wtMode });
      appliedSet.add(relPosix);
    } else if (curExists && buffersMatchContent(curBuf, wtBuf)) {
    } else {
      const merged = await mergeTextThreeWay(tmpDir, nextCounter(), relPosix, curBuf, baseBuf, wtBuf);
      if (!merged.ok) return { ok: false, summary: `合入 ${workerName} 时存在冲突：${relPosix}`, conflict: merged.conflict };
      writes.set(relPosix, { buf: merged.buf, mode: getFileMode(curSrcPath) ?? wtMode });
      appliedSet.add(relPosix);
    }
  } else if (existsSync8(dstPath) && curBuf.equals(baseBuf)) {
    writes.set(relPosix, { buf: wtBuf, mode: wtMode });
    appliedSet.add(relPosix);
  } else {
    return { ok: false, summary: `二进制文件合并冲突：${relPosix}`, conflict: `二进制文件 3-way 合并冲突 (${relPosix})` };
  }
  if (opCode === "R" && oldPosix !== relPosix && (includeSet === void 0 || includeSet.has(oldPosix)) && existsSync8(oldDstPath)) {
    deletes.push(oldPosix);
    appliedSet.add(oldPosix);
    onRenameDeleteOld?.(oldPosix);
  }
  return { ok: true };
}
async function computeWslMergePlan(rootCwd, targetDir, workerName, wslHandle, manifest, explicitBaseSha, includeFiles) {
  const baseSha = explicitBaseSha ?? wslHandle.baseSha;
  if (!SAFE_GIT_SHA_RE2.test(baseSha)) {
    return { ok: false, summary: `非法的基准提交 SHA：${baseSha}`, conflict: "Invalid baseSha format" };
  }
  const inc = normalizeIncludeSet(rootCwd, includeFiles);
  if (!inc.ok) return { ok: false, summary: `includeFiles 参数无效：${inc.error}`, conflict: inc.error };
  const includeSet = inc.set;
  if (includeSet !== void 0 && includeSet.size === 0) {
    return { ok: true, baseSha, writes: /* @__PURE__ */ new Map(), deletes: [], appliedFiles: [], wtHashes: {} };
  }
  const stagingDir = mkdtempSync3(join10(tmpdir4(), "dsh-wsl-stage-"));
  const tmpDir = mkdtempSync3(join10(tmpdir4(), "dsh-swarm-merge-"));
  const writes = /* @__PURE__ */ new Map();
  const deletes = [];
  const appliedSet = /* @__PURE__ */ new Set();
  const wtHashes = {};
  let counter = 0;
  const nextCounter = () => {
    counter += 1;
    return counter;
  };
  try {
    const exported = await exportWslExt4ChangesToStaging({
      distro: wslHandle.distro,
      wslWorkspacePath: wslHandle.wslWorkspacePath,
      baseSha,
      stagingDir,
      includeFiles,
      copiedFiles: manifest.files
    });
    if (!exported.ok) {
      return { ok: false, summary: `导出 WSL2 ext4 变更失败：${exported.error ?? "未知错误"}`, conflict: exported.error ?? "export failed" };
    }
    const modifiedPreSet = new Set(exported.modifiedPreExisting);
    for (const op of exported.ops) {
      const relPosix = toPosixRel(op.newPath);
      const oldPosix = toPosixRel(op.oldPath);
      if (op.code === "D") {
        wtHashes[relPosix] = "DELETED";
        const del = await planDeleteOp(rootCwd, baseSha, targetDir, oldPosix, relPosix);
        if (!del.ok) return del;
        if (del.shouldDelete) {
          deletes.push(relPosix);
          appliedSet.add(relPosix);
        }
        continue;
      }
      const stagedFile = join10(stagingDir, relPosix);
      let wtBuf;
      try {
        wtBuf = readFileSync8(stagedFile);
      } catch {
        return { ok: false, summary: `读取 WSL2 暂存文件失败：${relPosix}`, conflict: `无法读取暂存文件 ${relPosix}` };
      }
      wtHashes[relPosix] = sha256Buffer(wtBuf);
      const wtMode = getFileMode(stagedFile);
      if (modifiedPreSet.has(relPosix)) {
        const res2 = await planModifiedPreExisting(rootCwd, targetDir, workerName, relPosix, wtBuf, wtMode, manifest.files[relPosix], tmpDir, nextCounter, writes, appliedSet, false);
        if (!res2.ok) return res2;
        continue;
      }
      const res = await planWriteOp(rootCwd, baseSha, targetDir, workerName, op.code, oldPosix, relPosix, wtBuf, wtMode, includeSet, tmpDir, nextCounter, writes, deletes, appliedSet, (old) => {
        wtHashes[old] = "DELETED";
      }, "WSL2 ");
      if (!res.ok) return res;
    }
    return { ok: true, baseSha, writes, deletes, appliedFiles: [...appliedSet], wtHashes };
  } finally {
    try {
      rmSync7(stagingDir, { recursive: true, force: true });
    } catch {
    }
    try {
      rmSync7(tmpDir, { recursive: true, force: true });
    } catch {
    }
  }
}
async function computeMergePlan(rootCwd, targetDir, workerName, workspacePath, explicitBaseSha, includeFiles) {
  const inc = normalizeIncludeSet(rootCwd, includeFiles);
  if (!inc.ok) return { ok: false, summary: `includeFiles 参数无效：${inc.error}`, conflict: inc.error };
  const includeSet = inc.set;
  if (includeSet !== void 0 && includeSet.size === 0) {
    const manifest = readUntrackedManifest(rootCwd, workerName);
    return { ok: true, baseSha: explicitBaseSha ?? manifest?.baseSha ?? "", writes: /* @__PURE__ */ new Map(), deletes: [], appliedFiles: [] };
  }
  const manifestForWsl = readUntrackedManifest(rootCwd, workerName);
  if (manifestForWsl?.wsl !== void 0 && process.platform === "win32") {
    return computeWslMergePlan(rootCwd, targetDir, workerName, manifestForWsl.wsl, manifestForWsl, explicitBaseSha, includeFiles);
  }
  const prep = await inspectWorktreeChanges(rootCwd, workerName, workspacePath, explicitBaseSha);
  if (!prep.ok) return prep;
  return withTempGitIndex(workspacePath, async (indexEnv) => {
    const staged = await stageBrandNewInTempIndex(workspacePath, indexEnv, prep.brandNewToStage);
    if (!staged.ok) return staged;
    const nsRes = await runGit(workspacePath, ["diff", "--name-status", "-z", prep.baseSha], { env: indexEnv });
    if (nsRes.code !== 0) {
      const msg = nsRes.stderr.trim() || "git diff --name-status failed";
      return { ok: false, summary: `读取工作树变更清单失败：${msg}`, conflict: msg };
    }
    const tmpDir = mkdtempSync3(join10(tmpdir4(), "dsh-swarm-merge-"));
    const writes = /* @__PURE__ */ new Map();
    const deletes = [];
    const appliedSet = /* @__PURE__ */ new Set();
    let counter = 0;
    const nextCounter = () => {
      counter += 1;
      return counter;
    };
    try {
      for (const op of parseNameStatusZ(nsRes.stdout)) {
        const relPosix = toPosixRel(op.newPath);
        const oldPosix = toPosixRel(op.oldPath);
        if (relPosix === SWARM_WORKTREE_DIR || relPosix.startsWith(`${SWARM_WORKTREE_DIR}/`)) continue;
        if (relPosix === "node_modules" || relPosix.startsWith("node_modules/") || relPosix.includes("/node_modules/")) continue;
        if (includeSet !== void 0) {
          const keepNew = includeSet.has(relPosix);
          const keepOld = op.code === "R" && includeSet.has(oldPosix);
          if (!keepNew && !keepOld) continue;
          if (op.code === "R" && !keepNew && keepOld) {
            const del = await planDeleteOp(workspacePath, prep.baseSha, targetDir, oldPosix, oldPosix);
            if (!del.ok) return del;
            if (del.shouldDelete) {
              deletes.push(oldPosix);
              appliedSet.add(oldPosix);
            }
            continue;
          }
        }
        if (op.code === "D") {
          const del = await planDeleteOp(workspacePath, prep.baseSha, targetDir, oldPosix, relPosix);
          if (!del.ok) return del;
          if (del.shouldDelete) {
            deletes.push(relPosix);
            appliedSet.add(relPosix);
          }
          continue;
        }
        const wtFilePath = join10(workspacePath, relPosix);
        let wtBuf;
        try {
          wtBuf = readFileSync8(wtFilePath);
        } catch {
          return { ok: false, summary: `读取工作树文件失败：${relPosix}`, conflict: `无法读取工作树文件 ${relPosix}` };
        }
        const res = await planWriteOp(workspacePath, prep.baseSha, targetDir, workerName, op.code, oldPosix, relPosix, wtBuf, getFileMode(wtFilePath), includeSet, tmpDir, nextCounter, writes, deletes, appliedSet);
        if (!res.ok) return res;
      }
      for (const relItem of prep.modifiedPreExisting) {
        const relPosix = toPosixRel(relItem);
        if (includeSet !== void 0 && !includeSet.has(relPosix)) continue;
        const wtFilePath = join10(workspacePath, relItem);
        let wtBuf;
        try {
          wtBuf = readFileSync8(wtFilePath);
        } catch {
          return { ok: false, summary: `读取工作树未跟踪文件失败：${relPosix}`, conflict: `无法读取工作树文件 ${relPosix}` };
        }
        const res = await planModifiedPreExisting(rootCwd, targetDir, workerName, relPosix, wtBuf, getFileMode(wtFilePath), prep.manifest?.files[relPosix], tmpDir, nextCounter, writes, appliedSet, true);
        if (!res.ok) return res;
      }
      return { ok: true, baseSha: prep.baseSha, writes, deletes, appliedFiles: [...appliedSet] };
    } finally {
      try {
        rmSync7(tmpDir, { recursive: true, force: true });
      } catch {
      }
    }
  });
}

// src/modules/workspace/node-modules.ts
import {
  existsSync as existsSync9,
  lstatSync as lstatSync4,
  readdirSync as readdirSync4,
  rmdirSync as rmdirSync2,
  symlinkSync,
  unlinkSync
} from "node:fs";
import { dirname as dirname8, join as join11, resolve as resolve8 } from "node:path";
var PLATFORM_BINARY_PKG_RE = /^(win32|linux|darwin|freebsd|android|sunos|openbsd|netbsd)-(x64|arm64|ia32|arm|ppc64|s390x|loong64|riscv64)/i;
var SKIP_SCAN_DIRS = /* @__PURE__ */ new Set([
  "node_modules",
  ".git",
  SWARM_WORKTREE_DIR,
  "dist",
  "build",
  "out",
  "coverage",
  ".turbo",
  ".next",
  ".nuxt",
  ".cache"
]);
function isNodeModulesPlatformCompatible(nmDir) {
  const targetTriple = `${process.platform}-${process.arch}`.toLowerCase();
  const nativeScopes = ["@esbuild", "@swc", "@rollup"];
  for (const scope of nativeScopes) {
    const scopeDir = join11(nmDir, scope);
    if (!existsSync9(scopeDir)) continue;
    let entries;
    try {
      entries = readdirSync4(scopeDir);
    } catch {
      continue;
    }
    const platformEntries = entries.filter((e) => PLATFORM_BINARY_PKG_RE.test(e));
    if (platformEntries.length > 0 && !platformEntries.some((e) => e.toLowerCase().startsWith(targetTriple))) {
      return false;
    }
  }
  return true;
}
function discoverNodeModulesDirs(rootCwd, maxDepth = MAX_NODE_MODULES_DEPTH) {
  const found = [];
  const walk = (dir, relPrefix, depth) => {
    if (existsSync9(join11(dir, "node_modules"))) {
      found.push(relPrefix ? `${relPrefix}/node_modules` : "node_modules");
    }
    if (depth >= maxDepth) return;
    let entries;
    try {
      entries = readdirSync4(dir, { encoding: "utf8" });
    } catch {
      return;
    }
    for (const entryName of entries) {
      if (SKIP_SCAN_DIRS.has(entryName)) continue;
      const fullPath = join11(dir, entryName);
      let st;
      try {
        st = lstatSync4(fullPath);
      } catch {
        continue;
      }
      if (!st.isDirectory() || st.isSymbolicLink()) continue;
      walk(fullPath, relPrefix ? `${relPrefix}/${entryName}` : entryName, depth + 1);
    }
  };
  walk(rootCwd, "", 0);
  return found;
}
function linkCompatibleNodeModules(rootCwd, targetDir) {
  const links = [];
  const linkType = process.platform === "win32" ? "junction" : "dir";
  const nmDirs = discoverNodeModulesDirs(rootCwd, MAX_NODE_MODULES_DEPTH);
  for (const relNm of nmDirs) {
    const srcNm = join11(rootCwd, relNm);
    if (!isNodeModulesPlatformCompatible(srcNm)) continue;
    const dstNm = join11(targetDir, relNm);
    if (!existsSync9(dirname8(dstNm)) || lstatExists(dstNm)) continue;
    try {
      symlinkSync(srcNm, dstNm, linkType);
      links.push({ relPath: toPosixRel(relNm), target: srcNm, type: linkType });
    } catch {
    }
  }
  return links;
}
function unlinkSingleLinkOrThrow(linkPath) {
  let st;
  try {
    st = lstatSync4(linkPath);
  } catch {
    return;
  }
  if (!st.isSymbolicLink()) return;
  try {
    unlinkSync(linkPath);
  } catch {
    try {
      rmdirSync2(linkPath);
    } catch {
    }
  }
  if (lstatExists(linkPath)) {
    throw new Error(`dsh-swarm: 无法安全解除 worktree node_modules 联接 "${linkPath}"，已中止递归删除以防误删主仓依赖`);
  }
}
function findShallowNodeModulesLinks(targetDir, maxDepth = MAX_NODE_MODULES_DEPTH) {
  const found = [];
  const walk = (dir, relPrefix, depth) => {
    try {
      if (lstatSync4(join11(dir, "node_modules")).isSymbolicLink()) {
        found.push(relPrefix ? `${relPrefix}/node_modules` : "node_modules");
      }
    } catch {
    }
    if (depth >= maxDepth) return;
    let entries;
    try {
      entries = readdirSync4(dir, { encoding: "utf8" });
    } catch {
      return;
    }
    for (const entryName of entries) {
      if (entryName === "node_modules" || entryName === ".git" || entryName === SWARM_WORKTREE_DIR) continue;
      const fullPath = join11(dir, entryName);
      let st;
      try {
        st = lstatSync4(fullPath);
      } catch {
        continue;
      }
      if (!st.isDirectory() || st.isSymbolicLink()) continue;
      walk(fullPath, relPrefix ? `${relPrefix}/${entryName}` : entryName, depth + 1);
    }
  };
  walk(targetDir, "", 0);
  return found;
}
function unlinkAllWorktreeLinks(targetDir, recordedLinks) {
  const resolvedTarget = resolve8(targetDir);
  const relSet = /* @__PURE__ */ new Set(["node_modules"]);
  if (recordedLinks) {
    for (const rec of recordedLinks) {
      if (rec.relPath) relSet.add(toPosixRel(rec.relPath));
    }
  }
  for (const discovered of findShallowNodeModulesLinks(resolvedTarget, MAX_NODE_MODULES_DEPTH)) {
    relSet.add(discovered);
  }
  const ordered = [...relSet].sort((a, b) => b.length - a.length);
  for (const rel of ordered) {
    const candidate = resolve8(resolvedTarget, rel);
    if (!isInsideRoot(candidate, resolvedTarget) || cmpPath(candidate) === cmpPath(resolvedTarget)) {
      continue;
    }
    unlinkSingleLinkOrThrow(candidate);
  }
}

// src/modules/workspace/preview.ts
import { existsSync as existsSync10, readFileSync as readFileSync9 } from "node:fs";
import { join as join12, resolve as resolve9 } from "node:path";
function emptyPreviewFailure(workerName, baseSha, summary, conflict) {
  return {
    ok: false,
    workerName,
    ...baseSha !== void 0 ? { baseSha } : {},
    added: [],
    modified: [],
    deleted: [],
    files: [],
    fileEntries: [],
    stat: "",
    diff: "",
    truncated: false,
    hasConflict: true,
    summary,
    conflict
  };
}
async function executePreviewLand(rootCwd, workerName, workspacePath, explicitBaseSha, options) {
  const wslManifest = readUntrackedManifest(rootCwd, workerName);
  if (wslManifest?.wsl !== void 0 && process.platform === "win32") {
    const wslPreview = await previewWslExt4Diff({
      distro: wslManifest.wsl.distro,
      wslWorkspacePath: wslManifest.wsl.wslWorkspacePath,
      workerName,
      baseSha: explicitBaseSha ?? wslManifest.wsl.baseSha,
      ownedPaths: options?.ownedPaths,
      includeFiles: options?.includeFiles,
      copiedFiles: wslManifest.files
    });
    if (wslPreview.ok && wslPreview.files.length > 0) {
      const checkPlan = await computeWslMergePlan(
        rootCwd,
        rootCwd,
        workerName,
        wslManifest.wsl,
        wslManifest,
        explicitBaseSha,
        options?.includeFiles
      );
      if (!checkPlan.ok) {
        return {
          ...wslPreview,
          hasConflict: true,
          conflict: checkPlan.conflict,
          summary: `${wslPreview.summary} [存在潜在冲突]`
        };
      }
    }
    return wslPreview;
  }
  if (cmpPath(resolve9(rootCwd)) === cmpPath(resolve9(workspacePath)) || !existsSync10(workspacePath)) {
    return {
      ok: true,
      workerName,
      added: [],
      modified: [],
      deleted: [],
      files: [],
      fileEntries: [],
      stat: "",
      diff: "",
      truncated: false,
      hasConflict: false,
      summary: `成员 ${workerName} 运行于共享目录 (inherit) 或工作树不存在，无可预览差异。`
    };
  }
  const prep = await inspectWorktreeChanges(rootCwd, workerName, workspacePath, explicitBaseSha);
  if (!prep.ok) return emptyPreviewFailure(workerName, void 0, prep.summary, prep.conflict);
  const inc = normalizeIncludeSet(rootCwd, options?.includeFiles);
  if (!inc.ok) return emptyPreviewFailure(workerName, prep.baseSha, `includeFiles 参数无效：${inc.error}`, inc.error);
  const includeSet = inc.set;
  return withTempGitIndex(workspacePath, async (indexEnv) => {
    const staged = await stageBrandNewInTempIndex(workspacePath, indexEnv, prep.brandNewToStage);
    if (!staged.ok) return emptyPreviewFailure(workerName, prep.baseSha, staged.summary, staged.conflict);
    const [statusRes, statRes, textDiffRes] = await Promise.all([
      runGit(workspacePath, ["diff", "--name-status", "-z", prep.baseSha], { env: indexEnv }),
      runGit(workspacePath, ["diff", "--stat", prep.baseSha], { env: indexEnv }),
      runGit(workspacePath, ["diff", prep.baseSha], { env: indexEnv })
    ]);
    if (statusRes.code !== 0 || textDiffRes.code !== 0) {
      const errMsg = (statusRes.stderr || textDiffRes.stderr).trim();
      return emptyPreviewFailure(workerName, prep.baseSha, `预览工作树 ${workerName} 差异失败：${errMsg}`, errMsg);
    }
    const rawDiff = textDiffRes.code === 0 ? textDiffRes.stdout : "";
    const truncated = rawDiff.length > MAX_PREVIEW_DIFF_CHARS;
    const diff = truncated ? rawDiff.slice(0, MAX_PREVIEW_DIFF_CHARS) : rawDiff;
    const truncatedPaths = truncated ? findTruncatedFilesFromDiff(rawDiff, MAX_PREVIEW_DIFF_CHARS) : /* @__PURE__ */ new Set();
    const addedSet = /* @__PURE__ */ new Set();
    const modifiedSet = /* @__PURE__ */ new Set();
    const deletedSet = /* @__PURE__ */ new Set();
    const fileEntries = [];
    const seenEntryPaths = /* @__PURE__ */ new Set();
    const pushEntry = (status, filePath) => {
      if (seenEntryPaths.has(filePath)) return;
      seenEntryPaths.add(filePath);
      const ownedPathWarning = isPathOutsideOwnedPaths(filePath, options?.ownedPaths);
      const buildArtifactWarning = isBuildArtifactPath(filePath);
      const fileTruncated = truncatedPaths.has(filePath);
      fileEntries.push({
        status,
        path: filePath,
        ...ownedPathWarning ? { ownedPathWarning: true } : {},
        ...buildArtifactWarning ? { buildArtifactWarning: true } : {},
        ...fileTruncated ? { truncated: true } : {}
      });
    };
    for (const op of parseNameStatusZ(statusRes.stdout)) {
      const filePath = toPosixRel(op.newPath.trim());
      if (!filePath) continue;
      if (filePath === SWARM_WORKTREE_DIR || filePath.startsWith(`${SWARM_WORKTREE_DIR}/`)) continue;
      if (filePath === "node_modules" || filePath.startsWith("node_modules/") || filePath.includes("/node_modules/")) continue;
      if (includeSet !== void 0 && !includeSet.has(filePath)) continue;
      if (op.code === "A") {
        addedSet.add(filePath);
        pushEntry("A", filePath);
      } else if (op.code === "D") {
        deletedSet.add(filePath);
        pushEntry("D", filePath);
      } else if (op.code === "R") {
        modifiedSet.add(filePath);
        pushEntry("R", filePath);
      } else {
        modifiedSet.add(filePath);
        pushEntry("M", filePath);
      }
    }
    for (const relItem of prep.modifiedPreExisting) {
      const posix = toPosixRel(relItem);
      if (includeSet !== void 0 && !includeSet.has(posix)) continue;
      const isMod = existsSync10(join12(rootCwd, relItem));
      if (isMod) modifiedSet.add(posix);
      else addedSet.add(posix);
      pushEntry(isMod ? "M" : "A", posix);
    }
    const added = [...addedSet];
    const modified = [...modifiedSet];
    const deleted = [...deletedSet];
    const files = [.../* @__PURE__ */ new Set([...added, ...modified, ...deleted])];
    let statText = statRes.code === 0 ? statRes.stdout.trim() : "";
    const filteredPreExisting = prep.modifiedPreExisting.map(toPosixRel).filter((p) => includeSet === void 0 || includeSet.has(p));
    if (filteredPreExisting.length > 0) {
      const extraLines = filteredPreExisting.map((p) => ` ${p} | (untracked copy modified)`);
      statText = statText ? `${statText}
${extraLines.join("\n")}` : extraLines.join("\n");
    }
    let hasConflict = false;
    let conflict;
    if (files.length > 0) {
      const mergeCheck = await computeMergePlan(rootCwd, rootCwd, workerName, workspacePath, prep.baseSha, options?.includeFiles);
      if (!mergeCheck.ok) {
        hasConflict = true;
        conflict = mergeCheck.conflict;
      }
    }
    const summary = files.length === 0 ? `成员 ${workerName} 的工作树暂无待合入改动。` : `成员 ${workerName} 待合入 ${files.length} 个文件（新增 ${added.length} / 修改 ${modified.length} / 删除 ${deleted.length}）${hasConflict ? " [存在潜在冲突]" : ""}`;
    return {
      ok: true,
      workerName,
      baseSha: prep.baseSha,
      added,
      modified,
      deleted,
      files,
      fileEntries,
      stat: statText,
      diff,
      truncated,
      hasConflict,
      summary,
      ...conflict !== void 0 ? { conflict } : {}
    };
  });
}
async function executeGetFileDiff(rootCwd, workerName, workspacePath, filePath, explicitBaseSha) {
  let relPosix;
  try {
    relPosix = normalizeRepoRelativePath(rootCwd, filePath);
  } catch (err) {
    return { ok: false, workerName, filePath, diff: "", truncated: false, error: err instanceof Error ? err.message : String(err) };
  }
  const wslManifest = readUntrackedManifest(rootCwd, workerName);
  if (wslManifest?.wsl !== void 0 && process.platform === "win32") {
    return getWslExt4FileDiff({
      distro: wslManifest.wsl.distro,
      wslWorkspacePath: wslManifest.wsl.wslWorkspacePath,
      workerName,
      baseSha: explicitBaseSha ?? wslManifest.wsl.baseSha,
      filePath: relPosix
    });
  }
  if (cmpPath(resolve9(rootCwd)) === cmpPath(resolve9(workspacePath)) || !existsSync10(workspacePath)) {
    return { ok: false, workerName, filePath: relPosix, diff: "", truncated: false, error: `工作树 ${workerName} 不存在或运行于 inherit 共享目录` };
  }
  const prep = await inspectWorktreeChanges(rootCwd, workerName, workspacePath, explicitBaseSha);
  if (!prep.ok) return { ok: false, workerName, filePath: relPosix, diff: "", truncated: false, error: prep.conflict };
  if (prep.modifiedPreExisting.some((p) => toPosixRel(p) === relPosix)) {
    const wtFile = join12(workspacePath, relPosix);
    const initialHash = prep.manifest?.files[relPosix];
    const snapPath = initialHash !== void 0 ? baseSnapshotFile(rootCwd, workerName, initialHash) : "";
    const basePath = snapPath && existsSync10(snapPath) ? snapPath : existsSync10(join12(rootCwd, relPosix)) ? join12(rootCwd, relPosix) : "";
    if (!basePath) {
      return { ok: false, workerName, filePath: relPosix, diff: "", truncated: false, error: `缺少基准快照，无法计算未跟踪文件 ${relPosix} 的差异` };
    }
    const diffRes = await runGit(workspacePath, ["diff", "--no-index", "--", basePath, wtFile]);
    if (diffRes.code !== 0 && diffRes.code !== 1) {
      return { ok: false, workerName, filePath: relPosix, diff: "", truncated: false, error: diffRes.stderr.trim() };
    }
    return { ok: true, workerName, filePath: relPosix, diff: rewriteNoIndexDiffHeaders(diffRes.stdout, relPosix), truncated: false };
  }
  return withTempGitIndex(workspacePath, async (indexEnv) => {
    if (prep.brandNewToStage.some((p) => toPosixRel(p) === relPosix)) {
      const staged = await stageBrandNewInTempIndex(workspacePath, indexEnv, [relPosix]);
      if (!staged.ok) return { ok: false, workerName, filePath: relPosix, diff: "", truncated: false, error: staged.conflict };
    }
    const diffRes = await runGit(workspacePath, ["diff", prep.baseSha, "--", relPosix], { env: indexEnv });
    if (diffRes.code !== 0) {
      return { ok: false, workerName, filePath: relPosix, diff: "", truncated: false, error: diffRes.stderr.trim() };
    }
    return { ok: true, workerName, filePath: relPosix, diff: diffRes.stdout, truncated: false };
  });
}
async function executeHasUnlandedChanges(rootCwd, workerName, workspacePath, explicitBaseSha) {
  if (!SAFE_WORKTREE_NAME_RE.test(workerName)) {
    return { hasChanges: false, files: [], error: `非法工作树成员名称 "${workerName}"` };
  }
  const resolvedRoot = resolve9(rootCwd);
  const manifest = readUntrackedManifest(rootCwd, workerName);
  if (manifest?.wsl !== void 0 && process.platform === "win32") {
    const wslCheck = await previewWslExt4Diff({
      distro: manifest.wsl.distro,
      wslWorkspacePath: manifest.wsl.wslWorkspacePath,
      workerName,
      baseSha: explicitBaseSha ?? manifest.wsl.baseSha,
      copiedFiles: manifest.files
    });
    if (!wslCheck.ok) return { hasChanges: false, files: [], error: wslCheck.conflict ?? wslCheck.summary };
    if (wslCheck.files.length === 0) return { hasChanges: false, files: [] };
    const landedWtHashes = manifest.landedWtHashes ?? {};
    if (Object.keys(landedWtHashes).length === 0) return { hasChanges: true, files: wslCheck.files };
    const planCheck = await computeWslMergePlan(rootCwd, rootCwd, workerName, manifest.wsl, manifest, explicitBaseSha);
    if (!planCheck.ok) return { hasChanges: true, files: wslCheck.files };
    const unlanded = [];
    for (const rel of wslCheck.files) {
      const sig = planCheck.wtHashes?.[rel];
      if (sig !== void 0 && landedWtHashes[rel] === sig) continue;
      unlanded.push(rel);
    }
    return { hasChanges: unlanded.length > 0, files: unlanded };
  }
  const slotName = manifest?.slotName ?? findSlotForWorker(rootCwd, workerName);
  const resolvedWt = workspacePath ? resolve9(workspacePath) : manifest?.workspacePath ? resolve9(manifest.workspacePath) : resolve9(resolveWorktreesBaseDir(rootCwd), slotName ?? workerName);
  if (cmpPath(resolvedRoot) === cmpPath(resolvedWt) || !existsSync10(resolvedWt)) {
    return { hasChanges: false, files: [] };
  }
  const prep = await inspectWorktreeChanges(rootCwd, workerName, resolvedWt, explicitBaseSha);
  if (!prep.ok) return { hasChanges: false, files: [], error: prep.conflict };
  return withTempGitIndex(resolvedWt, async (indexEnv) => {
    const staged = await stageBrandNewInTempIndex(resolvedWt, indexEnv, prep.brandNewToStage);
    if (!staged.ok) return { hasChanges: false, files: [], error: staged.conflict };
    const nsRes = await runGit(resolvedWt, ["diff", "--name-status", "-z", prep.baseSha], { env: indexEnv });
    if (nsRes.code !== 0) return { hasChanges: false, files: [], error: nsRes.stderr.trim() };
    const unlanded = /* @__PURE__ */ new Set();
    const landedWtHashes = manifest?.landedWtHashes ?? {};
    for (const op of parseNameStatusZ(nsRes.stdout)) {
      const relPosix = toPosixRel(op.newPath);
      const oldPosix = toPosixRel(op.oldPath);
      if (relPosix === SWARM_WORKTREE_DIR || relPosix.startsWith(`${SWARM_WORKTREE_DIR}/`)) continue;
      if (relPosix === "node_modules" || relPosix.startsWith("node_modules/") || relPosix.includes("/node_modules/")) continue;
      const rootDst = join12(resolvedRoot, relPosix);
      const wtFile = join12(resolvedWt, relPosix);
      if (op.code === "D") {
        if (landedWtHashes[relPosix] === "DELETED") continue;
        if (existsSync10(rootDst)) unlanded.add(relPosix);
        continue;
      }
      const wtSig = sha256File(wtFile);
      if (wtSig !== void 0 && landedWtHashes[relPosix] === wtSig) continue;
      if (!existsSync10(rootDst)) {
        unlanded.add(relPosix);
        continue;
      }
      try {
        if (!buffersMatchContent(readFileSync9(wtFile), readFileSync9(rootDst))) unlanded.add(relPosix);
      } catch {
        unlanded.add(relPosix);
      }
      if (op.code === "R" && oldPosix !== relPosix && landedWtHashes[oldPosix] !== "DELETED" && existsSync10(join12(resolvedRoot, oldPosix))) {
        unlanded.add(oldPosix);
      }
    }
    for (const relItem of prep.modifiedPreExisting) {
      const relPosix = toPosixRel(relItem);
      const rootDst = join12(resolvedRoot, relItem);
      const wtFile = join12(resolvedWt, relItem);
      const wtSig = sha256File(wtFile);
      if (wtSig !== void 0 && landedWtHashes[relPosix] === wtSig) continue;
      if (!existsSync10(rootDst)) {
        unlanded.add(relPosix);
        continue;
      }
      try {
        if (!buffersMatchContent(readFileSync9(wtFile), readFileSync9(rootDst))) unlanded.add(relPosix);
      } catch {
        unlanded.add(relPosix);
      }
    }
    const files = [...unlanded];
    return { hasChanges: files.length > 0, files };
  });
}

// src/modules/workspace/rollback.ts
import { existsSync as existsSync11, mkdirSync as mkdirSync7, readFileSync as readFileSync10, rmSync as rmSync8, writeFileSync as writeFileSync8 } from "node:fs";
import { join as join13 } from "node:path";
function restoreBundleEntries(rootCwd, bundleDir, entries) {
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i];
    const dstPath = join13(rootCwd, entry.relPath);
    try {
      if (!entry.existed) {
        if (lstatExists(dstPath)) {
          rmSync8(dstPath, { force: true });
          removeEmptyParentDirs(rootCwd, dstPath);
        }
      } else if (entry.backupFile) {
        const bakPath = join13(bundleDir, entry.backupFile);
        if (existsSync11(bakPath)) {
          writeFileAtomic(dstPath, readFileSync10(bakPath), entry.mode);
        }
      }
    } catch {
    }
  }
}
function commitTransactionalLand(rootCwd, workerName, workspacePath, isWslRemote, plan, options) {
  const landId = options?.landId ?? generateLandId();
  assertSafeLandId(landId);
  const bundleDir = rollbackBundleDir(rootCwd, landId);
  mkdirSync7(bundleDir, { recursive: true });
  const bundleEntries = [];
  const plannedWriteList = [...plan.writes.entries()];
  const deleteSet = new Set(plan.deletes);
  const wtHashes = {};
  for (const [relPosix] of plannedWriteList) {
    const wtHash = plan.wtHashes?.[relPosix] ?? (isWslRemote ? void 0 : sha256File(join13(workspacePath, relPosix)));
    if (wtHash !== void 0) wtHashes[relPosix] = wtHash;
  }
  for (const relPosix of deleteSet) {
    if (!plan.writes.has(relPosix)) wtHashes[relPosix] = "DELETED";
  }
  try {
    let backupIdx = 0;
    const recordOriginal = (relPosix, deletedByLand, landedBuf) => {
      const safeRel = normalizeRepoRelativePath(rootCwd, relPosix);
      const dstPath = join13(rootCwd, safeRel);
      if (existsSync11(dstPath)) {
        const origBuf = readFileSync10(dstPath);
        const backupFile = `${backupIdx}.bak`;
        backupIdx += 1;
        writeFileSync8(join13(bundleDir, backupFile), origBuf);
        bundleEntries.push({
          relPath: safeRel,
          existed: true,
          backupFile,
          originalSha256: sha256Buffer(origBuf),
          ...landedBuf !== void 0 ? { landedSha256: sha256Buffer(landedBuf) } : {},
          deletedByLand,
          mode: getFileMode(dstPath)
        });
      } else {
        bundleEntries.push({
          relPath: safeRel,
          existed: false,
          ...landedBuf !== void 0 ? { landedSha256: sha256Buffer(landedBuf) } : {},
          deletedByLand
        });
      }
    };
    for (const [relPosix, write] of plannedWriteList) recordOriginal(relPosix, false, write.buf);
    for (const relPosix of deleteSet) {
      if (!plan.writes.has(relPosix)) recordOriginal(relPosix, true);
    }
    const manifest = {
      v: 1,
      landId,
      member: workerName,
      landedAt: Date.now(),
      files: plan.appliedFiles,
      entries: bundleEntries,
      rolledBack: false,
      wtHashes
    };
    writeRollbackManifest(rootCwd, manifest);
  } catch (err) {
    try {
      rmSync8(bundleDir, { recursive: true, force: true });
    } catch {
    }
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      workerName,
      appliedFiles: [],
      summary: `合入前创建回滚快照失败，主工作树未作任何修改：${msg}`,
      conflict: msg
    };
  }
  const touched = [];
  const entryByPath = new Map(bundleEntries.map((e) => [e.relPath, e]));
  try {
    for (const [relPosix, write] of plannedWriteList) {
      const rec = entryByPath.get(relPosix);
      if (rec) touched.push(rec);
      writeFileAtomic(join13(rootCwd, relPosix), write.buf, write.mode);
    }
    for (const relPosix of deleteSet) {
      if (plan.writes.has(relPosix)) continue;
      const dstPath = join13(rootCwd, relPosix);
      const rec = entryByPath.get(relPosix);
      if (rec) touched.push(rec);
      if (existsSync11(dstPath)) {
        rmSync8(dstPath, { force: true });
        removeEmptyParentDirs(rootCwd, dstPath);
      }
    }
  } catch (err) {
    restoreBundleEntries(rootCwd, bundleDir, touched);
    const aborted = readRollbackManifest(rootCwd, landId);
    if (aborted) {
      try {
        writeRollbackManifest(rootCwd, { ...aborted, rolledBack: true, rolledBackAt: Date.now() });
      } catch {
      }
    }
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      workerName,
      appliedFiles: [],
      summary: `合入 ${workerName} 写入时发生异常，已自动完整回滚主工作树：${msg}`,
      conflict: msg
    };
  }
  const workerManifest = readUntrackedManifest(rootCwd, workerName);
  if (workerManifest !== void 0 && Object.keys(wtHashes).length > 0) {
    writeUntrackedManifest(rootCwd, workerName, {
      ...workerManifest,
      landedWtHashes: { ...workerManifest.landedWtHashes ?? {}, ...wtHashes }
    });
  }
  return {
    ok: true,
    workerName,
    appliedFiles: plan.appliedFiles,
    landId,
    summary: `已将 ${workerName} 的 ${plan.appliedFiles.length} 个文件改动合入主工作树 (${landId})：${plan.appliedFiles.join(", ")}`,
    ...options?.shadowVerify !== void 0 ? { shadowVerify: options.shadowVerify } : {},
    ...options?.skippedVerify !== void 0 ? { skippedVerify: options.skippedVerify } : {}
  };
}
function executeRollbackLand(rootCwd, landId) {
  if (!SAFE_LAND_ID_RE.test(landId)) {
    return { ok: false, landId, restoredFiles: [], removedFiles: [], summary: `非法合入记录编号 "${landId}"`, error: "INVALID_LAND_ID" };
  }
  const manifest = readRollbackManifest(rootCwd, landId);
  if (manifest === void 0) {
    return { ok: false, landId, restoredFiles: [], removedFiles: [], summary: `未找到合入记录 ${landId} 的回滚包。`, error: "ROLLBACK_BUNDLE_NOT_FOUND" };
  }
  if (manifest.rolledBack) {
    return { ok: false, landId, workerName: manifest.member, restoredFiles: [], removedFiles: [], summary: `合入记录 ${landId} 此前已撤销，跳过重复回滚。`, error: "ALREADY_ROLLED_BACK" };
  }
  const bundleDir = rollbackBundleDir(rootCwd, landId);
  const fail = (msg, summaryPrefix = `撤销合入 ${landId} 失败：`) => ({
    ok: false,
    landId,
    workerName: manifest.member,
    restoredFiles: [],
    removedFiles: [],
    summary: `${summaryPrefix}${msg}`,
    error: msg
  });
  for (const entry of manifest.entries) {
    let safeRel;
    try {
      safeRel = normalizeRepoRelativePath(rootCwd, entry.relPath);
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err), "回滚包路径校验失败：");
    }
    const dstPath = join13(rootCwd, safeRel);
    if (!entry.existed) {
      if (existsSync11(dstPath) && entry.landedSha256 !== void 0 && sha256File(dstPath) !== entry.landedSha256) {
        return fail(`文件 ${safeRel} 在合入后已被修改，拒绝覆盖/删除以防破坏其他变更`);
      }
    } else {
      if (!entry.backupFile || !SAFE_BACKUP_FILE_RE.test(entry.backupFile) || !existsSync11(join13(bundleDir, entry.backupFile))) {
        return fail(`回滚备份文件缺失或非法：${safeRel}`);
      }
      if (entry.deletedByLand) {
        if (existsSync11(dstPath) && sha256File(dstPath) !== entry.originalSha256) {
          return fail(`文件 ${safeRel} 在删除后已被重新创建并修改，拒绝覆盖`);
        }
      } else if (!existsSync11(dstPath)) {
        return fail(`文件 ${safeRel} 在合入后已被删除，拒绝盲目恢复`);
      } else if (entry.landedSha256 !== void 0) {
        const curHash = sha256File(dstPath);
        if (curHash !== entry.landedSha256 && curHash !== entry.originalSha256) {
          return fail(`文件 ${safeRel} 在合入后已被再次修改，拒绝盲目回滚覆盖`);
        }
      }
    }
  }
  const restoredFiles = [];
  const removedFiles = [];
  try {
    for (let i = manifest.entries.length - 1; i >= 0; i -= 1) {
      const entry = manifest.entries[i];
      const dstPath = join13(rootCwd, entry.relPath);
      if (!entry.existed) {
        if (existsSync11(dstPath)) {
          rmSync8(dstPath, { force: true });
          removeEmptyParentDirs(rootCwd, dstPath);
          removedFiles.push(entry.relPath);
        }
      } else if (entry.backupFile) {
        writeFileAtomic(dstPath, readFileSync10(join13(bundleDir, entry.backupFile)), entry.mode);
        restoredFiles.push(entry.relPath);
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      landId,
      workerName: manifest.member,
      restoredFiles,
      removedFiles,
      summary: `撤销合入 ${landId} 写入失败，未标记为已撤销：${msg}`,
      error: msg
    };
  }
  writeRollbackManifest(rootCwd, { ...manifest, rolledBack: true, rolledBackAt: Date.now() });
  const workerManifest = readUntrackedManifest(rootCwd, manifest.member);
  if (workerManifest?.landedWtHashes && manifest.wtHashes) {
    const nextLanded = { ...workerManifest.landedWtHashes };
    let changed = false;
    for (const [relPosix, sig] of Object.entries(manifest.wtHashes)) {
      if (nextLanded[relPosix] === sig) {
        delete nextLanded[relPosix];
        changed = true;
      }
    }
    if (changed) {
      writeUntrackedManifest(rootCwd, manifest.member, { ...workerManifest, landedWtHashes: nextLanded });
    }
  }
  return {
    ok: true,
    landId,
    workerName: manifest.member,
    restoredFiles,
    removedFiles,
    summary: `已撤销合入 ${landId}（恢复 ${restoredFiles.length} 个文件，移除 ${removedFiles.length} 个新增文件）。`
  };
}

// src/modules/workspace/manager.ts
var SwarmWorktreeManager = class {
  defaultUseSlotPool;
  maxSlots;
  events;
  constructor(options = {}) {
    this.defaultUseSlotPool = options.useSlotPool ?? false;
    this.maxSlots = Math.max(1, Math.trunc(options.maxSlots ?? DEFAULT_MAX_SLOTS));
    this.events = options.events;
  }
  /** Check whether `rootCwd` is inside a Git repository with at least one commit (`HEAD`). */
  async isGitRepoReady(rootCwd) {
    const ver = await runGit(rootCwd, ["--version"]);
    if (ver.code !== 0) return { ready: false, reason: "git 不可用" };
    const inside = await runGit(rootCwd, ["rev-parse", "--is-inside-work-tree"]);
    if (inside.code !== 0 || inside.stdout.trim() !== "true") {
      return { ready: false, reason: "当前目录不是 Git 仓库" };
    }
    const head = await runGit(rootCwd, ["rev-parse", "--verify", "HEAD"]);
    if (head.code !== 0) return { ready: false, reason: "Git 仓库尚无任何提交 (HEAD)" };
    return { ready: true, headSha: head.stdout.trim() };
  }
  /** Return true when `workerName` is backed by a WSL2 native ext4 mirrored worktree handle. */
  isWslWorktree(rootCwd, workerName) {
    return readUntrackedManifest(rootCwd, workerName)?.wsl !== void 0;
  }
  /** Register an externally created WSL2 ext4 worktree handle into the workspace manifest. */
  registerWslTree(rootCwd, workerName, handle, copiedFiles = {}) {
    assertSafeWorktreeName(workerName);
    writeUntrackedManifest(rootCwd, workerName, {
      baseSha: handle.baseSha,
      files: copiedFiles,
      workspacePath: handle.wslWorkspacePath,
      wsl: handle
    });
  }
  /** Create an isolated detached Git worktree (or WSL2 ext4 mirror) with `inherit` fallback. */
  async createTree(rootCwd, workerName, options = {}) {
    assertSafeWorktreeName(workerName);
    return withRepoLock(rootCwd, async () => {
      const check = await this.isGitRepoReady(rootCwd);
      if (!check.ready || !check.headSha) {
        return {
          workspaceMode: "inherit",
          workspacePath: rootCwd,
          fallbackReason: check.reason ?? "Git 工作树不可用，已降级为 inherit 共享目录"
        };
      }
      if (options.agentEnv === "wsl" && process.platform === "win32") {
        const wslRes = await this.createWslMirrorUnlocked(rootCwd, workerName, check.headSha, options);
        if (wslRes.workspaceMode === "tree") return wslRes;
        const hostRes = await this.createLocalTreeUnlocked(rootCwd, workerName, check.headSha, options);
        const wslReason = wslRes.fallbackReason ?? "WSL2 ext4 worktree 创建失败";
        return {
          ...hostRes,
          ...hostRes.workspaceMode === "tree" ? { agentEnv: "host" } : {},
          fallbackReason: hostRes.fallbackReason ? `${wslReason}；宿主隔离工作树回退亦失败：${hostRes.fallbackReason}` : `${wslReason}，已自动回退至宿主机隔离工作树`
        };
      }
      return this.createLocalTreeUnlocked(rootCwd, workerName, check.headSha, options);
    });
  }
  async createLocalTreeUnlocked(rootCwd, workerName, headSha, options) {
    const worktreesDir = resolveWorktreesBaseDir(rootCwd);
    const useSlotPool = (options.useSlotPool ?? this.defaultUseSlotPool) && process.platform === "win32";
    let slotName;
    let dirName = workerName;
    if (useSlotPool) {
      const allocated = allocateSlot(rootCwd, workerName, this.maxSlots);
      if (allocated === null) {
        return {
          workspaceMode: "inherit",
          workspacePath: rootCwd,
          fallbackReason: `Windows worktree 槽位池已满（maxSlots=${this.maxSlots}），已降级为 inherit`
        };
      }
      slotName = allocated;
      dirName = allocated;
    }
    const wtPath = resolve10(worktreesDir, dirName);
    if (!isInsideRoot(wtPath, worktreesDir) || cmpPath(wtPath) === cmpPath(worktreesDir)) {
      if (slotName) releaseSlot2(rootCwd, slotName, workerName);
      throw new Error(`dsh-swarm: 工作树路径越界 "${dirName}"`);
    }
    let worktreeAdded = false;
    let reusedExistingSlot = false;
    try {
      await ensureGitExclude(rootCwd);
      const snap = await snapshotTrackedWorkingTree(rootCwd, headSha);
      if (!snap.ok) {
        if (slotName) releaseSlot2(rootCwd, slotName, workerName);
        return { workspaceMode: "inherit", workspacePath: rootCwd, fallbackReason: `${snap.reason}，已降级为 inherit` };
      }
      const baseSha = snap.baseSha;
      mkdirSync8(dirname9(wtPath), { recursive: true });
      if (slotName && lstatExists(wtPath) && existsSync12(join14(wtPath, ".git"))) {
        unlinkAllWorktreeLinks(wtPath);
        const resetRes = await runGit(wtPath, ["checkout", "--detach", "--force", baseSha]);
        const cleanRes = resetRes.code === 0 ? await runGit(wtPath, ["clean", "-fd"]) : resetRes;
        if (resetRes.code === 0 && cleanRes.code === 0) {
          worktreeAdded = true;
          reusedExistingSlot = true;
        }
      }
      if (!reusedExistingSlot) {
        if (lstatExists(wtPath)) {
          await this.removeTreeUnlocked(rootCwd, wtPath, workerName, { forceDeleteSlotDir: true });
        }
        await runGit(rootCwd, ["worktree", "prune"]);
        const add = await runGit(rootCwd, ["worktree", "add", "--detach", wtPath, baseSha]);
        if (add.code !== 0) {
          if (slotName) releaseSlot2(rootCwd, slotName, workerName);
          return {
            workspaceMode: "inherit",
            workspacePath: rootCwd,
            fallbackReason: `git worktree add 失败，已降级为 inherit：${add.stderr.trim()}`
          };
        }
        worktreeAdded = true;
      }
      const snapDir = baseSnapshotDir(rootCwd, workerName);
      if (lstatExists(snapDir)) rmSync9(snapDir, { recursive: true, force: true });
      const copiedFiles = await copySmallUntrackedFiles(rootCwd, wtPath, (_relPosix, dstFile, hash) => {
        try {
          const snapFile = baseSnapshotFile(rootCwd, workerName, hash);
          if (!existsSync12(snapFile)) {
            mkdirSync8(snapDir, { recursive: true });
            copyFileSync2(dstFile, snapFile);
          }
        } catch {
        }
      });
      const links = linkCompatibleNodeModules(rootCwd, wtPath);
      writeUntrackedManifest(rootCwd, workerName, {
        baseSha,
        files: copiedFiles,
        links,
        ...slotName ? { slotName } : {},
        workspacePath: wtPath
      });
      return { workspaceMode: "tree", workspacePath: wtPath, baseSha, ...slotName ? { slotName } : {} };
    } catch (error) {
      if (worktreeAdded || lstatExists(wtPath)) {
        await this.removeTreeUnlocked(rootCwd, wtPath, workerName).catch(() => {
        });
      }
      if (slotName) releaseSlot2(rootCwd, slotName, workerName);
      return {
        workspaceMode: "inherit",
        workspacePath: rootCwd,
        fallbackReason: `创建 Git worktree 异常，已降级为 inherit：${error instanceof Error ? error.message : String(error)}`
      };
    }
  }
  async createWslMirrorUnlocked(rootCwd, workerName, headSha, options) {
    try {
      await ensureGitExclude(rootCwd);
      const snap = await snapshotTrackedWorkingTree(rootCwd, headSha);
      if (!snap.ok) {
        return { workspaceMode: "inherit", workspacePath: rootCwd, fallbackReason: snap.reason };
      }
      const created = await createWslExt4Worktree({
        rootCwd,
        workerName,
        distro: options.wslDistro ?? DEFAULT_WSL_DISTRO,
        baseSha: snap.baseSha
      });
      const snapDir = baseSnapshotDir(rootCwd, workerName);
      if (lstatExists(snapDir)) rmSync9(snapDir, { recursive: true, force: true });
      for (const [relPosix, hash] of Object.entries(created.copiedFiles)) {
        try {
          const src = join14(rootCwd, relPosix);
          const dst = baseSnapshotFile(rootCwd, workerName, hash);
          if (existsSync12(src) && !existsSync12(dst)) {
            mkdirSync8(snapDir, { recursive: true });
            copyFileSync2(src, dst);
          }
        } catch {
        }
      }
      writeUntrackedManifest(rootCwd, workerName, {
        baseSha: created.handle.baseSha,
        files: created.copiedFiles,
        workspacePath: created.handle.wslWorkspacePath,
        wsl: created.handle
      });
      return {
        workspaceMode: "tree",
        workspacePath: created.handle.wslWorkspacePath,
        baseSha: created.handle.baseSha,
        agentEnv: "wsl"
      };
    } catch (err) {
      return {
        workspaceMode: "inherit",
        workspacePath: rootCwd,
        fallbackReason: `创建 WSL2 ext4 worktree 失败：${err instanceof Error ? err.message : String(err)}`
      };
    }
  }
  /** Compute full index-free 3-way merge plan against `targetDir` (local or WSL2). */
  async computeMergePlan(rootCwd, targetDir, workerName, workspacePath, explicitBaseSha, includeFiles) {
    return computeMergePlan(rootCwd, targetDir, workerName, workspacePath, explicitBaseSha, includeFiles);
  }
  /** Truly read-only preview of pending changes from a worker's isolated Git worktree. */
  async previewLand(rootCwd, workerName, workspacePath, explicitBaseSha, options) {
    return withRepoLock(rootCwd, () => executePreviewLand(rootCwd, workerName, workspacePath, explicitBaseSha, options));
  }
  /** Fetch the full untruncated unified diff for a single file on demand. */
  async getFileDiff(rootCwd, workerName, workspacePath, filePath, explicitBaseSha) {
    return withRepoLock(rootCwd, () => executeGetFileDiff(rootCwd, workerName, workspacePath, filePath, explicitBaseSha));
  }
  /** Check whether a worker's isolated tree still holds unlanded changes. */
  async hasUnlandedChanges(rootCwd, workerName, workspacePath, explicitBaseSha) {
    return withRepoLock(rootCwd, () => executeHasUnlandedChanges(rootCwd, workerName, workspacePath, explicitBaseSha));
  }
  /** Transactionally land verified changes from `workspacePath` back into `rootCwd`. */
  async landTree(rootCwd, workerName, workspacePath, explicitBaseSha, options) {
    return withRepoLock(rootCwd, async () => {
      const wslManifest = readUntrackedManifest(rootCwd, workerName);
      const isWslRemote = wslManifest?.wsl !== void 0 && process.platform === "win32";
      if (!isWslRemote && (cmpPath(resolve10(rootCwd)) === cmpPath(resolve10(workspacePath)) || !existsSync12(workspacePath))) {
        return {
          ok: true,
          workerName,
          appliedFiles: [],
          summary: `成员 ${workerName} 运行于共享目录 (inherit)，无需合入工作树。`
        };
      }
      const plan = await computeMergePlan(rootCwd, rootCwd, workerName, workspacePath, explicitBaseSha, options?.includeFiles);
      if (!plan.ok) {
        return { ok: false, workerName, appliedFiles: [], summary: plan.summary, conflict: plan.conflict };
      }
      if (plan.writes.size === 0 && plan.deletes.length === 0) {
        return {
          ok: true,
          workerName,
          appliedFiles: [],
          summary: options?.includeFiles !== void 0 ? `成员 ${workerName} 所选文件没有需要合入的改动。` : `成员 ${workerName} 的工作树没有需要合入的改动。`
        };
      }
      const result = commitTransactionalLand(rootCwd, workerName, workspacePath, isWslRemote, plan, options);
      if (this.events && options?.sessionId) {
        this.events.emit("land:completed", {
          sessionId: options.sessionId,
          handoffId: options.handoffId ?? "",
          result,
          ts: Date.now()
        });
      }
      return result;
    });
  }
  /** Precisely reverse a single transactional `landId` without clobbering unrelated changes. */
  async rollbackLand(rootCwd, landId, meta) {
    return withRepoLock(rootCwd, async () => {
      const result = executeRollbackLand(rootCwd, landId);
      if (this.events && meta?.sessionId) {
        this.events.emit("land:rolledback", {
          sessionId: meta.sessionId,
          handoffId: meta.handoffId ?? "",
          result,
          ts: Date.now()
        });
      }
      return result;
    });
  }
  /** Remove a worker's Git worktree safely after unlinking all `node_modules` links first. */
  async removeTree(rootCwd, workspacePath, workerName) {
    return withRepoLock(rootCwd, () => this.removeTreeUnlocked(rootCwd, workspacePath, workerName));
  }
  async removeTreeUnlocked(rootCwd, workspacePath, workerName, opts) {
    const manifest = workerName ? readUntrackedManifest(rootCwd, workerName) : void 0;
    if (manifest?.wsl !== void 0 && process.platform === "win32") {
      try {
        await removeWslExt4Worktree({
          distro: manifest.wsl.distro,
          wslWorkspacePath: manifest.wsl.wslWorkspacePath,
          repoHash: manifest.wsl.repoHash,
          cleanRoot: manifest.wsl.cleanRoot
        });
      } finally {
        if (workerName) removeUntrackedManifest(rootCwd, workerName);
      }
      return;
    }
    const recordedLinks = manifest?.links;
    const resolvedRoot = resolve10(rootCwd);
    const resolvedWt = workspacePath ? resolve10(workspacePath) : "";
    if (!resolvedWt || cmpPath(resolvedRoot) === cmpPath(resolvedWt)) {
      if (workerName) removeUntrackedManifest(rootCwd, workerName);
      return;
    }
    const roots = resolveManagedWorktreeRoots(rootCwd);
    const allowedBases = [resolve10(roots.rootCwd, SWARM_WORKTREE_DIR, WORKTREES_SUBDIR)];
    if (roots.nativeWtRoot !== null) allowedBases.push(resolve10(roots.nativeWtRoot, WORKTREES_SUBDIR));
    const insideAllowed = allowedBases.some((base) => isInsideRoot(resolvedWt, base) && cmpPath(resolvedWt) !== cmpPath(base));
    if (!insideAllowed) throw new Error(`dsh-swarm: 拒绝删除 worktrees 沙盒外路径 "${workspacePath}"`);
    const dirName = process.platform === "win32" ? win32.basename(resolvedWt) : resolvedWt.slice(dirname9(resolvedWt).length).replace(/^[/\\]+/, "");
    const isPooledSlot = SAFE_SLOT_NAME_RE.test(dirName) && (manifest?.slotName === dirName || Object.hasOwn(readSlotRegistry(rootCwd).slots, dirName));
    if (lstatExists(resolvedWt)) {
      if (lstatSync5(resolvedWt).isSymbolicLink()) {
        unlinkSync2(resolvedWt);
      } else {
        unlinkAllWorktreeLinks(resolvedWt, recordedLinks);
        if (isPooledSlot && !opts?.forceDeleteSlotDir && existsSync12(join14(resolvedWt, ".git"))) {
          await runGit(resolvedWt, ["checkout", "--detach", "--force", "HEAD"]);
          await runGit(resolvedWt, ["clean", "-fd"]);
          releaseSlot2(rootCwd, dirName, workerName);
          if (workerName) removeUntrackedManifest(rootCwd, workerName);
          return;
        }
        const rmRes = await runGit(rootCwd, ["worktree", "remove", "--force", resolvedWt]);
        if (rmRes.code !== 0 && lstatExists(resolvedWt)) {
          unlinkAllWorktreeLinks(resolvedWt, recordedLinks);
          rmSync9(resolvedWt, { recursive: true, force: true });
        }
      }
    }
    if (isPooledSlot) deleteSlotEntry(rootCwd, dirName);
    if (workerName) removeUntrackedManifest(rootCwd, workerName);
    await runGit(rootCwd, ["worktree", "prune"]);
  }
  /** Remove stale worktrees, WSL2 ext4 mirrors, and orphaned manifests/snapshots. */
  async pruneOrphanedTrees(rootCwd, activeWorkspacePaths = /* @__PURE__ */ new Set(), options) {
    return withRepoLock(rootCwd, async () => {
      const swarmDir = join14(rootCwd, SWARM_WORKTREE_DIR);
      const roots = resolveManagedWorktreeRoots(rootCwd);
      const hasGit = existsSync12(join14(rootCwd, ".git"));
      const hasSwarmDir = existsSync12(swarmDir);
      const hasNativeWt = roots.nativeWtRoot !== null && existsSync12(resolve10(roots.nativeWtRoot, WORKTREES_SUBDIR));
      if (!hasGit && !hasSwarmDir && !hasNativeWt) {
        return { removed: [] };
      }
      const wtDirs = [resolve10(roots.rootCwd, SWARM_WORKTREE_DIR, WORKTREES_SUBDIR)];
      if (roots.nativeWtRoot !== null) wtDirs.push(resolve10(roots.nativeWtRoot, WORKTREES_SUBDIR));
      const activeCmp = /* @__PURE__ */ new Set();
      const activeWslPosix = /* @__PURE__ */ new Set();
      for (const p of activeWorkspacePaths) {
        if (!p) continue;
        if (p.startsWith("/")) activeWslPosix.add(p.replace(/\/+$/, ""));
        activeCmp.add(cmpPath(resolve10(p)));
      }
      const removed = [];
      const survivingTreePaths = /* @__PURE__ */ new Set();
      for (const worktreesDir of wtDirs) {
        if (!existsSync12(worktreesDir)) continue;
        for (const entry of readdirSync5(worktreesDir, { withFileTypes: true })) {
          if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
          const childPath = resolve10(worktreesDir, entry.name);
          if (activeCmp.has(cmpPath(childPath))) {
            survivingTreePaths.add(cmpPath(childPath));
            continue;
          }
          const isSlot = SAFE_SLOT_NAME_RE.test(entry.name);
          const slotOwner = isSlot ? findWorkerForSlot(rootCwd, entry.name) : void 0;
          if (isSlot && slotOwner === void 0 && !options?.destroyUnusedSlots) {
            survivingTreePaths.add(cmpPath(childPath));
            continue;
          }
          const logicalName = slotOwner ?? entry.name;
          await this.removeTreeUnlocked(rootCwd, childPath, logicalName, { forceDeleteSlotDir: Boolean(options?.destroyUnusedSlots) });
          removed.push(logicalName);
        }
      }
      if (existsSync12(swarmDir)) {
        for (const entry of readdirSync5(swarmDir, { withFileTypes: true })) {
          if (entry.isFile() && entry.name.startsWith(UNTRACKED_MANIFEST_PREFIX) && entry.name.endsWith(".json")) {
            const workerName = entry.name.slice(UNTRACKED_MANIFEST_PREFIX.length, -".json".length);
            if (!SAFE_WORKTREE_NAME_RE.test(workerName)) continue;
            const m = readUntrackedManifest(rootCwd, workerName);
            if (m?.wsl !== void 0 && process.platform === "win32") {
              if (activeWslPosix.has(m.wsl.wslWorkspacePath.replace(/\/+$/, ""))) continue;
              await removeWslExt4Worktree({
                distro: m.wsl.distro,
                wslWorkspacePath: m.wsl.wslWorkspacePath,
                repoHash: m.wsl.repoHash,
                cleanRoot: m.wsl.cleanRoot
              }).catch(() => {
              });
              removeUntrackedManifest(rootCwd, workerName);
              removed.push(workerName);
              continue;
            }
            const expectedPath = m?.workspacePath ? resolve10(m.workspacePath) : resolve10(resolveWorktreesBaseDir(rootCwd), m?.slotName ?? workerName);
            if (activeCmp.has(cmpPath(expectedPath)) || survivingTreePaths.has(cmpPath(expectedPath)) || lstatExists(expectedPath)) continue;
            removeUntrackedManifest(rootCwd, workerName);
          } else if (entry.isDirectory() && entry.name.startsWith(UNTRACKED_BASE_PREFIX)) {
            const workerName = entry.name.slice(UNTRACKED_BASE_PREFIX.length);
            if (!SAFE_WORKTREE_NAME_RE.test(workerName)) continue;
            const defaultTree = resolve10(resolveWorktreesBaseDir(rootCwd), workerName);
            if (!existsSync12(manifestPath(rootCwd, workerName)) && !activeCmp.has(cmpPath(defaultTree)) && !lstatExists(defaultTree)) {
              try {
                rmSync9(join14(swarmDir, entry.name), { recursive: true, force: true });
              } catch {
              }
            }
          }
        }
      }
      if (hasGit) {
        await runGit(rootCwd, ["worktree", "prune"]);
      }
      return { removed };
    });
  }
};

// src/modules/workspace/guard.ts
import { lstatSync as lstatSync6, readlinkSync, realpathSync } from "node:fs";
import { dirname as dirname10, isAbsolute as isAbsolute3, join as join15, relative as relative2, resolve as resolve11, win32 as win322 } from "node:path";
function canonicalizeTargetPath(workspaceRoot, rawPath, depth = 0) {
  if (depth > MAX_SYMLINK_DEPTH) {
    throw new Error("dsh-swarm: symlink resolution depth exceeded");
  }
  const cleanRaw = rawPath.replace(/^(?:\\\\\?\\|\/\/\?\/)(?=[A-Za-z]:[\\/])/, "");
  const resolved = isAbsolute3(cleanRaw) ? resolve11(cleanRaw) : resolve11(workspaceRoot, cleanRaw);
  const missing = [];
  let cursor = resolved;
  while (true) {
    let st;
    try {
      st = lstatSync6(cursor);
    } catch {
      st = void 0;
    }
    if (st !== void 0) {
      try {
        const real = realpathSync.native(cursor);
        return normalizeSlashes(missing.length > 0 ? join15(real, ...missing.reverse()) : real);
      } catch {
        if (st.isSymbolicLink()) {
          const linkTarget = readlinkSync(cursor);
          const resolvedLink = isAbsolute3(linkTarget) ? linkTarget : resolve11(dirname10(cursor), linkTarget);
          const canonicalLink = canonicalizeTargetPath(dirname10(cursor), resolvedLink, depth + 1);
          return normalizeSlashes(missing.length > 0 ? join15(canonicalLink, ...missing.reverse()) : canonicalLink);
        }
      }
    }
    const parent = dirname10(cursor);
    if (parent === cursor) return normalizeSlashes(resolved);
    const base = process.platform === "win32" ? win322.basename(cursor) : cursor.slice(parent.length).replace(/^[/\\]+/, "");
    missing.push(base);
    cursor = parent;
  }
}
function extractApplyPatchPaths(patchText) {
  const paths = [];
  const re = /^\s*\*\*\*\s+(?:Add File|Update File|Delete File|Move to):\s*(.+?)\s*$/gmu;
  let match;
  while ((match = re.exec(patchText)) !== null) {
    const p = match[1].trim();
    if (p.length > 0) paths.push(p);
  }
  return paths;
}
function installOwnedPathsGuard(agentCtx, workspaceRoot, ownedPaths) {
  const canonicalRoot = canonicalizeTargetPath(workspaceRoot, ".");
  const canonicalOwned = ownedPaths.map((p) => p.trim()).filter(Boolean).filter((p) => !isForbiddenWinPath(p)).map((p) => canonicalizeTargetPath(canonicalRoot, p));
  return agentCtx.tools.guard((exec) => {
    const name2 = exec.name;
    if (name2 !== "write" && name2 !== "edit" && name2 !== "apply_patch" && name2 !== "str_replace_editor") {
      return void 0;
    }
    const args = typeof exec.arguments === "object" && exec.arguments !== null ? exec.arguments : {};
    if (name2 === "str_replace_editor" && args.command === "view") {
      return void 0;
    }
    let targets = [];
    if (name2 === "write" || name2 === "edit") {
      if (typeof args.file_path === "string" && args.file_path.trim().length > 0) targets = [args.file_path.trim()];
    } else if (name2 === "str_replace_editor") {
      const p = typeof args.path === "string" ? args.path : typeof args.file_path === "string" ? args.file_path : "";
      if (p.trim().length > 0) targets = [p.trim()];
    } else if (name2 === "apply_patch") {
      if (typeof args.input === "string") targets = extractApplyPatchPaths(args.input);
    }
    if (targets.length === 0) {
      return {
        code: "DSH_SWARM_WRITE_SCOPE_DENIED",
        reason: `无法解析工具 "${name2}" 的写入目标路径，已按最小权限原则拒绝。`
      };
    }
    if (canonicalOwned.length === 0) {
      return {
        code: "DSH_SWARM_WRITE_SCOPE_DENIED",
        reason: `当前成员处于 inherit 共享目录模式且未分配 ownedPaths，禁止修改文件 (${targets.join(", ")})。`
      };
    }
    for (const rawTarget of targets) {
      if (isForbiddenWinPath(rawTarget)) {
        return {
          code: "DSH_SWARM_WRITE_SCOPE_DENIED",
          reason: `写入路径 "${rawTarget}" 包含非法设备/UNC/ADS/NUL 语法，已拒绝。`
        };
      }
      let canonicalTarget;
      try {
        canonicalTarget = canonicalizeTargetPath(canonicalRoot, rawTarget);
      } catch {
        return {
          code: "DSH_SWARM_WRITE_SCOPE_DENIED",
          reason: `写入路径 "${rawTarget}" 解析符号链接失败或存在循环，已拒绝。`
        };
      }
      const inWorkspace = isInsideRoot(canonicalTarget, canonicalRoot);
      const inOwned = canonicalOwned.some((owner) => isInsideRoot(canonicalTarget, owner));
      if (!inWorkspace || !inOwned) {
        const relDisplay = toPosixRel(relative2(canonicalRoot, canonicalTarget));
        return {
          code: "DSH_SWARM_WRITE_SCOPE_DENIED",
          reason: `写入路径 "${relDisplay || rawTarget}" 超出你的 ownedPaths 范围 [${ownedPaths.join(", ")}]。请仅修改你负责的文件，或通过 post_message @coordinator 申请调整。`
        };
      }
    }
    return void 0;
  });
}

// src/modules/workspace/index.ts
var WORKSPACE_TOKEN = createServiceToken("swarm.workspace");
function createWorkspaceModule(options = {}) {
  return {
    id: "workspace",
    dependsOn: ["proc"],
    description: "Git worktree lifecycle, WSL2 ext4 mirror, 3-way merge, transactional rollback & ownedPaths guard",
    setup(kctx) {
      const manager = new SwarmWorktreeManager({ ...options, events: kctx.events });
      kctx.provide(WORKSPACE_TOKEN, manager);
    }
  };
}

// src/modules/shadow-verify/detect.ts
import { existsSync as existsSync13, readFileSync as readFileSync11 } from "node:fs";
import { join as join16 } from "node:path";
function detectShadowVerifyCommand(projectDir) {
  const pkgPath = join16(projectDir, "package.json");
  const hasPnpmLock = existsSync13(join16(projectDir, "pnpm-lock.yaml"));
  const runner = hasPnpmLock ? "pnpm run" : "npm run";
  if (existsSync13(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync11(pkgPath, "utf8"));
      const scripts = pkg?.scripts;
      if (scripts && typeof scripts === "object") {
        if (typeof scripts.typecheck === "string" && scripts.typecheck.trim().length > 0) {
          return `${runner} typecheck`;
        }
        if (typeof scripts.check === "string" && /\btsc\b/i.test(scripts.check)) {
          return `${runner} check`;
        }
        if (typeof scripts.test === "string" && scripts.test.trim().length > 0 && !/\bwatch\b/i.test(scripts.test) && !/no test specified/i.test(scripts.test)) {
          return hasPnpmLock ? "pnpm test" : "npm test";
        }
      }
    } catch {
    }
  }
  const tsconfigPath = join16(projectDir, "tsconfig.json");
  const localTsc = join16(projectDir, "node_modules", ".bin", process.platform === "win32" ? "tsc.cmd" : "tsc");
  if (existsSync13(tsconfigPath) && existsSync13(localTsc)) {
    return process.platform === "win32" ? `& "${localTsc}" --noEmit` : `"${localTsc}" --noEmit`;
  }
  return null;
}

// src/modules/shadow-verify/queue.ts
import { existsSync as existsSync14, lstatSync as lstatSync7, mkdirSync as mkdirSync9, readdirSync as readdirSync6, rmSync as rmSync10, unlinkSync as unlinkSync3, writeFileSync as writeFileSync9 } from "node:fs";
import { dirname as dirname11, join as join17, resolve as resolve12 } from "node:path";
var INTEGRATION_SUBDIR = "integration";
var SWARM_DIR = ".dsh-swarm";
var LOGS_SUBDIR = "logs";
var DEFAULT_VERIFY_TIMEOUT_MS = 12e4;
var MAX_TAIL_LINE_CHARS = 240;
var shadowLocks = /* @__PURE__ */ new Map();
function cmpPath2(p) {
  const s = resolve12(p).replace(/\\/g, "/").replace(/\/+$/, "");
  return process.platform === "win32" ? s.toLowerCase() : s;
}
function isSamePathMaybeWsl(a, b) {
  if (process.platform === "win32" && a.startsWith("/")) return false;
  return cmpPath2(a) === cmpPath2(b);
}
function lstatExists2(targetPath) {
  try {
    lstatSync7(targetPath);
    return true;
  } catch {
    return false;
  }
}
async function withShadowLock(rootCwd, fn) {
  const key = cmpPath2(rootCwd);
  const prev = shadowLocks.get(key) ?? Promise.resolve();
  let release;
  const gate = new Promise((r) => {
    release = r;
  });
  const chain = prev.then(() => gate, () => gate);
  shadowLocks.set(key, chain);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (shadowLocks.get(key) === chain) shadowLocks.delete(key);
  }
}
function resolveShadowTreePath(rootCwd) {
  const roots = resolveManagedWorktreeRoots(rootCwd);
  return roots.nativeWtRoot !== null ? join17(roots.nativeWtRoot, INTEGRATION_SUBDIR) : join17(roots.rootCwd, SWARM_DIR, INTEGRATION_SUBDIR);
}
function emitShadowStatus(telemetry, events, rootSessionId, status) {
  if (!rootSessionId) return;
  telemetry?.updateShadowVerify(rootSessionId, status);
  events?.emit("shadow:status", { sessionId: rootSessionId, status, ts: Date.now() });
}
function truncateLine(line) {
  const clean = line.replace(/\r$/, "");
  return clean.length <= MAX_TAIL_LINE_CHARS ? clean : `${clean.slice(0, Math.max(0, MAX_TAIL_LINE_CHARS - 1))}…`;
}
function extractTailLines(combined, logDir, label) {
  return smartPruneCommandOutput(combined, {
    maxChars: 4e3,
    maxTailLines: 30,
    maxLineChars: MAX_TAIL_LINE_CHARS,
    logDir,
    label
  }).tailLines;
}
var WIN32_SYNTAX_RE = /(?:^|[\s"'=])[A-Za-z]:\\|\.(?:ps1|cmd|bat|exe)(?=[\s"']|$)|\$env:|(?<!&)&(?!&)\s*["']/i;
var USES_NODE_PM_RE = /(?:^|[\s;&|])(?:npm|pnpm|npx|vitest|tsc)(?=[\s;&|]|$)/i;
var WIN32_NATIVE_PKG_RE = /(?:^|-)win32-/i;
function hasWin32NativeNodeModules(rootCwd) {
  const nmDir = join17(rootCwd, "node_modules");
  if (!existsSync14(nmDir)) return false;
  for (const scope of ["@esbuild", "@swc", "@rollup"]) {
    const scopeDir = join17(nmDir, scope);
    if (!existsSync14(scopeDir)) continue;
    try {
      if (readdirSync6(scopeDir, { encoding: "utf8" }).some((entry) => WIN32_NATIVE_PKG_RE.test(entry))) {
        return true;
      }
    } catch {
    }
  }
  const binDir = join17(nmDir, ".bin");
  if (existsSync14(binDir)) {
    try {
      if (readdirSync6(binDir, { encoding: "utf8" }).some((entry) => entry.toLowerCase().endsWith(".cmd"))) {
        return true;
      }
    } catch {
    }
  }
  return false;
}
function isCommandWslCompatible(command, rootCwd) {
  const trimmed = command.trim();
  if (!trimmed) return false;
  if (WIN32_SYNTAX_RE.test(trimmed)) return false;
  if (USES_NODE_PM_RE.test(trimmed) && hasWin32NativeNodeModules(rootCwd)) return false;
  return true;
}
function resolveDefaultEngine(explicitEngine, member, resolvedCommand, rootCwd, opts) {
  if (explicitEngine) return explicitEngine;
  if (process.platform !== "win32") return "posix-sh";
  if (member.agentEnv === "wsl" || (member.workspacePath?.startsWith("/") ?? false)) return "wsl-bash";
  const wslEnabled = opts.wslEnabled ?? true;
  if (wslEnabled && opts.defaultAgentEnv !== "host" && opts.wslAvailable === true && isCommandWslCompatible(resolvedCommand, rootCwd)) {
    return "wsl-bash";
  }
  return "pwsh7";
}
async function removeShadowWorktreeDir(rootCwd, shadowPath) {
  if (!lstatExists2(shadowPath)) return;
  if (lstatSync7(shadowPath).isSymbolicLink()) {
    unlinkSync3(shadowPath);
    return;
  }
  unlinkAllWorktreeLinks(shadowPath);
  const rmRes = await runGit(rootCwd, ["worktree", "remove", "--force", shadowPath]);
  if (rmRes.code !== 0 && lstatExists2(shadowPath)) {
    unlinkAllWorktreeLinks(shadowPath);
    rmSync10(shadowPath, { recursive: true, force: true });
  }
  await runGit(rootCwd, ["worktree", "prune"]);
}
async function syncShadowTreeToRoot(rootCwd, shadowPath, headSha) {
  return withRepoLock(rootCwd, async () => {
    await ensureGitExclude(rootCwd);
    const snap = await snapshotTrackedWorkingTree(rootCwd, headSha);
    if (!snap.ok) return { ok: false, error: snap.reason };
    mkdirSync9(dirname11(shadowPath), { recursive: true });
    if (lstatExists2(shadowPath) && existsSync14(join17(shadowPath, ".git"))) {
      unlinkAllWorktreeLinks(shadowPath);
      const resetRes = await runGit(shadowPath, ["checkout", "--detach", "--force", snap.baseSha]);
      if (resetRes.code !== 0) await removeShadowWorktreeDir(rootCwd, shadowPath);
      else {
        const cleanRes = await runGit(shadowPath, ["clean", "-fd"]);
        if (cleanRes.code !== 0) await removeShadowWorktreeDir(rootCwd, shadowPath);
      }
    }
    if (!lstatExists2(shadowPath)) {
      await runGit(rootCwd, ["worktree", "prune"]);
      const addRes = await runGit(rootCwd, ["worktree", "add", "--detach", shadowPath, snap.baseSha]);
      if (addRes.code !== 0) return { ok: false, error: `创建影子验证工作树失败：${addRes.stderr.trim()}` };
    }
    await copySmallUntrackedFiles(rootCwd, shadowPath);
    linkCompatibleNodeModules(rootCwd, shadowPath);
    return { ok: true };
  });
}
async function cleanupShadowTree(rootCwd) {
  return withShadowLock(rootCwd, async () => {
    const roots = resolveManagedWorktreeRoots(rootCwd);
    const candidates = [resolve12(roots.rootCwd, SWARM_DIR, INTEGRATION_SUBDIR)];
    if (roots.nativeWtRoot !== null) candidates.push(resolve12(roots.nativeWtRoot, INTEGRATION_SUBDIR));
    await withRepoLock(rootCwd, async () => {
      for (const shadowPath of candidates) {
        if (lstatExists2(shadowPath)) await removeShadowWorktreeDir(rootCwd, shadowPath);
      }
    });
  });
}
async function verifyAndLand(params) {
  const {
    rootCwd,
    member,
    worktrees,
    includeFiles,
    verifyCommand,
    skipVerify = false,
    verifyTimeoutMs = DEFAULT_VERIFY_TIMEOUT_MS,
    telemetry,
    events,
    rootSessionId,
    signal,
    engine: explicitEngine,
    wslDistro,
    pwsh7Path,
    requirePwsh7,
    logDir,
    wslEnabled,
    defaultAgentEnv,
    wslAvailable
  } = params;
  const isWslRemote = process.platform === "win32" && (member.agentEnv === "wsl" || (member.workspacePath?.startsWith("/") ?? false) || worktrees.isWslWorktree(rootCwd, member.name));
  if (member.workspaceMode === "inherit" || !member.workspacePath || isSamePathMaybeWsl(member.workspacePath, rootCwd) || !isWslRemote && !existsSync14(member.workspacePath) || includeFiles !== void 0 && includeFiles.length === 0) {
    return worktrees.landTree(rootCwd, member.name, member.workspacePath, member.baseSha, {
      includeFiles,
      ...skipVerify ? { skippedVerify: true } : {}
    });
  }
  if (skipVerify) {
    return worktrees.landTree(rootCwd, member.name, member.workspacePath, member.baseSha, { includeFiles, skippedVerify: true });
  }
  const trimmedCmd = verifyCommand?.trim() ?? "";
  if (!trimmedCmd || trimmedCmd.toLowerCase() === "none") {
    return worktrees.landTree(rootCwd, member.name, member.workspacePath, member.baseSha, { includeFiles });
  }
  const repoCheck = await worktrees.isGitRepoReady(rootCwd);
  if (!repoCheck.ready || !repoCheck.headSha) {
    return worktrees.landTree(rootCwd, member.name, member.workspacePath, member.baseSha, { includeFiles });
  }
  const resolvedCommand = trimmedCmd.toLowerCase() === "auto" ? detectShadowVerifyCommand(rootCwd) : trimmedCmd;
  if (!resolvedCommand) {
    return worktrees.landTree(rootCwd, member.name, member.workspacePath, member.baseSha, { includeFiles });
  }
  const resolvedEngine = resolveDefaultEngine(explicitEngine, member, resolvedCommand, rootCwd, {
    wslEnabled,
    defaultAgentEnv,
    wslAvailable
  });
  const resolvedLogDir = logDir ?? join17(rootCwd, SWARM_DIR, LOGS_SUBDIR);
  return withShadowLock(rootCwd, async () => {
    const pending = await worktrees.hasUnlandedChanges(rootCwd, member.name, member.workspacePath, member.baseSha);
    if (!pending.error && !pending.hasChanges) {
      return worktrees.landTree(rootCwd, member.name, member.workspacePath, member.baseSha, { includeFiles });
    }
    const startedAt = Date.now();
    const shadowPath = resolveShadowTreePath(rootCwd);
    emitShadowStatus(telemetry, events, rootSessionId, {
      member: member.name,
      phase: "applying",
      command: resolvedCommand,
      startedAt,
      summary: `正在将 ${member.name} 的改动同步至影子集成树…`
    });
    const synced = await syncShadowTreeToRoot(rootCwd, shadowPath, repoCheck.headSha);
    if (!synced.ok) {
      const failedStatus = {
        member: member.name,
        phase: "failed",
        command: resolvedCommand,
        startedAt,
        finishedAt: Date.now(),
        summary: synced.error,
        tailLines: [truncateLine(synced.error)]
      };
      emitShadowStatus(telemetry, events, rootSessionId, failedStatus);
      return { ok: false, workerName: member.name, appliedFiles: [], summary: `影子集成树准备失败，主工作树未作任何修改：${synced.error}`, conflict: synced.error, shadowVerify: failedStatus };
    }
    const mergePlan = await withRepoLock(
      rootCwd,
      () => worktrees.computeMergePlan(rootCwd, shadowPath, member.name, member.workspacePath, member.baseSha, includeFiles)
    );
    if (!mergePlan.ok) {
      const failedStatus = {
        member: member.name,
        phase: "failed",
        command: resolvedCommand,
        startedAt,
        finishedAt: Date.now(),
        summary: mergePlan.summary,
        tailLines: extractTailLines(mergePlan.conflict, resolvedLogDir, `shadow-conflict-${member.name}`)
      };
      emitShadowStatus(telemetry, events, rootSessionId, failedStatus);
      return { ok: false, workerName: member.name, appliedFiles: [], summary: `影子集成应用冲突，主工作树未作任何修改：${mergePlan.summary}`, conflict: mergePlan.conflict, shadowVerify: failedStatus };
    }
    if (mergePlan.writes.size === 0 && mergePlan.deletes.length === 0) {
      emitShadowStatus(telemetry, events, rootSessionId, null);
      return worktrees.landTree(rootCwd, member.name, member.workspacePath, member.baseSha, { includeFiles });
    }
    try {
      for (const [relPosix, write] of mergePlan.writes.entries()) {
        const dst = join17(shadowPath, relPosix);
        mkdirSync9(dirname11(dst), { recursive: true });
        writeFileSync9(dst, write.buf);
      }
      for (const relPosix of mergePlan.deletes) {
        if (mergePlan.writes.has(relPosix)) continue;
        const dst = join17(shadowPath, relPosix);
        if (existsSync14(dst)) rmSync10(dst, { force: true });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const failedStatus = {
        member: member.name,
        phase: "failed",
        command: resolvedCommand,
        startedAt,
        finishedAt: Date.now(),
        summary: `影子集成树写入异常：${msg}`,
        tailLines: [truncateLine(msg)]
      };
      emitShadowStatus(telemetry, events, rootSessionId, failedStatus);
      return { ok: false, workerName: member.name, appliedFiles: [], summary: `影子集成树写入异常，主工作树未作任何修改：${msg}`, conflict: msg, shadowVerify: failedStatus };
    }
    emitShadowStatus(telemetry, events, rootSessionId, {
      member: member.name,
      phase: "verifying",
      command: resolvedCommand,
      startedAt,
      summary: `影子集成验证中 (${resolvedEngine})：${resolvedCommand}`
    });
    const runRes = await execDualEngineCommand({
      command: resolvedCommand,
      cwd: shadowPath,
      engine: resolvedEngine,
      wslDistro,
      pwsh7Path,
      requirePwsh7,
      timeoutMs: verifyTimeoutMs,
      signal,
      scrubEnv: true,
      logDir: resolvedLogDir,
      logLabel: `shadow-${member.name}`,
      maxOutputChars: 4e3,
      maxTailLines: 30
    });
    const finishedAt = Date.now();
    if (runRes.code !== 0 || runRes.timedOut || runRes.aborted) {
      const reason = runRes.timedOut ? `影子验证超时（>${verifyTimeoutMs}ms）` : runRes.aborted ? "影子验证已中止" : runRes.engine === "fallback" ? runRes.error ?? "缺少 PowerShell 7.x，已阻断 cmd.exe / 5.1 回退" : `影子验证未通过（${resolvedEngine}，退出码 ${runRes.code}）`;
      const failedStatus = {
        member: member.name,
        phase: "failed",
        command: resolvedCommand,
        startedAt,
        finishedAt,
        summary: `${reason}，主工作树保持洁净未修改`,
        tailLines: runRes.tailLines
      };
      emitShadowStatus(telemetry, events, rootSessionId, failedStatus);
      return {
        ok: false,
        workerName: member.name,
        appliedFiles: [],
        summary: `${reason}，已拦截合入 ${member.name}，主工作树保持洁净。`,
        conflict: runRes.prunedOutput || runRes.tailLines.join("\n") || reason,
        shadowVerify: failedStatus
      };
    }
    const passedPre = {
      member: member.name,
      phase: "passed",
      command: resolvedCommand,
      startedAt,
      finishedAt,
      summary: `影子验证通过 (${resolvedEngine}, ${Math.max(1, Math.round((finishedAt - startedAt) / 1e3))}s)`,
      tailLines: runRes.tailLines
    };
    const landRes = await worktrees.landTree(rootCwd, member.name, member.workspacePath, member.baseSha, {
      includeFiles,
      shadowVerify: passedPre
    });
    if (!landRes.ok) {
      const failedCommit = {
        member: member.name,
        phase: "failed",
        command: resolvedCommand,
        startedAt,
        finishedAt: Date.now(),
        summary: landRes.summary,
        tailLines: landRes.conflict ? extractTailLines(landRes.conflict, resolvedLogDir, `shadow-commit-${member.name}`) : [truncateLine(landRes.summary)]
      };
      emitShadowStatus(telemetry, events, rootSessionId, failedCommit);
      return { ...landRes, shadowVerify: failedCommit };
    }
    const passedFinal = { ...passedPre, ...landRes.landId ? { landId: landRes.landId } : {} };
    emitShadowStatus(telemetry, events, rootSessionId, passedFinal);
    return { ...landRes, shadowVerify: passedFinal };
  });
}

// src/modules/shadow-verify/batch.ts
function isWslMember(rootCwd, member, worktrees) {
  return process.platform === "win32" && (member.agentEnv === "wsl" || (member.workspacePath?.startsWith("/") ?? false) || worktrees.isWslWorktree(rootCwd, member.name));
}
function formatBatchLabel(members) {
  if (members.length === 1) return members[0].name;
  if (members.length === 2) return `${members[0].name},${members[1].name}`;
  return `${members[0].name}+${members.length - 1}`;
}
async function rollbackLandedInReverse(rootCwd, worktrees, landed) {
  const errors = [];
  for (let i = landed.length - 1; i >= 0; i -= 1) {
    const landId = landed[i].landId;
    if (!landId) continue;
    const rb = await worktrees.rollbackLand(rootCwd, landId);
    if (!rb.ok) errors.push(`${landed[i].workerName}(${landId}): ${rb.error ?? rb.summary}`);
  }
  return errors;
}
async function landBatchWithoutVerify(params, members, skippedVerify) {
  const results = [];
  const applied = /* @__PURE__ */ new Set();
  for (const m of members) {
    const inc = params.includeFilesByMember?.[m.name];
    const res = await params.worktrees.landTree(params.rootCwd, m.name, m.workspacePath, m.baseSha, {
      includeFiles: inc,
      ...skippedVerify ? { skippedVerify: true } : {}
    });
    if (!res.ok) {
      const rbErrors = await rollbackLandedInReverse(params.rootCwd, params.worktrees, results);
      const rbNote = rbErrors.length > 0 ? `（部分回滚失败：${rbErrors.join("；")}）` : `（已自动逆序回滚此前合入的 ${results.length} 个成员，主工作树保持洁净）`;
      return {
        ok: false,
        results: [...results, res],
        appliedFiles: [],
        failedMember: m.name,
        summary: `批量合入在 ${m.name} 处失败${rbNote}：${res.summary}`,
        conflict: res.conflict ?? res.summary
      };
    }
    results.push(res);
    for (const f of res.appliedFiles) applied.add(f);
  }
  const appliedFiles = [...applied];
  return {
    ok: true,
    results,
    appliedFiles,
    summary: `已批量合入 ${members.map((m) => m.name).join(", ")} 共 ${appliedFiles.length} 个文件${skippedVerify ? "（跳过影子验证）" : ""}。`
  };
}
async function verifyAndLandBatch(params) {
  const {
    rootCwd,
    members,
    worktrees,
    includeFilesByMember,
    verifyCommand,
    skipVerify = false,
    verifyTimeoutMs = DEFAULT_VERIFY_TIMEOUT_MS,
    telemetry,
    events,
    rootSessionId,
    signal,
    engine: explicitEngine,
    wslDistro,
    pwsh7Path,
    requirePwsh7,
    logDir,
    wslEnabled,
    defaultAgentEnv,
    wslAvailable
  } = params;
  if (members.length === 0) {
    return { ok: true, results: [], appliedFiles: [], summary: "没有可批量合入的工作树成员。" };
  }
  if (members.length === 1) {
    const m = members[0];
    const single = await verifyAndLand({
      rootCwd,
      member: m,
      worktrees,
      includeFiles: includeFilesByMember?.[m.name],
      verifyCommand,
      skipVerify,
      verifyTimeoutMs,
      telemetry,
      events,
      rootSessionId,
      signal,
      engine: explicitEngine,
      wslDistro,
      pwsh7Path,
      requirePwsh7,
      logDir,
      wslEnabled,
      defaultAgentEnv,
      wslAvailable
    });
    return {
      ok: single.ok,
      results: [single],
      appliedFiles: [...single.appliedFiles],
      ...single.ok ? {} : { failedMember: m.name },
      summary: single.summary,
      ...single.conflict !== void 0 ? { conflict: single.conflict } : {},
      ...single.shadowVerify !== void 0 ? { shadowVerify: single.shadowVerify } : {}
    };
  }
  const eligible = members.filter((m) => {
    const inc = includeFilesByMember?.[m.name];
    if (inc !== void 0 && inc.length === 0) return false;
    if (m.workspaceMode === "inherit" || !m.workspacePath) return false;
    if (isSamePathMaybeWsl(m.workspacePath, rootCwd)) return false;
    if (!isWslMember(rootCwd, m, worktrees) && !existsSync15(m.workspacePath)) return false;
    return true;
  });
  if (eligible.length === 0) {
    return landBatchWithoutVerify(params, members, skipVerify);
  }
  if (skipVerify) {
    return landBatchWithoutVerify(params, eligible, true);
  }
  const trimmedCmd = verifyCommand?.trim() ?? "";
  if (!trimmedCmd || trimmedCmd.toLowerCase() === "none") {
    return landBatchWithoutVerify(params, eligible, false);
  }
  const repoCheck = await worktrees.isGitRepoReady(rootCwd);
  if (!repoCheck.ready || !repoCheck.headSha) {
    return landBatchWithoutVerify(params, eligible, false);
  }
  const resolvedCommand = trimmedCmd.toLowerCase() === "auto" ? detectShadowVerifyCommand(rootCwd) : trimmedCmd;
  if (!resolvedCommand) {
    return landBatchWithoutVerify(params, eligible, false);
  }
  return withShadowLock(rootCwd, async () => {
    const pendingMembers = [];
    for (const m of eligible) {
      const pending = await worktrees.hasUnlandedChanges(rootCwd, m.name, m.workspacePath, m.baseSha);
      if (pending.error || pending.hasChanges) pendingMembers.push(m);
    }
    if (pendingMembers.length === 0) {
      return { ok: true, results: [], appliedFiles: [], summary: "所选工作树成员均无待合入改动。" };
    }
    const batchLabel = formatBatchLabel(pendingMembers);
    const namesText = pendingMembers.map((m) => m.name).join(", ");
    const startedAt = Date.now();
    const shadowPath = resolveShadowTreePath(rootCwd);
    const resolvedLogDir = logDir ?? join18(rootCwd, SWARM_DIR, LOGS_SUBDIR);
    emitShadowStatus(telemetry, events, rootSessionId, {
      member: batchLabel,
      phase: "applying",
      command: resolvedCommand,
      startedAt,
      summary: `正在将 [${namesText}] 的改动联合同步至影子集成树…`
    });
    const synced = await syncShadowTreeToRoot(rootCwd, shadowPath, repoCheck.headSha);
    if (!synced.ok) {
      const failedStatus = {
        member: batchLabel,
        phase: "failed",
        command: resolvedCommand,
        startedAt,
        finishedAt: Date.now(),
        summary: synced.error,
        tailLines: [truncateLine(synced.error)]
      };
      emitShadowStatus(telemetry, events, rootSessionId, failedStatus);
      return {
        ok: false,
        results: [],
        appliedFiles: [],
        summary: `影子集成树准备失败，主工作树未作任何修改：${synced.error}`,
        conflict: synced.error,
        shadowVerify: failedStatus
      };
    }
    let totalChanges = 0;
    for (const m of pendingMembers) {
      const inc = includeFilesByMember?.[m.name];
      const mergePlan = await withRepoLock(
        rootCwd,
        () => worktrees.computeMergePlan(rootCwd, shadowPath, m.name, m.workspacePath, m.baseSha, inc)
      );
      if (!mergePlan.ok) {
        const failedStatus = {
          member: m.name,
          phase: "failed",
          command: resolvedCommand,
          startedAt,
          finishedAt: Date.now(),
          summary: mergePlan.summary,
          tailLines: extractTailLines(mergePlan.conflict, resolvedLogDir, `shadow-batch-conflict-${m.name}`)
        };
        emitShadowStatus(telemetry, events, rootSessionId, failedStatus);
        return {
          ok: false,
          results: [],
          appliedFiles: [],
          failedMember: m.name,
          summary: `联合影子集成在合并 ${m.name} 时冲突，主工作树未作任何修改：${mergePlan.summary}`,
          conflict: mergePlan.conflict,
          shadowVerify: failedStatus
        };
      }
      totalChanges += mergePlan.writes.size + mergePlan.deletes.length;
      try {
        for (const [relPosix, write] of mergePlan.writes.entries()) {
          const dst = join18(shadowPath, relPosix);
          mkdirSync10(dirname12(dst), { recursive: true });
          writeFileSync10(dst, write.buf);
        }
        for (const relPosix of mergePlan.deletes) {
          if (mergePlan.writes.has(relPosix)) continue;
          const dst = join18(shadowPath, relPosix);
          if (existsSync15(dst)) rmSync11(dst, { force: true });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const failedStatus = {
          member: m.name,
          phase: "failed",
          command: resolvedCommand,
          startedAt,
          finishedAt: Date.now(),
          summary: `联合影子集成树写入异常：${msg}`,
          tailLines: [truncateLine(msg)]
        };
        emitShadowStatus(telemetry, events, rootSessionId, failedStatus);
        return {
          ok: false,
          results: [],
          appliedFiles: [],
          failedMember: m.name,
          summary: `联合影子集成树写入异常（${m.name}），主工作树未作任何修改：${msg}`,
          conflict: msg,
          shadowVerify: failedStatus
        };
      }
    }
    if (totalChanges === 0) {
      emitShadowStatus(telemetry, events, rootSessionId, null);
      return { ok: true, results: [], appliedFiles: [], summary: "所选工作树成员均无净变更需要合入。" };
    }
    const anyWsl = pendingMembers.some((m) => isWslMember(rootCwd, m, worktrees));
    const resolvedEngine = resolveDefaultEngine(
      explicitEngine,
      anyWsl ? { ...pendingMembers[0], agentEnv: "wsl" } : pendingMembers[0],
      resolvedCommand,
      rootCwd,
      { wslEnabled, defaultAgentEnv, wslAvailable }
    );
    emitShadowStatus(telemetry, events, rootSessionId, {
      member: batchLabel,
      phase: "verifying",
      command: resolvedCommand,
      startedAt,
      summary: `联合影子验证中 (${resolvedEngine}, [${namesText}])：${resolvedCommand}`
    });
    const runRes = await execDualEngineCommand({
      command: resolvedCommand,
      cwd: shadowPath,
      engine: resolvedEngine,
      wslDistro,
      pwsh7Path,
      requirePwsh7,
      timeoutMs: verifyTimeoutMs,
      signal,
      scrubEnv: true,
      logDir: resolvedLogDir,
      logLabel: `shadow-batch-${batchLabel.replace(/[^a-zA-Z0-9_-]/g, "_")}`,
      maxOutputChars: 4e3,
      maxTailLines: 30
    });
    const finishedAt = Date.now();
    if (runRes.code !== 0 || runRes.timedOut || runRes.aborted) {
      const reason = runRes.timedOut ? `联合影子验证超时（>${verifyTimeoutMs}ms）` : runRes.aborted ? "联合影子验证已中止" : runRes.engine === "fallback" ? runRes.error ?? "缺少 PowerShell 7.x，已阻断 cmd.exe / 5.1 回退" : `联合影子验证未通过（${resolvedEngine}，退出码 ${runRes.code}）`;
      const failedStatus = {
        member: batchLabel,
        phase: "failed",
        command: resolvedCommand,
        startedAt,
        finishedAt,
        summary: `${reason}，主工作树保持洁净未修改`,
        tailLines: runRes.tailLines
      };
      emitShadowStatus(telemetry, events, rootSessionId, failedStatus);
      return {
        ok: false,
        results: [],
        appliedFiles: [],
        summary: `${reason}，已拦截联合合入 [${namesText}]，主工作树保持洁净。`,
        conflict: runRes.prunedOutput || runRes.tailLines.join("\n") || reason,
        shadowVerify: failedStatus
      };
    }
    const passedPre = {
      member: batchLabel,
      phase: "passed",
      command: resolvedCommand,
      startedAt,
      finishedAt,
      summary: `联合影子验证通过 (${resolvedEngine}, [${namesText}], ${Math.max(1, Math.round((finishedAt - startedAt) / 1e3))}s)`,
      tailLines: runRes.tailLines
    };
    const landedResults = [];
    const appliedSet = /* @__PURE__ */ new Set();
    for (const m of pendingMembers) {
      const landRes = await worktrees.landTree(rootCwd, m.name, m.workspacePath, m.baseSha, {
        includeFiles: includeFilesByMember?.[m.name],
        shadowVerify: passedPre
      });
      if (!landRes.ok) {
        const rbErrors = await rollbackLandedInReverse(rootCwd, worktrees, landedResults);
        const rbNote = rbErrors.length > 0 ? `（部分回滚失败：${rbErrors.join("；")}）` : `（已自动逆序回滚此前合入的 ${landedResults.length} 个成员，主工作树保持洁净）`;
        const failedCommit = {
          member: m.name,
          phase: "failed",
          command: resolvedCommand,
          startedAt,
          finishedAt: Date.now(),
          summary: `${landRes.summary}${rbNote}`,
          tailLines: landRes.conflict ? extractTailLines(landRes.conflict, resolvedLogDir, `shadow-batch-commit-${m.name}`) : [truncateLine(landRes.summary)]
        };
        emitShadowStatus(telemetry, events, rootSessionId, failedCommit);
        return {
          ok: false,
          results: [...landedResults, { ...landRes, shadowVerify: failedCommit }],
          appliedFiles: [],
          failedMember: m.name,
          summary: `联合合入在提交 ${m.name} 时失败${rbNote}：${landRes.summary}`,
          conflict: landRes.conflict ?? landRes.summary,
          shadowVerify: failedCommit
        };
      }
      landedResults.push(landRes);
      for (const f of landRes.appliedFiles) appliedSet.add(f);
    }
    const appliedFiles = [...appliedSet];
    const lastLandId = landedResults[landedResults.length - 1]?.landId;
    const passedFinal = { ...passedPre, ...lastLandId ? { landId: lastLandId } : {} };
    emitShadowStatus(telemetry, events, rootSessionId, passedFinal);
    return {
      ok: true,
      results: landedResults.map((r) => ({ ...r, shadowVerify: { ...passedPre, ...r.landId ? { landId: r.landId } : {} } })),
      appliedFiles,
      summary: `已通过联合影子验证并原子合入 [${namesText}] 共 ${appliedFiles.length} 个文件（${appliedFiles.join(", ")}）。`,
      shadowVerify: passedFinal
    };
  });
}

// src/modules/shadow-verify/index.ts
var SHADOW_VERIFY_TOKEN = createServiceToken("swarm.shadowVerify");
function createShadowVerifyModule() {
  return {
    id: "shadow-verify",
    dependsOn: ["proc", "workspace"],
    description: "Verified shadow integration worktree queue (pwsh7 / wsl-bash / posix-sh)",
    setup(kctx) {
      kctx.provide(SHADOW_VERIFY_TOKEN, {
        detectShadowVerifyCommand,
        resolveShadowTreePath,
        cleanupShadowTree,
        verifyAndLand: (params) => verifyAndLand({ ...params, events: params.events ?? kctx.events }),
        verifyAndLandBatch: (params) => verifyAndLandBatch({ ...params, events: params.events ?? kctx.events })
      });
    }
  };
}

// src/adapter/env-probes.ts
function computeEffectiveDefaultEnv(cfg, wsl) {
  if (process.platform !== "win32") return "host";
  const pref = cfg.defaultAgentEnv ?? DEFAULT_SWARM_CONFIG.defaultAgentEnv;
  if (cfg.wslEnabled === false || pref === "host") return "host";
  return wsl.available && wsl.isolatedEnvReady ? "wsl" : "host";
}
function isDefaultWslAllowedByHost(cfg, rootAgent) {
  if (process.platform !== "win32" || cfg.wslEnabled === false) return false;
  const pref = cfg.defaultAgentEnv ?? DEFAULT_SWARM_CONFIG.defaultAgentEnv;
  if (pref === "host") return false;
  if (pref === "wsl") return true;
  const rootProv = rootAgent.model.current()?.provider?.toLowerCase();
  const isMockRoot = rootProv === "mock" || rootProv === "test";
  const hasShell = rootAgent.ctx.get("shell") !== void 0;
  return !isMockRoot && hasShell;
}
var EnvironmentProbeCache = class {
  constructor(getConfig, shell, wsl) {
    this.getConfig = getConfig;
    this.shell = shell;
    this.wsl = wsl;
    const initialCfg = getConfig();
    const now = Date.now();
    this.cache = {
      agents: [
        {
          id: "dsh",
          kind: "dsh",
          env: "host",
          displayName: "DSH 原生",
          available: true,
          supportsResume: true,
          supportsReadOnly: true,
          supportsStreaming: true,
          probedAt: now
        }
      ],
      wsl: {
        platform: process.platform === "win32" || process.platform === "linux" || process.platform === "darwin" ? process.platform : "other",
        inWsl: false,
        enabled: initialCfg.wslEnabled,
        available: false,
        distro: initialCfg.wslDistro,
        isolatedEnvReady: false,
        checkedAt: now
      },
      pwsh: {
        required: initialCfg.requirePwsh7 && process.platform === "win32",
        available: false,
        bundled: false,
        utf8Locked: true,
        fallbackBlocked: initialCfg.requirePwsh7,
        shadowEngine: process.platform === "win32" ? "pwsh7" : "posix-sh",
        checkedAt: now
      },
      hasProbed: false
    };
  }
  cache;
  inFlight = null;
  wslInFlight = null;
  wslProbed = false;
  disposed = false;
  /** Return `undefined` until the first startup probe finishes so early spawns are never false-rejected. */
  getCachedAgents() {
    return this.cache.hasProbed ? this.cache.agents : void 0;
  }
  /** Return the effective default execution environment (`'wsl'` when probed ready on Windows, else `'host'`). */
  getEffectiveDefaultEnv() {
    if (!this.wslProbed && !this.cache.hasProbed) return "host";
    return computeEffectiveDefaultEnv(this.getConfig(), this.cache.wsl);
  }
  /** Return the cached WSL environment status (undefined before first probe finishes). */
  getCachedWslStatus() {
    return this.wslProbed || this.cache.hasProbed ? this.cache.wsl : void 0;
  }
  probeWslSingleFlight(wslDistro, wslEnabled, forceRefresh) {
    if (!forceRefresh && this.wslInFlight !== null) {
      return this.wslInFlight;
    }
    const p = this.wsl.probeWslEnvironment(wslDistro, { enabled: wslEnabled, forceRefresh }).then((wsl) => {
      if (!this.disposed) {
        this.cache = { ...this.cache, wsl };
        this.wslProbed = true;
      }
      return wsl;
    }).finally(() => {
      if (this.wslInFlight === p) this.wslInFlight = null;
    });
    this.wslInFlight = p;
    return p;
  }
  /**
   * Single-flight await for the initial WSL2 environment probe (`wslProbed === true`)
   * decoupled from slow heterogeneous CLI agent probing, with 12s cold-start ceiling.
   * Clears `wslInFlight` on failure so subsequent callers can retry cleanly.
   */
  async waitForInitialWslProbe(timeoutMs = 12e3) {
    if (this.wslProbed || this.cache.hasProbed) return this.cache.wsl;
    const cfg = this.getConfig();
    const pending = this.probeWslSingleFlight(cfg.wslDistro, cfg.wslEnabled, false);
    let timer;
    try {
      const outcome = await Promise.race([
        pending.then(
          (wsl) => ({ kind: "ok", wsl }),
          (err) => ({ kind: "err", err })
        ),
        new Promise((resolve15) => {
          timer = setTimeout(() => resolve15({ kind: "timeout" }), Math.max(100, timeoutMs));
          timer.unref?.();
        })
      ]);
      if (outcome.kind === "ok") return outcome.wsl;
      if (outcome.kind === "err") {
        const msg = outcome.err instanceof Error ? outcome.err.message : String(outcome.err);
        return { ...this.cache.wsl, error: msg };
      }
      if (this.wslProbed || this.cache.hasProbed) return this.cache.wsl;
      return {
        ...this.cache.wsl,
        error: this.cache.wsl.error ?? `WSL2 初始化探测超时 (${timeoutMs}ms)`
      };
    } finally {
      if (timer !== void 0) clearTimeout(timer);
    }
  }
  async refresh(options) {
    const forceRefresh = options?.forceRefresh === true;
    if (!forceRefresh && this.cache.hasProbed && options?.includeWsl === void 0) {
      return this.cache;
    }
    if (!forceRefresh && this.inFlight !== null && options?.includeWsl === void 0) {
      return this.inFlight;
    }
    const cfg = this.getConfig();
    const wslEnabled = options?.includeWsl !== void 0 ? options.includeWsl && cfg.wslEnabled : cfg.wslEnabled;
    const wslPromise = this.probeWslSingleFlight(cfg.wslDistro, wslEnabled, forceRefresh);
    const run = (async () => {
      const [agents, wsl, pwsh] = await Promise.all([
        probeAvailableAgents({ wslEnabled, wslDistro: cfg.wslDistro, forceRefresh }),
        wslPromise,
        this.shell.probePwshEnvironment(cfg.pwsh7Path, { requirePwsh7: cfg.requirePwsh7, forceRefresh })
      ]);
      if (!this.disposed) {
        this.cache = { agents, wsl, pwsh, hasProbed: true };
        this.wslProbed = true;
      }
      return this.cache;
    })();
    if (options?.includeWsl === void 0) {
      const tracked = run.finally(() => {
        if (this.inFlight === tracked) this.inFlight = null;
      });
      this.inFlight = tracked;
      return tracked;
    }
    return run;
  }
  warmUp() {
    void this.refresh().catch(() => {
    });
  }
  dispose() {
    this.disposed = true;
  }
};

// src/adapter/command-adapter.ts
import { createUserMessage as createUserMessage3 } from "@deepseek-ai/dsh-llm";

// src/adapter/tool-lessons.ts
import { join as join19 } from "node:path";
function formatRosterText(members, plan, headSeq) {
  const killedCount = members.filter((m) => m.state === "killed").length;
  const live = members.filter((m) => m.state !== "killed");
  const memberLines = live.map((m) => {
    const waitInfo = m.state === "waiting" ? ` waitSince=#${m.waitSince ?? 0}(${m.wakeMode ?? "mentions"})` : "";
    const modelInfo = m.model ? ` ${m.model.provider}/${m.model.model}${m.model.reasoningEffort ? `(${m.model.reasoningEffort})` : ""}` : "";
    const wtInfo = m.workspaceMode === "tree" ? ` tree=${m.workspacePath}${m.landed ? "[已合入]" : ""}` : " inherit";
    return `- @${m.name} [${m.role}/${m.state}/${m.tier}]${modelInfo}${wtInfo}${waitInfo}`;
  });
  const planLines = plan.map(
    (t) => `- [${t.status}] ${t.id}: ${t.title}${t.owner ? ` (@${t.owner})` : ""}${t.attempts > 0 ? ` (失败${t.attempts}次)` : ""}`
  );
  return [
    `当前活跃成员 ${live.length} 名（已终止 ${killedCount} 名）｜ 消息板 head=#${headSeq}`,
    ...memberLines,
    ...planLines.length > 0 ? ["", "任务清单：", ...planLines] : []
  ].join("\n");
}
function compileArchitectureLessonsSection(state, boardPosts) {
  const decisions = boardPosts.filter((p) => p.tag === "decision");
  const blocked = boardPosts.filter((p) => p.tag === "blocked");
  const boostedTasks = state.plan.filter((t) => t.boosted === true || t.attempts > 0);
  const rolledBack = (state.landHistory ?? []).filter((e) => e.rolledBack === true);
  const activeLands = (state.landHistory ?? []).filter((e) => e.rolledBack !== true);
  const lines = ["## 架构决策与避坑记录"];
  if (decisions.length > 0) {
    for (const d of decisions.slice(-8)) {
      const body = d.text.replace(/^\[decision\]\s*/i, "").replace(/\s+/g, " ").trim().slice(0, 240);
      lines.push(`- **[决策 #${d.seq} @${d.author}]** ${body}`);
    }
  } else {
    lines.push("- **关键决策：** 本次协作沿用既有架构约束完成，未触发额外架构变更。");
  }
  if (blocked.length > 0 || boostedTasks.length > 0 || rolledBack.length > 0) {
    for (const b of blocked.slice(-6)) {
      const body = b.text.replace(/\s+/g, " ").trim().slice(0, 240);
      lines.push(`- **[阻塞/驳回根因 #${b.seq} @${b.author}]** ${body}`);
    }
    for (const t of boostedTasks.slice(-6)) {
      lines.push(`- **[Boost 升档任务 ${t.id}]** ${t.title}（失败重试 ${t.attempts} 次${t.boosted ? "，已升档 Boost" : ""}）`);
    }
    for (const rb of rolledBack.slice(-4)) {
      lines.push(`- **[合入回滚 ${rb.landId}]** 成员 @${rb.member} 的合入已撤销（涉及 ${rb.files.length} 个文件）`);
    }
  } else {
    lines.push(`- **避坑/稳定性：** 零阻塞与零回滚（Boost 升档 ${state.metrics.boostEscalations} 次，故障转移 ${state.metrics.failovers} 次）。`);
  }
  if (activeLands.length > 0) {
    const fileSet = /* @__PURE__ */ new Set();
    for (const entry of activeLands) {
      for (const f of entry.files) fileSet.add(f);
    }
    const preview = [...fileSet].slice(0, 12).join(", ");
    lines.push(`- **已验证落盘文件 (${fileSet.size})：** ${preview}${fileSet.size > 12 ? " 等" : ""}`);
  }
  return lines.join("\n");
}
async function finalizeSuccessfulLand(params) {
  const { store, board, worktrees, rootAgent, member, res, includeFiles, author, authorRole } = params;
  const rootCwd = rootAgent.session.header.cwd ?? process.cwd();
  const isEmptySelective = Array.isArray(includeFiles) && includeFiles.length === 0;
  let remainingFiles = [];
  let fullyLanded = !isEmptySelective;
  if (member.workspaceMode === "tree" && !isEmptySelective) {
    const remaining = await worktrees.hasUnlandedChanges(rootCwd, member.name, member.workspacePath, member.baseSha);
    remainingFiles = remaining.files;
    fullyLanded = !remaining.hasChanges;
  }
  const latest = store.getState(rootAgent.session);
  if (latest !== null) {
    if (res.landId) {
      store.recordLand(rootAgent.session, latest.handoffId, {
        landId: res.landId,
        member: member.name,
        landedAt: Date.now(),
        files: [...res.appliedFiles]
      });
      if (!fullyLanded) {
        store.patchMember(rootAgent.session, latest.handoffId, member.name, { landed: false });
      }
    } else {
      store.patchMember(rootAgent.session, latest.handoffId, member.name, { landed: fullyLanded });
    }
    const dagAdvance = fullyLanded ? await board.advanceDagOnLand(rootAgent, member.name, res.skippedVerify !== true) : { completedTaskIds: [], wokenTasks: [] };
    if (res.appliedFiles.length > 0) {
      const remNote = !fullyLanded && remainingFiles.length > 0 ? `（部分合入，仍有未合入文件：${remainingFiles.slice(0, 5).join(", ")}）` : "";
      store.appendBoardPost(rootAgent.session, {
        handoffId: latest.handoffId,
        author,
        authorRole,
        text: `[note] ${res.summary}${res.landId ? ` (landId: ${res.landId})` : ""}${remNote}`,
        tag: "note",
        meta: res.landId ? { landId: res.landId, member: member.name, partialLand: !fullyLanded } : void 0
      });
    }
    return { fullyLanded, remainingFiles, dagAdvance };
  }
  return {
    fullyLanded,
    remainingFiles,
    dagAdvance: { completedTaskIds: [], wokenTasks: [] }
  };
}
async function resolveLandTargets(params) {
  const { rawName, state, rootCwd, isCoordinator, lowerCaller, worktrees } = params;
  const trimmed = rawName.trim();
  if (!trimmed) {
    throw new Error('dsh-swarm: land 需要提供成员 name（或传 "all" / 逗号分隔成员名批量合入）');
  }
  if (trimmed.toLowerCase() === "all") {
    const candidates = [];
    for (const m of state.members) {
      if (m.role === "coordinator" || m.workspaceMode !== "tree" || m.state === "killed") continue;
      if (!isCoordinator && m.spawnedBy !== lowerCaller) continue;
      if (m.landed !== true) {
        candidates.push(m);
        continue;
      }
      const unlanded = await worktrees.hasUnlandedChanges(rootCwd, m.name, m.workspacePath, m.baseSha);
      if (unlanded.hasChanges) candidates.push(m);
    }
    return candidates;
  }
  const names = trimmed.includes(",") ? [...new Set(trimmed.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean))] : [trimmed.toLowerCase()];
  if (names.length === 0) {
    throw new Error("dsh-swarm: land 需要提供有效的成员 name");
  }
  const resolved = [];
  for (const name2 of names) {
    const member = state.members.find((m) => m.name === name2);
    if (member === void 0) {
      throw new Error(`dsh-swarm: 未找到成员 "${name2}"`);
    }
    if (!isCoordinator && member.spawnedBy !== lowerCaller) {
      throw new Error(`dsh-swarm: 无权合入非自己生成的成员 "${name2}"`);
    }
    resolved.push(member);
  }
  return resolved;
}
async function collectOtherUnlandedTreeMembers(params) {
  const others = [];
  for (const m of params.state.members) {
    if (params.excludeNames.has(m.name) || m.role === "coordinator" || m.workspaceMode !== "tree" || m.state === "killed") {
      continue;
    }
    const unlanded = await params.worktrees.hasUnlandedChanges(params.rootCwd, m.name, m.workspacePath, m.baseSha);
    if (unlanded.hasChanges) others.push(m.name);
  }
  return others;
}
async function postShadowFailureDiagnostic(params) {
  const { board, rootAgent, author, authorRole, targetNames, summary, conflict, tailLines, otherUnlandedMembers } = params;
  const batchHint = otherUnlandedMembers && otherUnlandedMembers.length > 0 ? `检测到尚有其他未合入工作树 [${otherUnlandedMembers.join(", ")}]；若测试跨模块依赖，请改调 swarm({ action: "land", name: "all" }) 一次性联合验证并合入全部工作树。` : void 0;
  const mentions = targetNames.map((n) => `@${n}`).join(" ");
  const tail = tailLines?.slice(-10).join("\n") || conflict || summary;
  const hintLine = batchHint ? `
${batchHint}` : "";
  await board.postMessage(rootAgent, {
    author,
    authorRole,
    tag: "blocked",
    text: `${mentions} [blocked] 影子集成验证未通过（主工作树保持洁净未修改）：${summary}${hintLine}
${tail}`.slice(0, 2e3),
    meta: {
      kind: "shadow-verify-failed",
      ...targetNames.length === 1 ? { member: targetNames[0] } : { members: [...targetNames] }
    }
  }).catch(() => {
  });
  return batchHint;
}
async function executeSingleMemberLand(ctxParams) {
  const {
    rootAgent,
    store,
    board,
    worktrees,
    cfg,
    telemetry,
    wslAvailable,
    author,
    authorRole,
    signal,
    verifyAndLandFn,
    member,
    includeFiles,
    skipVerify = false
  } = ctxParams;
  const rootCwd = rootAgent.session.header.cwd ?? process.cwd();
  const useShadow = cfg.shadowIntegration !== false && !skipVerify;
  const res = useShadow ? await verifyAndLandFn({
    rootCwd,
    member,
    worktrees,
    includeFiles,
    verifyCommand: cfg.verifyCommand,
    skipVerify,
    telemetry,
    rootSessionId: rootAgent.id,
    signal,
    wslEnabled: cfg.wslEnabled !== false,
    defaultAgentEnv: cfg.defaultAgentEnv ?? DEFAULT_SWARM_CONFIG.defaultAgentEnv,
    wslAvailable,
    wslDistro: cfg.wslDistro,
    ...cfg.pwsh7Path ? { pwsh7Path: cfg.pwsh7Path } : {},
    requirePwsh7: cfg.requirePwsh7,
    logDir: join19(rootCwd, ".dsh-swarm", "logs")
  }) : await worktrees.landTree(rootCwd, member.name, member.workspacePath, member.baseSha, {
    includeFiles,
    ...skipVerify ? { skippedVerify: true } : {}
  });
  if (res.ok) {
    const finalized = await finalizeSuccessfulLand({
      store,
      board,
      worktrees,
      rootAgent,
      member,
      res,
      includeFiles,
      author,
      authorRole
    });
    return {
      ...res,
      fullyLanded: finalized.fullyLanded,
      ...finalized.remainingFiles.length > 0 ? { remainingUnlandedFiles: finalized.remainingFiles } : {},
      dagAdvance: finalized.dagAdvance
    };
  }
  if (res.shadowVerify?.phase === "failed") {
    const latest = store.getState(rootAgent.session);
    const otherUnlanded = latest !== null ? await collectOtherUnlandedTreeMembers({
      state: latest,
      excludeNames: /* @__PURE__ */ new Set([member.name]),
      rootCwd,
      worktrees
    }) : [];
    const batchHint = await postShadowFailureDiagnostic({
      board,
      rootAgent,
      author,
      authorRole,
      targetNames: [member.name],
      summary: res.shadowVerify.summary ?? res.summary,
      conflict: res.conflict,
      tailLines: res.shadowVerify.tailLines,
      otherUnlandedMembers: otherUnlanded
    });
    if (batchHint !== void 0) {
      return {
        ...res,
        summary: `${res.summary}
${batchHint}`,
        otherUnlandedMembers: otherUnlanded,
        hint: batchHint
      };
    }
  }
  return res;
}
async function executeSwarmLandAction(params) {
  const {
    rawName,
    state,
    rootAgent,
    isCoordinator,
    lowerCaller,
    callerRole,
    store,
    board,
    worktrees,
    cfg,
    telemetry,
    ensureWslStatus,
    signal,
    verifyAndLandFn,
    verifyAndLandBatchFn
  } = params;
  const rootCwd = rootAgent.session.header.cwd ?? process.cwd();
  const targets = await resolveLandTargets({
    rawName,
    state,
    rootCwd,
    isCoordinator,
    lowerCaller,
    worktrees
  });
  if (targets.length === 0) {
    return {
      ok: true,
      batch: true,
      members: [],
      appliedFiles: [],
      summary: "当前没有需要合入的未合入 tree 工作树。"
    };
  }
  const useShadow = cfg.shadowIntegration !== false;
  const allowWslVerify = useShadow && isDefaultWslAllowedByHost(cfg, {
    model: rootAgent.model,
    ctx: rootAgent.ctx
  });
  const wslVerifyStatus = allowWslVerify ? await ensureWslStatus?.() : void 0;
  const wslAvailable = wslVerifyStatus?.available === true && wslVerifyStatus?.isolatedEnvReady === true;
  if (targets.length === 1) {
    return await executeSingleMemberLand({
      rootAgent,
      store,
      board,
      worktrees,
      cfg,
      telemetry,
      wslAvailable,
      author: lowerCaller,
      authorRole: callerRole,
      signal,
      verifyAndLandFn,
      member: targets[0]
    });
  }
  const batchRes = await verifyAndLandBatchFn({
    rootCwd,
    members: targets,
    worktrees,
    verifyCommand: cfg.verifyCommand,
    skipVerify: !useShadow,
    telemetry,
    rootSessionId: rootAgent.id,
    signal,
    wslEnabled: cfg.wslEnabled !== false,
    defaultAgentEnv: cfg.defaultAgentEnv ?? DEFAULT_SWARM_CONFIG.defaultAgentEnv,
    wslAvailable,
    wslDistro: cfg.wslDistro,
    ...cfg.pwsh7Path ? { pwsh7Path: cfg.pwsh7Path } : {},
    requirePwsh7: cfg.requirePwsh7,
    logDir: join19(rootCwd, ".dsh-swarm", "logs")
  });
  if (batchRes.ok) {
    const resultByWorker = /* @__PURE__ */ new Map();
    for (const r of batchRes.results) {
      resultByWorker.set(r.workerName.toLowerCase(), r);
    }
    const memberResults = [];
    for (const m of targets) {
      const itemRes = resultByWorker.get(m.name.toLowerCase()) ?? {
        ok: true,
        workerName: m.name,
        appliedFiles: [],
        summary: "成员工作树无净变更需要合入。"
      };
      const finalized = await finalizeSuccessfulLand({
        store,
        board,
        worktrees,
        rootAgent,
        member: m,
        res: itemRes,
        author: lowerCaller,
        authorRole: callerRole
      });
      memberResults.push({
        ...itemRes,
        fullyLanded: finalized.fullyLanded,
        ...finalized.remainingFiles.length > 0 ? { remainingUnlandedFiles: finalized.remainingFiles } : {},
        dagAdvance: finalized.dagAdvance
      });
    }
    return {
      ...batchRes,
      batch: true,
      members: targets.map((t) => t.name),
      results: memberResults
    };
  }
  if (batchRes.shadowVerify?.phase === "failed") {
    await postShadowFailureDiagnostic({
      board,
      rootAgent,
      author: lowerCaller,
      authorRole: callerRole,
      targetNames: targets.map((t) => t.name),
      summary: batchRes.shadowVerify.summary ?? batchRes.summary,
      conflict: batchRes.conflict,
      tailLines: batchRes.shadowVerify.tailLines
    });
  }
  return batchRes;
}

// src/adapter/tool-handlers.ts
async function executeSwarmToolAction(params) {
  const { targetCtx, rootAgent, lowerCaller, callerRole, isCoordinator, deps, args, exec } = params;
  const state = deps.store.getState(rootAgent.session);
  if (state === null) {
    throw new Error("dsh-swarm: 当前会话没有活跃的 /handoff 协作");
  }
  const rootCwd = rootAgent.session.header.cwd ?? process.cwd();
  switch (args.action) {
    case "status": {
      return {
        handoffId: state.handoffId,
        status: state.status,
        mode: state.mode,
        title: state.title,
        boardHeadSeq: state.boardHeadSeq,
        summary: formatRosterText(state.members, state.plan, state.boardHeadSeq)
      };
    }
    case "models": {
      const catalog = await listAvailableModels(targetCtx);
      const cfg = deps.getConfig();
      return {
        boostConfig: {
          workerProvider: cfg.workerProvider ?? null,
          workerModel: cfg.workerModel ?? null,
          workerReasoningEffort: cfg.workerReasoningEffort ?? null,
          boostProvider: cfg.boostProvider ?? null,
          boostModel: cfg.boostModel ?? null,
          boostReasoningEffort: cfg.boostReasoningEffort ?? null
        },
        models: catalog.slice(0, 30)
      };
    }
    case "title": {
      if (!isCoordinator) {
        throw new Error("dsh-swarm: 仅协调者可设置协作标题");
      }
      const title = (args.title ?? "").trim();
      if (!title) throw new Error("dsh-swarm: title 不能为空");
      deps.store.updateStatus(rootAgent.session, state.handoffId, state.status, { title });
      return { ok: true, title };
    }
    case "plan": {
      if (!isCoordinator) {
        throw new Error("dsh-swarm: 仅协调者可更新 Teamwork 任务清单");
      }
      const rawItems = args.planItems ?? [];
      if (rawItems.length === 0) {
        throw new Error("dsh-swarm: planItems 不能为空");
      }
      const now = Date.now();
      const prevMap = new Map(state.plan.map((t) => [t.id, t]));
      const incomingTasks = rawItems.map((item) => {
        const prev = prevMap.get(item.id);
        const status = item.status ?? prev?.status ?? "pending";
        const attempts = item.attempts ?? prev?.attempts ?? 0;
        const boosted = item.boosted ?? prev?.boosted ?? (attempts >= 2 ? true : void 0);
        return {
          id: item.id,
          title: item.title,
          ...item.owner !== void 0 ? { owner: item.owner.toLowerCase() } : prev?.owner ? { owner: prev.owner } : {},
          ...item.blockedBy !== void 0 ? { blockedBy: item.blockedBy } : prev?.blockedBy ? { blockedBy: prev.blockedBy } : {},
          ...item.ownedPaths !== void 0 ? { ownedPaths: item.ownedPaths } : prev?.ownedPaths ? { ownedPaths: prev.ownedPaths } : {},
          ...item.acceptance !== void 0 ? { acceptance: item.acceptance } : prev?.acceptance ? { acceptance: prev.acceptance } : {},
          status,
          attempts,
          ...boosted !== void 0 ? { boosted } : {},
          updatedAt: now
        };
      });
      deps.store.upsertPlan(rootAgent.session, state.handoffId, incomingTasks, false, now);
      const nextPlan = deps.store.getState(rootAgent.session)?.plan ?? mergePlanTasks(state.plan, incomingTasks, false);
      for (const t of incomingTasks) {
        const prev = prevMap.get(t.id);
        if (t.status === "blocked" && prev?.status !== "blocked" && t.owner) {
          try {
            await deps.sessions.recordFailureAndEscalateIfNeeded(rootAgent, t.owner, { taskId: t.id });
          } catch {
          }
        }
      }
      deps.board.touchActivity(rootAgent.id);
      return { ok: true, count: nextPlan.length, plan: nextPlan };
    }
    case "add": {
      const baseName = (args.name ?? "").trim().toLowerCase();
      const brief = (args.brief ?? "").trim();
      if (!baseName) throw new Error("dsh-swarm: add 需要提供 name");
      if (!brief) throw new Error("dsh-swarm: add 需要提供 brief");
      if (args.n !== void 0 && (!Number.isInteger(args.n) || args.n < 1 || args.n > 16)) {
        throw new Error("dsh-swarm: 参数 n 须为 1–16 之间的整数");
      }
      if (Array.isArray(args.tasks) && args.tasks.length > 16) {
        throw new Error("dsh-swarm: 单次分片数量 tasks 不得超过 16");
      }
      const cfg = deps.getConfig();
      const rawAgent = typeof args.agent === "string" && args.agent.trim().length > 0 ? args.agent.trim() : void 0;
      const role = args.role ?? "worker";
      const requestedWs = args.workspace ?? cfg.defaultWorkspace;
      const hasFork = args.fork !== void 0 && args.fork.trim().length > 0;
      let autoSelectedWsl = false;
      let autoEnvFallbackReason;
      let runtimeSpec = parseAgentRuntimeSpec(rawAgent);
      if (runtimeSpec === null) {
        const avail = deps.getAvailableAgents?.()?.filter((a) => a.available).map((a) => a.id) ?? ["dsh"];
        throw new Error(`dsh-swarm: invalid agent "${args.agent}" (available: ${avail.join(", ")})`);
      }
      if (rawAgent === void 0 || rawAgent.toLowerCase() === "dsh") {
        const allowAutoByHost = isDefaultWslAllowedByHost(cfg, {
          model: rootAgent.model,
          ctx: targetCtx
        });
        if (requestedWs === "tree" && !hasFork && allowAutoByHost) {
          const wslStatus = await deps.ensureWslStatus?.();
          if (wslStatus?.available && wslStatus.isolatedEnvReady) {
            const wslDsh = parseAgentRuntimeSpec("wsl:dsh");
            if (wslDsh !== null) {
              runtimeSpec = wslDsh;
              autoSelectedWsl = true;
            }
          } else {
            autoEnvFallbackReason = `WSL2 隔离环境未就绪（${wslStatus?.error ?? "isolatedEnvReady=false"}），已自动回退宿主机 dsh`;
          }
        }
      }
      if (runtimeSpec.kind !== "dsh" && cfg.externalAgentsEnabled === false) {
        throw new Error(`dsh-swarm: external agent "${runtimeSpec.id}" is disabled by config (available: dsh)`);
      }
      if (runtimeSpec.env === "wsl" && cfg.wslEnabled === false) {
        const avail = deps.getAvailableAgents?.()?.filter((a) => a.available && a.env !== "wsl").map((a) => a.id) ?? ["dsh"];
        throw new Error(`dsh-swarm: WSL runtime "${runtimeSpec.id}" is disabled by config (available: ${avail.join(", ")})`);
      }
      if (rawAgent !== void 0 && !autoSelectedWsl && runtimeSpec.kind !== "acp") {
        const catalog = deps.getAvailableAgents?.();
        if (catalog && catalog.length > 0) {
          const match = catalog.find((a) => a.id === runtimeSpec.id);
          if (match !== void 0 && !match.available || match === void 0 && runtimeSpec.env === "wsl") {
            const avail = catalog.filter((a) => a.available).map((a) => a.id);
            throw new Error(`dsh-swarm: agent "${runtimeSpec.id}" is unavailable (${match?.error ?? "not detected"}; available: ${avail.join(", ") || "dsh"})`);
          }
        }
      }
      const shards = Array.isArray(args.tasks) && args.tasks.length > 0 ? args.tasks.map((t, idx) => ({ name: `${baseName}-${idx + 1}`, slice: t })) : args.n !== void 0 && args.n > 1 ? Array.from({ length: args.n }, (_, idx) => ({ name: `${baseName}-${idx + 1}`, slice: "" })) : [{ name: baseName, slice: "" }];
      if (shards.length > 16) {
        throw new Error("dsh-swarm: 单次 add 最多生成 16 个分片成员");
      }
      const seenShardNames = /* @__PURE__ */ new Set();
      for (const s of shards) {
        if (!isValidMemberName(s.name)) {
          throw new Error(`dsh-swarm: 非法成员名称 "${s.name}"（须为小写字母/数字开头，最多24字符，且不可为保留字）`);
        }
        if (seenShardNames.has(s.name)) {
          throw new Error(`dsh-swarm: 重复分片名称 "${s.name}"`);
        }
        seenShardNames.add(s.name);
        const existing = state.members.find((m) => m.name === s.name);
        if (existing !== void 0) {
          if (existing.state === "killed") {
            throw new Error(`dsh-swarm: member "${s.name}" was permanently killed and cannot be revived (成员已被永久终止，无法复用同名)`);
          }
          throw new Error(`dsh-swarm: 成员 "${s.name}" 已存在，请通过 post_message("@${s.name} ...") 唤醒复用`);
        }
      }
      if (args.fork !== void 0 && args.fork.trim().length > 0) {
        const forkName = args.fork.trim().toLowerCase();
        const validFork = forkName === "coordinator" || state.members.some((m) => m.name === forkName && m.sessionId);
        if (!validFork) {
          throw new Error(`dsh-swarm: fork 来源 "${args.fork}" 不存在或无关联会话`);
        }
      }
      const statusById = new Map(state.plan.map((t) => [t.id, t.status]));
      const dependencyWarnings = [];
      const readyPendingToStart = [];
      const nowTs = Date.now();
      for (const s of shards) {
        const ownedTasks = state.plan.filter((t) => t.owner?.toLowerCase() === s.name && t.status !== "done");
        for (const task of ownedTasks) {
          if (!isTaskReady(task, state.plan)) {
            const unmet = (task.blockedBy ?? []).filter((depId) => statusById.get(depId) !== "done");
            dependencyWarnings.push(
              `任务 "${task.id}"（@${s.name}）存在未完成前置依赖 [${unmet.join(", ")}]，建议等待前置任务合入验证通过后再正式推进。`
            );
          } else if (task.status === "pending") {
            readyPendingToStart.push({ ...task, status: "in_progress", updatedAt: nowTs });
          }
        }
      }
      const spawned = [];
      for (const s of shards) {
        let effectiveSpec = runtimeSpec;
        let wsMode = requestedWs;
        let wsPath = rootCwd;
        let baseSha;
        let wslWorkspacePath;
        let fallbackReason;
        if (requestedWs === "tree") {
          const tree = await deps.worktrees.createTree(
            rootCwd,
            s.name,
            effectiveSpec.env === "wsl" ? { agentEnv: "wsl", wslDistro: cfg.wslDistro } : {}
          );
          wsMode = tree.workspaceMode;
          wsPath = tree.workspacePath;
          baseSha = tree.baseSha;
          if (tree.agentEnv === "wsl") {
            wslWorkspacePath = tree.workspacePath;
          } else if (autoSelectedWsl) {
            effectiveSpec = parseAgentRuntimeSpec("dsh") ?? effectiveSpec;
          }
          fallbackReason = [autoEnvFallbackReason, tree.fallbackReason].filter(Boolean).join("；") || void 0;
        } else if (autoEnvFallbackReason) {
          fallbackReason = autoEnvFallbackReason;
        }
        try {
          const fullBrief = s.slice ? `${brief}

你的分片目标：${s.slice}` : brief;
          const boardEntry = deps.store.appendBoardPost(rootAgent.session, {
            handoffId: state.handoffId,
            author: lowerCaller,
            authorRole: callerRole,
            text: `@${s.name} ${fullBrief}`,
            tag: "claim",
            channel: DEFAULT_CHANNEL
          });
          deps.board.touchActivity(rootAgent.id);
          const dispatchText = `[公共板任务简报 #${boardEntry.seq}] @${lowerCaller}: @${s.name} ${fullBrief}`;
          const { member } = await deps.sessions.spawnWorker({
            rootAgent,
            handoffId: state.handoffId,
            name: s.name,
            role,
            spawnedBy: lowerCaller,
            workspaceMode: wsMode,
            workspacePath: wsPath,
            baseSha,
            ownedPaths: args.ownedPaths,
            fork: args.fork,
            tier: args.tier,
            model: args.model,
            agent: effectiveSpec.id,
            ...wslWorkspacePath ? { wslWorkspacePath } : {},
            ...effectiveSpec.env === "wsl" ? { wslDistro: cfg.wslDistro } : {},
            initialBrief: dispatchText,
            initialBriefFromSeq: boardEntry.seq,
            signal: exec.signal
          });
          spawned.push({
            name: member.name,
            role,
            agent: member.agentRuntime ?? effectiveSpec.id,
            ...member.agentEnv ? { agentEnv: member.agentEnv } : {},
            workspaceMode: member.workspaceMode,
            workspacePath: member.workspacePath,
            model: member.model,
            ...member.boostEffective !== void 0 ? { boostEffective: member.boostEffective } : {},
            ...member.contextMode !== void 0 ? { contextMode: member.contextMode } : {},
            briefSeq: boardEntry.seq,
            ...fallbackReason ? { fallbackReason } : {}
          });
        } catch (err) {
          if (wsMode === "tree" && wsPath && wsPath !== rootCwd) {
            await deps.worktrees.removeTree(rootCwd, wsPath, s.name).catch(() => {
            });
          }
          throw err;
        }
      }
      if (readyPendingToStart.length > 0 && deps.getConfig().autoAdvanceDag !== false) {
        deps.store.upsertPlan(rootAgent.session, state.handoffId, readyPendingToStart, false, nowTs);
      }
      return {
        ok: true,
        spawned,
        ...readyPendingToStart.length > 0 ? { startedTaskIds: readyPendingToStart.map((t) => t.id) } : {},
        ...dependencyWarnings.length > 0 ? { warnings: dependencyWarnings } : {}
      };
    }
    case "land": {
      return await executeSwarmLandAction({
        rawName: args.name ?? "",
        state,
        rootAgent,
        isCoordinator,
        lowerCaller,
        callerRole,
        store: deps.store,
        board: deps.board,
        worktrees: deps.worktrees,
        cfg: deps.getConfig(),
        telemetry: deps.telemetry,
        ensureWslStatus: deps.ensureWslStatus,
        signal: exec.signal,
        verifyAndLandFn: verifyAndLand,
        verifyAndLandBatchFn: verifyAndLandBatch
      });
    }
    case "model": {
      const targetName = (args.name ?? lowerCaller).trim().toLowerCase();
      if (targetName === "coordinator") {
        throw new Error("dsh-swarm: 禁止切换根协调者模型（以保护 LLMnotBook 的主代理模型路由授权）；仅可切换 worker/verifier/critic 成员模型。");
      }
      const member = state.members.find((m) => m.name === targetName);
      if (member === void 0) throw new Error(`dsh-swarm: 未找到成员 "${targetName}"`);
      if (!isCoordinator && targetName !== lowerCaller && member.spawnedBy !== lowerCaller) {
        throw new Error(`dsh-swarm: 无权切换成员 "${targetName}" 的模型`);
      }
      const switched = await deps.sessions.switchWorkerModel(rootAgent, targetName, {
        tier: args.tier,
        model: args.model
      });
      return {
        ok: true,
        member: switched.member.name,
        tier: switched.member.tier,
        boostEffective: switched.member.boostEffective,
        model: switched.model
      };
    }
    case "kill": {
      const targetName = (args.name ?? "").trim().toLowerCase();
      if (!targetName) throw new Error("dsh-swarm: kill 需要提供 name");
      if (targetName === "coordinator") throw new Error("dsh-swarm: 不能终止协调者");
      const exact = state.members.find((m) => m.name === targetName);
      const targets = exact !== void 0 ? [exact] : state.members.filter((m) => m.name.startsWith(`${targetName}-`) && /^\d+$/.test(m.name.slice(targetName.length + 1)) && m.state !== "killed");
      if (targets.length === 0) {
        throw new Error(`dsh-swarm: 未找到可终止的成员 "${targetName}"`);
      }
      for (const t of targets) {
        if (!isCoordinator && t.spawnedBy !== lowerCaller) {
          throw new Error(`dsh-swarm: 无权终止非自己生成的成员 "${t.name}"`);
        }
        if (t.workspaceMode === "tree" && t.workspacePath && args.force !== true) {
          const unlanded = await deps.worktrees.hasUnlandedChanges(rootCwd, t.name, t.workspacePath, t.baseSha);
          if (unlanded.hasChanges) {
            const fileList = unlanded.files.slice(0, 5).join(", ");
            const suffix = unlanded.files.length > 5 ? ` 等 ${unlanded.files.length} 个文件` : "";
            throw new Error(
              `dsh-swarm: 成员 "${t.name}" 的工作树仍有未合入变更 (${fileList}${suffix})。请先执行 swarm{action:"land", name:"${t.name}"} 合入，或确认放弃修改后传入 force: true。`
            );
          }
        }
      }
      const killed = [];
      for (const t of targets) {
        await deps.sessions.killWorker(rootAgent, t.name, args.reason);
        if (t.workspaceMode === "tree" && t.workspacePath) {
          await deps.worktrees.removeTree(rootCwd, t.workspacePath, t.name);
        }
        deps.telemetry?.clearWorkerActivity(rootAgent.id, t.name);
        killed.push(t.name);
      }
      return { ok: true, killed };
    }
    default:
      throw new Error(`dsh-swarm: 不支持的 swarm action: ${String(args.action)}`);
  }
}

// src/adapter/command-adapter.ts
function parseStartFlags(rawText) {
  let mode = "swarm";
  let preset;
  let agent;
  let force = false;
  const tokens = rawText.trim() ? rawText.trim().split(/\s+/) : [];
  const rest = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    const lower = tok.toLowerCase();
    if (lower === "--fast" || lower === "--mode=fast") mode = "fast";
    else if (lower === "--boost" || lower === "--mode=boost") mode = "boost";
    else if (lower === "--team" || lower === "--teamwork" || lower === "--mode=team" || lower === "--mode=teamwork") mode = "teamwork";
    else if (lower === "--mode=swarm") mode = "swarm";
    else if (lower === "--force") force = true;
    else if (lower === "--preset" && i + 1 < tokens.length) {
      const val = tokens[i + 1].trim();
      if (val) preset = val;
      i += 1;
    } else if (lower.startsWith("--preset=")) {
      const val = tok.slice("--preset=".length).trim();
      if (val) preset = val;
    } else if (lower === "--agent" && i + 1 < tokens.length) {
      const val = tokens[i + 1].trim();
      if (val) agent = val;
      i += 1;
    } else if (lower.startsWith("--agent=")) {
      const val = tok.slice("--agent=".length).trim();
      if (val) agent = val;
    } else {
      rest.push(tok);
    }
  }
  return {
    mode,
    objective: rest.join(" ").trim(),
    ...preset !== void 0 ? { preset } : {},
    ...agent !== void 0 ? { agent } : {},
    force
  };
}
function parseHandoffInput(raw) {
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed === "status" || trimmed === "状态") {
    return { subcommand: "status", mode: "swarm", argument: "" };
  }
  if (trimmed === "pause" || trimmed === "暂停") {
    return { subcommand: "pause", mode: "swarm", argument: "" };
  }
  if (trimmed === "cancel" || trimmed === "终止" || trimmed === "取消") {
    return { subcommand: "cancel", mode: "swarm", argument: "" };
  }
  if (trimmed === "export" || trimmed === "导出") {
    return { subcommand: "export", mode: "swarm", argument: "" };
  }
  if (/^(?:resume|继续)(?:\s+(.*))?$/is.test(trimmed)) {
    const m = /^(?:resume|继续)(?:\s+(.*))?$/is.exec(trimmed);
    return { subcommand: "resume", mode: "swarm", argument: (m?.[1] ?? "").trim() };
  }
  if (/^(?:land|合入)\s+(\S+)$/i.test(trimmed)) {
    const m = /^(?:land|合入)\s+(\S+)$/i.exec(trimmed);
    return { subcommand: "land", mode: "swarm", argument: (m?.[1] ?? "").trim() };
  }
  if (/^(?:unland|rollback|撤销合入|回滚合入)\s+(\S+)$/i.test(trimmed)) {
    const m = /^(?:unland|rollback|撤销合入|回滚合入)\s+(\S+)$/i.exec(trimmed);
    return { subcommand: "unland", mode: "swarm", argument: (m?.[1] ?? "").trim() };
  }
  const autoMatch = /^auto(?:\s+(.*))?$/is.exec(trimmed);
  if (autoMatch !== null) {
    const parsedFlags2 = parseStartFlags(autoMatch[1] ?? "");
    return {
      subcommand: "auto",
      mode: parsedFlags2.mode,
      argument: parsedFlags2.objective,
      ...parsedFlags2.preset !== void 0 ? { preset: parsedFlags2.preset } : {},
      ...parsedFlags2.agent !== void 0 ? { agent: parsedFlags2.agent } : {},
      ...parsedFlags2.force ? { force: true } : {}
    };
  }
  const parsedFlags = parseStartFlags(trimmed);
  if (!parsedFlags.objective) {
    return {
      subcommand: "status",
      mode: parsedFlags.mode,
      argument: "",
      ...parsedFlags.preset !== void 0 ? { preset: parsedFlags.preset } : {},
      ...parsedFlags.agent !== void 0 ? { agent: parsedFlags.agent } : {},
      ...parsedFlags.force ? { force: true } : {}
    };
  }
  return {
    subcommand: "start",
    mode: parsedFlags.mode,
    argument: parsedFlags.objective,
    ...parsedFlags.preset !== void 0 ? { preset: parsedFlags.preset } : {},
    ...parsedFlags.agent !== void 0 ? { agent: parsedFlags.agent } : {},
    ...parsedFlags.force ? { force: true } : {}
  };
}
function modeLabelZh(mode) {
  switch (mode) {
    case "boost":
      return "Boost 攻坚";
    case "teamwork":
      return "Teamwork 团队规划";
    case "fast":
      return "极速模式 (--fast)";
    default:
      return "Swarm 协作";
  }
}
function statusLabelZh(status) {
  switch (status) {
    case "active":
      return "执行中";
    case "paused":
      return "已暂停";
    case "done":
      return "已完成";
    case "cancelled":
      return "已终止";
    default:
      return "空闲";
  }
}
function renderChineseStatus(state) {
  if (state === null) {
    return "当前会话尚未启动 `/handoff` 协作。输入 `/handoff <你的任务目标>` 即可开始（支持 `--fast` / `--boost` / `--team`）。";
  }
  const working = state.members.filter((m) => m.state === "working").length;
  const waiting = state.members.filter((m) => m.state === "waiting").length;
  const killed = state.members.filter((m) => m.state === "killed").length;
  const doneTasks = state.plan.filter((t) => t.status === "done").length;
  const lines = [
    `[Handoff 协作状态] 状态：${statusLabelZh(state.status)} (${state.status}) · 模式：${modeLabelZh(state.mode)}`,
    `目标：${state.objective || state.title}`,
    `进度：任务 ${doneTasks}/${state.plan.length} 已完成 ｜ 成员：${working} 工作中 / ${waiting} 休眠等待 / ${killed} 已终止`
  ];
  if (state.plan.length > 0) {
    lines.push("", "任务清单：");
    for (const t of state.plan) {
      lines.push(`  [${t.status}] ${t.id}: ${t.title}${t.owner ? ` (@${t.owner})` : ""}${t.boosted ? " [Boost]" : ""}`);
    }
  }
  const recent = state.board.slice(-5);
  if (recent.length > 0) {
    lines.push("", `最近消息板（#${recent[0].seq}–#${recent[recent.length - 1].seq}）：`);
    for (const p of recent) {
      const preview = p.text.replace(/\s+/g, " ").slice(0, 140);
      lines.push(`  #${p.seq} @${p.author}${p.tag !== "note" ? ` [${p.tag}]` : ""}: ${preview}`);
    }
  }
  return lines.join("\n");
}
function renderMarkdownExport(state, boardPosts) {
  const doneCount = state.plan.filter((t) => t.status === "done").length;
  const tokenUsage = state.metrics.tokenUsage;
  const tokenLine = tokenUsage !== void 0 ? `- **Token 与 KV 缓存：** 输入 ${tokenUsage.input} · 缓存命中 ${tokenUsage.cachedInput} (${Math.round((state.metrics.cacheHitRate ?? 0) * 100)}%) · 输出 ${tokenUsage.output} · Boost 占比 ${Math.round((state.metrics.boostShare ?? 0) * 100)}% · 估算费用 $${tokenUsage.estimatedCostUsd.toFixed(4)}` : null;
  const lines = [
    `# /handoff 协作交付报告：${state.title || state.objective}`,
    "",
    `- **协作 ID：** \`${state.handoffId}\``,
    `- **状态：** ${statusLabelZh(state.status)} (\`${state.status}\`)`,
    `- **模式：** ${modeLabelZh(state.mode)}`,
    `- **任务目标：** ${state.objective || state.title}`,
    `- **统计：** 完成任务 ${doneCount}/${state.plan.length} · 轮次 ${state.metrics.turnsUsed} · Boost 升档 ${state.metrics.boostEscalations} · 故障转移 ${state.metrics.failovers} · 看门狗唤醒 ${state.metrics.stallNudges}`,
    ...tokenLine !== null ? [tokenLine] : []
  ];
  if (state.plan.length > 0) {
    lines.push("", "## 任务清单 (Teamwork Plan)", "");
    lines.push("| ID | 任务 | 状态 | 负责人 | 重试 | 验收标准 |");
    lines.push("| --- | --- | --- | --- | --- | --- |");
    for (const t of state.plan) {
      const owner = t.owner ? `@${t.owner}` : "-";
      const acc = (t.acceptance ?? "-").replace(/\|/g, "\\|").replace(/\s+/g, " ");
      lines.push(`| ${t.id} | ${t.title.replace(/\|/g, "\\|")} | ${t.status}${t.boosted ? " (Boost)" : ""} | ${owner} | ${t.attempts} | ${acc} |`);
    }
  }
  lines.push("", "## 成员与工作树落盘情况", "");
  for (const m of state.members) {
    const modelStr = m.model ? `${m.model.provider}/${m.model.model}${m.model.reasoningEffort ? `:${m.model.reasoningEffort}` : ""}` : "default";
    const landStr = m.role === "coordinator" ? "主会话" : m.workspaceMode === "tree" ? m.landed ? `tree (已合入主树)${m.lastLandId ? ` · \`${m.lastLandId}\`` : ""}` : "tree (未合入)" : "inherit";
    const boostTag = m.tier === "boost" ? m.boostEffective === false ? "boost(回退默认)" : "boost" : m.tier;
    lines.push(`- **@${m.name}** (${m.role}) · 状态: \`${m.state}\` · 档位: \`${boostTag}\` (\`${modelStr}\`) · 工作区: ${landStr}`);
  }
  const milestones = boardPosts.filter(
    (p) => p.tag === "done" || p.tag === "checkpoint" || p.tag === "blocked" || p.tag === "stall" || p.tag === "decision" || extractScreenshots(p.text).length > 0
  );
  if (milestones.length > 0) {
    lines.push("", "## 关键公共板里程碑", "");
    for (const p of milestones.slice(-25)) {
      const body = p.text.replace(/\s+/g, " ").trim();
      lines.push(`- **#${p.seq}** \`@${p.author}\` [${p.tag}]: ${body}`);
    }
  }
  lines.push("", compileArchitectureLessonsSection(state, boardPosts));
  return lines.join("\n");
}
function buildCoordinatorKickoffPrompt(objective, mode, options) {
  const modeGuidance = mode === "fast" ? "用户指定了 `--fast`：跳过需求澄清，直接拆解或快速执行并验证。" : mode === "boost" ? '用户指定了 `--boost`：对核心难点或验收环节启用 `tier: "boost"` 攻坚专家与严格验证循环。' : mode === "teamwork" ? '用户指定了 `--team`：先用 `swarm{action:"plan"}` 建立清晰的多人里程碑与验收标准，再并行推进。' : "请按 `1 / 2 / 3+` 规模法则评估复杂度：单文件小改动直接快速完成；多切片拆分为并行团队并分配独立只读 `verifier`。";
  const hints = [];
  if (options?.preset) hints.push(`当前已激活路由预设 \`${options.preset}\`。`);
  if (options?.agent) hints.push(`用户指定首选执行体 \`--agent ${options.agent}\`：派发 \`swarm{action:"add"}\` 时请优先绑定 \`agent: "${options.agent}"\`。`);
  return [
    `收到 /handoff 任务目标：${objective}`,
    modeGuidance,
    ...hints.length > 0 ? [hints.join(" ")] : [],
    "请先快速探查仓库关键入口/配置，再评估上下文（若可用先调用 `notebook_recall` 检索历史决策；若有代码不可查的重大产品/架构歧义且支持交互可使用 `ask_user_question` 最多问 3 个精炼选择题），然后推进执行、合入工作树、完成验证并在公共板收尾 `[done]`。"
  ].join("\n\n");
}
function registerSwarmCommands(ctx, deps) {
  const commandHandler = async ({ agent, rawInput }) => {
    try {
      const parsed = parseHandoffInput(rawInput);
      const current = deps.store.getState(agent.session);
      switch (parsed.subcommand) {
        case "status":
          return { kind: "success", text: renderChineseStatus(current) };
        case "pause": {
          if (current === null || current.status !== "active") {
            return { kind: "error", text: "当前会话没有运行中的 /handoff 协作。" };
          }
          await deps.pauseHandoff(agent, "命令 /handoff pause");
          return { kind: "success", text: "已暂停所有协作任务与工作成员，可使用 `/handoff resume` 随时恢复。" };
        }
        case "resume": {
          if (current === null) {
            return { kind: "error", text: "当前会话没有可恢复的 /handoff 协作记录。" };
          }
          await deps.resumeHandoff(agent, parsed.argument);
          return { kind: "success", text: "已恢复 /handoff 协作，协调者正在继续推进。" };
        }
        case "cancel": {
          if (current === null || current.status === "done" || current.status === "cancelled") {
            return { kind: "error", text: "当前会话没有可终止的活跃协作。" };
          }
          await deps.cancelHandoff(agent, "命令 /handoff cancel");
          return { kind: "success", text: "已终止本次 /handoff 协作并清理所有临时工作树与成员会话。" };
        }
        case "land": {
          if (current === null) return { kind: "error", text: "当前会话没有活跃的 /handoff 协作。" };
          const member = current.members.find((m) => m.name === parsed.argument.toLowerCase());
          if (member === void 0) return { kind: "error", text: `未找到成员 "${parsed.argument}"。` };
          const res = await deps.landMemberUnified({
            rootAgent: agent,
            member,
            author: "human",
            authorRole: "human"
          });
          return res.ok ? { kind: "success", text: `${res.summary}${res.landId ? ` (landId: ${res.landId})` : ""}` } : { kind: "error", text: `${res.summary}${res.conflict ? `
${res.conflict}` : ""}` };
        }
        case "unland": {
          if (current === null) return { kind: "error", text: "当前会话没有活跃的 /handoff 协作。" };
          const res = await deps.unlandByIdUnified(agent.session, parsed.argument, "human");
          return res.ok ? { kind: "success", text: res.summary } : { kind: "error", text: res.error ?? res.summary };
        }
        case "export": {
          if (current === null) return { kind: "error", text: "当前会话没有可导出的 /handoff 协作记录。" };
          const posts = await deps.store.readAllBoardPosts(agent.session, current.handoffId);
          return { kind: "success", text: renderMarkdownExport(current, posts) };
        }
        case "auto":
        case "start": {
          if (parsed.subcommand === "auto" && !parsed.argument) {
            return { kind: "error", text: "用法：`/swarm auto <任务目标>`（零 Token 启发式评估：复杂任务开蜂群，简单任务直走单代理）。" };
          }
          const isExplicitAuto = parsed.subcommand === "auto";
          const shouldEval = deps.evaluateAutoDispatch !== void 0 && (isExplicitAuto || parsed.force !== true && parsed.mode !== "boost" && parsed.mode !== "teamwork");
          if (shouldEval && deps.evaluateAutoDispatch !== void 0) {
            const evalRes = deps.evaluateAutoDispatch({
              prompt: parsed.argument,
              cwd: agent.session.header.cwd ?? process.cwd(),
              ...isExplicitAuto ? { modeOverride: "auto" } : {},
              force: parsed.force === true,
              fromHandoff: !isExplicitAuto
            });
            const shouldDowngrade = isExplicitAuto ? !evalRes.decision.shouldUseSwarm : evalRes.mode === "auto" && evalRes.decision.downgradedFromHandoff === true && !evalRes.decision.shouldUseSwarm;
            if (shouldDowngrade) {
              deps.suppressNextChatCheck?.(agent.id);
              queueMicrotask(() => {
                agent.followup(createUserMessage3({
                  content: [{ type: "text", text: parsed.argument }],
                  source: { kind: "user" }
                }));
              });
              return {
                kind: "success",
                text: `自动调度识别为轻量任务（评分 ${evalRes.decision.score}/100 · ${evalRes.decision.savingsHint}），直走单代理以省钱提速（加 \`--force\` 可强制启动蜂群）。`
              };
            }
          }
          if (parsed.preset) {
            await deps.router.applyRoutingPreset(parsed.preset, void 0, false);
          }
          await deps.prepareWslProbe?.(agent);
          const { handoffId, kickoffPrompt } = deps.startNewHandoff(agent, parsed.argument, parsed.mode, {
            preset: parsed.preset,
            agent: parsed.agent
          });
          queueMicrotask(() => {
            agent.followup(createSwarmDispatchMessage({
              handoffId,
              reason: "brief",
              text: kickoffPrompt
            }));
          });
          const extras = [
            parsed.preset ? `预设：${parsed.preset}` : "",
            parsed.agent ? `首选执行体：${parsed.agent}` : ""
          ].filter(Boolean).join("，");
          return {
            kind: "success",
            text: `已启动 /handoff 协作（模式：${modeLabelZh(parsed.mode)}${extras ? `，${extras}` : ""}），目标：${parsed.argument}。右侧栏“蜂群协作”面板将同步展示进度。`
          };
        }
      }
    } catch (error) {
      return {
        kind: "error",
        text: error instanceof Error ? error.message : String(error)
      };
    }
  };
  const hint = "<任务目标> | auto <任务> | status | pause | resume [说明] | cancel | land/合入 <成员> | unland/撤销合入 <landId> | export";
  const disposeHandoff = ctx.commands.register({
    name: "handoff",
    description: "启动自主多智能体协作（Git 工作树 + 唤醒 + 公共板 + LLMnotBook 兼容）",
    input: { hint, attachments: true },
    handler: commandHandler
  });
  const disposeSwarm = ctx.commands.register({
    name: "swarm",
    description: "/handoff 的完全对等别名（多智能体蜂群协作）",
    input: { hint, attachments: true },
    handler: commandHandler
  });
  return () => {
    disposeSwarm();
    disposeHandoff();
  };
}

// src/adapter/actions-session.ts
function asPayloadRecord(raw) {
  return typeof raw === "object" && raw !== null ? raw : {};
}
function parseSessionIdOpt(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 256) return null;
  return trimmed;
}
function requireSessionId(raw) {
  const sid = parseSessionIdOpt(raw);
  if (sid === null) {
    throw SwarmActionError.badRequest("sessionId 必须为非空字符串（<=256 字符）");
  }
  return sid;
}
function requireWorkerName(raw, field = "workerName") {
  if (typeof raw !== "string") {
    throw SwarmActionError.badRequest(`${field} 必须为非空字符串`);
  }
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed.length > 64) {
    throw SwarmActionError.badRequest(`${field} 必须为非空字符串`);
  }
  return trimmed;
}
function parseOptionalWorkerName(raw) {
  if (typeof raw !== "string") return void 0;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed.length > 64) return void 0;
  return trimmed;
}
function capText(raw, maxLen) {
  if (typeof raw !== "string") return void 0;
  const trimmed = raw.trim();
  if (!trimmed) return void 0;
  return trimmed.slice(0, maxLen);
}
function parseStringArrayOpt(raw, field = "includeFiles") {
  if (raw === void 0) return void 0;
  if (!Array.isArray(raw) || raw.length > 500) {
    throw SwarmActionError.badRequest(`${field} 必须为长度 <= 500 的非空字符串数组`);
  }
  const out = [];
  for (const item of raw) {
    if (typeof item !== "string") {
      throw SwarmActionError.badRequest(`${field} 元素必须为字符串`);
    }
    const trimmed = item.trim();
    if (!trimmed || trimmed.length > 1024) {
      throw SwarmActionError.badRequest(`${field} 元素必须为非空且 <= 1024 字符的字符串`);
    }
    out.push(trimmed);
  }
  return out;
}
function requireLiveRootAgent(deps, sessionId, actionLabel) {
  const { liveAgent } = deps.resolveSession(sessionId);
  if (liveAgent === void 0) {
    throw SwarmActionError.notFound("根会话未在线");
  }
  if (liveAgent.session.header.origin !== void 0) {
    throw SwarmActionError.badRequest(`仅允许对根会话调用 ${actionLabel}`);
  }
  return liveAgent;
}
function requireRootSession(deps, sessionId, actionLabel) {
  const { liveAgent, session } = deps.resolveSession(sessionId);
  const target = liveAgent?.session ?? session;
  if (target === void 0) {
    throw SwarmActionError.notFound("会话未找到");
  }
  if (target.header.origin !== void 0) {
    throw SwarmActionError.badRequest(`仅允许对根会话调用 ${actionLabel}`);
  }
  return { liveAgent, session: target };
}
function registerSessionActions(actions, deps) {
  const disposers = [];
  const regOpts = { scope: deps.scope };
  disposers.push(actions.define({
    name: "session.getState",
    auth: "owner",
    bindings: { rpc: "getState" },
    handler(raw) {
      const args = asPayloadRecord(raw);
      const sessionId = requireSessionId(args.sessionId);
      const { session } = deps.resolveSession(sessionId);
      return { state: session ? deps.store.getState(session) : null };
    }
  }, regOpts));
  disposers.push(actions.define({
    name: "session.getTelemetry",
    auth: "owner",
    bindings: { rpc: "getTelemetry" },
    handler(raw) {
      const args = asPayloadRecord(raw);
      const sessionId = requireSessionId(args.sessionId);
      const { session } = deps.resolveSession(sessionId);
      if (session !== void 0 && session.header.origin !== void 0) {
        throw SwarmActionError.badRequest("仅允许对根会话调用 getTelemetry");
      }
      return { frame: deps.withPersistedMetricsFallback(deps.telemetry.getSnapshot(sessionId), session) };
    }
  }, regOpts));
  disposers.push(actions.define({
    name: "session.pause",
    auth: "owner",
    bindings: { rpc: "pause" },
    async handler(raw) {
      const args = asPayloadRecord(raw);
      const sessionId = requireSessionId(args.sessionId);
      const liveAgent = requireLiveRootAgent(deps, sessionId, "pause");
      const state = await deps.lifecycle.pauseHandoff(liveAgent, capText(args.reason, 4096));
      return { state };
    }
  }, regOpts));
  disposers.push(actions.define({
    name: "session.resume",
    auth: "owner",
    bindings: { rpc: "resume" },
    async handler(raw) {
      const args = asPayloadRecord(raw);
      const sessionId = requireSessionId(args.sessionId);
      const liveAgent = requireLiveRootAgent(deps, sessionId, "resume");
      const state = await deps.lifecycle.resumeHandoff(liveAgent, capText(args.note, 4096));
      return { state };
    }
  }, regOpts));
  disposers.push(actions.define({
    name: "session.cancel",
    auth: "owner",
    bindings: { rpc: "cancel" },
    async handler(raw) {
      const args = asPayloadRecord(raw);
      const sessionId = requireSessionId(args.sessionId);
      const liveAgent = requireLiveRootAgent(deps, sessionId, "cancel");
      const state = await deps.lifecycle.cancelHandoff(liveAgent, capText(args.reason, 4096));
      return { state };
    }
  }, regOpts));
  disposers.push(actions.define({
    name: "board.postHumanMessage",
    auth: "owner",
    bindings: { rpc: "postHumanMessage" },
    async handler(raw) {
      const args = asPayloadRecord(raw);
      const sessionId = requireSessionId(args.sessionId);
      if (typeof args.text !== "string" || args.text.trim().length === 0) {
        throw SwarmActionError.badRequest("text 必须为非空字符串");
      }
      if (args.text.length > 32768) {
        throw SwarmActionError.badRequest("text 长度超出 32768 字符上限");
      }
      const liveAgent = requireLiveRootAgent(deps, sessionId, "postHumanMessage");
      const channel = capText(args.channel, 64);
      const res = await deps.board.postMessage(liveAgent, {
        author: "human",
        authorRole: "human",
        text: args.text,
        ...channel ? { channel } : {}
      });
      return {
        seq: res.record.seq,
        woke: res.woke,
        state: deps.store.getState(liveAgent.session)
      };
    }
  }, regOpts));
  disposers.push(actions.define({
    name: "board.getPage",
    auth: "owner",
    bindings: { rpc: "getBoardPage" },
    async handler(raw) {
      const args = asPayloadRecord(raw);
      const sessionId = requireSessionId(args.sessionId);
      const { session } = deps.resolveSession(sessionId);
      if (session === void 0) {
        return { posts: [], hasMore: false };
      }
      const safeBefore = typeof args.beforeSeq === "number" && Number.isFinite(args.beforeSeq) ? Math.trunc(args.beforeSeq) : void 0;
      const safeLimit = typeof args.limit === "number" && Number.isFinite(args.limit) ? Math.trunc(args.limit) : void 0;
      return await deps.store.getBoardPage(session, safeBefore, safeLimit);
    }
  }, regOpts));
  disposers.push(actions.define({
    name: "session.exportReport",
    auth: "owner",
    bindings: { rpc: "exportReport" },
    async handler(raw) {
      const args = asPayloadRecord(raw);
      const sessionId = requireSessionId(args.sessionId);
      const { liveAgent, session } = deps.resolveSession(sessionId);
      const targetSession = liveAgent?.session ?? session;
      if (targetSession === void 0) {
        throw SwarmActionError.notFound("会话未找到");
      }
      const st = deps.store.getState(targetSession);
      if (st === null) {
        throw SwarmActionError.notFound("当前会话没有 /handoff 协作记录");
      }
      const posts = await deps.store.readAllBoardPosts(targetSession, st.handoffId);
      return {
        markdown: renderMarkdownExport(st, posts),
        handoffId: st.handoffId,
        title: st.title
      };
    }
  }, regOpts));
  return disposers;
}

// src/adapter/actions-runtime.ts
function registerRuntimeActions(actions, deps) {
  const disposers = [];
  const regOpts = { scope: deps.scope };
  disposers.push(actions.define({
    name: "human.resolveApproval",
    auth: "owner",
    bindings: { rpc: "resolveApproval" },
    handler(raw) {
      const args = asPayloadRecord(raw);
      const sessionId = requireSessionId(args.sessionId);
      const approvalId = capText(args.approvalId, 64);
      const decision = args.decision;
      if (approvalId === void 0 || decision !== "allow" && decision !== "deny") {
        throw SwarmActionError.badRequest("approvalId 必须非空且 decision 必须为 allow 或 deny");
      }
      requireRootSession(deps, sessionId, "resolveApproval");
      return deps.humanLoop.approvals.resolveApproval(sessionId, approvalId, decision);
    }
  }, regOpts));
  disposers.push(actions.define({
    name: "env.getEnvironment",
    auth: "owner",
    bindings: { rpc: "getEnvironment" },
    async handler(raw) {
      const args = asPayloadRecord(raw);
      const sessionIdOpt = parseSessionIdOpt(args.sessionId) ?? void 0;
      const refresh = args.refresh === true;
      const envState = await deps.envProbes.refresh({ forceRefresh: refresh });
      const systemLoad = deps.loadMonitor.sampleNow();
      const routing = deps.router.getRoutingState();
      const cfgNow = deps.getConfig();
      const defaultAgentEnv = cfgNow.defaultAgentEnv ?? DEFAULT_SWARM_CONFIG.defaultAgentEnv;
      const effectiveDefaultEnv = computeEffectiveDefaultEnv(cfgNow, envState.wsl);
      const reply = {
        ok: true,
        activePreset: routing.activePreset,
        routingPresets: routing.presets,
        routeHealth: routing.routeHealth,
        providerLedger: deps.router.getLedgerSummary(sessionIdOpt),
        agents: envState.agents,
        wsl: envState.wsl,
        pwsh: envState.pwsh,
        systemLoad,
        modelAllowlist: routing.modelAllowlist,
        externalAgentsEnabled: cfgNow.externalAgentsEnabled !== false,
        defaultAgentEnv,
        effectiveDefaultEnv,
        autoDispatch: deps.autoDispatch.getEffectiveConfig()
      };
      return reply;
    }
  }, regOpts));
  disposers.push(actions.define({
    name: "router.applyPreset",
    auth: "owner",
    bindings: { rpc: "applyRoutingPreset" },
    async handler(raw) {
      const args = asPayloadRecord(raw);
      const presetId = capText(args.presetId, 64);
      if (presetId === void 0) {
        throw SwarmActionError.badRequest("presetId 必须为非空字符串");
      }
      let customPreset;
      if (args.customPreset !== void 0) {
        const parsedPreset = routingPresetSchema.safeParse(args.customPreset);
        if (!parsedPreset.success) {
          throw SwarmActionError.badRequest(`customPreset 结构非法：${parsedPreset.error.issues[0]?.message ?? "校验失败"}`);
        }
        customPreset = parsedPreset.data;
      }
      const persist = args.persist !== false;
      const reply = await deps.router.applyRoutingPreset(presetId, customPreset, persist);
      deps.telemetry.updateRouteHealth(deps.router.getRouteHealth());
      return reply;
    }
  }, regOpts));
  disposers.push(actions.define({
    name: "router.probeRoutes",
    auth: "owner",
    bindings: { rpc: "probeRoutes" },
    async handler(raw) {
      const args = asPayloadRecord(raw);
      const routeKeys = parseStringArrayOpt(args.routeKeys, "routeKeys");
      const timeoutMs = typeof args.timeoutMs === "number" && Number.isFinite(args.timeoutMs) ? Math.trunc(args.timeoutMs) : void 0;
      const results = await deps.router.probeRoutes({
        ...routeKeys !== void 0 ? { routeKeys } : {},
        ...timeoutMs !== void 0 ? { timeoutMs } : {}
      });
      const reply = {
        ok: true,
        results,
        routeHealth: deps.router.getRouteHealth(),
        probedAt: Date.now()
      };
      return reply;
    }
  }, regOpts));
  disposers.push(actions.define({
    name: "member.switchModel",
    auth: "owner",
    bindings: { rpc: "switchMemberModel" },
    async handler(raw) {
      const args = asPayloadRecord(raw);
      const sessionId = requireSessionId(args.sessionId);
      const workerName = requireWorkerName(args.workerName);
      if (workerName === "coordinator" || workerName === sessionId.toLowerCase()) {
        throw SwarmActionError.badRequest("禁止切换协调者自身模型，以保护 LLMnotBook 主会话授权");
      }
      const liveAgent = requireLiveRootAgent(deps, sessionId, "switchMemberModel");
      const p = args;
      const tierVal = p.tier === "boost" || p.tier === "default" ? p.tier : void 0;
      return await deps.sessions.switchMemberModel(liveAgent, workerName, {
        tier: tierVal,
        provider: capText(p.provider, 64),
        model: capText(p.model, 128),
        reasoningEffort: capText(p.reasoningEffort, 32),
        pinSticky: p.pinSticky
      });
    }
  }, regOpts));
  disposers.push(actions.define({
    name: "router.importCcSwitch",
    auth: "owner",
    bindings: { rpc: "importCcSwitch" },
    async handler(raw) {
      const args = asPayloadRecord(raw);
      const dbPath = capText(args.dbPath, 1024);
      if (dbPath !== void 0) {
        const pathErr = validateSqliteDbPath(dbPath);
        if (pathErr !== void 0) {
          throw SwarmActionError.badRequest(`dbPath 路径非法：${pathErr}`);
        }
      }
      const dryRun = args.dryRun !== false;
      const selectedIds = parseStringArrayOpt(args.selectedIds, "selectedIds");
      return await deps.router.importFromCcSwitchDb({
        ...dbPath !== void 0 ? { dbPath } : {},
        dryRun,
        ...selectedIds !== void 0 ? { selectedIds } : {}
      });
    }
  }, regOpts));
  disposers.push(actions.define({
    name: "member.relay",
    auth: "owner",
    bindings: { rpc: "relayToWorker" },
    async handler(raw) {
      const args = asPayloadRecord(raw);
      const sessionId = requireSessionId(args.sessionId);
      const fromWorker = requireWorkerName(args.fromWorker, "fromWorker");
      const liveAgent = requireLiveRootAgent(deps, sessionId, "relayToWorker");
      const p = args;
      return await deps.sessions.relayToWorker(liveAgent, {
        fromWorker,
        toWorker: parseOptionalWorkerName(p.toWorker),
        targetAgent: capText(p.targetAgent, 64),
        targetModel: capText(p.targetModel, 128),
        targetProvider: capText(p.targetProvider, 64),
        note: capText(p.note, 8192),
        includeDiff: p.includeDiff,
        keepSource: p.keepSource
      });
    }
  }, regOpts));
  disposers.push(actions.define({
    name: "human.answerQuestion",
    auth: "owner",
    bindings: { rpc: "answerQuestion" },
    handler(raw) {
      const args = asPayloadRecord(raw);
      const sessionId = requireSessionId(args.sessionId);
      const questionId = capText(args.questionId, 128);
      if (questionId === void 0) {
        throw SwarmActionError.badRequest("questionId 必须为非空字符串");
      }
      const rawAnswer = typeof args.answer === "string" ? args.answer.trim().slice(0, 8192) : "";
      const selectedOptionIds = parseStringArrayOpt(args.selectedOptionIds, "selectedOptionIds");
      const effectiveAnswer = rawAnswer || (selectedOptionIds?.join(", ") ?? "");
      if (!effectiveAnswer) {
        throw SwarmActionError.badRequest("answer 或 selectedOptionIds 不能为空");
      }
      const { liveAgent } = requireRootSession(deps, sessionId, "answerQuestion");
      return deps.humanLoop.questions.answerQuestion({
        ctx: deps.ctx,
        sessionId,
        liveAgent,
        questionId,
        rawAnswer,
        selectedOptionIds
      });
    }
  }, regOpts));
  disposers.push(actions.define({
    name: "env.probeAgents",
    auth: "owner",
    bindings: { rpc: "probeAgents" },
    async handler(raw) {
      const args = asPayloadRecord(raw);
      const includeWsl = typeof args.includeWsl === "boolean" ? args.includeWsl : void 0;
      const forceRefresh = args.forceRefresh === true;
      const envState = await deps.envProbes.refresh({ forceRefresh, includeWsl });
      const reply = {
        ok: true,
        agents: envState.agents,
        wsl: envState.wsl,
        pwsh: envState.pwsh,
        probedAt: Date.now()
      };
      return reply;
    }
  }, regOpts));
  disposers.push(actions.define({
    name: "autoDispatch.evaluate",
    auth: "owner",
    bindings: { rpc: "evaluateAutoDispatch" },
    handler(raw) {
      const args = asPayloadRecord(raw);
      const prompt = capText(args.prompt, 16384);
      if (prompt === void 0) {
        throw SwarmActionError.badRequest("prompt 必须为非空字符串");
      }
      const modeArg = args.mode;
      if (modeArg !== void 0 && modeArg !== "off" && modeArg !== "suggest" && modeArg !== "auto") {
        throw SwarmActionError.badRequest("mode 必须为 'off'、'suggest' 或 'auto'");
      }
      const thresholdArg = args.threshold;
      if (thresholdArg !== void 0 && (typeof thresholdArg !== "number" || !Number.isFinite(thresholdArg) || thresholdArg < 0 || thresholdArg > 100)) {
        throw SwarmActionError.badRequest("threshold 必须为 0–100 的有效数字");
      }
      const sessionIdOpt = parseSessionIdOpt(args.sessionId) ?? void 0;
      const resolvedSession = sessionIdOpt !== void 0 ? deps.resolveSession(sessionIdOpt).session : void 0;
      let safeCwdArg;
      if (args.cwd !== void 0) {
        if (typeof args.cwd !== "string" || args.cwd.includes("\0")) {
          throw SwarmActionError.badRequest("cwd 必须为不含 NUL 字节的有效路径字符串");
        }
        const trimmedCwd = args.cwd.trim();
        if (trimmedCwd.length > 1024) {
          throw SwarmActionError.badRequest("cwd 长度超出限制（<=1024）");
        }
        if (trimmedCwd.startsWith("\\\\") || trimmedCwd.startsWith("//")) {
          throw SwarmActionError.badRequest("cwd 禁止使用 UNC 网络路径");
        }
        if (trimmedCwd.length > 0) {
          safeCwdArg = trimmedCwd;
        }
      }
      const cwd = resolvedSession?.header.cwd ?? safeCwdArg;
      const force = args.force === true;
      const fromHandoff = args.fromHandoff === true;
      const effectiveMode = modeArg ?? deps.autoDispatch.getEffectiveConfig().mode;
      const decision = deps.autoDispatch.evaluate({
        prompt,
        ...sessionIdOpt !== void 0 ? { sessionId: sessionIdOpt } : {},
        ...cwd !== void 0 ? { cwd } : {},
        ...modeArg !== void 0 ? { modeOverride: modeArg } : {},
        ...thresholdArg !== void 0 ? { thresholdOverride: Math.round(thresholdArg) } : {},
        force,
        fromHandoff,
        source: "rpc"
      });
      const reply = { ok: true, mode: effectiveMode, decision };
      return reply;
    }
  }, regOpts));
  disposers.push(actions.define({
    name: "autoDispatch.setMode",
    auth: "owner",
    bindings: { rpc: "setAutoDispatchMode" },
    async handler(raw) {
      const args = asPayloadRecord(raw);
      const modeArg = args.mode;
      if (modeArg !== "off" && modeArg !== "suggest" && modeArg !== "auto") {
        throw SwarmActionError.badRequest("mode 必须为 'off'、'suggest' 或 'auto'");
      }
      if (args.threshold !== void 0 && (typeof args.threshold !== "number" || !Number.isFinite(args.threshold) || args.threshold < 0 || args.threshold > 100)) {
        throw SwarmActionError.badRequest("threshold 必须为 0–100 的有效数字");
      }
      if (args.escalationEnabled !== void 0 && typeof args.escalationEnabled !== "boolean") {
        throw SwarmActionError.badRequest("escalationEnabled 必须为布尔值");
      }
      if (args.escalationContextTokens !== void 0 && (typeof args.escalationContextTokens !== "number" || !Number.isFinite(args.escalationContextTokens) || args.escalationContextTokens < 0)) {
        throw SwarmActionError.badRequest("escalationContextTokens 必须为非负整数");
      }
      if (args.escalationTestFailures !== void 0 && (typeof args.escalationTestFailures !== "number" || !Number.isFinite(args.escalationTestFailures) || args.escalationTestFailures < 1)) {
        throw SwarmActionError.badRequest("escalationTestFailures 必须为 >= 1 的整数");
      }
      const autoDispatch = deps.autoDispatch.updateRuntimeConfig({
        mode: modeArg,
        ...typeof args.threshold === "number" ? { threshold: args.threshold } : {},
        ...typeof args.escalationEnabled === "boolean" ? { escalationEnabled: args.escalationEnabled } : {},
        ...typeof args.escalationContextTokens === "number" ? { escalationContextTokens: args.escalationContextTokens } : {},
        ...typeof args.escalationTestFailures === "number" ? { escalationTestFailures: args.escalationTestFailures } : {}
      });
      let persisted = false;
      let warning;
      if (args.persist !== false) {
        const editor = deps.ctx.get("configEditor");
        if (editor !== void 0) {
          try {
            const entry = editor.entries().find(
              (e) => e.options.id === "dsh-swarm" || e.options.name === "dsh-swarm"
            );
            if (entry !== void 0) {
              await editor.edit(entry, (current) => ({
                ...current,
                autoDispatchMode: autoDispatch.mode,
                autoDispatchThreshold: autoDispatch.threshold,
                autoEscalationEnabled: autoDispatch.escalationEnabled,
                autoEscalationContextTokens: autoDispatch.escalationContextTokens,
                autoEscalationTestFailures: autoDispatch.escalationTestFailures
              }));
              persisted = true;
            } else {
              warning = "未在当前 profile 中找到 dsh-swarm 配置项，已仅在运行时生效。";
            }
          } catch (err) {
            warning = `配置持久化失败（已在运行时生效）：${err instanceof Error ? err.message : String(err)}`;
          }
        } else {
          warning = "当前环境未挂载 configEditor，已仅在运行时生效。";
        }
      }
      const reply = {
        ok: true,
        autoDispatch,
        persisted,
        ...warning !== void 0 ? { warning } : {}
      };
      return reply;
    }
  }, regOpts));
  return disposers;
}

// src/adapter/actions-worktree.ts
function registerWorktreeActions(actions, deps) {
  const disposers = [];
  const regOpts = { scope: deps.scope };
  disposers.push(actions.define({
    name: "worktree.previewLand",
    auth: "owner",
    bindings: { rpc: "previewLand" },
    async handler(raw) {
      const args = asPayloadRecord(raw);
      const sessionId = requireSessionId(args.sessionId);
      const workerName = requireWorkerName(args.workerName);
      const { session } = requireRootSession(deps, sessionId, "previewLand");
      const st = deps.store.getState(session);
      const member = st?.members.find((m) => m.name === workerName);
      if (st === null || member === void 0) {
        throw SwarmActionError.notFound(`未找到成员 ${workerName}`);
      }
      const preview = await deps.worktrees.previewLand(
        session.header.cwd ?? process.cwd(),
        member.name,
        member.workspacePath,
        member.baseSha,
        { ownedPaths: member.ownedPaths }
      );
      const errorText = preview.conflict ?? (preview.ok ? void 0 : preview.summary);
      const reply = {
        ok: preview.ok,
        workerName: preview.workerName,
        ...preview.baseSha !== void 0 ? { baseSha: preview.baseSha } : {},
        stat: preview.stat,
        diff: preview.diff,
        files: preview.fileEntries,
        truncated: preview.truncated,
        ...errorText !== void 0 ? { error: errorText } : {}
      };
      return reply;
    }
  }, regOpts));
  disposers.push(actions.define({
    name: "worktree.getFileDiff",
    auth: "owner",
    bindings: { rpc: "getFileDiff" },
    async handler(raw) {
      const args = asPayloadRecord(raw);
      const sessionId = requireSessionId(args.sessionId);
      const workerName = requireWorkerName(args.workerName);
      const filePath = capText(args.filePath, 1024);
      if (filePath === void 0) {
        throw SwarmActionError.badRequest("workerName 与 filePath 均须为非空字符串");
      }
      const { session } = requireRootSession(deps, sessionId, "getFileDiff");
      const st = deps.store.getState(session);
      const member = st?.members.find((m) => m.name === workerName);
      if (st === null || member === void 0) {
        throw SwarmActionError.notFound(`未找到成员 ${workerName}`);
      }
      return await deps.worktrees.getFileDiff(
        session.header.cwd ?? process.cwd(),
        member.name,
        member.workspacePath,
        filePath,
        member.baseSha
      );
    }
  }, regOpts));
  disposers.push(actions.define({
    name: "worktree.land",
    auth: "owner",
    bindings: { rpc: ["landWorker", "landMember"] },
    async handler(raw) {
      const args = asPayloadRecord(raw);
      const sessionId = requireSessionId(args.sessionId);
      const workerName = requireWorkerName(args.workerName);
      const includeFiles = parseStringArrayOpt(args.includeFiles, "includeFiles");
      const skipVerify = args.skipVerify === true;
      const liveAgent = requireLiveRootAgent(deps, sessionId, "landMember");
      const st = deps.store.getState(liveAgent.session);
      const member = st?.members.find((m) => m.name === workerName);
      if (st === null || member === void 0) {
        throw SwarmActionError.notFound(`未找到成员 ${workerName}`);
      }
      return await deps.lifecycle.landMemberUnified({
        rootAgent: liveAgent,
        member,
        includeFiles,
        skipVerify,
        author: "human",
        authorRole: "human"
      });
    }
  }, regOpts));
  disposers.push(actions.define({
    name: "worktree.rollbackLand",
    auth: "owner",
    bindings: { rpc: "rollbackLand" },
    async handler(raw) {
      const args = asPayloadRecord(raw);
      const sessionId = requireSessionId(args.sessionId);
      const landId = capText(args.landId, 64);
      if (landId === void 0 || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(landId)) {
        throw SwarmActionError.badRequest("landId 格式非法");
      }
      const { session } = requireRootSession(deps, sessionId, "rollbackLand");
      return await deps.lifecycle.unlandByIdUnified(session, landId, "human");
    }
  }, regOpts));
  disposers.push(actions.define({
    name: "member.boost",
    auth: "owner",
    bindings: { rpc: "boostWorker" },
    async handler(raw) {
      const args = asPayloadRecord(raw);
      const sessionId = requireSessionId(args.sessionId);
      const workerName = requireWorkerName(args.workerName);
      const liveAgent = requireLiveRootAgent(deps, sessionId, "boostWorker");
      const p = args;
      return await deps.sessions.switchWorkerModel(liveAgent, workerName, {
        tier: "boost",
        model: typeof p.model === "string" ? p.model : void 0,
        provider: typeof p.provider === "string" ? p.provider : void 0,
        reasoningEffort: typeof p.reasoningEffort === "string" ? p.reasoningEffort : void 0
      });
    }
  }, regOpts));
  disposers.push(actions.define({
    name: "member.kill",
    auth: "owner",
    bindings: { rpc: ["killWorker", "killMember"] },
    async handler(raw) {
      const args = asPayloadRecord(raw);
      const sessionId = requireSessionId(args.sessionId);
      const workerName = requireWorkerName(args.workerName);
      if (workerName === "coordinator") {
        throw SwarmActionError.badRequest("禁止终止协调者");
      }
      const liveAgent = requireLiveRootAgent(deps, sessionId, "killMember");
      const st = deps.store.getState(liveAgent.session);
      const member = st?.members.find((m) => m.name === workerName);
      if (member === void 0) {
        throw SwarmActionError.notFound(`未找到成员 ${workerName}`);
      }
      const rootCwd = liveAgent.session.header.cwd ?? process.cwd();
      const discardUnlanded = args.discardUnlanded === true;
      if (member.workspaceMode === "tree" && member.workspacePath && !discardUnlanded) {
        const unlanded = await deps.worktrees.hasUnlandedChanges(
          rootCwd,
          member.name,
          member.workspacePath,
          member.baseSha
        );
        if (unlanded.hasChanges) {
          throw SwarmActionError.unlandedChanges(
            `成员 "${member.name}" 的工作树仍有未合入变更 (${unlanded.files.slice(0, 5).join(", ")})；请先预览合入，或确认放弃后传入 discardUnlanded: true。`,
            { unlandedFiles: unlanded.files }
          );
        }
      }
      const killed = await deps.sessions.killWorker(liveAgent, workerName, capText(args.reason, 4096));
      if (member.workspaceMode === "tree" && member.workspacePath) {
        await deps.worktrees.removeTree(rootCwd, member.workspacePath, member.name);
      }
      deps.telemetry.clearWorkerActivity(liveAgent.id, workerName);
      return { killed: killed.name, state: deps.store.getState(liveAgent.session) };
    }
  }, regOpts));
  disposers.push(actions.define({
    name: "member.steer",
    auth: "owner",
    bindings: { rpc: "steerWorker" },
    async handler(raw) {
      const args = asPayloadRecord(raw);
      const sessionId = requireSessionId(args.sessionId);
      const workerName = requireWorkerName(args.workerName);
      const message = capText(args.message, 16384);
      if (message === void 0) {
        throw SwarmActionError.badRequest("workerName 与 message 均须为非空字符串");
      }
      const liveAgent = requireLiveRootAgent(deps, sessionId, "steerWorker");
      return await deps.board.steerWorker(liveAgent.id, workerName, message, capText(args.channel, 64));
    }
  }, regOpts));
  disposers.push(actions.define({
    name: "member.rejectAndRetry",
    auth: "owner",
    bindings: { rpc: "rejectAndRetryWorker" },
    async handler(raw) {
      const args = asPayloadRecord(raw);
      const sessionId = requireSessionId(args.sessionId);
      const workerName = requireWorkerName(args.workerName);
      const liveAgent = requireLiveRootAgent(deps, sessionId, "rejectAndRetryWorker");
      const reason = capText(args.reason, 8192) ?? "验收未通过，请按反馈修正后重新提交验证。";
      return await deps.board.rejectAndRetryWorker(liveAgent.id, workerName, reason, {
        taskId: capText(args.taskId, 64),
        forceBoost: args.forceBoost === true
      });
    }
  }, regOpts));
  return disposers;
}

// src/adapter/http-adapter.ts
import { existsSync as existsSync16, lstatSync as lstatSync8, realpathSync as realpathSync2, statSync as statSync5 } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname as extname2, isAbsolute as isAbsolute4, resolve as resolve13 } from "node:path";
var ARTIFACT_MIME = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml"
};
var MAX_ARTIFACT_BYTES = 20 * 1024 * 1024;
function sendError(res, status, message) {
  if (res.headersSent) return;
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  });
  res.end(JSON.stringify({ error: message }));
}
function normalizePathCmp(p) {
  let s = p.replace(/^\\\\\?\\/, "").replace(/\\/g, "/").replace(/\/+$/, "");
  if (process.platform === "linux") {
    s = s.replace(/^\/mnt\/([A-Z])(\/|$)/, (_m, d, tail) => `/mnt/${d.toLowerCase()}${tail}`);
  }
  return process.platform === "win32" ? s.toLowerCase() : s;
}
function isInsideDir(filePath, rootDir) {
  const f = normalizePathCmp(filePath);
  const r = normalizePathCmp(rootDir);
  return f === r || f.startsWith(`${r}/`);
}
function isUnsafeRawPath(raw) {
  if (raw.includes("\0")) return true;
  const stripped = raw.replace(/^(?:\\\\\?\\|\/\/\?\/)(?=[A-Za-z]:[\\/])/, "");
  if (stripped.startsWith("\\\\") || stripped.startsWith("//")) return true;
  if (stripped.replace(/\\/g, "/").split("/").includes("..")) return true;
  const afterDrive = /^[A-Za-z]:/.test(stripped) ? stripped.slice(2) : stripped;
  return afterDrive.includes(":");
}
function normalizeWslDrivePath(raw) {
  if (process.platform !== "linux") return raw;
  const m = /^([A-Za-z]):[\\/](.*)$/.exec(raw);
  if (m === null) return raw;
  return `/mnt/${m[1].toLowerCase()}/${m[2].replace(/\\/g, "/")}`;
}
function isForbiddenInternalPath(normPath) {
  return normPath.includes("/.git/") || normPath.endsWith("/.git") || normPath.includes("/.dsh-swarm/.wt-untracked-") || normPath.includes("/.dsh-swarm/.wt-base-") || normPath.includes("/.dsh-swarm/rollbacks/");
}
function registerSwarmHttpRoutes(ctx, deps) {
  const scope = ctx.inject(["webServer"], (webCtx) => {
    const webServer = webCtx.webServer;
    if (typeof webServer?.register !== "function") return;
    webCtx.effect(
      () => registerTelemetrySseRoute(webServer, deps),
      "dsh-swarm: /api/dsh-swarm/events SSE route"
    );
    webCtx.effect(() => webServer.register({
      kind: "exact",
      path: ARTIFACT_ROUTE,
      auth: "required",
      async handler(req, res, peer) {
        try {
          if (peer?.principal?.kind !== "owner") {
            sendError(res, 403, "FORBIDDEN");
            return;
          }
          if (req.method !== "GET" && req.method !== "HEAD") {
            res.writeHead(405, { allow: "GET, HEAD", "x-content-type-options": "nosniff" });
            res.end();
            return;
          }
          const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
          const sessionIdStr = reqUrl.searchParams.get("sessionId") ?? "";
          const rawPath = reqUrl.searchParams.get("path") ?? "";
          if (!sessionIdStr || !rawPath || sessionIdStr.length > 256) {
            sendError(res, 400, "Missing or invalid sessionId or path");
            return;
          }
          const { session } = deps.resolveSession(sessionIdStr);
          const rootCwd = session?.header.cwd;
          if (session === void 0 || !rootCwd) {
            sendError(res, 404, "Session or workspace not found");
            return;
          }
          const trimmedRaw = rawPath.trim();
          if (!trimmedRaw || isUnsafeRawPath(trimmedRaw)) {
            sendError(res, 403, "Artifact path escapes session workspace jail");
            return;
          }
          if (process.platform !== "win32" && trimmedRaw.includes("\\") && !/^[A-Za-z]:\\/.test(trimmedRaw)) {
            sendError(res, 403, "Artifact path contains disallowed backslash characters");
            return;
          }
          const cleanRaw = normalizeWslDrivePath(trimmedRaw);
          const rawExt = extname2(cleanRaw).toLowerCase();
          if (!Object.hasOwn(ARTIFACT_MIME, rawExt)) {
            sendError(res, 403, "Artifact extension is not allowed");
            return;
          }
          const managedRoots = resolveManagedWorktreeRoots(rootCwd);
          const candidateRoots = [managedRoots.rootCwd];
          if (managedRoots.nativeWtRoot !== null) candidateRoots.push(managedRoots.nativeWtRoot);
          const candidatePath = isAbsolute4(cleanRaw) ? resolve13(cleanRaw) : resolve13(managedRoots.rootCwd, cleanRaw);
          if (!candidateRoots.some((r) => isInsideDir(candidatePath, r))) {
            sendError(res, 403, "Artifact path escapes session workspace jail");
            return;
          }
          if (isForbiddenInternalPath(normalizePathCmp(candidatePath))) {
            sendError(res, 403, "Access to internal git/manifest files is forbidden");
            return;
          }
          if (!existsSync16(candidatePath)) {
            sendError(res, 404, "Artifact not found");
            return;
          }
          const canonicalRoots = [];
          for (const root of candidateRoots) {
            try {
              if (existsSync16(root)) canonicalRoots.push(realpathSync2.native(root));
            } catch {
            }
          }
          let realFile;
          try {
            void lstatSync8(candidatePath);
            realFile = realpathSync2.native(candidatePath);
            const st = statSync5(realFile);
            if (!st.isFile()) {
              sendError(res, 404, "Artifact is not a regular file");
              return;
            }
            if (st.size > MAX_ARTIFACT_BYTES) {
              sendError(res, 413, "Artifact exceeds 20 MiB limit");
              return;
            }
          } catch {
            sendError(res, 404, "Artifact unreadable");
            return;
          }
          const realExt = extname2(realFile).toLowerCase();
          if (!Object.hasOwn(ARTIFACT_MIME, realExt)) {
            sendError(res, 403, "Resolved artifact extension is not allowed");
            return;
          }
          const mime = ARTIFACT_MIME[realExt];
          if (isForbiddenInternalPath(normalizePathCmp(realFile))) {
            sendError(res, 403, "Access to internal git/manifest files is forbidden");
            return;
          }
          if (!canonicalRoots.some((r) => isInsideDir(realFile, r))) {
            sendError(res, 403, "Artifact path escapes session workspace jail");
            return;
          }
          const buf = await readFile(realFile);
          const headers = {
            "content-type": mime,
            "content-length": String(buf.byteLength),
            "cache-control": "no-store",
            "x-content-type-options": "nosniff"
          };
          if (realExt === ".svg") {
            headers["content-security-policy"] = "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; sandbox";
          }
          res.writeHead(200, headers);
          res.end(req.method === "HEAD" ? void 0 : buf);
        } catch {
          sendError(res, 400, "Bad artifact request");
        }
      }
    }), "dsh-swarm: /api/dsh-swarm/artifact route");
  });
  return () => {
    void scope.dispose();
  };
}

// src/adapter/lifecycle-hooks.ts
import { randomUUID as randomUUID4 } from "node:crypto";
import { existsSync as existsSync17 } from "node:fs";
import { join as join20, resolve as resolve14 } from "node:path";
import { brandString as brandString10 } from "@deepseek-ai/dsh-brand";

// src/adapter/tool-adapter.ts
import { defineTool } from "@deepseek-ai/dsh-tools";
var SHARED_SWARM_PARAM_PROPS = {
  name: { type: "string", description: "Member name" },
  role: { type: "string", enum: ["worker", "verifier", "critic"], description: "Member role" },
  brief: { type: "string", description: "Task brief" },
  workspace: { type: "string", enum: ["tree", "inherit"], description: "tree or inherit" },
  ownedPaths: { type: "array", items: { type: "string" }, description: "Owned paths" },
  fork: { type: "string", description: "Fork source" },
  tier: { type: "string", enum: ["default", "boost"], description: "Model tier" },
  model: { type: "string", description: "Model id or provider/model" },
  agent: { type: "string", description: "Runner id (e.g. dsh, claude, codex, wsl:claude)" },
  n: { type: "integer", description: "Replica count" },
  tasks: { type: "array", items: { type: "string" }, description: "Shard targets" },
  reason: { type: "string", description: "Kill reason" },
  force: { type: "boolean", description: "Force kill unlanded WIP" }
};
function registerSwarmTools(targetCtx, rootAgent, callerName, callerRole, deps) {
  const lowerCaller = callerName.toLowerCase();
  const isCoordinator = callerRole === "coordinator";
  const executeSwarm = async (args, exec) => executeSwarmToolAction({
    targetCtx,
    rootAgent,
    lowerCaller,
    callerRole,
    isCoordinator,
    deps,
    args,
    exec
  });
  const disposeSwarm = isCoordinator ? targetCtx.tools.register(defineTool({
    name: "swarm",
    host: "independent",
    description: SWARM_TOOL_DESCRIPTIONS.swarm,
    parameters: {
      action: {
        type: "string",
        required: true,
        enum: ["status", "models", "title", "plan", "add", "land", "model", "kill"],
        description: "Action"
      },
      title: { type: "string", description: "Handoff title" },
      planItems: {
        type: "array",
        description: "Plan tasks (upsert by id)",
        items: {
          type: "object",
          additionalProperties: true,
          properties: {
            id: { type: "string", required: true },
            title: { type: "string", required: true },
            owner: { type: "string" },
            blockedBy: { type: "array", items: { type: "string" } },
            ownedPaths: { type: "array", items: { type: "string" } },
            acceptance: { type: "string" },
            status: { type: "string", enum: ["pending", "in_progress", "verifying", "done", "blocked"] },
            attempts: { type: "integer" },
            boosted: { type: "boolean" }
          }
        }
      },
      ...SHARED_SWARM_PARAM_PROPS
    },
    output: {
      schema: { type: "json" },
      render: (_args, value) => [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }]
    },
    isConcurrencySafe: (args) => args.action === "status" || args.action === "models",
    execute: executeSwarm
  })) : targetCtx.tools.register(defineTool({
    name: "swarm",
    host: "independent",
    description: SWARM_TOOL_DESCRIPTIONS.workerSwarm,
    parameters: {
      action: {
        type: "string",
        required: true,
        enum: ["status", "models", "add", "land", "model", "kill"],
        description: "Action"
      },
      ...SHARED_SWARM_PARAM_PROPS
    },
    output: {
      schema: { type: "json" },
      render: (_args, value) => [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }]
    },
    isConcurrencySafe: (args) => args.action === "status" || args.action === "models",
    execute: executeSwarm
  }));
  const disposePost = targetCtx.tools.register(defineTool({
    name: "post_message",
    host: "independent",
    description: SWARM_TOOL_DESCRIPTIONS.post_message,
    parameters: {
      text: { type: "string", required: true, description: "Message text" },
      tag: {
        type: "string",
        enum: ["note", "done", "checkpoint", "blocked", "stall", "claim", "decision"],
        description: "Optional tag"
      },
      meta: { type: "object", additionalProperties: true, description: "Optional metadata" }
    },
    output: {
      schema: {
        type: "object",
        additionalProperties: true,
        properties: {
          seq: { type: "integer" },
          tag: { type: "string" },
          woke: { type: "array", items: { type: "string" } },
          blockedClose: { type: "boolean" },
          warning: { type: "string" },
          architectureLessons: { type: "string" }
        }
      },
      render: (_args, value) => {
        if (value.blockedClose === true && typeof value.warning === "string") {
          return [{ type: "text", text: `⚠️ 收尾被拦截（#${String(value.seq)}）：${value.warning}` }];
        }
        const wokeText = Array.isArray(value.woke) && value.woke.length > 0 ? `，已唤醒：${value.woke.map((w) => `@${String(w)}`).join(", ")}` : "";
        const lessonsText = typeof value.architectureLessons === "string" && value.architectureLessons.length > 0 ? `

${value.architectureLessons}` : "";
        return [{
          type: "text",
          text: `已发布到公共板 #${String(value.seq)} [${String(value.tag)}]${wokeText}${lessonsText}`
        }];
      }
    },
    isConcurrencySafe: () => false,
    async execute(args) {
      const res = await deps.board.postMessage(rootAgent, {
        author: lowerCaller,
        authorRole: callerRole,
        text: args.text,
        tag: args.tag,
        channel: DEFAULT_CHANNEL,
        meta: args.meta
      });
      if (res.blockedClose === true) {
        return {
          seq: res.record.seq,
          tag: res.record.tag,
          woke: res.woke,
          blockedClose: true,
          ...res.unlandedMembers !== void 0 ? { unlandedMembers: [...res.unlandedMembers] } : {},
          ...res.warning !== void 0 ? { warning: res.warning } : {}
        };
      }
      let architectureLessons;
      if (isCoordinator && res.record.tag === "done" && res.record.mentions.length === 0) {
        const latest = deps.store.getState(rootAgent.session);
        if (latest !== null) {
          const allPosts = await deps.store.readAllBoardPosts(rootAgent.session, latest.handoffId);
          architectureLessons = compileArchitectureLessonsSection(latest, allPosts);
        }
      }
      return {
        seq: res.record.seq,
        tag: res.record.tag,
        woke: res.woke,
        ...architectureLessons !== void 0 ? { architectureLessons } : {}
      };
    }
  }));
  const disposeRead = targetCtx.tools.register(defineTool({
    name: "read_board",
    host: "independent",
    description: SWARM_TOOL_DESCRIPTIONS.read_board,
    parameters: {
      since: { type: "integer", description: "After seq" },
      limit: { type: "integer", description: "Max posts" },
      seqs: { type: "array", items: { type: "integer" }, description: "Exact seqs" },
      status: { type: "boolean", description: "Roster summary" }
    },
    output: {
      schema: { type: "json" },
      render: (_args, value) => [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }]
    },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const state = deps.store.getState(rootAgent.session);
      if (state === null) {
        throw new Error("dsh-swarm: 当前会话没有活跃的 /handoff 协作");
      }
      if (args.status === true) {
        return {
          headSeq: state.boardHeadSeq,
          status: state.status,
          summary: formatRosterText(state.members, state.plan, state.boardHeadSeq)
        };
      }
      const all = await deps.store.readAllBoardPosts(rootAgent.session, state.handoffId);
      const cap = Math.max(1, Math.min(args.limit ?? 20, 100));
      const effectiveSince = typeof args.since === "number" && Number.isFinite(args.since) ? Math.max(0, Math.trunc(args.since)) : null;
      let posts = all;
      let hasMore = false;
      const isTargetedSeqs = Array.isArray(args.seqs) && args.seqs.length > 0;
      if (isTargetedSeqs) {
        const wanted = new Set(args.seqs);
        posts = all.filter((p) => wanted.has(p.seq));
      } else if (effectiveSince !== null) {
        const matching = all.filter((p) => p.seq > effectiveSince);
        hasMore = matching.length > cap;
        posts = matching.slice(0, cap);
      } else {
        hasMore = all.length > cap;
        posts = all.slice(-cap);
      }
      if (exec.agent !== void 0 && !isTargetedSeqs) {
        if (posts.length > 0) {
          deps.board.recordDeliveredSeq(exec.agent.id, posts[posts.length - 1].seq);
        } else if (effectiveSince !== null && effectiveSince > 0) {
          const prevCursor = typeof deps.board.getDeliveredCursor === "function" ? deps.board.getDeliveredCursor(exec.agent.id) : 0;
          const targetSeq = Math.min(effectiveSince, state.boardHeadSeq);
          if (targetSeq > prevCursor) {
            const hasSkippedUnreadMention = all.some(
              (p) => p.seq > prevCursor && p.seq <= targetSeq && p.author !== lowerCaller && (p.mentions.includes(lowerCaller) || p.mentions.includes("all"))
            );
            if (!hasSkippedUnreadMention) {
              deps.board.recordDeliveredSeq(exec.agent.id, targetSeq);
            }
          }
        }
      }
      const mappedPosts = posts.map((p) => ({
        seq: p.seq,
        author: p.author,
        tag: p.tag,
        text: p.text,
        mentions: p.mentions,
        screenshots: p.screenshots
      }));
      const nextSince = isTargetedSeqs ? state.boardHeadSeq : hasMore && posts.length > 0 ? posts[posts.length - 1].seq : state.boardHeadSeq;
      return {
        head: state.boardHeadSeq,
        headSeq: state.boardHeadSeq,
        since: effectiveSince,
        nextSince,
        count: mappedPosts.length,
        hasMore,
        posts: mappedPosts
      };
    }
  }));
  const disposeWait = targetCtx.tools.register(defineTool({
    name: "swarm_wait",
    host: "independent",
    description: SWARM_TOOL_DESCRIPTIONS.swarm_wait,
    parameters: {
      since: { type: "integer", description: "Last seen seq" },
      mentions_only: { type: "boolean", description: "Wake on @mentions only" }
    },
    output: {
      schema: {
        type: "object",
        additionalProperties: true,
        properties: {
          wokeImmediately: { type: "boolean" },
          headSeq: { type: "integer" },
          posts: { type: "array" }
        }
      },
      render: (args, value) => {
        if (!value.wokeImmediately) {
          const sinceLabel = args.since !== void 0 ? `since=#${String(args.since)}` : "auto-cursor";
          return [{ type: "text", text: `DONE: 已进入零成本休眠等待（${sinceLabel}），有新消息时将自动唤醒。` }];
        }
        return [{
          type: "text",
          text: `发现未读新消息（当前 head=#${String(value.headSeq)}），未进入休眠：
${JSON.stringify(value.posts, null, 2)}`
        }];
      }
    },
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      if (exec.agent === void 0) {
        throw new Error("dsh-swarm: swarm_wait 需要活跃的 Agent 上下文");
      }
      const res = await deps.board.swarmWait(
        rootAgent,
        exec.agent,
        lowerCaller,
        args.since,
        args.mentions_only ?? true,
        exec
      );
      return {
        wokeImmediately: res.wokeImmediately,
        headSeq: res.headSeq,
        posts: res.posts.map((p) => ({
          seq: p.seq,
          author: p.author,
          tag: p.tag,
          text: p.text
        }))
      };
    }
  }));
  return () => {
    disposeWait();
    disposeRead();
    disposePost();
    disposeSwarm();
  };
}

// src/adapter/worker-hooks.ts
function createWorkerHooksBridge(deps) {
  const {
    ctx,
    getConfig,
    store,
    board,
    worktrees,
    promptSvc,
    telemetry,
    sessions,
    envProbes,
    workerErrorThrottle
  } = deps;
  return {
    setupWorker: async (workerCtx, _workerAgent, info) => {
      const disposeTools = registerSwarmTools(
        workerCtx,
        info.rootAgent,
        info.member.name,
        info.member.role,
        {
          store,
          sessions,
          worktrees,
          board,
          getConfig,
          telemetry,
          getAvailableAgents: () => envProbes.getCachedAgents(),
          ensureWslStatus: () => envProbes.waitForInitialWslProbe()
        }
      );
      const disposePrompt = promptSvc.installWorker({
        sessionId: info.rootAgent.id,
        workerCtx,
        descriptor: {
          name: info.member.name,
          role: info.member.role,
          workspaceMode: info.member.workspaceMode,
          workspacePath: info.member.workspacePath,
          ownedPaths: info.member.ownedPaths,
          tier: info.member.tier,
          contextMode: info.member.contextMode,
          baseSha: info.member.baseSha
        }
      });
      const disposeGuard = info.member.workspaceMode === "inherit" && info.member.role === "worker" ? installOwnedPathsGuard(workerCtx, info.member.workspacePath, info.member.ownedPaths ?? []) : () => {
      };
      const disposeStopGate = board.installStopGate(workerCtx, info.rootAgent, info.member.name);
      workerCtx.effect(() => () => {
        disposeStopGate();
        disposeGuard();
        disposePrompt();
        disposeTools();
      });
    },
    onWorkerIdle: (rootSessionId, memberName, agent) => {
      board.handleWorkerIdle(rootSessionId, memberName, agent);
    },
    onWorkerError: (rootSessionId, memberName, error) => {
      const rootAgent = ctx.agents.get(rootSessionId);
      if (rootAgent === void 0) return;
      const st = store.getState(rootAgent.session);
      if (st === null || st.status !== "active") return;
      const throttleKey = `${rootSessionId}::${memberName.toLowerCase()}`;
      const now = Date.now();
      const prevAt = workerErrorThrottle.get(throttleKey) ?? 0;
      if (now - prevAt < 2e3) return;
      workerErrorThrottle.set(throttleKey, now);
      const errText = (error instanceof Error ? error.message : String(error)).slice(0, 500);
      queueMicrotask(() => {
        if (!store.isReady()) return;
        const latest = store.getState(rootAgent.session);
        if (latest === null || latest.status !== "active") return;
        void board.postMessage(rootAgent, {
          author: "watchdog",
          authorRole: "system",
          tag: "blocked",
          text: `[blocked] @coordinator 成员 @${memberName} 发生运行错误：${errText}`
        }).catch(() => {
        });
      });
    },
    onInitialBriefDelivered: (workerSessionId, seq) => {
      board.recordDeliveredSeq(workerSessionId, seq);
    },
    onBudgetAlert: (rootAgent, kind, budgetPct) => {
      if (!store.isReady()) return;
      const st = store.getState(rootAgent.session);
      if (st === null || st.status !== "active") return;
      if (kind === "exceeded") {
        void board.tickWatchdog().catch(() => {
        });
      } else if (kind === "warn") {
        const pctLabel = Math.round(budgetPct * 100);
        void board.postMessage(rootAgent, {
          author: "watchdog",
          authorRole: "system",
          tag: "checkpoint",
          text: `[checkpoint] @coordinator 协作预算消耗已达 ${pctLabel}%，请尽快收敛验证并合入结果。`
        }).catch(() => {
        });
      }
    },
    onExternalTurnComplete: async (rootAgent, memberName, result) => {
      telemetry.recordTurnIdle(rootAgent.id, memberName);
      if (!store.isReady()) return;
      const st = store.getState(rootAgent.session);
      if (st === null || st.status !== "active") return;
      const member = st.members.find((m) => m.name === memberName.toLowerCase());
      if (member === void 0) return;
      const fileNote = result.changedFiles.length > 0 ? `
变更文件：${result.changedFiles.slice(0, 12).join(", ")}${result.changedFiles.length > 12 ? ` 等 ${result.changedFiles.length} 个` : ""}` : "";
      const body = result.ok ? `@coordinator [done] (${member.agentRuntime ?? "cli"}) ${result.summaryText || "外部执行体已完成本轮任务。"}${fileNote}` : `@coordinator [blocked] (${member.agentRuntime ?? "cli"}) ${result.error ?? "外部执行体执行失败"}${fileNote}`;
      await board.postMessage(rootAgent, {
        author: member.name,
        authorRole: member.role,
        tag: result.ok ? "done" : "blocked",
        text: body.slice(0, 3500),
        meta: {
          kind: "external-turn",
          agentRuntime: member.agentRuntime ?? "cli",
          ...result.changedFiles.length > 0 ? { changedFiles: result.changedFiles } : {}
        }
      }).catch(() => {
      });
    }
  };
}

// src/adapter/lifecycle-hooks.ts
function installLifecycleHooks(deps) {
  const {
    kctx,
    ctx,
    getConfig,
    store,
    board,
    worktrees,
    shadowVerify,
    promptSvc,
    router,
    telemetry,
    humanLoop,
    sessions,
    envProbes
  } = deps;
  const rootScopes = /* @__PURE__ */ new Map();
  const coordPromptRefreshers = /* @__PURE__ */ new Map();
  const lifecycleLocks = /* @__PURE__ */ new Map();
  const workerErrorThrottle = /* @__PURE__ */ new Map();
  const pendingHeadlessKickoffs = /* @__PURE__ */ new Map();
  const bgRepoOps = /* @__PURE__ */ new Set();
  const trackBgOp = (p) => {
    const wrapped = p.finally(() => {
      bgRepoOps.delete(wrapped);
    });
    bgRepoOps.add(wrapped);
    return wrapped;
  };
  const withLifecycleLock = async (rootSessionId, fn) => {
    const prev = lifecycleLocks.get(rootSessionId) ?? Promise.resolve();
    let release;
    const gate = new Promise((r) => {
      release = r;
    });
    const chain = prev.then(() => gate, () => gate);
    lifecycleLocks.set(rootSessionId, chain);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (lifecycleLocks.get(rootSessionId) === chain) {
        lifecycleLocks.delete(rootSessionId);
      }
    }
  };
  const collectActiveWorktreePaths = (rootCwd) => {
    const active = /* @__PURE__ */ new Set();
    const cmp = (p) => {
      const r = resolve14(p);
      return process.platform === "win32" ? r.toLowerCase() : r;
    };
    const normRoot = cmp(rootCwd);
    for (const agent of ctx.agents.list()) {
      if (agent.session.header.origin !== void 0) continue;
      const aCwd = agent.session.header.cwd;
      if (!aCwd || cmp(aCwd) !== normRoot) continue;
      const st = store.getState(agent.session);
      if (st === null || st.status !== "active" && st.status !== "paused") continue;
      for (const m of st.members) {
        if (m.role !== "coordinator" && m.workspaceMode === "tree" && m.state !== "killed" && m.workspacePath) {
          active.add(m.workspacePath);
        }
      }
    }
    return active;
  };
  const prepareWslProbe = async (rootAgent) => {
    if (isDefaultWslAllowedByHost(getConfig(), {
      model: rootAgent.model,
      ctx: rootAgent.ctx
    })) {
      await envProbes.waitForInitialWslProbe();
    }
  };
  const detachCoordinatorScope = (rootSessionId) => {
    humanLoop.questions.clearSession(rootSessionId);
    coordPromptRefreshers.delete(rootSessionId);
    const dispose = rootScopes.get(rootSessionId);
    if (dispose !== void 0) {
      rootScopes.delete(rootSessionId);
      dispose();
    }
    board.untrackRoot(rootSessionId);
    void kctx.disposeScope(sessionScopeId(rootSessionId)).catch(() => {
    });
  };
  const attachCoordinatorScope = (rootAgent, mode) => {
    if (rootScopes.has(rootAgent.id)) return;
    const scope = sessionScopeId(rootAgent.id);
    const goals = ctx.get("goals");
    const activeGoal = goals?.get(rootAgent);
    if (activeGoal !== void 0 && activeGoal.activation === "armed") {
      goals?.disarm(rootAgent);
    }
    const hasUserQuestions = ctx.get("userQuestions") !== void 0;
    let hasNotebookRecall = false;
    try {
      hasNotebookRecall = rootAgent.ctx.tools.get("notebook_recall", rootAgent) !== void 0;
    } catch {
      hasNotebookRecall = false;
    }
    const disposeRestrict = rootAgent.ctx.tools.restrict({ deny: [...COORDINATOR_ACTIVE_DENY_TOOLS] });
    const disposeTools = registerSwarmTools(
      rootAgent.ctx,
      rootAgent,
      "coordinator",
      "coordinator",
      {
        store,
        sessions,
        worktrees,
        board,
        getConfig,
        telemetry,
        getAvailableAgents: () => envProbes.getCachedAgents(),
        ensureWslStatus: () => envProbes.waitForInitialWslProbe()
      }
    );
    const mountCoordPrompt = () => promptSvc.installCoordinator({
      sessionId: rootAgent.id,
      rootCtx: rootAgent.ctx,
      scope,
      options: {
        mode,
        hasUserQuestions,
        hasNotebookRecall,
        availableAgents: envProbes.getCachedAgents(),
        effectiveDefaultEnv: envProbes.getEffectiveDefaultEnv()
      },
      getState: () => store.getState(rootAgent.session)
    });
    let disposePrompt = mountCoordPrompt();
    coordPromptRefreshers.set(rootAgent.id, () => {
      disposePrompt();
      disposePrompt = mountCoordPrompt();
    });
    const disposeStopGate = board.installStopGate(rootAgent.ctx, rootAgent, "coordinator");
    const disposeCoordGuards = sessions.installCoordinatorGuards(rootAgent, { hasNotebookRecall });
    const disposeQuestionHooks = humanLoop.questions.attachCoordinatorHooks(kctx.hooks, rootAgent, scope);
    const disposeStatus = kctx.hooks.on("agent/status", ({ agent, status }) => {
      if (agent.id !== rootAgent.id) return;
      const state = store.getState(rootAgent.session);
      if (state === null || state.status !== "active") return;
      if (status === "running") {
        board.clearParked(rootAgent.id);
        board.touchActivity(rootAgent.id);
        telemetry.recordTurnStart(rootAgent.id, "coordinator");
      } else {
        telemetry.recordTurnIdle(rootAgent.id, "coordinator");
      }
      const nextCoordState = status === "running" ? "working" : "waiting";
      store.patchMember(
        rootAgent.session,
        state.handoffId,
        "coordinator",
        { state: nextCoordState },
        status === "idle" ? { turnsUsed: 1 } : void 0,
        Date.now()
      );
    }, { phase: "telemetry", target: rootAgent.ctx, scope, label: "adapter:coord-status" });
    board.trackRoot(rootAgent);
    rootScopes.set(rootAgent.id, () => {
      disposeStatus();
      disposeQuestionHooks();
      disposeCoordGuards();
      disposeStopGate();
      disposePrompt();
      disposeTools();
      disposeRestrict();
    });
  };
  const landMemberUnified = async (params) => {
    const { rootAgent, member, includeFiles, skipVerify = false, author, authorRole } = params;
    const cfg = getConfig();
    const useShadow = cfg.shadowIntegration !== false && !skipVerify;
    const allowWslVerify = useShadow && isDefaultWslAllowedByHost(cfg, {
      model: rootAgent.model,
      ctx: rootAgent.ctx
    });
    const wslVerifyStatus = allowWslVerify ? await envProbes.waitForInitialWslProbe() : void 0;
    const wslAvailable = wslVerifyStatus?.available === true && wslVerifyStatus?.isolatedEnvReady === true;
    return await executeSingleMemberLand({
      rootAgent,
      store,
      board,
      worktrees,
      cfg,
      telemetry,
      wslAvailable,
      author,
      authorRole,
      verifyAndLandFn: shadowVerify.verifyAndLand,
      member,
      includeFiles,
      skipVerify
    });
  };
  const unlandByIdUnified = async (targetSession, landId, author = "human") => {
    const rootCwd = targetSession.header.cwd ?? process.cwd();
    const res = await worktrees.rollbackLand(rootCwd, landId);
    if (res.ok) {
      const st = store.getState(targetSession);
      if (st !== null) {
        store.recordRollback(targetSession, st.handoffId, res.landId, res.workerName);
        store.appendBoardPost(targetSession, {
          handoffId: st.handoffId,
          author,
          authorRole: author === "human" ? "human" : "coordinator",
          tag: "note",
          text: `[note] 已回滚合入 ${res.landId}${res.workerName ? ` (@${res.workerName})` : ""}：${res.summary}`,
          meta: { kind: "unland", landId: res.landId, ...res.workerName ? { member: res.workerName } : {} }
        });
      }
    }
    return res;
  };
  const startNewHandoff = (rootAgent, objective, mode, options) => {
    const existing = store.getState(rootAgent.session);
    if (existing !== null && (existing.status === "active" || existing.status === "paused")) {
      throw new Error("当前会话已有活跃或暂停中的 /handoff 协作，请先使用 `/handoff status` 查看、`/handoff resume` 恢复或 `/handoff cancel` 终止。");
    }
    const handoffId = `handoff-${randomUUID4().slice(0, 8)}`;
    const now = Date.now();
    const cfg = getConfig();
    const rootCwd = rootAgent.session.header.cwd ?? process.cwd();
    const rootModel = rootAgent.model.current();
    telemetry.ensureSession(rootAgent.id, handoffId);
    telemetry.setBudgetPolicy(rootAgent.id, {
      maxSwarmTokens: cfg.maxSwarmTokens,
      maxEstimatedCostUsd: cfg.maxEstimatedCostUsd
    });
    const coordinatorMember = {
      name: "coordinator",
      role: "coordinator",
      state: "working",
      sessionId: rootAgent.id,
      spawnedBy: "human",
      workspaceMode: "inherit",
      workspacePath: rootCwd,
      tier: "default",
      ...rootModel !== void 0 ? { model: { provider: rootModel.provider, model: rootModel.model, ...rootModel.reasoningEffort ? { reasoningEffort: String(rootModel.reasoningEffort) } : {} } } : {},
      wakeMode: "mentions",
      waitSince: 0,
      updatedAt: now
    };
    store.saveRoster(rootAgent.session, {
      handoffId,
      status: "active",
      mode,
      title: objective.slice(0, 60),
      objective,
      members: [coordinatorMember],
      plan: [],
      metrics: { turnsUsed: 0, boostEscalations: 0, failovers: 0, stallNudges: 0 },
      updatedAt: now
    });
    sessions.registerRoot(rootAgent);
    attachCoordinatorScope(rootAgent, mode);
    if (existsSync17(join20(rootCwd, ".git")) || existsSync17(join20(rootCwd, ".dsh-swarm"))) {
      queueMicrotask(() => {
        void trackBgOp(worktrees.pruneOrphanedTrees(rootCwd, collectActiveWorktreePaths(rootCwd)).catch(() => {
        }));
      });
    }
    return {
      handoffId,
      kickoffPrompt: buildCoordinatorKickoffPrompt(objective, mode, options)
    };
  };
  const prepareResumeState = (rootAgent, note) => {
    const state = store.getState(rootAgent.session);
    if (state === null) throw new Error("当前会话没有可恢复的 /handoff 协作记录。");
    if (state.status === "done" || state.status === "cancelled") {
      throw new Error(`当前协作已处于终态 (${state.status})，请发起新的 /handoff。`);
    }
    const recovery = sessions.recoverFromPersistedState(rootAgent);
    const recoveredState = recovery.state ?? state;
    const now = Date.now();
    telemetry.ensureSession(rootAgent.id, recoveredState.handoffId);
    store.updateStatus(rootAgent.session, recoveredState.handoffId, "active", void 0, now);
    store.patchMember(rootAgent.session, recoveredState.handoffId, "coordinator", { state: "working" }, void 0, now);
    attachCoordinatorScope(rootAgent, recoveredState.mode);
    const resumeMsg = note && note.trim().length > 0 ? `[恢复协作] 用户补充指示：${note.trim()}。请调用 read_board 检查最新公共板并继续推进未完成任务（@成员名 可唤醒已暂停/已停止的持久化成员）。` : "[恢复协作] 已恢复执行，请调用 `read_board` 检查进度并继续推进或唤醒等待/已停止的成员（@成员名 即可恢复其持久化会话）。";
    return { state: store.getState(rootAgent.session) ?? recoveredState, resumeMsg };
  };
  const pauseHandoff = async (rootAgent, reason) => withLifecycleLock(rootAgent.id, async () => {
    const state = store.getState(rootAgent.session);
    if (state === null) return null;
    await sessions.pauseAllForRoot(rootAgent);
    const latest = store.getState(rootAgent.session);
    if (reason && latest !== null && latest.status === "paused") {
      store.appendBoardPost(rootAgent.session, {
        handoffId: latest.handoffId,
        author: "human",
        authorRole: "human",
        tag: "note",
        text: `[note] 协作已暂停：${reason}`
      });
    }
    return store.getState(rootAgent.session);
  });
  const resumeHandoff = async (rootAgent, note) => withLifecycleLock(rootAgent.id, async () => {
    const state = store.getState(rootAgent.session);
    if (state === null) return null;
    await prepareWslProbe(rootAgent);
    const { state: activeState, resumeMsg } = prepareResumeState(rootAgent, note);
    queueMicrotask(() => {
      if (!store.isReady()) return;
      const latest = store.getState(rootAgent.session);
      if (latest === null || latest.status !== "active") return;
      rootAgent.followup(createSwarmDispatchMessage({
        handoffId: activeState.handoffId,
        reason: "board-wake",
        text: resumeMsg
      }));
    });
    return activeState;
  });
  const cancelHandoff = async (rootAgent, reason = "用户已取消") => withLifecycleLock(rootAgent.id, async () => {
    const state = store.getState(rootAgent.session);
    if (state === null) return null;
    if (state.status === "cancelled" || state.status === "done") return state;
    if (rootAgent.status === "running") rootAgent.cancel({ kind: "parent" });
    detachCoordinatorScope(rootAgent.id);
    telemetry.updateShadowVerify(rootAgent.id, null);
    const now = Date.now();
    store.updateStatus(rootAgent.session, state.handoffId, "cancelled", void 0, now);
    for (const m of state.members) {
      if (m.role === "coordinator") {
        store.patchMember(rootAgent.session, state.handoffId, m.name, { state: "waiting" }, void 0, now);
      } else if (m.state !== "killed") {
        store.patchMember(rootAgent.session, state.handoffId, m.name, { state: "stopped" }, void 0, now);
        telemetry.clearWorkerActivity(rootAgent.id, m.name);
      }
    }
    await sessions.disposeAllForRoot(rootAgent.id);
    const rootCwd = rootAgent.session.header.cwd ?? process.cwd();
    for (const m of state.members) {
      if (m.role !== "coordinator" && m.workspaceMode === "tree" && m.workspacePath) {
        await worktrees.removeTree(rootCwd, m.workspacePath, m.name);
      }
    }
    await worktrees.pruneOrphanedTrees(rootCwd, collectActiveWorktreePaths(rootCwd));
    await shadowVerify.cleanupShadowTree(rootCwd).catch(() => {
    });
    store.appendBoardPost(rootAgent.session, {
      handoffId: state.handoffId,
      author: "human",
      authorRole: "human",
      tag: "note",
      text: `[note] 协作已终止：${reason}`
    });
    return store.getState(rootAgent.session);
  });
  kctx.hooks.on("agent/inbox/claimed", ({ agent, message }) => {
    if (agent.session.header.origin !== void 0 || message.source.kind !== "user") return;
    const text = message.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
    const match = /^\/(?:handoff|swarm)(?:\s+(.*))?$/is.exec(text);
    if (match === null) return;
    const parsed = parseHandoffInput(match[1] ?? "");
    const existing = store.getState(agent.session);
    const stashKickoff = (promptText) => {
      let byMsg = pendingHeadlessKickoffs.get(agent.id);
      if (byMsg === void 0) {
        byMsg = /* @__PURE__ */ new Map();
        pendingHeadlessKickoffs.set(agent.id, byMsg);
      }
      byMsg.set(String(message.id), promptText);
    };
    if (parsed.subcommand === "resume") {
      if (existing !== null && (existing.status === "active" || existing.status === "paused")) {
        const { resumeMsg } = prepareResumeState(agent, parsed.argument);
        stashKickoff(resumeMsg);
      }
      return;
    }
    if (parsed.subcommand !== "start") return;
    if (existing !== null && existing.status === "active") {
      attachCoordinatorScope(agent, existing.mode);
      return;
    }
    if (existing !== null && existing.status === "paused") {
      const { resumeMsg } = prepareResumeState(agent, `${parsed.argument}
请检查历史进度后继续推进或重新规划。`);
      stashKickoff(resumeMsg);
      return;
    }
    if (parsed.preset) {
      void router.applyRoutingPreset(parsed.preset, void 0, false).catch(() => {
      });
    }
    const { kickoffPrompt } = startNewHandoff(agent, parsed.argument, parsed.mode, {
      preset: parsed.preset,
      agent: parsed.agent
    });
    stashKickoff(kickoffPrompt);
  }, { phase: "bridge", scope: kctx.scope, label: "adapter:headless-claimed" });
  kctx.hooks.on("agent/pre-step", async ({ agent, messages }, next) => {
    if (agent.session.header.origin !== void 0 || messages.length === 0) return next();
    const first = messages[0];
    const byMsg = pendingHeadlessKickoffs.get(agent.id);
    const stashed = byMsg?.get(String(first.id));
    if (stashed === void 0) return next();
    byMsg.delete(String(first.id));
    if (byMsg.size === 0) pendingHeadlessKickoffs.delete(agent.id);
    if (envProbes.getCachedWslStatus() === void 0) {
      await prepareWslProbe(agent);
      if (envProbes.getEffectiveDefaultEnv() === "wsl") {
        coordPromptRefreshers.get(agent.id)?.();
      }
    }
    const rewritten = { ...first, content: [{ type: "text", text: stashed }] };
    return { kind: "enter", messages: [rewritten, ...messages.slice(1)] };
  }, { phase: "guard", scope: kctx.scope, label: "adapter:headless-pre-step" });
  kctx.hooks.on("agent/created", ({ agent, source }) => {
    if (agent.session.header.origin !== void 0 || source !== "resume") return void 0;
    const state = store.getState(agent.session);
    if (state === null || state.status !== "active" && state.status !== "paused") return void 0;
    const recovery = sessions.recoverFromPersistedState(agent);
    const reconciled = recovery.state ?? state;
    const now = Date.now();
    store.updateStatus(agent.session, reconciled.handoffId, "paused", void 0, now);
    store.patchMember(agent.session, reconciled.handoffId, "coordinator", { state: "waiting" }, void 0, now);
    return void 0;
  }, { phase: "guard", scope: kctx.scope, label: "adapter:crash-reconcile" });
  kctx.hooks.on("agent/disposed", ({ agent }) => {
    pendingHeadlessKickoffs.delete(agent.id);
    humanLoop.questions.clearSession(agent.id);
    telemetry.disposeSession(agent.id);
    if (rootScopes.has(agent.id)) {
      detachCoordinatorScope(agent.id);
      void sessions.disposeAllForRoot(agent.id);
    } else {
      sessions.unregisterRoot(agent.id);
    }
  }, { phase: "telemetry", scope: kctx.scope, label: "adapter:agent-disposed" });
  kctx.events.on("handoff:status", async (ev) => {
    if (ev.status !== "done") return;
    const rootAgent = ctx.agents.get(brandString10(ev.sessionId));
    if (rootAgent === void 0) return;
    detachCoordinatorScope(rootAgent.id);
    const rootCwd = rootAgent.session.header.cwd ?? process.cwd();
    await trackBgOp((async () => {
      await sessions.disposeAllForRoot(rootAgent.id);
      await shadowVerify.cleanupShadowTree(rootCwd).catch(() => {
      });
    })());
  }, { phase: "bridge", scope: kctx.scope, label: "adapter:handoff-done-cleanup" });
  const syncingAwaiting = /* @__PURE__ */ new Set();
  const sameAwaiting = (a, b) => {
    if ((a ?? null) === null && (b ?? null) === null) return true;
    if (a == null || b == null) return false;
    return a.kind === b.kind && a.id === b.id && a.member === b.member && a.summary === b.summary;
  };
  kctx.events.on("human:awaiting", (ev) => {
    if (syncingAwaiting.has(ev.sessionId)) return;
    const sid = brandString10(ev.sessionId);
    const session = ctx.agents.get(sid)?.session ?? ctx.sessions.get(sid);
    if (session === void 0 || !store.isReady()) return;
    queueMicrotask(() => {
      if (!store.isReady()) return;
      const latest = store.getState(session);
      if (latest === null || latest.status !== "active" && latest.status !== "paused") return;
      if (sameAwaiting(latest.awaitingHuman, ev.awaiting)) return;
      syncingAwaiting.add(ev.sessionId);
      try {
        store.setAwaitingHuman(session, latest.handoffId, ev.awaiting);
      } finally {
        syncingAwaiting.delete(ev.sessionId);
      }
    });
  }, { phase: "bridge", scope: kctx.scope, label: "adapter:sync-awaiting-human" });
  const workerHooks = createWorkerHooksBridge({
    ctx,
    getConfig,
    store,
    board,
    worktrees,
    promptSvc,
    telemetry,
    sessions,
    envProbes,
    workerErrorThrottle
  });
  return {
    workerHooks,
    startNewHandoff,
    prepareResumeState,
    prepareWslProbe,
    pauseHandoff,
    resumeHandoff,
    cancelHandoff,
    landMemberUnified,
    unlandByIdUnified,
    async disposeAll() {
      pendingHeadlessKickoffs.clear();
      workerErrorThrottle.clear();
      for (const rootId of [...rootScopes.keys()]) {
        detachCoordinatorScope(rootId);
      }
      if (bgRepoOps.size > 0) {
        await Promise.allSettled([...bgRepoOps]);
      }
    }
  };
}

// src/adapter/rpc-adapter.ts
function registerSwarmRpcTransport(ctx, actions) {
  const scope = ctx.inject(["connection", "webServer"], (connCtx) => {
    connCtx.connection.rpc.handle(RPC_CHANNEL, async (rawEndpoint, payload, signal, peer) => {
      if (peer?.principal?.kind !== "owner") {
        return {
          ok: false,
          error: {
            code: "FORBIDDEN",
            message: "仅允许本机所有者调用 /dsh-swarm RPC",
            details: {}
          }
        };
      }
      const method = rawEndpoint.replace(/^\/?(?:dsh-swarm\/)?/, "");
      const rawObj = typeof payload === "object" && payload !== null ? payload : {};
      const sessionId = typeof rawObj.sessionId === "string" ? rawObj.sessionId.trim() : void 0;
      const res = await actions.invokeRpc(method, rawObj, {
        isOwner: true,
        sessionId,
        signal
      });
      if (res.ok) {
        return res;
      }
      return {
        ok: false,
        error: {
          code: res.error.code,
          message: res.error.message,
          details: res.error.details ?? {}
        }
      };
    });
  });
  return () => {
    void scope.dispose();
  };
}

// src/adapter/config.ts
import z5 from "@deepseek-ai/schemastery";
function readVolatile(value) {
  if (value === void 0 || value === null) return void 0;
  if (typeof value === "object" && "get" in value && typeof value.get === "function") {
    return value.get();
  }
  return value;
}
var Config = z5.object({
  workerModel: z5.string().volatile(),
  workerProvider: z5.string().volatile(),
  workerReasoningEffort: z5.string().volatile(),
  boostModel: z5.string().volatile(),
  boostProvider: z5.string().volatile(),
  boostReasoningEffort: z5.string().volatile(),
  fallbackChain: z5.array(z5.string()).volatile(),
  maxActiveWorkers: z5.number().step(1).min(1).max(16).default(DEFAULT_SWARM_CONFIG.maxActiveWorkers).volatile(),
  defaultWorkspace: z5.union(["tree", "inherit"]).default(DEFAULT_SWARM_CONFIG.defaultWorkspace).volatile(),
  watchdogIntervalMs: z5.number().step(1).min(2e3).default(DEFAULT_SWARM_CONFIG.watchdogIntervalMs).volatile(),
  idleEvictMs: z5.number().step(1).min(1e4).default(DEFAULT_SWARM_CONFIG.idleEvictMs).volatile(),
  stallTimeoutMs: z5.number().step(1).min(5e3).default(DEFAULT_SWARM_CONFIG.stallTimeoutMs).volatile(),
  workerSilenceTimeoutMs: z5.number().step(1).min(5e3).default(DEFAULT_SWARM_CONFIG.workerSilenceTimeoutMs).volatile(),
  workerSoftHeartbeatSteps: z5.number().step(1).min(1).default(DEFAULT_SWARM_CONFIG.workerSoftHeartbeatSteps).volatile(),
  maxWorkerSteps: z5.number().step(1).min(1).default(DEFAULT_SWARM_CONFIG.maxWorkerSteps).volatile(),
  maxSwarmTokens: z5.number().step(1).min(0).default(DEFAULT_SWARM_CONFIG.maxSwarmTokens).volatile(),
  maxEstimatedCostUsd: z5.number().min(0).default(DEFAULT_SWARM_CONFIG.maxEstimatedCostUsd).volatile(),
  verifyCommand: z5.string().volatile(),
  shadowIntegration: z5.boolean().default(DEFAULT_SWARM_CONFIG.shadowIntegration).volatile(),
  autoAdvanceDag: z5.boolean().default(DEFAULT_SWARM_CONFIG.autoAdvanceDag).volatile(),
  approvalTimeoutMs: z5.number().step(1).min(1e3).default(DEFAULT_SWARM_CONFIG.approvalTimeoutMs).volatile(),
  costPerMillionInputUsd: z5.number().min(0).default(DEFAULT_SWARM_CONFIG.costPerMillionInputUsd).volatile(),
  costPerMillionCachedInputUsd: z5.number().min(0).default(DEFAULT_SWARM_CONFIG.costPerMillionCachedInputUsd).volatile(),
  costPerMillionOutputUsd: z5.number().min(0).default(DEFAULT_SWARM_CONFIG.costPerMillionOutputUsd).volatile(),
  boostCostMultiplier: z5.number().min(0).default(DEFAULT_SWARM_CONFIG.boostCostMultiplier).volatile(),
  activePreset: z5.string().volatile(),
  routingPresets: z5.array(z5.object({
    id: z5.string().required(),
    name: z5.string().required(),
    description: z5.string(),
    builtin: z5.boolean(),
    workerModel: z5.string(),
    workerProvider: z5.string(),
    workerReasoningEffort: z5.string(),
    boostModel: z5.string(),
    boostProvider: z5.string(),
    boostReasoningEffort: z5.string(),
    fallbackChain: z5.array(z5.string()),
    roleAgents: z5.dict(z5.string()),
    maxActiveWorkers: z5.number().step(1).min(1).max(16),
    circuitBreakerThreshold: z5.number().step(1).min(1),
    circuitBreakerCooldownMs: z5.number().step(1).min(5e3)
  })).volatile(),
  modelAllowlist: z5.array(z5.string()).volatile(),
  circuitBreakerThreshold: z5.number().step(1).min(1).default(DEFAULT_SWARM_CONFIG.circuitBreakerThreshold).volatile(),
  circuitBreakerCooldownMs: z5.number().step(1).min(5e3).default(DEFAULT_SWARM_CONFIG.circuitBreakerCooldownMs).volatile(),
  providerPricing: z5.dict(z5.object({
    inputPerMillionUsd: z5.number().min(0).required(),
    cachedInputPerMillionUsd: z5.number().min(0).required(),
    outputPerMillionUsd: z5.number().min(0).required(),
    reasoningPerMillionUsd: z5.number().min(0)
  })).volatile(),
  externalAgentsEnabled: z5.boolean().default(DEFAULT_SWARM_CONFIG.externalAgentsEnabled).volatile(),
  wslEnabled: z5.boolean().default(DEFAULT_SWARM_CONFIG.wslEnabled).volatile(),
  defaultAgentEnv: z5.union(["auto", "wsl", "host"]).default(DEFAULT_SWARM_CONFIG.defaultAgentEnv).volatile(),
  wslDistro: z5.string().default(DEFAULT_SWARM_CONFIG.wslDistro).volatile(),
  pwsh7Path: z5.string().volatile(),
  requirePwsh7: z5.boolean().default(DEFAULT_SWARM_CONFIG.requirePwsh7).volatile(),
  minFreeMemMb: z5.number().step(1).min(128).default(DEFAULT_SWARM_CONFIG.minFreeMemMb).volatile(),
  autoDispatchMode: z5.union(["off", "suggest", "auto"]).default(DEFAULT_SWARM_CONFIG.autoDispatchMode).volatile(),
  autoDispatchThreshold: z5.number().step(1).min(0).max(100).default(DEFAULT_SWARM_CONFIG.autoDispatchThreshold).volatile(),
  autoEscalationEnabled: z5.boolean().default(DEFAULT_SWARM_CONFIG.autoEscalationEnabled).volatile(),
  autoEscalationContextTokens: z5.number().step(1).min(0).default(DEFAULT_SWARM_CONFIG.autoEscalationContextTokens).volatile(),
  autoEscalationTestFailures: z5.number().step(1).min(1).default(DEFAULT_SWARM_CONFIG.autoEscalationTestFailures).volatile()
});
function readStr(val) {
  const v = readVolatile(val);
  return typeof v === "string" && v.trim().length > 0 ? v.trim() : void 0;
}
function readNum2(val, fallback, minVal = 0) {
  const v = readVolatile(val);
  return typeof v === "number" && Number.isFinite(v) && v >= minVal ? v : fallback;
}
function readBool(val, fallback) {
  const v = readVolatile(val);
  return typeof v === "boolean" ? v : fallback;
}
function createConfigReader(rawConfig = {}) {
  const cfgObj = rawConfig;
  return () => {
    const ws = readVolatile(cfgObj.defaultWorkspace);
    const fallbackChainRaw = readVolatile(cfgObj.fallbackChain);
    const fallbackChain = Array.isArray(fallbackChainRaw) ? fallbackChainRaw.filter((x) => typeof x === "string" && x.trim().length > 0) : void 0;
    const routingPresetsRaw = readVolatile(cfgObj.routingPresets);
    const routingPresets = Array.isArray(routingPresetsRaw) ? routingPresetsRaw.filter((x) => typeof x === "object" && x !== null && typeof x.id === "string" && typeof x.name === "string") : void 0;
    const modelAllowlistRaw = readVolatile(cfgObj.modelAllowlist);
    const modelAllowlist = Array.isArray(modelAllowlistRaw) ? modelAllowlistRaw.filter((x) => typeof x === "string" && x.trim().length > 0) : void 0;
    const providerPricingRaw = readVolatile(cfgObj.providerPricing);
    const providerPricing = typeof providerPricingRaw === "object" && providerPricingRaw !== null && !Array.isArray(providerPricingRaw) ? providerPricingRaw : void 0;
    const workerModel = readStr(cfgObj.workerModel);
    const workerProvider = readStr(cfgObj.workerProvider);
    const workerReasoningEffort = readStr(cfgObj.workerReasoningEffort);
    const boostModel = readStr(cfgObj.boostModel);
    const boostProvider = readStr(cfgObj.boostProvider);
    const boostReasoningEffort = readStr(cfgObj.boostReasoningEffort);
    const verifyCommand = readStr(cfgObj.verifyCommand);
    const activePreset = readStr(cfgObj.activePreset);
    const envRaw = readVolatile(cfgObj.defaultAgentEnv);
    const defaultAgentEnv = envRaw === "auto" || envRaw === "wsl" || envRaw === "host" ? envRaw : DEFAULT_SWARM_CONFIG.defaultAgentEnv;
    const wslDistro = readStr(cfgObj.wslDistro) ?? DEFAULT_SWARM_CONFIG.wslDistro;
    const pwsh7Path = readStr(cfgObj.pwsh7Path);
    const autoDispatchModeRaw = readVolatile(cfgObj.autoDispatchMode);
    const autoDispatchMode = autoDispatchModeRaw === "off" || autoDispatchModeRaw === "suggest" || autoDispatchModeRaw === "auto" ? autoDispatchModeRaw : DEFAULT_SWARM_CONFIG.autoDispatchMode;
    const autoDispatchThreshold = Math.min(
      100,
      Math.trunc(readNum2(cfgObj.autoDispatchThreshold, DEFAULT_SWARM_CONFIG.autoDispatchThreshold, 0))
    );
    const autoEscalationEnabled = readBool(cfgObj.autoEscalationEnabled, DEFAULT_SWARM_CONFIG.autoEscalationEnabled);
    const autoEscalationContextTokens = Math.trunc(
      readNum2(cfgObj.autoEscalationContextTokens, DEFAULT_SWARM_CONFIG.autoEscalationContextTokens, 0)
    );
    const autoEscalationTestFailures = Math.trunc(
      readNum2(cfgObj.autoEscalationTestFailures, DEFAULT_SWARM_CONFIG.autoEscalationTestFailures, 1)
    );
    return {
      ...DEFAULT_SWARM_CONFIG,
      ...workerModel !== void 0 ? { workerModel } : {},
      ...workerProvider !== void 0 ? { workerProvider } : {},
      ...workerReasoningEffort !== void 0 ? { workerReasoningEffort } : {},
      ...boostModel !== void 0 ? { boostModel } : {},
      ...boostProvider !== void 0 ? { boostProvider } : {},
      ...boostReasoningEffort !== void 0 ? { boostReasoningEffort } : {},
      ...fallbackChain !== void 0 && fallbackChain.length > 0 ? { fallbackChain } : {},
      maxActiveWorkers: Math.trunc(readNum2(cfgObj.maxActiveWorkers, DEFAULT_SWARM_CONFIG.maxActiveWorkers, 1)),
      defaultWorkspace: ws === "inherit" || ws === "tree" ? ws : DEFAULT_SWARM_CONFIG.defaultWorkspace,
      watchdogIntervalMs: Math.trunc(readNum2(cfgObj.watchdogIntervalMs, DEFAULT_SWARM_CONFIG.watchdogIntervalMs, 2e3)),
      idleEvictMs: Math.trunc(readNum2(cfgObj.idleEvictMs, DEFAULT_SWARM_CONFIG.idleEvictMs, 1e4)),
      stallTimeoutMs: Math.trunc(readNum2(cfgObj.stallTimeoutMs, DEFAULT_SWARM_CONFIG.stallTimeoutMs, 5e3)),
      workerSilenceTimeoutMs: Math.trunc(readNum2(cfgObj.workerSilenceTimeoutMs, DEFAULT_SWARM_CONFIG.workerSilenceTimeoutMs, 5e3)),
      workerSoftHeartbeatSteps: Math.trunc(readNum2(cfgObj.workerSoftHeartbeatSteps, DEFAULT_SWARM_CONFIG.workerSoftHeartbeatSteps, 1)),
      maxWorkerSteps: Math.trunc(readNum2(cfgObj.maxWorkerSteps, DEFAULT_SWARM_CONFIG.maxWorkerSteps, 1)),
      maxSwarmTokens: Math.trunc(readNum2(cfgObj.maxSwarmTokens, DEFAULT_SWARM_CONFIG.maxSwarmTokens, 0)),
      maxEstimatedCostUsd: readNum2(cfgObj.maxEstimatedCostUsd, DEFAULT_SWARM_CONFIG.maxEstimatedCostUsd, 0),
      ...verifyCommand !== void 0 ? { verifyCommand } : {},
      shadowIntegration: readBool(cfgObj.shadowIntegration, DEFAULT_SWARM_CONFIG.shadowIntegration),
      autoAdvanceDag: readBool(cfgObj.autoAdvanceDag, DEFAULT_SWARM_CONFIG.autoAdvanceDag),
      approvalTimeoutMs: Math.trunc(readNum2(cfgObj.approvalTimeoutMs, DEFAULT_SWARM_CONFIG.approvalTimeoutMs, 1e3)),
      costPerMillionInputUsd: readNum2(cfgObj.costPerMillionInputUsd, DEFAULT_SWARM_CONFIG.costPerMillionInputUsd, 0),
      costPerMillionCachedInputUsd: readNum2(cfgObj.costPerMillionCachedInputUsd, DEFAULT_SWARM_CONFIG.costPerMillionCachedInputUsd, 0),
      costPerMillionOutputUsd: readNum2(cfgObj.costPerMillionOutputUsd, DEFAULT_SWARM_CONFIG.costPerMillionOutputUsd, 0),
      boostCostMultiplier: readNum2(cfgObj.boostCostMultiplier, DEFAULT_SWARM_CONFIG.boostCostMultiplier, 0),
      ...activePreset !== void 0 ? { activePreset } : {},
      ...routingPresets !== void 0 && routingPresets.length > 0 ? { routingPresets } : {},
      ...modelAllowlist !== void 0 && modelAllowlist.length > 0 ? { modelAllowlist } : {},
      circuitBreakerThreshold: Math.trunc(readNum2(cfgObj.circuitBreakerThreshold, DEFAULT_SWARM_CONFIG.circuitBreakerThreshold, 1)),
      circuitBreakerCooldownMs: Math.trunc(readNum2(cfgObj.circuitBreakerCooldownMs, DEFAULT_SWARM_CONFIG.circuitBreakerCooldownMs, 5e3)),
      ...providerPricing !== void 0 ? { providerPricing } : {},
      externalAgentsEnabled: readBool(cfgObj.externalAgentsEnabled, DEFAULT_SWARM_CONFIG.externalAgentsEnabled),
      wslEnabled: readBool(cfgObj.wslEnabled, DEFAULT_SWARM_CONFIG.wslEnabled),
      defaultAgentEnv,
      wslDistro,
      ...pwsh7Path !== void 0 ? { pwsh7Path } : {},
      requirePwsh7: readBool(cfgObj.requirePwsh7, DEFAULT_SWARM_CONFIG.requirePwsh7),
      minFreeMemMb: Math.trunc(readNum2(cfgObj.minFreeMemMb, DEFAULT_SWARM_CONFIG.minFreeMemMb, 128)),
      autoDispatchMode,
      autoDispatchThreshold,
      autoEscalationEnabled,
      autoEscalationContextTokens,
      autoEscalationTestFailures
    };
  };
}

// src/adapter/index.ts
var API_ADAPTERS_TOKEN = createServiceToken("swarm.apiAdapters.workerHooks");
function createApiAdaptersModule(options = {}) {
  return {
    id: "api-adapters",
    dependsOn: [
      "proc",
      "workspace",
      "shadow-verify",
      "prompt",
      "store-board",
      "router",
      "runners",
      "telemetry-sse",
      "human-loop",
      "auto-dispatch",
      "orchestrator"
    ],
    description: "Unified 29-RPC ActionRegistry actions, slash commands, HTTP/SSE/artifact adapter, and lifecycle hooks",
    setup(kctx) {
      const ctx = kctx.ctx;
      const getConfig = () => kctx.getConfig();
      const store = kctx.require(STORE_TOKEN);
      const board = kctx.require(BOARD_TOKEN);
      const worktrees = kctx.require(WORKSPACE_TOKEN);
      const shadowVerify = kctx.require(SHADOW_VERIFY_TOKEN);
      const promptSvc = kctx.require(PROMPT_TOKEN);
      const router = kctx.require(ROUTER_TOKEN);
      const telemetry = kctx.require(TELEMETRY_TOKEN);
      const loadMonitor = kctx.require(PROC_SYSLOAD_TOKEN);
      const shellSvc = kctx.require(PROC_SHELL_TOKEN);
      const wslSvc = kctx.require(PROC_WSL_TOKEN);
      const humanLoop = kctx.require(HUMAN_LOOP_TOKEN);
      const autoDispatch = kctx.require(AUTO_DISPATCH_TOKEN);
      const sessions = kctx.require(ORCHESTRATOR_TOKEN);
      board.attachTelemetry(telemetry);
      board.bindUnlandedTreeChecker(async (rAgent, st) => {
        const rootCwd = rAgent.session.header.cwd ?? process.cwd();
        const unlanded = [];
        for (const m of st.members) {
          if (m.role === "coordinator" || m.workspaceMode !== "tree" || m.state === "killed") continue;
          const res = await worktrees.hasUnlandedChanges(rootCwd, m.name, m.workspacePath, m.baseSha);
          if (res.hasChanges) unlanded.push(m.name);
        }
        return unlanded;
      });
      const disposeWatchdog = board.startWatchdog();
      const envProbes = new EnvironmentProbeCache(getConfig, shellSvc, wslSvc);
      envProbes.warmUp();
      const resolveSession = (sessionIdStr) => {
        const sid = brandString11(sessionIdStr);
        const liveAgent = ctx.agents.get(sid);
        const session = liveAgent?.session ?? ctx.sessions.get(sid);
        return { sid, liveAgent, session };
      };
      const withPersistedMetricsFallback = (frame, session) => {
        if (session === void 0 || frame.seq !== 0 || frame.tokenTotals.input !== 0 || frame.tokenTotals.cachedInput !== 0 || frame.tokenTotals.output !== 0 || !store.isReady()) {
          return frame;
        }
        const st = store.getState(session);
        if (st === null) return frame;
        const tu = st.metrics.tokenUsage;
        return {
          ...frame,
          ...frame.handoffId === void 0 ? { handoffId: st.handoffId } : {},
          ...tu !== void 0 ? {
            tokenTotals: tu,
            cacheHitRate: st.metrics.cacheHitRate ?? 0,
            boostShare: st.metrics.boostShare ?? 0,
            budgetPct: st.metrics.budgetPct ?? 0
          } : {},
          ...frame.awaitingHuman === null && st.awaitingHuman ? { awaitingHuman: st.awaitingHuman } : {}
        };
      };
      const lifecycle = installLifecycleHooks({
        kctx,
        ctx,
        getConfig,
        store,
        board,
        worktrees,
        shadowVerify,
        promptSvc,
        router,
        telemetry,
        humanLoop,
        sessions,
        envProbes
      });
      autoDispatch.bindStarter(async (rootAgent, objective, decision) => {
        const existing = store.getState(rootAgent.session);
        if (existing !== null && (existing.status === "active" || existing.status === "paused")) return;
        const cmdMatch = /^\/(?:handoff|swarm)\s+(.+)$/is.exec(objective.trim());
        const parsedCmd = cmdMatch !== null ? parseHandoffInput(cmdMatch[1]) : null;
        const cleanObjective = parsedCmd?.argument || objective;
        const effectiveMode = parsedCmd !== null && parsedCmd.mode !== "swarm" ? parsedCmd.mode : decision.recommendedMode;
        await lifecycle.prepareWslProbe(rootAgent);
        const { handoffId, kickoffPrompt } = lifecycle.startNewHandoff(
          rootAgent,
          cleanObjective,
          effectiveMode,
          parsedCmd !== null ? {
            ...parsedCmd.preset !== void 0 ? { preset: parsedCmd.preset } : {},
            ...parsedCmd.agent !== void 0 ? { agent: parsedCmd.agent } : {}
          } : void 0
        );
        const dispatchMsg = createSwarmDispatchMessage({
          handoffId,
          reason: "brief",
          text: kickoffPrompt
        });
        queueMicrotask(() => {
          try {
            if (rootAgent.status === "running") rootAgent.steer(dispatchMsg);
            else rootAgent.followup(dispatchMsg);
          } catch {
            rootAgent.followup(dispatchMsg);
          }
        });
      });
      options.bindWorkerHooks?.(lifecycle.workerHooks);
      kctx.provide(API_ADAPTERS_TOKEN, lifecycle.workerHooks);
      const actionDeps = {
        ctx,
        scope: kctx.scope,
        getConfig,
        store,
        board,
        worktrees,
        sessions,
        router,
        telemetry,
        loadMonitor,
        humanLoop,
        autoDispatch,
        envProbes,
        lifecycle,
        resolveSession,
        withPersistedMetricsFallback
      };
      registerSessionActions(kctx.actions, actionDeps);
      registerWorktreeActions(kctx.actions, actionDeps);
      registerRuntimeActions(kctx.actions, actionDeps);
      const disposeCommands = registerSwarmCommands(ctx, {
        store,
        router,
        startNewHandoff: lifecycle.startNewHandoff,
        prepareWslProbe: lifecycle.prepareWslProbe,
        evaluateAutoDispatch: (req) => ({
          mode: req.modeOverride ?? autoDispatch.getEffectiveConfig().mode,
          decision: autoDispatch.evaluate({ ...req, source: "handoff" })
        }),
        suppressNextChatCheck: (sid) => autoDispatch.suppressNextChatCheck(sid),
        pauseHandoff: lifecycle.pauseHandoff,
        resumeHandoff: lifecycle.resumeHandoff,
        cancelHandoff: lifecycle.cancelHandoff,
        landMemberUnified: lifecycle.landMemberUnified,
        unlandByIdUnified: lifecycle.unlandByIdUnified
      });
      const disposeRpc = registerSwarmRpcTransport(ctx, kctx.actions);
      const disposeHttp = registerSwarmHttpRoutes(ctx, {
        telemetry,
        resolveSession,
        withPersistedMetricsFallback
      });
      kctx.onDispose(async () => {
        autoDispatch.bindStarter(null);
        disposeHttp();
        disposeRpc();
        disposeCommands();
        disposeWatchdog();
        await lifecycle.disposeAll();
        envProbes.dispose();
      });
    }
  };
}

// src/index.ts
var name = PLUGIN_NAME;
var inject = [
  "agents",
  "commands",
  "llm",
  "sessions",
  "sessionProjections",
  "systemPrompt",
  "tools"
];
async function apply(ctx, rawConfig = {}) {
  const getConfig = createConfigReader(rawConfig);
  const kernel = new SwarmKernel({ ctx, getConfig });
  let liveWorkerHooks;
  let resolveActiveWorkers = () => 0;
  const workerHooksBridge = {
    setupWorker: (wCtx, wAgent, info) => liveWorkerHooks?.setupWorker?.(wCtx, wAgent, info),
    onWorkerIdle: (sid, member, agent) => {
      liveWorkerHooks?.onWorkerIdle?.(sid, member, agent);
    },
    onWorkerError: (sid, member, err) => {
      liveWorkerHooks?.onWorkerError?.(sid, member, err);
    },
    onInitialBriefDelivered: (sid, seq) => {
      liveWorkerHooks?.onInitialBriefDelivered?.(sid, seq);
    },
    onBudgetAlert: (root, kind, pct) => liveWorkerHooks?.onBudgetAlert?.(root, kind, pct),
    onExternalTurnComplete: (root, member, res) => liveWorkerHooks?.onExternalTurnComplete?.(root, member, res)
  };
  kernel.use(createProcModule({ getActiveWorkers: () => resolveActiveWorkers() })).use(createPromptModule()).use(createStoreBoardModule()).use(createRouterModule()).use(createWorkspaceModule()).use(createRunnersModule()).use(createTelemetrySseModule()).use(createShadowVerifyModule()).use(createHumanLoopModule()).use(createAutoDispatchModule()).use(createOrchestratorModule({ hooks: workerHooksBridge })).use(createApiAdaptersModule({ bindWorkerHooks: (h) => {
    liveWorkerHooks = h;
  } }));
  await kernel.boot();
  const orchestrator = kernel.require(ORCHESTRATOR_TOKEN);
  resolveActiveWorkers = () => orchestrator.getActiveWorkerCount();
  ctx.effect(() => async () => {
    await kernel.dispose();
  });
}
export {
  ARTIFACT_ROUTE,
  AUTO_BOOST_FAILURE_THRESHOLD,
  AUTO_DISPATCH_TOKEN,
  AutoDispatchService,
  AutoEscalationMonitor,
  BOARD_RECORD_TYPE,
  BOARD_TOKEN,
  BOARD_WIRE_LIMIT,
  BUILTIN_ROUTING_PRESETS,
  COMPETING_WORKER_DENY_TOOLS,
  COORDINATOR_ACTIVE_DENY_TOOLS,
  COORDINATOR_PROTOCOL,
  COORDINATOR_RETIREMENT_NOTE,
  Config,
  DEFAULT_APPROVAL_TIMEOUT_MS,
  DEFAULT_AUTO_DISPATCH_THRESHOLD,
  DEFAULT_AUTO_ESCALATION_CONTEXT_TOKENS,
  DEFAULT_AUTO_ESCALATION_TEST_FAILURES,
  DEFAULT_BUDGET_WARN_RATIO,
  DEFAULT_CHANNEL,
  DEFAULT_CIRCUIT_BREAKER_COOLDOWN_MS,
  DEFAULT_CIRCUIT_BREAKER_THRESHOLD,
  DEFAULT_MAX_WORKER_STEPS,
  DEFAULT_MIN_FREE_MEM_MB,
  DEFAULT_MODEL_TARIFFS,
  DEFAULT_OSCILLATION_FAILURE_THRESHOLD,
  DEFAULT_SWARM_CONFIG,
  DEFAULT_TELEMETRY_THROTTLE_MS,
  DEFAULT_WORKER_SILENCE_TIMEOUT_MS,
  DEFAULT_WORKER_SOFT_HEARTBEAT_STEPS,
  DEFAULT_WSL_DISTRO,
  DELTA_RECORD_TYPE,
  DISPATCH_MESSAGE_SOURCE_KIND,
  EMPTY_TOKEN_TOTALS,
  ExternalCliWorkerRunner,
  HUMAN_LOOP_TOKEN,
  HumanApprovalBridge,
  HumanQuestionBridge,
  LiveTelemetryHub,
  MAX_COORDINATOR_STOP_NUDGES,
  MAX_RECENT_ACTIONS,
  MAX_SHADOW_LINE_CHARS,
  MAX_SHADOW_TAIL_LINES,
  MAX_SSE_CONNECTIONS,
  MAX_TARGET_SUMMARY_CHARS,
  MAX_WATCHDOG_NUDGES,
  MAX_WORKER_STOP_NUDGES,
  MEMBER_NAME_RE,
  PLUGIN_NAME,
  PROJECTION_KEY,
  PROMPT_CONTEXT_NAME,
  PROMPT_CONTEXT_ORDER,
  PROMPT_MODULE_ID,
  PROMPT_SECTION_NAME,
  PROMPT_SECTION_ORDER,
  PROMPT_TOKEN,
  ProviderLedgerStore,
  READONLY_ROLE_DENY_TOOLS,
  RESERVED_MEMBER_NAMES,
  ROSTER_RECORD_TYPE,
  ROUTER_TOKEN,
  RPC_CHANNEL,
  RouteCircuitBreaker,
  RoutingPresetManager,
  SHADOW_VERIFY_TOKEN,
  STORE_TOKEN,
  SUMMARY_PROJECTION_KEY,
  SWARM_RPC_METHODS,
  SWARM_TOOL_DESCRIPTIONS,
  SwarmBoardRuntime,
  SwarmRouter,
  SwarmSessionManager,
  SwarmStore,
  SwarmWorktreeManager,
  SystemLoadMonitor,
  TELEMETRY_SSE_ROUTE,
  TELEMETRY_TOKEN,
  WAKEUP_PREVIEW_LIMIT,
  agentEnvSchema,
  agentRuntimeInfoSchema,
  apply,
  applyMemberPatchFields,
  applyMetricsDelta,
  applySwarmEvent,
  applySwarmSummaryEvent,
  applyTaskFailureAttempt,
  approvalDecisionSchema,
  attachStreamProbe,
  authorRoleSchema,
  autoDispatchConfigSummarySchema,
  autoDispatchDecisionSchema,
  autoDispatchModeSchema,
  autoDispatchVerdictSchema,
  autoEscalationSignalSchema,
  autoEscalationTriggerSchema,
  awaitingHumanKindSchema,
  awaitingHumanSchema,
  awaitingKey,
  boardRecordSchema,
  boardTagSchema,
  buildCliCommand,
  buildCoordinatorProtocol,
  buildModeOverlay,
  buildPwsh7CommandArgs,
  buildTarArchive,
  buildWorkerProtocol,
  buildWorkerRoleSection,
  buildWorkerWorkspaceSection,
  canonicalizeTargetPath,
  ccSwitchImportResultSchema,
  ccSwitchProviderCandidateSchema,
  circuitBreakerStateSchema,
  clampNonNegInt,
  cleanupShadowTree,
  clonePendingQuestion,
  cloneProviderLedger,
  cloneRouteHealth,
  compileArchitectureLessonsSection,
  computeCpuPercent,
  computeSwarmSummaryView,
  countRepoFilesCached,
  createAutoDispatchModule,
  createHumanLoopModule,
  createPromptModule,
  createPromptService,
  createRouterModule,
  createShadowVerifyModule,
  createStoreBoardModule,
  createSwarmDispatchMessage,
  createTelemetrySseModule,
  createWslExt4Worktree,
  defaultAgentEnvSchema,
  detectShadowVerifyCommand,
  evaluateSessionWatchdog,
  evaluateTaskForSwarm,
  execDualEngineCommand,
  exportWslExt4ChangesToStaging,
  externalAgentKindSchema,
  extractApplyPatchPaths,
  extractNotebookCitations,
  extractQuestionSummary,
  extractScreenshots,
  extractTarArchiveToDir,
  findBundledPwsh7,
  formatAvailableAgentsHint,
  formatMemberStateTag,
  formatNotebookCapabilityHint,
  formatOwnedPathsList,
  formatPlanProgressLines,
  formatRuntimeEnvLabel,
  formatStateContext,
  getWslExt4FileDiff,
  handoffModeSchema,
  handoffStatusSchema,
  importFromCcSwitchDb,
  inject,
  installCoordinatorPrompt,
  installOwnedPathsGuard,
  installStopGateViaGateway,
  installWorkerPrompt,
  isBuildArtifactPath,
  isCommandWslCompatible,
  isLikelyTestToolCall,
  isPathOutsideOwnedPaths,
  isPendingQuestionResult,
  isTaskReady,
  isTimedOutQuestionError,
  isValidMemberName,
  isWslPlatform,
  killChildProcessTree as killExternalCliProcessTree,
  listAvailableModels,
  listRollbackEntries,
  liveTelemetryFrameSchema,
  liveWorkerActionSchema,
  liveWorkerPhaseSchema,
  liveWorkerTelemetrySchema,
  markRollbackInEntries,
  maskApiKey,
  matchesAllowlist,
  memberMatchesMention,
  memberRoleSchema,
  memberStateSchema,
  mergeAndFilterUnreadPosts,
  mergePlanTasks,
  modelRouteSchema,
  modelTierSchema,
  mountCoordinatorPromptText,
  mountWorkerProtocolText,
  name,
  normalizePromptMode,
  normalizePwsh7QuotedCommand,
  parseAgentRuntimeSpec,
  parseBoardTag,
  parseCliStreamEvent,
  parseHandoffInput,
  parseMentions,
  parseRouteSpec,
  pendingQuestionOptionSchema,
  pendingQuestionStateSchema,
  planTaskSchema,
  postMessageArgsSchema,
  previewWslExt4Diff,
  probeAvailableAgents,
  probePwshEnvironment,
  probeWslEnvironment,
  providerLedgerEntrySchema,
  providerTariffSchema,
  pwshEnvironmentStatusSchema,
  readBoardArgsSchema,
  readRollbackEntry,
  readVolatile,
  registerSwarmTools,
  registerTelemetrySseRoute,
  removeWslExt4Worktree,
  renderChineseStatus,
  renderMarkdownExport,
  resolveManagedWorktreeRoots,
  resolveRouteTariff,
  resolveShadowTreePath,
  resolveWorktreesBaseDir,
  rollbackEntrySchema,
  rosterMemberPatchSchema,
  rosterMemberSchema,
  rosterSnapshotRecordSchema,
  roundBudgetPct,
  roundRatio,
  roundUsd,
  routeHealthSnapshotSchema,
  routeKeyOf,
  routeProbeResultSchema,
  routingPresetSchema,
  routingTierSchema,
  runRouteProbes,
  scrubExternalEnv,
  scrubVerifyEnv,
  shadowVerifyPhaseSchema,
  shadowVerifyStatusSchema,
  shouldAutoBoostTask,
  shouldWakeMember,
  smartPruneCommandOutput,
  snapshotDirtyFiles,
  swarmActionSchema,
  swarmDeltaRecordSchema,
  swarmMetricsDeltaSchema,
  swarmMetricsSchema,
  swarmPlanInputItemSchema,
  swarmProjectionDefinition,
  swarmStateViewSchema,
  swarmSummaryProjectionDefinition,
  swarmSummaryViewSchema,
  swarmToolArgsSchema,
  swarmWaitArgsSchema,
  sweepWatchdogRoots,
  syncTriageExtras,
  systemLoadPressureSchema,
  systemLoadSnapshotSchema,
  taskStatusSchema,
  tokenTotalsSchema,
  triageInboxItemSchema,
  triageInboxKindSchema,
  triageInboxStageSchema,
  trimToBalancedTurnBoundary,
  truncateText,
  validateSqliteDbPath,
  verifyAndLand,
  verifyAndLandBatch,
  wakeModeSchema,
  windowsPathToWslPath,
  withRepoLock,
  workerContextModeSchema,
  workerRoleSchema,
  workerSwarmActionSchema,
  workerSwarmToolArgsSchema,
  workerTokenUsageSchema,
  workspaceModeSchema,
  writeBoardRecord,
  writeDeltaRecord,
  writeRosterSnapshot,
  wslEnvironmentStatusSchema,
  wslPathToWindowsPath
};
//# sourceMappingURL=index.js.map
