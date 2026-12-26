// src/kernel/types.ts
var HOOK_PHASE_ORDER = Object.freeze({
  guard: 0,
  policy: 10,
  bridge: 20,
  telemetry: 30
});

// src/kernel/hook-gateway.ts
var DSH_MANAGED_EVENTS = [
  // 6 Waterfall events (last arg is `next`; `llm/stream` is strictly synchronous!)
  "agent/pre-step",
  "agent/request-error",
  "tools/execute",
  "user-questions/request",
  "approval/request",
  "llm/stream",
  // 2 Serial events (awaited sequentially; errors propagate to Cordis)
  "agent/created",
  "agent/turn-stopping",
  // 7 Broadcast / emit events (error-isolated fan-out)
  "agent/disposed",
  "agent/status",
  "agent/error",
  "agent/inbox/claimed",
  "agent/assistant-stream",
  "tools/result",
  "session/event"
];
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
export {
  DSH_MANAGED_EVENTS,
  DshHookGateway
};
//# sourceMappingURL=hooks.js.map
