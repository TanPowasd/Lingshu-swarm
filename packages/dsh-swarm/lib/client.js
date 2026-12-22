window.__ModuleLoader__.load({ id: "dsh-swarm", factory: (require) => { const module = { exports: {} }; const exports = module.exports;
"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/client.tsx
var client_exports = {};
__export(client_exports, {
  EnvDrawer: () => EnvDrawer,
  SwarmPanel: () => SwarmPanel,
  TriageInbox: () => TriageInbox,
  apply: () => apply,
  createTelemetryStore: () => createTelemetryStore,
  inject: () => inject
});
module.exports = __toCommonJS(client_exports);
var import_react7 = require("react");

// src/ui/HiveDagView.tsx
var import_react = require("react");
var import_jsx_runtime = require("react/jsx-runtime");
var BEE_W = 22;
var BEE_H = 18;
var BEE_HUE_PALETTE = [12, 150, 262, 330, 196, 228, 96, 28, 290, 175, 350, 60];
var BEE_N4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
var beeLayersCache = /* @__PURE__ */ new Map();
function hashBeeName(s) {
  let a = 7;
  for (const ch of s) {
    a = a * 31 + ch.charCodeAt(0) >>> 0;
  }
  return a;
}
function beeHueOf(name, isQueen) {
  if (isQueen || name === "coordinator") return 46;
  return BEE_HUE_PALETTE[hashBeeName(name) % BEE_HUE_PALETTE.length];
}
function hslToHex(h, s, l) {
  const hue = (h % 360 + 360) % 360;
  const sat = s / 100;
  const lit = l / 100;
  const a = sat * Math.min(lit, 1 - lit);
  const f = (n) => {
    const k = (n + hue / 30) % 12;
    const v = lit - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)));
    return Math.round(v * 255).toString(16).padStart(2, "0");
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}
function shiftHue(h, target, amt) {
  const d = (target - h + 540) % 360 - 180;
  return h + d * amt;
}
function buildBeeRamp(hue) {
  return {
    spec: hslToHex(shiftHue(hue, 55, 0.28), 96, 90),
    hi: hslToHex(shiftHue(hue, 55, 0.18), 90, 74),
    mid: hslToHex(hue, 78, 60),
    sh: hslToHex(shiftHue(hue, 265, 0.22), 58, 44),
    ol: hslToHex(shiftHue(hue, 265, 0.35), 42, 19),
    skh: hslToHex(shiftHue(hue, 265, 0.15), 20, 30),
    sk: hslToHex(shiftHue(hue, 265, 0.3), 24, 18),
    skd: hslToHex(shiftHue(hue, 265, 0.45), 32, 10)
  };
}
function compilePixelGrid(grid) {
  const byColor = /* @__PURE__ */ new Map();
  for (let y = 0; y < BEE_H; y++) {
    let x = 0;
    while (x < BEE_W) {
      const col = grid[y * BEE_W + x];
      if (!col) {
        x += 1;
        continue;
      }
      let run = 1;
      while (x + run < BEE_W && grid[y * BEE_W + x + run] === col) run += 1;
      let list = byColor.get(col);
      if (!list) {
        list = [];
        byColor.set(col, list);
      }
      list.push(`M${x} ${y}h${run}v1h-${run}z`);
      x += run;
    }
  }
  const out = [];
  for (const [fill, segs] of byColor.entries()) {
    out.push({ fill, d: segs.join("") });
  }
  return out;
}
function expandWingRows(spec) {
  const pts = [];
  for (const [y, x0, x1] of spec) {
    for (let x = x0; x <= x1; x++) pts.push([x, y]);
  }
  return pts;
}
function paintWingGrid(pts, glint) {
  const grid = new Array(BEE_W * BEE_H).fill(null);
  const set = new Set(pts.map(([x, y]) => `${x},${y}`));
  const interior = [];
  for (const [x, y] of pts) {
    if (x < 0 || y < 0 || x >= BEE_W || y >= BEE_H) continue;
    const edge = BEE_N4.some(([dx, dy]) => !set.has(`${x + dx},${y + dy}`));
    grid[y * BEE_W + x] = edge ? "rgba(140,160,192,0.9)" : "rgba(255,255,255,0.72)";
    if (!edge) interior.push([x, y]);
  }
  if (glint && interior.length > 0) {
    interior.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    const [gx, gy] = interior[0];
    grid[gy * BEE_W + gx] = "#FFFFFF";
  }
  return compilePixelGrid(grid);
}
function getBeeSvgLayers(name, isQueen, state) {
  const queen = isQueen || name === "coordinator";
  const hue = beeHueOf(name, queen);
  const landed = state === "paused" || state === "killed" || state === "landed";
  const asleep = state === "paused";
  const key = `${hue}|${queen ? 1 : 0}|${landed ? 1 : 0}|${asleep ? 1 : 0}`;
  const cached = beeLayersCache.get(key);
  if (cached) return cached;
  if (beeLayersCache.size > 512) beeLayersCache.clear();
  const R = buildBeeRamp(hue);
  const grid = new Array(BEE_W * BEE_H).fill(null);
  const plot = (x, y, col) => {
    if (x < 0 || y < 0 || x >= BEE_W || y >= BEE_H) return;
    grid[y * BEE_W + x] = col;
  };
  const cx = 11;
  const cy = 10.5;
  const rx = 7.3;
  const ry = 4.8;
  const inside = (x, y) => {
    const nx = (x + 0.5 - cx) / rx;
    const ny = (y + 0.5 - cy) / ry;
    return nx * nx + ny * ny <= 1;
  };
  const stripe = (x, y) => {
    const ny = (y + 0.5 - cy) / ry;
    const u = x + 0.5 + 1.15 * ny * ny;
    return u > 10.6 && u < 12.5 || u > 14.3 && u < 16.1 || u > 17.9;
  };
  const lLen = Math.hypot(-0.42, -0.62, 0.66);
  const lx = -0.42 / lLen;
  const ly = -0.62 / lLen;
  const lz = 0.66 / lLen;
  for (let y = 0; y < BEE_H; y++) {
    for (let x = 0; x < BEE_W; x++) {
      if (!inside(x, y)) continue;
      const nx = (x + 0.5 - cx) / rx;
      const ny = (y + 0.5 - cy) / ry;
      const rr = Math.min(1, nx * nx + ny * ny);
      const nz = Math.sqrt(1 - rr);
      const intensity = nx * lx + ny * ly + nz * lz;
      if (stripe(x, y)) {
        plot(x, y, intensity > 0.8 ? R.skh : intensity > 0.3 ? R.sk : R.skd);
      } else {
        plot(x, y, intensity > 0.965 ? R.spec : intensity > 0.78 ? R.hi : intensity > 0.26 ? R.mid : R.sh);
      }
    }
  }
  for (let y = 0; y < BEE_H; y++) {
    for (let x = 0; x < BEE_W; x++) {
      if (inside(x, y)) continue;
      const nbs = BEE_N4.filter(([dx, dy]) => inside(x + dx, y + dy));
      if (nbs.length === 0) continue;
      const nx = (x + 0.5 - cx) / rx;
      const ny = (y + 0.5 - cy) / ry;
      const nLen = Math.hypot(nx, ny) || 1;
      const d = nx / nLen * lx + ny / nLen * ly;
      const nextToStripe = nbs.some(([dx, dy]) => stripe(x + dx, y + dy));
      plot(x, y, d > 0.5 && !nextToStripe ? R.sh : R.ol);
    }
  }
  plot(19, 10, R.ol);
  plot(20, 10, R.ol);
  if (asleep) {
    plot(6, 10, R.ol);
    plot(7, 10, R.ol);
  } else {
    plot(6, 9, "#FFFFFF");
    plot(7, 9, R.skd);
    plot(6, 10, R.skd);
    plot(7, 10, R.skd);
  }
  plot(5, 11, "rgba(255,128,150,0.55)");
  plot(4, 11, "rgba(255,128,150,0.35)");
  if (queen) {
    const g1 = "#F7CE5B";
    const g2 = "#FFE9A6";
    const g3 = "#C98A2B";
    for (const [x, y] of [[5, 5], [6, 5], [7, 5], [8, 5], [9, 5]]) plot(x, y, g1);
    plot(5, 4, g2);
    plot(7, 4, g2);
    plot(9, 4, g2);
    plot(7, 3, g2);
    plot(5, 5, g3);
    plot(9, 5, g3);
    plot(7, 5, "#E4566A");
  } else {
    for (const [x, y] of [[7, 5], [6, 4], [5, 3]]) plot(x, y, R.ol);
    plot(4, 3, R.sk);
    for (const [x, y] of [[9, 5], [9, 4], [9, 3]]) plot(x, y, R.ol);
    plot(8, 2, R.sk);
  }
  if (asleep) {
    for (const [x, y] of [[0, 0], [1, 0], [2, 0], [3, 0], [2, 1], [1, 2], [0, 3], [1, 3], [2, 3], [3, 3]]) {
      plot(x, y, "#8C90A6");
    }
  }
  const backF0 = landed ? [] : paintWingGrid(expandWingRows([[1, 16, 17], [2, 16, 18], [3, 15, 18], [4, 15, 17], [5, 15, 16]]), false);
  const frontF0 = landed ? paintWingGrid(expandWingRows([[5, 14, 17], [6, 13, 18]]), true) : paintWingGrid(expandWingRows([[0, 13, 14], [1, 12, 15], [2, 11, 15], [3, 11, 14], [4, 11, 13], [5, 11, 12]]), true);
  const backF1 = landed ? [] : paintWingGrid(expandWingRows([[3, 16, 18], [4, 15, 19], [5, 16, 18]]), false);
  const frontF1 = landed ? [] : paintWingGrid(expandWingRows([[3, 13, 16], [4, 12, 17], [5, 12, 17], [6, 13, 15]]), true);
  const layers = {
    backF0,
    backF1,
    body: compilePixelGrid(grid),
    frontF0,
    frontF1
  };
  beeLayersCache.set(key, layers);
  return layers;
}
function getBeeAccentColor(name, isQueen) {
  return hslToHex(beeHueOf(name, isQueen), 78, 60);
}
function getBeeTileStyle(name, isQueen) {
  if (isQueen || name === "coordinator") {
    return {
      backgroundColor: "var(--sw-queen-tile)",
      backgroundImage: "var(--sw-queen-pattern)"
    };
  }
  return {
    background: `color-mix(in srgb, ${getBeeAccentColor(name, false)} 22%, var(--sw-bg-card))`
  };
}
function BeeGlyphPaths({
  name,
  isQueen = false,
  state = "working"
}) {
  const layers = getBeeSvgLayers(name, isQueen, state);
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
    layers.backF0.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("g", { className: "sw-bee-wing-f0", children: layers.backF0.map((r, i) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: r.d, fill: r.fill }, `b0-${i}`)) }),
    layers.backF1.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("g", { className: "sw-bee-wing-f1", children: layers.backF1.map((r, i) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: r.d, fill: r.fill }, `b1-${i}`)) }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("g", { children: layers.body.map((r, i) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: r.d, fill: r.fill }, `body-${i}`)) }),
    layers.frontF0.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("g", { className: "sw-bee-wing-f0", children: layers.frontF0.map((r, i) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: r.d, fill: r.fill }, `f0-${i}`)) }),
    layers.frontF1.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("g", { className: "sw-bee-wing-f1", children: layers.frontF1.map((r, i) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: r.d, fill: r.fill }, `f1-${i}`)) })
  ] });
}
function PixelBee({
  name,
  state = "working",
  isQueen = false,
  scale = 1,
  bobbing = false,
  className
}) {
  const cls = [
    "sw-bee-svg",
    state === "working" || state === "blocked" ? "sw-bee-working" : "",
    state === "waiting" ? "sw-bee-waiting" : "",
    state === "killed" ? "sw-bee-killed" : "",
    bobbing ? "sw-bee-bobbing" : "",
    className ?? ""
  ].filter(Boolean).join(" ");
  return /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
    "svg",
    {
      className: cls,
      viewBox: `0 0 ${BEE_W} ${BEE_H}`,
      width: BEE_W * scale,
      height: BEE_H * scale,
      shapeRendering: "crispEdges",
      "aria-hidden": "true",
      children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(BeeGlyphPaths, { name, isQueen, state })
    }
  );
}
function memberToBeeState(member, isReplaying = false, isActive = false, isBlocked = false) {
  if (member.state === "killed") return "killed";
  if (isBlocked) return "blocked";
  if (isActive || !isReplaying && member.state === "working") return "working";
  if (member.state === "stopped") return "paused";
  if (member.landed && member.state === "waiting") return "landed";
  return "waiting";
}
function formatRuntimeChip(agentRuntime, agentEnv) {
  const raw = agentRuntime?.trim() ?? "";
  const lower = raw.toLowerCase();
  const isWsl = lower.startsWith("wsl:") || agentEnv === "wsl";
  const spec = lower.startsWith("wsl:") ? raw.slice(4).trim() : raw;
  const specLower = spec.toLowerCase();
  if (!spec || specLower === "dsh") {
    if (!isWsl) return null;
    return { label: "WSL2 ext4", isWsl: true };
  }
  let base;
  if (specLower === "claude") base = "Claude";
  else if (specLower === "codex") base = "Codex";
  else if (specLower === "gemini") base = "Gemini";
  else if (specLower === "opencode") base = "OpenCode";
  else if (specLower.startsWith("acp:") || specLower === "acp") base = "ACP";
  else base = spec.length > 10 ? `${spec.slice(0, 9)}…` : spec;
  return {
    label: isWsl ? `${base} · WSL` : base,
    isWsl
  };
}
function estimateChipWidth(label) {
  let cols = 0;
  for (const ch of label) {
    cols += ch === "·" || ch === " " ? 3.2 : 4.5;
  }
  return Math.max(30, Math.ceil(cols + 8));
}
var TASK_STATUS_LABEL = {
  pending: "待办",
  in_progress: "进行中",
  verifying: "验收中",
  done: "已完成",
  blocked: "阻塞"
};
var ROLE_LABEL = {
  coordinator: "协调者",
  worker: "执行者",
  verifier: "验证者",
  critic: "攻坚专家"
};
var MEMBER_STATE_LABEL = {
  working: "工作中",
  waiting: "休眠等待",
  stopped: "已停驻",
  killed: "已终止"
};
var TAG_LABEL = {
  note: "普通",
  done: "完成",
  checkpoint: "检查点",
  blocked: "阻塞",
  stall: "停滞",
  claim: "认领",
  decision: "决策"
};
var SHADOW_PHASE_LABEL = {
  idle: "待命",
  applying: "影子应用补丁",
  verifying: "影子集成验证中",
  passed: "影子验证通过",
  failed: "影子验证未通过"
};
var CONTEXT_MODE_LABEL = {
  diff: "Diff 审查",
  fresh: "干净会话",
  fork: "分叉上下文"
};
function lookupTelemetry(map, memberName) {
  if (!map || !memberName) return void 0;
  if (Object.prototype.hasOwnProperty.call(map, memberName)) return map[memberName];
  const target = memberName.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(map, target)) return map[target];
  for (const key of Object.keys(map)) {
    if (key.toLowerCase() === target) return map[key];
  }
  return void 0;
}
function isTelemetryActive(telemetry) {
  if (!telemetry) return false;
  return telemetry.phase === "tool" || telemetry.phase === "thinking" || telemetry.phase === "streaming" || telemetry.currentTool !== null;
}
function isShadowActiveFor(shadowVerify, memberName) {
  if (!shadowVerify || !memberName) return false;
  if (shadowVerify.member.toLowerCase() !== memberName.toLowerCase()) return false;
  return shadowVerify.phase === "applying" || shadowVerify.phase === "verifying";
}
function isShadowVisibleFor(shadowVerify, memberName) {
  if (!shadowVerify || !memberName) return false;
  if (shadowVerify.member.toLowerCase() !== memberName.toLowerCase()) return false;
  return shadowVerify.phase !== "idle";
}
function canPreviewLandMember(member) {
  return Boolean(
    member && member.role !== "coordinator" && member.workspaceMode === "tree" && !member.landed && member.state !== "killed"
  );
}
function formatTelemetryPhase(telemetry) {
  if (telemetry.phase === "tool" || telemetry.currentTool) return "调用工具";
  if (telemetry.phase === "streaming") return "生成输出";
  if (telemetry.phase === "thinking") return "思考规划";
  return "待命";
}
function formatElapsedCompact(startedAt, nowMs) {
  if (!startedAt || !Number.isFinite(startedAt) || startedAt <= 0) return "";
  const secs = Math.max(0, Math.floor((nowMs - startedAt) / 1e3));
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  return `${mins}m${secs % 60}s`;
}
function formatActionDuration(startedAt, finishedAt, nowMs) {
  const end = finishedAt && finishedAt >= startedAt ? finishedAt : nowMs;
  const ms = Math.max(0, end - startedAt);
  if (ms < 1e3) return `${Math.round(ms)}ms`;
  return `${(ms / 1e3).toFixed(ms < 1e4 ? 1 : 0)}s`;
}
function formatBoostBadge(member, taskBoosted) {
  if (member?.tier === "boost") {
    if (member.boostEffective === true) {
      return {
        text: "Boost 已生效",
        cls: "sw-hv-badge sw-hv-badge-boost",
        title: "已实际切换至 Boost 强模型"
      };
    }
    if (member.boostEffective === false) {
      return {
        text: "Boost 回退默认",
        cls: "sw-hv-badge sw-hv-badge-warn",
        title: "未找到可用 Boost 强模型，当前已回退默认模型"
      };
    }
    return {
      text: "Boost 升档",
      cls: "sw-hv-badge sw-hv-badge-boost",
      title: "已标记为 Boost 档位"
    };
  }
  if (taskBoosted) {
    return {
      text: "Boost 攻坚",
      cls: "sw-hv-badge sw-hv-badge-boost",
      title: "任务已升档至 Boost 攻坚"
    };
  }
  return null;
}
function shadowBadgeClass(phase) {
  switch (phase) {
    case "passed":
      return "sw-hv-badge sw-hv-badge-ok";
    case "failed":
      return "sw-hv-badge sw-hv-badge-danger";
    case "applying":
    case "verifying":
      return "sw-hv-badge sw-hv-badge-verify";
    default:
      return "sw-hv-badge";
  }
}
function useLiveNowTick(active) {
  const [nowMs, setNowMs] = (0, import_react.useState)(() => Date.now());
  (0, import_react.useEffect)(() => {
    if (!active || typeof window === "undefined") return void 0;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 1e3);
    return () => window.clearInterval(timer);
  }, [active]);
  return nowMs;
}
function HiveOverflowMenu({
  items,
  ariaLabel,
  resetKey,
  upward = false,
  onOpenChange
}) {
  const [open, setOpen] = (0, import_react.useState)(false);
  const wrapRef = (0, import_react.useRef)(null);
  const triggerRef = (0, import_react.useRef)(null);
  const menuRef = (0, import_react.useRef)(null);
  const focusTargetRef = (0, import_react.useRef)(null);
  const menuId = (0, import_react.useId)();
  const hasActionableItem = items.some((entry) => entry.kind === "item");
  (0, import_react.useEffect)(() => {
    onOpenChange?.(open);
  }, [open, onOpenChange]);
  (0, import_react.useEffect)(() => () => {
    onOpenChange?.(false);
  }, [onOpenChange]);
  (0, import_react.useEffect)(() => {
    setOpen(false);
  }, [resetKey]);
  (0, import_react.useEffect)(() => {
    if (!open || !focusTargetRef.current) return;
    const target = focusTargetRef.current;
    focusTargetRef.current = null;
    const menuEl = menuRef.current;
    if (!menuEl) return;
    const buttons = Array.from(
      menuEl.querySelectorAll('[role="menuitem"]:not(:disabled)')
    );
    if (buttons.length === 0) return;
    const el = target === "last" ? buttons[buttons.length - 1] : buttons[0];
    el?.focus();
  }, [open]);
  (0, import_react.useEffect)(() => {
    if (!open || typeof document === "undefined") return void 0;
    const onPointerDown = (e) => {
      const target = e.target;
      if (target && wrapRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onWrapKeyDown = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const wrapEl = wrapRef.current;
    document.addEventListener("pointerdown", onPointerDown);
    wrapEl?.addEventListener("keydown", onWrapKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      wrapEl?.removeEventListener("keydown", onWrapKeyDown);
    };
  }, [open]);
  if (!hasActionableItem) return null;
  const openWithFocus = (target) => {
    focusTargetRef.current = target;
    setOpen(true);
  };
  const handleMenuKeyDown = (e) => {
    const menuEl = menuRef.current;
    if (!menuEl) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
      return;
    }
    if (e.key === "Tab") {
      setOpen(false);
      return;
    }
    const buttons = Array.from(
      menuEl.querySelectorAll('[role="menuitem"]:not(:disabled)')
    );
    if (buttons.length === 0) return;
    const currIdx = buttons.indexOf(document.activeElement);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      buttons[(currIdx + 1 + buttons.length) % buttons.length]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      buttons[(currIdx - 1 + buttons.length) % buttons.length]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      buttons[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      buttons[buttons.length - 1]?.focus();
    }
  };
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { ref: wrapRef, className: "sw-menu-wrap sw-menu-wrap-end", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
      "button",
      {
        ref: triggerRef,
        type: "button",
        className: "sw-menu-trigger",
        "aria-haspopup": "menu",
        "aria-expanded": open,
        "aria-controls": menuId,
        "aria-label": ariaLabel,
        title: ariaLabel,
        onClick: () => {
          if (open) {
            setOpen(false);
          } else {
            openWithFocus("first");
          }
        },
        onKeyDown: (e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            openWithFocus("first");
          } else if (!open && e.key === "ArrowUp") {
            e.preventDefault();
            openWithFocus("last");
          }
        },
        children: "···"
      }
    ),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
      "div",
      {
        ref: menuRef,
        id: menuId,
        role: "menu",
        hidden: !open,
        "aria-label": ariaLabel,
        className: `sw-menu-popover ${upward ? "sw-menu-popover-up" : ""}`.trim(),
        onKeyDown: handleMenuKeyDown,
        children: items.map((entry) => {
          if (entry.kind === "sep") {
            return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { role: "separator", className: "sw-menu-sep" }, entry.key);
          }
          const variantCls = entry.variant === "boost" ? "sw-menu-item-boost" : entry.variant === "unland" ? "sw-menu-item-unland" : entry.variant === "danger" ? "sw-menu-item-danger" : "";
          return /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
            "button",
            {
              type: "button",
              role: "menuitem",
              tabIndex: open ? 0 : -1,
              disabled: entry.disabled,
              className: `sw-menu-item ${variantCls}`.trim(),
              onClick: () => {
                setOpen(false);
                entry.onSelect();
              },
              children: entry.label
            },
            entry.key
          );
        })
      }
    )
  ] });
}
function ShadowVerifyInlineCard({ status }) {
  const isRunning = status.phase === "applying" || status.phase === "verifying";
  const tail = status.tailLines?.slice(-4) ?? [];
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
    "div",
    {
      className: `sw-hv-shadow-card ${isRunning ? "sw-verify-bar-active" : ""}`.trim(),
      role: "status",
      "aria-live": "polite",
      children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-hv-shadow-head", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: shadowBadgeClass(status.phase), children: SHADOW_PHASE_LABEL[status.phase] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "sw-hv-mono sw-hv-shadow-member", children: [
            "@",
            status.member
          ] }),
          status.landId && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "sw-hv-mono sw-hv-shadow-meta", children: status.landId })
        ] }),
        status.command && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "sw-hv-shadow-cmd sw-hv-mono", title: status.command, children: status.command }),
        status.summary && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "sw-hv-shadow-summary", children: status.summary }),
        tail.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("pre", { className: "sw-hv-shadow-tail", children: tail.join("\n") })
      ]
    }
  );
}
function MemberLiveDrawer({
  telemetry
}) {
  const active = isTelemetryActive(telemetry);
  const nowMs = useLiveNowTick(active);
  if (!telemetry) {
    return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "sw-hv-live-panel", "aria-label": "成员实时动态", children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "sw-hv-live-empty", children: "暂无实时遥测数据（等待成员开始执行工具或 SSE 连接就绪）。" }) });
  }
  const elapsed = active ? formatElapsedCompact(telemetry.turnStartedAt, nowMs) : "";
  const recent = telemetry.recentActions.slice(-5).reverse();
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-hv-live-panel", "aria-label": `成员 ${telemetry.member} 实时动态`, children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-hv-live-head", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: `sw-hv-live-dot ${active ? "sw-hv-live-dot-active" : ""}`.trim(), "aria-hidden": "true" }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "sw-hv-live-phase", children: formatTelemetryPhase(telemetry) }),
      telemetry.step > 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "sw-hv-badge sw-hv-badge-telemetry sw-hv-mono", children: [
        "第 ",
        telemetry.step,
        " 步"
      ] }),
      elapsed && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "sw-hv-live-elapsed sw-hv-mono", children: elapsed }),
      telemetry.oscillationCount >= 2 && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "sw-hv-badge sw-hv-badge-warn", children: [
        "连续重试 ",
        telemetry.oscillationCount
      ] })
    ] }),
    (telemetry.currentTool || telemetry.targetSummary) && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-hv-live-current", children: [
      telemetry.currentTool && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "sw-hv-live-tool sw-hv-mono", children: telemetry.currentTool }),
      telemetry.targetSummary && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "sw-hv-live-target", title: telemetry.targetSummary, children: telemetry.targetSummary })
    ] }),
    recent.length > 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("ul", { className: "sw-hv-live-list", children: recent.map((act, idx) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("li", { className: "sw-hv-live-item", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
        "span",
        {
          className: `sw-hv-live-mark ${act.ok === false ? "sw-hv-live-mark-err" : act.ok === true ? "sw-hv-live-mark-ok" : ""}`.trim(),
          "aria-label": act.ok === false ? "失败" : act.ok === true ? "成功" : "执行中",
          children: act.ok === false ? "×" : act.ok === true ? "✓" : "·"
        }
      ),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "sw-hv-mono sw-hv-live-item-tool", children: act.tool }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "sw-hv-live-item-target", title: act.targetSummary, children: act.targetSummary || "—" }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "sw-hv-mono sw-hv-live-item-dur", children: formatActionDuration(act.startedAt, act.finishedAt, nowMs) })
    ] }, `${act.startedAt}-${act.tool}-${idx}`)) }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "sw-hv-live-empty", children: "暂无最近工具记录。" })
  ] });
}
function MemberSteerInline({
  memberName,
  onSteerMember,
  onClose
}) {
  const [draft, setDraft] = (0, import_react.useState)("");
  const [sending, setSending] = (0, import_react.useState)(false);
  const [error, setError] = (0, import_react.useState)(null);
  const inputRef = (0, import_react.useRef)(null);
  (0, import_react.useEffect)(() => {
    inputRef.current?.focus();
  }, [memberName]);
  const submit = async () => {
    const trimmed = draft.trim();
    if (!trimmed || sending) return;
    setSending(true);
    setError(null);
    try {
      await onSteerMember(memberName, trimmed);
      setDraft("");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "发送插话失败");
    } finally {
      setSending(false);
    }
  };
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-hv-steer-box", "aria-label": `向 @${memberName} 插话改向`, children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-hv-steer-row", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
        "input",
        {
          ref: inputRef,
          type: "text",
          className: "sw-hv-steer-input",
          value: draft,
          disabled: sending,
          placeholder: `向 @${memberName} 发送插话改向指令…`,
          onChange: (e) => setDraft(e.target.value),
          onKeyDown: (e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === "Enter") {
              e.preventDefault();
              void submit();
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              onClose();
            }
          }
        }
      ),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
        "button",
        {
          type: "button",
          className: "sw-hv-btn sw-hv-btn-accent",
          disabled: sending || !draft.trim(),
          onClick: () => void submit(),
          children: sending ? "发送中…" : "发送"
        }
      ),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "sw-hv-btn", disabled: sending, onClick: onClose, children: "取消" })
    ] }),
    error && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "sw-hv-steer-err", role: "alert", children: error })
  ] });
}
function statusColorVar(status) {
  switch (status) {
    case "done":
      return "var(--sw-ok)";
    case "in_progress":
      return "var(--sw-role-worker)";
    case "verifying":
      return "var(--sw-role-critic)";
    case "blocked":
      return "var(--sw-danger)";
    default:
      return "var(--sw-fg-muted)";
  }
}
function statusBadgeClass(status) {
  switch (status) {
    case "done":
      return "sw-hv-badge sw-hv-badge-ok";
    case "in_progress":
      return "sw-hv-badge sw-hv-badge-worker";
    case "verifying":
      return "sw-hv-badge sw-hv-badge-boost";
    case "blocked":
      return "sw-hv-badge sw-hv-badge-danger";
    default:
      return "sw-hv-badge";
  }
}
function roleBadgeClass(role) {
  switch (role) {
    case "coordinator":
      return "sw-hv-badge sw-hv-badge-gold";
    case "verifier":
      return "sw-hv-badge sw-hv-badge-ok";
    case "critic":
      return "sw-hv-badge sw-hv-badge-boost";
    default:
      return "sw-hv-badge sw-hv-badge-worker";
  }
}
function roleColorVar(role) {
  switch (role) {
    case "coordinator":
      return "var(--sw-role-coord)";
    case "verifier":
      return "var(--sw-role-verifier)";
    case "critic":
      return "var(--sw-role-critic)";
    default:
      return "var(--sw-role-worker)";
  }
}
function memberStateBadgeClass(memberState) {
  switch (memberState) {
    case "working":
      return "sw-hv-badge sw-hv-badge-ok";
    case "waiting":
      return "sw-hv-badge sw-hv-badge-accent";
    case "stopped":
      return "sw-hv-badge sw-hv-badge-warn";
    default:
      return "sw-hv-badge";
  }
}
function memberDotColor(memberState) {
  switch (memberState) {
    case "working":
      return "var(--sw-ok-dot)";
    case "waiting":
      return "var(--sw-accent)";
    case "stopped":
      return "var(--sw-warn-dot)";
    default:
      return "var(--sw-fg-faint)";
  }
}
function edgeTagColor(tag) {
  switch (tag) {
    case "done":
      return "var(--sw-ok)";
    case "blocked":
      return "var(--sw-danger)";
    case "stall":
      return "var(--sw-warn)";
    case "decision":
      return "var(--sw-role-critic)";
    case "checkpoint":
      return "var(--sw-accent)";
    default:
      return "var(--sw-role-coord)";
  }
}
function truncateVisual(text, maxCols) {
  let cols = 0;
  let out = "";
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    const weight = code > 11903 ? 2 : 1;
    if (cols + weight > maxCols) return `${out}…`;
    out += ch;
    cols += weight;
  }
  return out;
}
function shortenPath(p) {
  const normalized = p.replace(/\\/g, "/");
  const parts = normalized.split("/").filter(Boolean);
  if (parts.length <= 3) return p;
  return `…/${parts.slice(-3).join("/")}`;
}
function formatSnippet(text) {
  return text.replace(/\s+/g, " ").trim();
}
function usePrefersReducedMotion() {
  const [reduced, setReduced] = (0, import_react.useState)(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  });
  (0, import_react.useEffect)(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return void 0;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = (e) => setReduced(e.matches);
    setReduced(mq.matches);
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);
  return reduced;
}
function matchesMention(memberName, mention) {
  const name = memberName.toLowerCase();
  const target = mention.toLowerCase();
  if (target === "all" || target === name) return true;
  if (name.startsWith(`${target}-`)) {
    return /^\d+$/.test(name.slice(target.length + 1));
  }
  return false;
}
function DagIcon() {
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("svg", { width: "13", height: "13", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.9", strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("rect", { x: "2", y: "4", width: "6", height: "6", rx: "1.5" }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("rect", { x: "16", y: "3", width: "6", height: "6", rx: "1.5" }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("rect", { x: "16", y: "15", width: "6", height: "6", rx: "1.5" }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M8 7h4a2 2 0 0 1 2 2v6a2 2 0 0 0 2 2" }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M8 7h8" })
  ] });
}
function HexIcon() {
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("svg", { width: "13", height: "13", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.9", strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("polygon", { points: "12 2.5 20.5 7.2 20.5 16.8 12 21.5 3.5 16.8 3.5 7.2" }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("circle", { cx: "12", cy: "12", r: "2.6" })
  ] });
}
function SplitIcon() {
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("svg", { width: "13", height: "13", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.9", strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("rect", { x: "3", y: "4", width: "18", height: "16", rx: "2" }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("line", { x1: "12", y1: "4", x2: "12", y2: "20" })
  ] });
}
var DAG_NODE_W = 220;
var DAG_NODE_H = 78;
var DAG_LAYER_GAP = 62;
var DAG_ROW_GAP = 18;
var DAG_PAD = 22;
function computeDagLayout(plan) {
  if (plan.length === 0) {
    return {
      nodes: [],
      nodeById: /* @__PURE__ */ new Map(),
      edges: [],
      width: 320,
      height: 160,
      hasCycle: false,
      dependentsById: /* @__PURE__ */ new Map()
    };
  }
  const orderIndex = /* @__PURE__ */ new Map();
  const taskById = /* @__PURE__ */ new Map();
  for (let i = 0; i < plan.length; i++) {
    orderIndex.set(plan[i].id, i);
    taskById.set(plan[i].id, plan[i]);
  }
  const predsById = /* @__PURE__ */ new Map();
  const succsById = /* @__PURE__ */ new Map();
  const inDegree = /* @__PURE__ */ new Map();
  for (const t of plan) {
    predsById.set(t.id, []);
    succsById.set(t.id, []);
    inDegree.set(t.id, 0);
  }
  for (const t of plan) {
    const seen = /* @__PURE__ */ new Set();
    for (const depId of t.blockedBy ?? []) {
      if (depId === t.id || !taskById.has(depId) || seen.has(depId)) continue;
      seen.add(depId);
      predsById.get(t.id).push(depId);
      succsById.get(depId).push(t.id);
      inDegree.set(t.id, (inDegree.get(t.id) ?? 0) + 1);
    }
  }
  const layerMap = /* @__PURE__ */ new Map();
  const queue = plan.filter((t) => (inDegree.get(t.id) ?? 0) === 0).map((t) => t.id);
  for (const id of queue) layerMap.set(id, 0);
  const visited = /* @__PURE__ */ new Set();
  while (queue.length > 0) {
    const id = queue.shift();
    visited.add(id);
    const currLayer = layerMap.get(id) ?? 0;
    for (const nextId of succsById.get(id) ?? []) {
      const prevLayer = layerMap.get(nextId) ?? 0;
      if (currLayer + 1 > prevLayer) layerMap.set(nextId, currLayer + 1);
      const deg = (inDegree.get(nextId) ?? 1) - 1;
      inDegree.set(nextId, deg);
      if (deg === 0) queue.push(nextId);
    }
  }
  const hasCycle = visited.size < plan.length;
  let maxAcyclicLayer = 0;
  for (const l of layerMap.values()) {
    if (l > maxAcyclicLayer) maxAcyclicLayer = l;
  }
  const cycleLayer = visited.size === 0 ? 0 : maxAcyclicLayer + 1;
  const cycleSet = /* @__PURE__ */ new Set();
  for (const t of plan) {
    if (!visited.has(t.id)) {
      cycleSet.add(t.id);
      layerMap.set(t.id, cycleLayer);
    }
  }
  const maxLayer = hasCycle ? cycleLayer : maxAcyclicLayer;
  const buckets = Array.from({ length: maxLayer + 1 }, () => []);
  for (const t of plan) {
    buckets[layerMap.get(t.id) ?? 0].push(t);
  }
  const rowPos = /* @__PURE__ */ new Map();
  for (let l = 0; l <= maxLayer; l++) {
    const bucket = buckets[l];
    if (l > 0) {
      bucket.sort((a, b) => {
        const pa = predsById.get(a.id) ?? [];
        const pb = predsById.get(b.id) ?? [];
        const ba = pa.length > 0 ? pa.reduce((s, id) => s + (rowPos.get(id) ?? 0), 0) / pa.length : Number.POSITIVE_INFINITY;
        const bb = pb.length > 0 ? pb.reduce((s, id) => s + (rowPos.get(id) ?? 0), 0) / pb.length : Number.POSITIVE_INFINITY;
        if (ba !== bb) return ba - bb;
        return (orderIndex.get(a.id) ?? 0) - (orderIndex.get(b.id) ?? 0);
      });
    } else {
      bucket.sort((a, b) => (orderIndex.get(a.id) ?? 0) - (orderIndex.get(b.id) ?? 0));
    }
    bucket.forEach((t, idx) => rowPos.set(t.id, idx));
  }
  const maxRows = buckets.reduce((m, b) => Math.max(m, b.length), 1);
  const totalHeight = DAG_PAD * 2 + maxRows * DAG_NODE_H + Math.max(0, maxRows - 1) * DAG_ROW_GAP;
  const totalWidth = DAG_PAD * 2 + (maxLayer + 1) * DAG_NODE_W + maxLayer * DAG_LAYER_GAP;
  const nodes = [];
  const nodeById = /* @__PURE__ */ new Map();
  for (let l = 0; l <= maxLayer; l++) {
    const bucket = buckets[l];
    const colHeight = bucket.length * DAG_NODE_H + Math.max(0, bucket.length - 1) * DAG_ROW_GAP;
    const startY = Math.round((totalHeight - colHeight) / 2);
    const x = DAG_PAD + l * (DAG_NODE_W + DAG_LAYER_GAP);
    bucket.forEach((task, row) => {
      const y = startY + row * (DAG_NODE_H + DAG_ROW_GAP);
      const node = { task, layer: l, row, x, y, inCycle: cycleSet.has(task.id) };
      nodes.push(node);
      nodeById.set(task.id, node);
    });
  }
  const edges = [];
  for (const t of plan) {
    const to = nodeById.get(t.id);
    if (!to) continue;
    for (const depId of predsById.get(t.id) ?? []) {
      const from = nodeById.get(depId);
      if (!from) continue;
      const isCycle = from.layer >= to.layer || from.inCycle && to.inCycle;
      edges.push({
        id: `${depId}->${t.id}`,
        from,
        to,
        status: from.task.status,
        isCycle
      });
    }
  }
  return {
    nodes,
    nodeById,
    edges,
    width: totalWidth,
    height: totalHeight,
    hasCycle,
    dependentsById: succsById
  };
}
function buildDagEdgePath(edge) {
  if (edge.isCycle && edge.from.layer >= edge.to.layer) {
    const x12 = edge.from.x + DAG_NODE_W / 2;
    const y12 = edge.from.y + DAG_NODE_H;
    const x22 = edge.to.x + DAG_NODE_W / 2;
    const y22 = edge.to.y + DAG_NODE_H;
    const drop = Math.max(36, Math.abs(x12 - x22) * 0.16);
    return `M ${x12} ${y12} C ${x12} ${y12 + drop}, ${x22} ${y22 + drop}, ${x22} ${y22 + 2}`;
  }
  const x1 = edge.from.x + DAG_NODE_W;
  const y1 = edge.from.y + DAG_NODE_H / 2;
  const x2 = edge.to.x - 2;
  const y2 = edge.to.y + DAG_NODE_H / 2;
  const dx = Math.max(28, (x2 - x1) * 0.48);
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}
function TaskDagPanel({
  state,
  compact,
  liveTelemetry,
  shadowVerify,
  onOpenSession,
  onBoostTask,
  onFilterMember,
  onPreviewLand,
  onSteerMember
}) {
  const [selectedId, setSelectedId] = (0, import_react.useState)(null);
  const [zoom, setZoom] = (0, import_react.useState)(1);
  const [fitMode, setFitMode] = (0, import_react.useState)(true);
  const [viewportWidth, setViewportWidth] = (0, import_react.useState)(0);
  const [steerOpen, setSteerOpen] = (0, import_react.useState)(false);
  const [liveExpanded, setLiveExpanded] = (0, import_react.useState)(false);
  const [menuOpen, setMenuOpen] = (0, import_react.useState)(false);
  const viewportRef = (0, import_react.useRef)(null);
  const uid = (0, import_react.useId)().replace(/[^a-zA-Z0-9_-]/g, "");
  const markerDefault = `sw-dag-arr-default-${uid}`;
  const markerDone = `sw-dag-arr-done-${uid}`;
  const markerBlocked = `sw-dag-arr-blocked-${uid}`;
  const markerWarn = `sw-dag-arr-warn-${uid}`;
  const markerAccent = `sw-dag-arr-accent-${uid}`;
  const layout = (0, import_react.useMemo)(() => computeDagLayout(state.plan), [state.plan]);
  (0, import_react.useEffect)(() => {
    const el = viewportRef.current;
    if (!el || typeof window === "undefined") return void 0;
    const updateWidth = () => {
      const next = el.clientWidth;
      if (next > 0) setViewportWidth(next);
    };
    updateWidth();
    if (typeof ResizeObserver === "function") {
      const ro = new ResizeObserver(updateWidth);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener("resize", updateWidth);
    return () => window.removeEventListener("resize", updateWidth);
  }, [state.plan.length]);
  const fitZoom = (0, import_react.useMemo)(() => {
    if (viewportWidth <= 0 || layout.width <= 0) return 1;
    const avail = Math.max(200, viewportWidth - 16);
    return Math.min(1, Math.max(0.35, Math.floor(avail / layout.width * 100) / 100));
  }, [viewportWidth, layout.width]);
  const effectiveZoom = fitMode ? fitZoom : zoom;
  const memberByName = (0, import_react.useMemo)(() => {
    const map = /* @__PURE__ */ new Map();
    for (const m of state.members) map.set(m.name.toLowerCase(), m);
    return map;
  }, [state.members]);
  (0, import_react.useEffect)(() => {
    if (selectedId && !layout.nodeById.has(selectedId)) {
      setSelectedId(null);
    }
  }, [layout.nodeById, selectedId]);
  (0, import_react.useEffect)(() => {
    setSteerOpen(false);
    if (!selectedId) {
      setLiveExpanded(false);
      return;
    }
    const node = layout.nodeById.get(selectedId);
    const ownerTel = lookupTelemetry(liveTelemetry, node?.task.owner);
    setLiveExpanded(isTelemetryActive(ownerTel));
  }, [selectedId, layout.nodeById]);
  (0, import_react.useEffect)(() => {
    if (!selectedId || typeof window === "undefined") return void 0;
    const onKey = (e) => {
      if (e.defaultPrevented) return;
      if (e.key === "Escape") setSelectedId(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedId]);
  const selectedNode = selectedId ? layout.nodeById.get(selectedId) ?? null : null;
  const relatedIds = (0, import_react.useMemo)(() => {
    if (!selectedId) return null;
    const set = /* @__PURE__ */ new Set([selectedId]);
    const node = layout.nodeById.get(selectedId);
    if (node) {
      for (const dep of node.task.blockedBy ?? []) {
        if (layout.nodeById.has(dep)) set.add(dep);
      }
    }
    for (const next of layout.dependentsById.get(selectedId) ?? []) set.add(next);
    return set;
  }, [layout, selectedId]);
  if (state.plan.length === 0) {
    return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { className: "sw-hv-card", "aria-label": "Teamwork 任务依赖图", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-hv-card-head", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "sw-hv-card-title", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(DagIcon, {}),
          "任务依赖图"
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "sw-hv-card-count", children: "0 项任务" })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-hv-empty", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("svg", { width: "42", height: "28", viewBox: "0 0 64 40", fill: "none", stroke: "currentColor", strokeOpacity: "0.45", strokeWidth: "2", "aria-hidden": "true", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("rect", { x: "2", y: "12", width: "16", height: "16", rx: "4" }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("rect", { x: "46", y: "3", width: "16", height: "14", rx: "4" }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("rect", { x: "46", y: "23", width: "16", height: "14", rx: "4" }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M18 20 C30 20, 32 10, 46 10", strokeDasharray: "3 3" }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M18 20 C30 20, 32 30, 46 30", strokeDasharray: "3 3" })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { children: "暂无结构化任务依赖图" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: [
          "使用 ",
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: "/handoff --team" }),
          " 或由协调者录入计划后，此处将自动渲染分层 DAG 与验收详情。"
        ] })
      ] })
    ] });
  }
  const doneCount = state.plan.filter((t) => t.status === "done").length;
  const scaledW = Math.round(layout.width * effectiveZoom);
  const scaledH = Math.round(layout.height * effectiveZoom);
  const handleNodeKey = (e, id) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setSelectedId((curr) => curr === id ? null : id);
    }
  };
  const selectedOwnerMember = selectedNode?.task.owner ? memberByName.get(selectedNode.task.owner.toLowerCase()) : void 0;
  const selectedOwnerTelemetry = selectedNode?.task.owner ? lookupTelemetry(liveTelemetry, selectedNode.task.owner) : void 0;
  const selectedOwnerLive = isTelemetryActive(selectedOwnerTelemetry);
  const selectedBoostBadge = selectedNode ? formatBoostBadge(selectedOwnerMember, selectedNode.task.boosted) : null;
  const selectedShowShadow = selectedNode ? isShadowVisibleFor(shadowVerify, selectedNode.task.owner) : false;
  const selectedOwnerName = selectedNode?.task.owner;
  const dagCanPreviewLand = Boolean(onPreviewLand && canPreviewLandMember(selectedOwnerMember));
  const dagCanSteer = Boolean(selectedOwnerName && onSteerMember && selectedOwnerMember?.state !== "killed");
  const dagCanFilter = Boolean(selectedOwnerName && onFilterMember);
  const dagCanBoost = Boolean(selectedNode && onBoostTask && !selectedNode.task.boosted && selectedNode.task.status !== "done");
  const dagCanOpenSession = Boolean(selectedOwnerMember?.sessionId && onOpenSession);
  const dagPrimarySecond = selectedOwnerName ? dagCanPreviewLand ? "live" : dagCanSteer ? "steer" : dagCanFilter ? "filter" : null : null;
  const dagOverflowItems = [];
  if (selectedNode) {
    if (dagCanSteer && dagPrimarySecond !== "steer" && selectedOwnerName && onSteerMember) {
      dagOverflowItems.push({
        kind: "item",
        key: "steer",
        label: "插话改向",
        onSelect: () => setSteerOpen((v) => !v)
      });
    }
    if (dagCanFilter && dagPrimarySecond !== "filter" && selectedOwnerName && onFilterMember) {
      dagOverflowItems.push({
        kind: "item",
        key: "filter",
        label: "筛选此成员消息",
        onSelect: () => onFilterMember(selectedOwnerName)
      });
    }
    if (dagCanBoost && onBoostTask) {
      dagOverflowItems.push({
        kind: "item",
        key: "boost",
        label: "升档 Boost",
        variant: "boost",
        onSelect: () => onBoostTask(selectedNode.task.id)
      });
    }
    if (dagCanOpenSession && selectedOwnerMember?.sessionId && onOpenSession) {
      if (dagOverflowItems.length > 0) dagOverflowItems.push({ kind: "sep", key: "sep-session" });
      dagOverflowItems.push({
        kind: "item",
        key: "session",
        label: "查看会话（只读）",
        onSelect: () => onOpenSession(selectedOwnerMember.sessionId)
      });
    }
  }
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { className: `sw-hv-card sw-dag ${menuOpen ? "sw-hv-card-menu-open" : ""}`.trim(), "aria-label": "Teamwork 任务依赖图", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-hv-card-head", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "sw-hv-card-title", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(DagIcon, {}),
        "任务依赖图",
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "sw-hv-card-count", children: [
          doneCount,
          "/",
          state.plan.length,
          " 完成"
        ] }),
        layout.hasCycle && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "sw-hv-badge sw-hv-badge-warn", children: "存在环依赖" })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-dag-toolbar-right", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "button",
          {
            type: "button",
            className: "sw-hv-btn sw-hv-btn-icon",
            title: "缩小",
            "aria-label": "缩小依赖图",
            onClick: () => {
              const base = fitMode ? fitZoom : zoom;
              setFitMode(false);
              setZoom(Math.max(0.35, Number((base - 0.15).toFixed(2))));
            },
            children: "−"
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "sw-dag-zoom-label", children: [
          Math.round(effectiveZoom * 100),
          "%"
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "button",
          {
            type: "button",
            className: "sw-hv-btn sw-hv-btn-icon",
            title: "放大",
            "aria-label": "放大依赖图",
            onClick: () => {
              const base = fitMode ? fitZoom : zoom;
              setFitMode(false);
              setZoom(Math.min(1.6, Number((base + 0.15).toFixed(2))));
            },
            children: "+"
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "button",
          {
            type: "button",
            className: `sw-hv-btn ${fitMode ? "sw-hv-btn-accent" : ""}`.trim(),
            "aria-pressed": fitMode,
            onClick: () => {
              setFitMode(true);
              setZoom(1);
            },
            children: "适应"
          }
        )
      ] })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { ref: viewportRef, className: `sw-dag-viewport ${compact ? "sw-dag-viewport-compact" : ""}`, children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
      "svg",
      {
        className: "sw-dag-svg",
        width: scaledW,
        height: scaledH,
        viewBox: `0 0 ${layout.width} ${layout.height}`,
        role: "img",
        "aria-label": `任务依赖图，共 ${state.plan.length} 项任务`,
        children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("defs", { children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("marker", { id: markerDefault, viewBox: "0 0 8 8", refX: "7", refY: "4", markerWidth: "6", markerHeight: "6", orient: "auto-start-reverse", children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M0 1 L7 4 L0 7 Z", fill: "var(--sw-border-strong)" }) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("marker", { id: markerDone, viewBox: "0 0 8 8", refX: "7", refY: "4", markerWidth: "6", markerHeight: "6", orient: "auto-start-reverse", children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M0 1 L7 4 L0 7 Z", fill: "var(--sw-ok)" }) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("marker", { id: markerBlocked, viewBox: "0 0 8 8", refX: "7", refY: "4", markerWidth: "6", markerHeight: "6", orient: "auto-start-reverse", children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M0 1 L7 4 L0 7 Z", fill: "var(--sw-danger)" }) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("marker", { id: markerWarn, viewBox: "0 0 8 8", refX: "7", refY: "4", markerWidth: "6", markerHeight: "6", orient: "auto-start-reverse", children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M0 1 L7 4 L0 7 Z", fill: "var(--sw-warn)" }) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("marker", { id: markerAccent, viewBox: "0 0 8 8", refX: "7", refY: "4", markerWidth: "6", markerHeight: "6", orient: "auto-start-reverse", children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M0 1 L7 4 L0 7 Z", fill: "var(--sw-accent)" }) })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("g", { children: layout.edges.map((edge) => {
            const isRelated = selectedId !== null && (edge.from.task.id === selectedId || edge.to.task.id === selectedId);
            const isDim = selectedId !== null && !isRelated;
            const classes = ["sw-dag-edge"];
            let marker = `url(#${markerDefault})`;
            if (isRelated) {
              classes.push("sw-dag-edge-active");
              marker = `url(#${markerAccent})`;
            } else if (edge.isCycle) {
              classes.push("sw-dag-edge-cycle");
              marker = `url(#${markerWarn})`;
            } else if (edge.status === "done") {
              classes.push("sw-dag-edge-done");
              marker = `url(#${markerDone})`;
            } else if (edge.status === "blocked" || edge.to.task.status === "blocked") {
              classes.push("sw-dag-edge-blocked");
              marker = `url(#${markerBlocked})`;
            }
            if (isDim) classes.push("sw-dag-edge-dim");
            return /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
              "path",
              {
                className: classes.join(" "),
                d: buildDagEdgePath(edge),
                markerEnd: marker
              },
              edge.id
            );
          }) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("g", { children: layout.nodes.map((node) => {
            const { task, x, y } = node;
            const isSel = selectedId === task.id;
            const isDim = relatedIds !== null && !relatedIds.has(task.id);
            const cls = [
              "sw-dag-node",
              `sw-dag-node-${task.status}`,
              isSel ? "sw-dag-node-sel" : "",
              isDim ? "sw-dag-node-dim" : ""
            ].filter(Boolean).join(" ");
            const showAttempts = task.attempts > 0;
            const warnRetry = task.attempts >= 2 && task.status !== "done";
            const ownerMember = task.owner ? memberByName.get(task.owner.toLowerCase()) : void 0;
            const ownerTelemetry = task.owner ? lookupTelemetry(liveTelemetry, task.owner) : void 0;
            const ownerActive = isTelemetryActive(ownerTelemetry);
            const ownerShadowActive = isShadowActiveFor(shadowVerify, task.owner);
            const ownerBoostFallback = ownerMember?.tier === "boost" && ownerMember.boostEffective === false;
            const showBoostChip = Boolean(task.boosted || ownerMember?.tier === "boost");
            const ownerStep = ownerTelemetry && ownerTelemetry.step > 0 ? ownerTelemetry.step : 0;
            const showStepChip = !ownerShadowActive && ownerStep > 0 && (ownerActive || task.status === "in_progress" || task.status === "verifying");
            const titleText = truncateVisual(task.title, 25);
            const statusText = TASK_STATUS_LABEL[task.status];
            const statusDotOffset = statusText.length * 10 + 18;
            const pathCount = task.ownedPaths?.length ?? 0;
            let cursorX = DAG_NODE_W - 10;
            const pathChipW = pathCount > 0 ? pathCount >= 10 ? 44 : 38 : 0;
            const pathChipX = pathChipW > 0 ? cursorX -= pathChipW : 0;
            if (pathChipW > 0) cursorX -= 4;
            const retryChipW = showAttempts ? 26 : 0;
            const retryChipX = retryChipW > 0 ? cursorX -= retryChipW : 0;
            if (retryChipW > 0) cursorX -= 4;
            const liveChipText = ownerShadowActive ? "验证" : showStepChip ? `${ownerStep}步` : "";
            const liveChipW = liveChipText ? liveChipText.length >= 3 ? 32 : 28 : 0;
            const liveChipX = liveChipW > 0 ? cursorX -= liveChipW : 0;
            if (liveChipW > 0) cursorX -= 4;
            const boostChipW = showBoostChip ? ownerBoostFallback ? 32 : 36 : 0;
            const boostChipX = boostChipW > 0 ? cursorX -= boostChipW : 0;
            const hasOwnerBee = Boolean(task.owner);
            const ownerTextX = hasOwnerBee ? 32 : 12;
            const ownerMaxCols = Math.max(5, Math.floor((cursorX - ownerTextX - 4) / 6.2));
            const ownerLabel = task.owner ? `@${truncateVisual(task.owner, ownerMaxCols)}` : "未分配";
            const ownerBeeState = ownerMember ? memberToBeeState(ownerMember, false, ownerActive, task.status === "blocked") : task.status === "done" ? "landed" : task.status === "in_progress" || task.status === "verifying" ? "working" : task.status === "blocked" ? "blocked" : "waiting";
            return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
              "g",
              {
                className: cls,
                transform: `translate(${x}, ${y})`,
                role: "button",
                tabIndex: 0,
                "aria-pressed": isSel,
                "aria-label": `${task.id} ${task.title}，状态：${statusText}${ownerShadowActive ? "，影子集成验证中" : ownerActive ? `，实时执行第${ownerStep || 1}步` : ""}${showBoostChip ? ownerBoostFallback ? "，Boost回退默认" : "，Boost" : ""}`,
                onClick: () => setSelectedId((curr) => curr === task.id ? null : task.id),
                onKeyDown: (e) => handleNodeKey(e, task.id),
                children: [
                  (ownerShadowActive || ownerActive || task.status === "in_progress") && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                    "rect",
                    {
                      className: ownerShadowActive ? "sw-dag-node-verify-ring" : ownerActive ? "sw-dag-node-live-ring" : "sw-dag-node-pulse",
                      x: "-2",
                      y: "-2",
                      width: DAG_NODE_W + 4,
                      height: DAG_NODE_H + 4,
                      rx: "11"
                    }
                  ),
                  /* @__PURE__ */ (0, import_jsx_runtime.jsx)("rect", { className: "sw-dag-node-bg", width: DAG_NODE_W, height: DAG_NODE_H, rx: "10" }),
                  /* @__PURE__ */ (0, import_jsx_runtime.jsx)("rect", { className: "sw-dag-node-tint", width: DAG_NODE_W, height: DAG_NODE_H, rx: "10", fill: "transparent" }),
                  /* @__PURE__ */ (0, import_jsx_runtime.jsx)("circle", { cx: "14", cy: "16.5", r: "3.4", fill: statusColorVar(task.status) }),
                  /* @__PURE__ */ (0, import_jsx_runtime.jsx)("text", { className: "sw-dag-id", x: "23", y: "20", children: truncateVisual(task.id, 13) }),
                  /* @__PURE__ */ (0, import_jsx_runtime.jsx)("text", { className: "sw-dag-meta", x: DAG_NODE_W - 11, y: "20", textAnchor: "end", children: statusText }),
                  /* @__PURE__ */ (0, import_jsx_runtime.jsx)("text", { className: "sw-dag-title", x: "12", y: "42", children: titleText }),
                  hasOwnerBee && task.owner && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                    "g",
                    {
                      className: `sw-bee-svg ${ownerBeeState === "working" || ownerBeeState === "blocked" ? "sw-bee-working" : ownerBeeState === "waiting" ? "sw-bee-waiting" : ownerBeeState === "killed" ? "sw-bee-killed" : ""}`.trim(),
                      transform: "translate(10, 52.5) scale(0.85)",
                      pointerEvents: "none",
                      children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                        BeeGlyphPaths,
                        {
                          name: task.owner,
                          isQueen: ownerMember?.role === "coordinator" || task.owner === "coordinator",
                          state: ownerBeeState
                        }
                      )
                    }
                  ),
                  /* @__PURE__ */ (0, import_jsx_runtime.jsx)("text", { className: "sw-dag-meta-mono", x: ownerTextX, y: "64.5", children: ownerLabel }),
                  boostChipW > 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("g", { transform: `translate(${boostChipX}, 53.5)`, children: [
                    /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                      "rect",
                      {
                        width: boostChipW,
                        height: "15",
                        rx: "7.5",
                        fill: ownerBoostFallback ? "var(--sw-warn-soft)" : "var(--sw-boost-soft)",
                        stroke: ownerBoostFallback ? "var(--sw-warn-border)" : "var(--sw-boost-border)",
                        strokeWidth: "0.9"
                      }
                    ),
                    /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                      "text",
                      {
                        x: boostChipW / 2,
                        y: "10.8",
                        textAnchor: "middle",
                        fontSize: "8.6",
                        fontWeight: "600",
                        fill: ownerBoostFallback ? "var(--sw-warn)" : "var(--sw-role-critic)",
                        children: ownerBoostFallback ? "回退" : "Boost"
                      }
                    )
                  ] }),
                  liveChipW > 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("g", { transform: `translate(${liveChipX}, 53.5)`, children: [
                    /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                      "rect",
                      {
                        width: liveChipW,
                        height: "15",
                        rx: "7.5",
                        fill: ownerShadowActive ? "var(--sw-verify-soft)" : "var(--sw-telemetry-soft)",
                        stroke: ownerShadowActive ? "var(--sw-verify-border)" : "var(--sw-telemetry-border)",
                        strokeWidth: "0.9"
                      }
                    ),
                    /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                      "text",
                      {
                        x: liveChipW / 2,
                        y: "10.8",
                        textAnchor: "middle",
                        fontSize: "8.6",
                        fontWeight: "600",
                        fill: ownerShadowActive ? "var(--sw-verify)" : "var(--sw-telemetry)",
                        children: liveChipText
                      }
                    )
                  ] }),
                  retryChipW > 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("g", { transform: `translate(${retryChipX}, 53.5)`, children: [
                    /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                      "rect",
                      {
                        width: retryChipW,
                        height: "15",
                        rx: "7.5",
                        fill: warnRetry ? "var(--sw-warn-soft)" : "var(--sw-bg-subtle)",
                        stroke: warnRetry ? "var(--sw-warn-border)" : "var(--sw-border)",
                        strokeWidth: "0.9"
                      }
                    ),
                    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
                      "text",
                      {
                        x: retryChipW / 2,
                        y: "10.8",
                        textAnchor: "middle",
                        fontSize: "8.8",
                        fontWeight: "600",
                        fill: warnRetry ? "var(--sw-warn)" : "var(--sw-fg-muted)",
                        children: [
                          "×",
                          task.attempts
                        ]
                      }
                    )
                  ] }),
                  pathChipW > 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("g", { transform: `translate(${pathChipX}, 53.5)`, children: [
                    /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                      "rect",
                      {
                        width: pathChipW,
                        height: "15",
                        rx: "4",
                        fill: "var(--sw-bg-subtle)",
                        stroke: "var(--sw-border)",
                        strokeWidth: "0.8"
                      }
                    ),
                    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
                      "text",
                      {
                        x: pathChipW / 2,
                        y: "10.7",
                        textAnchor: "middle",
                        fontSize: "8.5",
                        fill: "var(--sw-fg-muted)",
                        children: [
                          pathCount,
                          " 文件"
                        ]
                      }
                    )
                  ] })
                ]
              },
              task.id
            );
          }) })
        ]
      }
    ) }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-dag-legend", "aria-label": "状态图例", children: [
      ["pending", "in_progress", "verifying", "done", "blocked"].map((st) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "sw-hv-stat-item", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("i", { className: "sw-hv-stat-dot", style: { background: statusColorVar(st) } }),
        TASK_STATUS_LABEL[st]
      ] }, st)),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { marginLeft: "auto", opacity: 0.8 }, children: "点击节点查看验收详情" })
    ] }),
    selectedNode && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-dag-drawer", role: "region", "aria-label": `任务 ${selectedNode.task.id} 详情`, children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-dag-drawer-head", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "flex", flexDirection: "column", gap: "4px" }, children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-dag-drawer-row", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "sw-hv-badge sw-hv-mono", children: selectedNode.task.id }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: statusBadgeClass(selectedNode.task.status), children: TASK_STATUS_LABEL[selectedNode.task.status] }),
            selectedBoostBadge && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: selectedBoostBadge.cls, title: selectedBoostBadge.title, children: selectedBoostBadge.text }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: selectedNode.task.attempts >= 2 && selectedNode.task.status !== "done" ? "sw-hv-badge sw-hv-badge-warn" : "sw-hv-badge", children: [
              "重试 ",
              selectedNode.task.attempts,
              " 次"
            ] }),
            selectedNode.task.attempts >= 2 && !selectedNode.task.boosted && selectedNode.task.status !== "done" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "sw-hv-badge sw-hv-badge-boost", children: "建议升档 Boost" })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h4", { className: "sw-dag-drawer-title", children: selectedNode.task.title })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "sw-hv-btn", onClick: () => setSelectedId(null), children: "关闭" })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-dag-drawer-row", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "sw-dag-drawer-lbl", children: "负责人：" }),
        selectedNode.task.owner ? (() => {
          const ownerChip = formatRuntimeChip(selectedOwnerMember?.agentRuntime, selectedOwnerMember?.agentEnv);
          return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "sw-wchip", children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                PixelBee,
                {
                  name: selectedNode.task.owner,
                  isQueen: selectedOwnerMember?.role === "coordinator" || selectedNode.task.owner === "coordinator",
                  state: selectedOwnerMember ? memberToBeeState(selectedOwnerMember, false, selectedOwnerLive, selectedNode.task.status === "blocked") : "landed",
                  scale: 1
                }
              ),
              /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: [
                "@",
                selectedNode.task.owner
              ] })
            ] }),
            ownerChip && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: ownerChip.isWsl ? "sw-runtime-chip sw-runtime-chip-wsl" : "sw-runtime-chip", children: ownerChip.label })
          ] });
        })() : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { color: "var(--sw-fg-muted)" }, children: "未分配" })
      ] }),
      (selectedOwnerName || dagOverflowItems.length > 0) && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-hv-quick-actions", "aria-label": "快捷操作", children: [
        selectedOwnerName && dagCanPreviewLand && selectedOwnerMember && onPreviewLand && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "button",
          {
            type: "button",
            className: "sw-hv-btn sw-hv-btn-accent",
            onClick: () => onPreviewLand(selectedOwnerMember),
            children: "预览并合入"
          }
        ),
        selectedOwnerName && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
          "button",
          {
            type: "button",
            className: `sw-hv-btn ${liveExpanded ? "sw-hv-btn-telemetry" : ""}`.trim(),
            "aria-expanded": liveExpanded,
            onClick: () => setLiveExpanded((v) => !v),
            children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: `sw-hv-live-dot ${selectedOwnerLive ? "sw-hv-live-dot-active" : ""}`.trim(), "aria-hidden": "true" }),
              "实时动态",
              selectedOwnerTelemetry && selectedOwnerTelemetry.step > 0 ? ` · ${selectedOwnerTelemetry.step}步` : ""
            ]
          }
        ),
        selectedOwnerName && dagPrimarySecond === "steer" && onSteerMember && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "button",
          {
            type: "button",
            className: `sw-hv-btn ${steerOpen ? "sw-hv-btn-accent" : ""}`.trim(),
            "aria-expanded": steerOpen,
            onClick: () => setSteerOpen((v) => !v),
            children: "插话改向"
          }
        ),
        selectedOwnerName && dagPrimarySecond === "filter" && onFilterMember && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "button",
          {
            type: "button",
            className: "sw-hv-btn",
            onClick: () => onFilterMember(selectedOwnerName),
            children: "筛选此成员消息"
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          HiveOverflowMenu,
          {
            items: dagOverflowItems,
            ariaLabel: `任务 ${selectedNode.task.id} 更多操作`,
            resetKey: `${state.handoffId}:${selectedNode.task.id}`,
            upward: true,
            onOpenChange: setMenuOpen
          }
        )
      ] }),
      selectedShowShadow && shadowVerify && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(ShadowVerifyInlineCard, { status: shadowVerify }),
      steerOpen && selectedNode.task.owner && onSteerMember && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
        MemberSteerInline,
        {
          memberName: selectedNode.task.owner,
          onSteerMember,
          onClose: () => setSteerOpen(false)
        }
      ),
      liveExpanded && selectedNode.task.owner && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(MemberLiveDrawer, { telemetry: selectedOwnerTelemetry }),
      (selectedNode.task.blockedBy?.length ?? 0) > 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-dag-drawer-row", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "sw-dag-drawer-lbl", children: "前置依赖：" }),
        selectedNode.task.blockedBy.map((depId) => {
          const target = layout.nodeById.get(depId);
          if (!target) {
            return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "sw-hv-badge sw-hv-badge-warn sw-hv-mono", children: [
              depId,
              "（未登记）"
            ] }, depId);
          }
          return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
            "button",
            {
              type: "button",
              className: "sw-dag-dep-btn",
              title: target.task.title,
              onClick: () => setSelectedId(depId),
              children: [
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("i", { className: "sw-hv-stat-dot", style: { background: statusColorVar(target.task.status) } }),
                depId
              ]
            },
            depId
          );
        })
      ] }),
      (layout.dependentsById.get(selectedNode.task.id)?.length ?? 0) > 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-dag-drawer-row", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "sw-dag-drawer-lbl", children: "解锁下游：" }),
        layout.dependentsById.get(selectedNode.task.id).map((nextId) => {
          const target = layout.nodeById.get(nextId);
          if (!target) return null;
          return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
            "button",
            {
              type: "button",
              className: "sw-dag-dep-btn",
              title: target.task.title,
              onClick: () => setSelectedId(nextId),
              children: [
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("i", { className: "sw-hv-stat-dot", style: { background: statusColorVar(target.task.status) } }),
                nextId
              ]
            },
            nextId
          );
        })
      ] }),
      selectedNode.task.acceptance && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "flex", flexDirection: "column", gap: "3px" }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "sw-dag-drawer-lbl", children: "验收标准：" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "sw-dag-acceptance", children: selectedNode.task.acceptance })
      ] }),
      selectedNode.task.ownedPaths && selectedNode.task.ownedPaths.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "flex", flexDirection: "column", gap: "4px" }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "sw-dag-drawer-lbl", children: [
          "所属路径 (",
          selectedNode.task.ownedPaths.length,
          ")："
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "sw-dag-path-list", children: selectedNode.task.ownedPaths.map((p) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "sw-dag-path-chip", title: p, children: p }, p)) })
      ] })
    ] })
  ] });
}
var HV_RING = [
  [0, -1],
  [1, -1],
  [1, 0],
  [0, 1],
  [-1, 1],
  [-1, 0]
];
var HV_FEW = {
  1: [0],
  2: [5, 1],
  3: [0, 2, 4],
  4: [5, 1, 4, 2],
  5: [5, 0, 1, 4, 2]
};
var HV_SPIRAL_DIRS = [
  [1, 0],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [0, -1],
  [1, -1]
];
function generateHexSpiral(count) {
  const coords = [{ q: 0, r: 0 }];
  const outer = Math.max(0, count - 1);
  if (outer === 0) return coords;
  if (outer < 6) {
    const slots = HV_FEW[outer] ?? [];
    for (const idx of slots) {
      const [q, r] = HV_RING[idx];
      coords.push({ q, r });
    }
    return coords;
  }
  let ring = 1;
  while (coords.length < count) {
    let q = 0;
    let r = -ring;
    for (let side = 0; side < 6 && coords.length < count; side++) {
      const [dq, dr] = HV_SPIRAL_DIRS[side];
      for (let step = 0; step < ring && coords.length < count; step++) {
        coords.push({ q, r });
        q += dq;
        r += dr;
      }
    }
    ring += 1;
  }
  return coords;
}
function axialToPixel(q, r, size) {
  return {
    x: size * 1.5 * q,
    y: size * Math.sqrt(3) * (r + q / 2)
  };
}
function hexPolygonPath(cx, cy, radius, startAngleDeg = 0) {
  const pts = [];
  for (let i = 0; i < 6; i++) {
    const angle = Math.PI / 180 * (startAngleDeg + 60 * i);
    pts.push(`${i === 0 ? "M" : "L"}${(cx + radius * Math.cos(angle)).toFixed(2)} ${(cy + radius * Math.sin(angle)).toFixed(2)}`);
  }
  return `${pts.join("")}Z`;
}
function hexPolygonPoints(cx, cy, radius) {
  const pts = [];
  for (let i = 0; i < 6; i++) {
    const angle = Math.PI / 180 * (60 * i);
    pts.push(`${(cx + radius * Math.cos(angle)).toFixed(2)},${(cy + radius * Math.sin(angle)).toFixed(2)}`);
  }
  return pts.join(" ");
}
function hexCellTint(member, isCenter) {
  if (isCenter) return "var(--sw-honey-cell-hub)";
  if (member.state === "killed") return "var(--sw-bg-subtle)";
  const accent = getBeeAccentColor(member.name, false);
  return `color-mix(in srgb, ${accent} 10%, var(--sw-honey-cell))`;
}
function computeMemberProgress(member, plan, isCenter) {
  if (isCenter) {
    const total = plan.length;
    const done = plan.filter((t) => t.status === "done").length;
    return { done, total, ratio: total > 0 ? done / total : member.state === "waiting" && member.landed ? 1 : 0 };
  }
  const owned = plan.filter((t) => t.owner?.toLowerCase() === member.name.toLowerCase());
  if (owned.length > 0) {
    const done = owned.filter((t) => t.status === "done").length;
    return { done, total: owned.length, ratio: done / owned.length };
  }
  if (member.landed || member.state === "killed") {
    return { done: member.landed ? 1 : 0, total: 1, ratio: member.landed ? 1 : 0 };
  }
  return { done: 0, total: 0, ratio: member.state === "working" ? 0.4 : 0 };
}
var WAIT_TEXT_RE = /\?|请|等待|阻塞|blocked|waiting on|could you|can you|please/i;
function buildCurvedEdge(from, to, curveOffset) {
  const mx = (from.x + to.x) / 2;
  const my = (from.y + to.y) / 2;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len * curveOffset;
  const ny = dx / len * curveOffset;
  return `M ${from.x.toFixed(1)} ${from.y.toFixed(1)} Q ${(mx + nx).toFixed(1)} ${(my + ny).toFixed(1)} ${to.x.toFixed(1)} ${to.y.toFixed(1)}`;
}
var STATE_SORT_RANK = {
  working: 0,
  waiting: 1,
  stopped: 2,
  killed: 3
};
var ROLE_SORT_RANK = {
  coordinator: 0,
  verifier: 1,
  critic: 2,
  worker: 3
};
function HiveTopologyPanel({
  state,
  board,
  compact,
  previewOnly = false,
  liveTelemetry,
  shadowVerify,
  onOpenSession,
  onBoostMember,
  onJumpSeq,
  onFilterMember,
  onPreviewLand,
  onSteerMember
}) {
  const [selectedName, setSelectedName] = (0, import_react.useState)(null);
  const [hoveredName, setHoveredName] = (0, import_react.useState)(null);
  const [replayIdx, setReplayIdx] = (0, import_react.useState)(null);
  const [playing, setPlaying] = (0, import_react.useState)(false);
  const [copiedPath, setCopiedPath] = (0, import_react.useState)(false);
  const [steerOpen, setSteerOpen] = (0, import_react.useState)(false);
  const [liveExpanded, setLiveExpanded] = (0, import_react.useState)(false);
  const [menuOpen, setMenuOpen] = (0, import_react.useState)(false);
  const copyTimerRef = (0, import_react.useRef)(null);
  const prefersReducedMotion = usePrefersReducedMotion();
  const uid = (0, import_react.useId)().replace(/[^a-zA-Z0-9_-]/g, "");
  const waitMarkerId = `sw-hv-wait-arr-${uid}`;
  (0, import_react.useEffect)(() => () => {
    if (copyTimerRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, []);
  (0, import_react.useEffect)(() => {
    setSteerOpen(false);
    if (!selectedName) {
      setLiveExpanded(false);
      return;
    }
    const tel = lookupTelemetry(liveTelemetry, selectedName);
    setLiveExpanded(isTelemetryActive(tel));
  }, [selectedName]);
  (0, import_react.useEffect)(() => {
    if (!selectedName || typeof window === "undefined") return void 0;
    const onKey = (e) => {
      if (e.defaultPrevented) return;
      if (e.key === "Escape") setSelectedName(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedName]);
  const sortedBoard = (0, import_react.useMemo)(
    () => [...board].sort((a, b) => a.seq - b.seq),
    [board]
  );
  (0, import_react.useEffect)(() => {
    setReplayIdx(null);
    setPlaying(false);
    setSelectedName(null);
  }, [state.handoffId]);
  (0, import_react.useEffect)(() => {
    if (replayIdx !== null && replayIdx >= sortedBoard.length) {
      setReplayIdx(null);
      setPlaying(false);
    }
  }, [sortedBoard.length, replayIdx]);
  (0, import_react.useEffect)(() => {
    if (!playing || sortedBoard.length === 0 || typeof window === "undefined") return void 0;
    const timer = window.setInterval(() => {
      setReplayIdx((curr) => {
        const next = curr === null ? 0 : curr + 1;
        return Math.min(next, sortedBoard.length - 1);
      });
    }, 1150);
    return () => window.clearInterval(timer);
  }, [playing, sortedBoard.length]);
  (0, import_react.useEffect)(() => {
    if (playing && sortedBoard.length > 0 && replayIdx !== null && replayIdx >= sortedBoard.length - 1) {
      setPlaying(false);
    }
  }, [playing, replayIdx, sortedBoard.length]);
  const hexSpacingR = compact ? 52 : 58;
  const hexNodes = (0, import_react.useMemo)(() => {
    const existingCoord = state.members.find((m) => m.role === "coordinator");
    const centerMember = existingCoord ?? {
      name: "coordinator",
      role: "coordinator",
      state: state.status === "active" ? "working" : state.status === "paused" ? "stopped" : "waiting",
      spawnedBy: "human",
      workspaceMode: "inherit",
      workspacePath: "",
      tier: "default",
      updatedAt: state.updatedAt
    };
    const others = state.members.filter((m) => m !== existingCoord).slice().sort((a, b) => {
      const stDiff = STATE_SORT_RANK[a.state] - STATE_SORT_RANK[b.state];
      if (stDiff !== 0) return stDiff;
      const roleDiff = ROLE_SORT_RANK[a.role] - ROLE_SORT_RANK[b.role];
      if (roleDiff !== 0) return roleDiff;
      return a.name.localeCompare(b.name);
    });
    const allMembers = [centerMember, ...others];
    const coords = generateHexSpiral(allMembers.length);
    return allMembers.map((member, i) => {
      const { q, r } = coords[i];
      const { x, y } = axialToPixel(q, r, hexSpacingR);
      const isCenter = i === 0;
      return {
        member,
        q,
        r,
        x,
        y,
        isCenter,
        radius: isCenter ? hexSpacingR - 1 : hexSpacingR - 4
      };
    });
  }, [state.members, state.status, state.updatedAt, hexSpacingR]);
  const hexByName = (0, import_react.useMemo)(() => {
    const map = /* @__PURE__ */ new Map();
    for (const node of hexNodes) map.set(node.member.name.toLowerCase(), node);
    return map;
  }, [hexNodes]);
  const viewBox = (0, import_react.useMemo)(() => {
    let minX = -hexSpacingR * 2;
    let maxX = hexSpacingR * 2;
    let minY = -hexSpacingR * 1.8;
    let maxY = hexSpacingR * 1.8;
    for (const n of hexNodes) {
      minX = Math.min(minX, n.x - n.radius - 16);
      maxX = Math.max(maxX, n.x + n.radius + 16);
      minY = Math.min(minY, n.y - n.radius - 16);
      maxY = Math.max(maxY, n.y + n.radius + 16);
    }
    return {
      x: Math.floor(minX),
      y: Math.floor(minY),
      w: Math.ceil(maxX - minX),
      h: Math.ceil(maxY - minY)
    };
  }, [hexNodes, hexSpacingR]);
  const isReplaying = replayIdx !== null && sortedBoard.length > 0;
  const activeMsg = isReplaying ? sortedBoard[replayIdx] : sortedBoard.length > 0 ? sortedBoard[sortedBoard.length - 1] : null;
  const { edges, waitEdges, waitingMembers, replaySender, replayTargets, seenBeforeReplay } = (0, import_react.useMemo)(() => {
    const cutoff = isReplaying ? replayIdx + 1 : sortedBoard.length;
    const slice = sortedBoard.slice(0, cutoff);
    const activeWindowStart = isReplaying ? slice.length - 1 : Math.max(0, slice.length - 3);
    const seen = /* @__PURE__ */ new Set(["coordinator"]);
    const out = [];
    const targets = /* @__PURE__ */ new Set();
    const lastByAuthor = /* @__PURE__ */ new Map();
    const maxSeqByAuthor = /* @__PURE__ */ new Map();
    let sender = null;
    slice.forEach((msg, idx) => {
      const fromKey = msg.author.toLowerCase();
      seen.add(fromKey);
      lastByAuthor.set(fromKey, msg);
      if (msg.seq > (maxSeqByAuthor.get(fromKey) ?? 0)) maxSeqByAuthor.set(fromKey, msg.seq);
      const fromNode = hexByName.get(fromKey);
      const isCurrentActive = isReplaying ? idx === slice.length - 1 : idx >= activeWindowStart;
      if (isReplaying && idx === slice.length - 1) sender = fromKey;
      if (!fromNode) return;
      const matchedTargets = /* @__PURE__ */ new Set();
      for (const mention of msg.mentions) {
        for (const node of hexNodes) {
          const k = node.member.name.toLowerCase();
          if (k === fromKey) continue;
          if (matchesMention(k, mention)) matchedTargets.add(k);
        }
      }
      for (const targetKey of matchedTargets) {
        seen.add(targetKey);
        if (isReplaying && idx === slice.length - 1) targets.add(targetKey);
        const toNode = hexByName.get(targetKey);
        if (!toNode) continue;
        out.push({
          key: `${msg.seq}-${fromKey}-${targetKey}`,
          from: fromNode,
          to: toNode,
          seq: msg.seq,
          tag: msg.tag,
          isActive: isCurrentActive
        });
      }
    });
    const wEdges = [];
    const wMembers = /* @__PURE__ */ new Set();
    if (state.status !== "done" && state.status !== "cancelled") {
      for (const node of hexNodes) {
        const k = node.member.name.toLowerCase();
        if (node.member.state === "killed" || node.member.state === "working") continue;
        const lp = lastByAuthor.get(k);
        if (!lp || lp.mentions.length === 0) continue;
        if (lp.tag !== "blocked" && !WAIT_TEXT_RE.test(lp.text)) continue;
        const targetMention = lp.mentions.find((m) => m.toLowerCase() !== "all" && m.toLowerCase() !== k);
        if (!targetMention) continue;
        const toNode = hexByName.get(targetMention.toLowerCase());
        if (!toNode) continue;
        const toKey = toNode.member.name.toLowerCase();
        if ((maxSeqByAuthor.get(toKey) ?? 0) <= lp.seq) {
          wEdges.push({ key: `wait-${k}-${toKey}-${lp.seq}`, from: node, to: toNode });
          wMembers.add(k);
        }
      }
    }
    const hist = out.filter((e) => !e.isActive).slice(-24);
    const act = out.filter((e) => e.isActive);
    return {
      edges: [...hist, ...act],
      waitEdges: wEdges,
      waitingMembers: wMembers,
      replaySender: sender,
      replayTargets: targets,
      seenBeforeReplay: seen
    };
  }, [sortedBoard, isReplaying, replayIdx, hexByName, hexNodes, state.status]);
  const selectedNode = selectedName ? hexByName.get(selectedName.toLowerCase()) ?? null : null;
  const hoveredNode = hoveredName ? hexByName.get(hoveredName.toLowerCase()) ?? null : null;
  const selectedTelemetry = selectedNode ? lookupTelemetry(liveTelemetry, selectedNode.member.name) : void 0;
  const selectedLiveActive = isTelemetryActive(selectedTelemetry);
  const selectedBoostBadge = selectedNode ? formatBoostBadge(selectedNode.member, false) : null;
  const selectedShowShadow = selectedNode ? isShadowVisibleFor(shadowVerify, selectedNode.member.name) : false;
  const hoveredTelemetry = hoveredNode ? lookupTelemetry(liveTelemetry, hoveredNode.member.name) : void 0;
  const hoveredBoostBadge = hoveredNode ? formatBoostBadge(hoveredNode.member, false) : null;
  const hoveredShadowActive = hoveredNode ? isShadowActiveFor(shadowVerify, hoveredNode.member.name) : false;
  const selectedMember = selectedNode?.member;
  const hiveCanPreviewLand = Boolean(onPreviewLand && canPreviewLandMember(selectedMember));
  const hiveCanSteer = Boolean(selectedMember && onSteerMember && selectedMember.role !== "coordinator" && selectedMember.state !== "killed");
  const hiveCanFilter = Boolean(selectedMember && onFilterMember);
  const hiveCanBoost = Boolean(selectedMember && onBoostMember && selectedMember.role !== "coordinator" && selectedMember.state !== "killed" && selectedMember.tier !== "boost");
  const hiveCanJump = Boolean(selectedMember?.lastPostedSeq && onJumpSeq);
  const hiveCanOpenSession = Boolean(selectedMember && selectedMember.role !== "coordinator" && selectedMember.sessionId && onOpenSession);
  const hivePrimarySecond = selectedMember ? hiveCanPreviewLand ? "live" : hiveCanSteer ? "steer" : hiveCanFilter ? "filter" : null : null;
  const hiveOverflowItems = [];
  if (selectedMember) {
    if (hiveCanSteer && hivePrimarySecond !== "steer" && onSteerMember) {
      hiveOverflowItems.push({
        kind: "item",
        key: "steer",
        label: "插话改向",
        onSelect: () => setSteerOpen((v) => !v)
      });
    }
    if (hiveCanFilter && hivePrimarySecond !== "filter" && onFilterMember) {
      hiveOverflowItems.push({
        kind: "item",
        key: "filter",
        label: "筛选此成员消息",
        onSelect: () => onFilterMember(selectedMember.name)
      });
    }
    if (hiveCanBoost && onBoostMember) {
      hiveOverflowItems.push({
        kind: "item",
        key: "boost",
        label: "升档 Boost",
        variant: "boost",
        onSelect: () => onBoostMember(selectedMember.name)
      });
    }
    if (hiveCanJump && selectedMember.lastPostedSeq && onJumpSeq) {
      hiveOverflowItems.push({
        kind: "item",
        key: "jump",
        label: `跳转 #${selectedMember.lastPostedSeq}`,
        onSelect: () => onJumpSeq(selectedMember.lastPostedSeq)
      });
    }
    if (hiveCanOpenSession && selectedMember.sessionId && onOpenSession) {
      if (hiveOverflowItems.length > 0) hiveOverflowItems.push({ kind: "sep", key: "sep-session" });
      hiveOverflowItems.push({
        kind: "item",
        key: "session",
        label: "查看会话（只读）",
        onSelect: () => onOpenSession(selectedMember.sessionId)
      });
    }
  }
  const handleTogglePlay = () => {
    if (sortedBoard.length === 0) return;
    if (playing) {
      setPlaying(false);
      return;
    }
    if (replayIdx === null || replayIdx >= sortedBoard.length - 1) {
      setReplayIdx(0);
    }
    setPlaying(true);
  };
  const handleCopyPath = (pathText) => {
    void navigator.clipboard?.writeText(pathText).then(() => {
      setCopiedPath(true);
      if (typeof window !== "undefined") {
        if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = window.setTimeout(() => {
          copyTimerRef.current = null;
          setCopiedPath(false);
        }, 1400);
      }
    }).catch(() => {
    });
  };
  const workingCount = state.members.filter((m) => m.state === "working").length;
  const sliderVal = isReplaying ? replayIdx : Math.max(0, sortedBoard.length - 1);
  if (state.members.length === 0 && state.boardHeadSeq === 0) {
    return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { className: "sw-hv-card", "aria-label": "蜂巢协作拓扑", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-hv-card-head", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "sw-hv-card-title", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(HexIcon, {}),
          "蜂巢拓扑"
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "sw-hv-card-count", children: "0 名成员" })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-hv-empty", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("svg", { width: "40", height: "36", viewBox: "0 0 48 44", fill: "none", stroke: "var(--sw-role-coord)", strokeOpacity: "0.65", strokeWidth: "1.8", "aria-hidden": "true", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("polygon", { points: "24 3 41 12.5 41 31.5 24 41 7 31.5 7 12.5", strokeDasharray: "3 3" }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("circle", { cx: "24", cy: "22", r: "4", fill: "var(--sw-role-coord-fill)", fillOpacity: "0.25" })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { children: "蜂巢尚未展开成员" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: "协调者派发执行者、验证者或 Boost 攻坚专家后，这里会实时呈现蜂窝拓扑与协作消息脉冲。" })
      ] })
    ] });
  }
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { className: `sw-hv-card sw-hive ${previewOnly ? "sw-hive-preview" : ""} ${menuOpen ? "sw-hv-card-menu-open" : ""}`.trim(), "aria-label": "蜂巢协作拓扑", children: [
    !previewOnly && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-hv-card-head", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "sw-hv-card-title", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(HexIcon, {}),
        "蜂巢拓扑",
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "sw-hv-card-count", children: [
          state.members.length,
          " 成员 · ",
          workingCount,
          " 工作中"
        ] })
      ] }),
      isReplaying ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
        "button",
        {
          type: "button",
          className: "sw-hv-btn sw-hv-btn-accent",
          onClick: () => {
            setPlaying(false);
            setReplayIdx(null);
          },
          children: "回到实时"
        }
      ) : /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "sw-hv-badge sw-hv-badge-ok", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("i", { className: "sw-hv-stat-dot", style: { background: "var(--sw-ok-dot)" } }),
        "实时"
      ] })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: `sw-hive-stage ${previewOnly ? "sw-hive-stage-preview" : ""}`.trim(), children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
        "svg",
        {
          className: `sw-hive-svg ${compact ? "sw-hive-svg-compact" : ""} ${previewOnly ? "sw-hive-svg-preview" : ""}`.trim(),
          viewBox: `${viewBox.x} ${viewBox.y} ${viewBox.w} ${viewBox.h}`,
          role: "img",
          "aria-label": `蜂巢协作拓扑，共 ${hexNodes.length} 个节点`,
          children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("defs", { children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("marker", { id: waitMarkerId, viewBox: "0 0 8 8", refX: "7", refY: "4", markerWidth: "6", markerHeight: "6", orient: "auto", children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M0 1 L7 4 L0 7 Z", fill: "var(--sw-warn)", fillOpacity: "0.82" }) }) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("g", { children: waitEdges.map((we) => {
              const d = buildCurvedEdge(we.from, we.to, 18);
              return /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                "path",
                {
                  className: "sw-hive-edge sw-hive-edge-wait",
                  d,
                  markerEnd: `url(#${waitMarkerId})`
                },
                we.key
              );
            }) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("g", { children: edges.map((edge, idx) => {
              const pairDir = edge.from.member.name.toLowerCase() < edge.to.member.name.toLowerCase() ? 1 : -1;
              const offset = pairDir * (14 + idx % 2 * 8);
              const d = buildCurvedEdge(edge.from, edge.to, offset);
              const stroke = edge.tag === "note" ? "var(--sw-accent)" : edgeTagColor(edge.tag);
              return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("g", { children: [
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                  "path",
                  {
                    className: `sw-hive-edge ${edge.isActive ? "sw-hive-edge-active" : "sw-hive-edge-hist"}`,
                    d,
                    stroke
                  }
                ),
                edge.isActive && !prefersReducedMotion && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("circle", { className: "sw-hive-edge-dot", r: "2.9", fill: stroke, children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("animateMotion", { dur: "1.35s", repeatCount: "indefinite", path: d }) })
              ] }, edge.key);
            }) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("g", { children: hexNodes.map((node) => {
              const { member, x, y, radius, isCenter } = node;
              const nameKey = member.name.toLowerCase();
              const isSelected = selectedName?.toLowerCase() === nameKey;
              const isReplaySender = isReplaying && replaySender === nameKey;
              const isReplayTarget = isReplaying && replayTargets.has(nameKey);
              const isDim = isReplaying && !isCenter && !seenBeforeReplay.has(nameKey);
              const isWorkingLive = !isReplaying && member.state === "working";
              const memberTelemetry = lookupTelemetry(liveTelemetry, member.name);
              const hasLiveActivity = !isReplaying && isTelemetryActive(memberTelemetry);
              const memberShadowActive = !isReplaying && isShadowActiveFor(shadowVerify, member.name);
              const isMemberWaiting = waitingMembers.has(nameKey);
              const isBoostFallback = member.tier === "boost" && member.boostEffective === false;
              const boostTooltip = member.boostEffective === true ? "Boost 已生效" : isBoostFallback ? "Boost 未生效（已回退默认模型）" : "Boost 升档";
              const stepVal = memberTelemetry && memberTelemetry.step > 0 ? memberTelemetry.step : 0;
              const showStepPill = !isReplaying && member.state !== "killed" && (memberShadowActive || stepVal > 0 && (hasLiveActivity || member.state === "working"));
              const stepPillLabel = memberShadowActive ? "验证中" : `${stepVal}步`;
              const stepPillW = stepPillLabel === "验证中" ? 38 : stepPillLabel.length >= 4 ? 38 : stepPillLabel.length >= 3 ? 32 : 28;
              const runtimeChip = formatRuntimeChip(member.agentRuntime, member.agentEnv);
              const showHexRuntimeChip = !previewOnly && !showStepPill && runtimeChip !== null;
              const hexRuntimeLabel = runtimeChip ? runtimeChip.label.replace(/\s*·\s*/g, "·") : "";
              const hexRuntimeW = hexRuntimeLabel ? estimateChipWidth(hexRuntimeLabel) : 0;
              const hasBottomPill = showStepPill || showHexRuntimeChip;
              const rColor = roleColorVar(member.role);
              const prog = computeMemberProgress(member, state.plan, isCenter);
              const beeState = memberToBeeState(member, isReplaying, hasLiveActivity, isMemberWaiting);
              const beeScale = isCenter ? compact ? 1.65 : 1.9 : compact ? 1.35 : 1.55;
              const beeW = BEE_W * beeScale;
              const beeH = BEE_H * beeScale;
              const beeCls = [
                "sw-bee-svg",
                beeState === "working" || beeState === "blocked" ? "sw-bee-working" : "",
                beeState === "waiting" ? "sw-bee-waiting" : "",
                beeState === "killed" ? "sw-bee-killed" : ""
              ].filter(Boolean).join(" ");
              const progStroke = isCenter ? "var(--sw-queen-crown)" : member.state === "killed" ? "var(--sw-fg-faint)" : memberShadowActive ? "var(--sw-verify)" : isMemberWaiting ? "var(--sw-warn)" : prog.ratio >= 1 ? "var(--sw-ok)" : getBeeAccentColor(member.name, false);
              const classes = [
                "sw-hive-hex",
                `sw-hive-role-${member.role}`,
                isCenter ? "sw-hive-hex-hub" : "",
                member.state === "killed" ? "sw-hive-hex-killed" : "",
                isSelected ? "sw-hive-hex-sel" : "",
                isReplaySender ? "sw-hive-hex-replay-sender" : "",
                isReplayTarget ? "sw-hive-hex-replay-target" : "",
                memberShadowActive ? "sw-hive-hex-verifying" : "",
                hasLiveActivity ? "sw-hive-hex-live" : "",
                isDim ? "sw-hive-hex-dim" : ""
              ].filter(Boolean).join(" ");
              const displayName = member.role === "coordinator" && member.name === "coordinator" ? "协调者" : truncateVisual(member.name, 12);
              const isLongLabel = displayName.length >= 10;
              const subText = isCenter ? state.plan.length > 0 ? `${prog.done}/${state.plan.length}` : MEMBER_STATE_LABEL[member.state] : isMemberWaiting ? "等待回复" : member.landed ? "已合入" : ROLE_LABEL[member.role];
              return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
                "g",
                {
                  className: classes,
                  transform: `translate(${x.toFixed(1)}, ${y.toFixed(1)})`,
                  role: "button",
                  tabIndex: 0,
                  "aria-pressed": isSelected,
                  "aria-label": `${member.name}，${ROLE_LABEL[member.role]}，${MEMBER_STATE_LABEL[member.state]}${runtimeChip ? `，运行于${runtimeChip.label}` : ""}${memberShadowActive ? "，影子集成验证中" : hasLiveActivity ? `，实时执行第${stepVal || 1}步` : ""}${member.tier === "boost" ? `，${boostTooltip}` : ""}`,
                  onClick: () => setSelectedName((curr) => curr === member.name ? null : member.name),
                  onMouseEnter: () => setHoveredName(member.name),
                  onMouseLeave: () => setHoveredName((curr) => curr === member.name ? null : curr),
                  onKeyDown: (e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setSelectedName((curr) => curr === member.name ? null : member.name);
                    }
                  },
                  children: [
                    memberShadowActive ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                      "polygon",
                      {
                        className: "sw-hive-verify-ring",
                        points: hexPolygonPoints(0, 0, radius + 2)
                      }
                    ) : hasLiveActivity && !isReplaySender ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                      "polygon",
                      {
                        className: "sw-hive-telemetry-ring",
                        points: hexPolygonPoints(0, 0, radius + 2)
                      }
                    ) : isWorkingLive || isReplaySender ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                      "polygon",
                      {
                        className: "sw-hive-pulse-ring",
                        points: hexPolygonPoints(0, 0, radius),
                        stroke: isReplaySender ? "var(--sw-queen-crown)" : rColor
                      }
                    ) : null,
                    /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                      "polygon",
                      {
                        className: "sw-hive-poly",
                        points: hexPolygonPoints(0, 0, radius),
                        style: { fill: hexCellTint(member, isCenter) }
                      }
                    ),
                    prog.ratio > 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                      "path",
                      {
                        className: "sw-hive-prog-ring",
                        d: hexPolygonPath(0, 0, radius - 2.2, -120),
                        pathLength: 1,
                        stroke: progStroke,
                        strokeDasharray: `${Math.min(1, prog.ratio).toFixed(3)} 1`
                      }
                    ),
                    /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                      "g",
                      {
                        className: beeCls,
                        transform: `translate(${(-beeW / 2).toFixed(1)}, ${(-beeH / 2 - (isCenter ? 10 : hasBottomPill ? 12.5 : 9)).toFixed(1)}) scale(${beeScale})`,
                        pointerEvents: "none",
                        children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                          BeeGlyphPaths,
                          {
                            name: member.name,
                            isQueen: isCenter || member.role === "coordinator",
                            state: beeState
                          }
                        )
                      }
                    ),
                    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("text", { className: `sw-hive-label ${isLongLabel ? "sw-hive-label-sm" : ""}`.trim(), x: "0", y: hasBottomPill ? 11.5 : 16, children: displayName }),
                    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("text", { className: `sw-hive-sub ${isMemberWaiting ? "sw-hive-sub-warn" : ""}`.trim(), x: "0", y: hasBottomPill ? 22 : 27, children: subText }),
                    /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                      "circle",
                      {
                        cx: -radius * 0.44,
                        cy: -radius * 0.62,
                        r: "4.1",
                        fill: hasLiveActivity ? "var(--sw-telemetry-dot)" : isMemberWaiting ? "var(--sw-warn-dot)" : memberDotColor(member.state),
                        stroke: "var(--sw-bg-card)",
                        strokeWidth: "1.5"
                      }
                    ),
                    member.tier === "boost" && member.state !== "killed" && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("g", { transform: `translate(${radius * 0.44}, ${-radius * 0.62})`, children: [
                      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("title", { children: boostTooltip }),
                      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                        "circle",
                        {
                          r: "6",
                          fill: isBoostFallback ? "var(--sw-warn-soft)" : "var(--sw-role-critic)",
                          stroke: isBoostFallback ? "var(--sw-warn)" : "var(--sw-bg-card)",
                          strokeWidth: "1.3",
                          strokeDasharray: isBoostFallback ? "2.2 1.8" : void 0
                        }
                      ),
                      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                        "path",
                        {
                          d: "M0.6 -3.3 L-2.4 0.3 H0 L-0.6 3.3 L2.4 -0.3 H0 Z",
                          fill: isBoostFallback ? "var(--sw-warn)" : "var(--sw-fg-on-accent)"
                        }
                      )
                    ] }),
                    showHexRuntimeChip && runtimeChip && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
                      "g",
                      {
                        className: `sw-hive-runtime-chip ${runtimeChip.isWsl ? "sw-hive-runtime-chip-wsl" : ""}`.trim(),
                        transform: `translate(${(-hexRuntimeW / 2).toFixed(1)}, ${(radius * 0.866 - 15.5).toFixed(1)})`,
                        pointerEvents: "none",
                        children: [
                          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("title", { children: runtimeChip.label }),
                          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                            "rect",
                            {
                              width: hexRuntimeW,
                              height: "11.5",
                              rx: "3.5"
                            }
                          ),
                          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                            "text",
                            {
                              x: hexRuntimeW / 2,
                              y: "8.4",
                              textAnchor: "middle",
                              children: hexRuntimeLabel
                            }
                          )
                        ]
                      }
                    ),
                    showStepPill && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
                      "g",
                      {
                        className: `sw-hive-step-pill ${memberShadowActive ? "sw-hive-step-pill-verify" : ""}`.trim(),
                        transform: `translate(${(-stepPillW / 2).toFixed(1)}, ${(radius * 0.866 - 15.5).toFixed(1)})`,
                        pointerEvents: "none",
                        children: [
                          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                            "rect",
                            {
                              width: stepPillW,
                              height: "11.5",
                              rx: "5.75"
                            }
                          ),
                          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                            "text",
                            {
                              x: stepPillW / 2,
                              y: "8.3",
                              textAnchor: "middle",
                              children: stepPillLabel
                            }
                          )
                        ]
                      }
                    )
                  ]
                },
                member.name
              );
            }) })
          ]
        }
      ),
      hoveredNode && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-hive-hover-bar", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "i",
          {
            className: "sw-hv-stat-dot",
            style: {
              background: isTelemetryActive(hoveredTelemetry) ? "var(--sw-telemetry-dot)" : memberDotColor(hoveredNode.member.state)
            }
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { className: "sw-hv-mono", children: hoveredNode.member.name }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: ROLE_LABEL[hoveredNode.member.role] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: "·" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: MEMBER_STATE_LABEL[hoveredNode.member.state] }),
        (() => {
          const hoveredChip = formatRuntimeChip(hoveredNode.member.agentRuntime, hoveredNode.member.agentEnv);
          return hoveredChip ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: hoveredChip.isWsl ? "sw-runtime-chip sw-runtime-chip-wsl" : "sw-runtime-chip", children: hoveredChip.label }) : null;
        })(),
        hoveredShadowActive && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "sw-hv-badge sw-hv-badge-verify", children: "影子验证中" }),
        !hoveredShadowActive && hoveredTelemetry && hoveredTelemetry.step > 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "sw-hv-badge sw-hv-badge-telemetry sw-hv-mono", children: [
          "第 ",
          hoveredTelemetry.step,
          " 步"
        ] }),
        !hoveredShadowActive && hoveredTelemetry?.currentTool && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "sw-hv-mono sw-hive-hover-tool", children: hoveredTelemetry.currentTool }),
        hoveredBoostBadge && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: hoveredBoostBadge.cls, title: hoveredBoostBadge.title, children: hoveredBoostBadge.text })
      ] })
    ] }),
    !previewOnly && sortedBoard.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-hive-replay", "aria-label": "协作时间轴回放", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-hive-replay-controls", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "button",
          {
            type: "button",
            className: "sw-hv-btn sw-hv-btn-icon",
            title: "回到首条",
            "aria-label": "回到首条消息",
            disabled: sliderVal <= 0,
            onClick: () => {
              setPlaying(false);
              setReplayIdx(0);
            },
            children: "⏮"
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "button",
          {
            type: "button",
            className: "sw-hv-btn sw-hv-btn-icon",
            title: "上一条",
            "aria-label": "上一条消息",
            disabled: sliderVal <= 0,
            onClick: () => {
              setPlaying(false);
              setReplayIdx(Math.max(0, sliderVal - 1));
            },
            children: "◀"
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "button",
          {
            type: "button",
            className: "sw-hv-btn sw-hv-btn-icon",
            title: playing ? "暂停回放" : "自动回放",
            "aria-label": playing ? "暂停回放" : "自动回放",
            onClick: handleTogglePlay,
            children: playing ? "❚❚" : "▶"
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "input",
          {
            type: "range",
            className: "sw-hive-scrubber",
            min: 0,
            max: Math.max(0, sortedBoard.length - 1),
            step: 1,
            value: sliderVal,
            "aria-label": "拖动回放消息序列",
            onChange: (e) => {
              setPlaying(false);
              const next = Number.parseInt(e.target.value, 10);
              setReplayIdx(next >= sortedBoard.length - 1 ? null : next);
            }
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "button",
          {
            type: "button",
            className: "sw-hv-btn sw-hv-btn-icon",
            title: "下一条",
            "aria-label": "下一条消息",
            disabled: !isReplaying,
            onClick: () => {
              setPlaying(false);
              const next = sliderVal + 1;
              setReplayIdx(next >= sortedBoard.length - 1 ? null : next);
            },
            children: "›"
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: `sw-hv-badge sw-hv-mono ${!isReplaying ? "sw-hv-badge-ok" : ""}`.trim(), children: [
          "#",
          activeMsg?.seq ?? state.boardHeadSeq,
          " / #",
          state.boardHeadSeq
        ] })
      ] }),
      state.truncatedBeforeSeq > 0 && sortedBoard.length > 0 && sortedBoard[0].seq > 1 && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "sw-hive-truncated", children: [
        "当前仅回放已加载区间（#",
        sortedBoard[0].seq,
        "–#",
        sortedBoard[sortedBoard.length - 1].seq,
        "）"
      ] }),
      activeMsg && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-hive-replay-msg", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
          "button",
          {
            type: "button",
            className: "sw-hive-seq-btn",
            title: `跳转到消息 #${activeMsg.seq}`,
            onClick: () => onJumpSeq?.(activeMsg.seq),
            children: [
              "#",
              activeMsg.seq
            ]
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { className: "sw-hv-mono", children: activeMsg.author }),
        activeMsg.tag !== "note" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "sw-hv-badge", children: TAG_LABEL[activeMsg.tag] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "sw-hive-replay-snippet", title: activeMsg.text, children: formatSnippet(activeMsg.text) })
      ] })
    ] }),
    selectedNode && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-hive-inspector", role: "region", "aria-label": `成员 ${selectedNode.member.name} 详情`, children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-hive-inspector-head", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "span",
          {
            className: `sw-bee-tile sw-bee-tile-sm ${selectedNode.member.role === "coordinator" ? "sw-bee-tile-queen" : ""}`.trim(),
            style: getBeeTileStyle(selectedNode.member.name, selectedNode.member.role === "coordinator"),
            children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
              PixelBee,
              {
                name: selectedNode.member.name,
                isQueen: selectedNode.member.role === "coordinator",
                state: memberToBeeState(selectedNode.member, isReplaying, selectedLiveActive, waitingMembers.has(selectedNode.member.name.toLowerCase())),
                scale: 1
              }
            )
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "sw-hive-inspector-name", children: selectedNode.member.name }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: roleBadgeClass(selectedNode.member.role), children: ROLE_LABEL[selectedNode.member.role] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: memberStateBadgeClass(selectedNode.member.state), children: MEMBER_STATE_LABEL[selectedNode.member.state] }),
        (() => {
          const selectedChip = formatRuntimeChip(selectedNode.member.agentRuntime, selectedNode.member.agentEnv);
          return selectedChip ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: selectedChip.isWsl ? "sw-runtime-chip sw-runtime-chip-wsl" : "sw-runtime-chip", children: selectedChip.label }) : null;
        })(),
        selectedBoostBadge && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: selectedBoostBadge.cls, title: selectedBoostBadge.title, children: selectedBoostBadge.text }),
        selectedNode.member.contextMode && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "sw-hv-badge", children: CONTEXT_MODE_LABEL[selectedNode.member.contextMode] }),
        selectedNode.member.landed && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "sw-hv-badge sw-hv-badge-ok", children: "已合入" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { flex: 1 } }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "sw-hv-btn", onClick: () => setSelectedName(null), children: "关闭" })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-hive-inspector-meta", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: [
          "工作区：",
          selectedNode.member.workspaceMode === "tree" ? "Git 工作树" : "共享工作区"
        ] }),
        selectedNode.member.model && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "sw-hv-mono", children: [
          "模型：",
          selectedNode.member.model.provider,
          "/",
          selectedNode.member.model.model,
          selectedNode.member.model.reasoningEffort ? ` (${selectedNode.member.model.reasoningEffort})` : ""
        ] })
      ] }),
      selectedNode.member.workspacePath && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-dag-drawer-row", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "sw-dag-path-chip", title: selectedNode.member.workspacePath, children: shortenPath(selectedNode.member.workspacePath) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "button",
          {
            type: "button",
            className: "sw-hv-btn",
            onClick: () => handleCopyPath(selectedNode.member.workspacePath),
            children: copiedPath ? "已复制" : "复制路径"
          }
        )
      ] }),
      selectedNode.member.ownedPaths && selectedNode.member.ownedPaths.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "sw-dag-path-list", children: selectedNode.member.ownedPaths.map((p) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "sw-dag-path-chip", title: p, children: p }, p)) }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-hv-quick-actions", "aria-label": "成员快捷操作", children: [
        hiveCanPreviewLand && onPreviewLand && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "button",
          {
            type: "button",
            className: "sw-hv-btn sw-hv-btn-accent",
            onClick: () => onPreviewLand(selectedNode.member),
            children: "预览并合入"
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
          "button",
          {
            type: "button",
            className: `sw-hv-btn ${liveExpanded ? "sw-hv-btn-telemetry" : ""}`.trim(),
            "aria-expanded": liveExpanded,
            onClick: () => setLiveExpanded((v) => !v),
            children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: `sw-hv-live-dot ${selectedLiveActive ? "sw-hv-live-dot-active" : ""}`.trim(), "aria-hidden": "true" }),
              "实时动态",
              selectedTelemetry && selectedTelemetry.step > 0 ? ` · ${selectedTelemetry.step}步` : ""
            ]
          }
        ),
        hivePrimarySecond === "steer" && onSteerMember && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "button",
          {
            type: "button",
            className: `sw-hv-btn ${steerOpen ? "sw-hv-btn-accent" : ""}`.trim(),
            "aria-expanded": steerOpen,
            onClick: () => setSteerOpen((v) => !v),
            children: "插话改向"
          }
        ),
        hivePrimarySecond === "filter" && onFilterMember && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "button",
          {
            type: "button",
            className: "sw-hv-btn",
            onClick: () => onFilterMember(selectedNode.member.name),
            children: "筛选此成员消息"
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          HiveOverflowMenu,
          {
            items: hiveOverflowItems,
            ariaLabel: `@${selectedNode.member.name} 更多操作`,
            resetKey: `${state.handoffId}:${selectedNode.member.name}`,
            upward: true,
            onOpenChange: setMenuOpen
          }
        )
      ] }),
      selectedShowShadow && shadowVerify && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(ShadowVerifyInlineCard, { status: shadowVerify }),
      steerOpen && onSteerMember && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
        MemberSteerInline,
        {
          memberName: selectedNode.member.name,
          onSteerMember,
          onClose: () => setSteerOpen(false)
        }
      ),
      liveExpanded && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(MemberLiveDrawer, { telemetry: selectedTelemetry })
    ] }),
    !previewOnly && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-hive-legend", "aria-label": "角色图例", children: [
      ["coordinator", "worker", "verifier", "critic"].map((r) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "sw-hv-stat-item", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("i", { className: "sw-hv-stat-dot", style: { background: roleColorVar(r) } }),
        ROLE_LABEL[r]
      ] }, r)),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { marginLeft: "auto", opacity: 0.8 }, children: "点击蜂格检视像素蜜蜂" })
    ] })
  ] });
}
var VIEW_ORDER = ["dag", "hive", "split"];
function HiveDagView({
  state,
  board,
  defaultView,
  previewOnly = false,
  liveTelemetry,
  shadowVerify,
  onOpenSession,
  onBoostTask,
  onBoostMember,
  onJumpSeq,
  onFilterMember,
  onPreviewLand,
  onSteerMember,
  compact = false,
  className
}) {
  const hasTasks = state.plan.length > 0;
  const initialView = defaultView ?? (hasTasks ? "dag" : "hive");
  const [view, setView] = (0, import_react.useState)(initialView);
  const [containerWidth, setContainerWidth] = (0, import_react.useState)(0);
  const hasUserSelectedRef = (0, import_react.useRef)(defaultView !== void 0);
  const hasTasksRef = (0, import_react.useRef)(hasTasks);
  hasTasksRef.current = hasTasks;
  const rootRef = (0, import_react.useRef)(null);
  const tabRefs = (0, import_react.useRef)({});
  const effectiveBoard = board ?? state.board;
  (0, import_react.useEffect)(() => {
    const el = rootRef.current;
    if (!el || typeof window === "undefined") return void 0;
    const applyWidth = () => {
      const next = el.clientWidth;
      if (next <= 0) return;
      setContainerWidth(next);
      if (!hasUserSelectedRef.current) {
        const autoView = next >= 640 ? "split" : hasTasksRef.current ? "dag" : "hive";
        setView((curr) => curr === autoView ? curr : autoView);
      }
    };
    applyWidth();
    if (typeof ResizeObserver === "function") {
      const ro = new ResizeObserver(applyWidth);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener("resize", applyWidth);
    return () => window.removeEventListener("resize", applyWidth);
  }, []);
  (0, import_react.useEffect)(() => {
    if (hasUserSelectedRef.current || containerWidth <= 0 || containerWidth >= 640) return;
    const autoView = hasTasks ? "dag" : "hive";
    setView((curr) => curr === autoView ? curr : autoView);
  }, [hasTasks, containerWidth]);
  const selectView = (nextView) => {
    hasUserSelectedRef.current = true;
    setView(nextView);
  };
  const doneCount = state.plan.filter((t) => t.status === "done").length;
  const workingCount = state.members.filter((m) => m.state === "working").length;
  const isNarrow = containerWidth > 0 && containerWidth < 640;
  const showTopShadow = Boolean(shadowVerify && shadowVerify.phase !== "idle");
  const shadowRunning = Boolean(shadowVerify && (shadowVerify.phase === "applying" || shadowVerify.phase === "verifying"));
  const handleTabListKeyDown = (e) => {
    const idx = VIEW_ORDER.indexOf(view);
    let nextIdx = -1;
    if (e.key === "ArrowRight") nextIdx = (idx + 1) % VIEW_ORDER.length;
    else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + VIEW_ORDER.length) % VIEW_ORDER.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = VIEW_ORDER.length - 1;
    if (nextIdx >= 0) {
      e.preventDefault();
      const nextView = VIEW_ORDER[nextIdx];
      selectView(nextView);
      tabRefs.current[nextView]?.focus();
    }
  };
  if (previewOnly) {
    return /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
      "div",
      {
        ref: rootRef,
        className: `sw-hv-root sw-hive-root sw-hv-preview-only sw-scope ${className ?? ""}`.trim(),
        "data-swarm-hive-dag": true,
        children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          HiveTopologyPanel,
          {
            state,
            board: effectiveBoard,
            compact: true,
            previewOnly: true,
            liveTelemetry,
            shadowVerify,
            onOpenSession,
            onBoostMember,
            onJumpSeq,
            onFilterMember,
            onPreviewLand,
            onSteerMember
          }
        )
      }
    );
  }
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
    "div",
    {
      ref: rootRef,
      className: `sw-hv-root sw-hive-root sw-scope ${isNarrow ? "sw-hv-narrow" : ""} ${className ?? ""}`.trim(),
      "data-swarm-hive-dag": true,
      children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-hv-topbar", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
            "div",
            {
              className: "sw-hv-seg",
              role: "tablist",
              "aria-label": "可视化视图切换",
              onKeyDown: handleTabListKeyDown,
              children: [
                /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
                  "button",
                  {
                    ref: (el) => {
                      tabRefs.current.dag = el;
                    },
                    type: "button",
                    role: "tab",
                    className: "sw-hv-seg-btn",
                    "aria-selected": view === "dag",
                    tabIndex: view === "dag" ? 0 : -1,
                    onClick: () => selectView("dag"),
                    children: [
                      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(DagIcon, {}),
                      "依赖图"
                    ]
                  }
                ),
                /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
                  "button",
                  {
                    ref: (el) => {
                      tabRefs.current.hive = el;
                    },
                    type: "button",
                    role: "tab",
                    className: "sw-hv-seg-btn",
                    "aria-selected": view === "hive",
                    tabIndex: view === "hive" ? 0 : -1,
                    onClick: () => selectView("hive"),
                    children: [
                      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(HexIcon, {}),
                      "蜂巢拓扑"
                    ]
                  }
                ),
                /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
                  "button",
                  {
                    ref: (el) => {
                      tabRefs.current.split = el;
                    },
                    type: "button",
                    role: "tab",
                    className: "sw-hv-seg-btn",
                    "aria-selected": view === "split",
                    tabIndex: view === "split" ? 0 : -1,
                    onClick: () => selectView("split"),
                    children: [
                      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(SplitIcon, {}),
                      "双视图"
                    ]
                  }
                )
              ]
            }
          ),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-hv-mini-stats", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "sw-hv-stat-item", children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("i", { className: "sw-hv-stat-dot", style: { background: "var(--sw-ok-dot)" } }),
              workingCount,
              " 工作中"
            ] }),
            state.plan.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "sw-hv-stat-item", children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("i", { className: "sw-hv-stat-dot", style: { background: "var(--sw-accent)" } }),
              "任务 ",
              doneCount,
              "/",
              state.plan.length
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "sw-hv-stat-item sw-hv-mono", children: [
              "#",
              state.boardHeadSeq
            ] })
          ] })
        ] }),
        showTopShadow && shadowVerify && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
          "div",
          {
            className: `sw-hv-shadow-bar ${shadowRunning ? "sw-verify-bar-active" : ""}`.trim(),
            role: "status",
            "aria-live": "polite",
            children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: shadowBadgeClass(shadowVerify.phase), children: SHADOW_PHASE_LABEL[shadowVerify.phase] }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "sw-hv-mono sw-hv-shadow-member", children: [
                "@",
                shadowVerify.member
              ] }),
              (shadowVerify.summary || shadowVerify.command) && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "sw-hv-shadow-bar-text", title: shadowVerify.summary ?? shadowVerify.command, children: shadowVerify.summary ?? shadowVerify.command })
            ]
          }
        ),
        view === "dag" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          TaskDagPanel,
          {
            state,
            compact,
            liveTelemetry,
            shadowVerify,
            onOpenSession,
            onBoostTask,
            onFilterMember,
            onPreviewLand,
            onSteerMember
          }
        ),
        view === "hive" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          HiveTopologyPanel,
          {
            state,
            board: effectiveBoard,
            compact,
            liveTelemetry,
            shadowVerify,
            onOpenSession,
            onBoostMember,
            onJumpSeq,
            onFilterMember,
            onPreviewLand,
            onSteerMember
          }
        ),
        view === "split" && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-hv-split", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
            TaskDagPanel,
            {
              state,
              compact: true,
              liveTelemetry,
              shadowVerify,
              onOpenSession,
              onBoostTask,
              onFilterMember,
              onPreviewLand,
              onSteerMember
            }
          ),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
            HiveTopologyPanel,
            {
              state,
              board: effectiveBoard,
              compact: true,
              liveTelemetry,
              shadowVerify,
              onOpenSession,
              onBoostMember,
              onJumpSeq,
              onFilterMember,
              onPreviewLand,
              onSteerMember
            }
          )
        ] })
      ]
    }
  );
}

// src/ui/ScreenshotReel.tsx
var import_react2 = require("react");
var import_react_dom = require("react-dom");
var import_jsx_runtime2 = require("react/jsx-runtime");
var ARTIFACT_ROUTE = "/api/dsh-swarm/artifact";
function buildArtifactUrl(sessionId, rawPath, retrySeed = 0) {
  const q = new URLSearchParams({ sessionId, path: rawPath });
  if (retrySeed > 0) q.set("r", String(retrySeed));
  return `${ARTIFACT_ROUTE}?${q.toString()}`;
}
function shortenPath2(p) {
  const normalized = p.replace(/\\/g, "/");
  const parts = normalized.split("/").filter(Boolean);
  if (parts.length <= 2) return p;
  return `…/${parts.slice(-2).join("/")}`;
}
function formatArtifactErrorText(status) {
  if (status === 403) {
    return {
      title: "无权访问该截图路径 (403)",
      hint: "该文件不在当前仓库或 WSL 托管工作树白名单根目录内。"
    };
  }
  if (status === 404) {
    return {
      title: "截图文件不存在或已清理 (404)",
      hint: "工作树可能已被回收，或截图路径已失效。"
    };
  }
  if (status === 401) {
    return {
      title: "鉴权已失效 (401)",
      hint: "请刷新当前会话页面后重试加载截图。"
    };
  }
  if (typeof status === "number" && status >= 400) {
    return {
      title: `图片预览不可用 (${status})`,
      hint: "服务端拒绝或未能读取该截图文件。"
    };
  }
  return {
    title: "图片预览不可用",
    hint: "未能加载该截图，请确认文件仍存在于工作区或点击重试。"
  };
}
function formatTime(ts) {
  if (!Number.isFinite(ts) || ts <= 0) return "";
  return new Date(ts).toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  });
}
function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function extractCaptionForPath(msgText, shotPath) {
  const inlineRe = new RegExp(`Screenshot:\\s*${escapeRegExp(shotPath)}\\s*[|\\-—:]\\s*([^\\r\\n]+)`, "i");
  const match = inlineRe.exec(msgText);
  if (match?.[1]?.trim()) {
    return match[1].trim();
  }
  const lines = msgText.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || /^Screenshot:/i.test(trimmed)) continue;
    const cleaned = trimmed.replace(/^(?:@[a-z0-9][a-z0-9_-]{0,23}[\s,;:]*)+/i, "").replace(/^\[(?:done|checkpoint|blocked|stall|claim|decision)\]\s*/i, "").trim();
    if (cleaned) {
      return cleaned.length > 72 ? `${cleaned.slice(0, 71)}…` : cleaned;
    }
  }
  return shortenPath2(shotPath);
}
function collectFrames(sessionId, board) {
  const frames = [];
  const seen = /* @__PURE__ */ new Set();
  const sorted = [...board].sort((a, b) => a.seq - b.seq);
  for (const msg of sorted) {
    if (!msg.screenshots || msg.screenshots.length === 0) continue;
    for (const rawPath of msg.screenshots) {
      const id = `${msg.seq}::${rawPath}`;
      if (seen.has(id)) continue;
      seen.add(id);
      frames.push({
        id,
        seq: msg.seq,
        agent: msg.author,
        path: rawPath,
        url: buildArtifactUrl(sessionId, rawPath),
        caption: extractCaptionForPath(msg.text, rawPath),
        ts: msg.ts
      });
    }
  }
  return frames;
}
function CameraIcon() {
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("svg", { width: "13", height: "13", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.9", strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("path", { d: "M4 7h3l2-2h6l2 2h3a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z" }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("circle", { cx: "12", cy: "13", r: "3.5" })
  ] });
}
function ExpandIcon() {
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("svg", { width: "14", height: "14", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "2", strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("polyline", { points: "15 3 21 3 21 9" }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("polyline", { points: "9 21 3 21 3 15" }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("line", { x1: "21", y1: "3", x2: "14", y2: "10" }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("line", { x1: "3", y1: "21", x2: "10", y2: "14" })
  ] });
}
function BrokenImageIcon() {
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("svg", { width: "18", height: "18", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.7", strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("rect", { x: "3", y: "4", width: "18", height: "16", rx: "2" }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("path", { d: "m3 16 5-5 4 4 3-3 6 6" }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("line", { x1: "2", y1: "2", x2: "22", y2: "22" })
  ] });
}
function ScreenshotReel({ sessionId, board, onJumpSeq, className }) {
  const frames = (0, import_react2.useMemo)(() => collectFrames(sessionId, board), [sessionId, board]);
  const [mode, setMode] = (0, import_react2.useState)("single");
  const [activeIdx, setActiveIdx] = (0, import_react2.useState)(0);
  const [beforeIdx, setBeforeIdx] = (0, import_react2.useState)(0);
  const [afterIdx, setAfterIdx] = (0, import_react2.useState)(0);
  const [splitPct, setSplitPct] = (0, import_react2.useState)(50);
  const [lightboxOpen, setLightboxOpen] = (0, import_react2.useState)(false);
  const [zoomed, setZoomed] = (0, import_react2.useState)(false);
  const [failedMap, setFailedMap] = (0, import_react2.useState)({});
  const [errorStatusMap, setErrorStatusMap] = (0, import_react2.useState)({});
  const [retryMap, setRetryMap] = (0, import_react2.useState)({});
  const stageRef = (0, import_react2.useRef)(null);
  const zoomBtnRef = (0, import_react2.useRef)(null);
  const closeBtnRef = (0, import_react2.useRef)(null);
  const draggingRef = (0, import_react2.useRef)(false);
  const focusTimerRef = (0, import_react2.useRef)(null);
  const probeControllersRef = (0, import_react2.useRef)(/* @__PURE__ */ new Map());
  const abortAllProbes = () => {
    for (const ctrl of probeControllersRef.current.values()) ctrl.abort();
    probeControllersRef.current.clear();
  };
  (0, import_react2.useEffect)(() => () => {
    abortAllProbes();
    if (focusTimerRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(focusTimerRef.current);
      focusTimerRef.current = null;
    }
  }, []);
  (0, import_react2.useEffect)(() => {
    abortAllProbes();
    setMode("single");
    setActiveIdx(0);
    setBeforeIdx(0);
    setAfterIdx(0);
    setSplitPct(50);
    setLightboxOpen(false);
    setZoomed(false);
    setFailedMap({});
    setErrorStatusMap({});
    setRetryMap({});
    draggingRef.current = false;
  }, [sessionId]);
  (0, import_react2.useEffect)(() => {
    if (frames.length === 0) {
      setActiveIdx(0);
      setBeforeIdx(0);
      setAfterIdx(0);
      setMode("single");
      setLightboxOpen(false);
      return;
    }
    setActiveIdx((curr) => curr >= frames.length ? frames.length - 1 : curr);
    setBeforeIdx((curr) => curr >= frames.length ? 0 : curr);
    setAfterIdx((curr) => {
      if (curr === 0 && frames.length >= 2) return frames.length - 1;
      return curr >= frames.length ? frames.length - 1 : curr;
    });
  }, [frames.length]);
  const closeLightbox = () => {
    setLightboxOpen(false);
    setZoomed(false);
    if (typeof window !== "undefined") {
      if (focusTimerRef.current !== null) window.clearTimeout(focusTimerRef.current);
      focusTimerRef.current = window.setTimeout(() => {
        focusTimerRef.current = null;
        zoomBtnRef.current?.focus();
      }, 0);
    }
  };
  (0, import_react2.useEffect)(() => {
    if (!lightboxOpen) return void 0;
    closeBtnRef.current?.focus();
    return void 0;
  }, [lightboxOpen]);
  (0, import_react2.useEffect)(() => {
    if (!lightboxOpen || typeof window === "undefined") return void 0;
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeLightbox();
      } else if (e.key === "ArrowLeft") {
        setActiveIdx((curr) => Math.max(0, curr - 1));
        setZoomed(false);
      } else if (e.key === "ArrowRight") {
        setActiveIdx((curr) => Math.min(frames.length - 1, curr + 1));
        setZoomed(false);
      } else if (e.key === "+" || e.key === "=") {
        setZoomed(true);
      } else if (e.key === "-" || e.key === "0") {
        setZoomed(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxOpen, frames.length]);
  const frameUrl = (frame) => {
    const retry = retryMap[frame.id] ?? 0;
    return retry > 0 ? buildArtifactUrl(sessionId, frame.path, retry) : frame.url;
  };
  const probeFailureStatus = (frame) => {
    if (typeof fetch !== "function" || typeof AbortController !== "function") return;
    if (probeControllersRef.current.has(frame.id)) return;
    const ctrl = new AbortController();
    probeControllersRef.current.set(frame.id, ctrl);
    const url = frameUrl(frame);
    void fetch(url, { method: "HEAD", credentials: "same-origin", signal: ctrl.signal }).then((res) => {
      if (ctrl.signal.aborted) return;
      if (res.status === 405) {
        return fetch(url, { method: "GET", credentials: "same-origin", signal: ctrl.signal }).then((getRes) => {
          if (ctrl.signal.aborted) return;
          if (!getRes.ok) {
            setErrorStatusMap((prev) => ({ ...prev, [frame.id]: getRes.status }));
          }
        });
      }
      if (!res.ok) {
        setErrorStatusMap((prev) => ({ ...prev, [frame.id]: res.status }));
      }
      return void 0;
    }).catch(() => {
    }).finally(() => {
      if (probeControllersRef.current.get(frame.id) === ctrl) {
        probeControllersRef.current.delete(frame.id);
      }
    });
  };
  const markFailed = (frame) => {
    setFailedMap((prev) => prev[frame.id] ? prev : { ...prev, [frame.id]: true });
    probeFailureStatus(frame);
  };
  const retryFrame = (id) => {
    const prevCtrl = probeControllersRef.current.get(id);
    if (prevCtrl) {
      prevCtrl.abort();
      probeControllersRef.current.delete(id);
    }
    setFailedMap((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setErrorStatusMap((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setRetryMap((prev) => ({ ...prev, [id]: (prev[id] ?? 0) + 1 }));
  };
  const updateSplitFromClientX = (clientX) => {
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = Math.max(0, Math.min(100, (clientX - rect.left) / rect.width * 100));
    setSplitPct(Math.round(pct * 10) / 10);
  };
  if (frames.length === 0) {
    return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("section", { className: `sw-reel-root sw-reel sw-scope ${className ?? ""}`.trim(), "aria-label": "验证截图回放", children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "sw-reel-head", children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { className: "sw-reel-title", children: [
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(CameraIcon, {}),
          "验证截图"
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { className: "sw-hv-card-count", children: "0 张" })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "sw-hv-empty", children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(CameraIcon, {}),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("strong", { children: "暂无验证截图" }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { children: [
          "成员在消息板附上 ",
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("code", { children: "Screenshot: 路径 | 说明" }),
          " 后，此处会自动汇集缩略图与前后对比滑块。"
        ] })
      ] })
    ] });
  }
  const activeFrame = frames[activeIdx] ?? frames[0];
  const beforeFrame = frames[beforeIdx] ?? frames[0];
  const afterFrame = frames[afterIdx] ?? frames[frames.length - 1];
  const canCompare = frames.length >= 2;
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("section", { className: `sw-reel-root sw-reel sw-scope ${className ?? ""}`.trim(), "aria-label": "验证截图进度胶片", children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "sw-reel-head", children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { className: "sw-reel-title", children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(CameraIcon, {}),
        "验证截图",
        /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { className: "sw-hv-card-count", children: [
          frames.length,
          " 张"
        ] })
      ] }),
      canCompare && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "sw-hv-seg", role: "group", "aria-label": "预览模式切换", children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
          "button",
          {
            type: "button",
            className: "sw-hv-seg-btn",
            "aria-pressed": mode === "single",
            onClick: () => setMode("single"),
            children: "单帧"
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
          "button",
          {
            type: "button",
            className: "sw-hv-seg-btn",
            "aria-pressed": mode === "compare",
            onClick: () => setMode("compare"),
            children: "前后对比"
          }
        )
      ] })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "sw-reel-body", children: [
      mode === "compare" && canCompare && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "sw-reel-compare-bar", children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { className: "sw-hv-badge", children: "A 前" }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
          "select",
          {
            className: "sw-reel-select",
            "aria-label": "选择对比前截图",
            value: beforeIdx,
            onChange: (e) => setBeforeIdx(Number.parseInt(e.target.value, 10)),
            children: frames.map((f, i) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("option", { value: i, children: [
              "#",
              f.seq,
              " · ",
              f.agent,
              " · ",
              shortenPath2(f.path)
            ] }, f.id))
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
          "button",
          {
            type: "button",
            className: "sw-hv-btn sw-hv-btn-icon",
            title: "交换前后截图",
            "aria-label": "交换前后截图",
            onClick: () => {
              setBeforeIdx(afterIdx);
              setAfterIdx(beforeIdx);
            },
            children: "⇄"
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { className: "sw-hv-badge sw-hv-badge-accent", children: "B 后" }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
          "select",
          {
            className: "sw-reel-select",
            "aria-label": "选择对比后截图",
            value: afterIdx,
            onChange: (e) => setAfterIdx(Number.parseInt(e.target.value, 10)),
            children: frames.map((f, i) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("option", { value: i, children: [
              "#",
              f.seq,
              " · ",
              f.agent,
              " · ",
              shortenPath2(f.path)
            ] }, f.id))
          }
        )
      ] }),
      mode === "compare" && canCompare ? /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(
        "div",
        {
          ref: stageRef,
          className: "sw-reel-stage",
          onPointerDown: (e) => {
            draggingRef.current = true;
            e.currentTarget.setPointerCapture?.(e.pointerId);
            updateSplitFromClientX(e.clientX);
          },
          onPointerMove: (e) => {
            if (!draggingRef.current) return;
            updateSplitFromClientX(e.clientX);
          },
          onPointerUp: () => {
            draggingRef.current = false;
          },
          onPointerCancel: () => {
            draggingRef.current = false;
          },
          onLostPointerCapture: () => {
            draggingRef.current = false;
          },
          children: [
            failedMap[afterFrame.id] ? (() => {
              const errInfo = formatArtifactErrorText(errorStatusMap[afterFrame.id]);
              return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "sw-reel-fallback", children: [
                /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(BrokenImageIcon, {}),
                /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("strong", { children: [
                  "B 帧 · ",
                  errInfo.title
                ] }),
                /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { className: "sw-reel-fallback-hint", children: errInfo.hint }),
                /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { className: "sw-hv-mono", title: afterFrame.path, children: shortenPath2(afterFrame.path) })
              ] });
            })() : /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
              "img",
              {
                className: "sw-reel-img",
                src: frameUrl(afterFrame),
                alt: `对比后 #${afterFrame.seq} ${afterFrame.caption}`,
                draggable: false,
                onError: () => markFailed(afterFrame)
              }
            ),
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
              "div",
              {
                className: "sw-reel-compare-layer",
                style: { clipPath: `inset(0 ${(100 - splitPct).toFixed(2)}% 0 0)` },
                children: failedMap[beforeFrame.id] ? (() => {
                  const errInfo = formatArtifactErrorText(errorStatusMap[beforeFrame.id]);
                  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "sw-reel-fallback", children: [
                    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(BrokenImageIcon, {}),
                    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("strong", { children: [
                      "A 帧 · ",
                      errInfo.title
                    ] }),
                    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { className: "sw-reel-fallback-hint", children: errInfo.hint }),
                    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { className: "sw-hv-mono", title: beforeFrame.path, children: shortenPath2(beforeFrame.path) })
                  ] });
                })() : /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
                  "img",
                  {
                    className: "sw-reel-img",
                    src: frameUrl(beforeFrame),
                    alt: `对比前 #${beforeFrame.seq} ${beforeFrame.caption}`,
                    draggable: false,
                    onError: () => markFailed(beforeFrame)
                  }
                )
              }
            ),
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { className: "sw-reel-compare-divider", style: { left: `${splitPct}%` }, children: /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { className: "sw-reel-compare-knob", "aria-hidden": "true", children: "⇄" }) }),
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
              "input",
              {
                type: "range",
                className: "sw-reel-compare-range",
                min: 0,
                max: 100,
                step: 1,
                value: Math.round(splitPct),
                "aria-label": "前后截图对比滑块",
                onChange: (e) => setSplitPct(Number.parseInt(e.target.value, 10))
              }
            ),
            /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { className: "sw-reel-tag sw-reel-tag-left", children: [
              "A · #",
              beforeFrame.seq,
              failedMap[beforeFrame.id] && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
                "button",
                {
                  type: "button",
                  className: "sw-reel-tag-retry",
                  onPointerDown: (e) => e.stopPropagation(),
                  onClick: () => retryFrame(beforeFrame.id),
                  children: "重试"
                }
              )
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { className: "sw-reel-tag sw-reel-tag-right", children: [
              "B · #",
              afterFrame.seq,
              failedMap[afterFrame.id] && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
                "button",
                {
                  type: "button",
                  className: "sw-reel-tag-retry",
                  onPointerDown: (e) => e.stopPropagation(),
                  onClick: () => retryFrame(afterFrame.id),
                  children: "重试"
                }
              )
            ] })
          ]
        }
      ) : /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "sw-reel-stage", children: [
        failedMap[activeFrame.id] ? (() => {
          const errInfo = formatArtifactErrorText(errorStatusMap[activeFrame.id]);
          return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "sw-reel-fallback", children: [
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(BrokenImageIcon, {}),
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("strong", { children: errInfo.title }),
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { className: "sw-reel-fallback-hint", children: errInfo.hint }),
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { className: "sw-hv-mono", title: activeFrame.path, children: shortenPath2(activeFrame.path) }),
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { type: "button", className: "sw-hv-btn", onClick: () => retryFrame(activeFrame.id), children: "重试加载" })
          ] });
        })() : /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
          "img",
          {
            className: "sw-reel-img sw-reel-img-single",
            src: frameUrl(activeFrame),
            alt: `#${activeFrame.seq} ${activeFrame.caption}`,
            loading: "lazy",
            onClick: () => setLightboxOpen(true),
            onError: () => markFailed(activeFrame)
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
          "button",
          {
            type: "button",
            className: "sw-reel-tag sw-reel-tag-left",
            style: { cursor: onJumpSeq ? "pointer" : "default" },
            title: `跳转到消息 #${activeFrame.seq}`,
            onClick: () => onJumpSeq?.(activeFrame.seq),
            children: activeIdx === frames.length - 1 ? `最新 · #${activeFrame.seq}` : `${activeIdx + 1} / ${frames.length} · #${activeFrame.seq}`
          }
        ),
        frames.length > 1 && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_jsx_runtime2.Fragment, { children: [
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
            "button",
            {
              type: "button",
              className: "sw-reel-nav sw-reel-nav-prev",
              "aria-label": "上一张截图",
              disabled: activeIdx <= 0,
              onClick: () => setActiveIdx((i) => Math.max(0, i - 1)),
              children: "‹"
            }
          ),
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
            "button",
            {
              type: "button",
              className: "sw-reel-nav sw-reel-nav-next",
              "aria-label": "下一张截图",
              disabled: activeIdx >= frames.length - 1,
              onClick: () => setActiveIdx((i) => Math.min(frames.length - 1, i + 1)),
              children: "›"
            }
          )
        ] }),
        !failedMap[activeFrame.id] && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
          "button",
          {
            ref: zoomBtnRef,
            type: "button",
            className: "sw-reel-zoom-btn",
            title: "全屏放大预览",
            "aria-label": "全屏放大预览",
            onClick: () => setLightboxOpen(true),
            children: /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(ExpandIcon, {})
          }
        )
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "sw-reel-caption-bar", children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "sw-reel-caption-main", children: [
          /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "sw-reel-caption", children: mode === "compare" && canCompare ? `对比 #${beforeFrame.seq}（${beforeFrame.caption}） → #${afterFrame.seq}（${afterFrame.caption}）` : activeFrame.caption }),
          /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "sw-reel-meta", children: [
            mode === "single" && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_jsx_runtime2.Fragment, { children: [
              /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { children: [
                "@",
                activeFrame.agent
              ] }),
              /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { children: "·" }),
              /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { className: "sw-hv-mono", title: activeFrame.path, children: shortenPath2(activeFrame.path) }),
              activeFrame.ts > 0 && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { children: [
                "· ",
                formatTime(activeFrame.ts)
              ] })
            ] }),
            mode === "compare" && canCompare && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { children: [
              "拖动滑块或使用左右方向键对比 UI 差异（",
              Math.round(splitPct),
              "%）"
            ] })
          ] })
        ] }),
        mode === "single" && onJumpSeq && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(
          "button",
          {
            type: "button",
            className: "sw-hv-btn sw-hv-btn-accent",
            onClick: () => onJumpSeq(activeFrame.seq),
            children: [
              "定位 #",
              activeFrame.seq
            ]
          }
        )
      ] }),
      frames.length > 1 && mode === "single" && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "sw-reel-track", children: [
        frames.map((frame, k) => /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
          "i",
          {
            className: k === activeIdx ? "sw-reel-track-dot-on" : void 0,
            style: { left: `${(k / (frames.length - 1) * 100).toFixed(2)}%` },
            "aria-hidden": "true"
          },
          `dot-${frame.id}`
        )),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
          "input",
          {
            type: "range",
            className: "sw-reel-scrub",
            min: 0,
            max: frames.length - 1,
            step: 1,
            value: activeIdx,
            "aria-label": "拖动浏览截图进度",
            onChange: (e) => setActiveIdx(Number.parseInt(e.target.value, 10))
          }
        )
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { className: "sw-reel-strip", role: "list", "aria-label": "截图胶片缩略图", children: frames.map((frame, i) => {
        const isCurrent = mode === "single" ? i === activeIdx : i === beforeIdx || i === afterIdx;
        return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(
          "button",
          {
            type: "button",
            role: "listitem",
            className: "sw-reel-thumb",
            "aria-current": isCurrent ? "true" : void 0,
            title: `#${frame.seq} ${frame.agent} — ${frame.caption}`,
            onClick: () => {
              if (mode === "compare") {
                setAfterIdx(i);
              } else {
                setActiveIdx(i);
              }
            },
            children: [
              failedMap[frame.id] ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { className: "sw-reel-thumb-fallback", children: /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(BrokenImageIcon, {}) }) : /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
                "img",
                {
                  className: "sw-reel-thumb-img",
                  src: frameUrl(frame),
                  alt: `缩略图 #${frame.seq}`,
                  loading: "lazy",
                  onError: () => markFailed(frame)
                }
              ),
              /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { className: "sw-reel-thumb-seq", children: [
                mode === "compare" && i === beforeIdx ? "A " : "",
                mode === "compare" && i === afterIdx ? "B " : "",
                "#",
                frame.seq
              ] })
            ]
          },
          frame.id
        );
      }) })
    ] }),
    lightboxOpen && (() => {
      const lightboxNode = /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(
        "div",
        {
          className: "sw-reel-lightbox sw-scope",
          role: "dialog",
          "aria-modal": "true",
          "aria-label": "截图全屏放大预览",
          onClick: (e) => {
            if (e.target === e.currentTarget) {
              closeLightbox();
            }
          },
          children: [
            /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "sw-reel-lightbox-head", children: [
              /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { className: "sw-hv-badge sw-hv-mono", children: [
                "#",
                activeFrame.seq
              ] }),
              /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("strong", { className: "sw-hv-mono", children: activeFrame.agent }),
              /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { className: "sw-reel-lightbox-counter", children: [
                activeIdx + 1,
                " / ",
                frames.length
              ] }),
              /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { className: "sw-reel-lightbox-spacer" }),
              /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
                "button",
                {
                  type: "button",
                  className: "sw-hv-btn",
                  onClick: () => setZoomed((z) => !z),
                  children: zoomed ? "适应窗口 (0)" : "原尺寸放大 (+)"
                }
              ),
              onJumpSeq && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(
                "button",
                {
                  type: "button",
                  className: "sw-hv-btn",
                  onClick: () => {
                    setLightboxOpen(false);
                    setZoomed(false);
                    onJumpSeq(activeFrame.seq);
                  },
                  children: [
                    "跳转消息 #",
                    activeFrame.seq
                  ]
                }
              ),
              /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
                "button",
                {
                  ref: closeBtnRef,
                  type: "button",
                  className: "sw-hv-btn",
                  "aria-label": "关闭放大预览",
                  onClick: closeLightbox,
                  children: "关闭 (Esc)"
                }
              )
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "sw-reel-lightbox-stage", children: [
              /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { className: `sw-reel-lightbox-scroll ${zoomed ? "sw-reel-lightbox-scroll-zoom" : "sw-reel-lightbox-scroll-fit"}`, children: failedMap[activeFrame.id] ? (() => {
                const errInfo = formatArtifactErrorText(errorStatusMap[activeFrame.id]);
                return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "sw-reel-fallback", children: [
                  /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(BrokenImageIcon, {}),
                  /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("strong", { children: errInfo.title }),
                  /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { className: "sw-reel-fallback-hint", children: errInfo.hint }),
                  /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { className: "sw-hv-mono", children: activeFrame.path }),
                  /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { type: "button", className: "sw-hv-btn", onClick: () => retryFrame(activeFrame.id), children: "重试加载" })
                ] });
              })() : /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
                "img",
                {
                  className: `sw-reel-lightbox-img ${zoomed ? "sw-reel-lightbox-img-zoom" : ""}`,
                  src: frameUrl(activeFrame),
                  alt: `放大预览 #${activeFrame.seq} ${activeFrame.caption}`,
                  onClick: () => setZoomed((z) => !z),
                  onError: () => markFailed(activeFrame)
                }
              ) }),
              frames.length > 1 && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_jsx_runtime2.Fragment, { children: [
                /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
                  "button",
                  {
                    type: "button",
                    className: "sw-reel-nav sw-reel-nav-prev",
                    "aria-label": "上一张",
                    disabled: activeIdx <= 0,
                    onClick: () => {
                      setActiveIdx((i) => Math.max(0, i - 1));
                      setZoomed(false);
                    },
                    children: "‹"
                  }
                ),
                /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
                  "button",
                  {
                    type: "button",
                    className: "sw-reel-nav sw-reel-nav-next",
                    "aria-label": "下一张",
                    disabled: activeIdx >= frames.length - 1,
                    onClick: () => {
                      setActiveIdx((i) => Math.min(frames.length - 1, i + 1));
                      setZoomed(false);
                    },
                    children: "›"
                  }
                )
              ] })
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "sw-reel-lightbox-foot", children: [
              /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "sw-reel-lightbox-cap", children: activeFrame.caption }),
              /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { className: "sw-reel-lightbox-meta", title: activeFrame.path, children: activeFrame.path }),
              frames.length > 1 && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { className: "sw-reel-strip", "aria-label": "切换截图", children: frames.map((frame, i) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(
                "button",
                {
                  type: "button",
                  className: "sw-reel-thumb",
                  "aria-current": i === activeIdx ? "true" : void 0,
                  onClick: () => {
                    setActiveIdx(i);
                    setZoomed(false);
                  },
                  children: [
                    failedMap[frame.id] ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { className: "sw-reel-thumb-fallback", children: /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(BrokenImageIcon, {}) }) : /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("img", { className: "sw-reel-thumb-img", src: frameUrl(frame), alt: `#${frame.seq}` }),
                    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { className: "sw-reel-thumb-seq", children: [
                      mode === "compare" && i === beforeIdx ? "A " : "",
                      mode === "compare" && i === afterIdx ? "B " : "",
                      "#",
                      frame.seq
                    ] })
                  ]
                },
                frame.id
              )) })
            ] })
          ]
        }
      );
      return typeof document !== "undefined" ? (0, import_react_dom.createPortal)(lightboxNode, document.body) : lightboxNode;
    })()
  ] });
}

// src/ui/LandDiffModal.tsx
var import_react3 = require("react");
var import_react_dom2 = require("react-dom");
var import_jsx_runtime3 = require("react/jsx-runtime");
var HUNK_RE = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/;
var DIFF_GIT_RE = /^diff --git "?a\/(.+?)"? "?b\/(.+?)"?$/;
var CONFLICT_MARKER_RE = /^(?:<<<<<<<|=======|>>>>>>>)(?:\s|$)/;
function stripQuotes(raw) {
  if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) {
    return raw.slice(1, -1);
  }
  return raw;
}
function unprefixPath(raw) {
  const clean = stripQuotes(raw.trim());
  if (clean === "/dev/null") return "";
  if (clean.startsWith("a/") || clean.startsWith("b/")) return clean.slice(2);
  return clean;
}
function parseUnifiedDiff(diffText) {
  if (!diffText || !diffText.trim()) return [];
  const rawLines = diffText.split(/\r?\n/);
  const sections = [];
  let current = null;
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;
  const ensureCurrent = (fallbackPath) => {
    if (!current) {
      current = {
        path: fallbackPath,
        additions: 0,
        deletions: 0,
        hasConflictMarker: false,
        lines: []
      };
      sections.push(current);
    }
    return current;
  };
  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i];
    if (i === rawLines.length - 1 && line === "") continue;
    const gitMatch = DIFF_GIT_RE.exec(line);
    if (gitMatch) {
      current = {
        path: unprefixPath(gitMatch[2]) || unprefixPath(gitMatch[1]),
        additions: 0,
        deletions: 0,
        hasConflictMarker: false,
        lines: []
      };
      sections.push(current);
      inHunk = false;
      oldLine = 0;
      newLine = 0;
      continue;
    }
    if (line.startsWith("--- ")) {
      const target2 = ensureCurrent("变更文件");
      const candidate = unprefixPath(line.slice(4));
      if (candidate && (!target2.path || target2.path === "变更文件")) target2.path = candidate;
      target2.lines.push({ kind: "meta", content: line, oldNo: null, newNo: null });
      continue;
    }
    if (line.startsWith("+++ ")) {
      const target2 = ensureCurrent("变更文件");
      const candidate = unprefixPath(line.slice(4));
      if (candidate) target2.path = candidate;
      target2.lines.push({ kind: "meta", content: line, oldNo: null, newNo: null });
      continue;
    }
    const hunkMatch = HUNK_RE.exec(line);
    if (hunkMatch) {
      const target2 = ensureCurrent("变更文件");
      oldLine = Number.parseInt(hunkMatch[1], 10);
      newLine = Number.parseInt(hunkMatch[2], 10);
      inHunk = true;
      target2.lines.push({ kind: "hunk", content: line, oldNo: null, newNo: null });
      continue;
    }
    if (!inHunk) {
      const target2 = ensureCurrent("变更文件");
      if (CONFLICT_MARKER_RE.test(line)) {
        target2.hasConflictMarker = true;
        target2.lines.push({ kind: "conflict", content: line, oldNo: null, newNo: null });
      } else {
        target2.lines.push({ kind: "meta", content: line, oldNo: null, newNo: null });
      }
      continue;
    }
    const target = ensureCurrent("变更文件");
    const bodyText = line.slice(1);
    if (CONFLICT_MARKER_RE.test(line) || line.length > 0 && CONFLICT_MARKER_RE.test(bodyText)) {
      target.hasConflictMarker = true;
      target.lines.push({
        kind: "conflict",
        content: line,
        oldNo: null,
        newNo: null
      });
      continue;
    }
    if (line.startsWith("+")) {
      target.additions += 1;
      target.lines.push({ kind: "add", content: line, oldNo: null, newNo: newLine });
      newLine += 1;
    } else if (line.startsWith("-")) {
      target.deletions += 1;
      target.lines.push({ kind: "del", content: line, oldNo: oldLine, newNo: null });
      oldLine += 1;
    } else if (line.startsWith("\\")) {
      target.lines.push({ kind: "meta", content: line, oldNo: null, newNo: null });
    } else {
      target.lines.push({ kind: "context", content: line, oldNo: oldLine, newNo: newLine });
      oldLine += 1;
      newLine += 1;
    }
  }
  return sections.map((sec, idx) => ({
    id: `diff-${idx}-${sec.path}`,
    path: sec.path,
    additions: sec.additions,
    deletions: sec.deletions,
    hasConflictMarker: sec.hasConflictMarker,
    lines: sec.lines
  }));
}
var FILE_STATUS_LABEL = {
  A: "新增",
  M: "修改",
  D: "删除",
  R: "重命名"
};
var FILE_STATUS_CLASS = {
  A: "sw-diff-file-a",
  M: "sw-diff-file-m",
  D: "sw-diff-file-d",
  R: "sw-diff-file-r"
};
var ROLE_LABEL2 = {
  coordinator: "协调者",
  worker: "执行者",
  verifier: "验证者",
  critic: "攻坚专家"
};
var SHADOW_PHASE_LABEL2 = {
  idle: "待命",
  applying: "正在同步影子集成树…",
  verifying: "影子集成验证中…",
  passed: "影子集成验证通过，已安全合入主工作树",
  failed: "影子集成验证未通过（主工作树保持完好）"
};
function CloseIcon() {
  return /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("svg", { width: 16, height: 16, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round", "aria-hidden": "true", children: [
    /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("line", { x1: "4", y1: "4", x2: "12", y2: "12" }),
    /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("line", { x1: "12", y1: "4", x2: "4", y2: "12" })
  ] });
}
function MergeIcon() {
  return /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("svg", { width: 15, height: 15, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", children: [
    /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("circle", { cx: "18", cy: "18", r: "3" }),
    /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("circle", { cx: "6", cy: "6", r: "3" }),
    /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("path", { d: "M6 21V9a9 9 0 0 0 9 9" })
  ] });
}
function WarnIcon() {
  return /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("svg", { width: 15, height: 15, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", children: [
    /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("path", { d: "M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" }),
    /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("line", { x1: "12", y1: "9", x2: "12", y2: "13" }),
    /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("line", { x1: "12", y1: "17", x2: "12.01", y2: "17" })
  ] });
}
function CheckIcon() {
  return /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("svg", { width: 15, height: 15, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", children: /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("polyline", { points: "20 6 9 17 4 12" }) });
}
function shortenPath3(p) {
  const parts = p.replace(/\\/g, "/").split("/").filter(Boolean);
  if (parts.length <= 3) return p;
  return `…/${parts.slice(-3).join("/")}`;
}
function buildInitialCheckedSet(res) {
  if (!res?.ok || res.files.length === 0) return /* @__PURE__ */ new Set();
  const nonArtifacts = res.files.filter((f) => !f.buildArtifactWarning);
  if (nonArtifacts.length > 0) {
    return new Set(nonArtifacts.map((f) => f.path));
  }
  return /* @__PURE__ */ new Set();
}
function LandDiffModal({
  open,
  sessionId,
  workerName,
  workerRole,
  workerAgentRuntime,
  workerAgentEnv,
  workspacePath,
  ownedPaths,
  shadowVerify,
  request,
  initialPreview,
  onClose,
  onLanded,
  onSteerSent
}) {
  const titleId = (0, import_react3.useId)();
  const descId = (0, import_react3.useId)();
  const [preview, setPreview] = (0, import_react3.useState)(initialPreview ?? null);
  const [loading, setLoading] = (0, import_react3.useState)(open && initialPreview === void 0);
  const [previewError, setPreviewError] = (0, import_react3.useState)(() => initialPreview && !initialPreview.ok ? initialPreview.error || "无法生成变更预览，请确认工作树状态后重试。" : "");
  const [previewConflict, setPreviewConflict] = (0, import_react3.useState)(() => initialPreview && initialPreview.ok && initialPreview.error ? initialPreview.error : "");
  const [selectedFile, setSelectedFile] = (0, import_react3.useState)(null);
  const [checkedFiles, setCheckedFiles] = (0, import_react3.useState)(() => buildInitialCheckedSet(initialPreview));
  const [skipVerify, setSkipVerify] = (0, import_react3.useState)(false);
  const [loadedFileDiffs, setLoadedFileDiffs] = (0, import_react3.useState)({});
  const [sendBackPhase, setSendBackPhase] = (0, import_react3.useState)("idle");
  const [sendBackError, setSendBackError] = (0, import_react3.useState)("");
  const [applyPhase, setApplyPhase] = (0, import_react3.useState)("idle");
  const [landResult, setLandResult] = (0, import_react3.useState)(null);
  const [applyError, setApplyError] = (0, import_react3.useState)("");
  const [reloadTick, setReloadTick] = (0, import_react3.useState)(0);
  const mountedRef = (0, import_react3.useRef)(true);
  const applyAbortRef = (0, import_react3.useRef)(null);
  const auxAbortRef = (0, import_react3.useRef)(null);
  const applyPhaseRef = (0, import_react3.useRef)(applyPhase);
  const onCloseRef = (0, import_react3.useRef)(onClose);
  const closeBtnRef = (0, import_react3.useRef)(null);
  const previousFocusRef = (0, import_react3.useRef)(null);
  applyPhaseRef.current = applyPhase;
  onCloseRef.current = onClose;
  (0, import_react3.useEffect)(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      applyAbortRef.current?.abort();
      auxAbortRef.current?.abort();
    };
  }, []);
  (0, import_react3.useEffect)(() => {
    if (!open || typeof document === "undefined" || typeof window === "undefined") return void 0;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeBtnRef.current?.focus();
    const onKeyDown = (e) => {
      if (e.key === "Escape" && applyPhaseRef.current !== "applying") {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      previousFocusRef.current?.focus?.();
    };
  }, [open]);
  (0, import_react3.useEffect)(() => {
    if (!open) return void 0;
    setSelectedFile(null);
    setApplyPhase("idle");
    setLandResult(null);
    setApplyError("");
    setPreviewConflict("");
    setSkipVerify(false);
    setLoadedFileDiffs({});
    setSendBackPhase("idle");
    setSendBackError("");
    if (initialPreview !== void 0 && reloadTick === 0) {
      setPreview(initialPreview);
      setCheckedFiles(buildInitialCheckedSet(initialPreview));
      setLoading(false);
      setPreviewError(initialPreview && !initialPreview.ok ? initialPreview.error || "无法生成变更预览，请确认工作树状态后重试。" : "");
      setPreviewConflict(initialPreview && initialPreview.ok && initialPreview.error ? initialPreview.error : "");
      return void 0;
    }
    const ac = new AbortController();
    setLoading(true);
    setPreviewError("");
    setPreviewConflict("");
    setPreview(null);
    setCheckedFiles(/* @__PURE__ */ new Set());
    void request("previewLand", { sessionId, workerName }, ac.signal).then((res) => {
      if (!mountedRef.current || ac.signal.aborted) return;
      setPreview(res);
      setCheckedFiles(buildInitialCheckedSet(res));
      if (!res.ok) {
        setPreviewError(res.error || "无法生成变更预览，请确认工作树状态后重试。");
      } else if (res.error) {
        setPreviewConflict(res.error);
      }
    }).catch((err) => {
      if (!mountedRef.current || ac.signal.aborted) return;
      setPreviewError(err instanceof Error && err.message ? err.message : "加载变更预览失败，请重试。");
    }).finally(() => {
      if (mountedRef.current && !ac.signal.aborted) setLoading(false);
    });
    return () => ac.abort();
  }, [open, sessionId, workerName, request, initialPreview, reloadTick]);
  const parsedFiles = (0, import_react3.useMemo)(() => {
    if (!preview?.diff) return [];
    return parseUnifiedDiff(preview.diff);
  }, [preview?.diff]);
  const fileCounts = (0, import_react3.useMemo)(() => {
    const counts = { A: 0, M: 0, D: 0, R: 0 };
    if (!preview) return counts;
    for (const f of preview.files) {
      counts[f.status] += 1;
    }
    return counts;
  }, [preview]);
  const fileMetaByPath = (0, import_react3.useMemo)(() => {
    const map = /* @__PURE__ */ new Map();
    if (!preview) return map;
    for (const f of preview.files) map.set(f.path, f);
    return map;
  }, [preview]);
  const effectiveParsedFiles = (0, import_react3.useMemo)(() => {
    const out = [];
    const seenPaths = /* @__PURE__ */ new Set();
    for (const f of parsedFiles) {
      seenPaths.add(f.path);
      const override = loadedFileDiffs[f.path]?.parsed;
      out.push(override ?? f);
    }
    if (preview) {
      for (const meta of preview.files) {
        if (!seenPaths.has(meta.path) && loadedFileDiffs[meta.path]?.parsed) {
          out.push(loadedFileDiffs[meta.path].parsed);
        }
      }
    }
    return out;
  }, [parsedFiles, loadedFileDiffs, preview]);
  const hasConflictMarkers = (0, import_react3.useMemo)(
    () => effectiveParsedFiles.some((f) => f.hasConflictMarker),
    [effectiveParsedFiles]
  );
  const visibleDiffFiles = (0, import_react3.useMemo)(() => {
    if (!selectedFile) return effectiveParsedFiles;
    return effectiveParsedFiles.filter((f) => f.path === selectedFile);
  }, [effectiveParsedFiles, selectedFile]);
  const missingDiffMetas = (0, import_react3.useMemo)(() => {
    if (!preview) return [];
    const present = new Set(effectiveParsedFiles.map((f) => f.path));
    return preview.files.filter(
      (f) => !present.has(f.path) && (selectedFile === null || selectedFile === f.path)
    );
  }, [preview, effectiveParsedFiles, selectedFile]);
  const totalAdditions = (0, import_react3.useMemo)(
    () => effectiveParsedFiles.reduce((acc, f) => acc + f.additions, 0),
    [effectiveParsedFiles]
  );
  const totalDeletions = (0, import_react3.useMemo)(
    () => effectiveParsedFiles.reduce((acc, f) => acc + f.deletions, 0),
    [effectiveParsedFiles]
  );
  if (!open) return null;
  const previewFiles = preview?.files ?? [];
  const hasFiles = previewFiles.length > 0 || parsedFiles.length > 0;
  const hasBuildArtifacts = previewFiles.some((f) => Boolean(f.buildArtifactWarning));
  const hasScopeWarnings = previewFiles.some((f) => Boolean(f.ownedPathWarning));
  const checkedCount = previewFiles.length > 0 ? previewFiles.filter((f) => checkedFiles.has(f.path)).length : parsedFiles.length;
  const allChecked = previewFiles.length > 0 && checkedCount === previewFiles.length;
  const hasConflict = Boolean(previewConflict) || hasConflictMarkers;
  const activeShadowVerify = landResult?.shadowVerify && landResult.shadowVerify.phase !== "idle" ? landResult.shadowVerify : shadowVerify && shadowVerify.member === workerName && shadowVerify.phase !== "idle" ? shadowVerify : null;
  const canConfirmLand = !loading && Boolean(preview?.ok) && hasFiles && checkedCount > 0 && !hasConflict && applyPhase !== "applying" && applyPhase !== "success";
  const runtimeChip = formatRuntimeChip(workerAgentRuntime, workerAgentEnv);
  const workerBeeState = hasConflict || applyPhase === "error" ? "blocked" : applyPhase === "success" ? "landed" : applyPhase === "applying" ? "working" : "waiting";
  const toggleFileChecked = (filePath) => {
    setCheckedFiles((prev) => {
      const next = new Set(prev);
      if (next.has(filePath)) next.delete(filePath);
      else next.add(filePath);
      return next;
    });
  };
  const handleSelectAll = () => {
    setCheckedFiles(new Set(previewFiles.map((f) => f.path)));
  };
  const handleUnselectAll = () => {
    setCheckedFiles(/* @__PURE__ */ new Set());
  };
  const handleUncheckBuildArtifacts = () => {
    setCheckedFiles((prev) => {
      const next = new Set(prev);
      for (const f of previewFiles) {
        if (f.buildArtifactWarning) next.delete(f.path);
      }
      return next;
    });
  };
  const handleLoadFullDiff = (filePath) => {
    if (loadedFileDiffs[filePath]?.loading) return;
    const ac = new AbortController();
    auxAbortRef.current = ac;
    setLoadedFileDiffs((prev) => ({
      ...prev,
      [filePath]: { loading: true, loadedFull: false, parsed: prev[filePath]?.parsed ?? null, error: "" }
    }));
    void request("getFileDiff", { sessionId, workerName, filePath }, ac.signal).then((res) => {
      if (!mountedRef.current || ac.signal.aborted) return;
      if (!res.ok) {
        setLoadedFileDiffs((prev) => ({
          ...prev,
          [filePath]: {
            loading: false,
            loadedFull: false,
            parsed: prev[filePath]?.parsed ?? null,
            error: res.error || "加载完整差异失败"
          }
        }));
        return;
      }
      const parsedList = parseUnifiedDiff(res.diff);
      const matched = parsedList.find((p) => p.path === filePath) ?? parsedList[0] ?? null;
      setLoadedFileDiffs((prev) => ({
        ...prev,
        [filePath]: {
          loading: false,
          loadedFull: !res.truncated,
          parsed: matched,
          error: ""
        }
      }));
    }).catch((err) => {
      if (!mountedRef.current || ac.signal.aborted) return;
      setLoadedFileDiffs((prev) => ({
        ...prev,
        [filePath]: {
          loading: false,
          loadedFull: false,
          parsed: prev[filePath]?.parsed ?? null,
          error: err instanceof Error && err.message ? err.message : "加载完整差异失败"
        }
      }));
    });
  };
  const handleSendBackConflict = () => {
    if (sendBackPhase === "sending") return;
    const ac = new AbortController();
    auxAbortRef.current = ac;
    setSendBackPhase("sending");
    setSendBackError("");
    const conflictContext = previewConflict || "检测到合并冲突或冲突标记（<<<<<<< / >>>>>>>），请在工作树内基于最新主线消解冲突并通过验证后重新汇报。";
    void request(
      "rejectAndRetryWorker",
      { sessionId, workerName, reason: conflictContext },
      ac.signal
    ).catch((err) => {
      if (ac.signal.aborted) throw err;
      return request(
        "steerWorker",
        { sessionId, workerName, message: `[冲突需消解] ${conflictContext}` },
        ac.signal
      );
    }).then(() => {
      if (!mountedRef.current || ac.signal.aborted) return;
      setSendBackPhase("sent");
      onSteerSent?.(workerName, conflictContext);
    }).catch((err) => {
      if (!mountedRef.current || ac.signal.aborted) return;
      setSendBackPhase("error");
      setSendBackError(err instanceof Error && err.message ? err.message : "发回成员消解冲突失败，请重试。");
    });
  };
  const handleConfirmLand = () => {
    if (!canConfirmLand) return;
    applyAbortRef.current?.abort();
    const ac = new AbortController();
    applyAbortRef.current = ac;
    setApplyPhase("applying");
    setApplyError("");
    const includeFiles = previewFiles.length > 0 ? previewFiles.filter((f) => checkedFiles.has(f.path)).map((f) => f.path) : void 0;
    void request(
      "landMember",
      {
        sessionId,
        workerName,
        includeFiles,
        skipVerify: skipVerify || void 0
      },
      ac.signal
    ).then((res) => {
      if (!mountedRef.current || ac.signal.aborted) return;
      setLandResult(res);
      if (res.ok) {
        setApplyPhase("success");
        onLanded?.(res);
      } else {
        setApplyPhase("error");
        setApplyError(res.conflict || res.summary || "合入主工作树时发生冲突或验证未通过。");
      }
    }).catch((err) => {
      if (!mountedRef.current || ac.signal.aborted) return;
      setApplyPhase("error");
      setApplyError(err instanceof Error && err.message ? err.message : "合入请求失败，请重试。");
    }).finally(() => {
      if (applyAbortRef.current === ac) applyAbortRef.current = null;
    });
  };
  const handleBackdropClick = () => {
    if (applyPhase !== "applying") onClose();
  };
  const modalNode = /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
    "div",
    {
      className: "sw-scope sw-modal-root sw-modal-backdrop",
      role: "presentation",
      "data-swarm-land-modal": "",
      onClick: handleBackdropClick,
      children: /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)(
        "div",
        {
          className: "sw-modal-dialog",
          role: "dialog",
          "aria-modal": "true",
          "aria-labelledby": titleId,
          "aria-describedby": descId,
          onClick: (e) => e.stopPropagation(),
          children: [
            /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("header", { className: "sw-modal-head", children: [
              /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
                "div",
                {
                  className: "sw-bee-tile sw-bee-tile-sm sw-modal-bee-tile",
                  style: getBeeTileStyle(workerName, false),
                  "aria-hidden": "true",
                  children: /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(PixelBee, { name: workerName, state: workerBeeState, scale: 1 })
                }
              ),
              /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "sw-modal-title-group", children: [
                /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("h2", { id: titleId, className: "sw-modal-title", children: [
                  "预览并合入 @",
                  workerName,
                  workerRole && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { className: `sw-modal-role sw-pill-role-${workerRole}`, children: ROLE_LABEL2[workerRole] }),
                  runtimeChip && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { className: runtimeChip.isWsl ? "sw-runtime-chip sw-runtime-chip-wsl" : "sw-runtime-chip", children: runtimeChip.label })
                ] }),
                /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("p", { id: descId, className: "sw-modal-subtitle", children: [
                  preview?.baseSha ? /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("span", { className: "sw-modal-meta-item", children: [
                    "基准提交 ",
                    preview.baseSha.slice(0, 8)
                  ] }) : null,
                  workspacePath ? /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { className: "sw-modal-meta-item", title: workspacePath, children: shortenPath3(workspacePath) }) : null,
                  ownedPaths && ownedPaths.length > 0 ? /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("span", { className: "sw-modal-meta-item", title: ownedPaths.join("\n"), children: [
                    "负责范围：",
                    ownedPaths.join(", ")
                  ] }) : null,
                  !preview?.baseSha && !workspacePath && !(ownedPaths && ownedPaths.length > 0) && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { children: "将工作树中的新增、修改与删除安全应用到主工作树" })
                ] })
              ] }),
              /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
                "button",
                {
                  ref: closeBtnRef,
                  type: "button",
                  className: "sw-modal-close",
                  "aria-label": "关闭预览弹窗",
                  disabled: applyPhase === "applying",
                  onClick: onClose,
                  children: /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(CloseIcon, {})
                }
              )
            ] }),
            applyPhase === "success" && landResult && /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "sw-modal-banner sw-modal-banner-ok", role: "status", children: [
              /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(CheckIcon, {}),
              /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "sw-modal-banner-body", children: [
                /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("strong", { children: [
                  "已成功合入主工作树（",
                  landResult.appliedFiles.length,
                  " 个文件",
                  landResult.landId ? ` · #${landResult.landId.slice(0, 8)}` : "",
                  "）"
                ] }),
                landResult.summary && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { children: landResult.summary })
              ] })
            ] }),
            (applyPhase === "error" || previewError || hasConflict) && applyPhase !== "success" && /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "sw-modal-banner sw-modal-banner-danger", role: "alert", children: [
              /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(WarnIcon, {}),
              /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "sw-modal-banner-body", children: [
                /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("strong", { children: applyPhase === "error" ? "合入冲突或验证未通过（主工作树已安全保留）" : previewError ? "变更预览加载失败" : previewConflict ? "检测到潜在合入冲突（工作树已安全保留）" : "检测到潜在冲突标记" }),
                /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { children: applyPhase === "error" ? applyError : previewError || previewConflict || "补丁内包含 <<<<<<< / >>>>>>> 冲突标记，已禁用直接合入，请发回作者消解冲突。" }),
                sendBackPhase === "sent" && /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("span", { className: "sw-modal-banner-note", children: [
                  "已发回 @",
                  workerName,
                  " 处理冲突，工作树保留待更新。"
                ] }),
                sendBackPhase === "error" && sendBackError && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { className: "sw-modal-banner-note", children: sendBackError })
              ] }),
              /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "sw-modal-banner-actions", children: [
                previewError && !loading && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
                  "button",
                  {
                    type: "button",
                    className: "sw-modal-btn sw-modal-btn-ghost",
                    onClick: () => setReloadTick((v) => v + 1),
                    children: "重新加载"
                  }
                ),
                hasConflict && sendBackPhase !== "sent" && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
                  "button",
                  {
                    type: "button",
                    className: "sw-modal-btn sw-modal-btn-primary",
                    disabled: sendBackPhase === "sending",
                    onClick: handleSendBackConflict,
                    children: sendBackPhase === "sending" ? "正在发回…" : `发回 @${workerName} 自动消解冲突`
                  }
                )
              ] })
            ] }),
            preview?.truncated && applyPhase !== "success" && /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "sw-modal-banner sw-modal-banner-warn", role: "status", children: [
              /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(WarnIcon, {}),
              /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("div", { className: "sw-modal-banner-body", children: /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { children: "变更内容较长，预览已截断展示前段内容；可点击单文件卡片上的「加载完整 Diff」按需拉取，确认合入时仍会应用勾选文件的完整补丁。" }) })
            ] }),
            (hasScopeWarnings || hasBuildArtifacts) && !loading && preview?.ok && applyPhase !== "success" && /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "sw-modal-banner sw-modal-banner-warn", role: "status", children: [
              /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(WarnIcon, {}),
              /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("div", { className: "sw-modal-banner-body", children: /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("span", { children: [
                hasScopeWarnings ? "部分文件超出成员声明的负责路径（超出职责路径）。" : "",
                hasBuildArtifacts ? "检测到疑似构建产物，已默认取消勾选以避免误合入。" : ""
              ] }) })
            ] }),
            (activeShadowVerify || applyPhase === "applying" && !skipVerify) && /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)(
              "div",
              {
                className: `sw-shadow-verify-panel sw-shadow-verify-${activeShadowVerify?.phase ?? "verifying"}`,
                role: "status",
                "aria-live": "polite",
                children: [
                  /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "sw-shadow-verify-head", children: [
                    (activeShadowVerify?.phase === "applying" || activeShadowVerify?.phase === "verifying" || !activeShadowVerify) && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { className: "sw-diff-spinner sw-diff-spinner-btn", "aria-hidden": "true" }),
                    /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("strong", { className: "sw-shadow-verify-title", children: activeShadowVerify ? SHADOW_PHASE_LABEL2[activeShadowVerify.phase] : "影子集成验证中…" }),
                    activeShadowVerify?.command && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("code", { className: "sw-shadow-verify-cmd", title: activeShadowVerify.command, children: activeShadowVerify.command })
                  ] }),
                  (activeShadowVerify?.phase === "applying" || activeShadowVerify?.phase === "verifying" || !activeShadowVerify) && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("div", { className: "sw-shadow-verify-bar sw-verify-bar-active", "aria-hidden": "true" }),
                  activeShadowVerify?.summary && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("div", { className: "sw-shadow-verify-summary", children: activeShadowVerify.summary }),
                  activeShadowVerify?.tailLines && activeShadowVerify.tailLines.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("pre", { className: "sw-shadow-verify-tail", children: activeShadowVerify.tailLines.join("\n") })
                ]
              }
            ),
            !loading && preview?.ok && preview.files.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "sw-diff-toolbar", children: [
              /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "sw-diff-counts", children: [
                /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("span", { className: "sw-diff-stat-total", children: [
                  preview.files.length,
                  " 个文件"
                ] }),
                /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("span", { className: "sw-diff-selected-count sw-tabular", children: [
                  "已选 ",
                  checkedCount,
                  "/",
                  preview.files.length
                ] }),
                fileCounts.A > 0 && /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("span", { className: "sw-diff-count sw-diff-count-a", children: [
                  "+",
                  fileCounts.A,
                  " 新增"
                ] }),
                fileCounts.M > 0 && /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("span", { className: "sw-diff-count sw-diff-count-m", children: [
                  fileCounts.M,
                  " 修改"
                ] }),
                fileCounts.D > 0 && /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("span", { className: "sw-diff-count sw-diff-count-d", children: [
                  "-",
                  fileCounts.D,
                  " 删除"
                ] }),
                fileCounts.R > 0 && /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("span", { className: "sw-diff-count sw-diff-count-r", children: [
                  fileCounts.R,
                  " 重命名"
                ] }),
                /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "sw-diff-select-controls", children: [
                  /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
                    "button",
                    {
                      type: "button",
                      className: "sw-diff-mini-btn",
                      disabled: allChecked || applyPhase === "applying",
                      onClick: handleSelectAll,
                      children: "全选"
                    }
                  ),
                  /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
                    "button",
                    {
                      type: "button",
                      className: "sw-diff-mini-btn",
                      disabled: checkedCount === 0 || applyPhase === "applying",
                      onClick: handleUnselectAll,
                      children: "全不选"
                    }
                  ),
                  hasBuildArtifacts && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
                    "button",
                    {
                      type: "button",
                      className: "sw-diff-mini-btn",
                      disabled: applyPhase === "applying",
                      onClick: handleUncheckBuildArtifacts,
                      children: "排除构建产物"
                    }
                  )
                ] }),
                (totalAdditions > 0 || totalDeletions > 0) && /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("span", { className: "sw-diff-line-totals", children: [
                  /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("span", { className: "sw-diff-add-num", children: [
                    "+",
                    totalAdditions
                  ] }),
                  /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("span", { className: "sw-diff-del-num", children: [
                    "-",
                    totalDeletions
                  ] })
                ] })
              ] }),
              /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "sw-diff-file-pills", role: "group", "aria-label": "变更文件筛选", children: [
                /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
                  "button",
                  {
                    type: "button",
                    "aria-pressed": selectedFile === null,
                    className: `sw-diff-file-pill${selectedFile === null ? " sw-diff-file-pill-active" : ""}`,
                    onClick: () => setSelectedFile(null),
                    children: "全部文件"
                  }
                ),
                preview.files.map((f) => {
                  const isChecked = checkedFiles.has(f.path);
                  return /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)(
                    "div",
                    {
                      className: `sw-diff-file-chip${isChecked ? "" : " sw-diff-file-chip-unchecked"}`,
                      children: [
                        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
                          "input",
                          {
                            type: "checkbox",
                            className: "sw-diff-file-checkbox",
                            checked: isChecked,
                            disabled: applyPhase === "applying" || applyPhase === "success",
                            "aria-label": `选择合入文件 ${f.path}`,
                            onChange: () => toggleFileChecked(f.path)
                          }
                        ),
                        /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)(
                          "button",
                          {
                            type: "button",
                            "aria-pressed": selectedFile === f.path,
                            className: `sw-diff-file-pill ${FILE_STATUS_CLASS[f.status]}${selectedFile === f.path ? " sw-diff-file-pill-active" : ""}`,
                            title: `${FILE_STATUS_LABEL[f.status]}：${f.path}`,
                            onClick: () => setSelectedFile((curr) => curr === f.path ? null : f.path),
                            children: [
                              /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { className: "sw-diff-status-badge", children: f.status }),
                              /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { className: "sw-diff-file-name", children: shortenPath3(f.path) }),
                              f.ownedPathWarning && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { className: "sw-diff-warn-badge sw-pill-scope-warn", children: "超出职责路径" }),
                              f.buildArtifactWarning && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { className: "sw-diff-warn-badge sw-pill-artifact", children: "疑似构建产物" })
                            ]
                          }
                        )
                      ]
                    },
                    `${f.status}:${f.path}`
                  );
                })
              ] })
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "sw-modal-body", children: [
              loading && /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "sw-diff-loading", role: "status", "aria-live": "polite", children: [
                /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { className: "sw-diff-spinner", "aria-hidden": "true" }),
                /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("span", { children: [
                  "正在生成 @",
                  workerName,
                  " 的工作树变更预览…"
                ] })
              ] }),
              !loading && preview?.ok && !hasFiles && /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "sw-diff-empty", children: [
                /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("strong", { children: "暂无未合入的变更" }),
                /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { children: "该工作树当前与基准提交完全一致，无需合入主工作树。" })
              ] }),
              !loading && preview?.ok && preview.stat && parsedFiles.length === 0 && hasFiles && missingDiffMetas.length === 0 && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("pre", { className: "sw-diff-stat-block", children: preview.stat }),
              !loading && missingDiffMetas.map((meta) => {
                const isChecked = checkedFiles.has(meta.path);
                const loadedInfo = loadedFileDiffs[meta.path];
                return /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)(
                  "section",
                  {
                    className: `sw-diff-card${isChecked ? "" : " sw-diff-card-unchecked"}`,
                    "aria-label": `文件差异 ${meta.path}`,
                    children: [
                      /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("header", { className: "sw-diff-card-head", children: [
                        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
                          "input",
                          {
                            type: "checkbox",
                            className: "sw-diff-file-checkbox",
                            checked: isChecked,
                            disabled: applyPhase === "applying" || applyPhase === "success",
                            "aria-label": `选择合入文件 ${meta.path}`,
                            onChange: () => toggleFileChecked(meta.path)
                          }
                        ),
                        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { className: `sw-diff-status-badge ${FILE_STATUS_CLASS[meta.status]}`, children: FILE_STATUS_LABEL[meta.status] }),
                        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { className: "sw-diff-card-path", title: meta.path, children: meta.path }),
                        meta.ownedPathWarning && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { className: "sw-diff-warn-badge sw-pill-scope-warn", children: "超出职责路径" }),
                        meta.buildArtifactWarning && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { className: "sw-diff-warn-badge sw-pill-artifact", children: "疑似构建产物" }),
                        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
                          "button",
                          {
                            type: "button",
                            className: "sw-diff-mini-btn",
                            disabled: Boolean(loadedInfo?.loading),
                            onClick: () => handleLoadFullDiff(meta.path),
                            children: loadedInfo?.loading ? "加载中…" : "加载完整 Diff"
                          }
                        )
                      ] }),
                      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("div", { className: `sw-diff-truncated-note${loadedInfo?.error ? " sw-diff-truncated-err" : ""}`, children: loadedInfo?.error || "该文件差异因汇总预览超过 64KiB 上限被截断，点击「加载完整 Diff」按需获取。" })
                    ]
                  },
                  `missing:${meta.status}:${meta.path}`
                );
              }),
              !loading && visibleDiffFiles.map((file) => {
                const meta = fileMetaByPath.get(file.path);
                const st = meta?.status;
                const isChecked = meta ? checkedFiles.has(file.path) : true;
                const loadedInfo = loadedFileDiffs[file.path];
                const canLoadFull = Boolean(meta?.truncated || preview?.truncated) && !loadedInfo?.loadedFull;
                return /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)(
                  "section",
                  {
                    className: `sw-diff-card${isChecked ? "" : " sw-diff-card-unchecked"}`,
                    "aria-label": `文件差异 ${file.path}`,
                    children: [
                      /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("header", { className: "sw-diff-card-head", children: [
                        meta && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
                          "input",
                          {
                            type: "checkbox",
                            className: "sw-diff-file-checkbox",
                            checked: isChecked,
                            disabled: applyPhase === "applying" || applyPhase === "success",
                            "aria-label": `选择合入文件 ${file.path}`,
                            onChange: () => toggleFileChecked(file.path)
                          }
                        ),
                        st && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { className: `sw-diff-status-badge ${FILE_STATUS_CLASS[st]}`, children: FILE_STATUS_LABEL[st] }),
                        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { className: "sw-diff-card-path", title: file.path, children: file.path }),
                        meta?.ownedPathWarning && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { className: "sw-diff-warn-badge sw-pill-scope-warn", children: "超出职责路径" }),
                        meta?.buildArtifactWarning && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { className: "sw-diff-warn-badge sw-pill-artifact", children: "疑似构建产物" }),
                        canLoadFull && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
                          "button",
                          {
                            type: "button",
                            className: "sw-diff-mini-btn",
                            disabled: Boolean(loadedInfo?.loading),
                            onClick: () => handleLoadFullDiff(file.path),
                            children: loadedInfo?.loading ? "加载中…" : "加载完整 Diff"
                          }
                        ),
                        loadedInfo?.loadedFull && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { className: "sw-diff-full-badge", children: "完整 Diff" }),
                        /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("span", { className: "sw-diff-card-stats", children: [
                          file.additions > 0 && /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("span", { className: "sw-diff-add-num", children: [
                            "+",
                            file.additions
                          ] }),
                          file.deletions > 0 && /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("span", { className: "sw-diff-del-num", children: [
                            "-",
                            file.deletions
                          ] })
                        ] })
                      ] }),
                      loadedInfo?.error && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("div", { className: "sw-diff-truncated-note sw-diff-truncated-err", role: "alert", children: loadedInfo.error }),
                      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("div", { className: "sw-diff-scroll", children: /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("table", { className: "sw-diff-table", children: /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("tbody", { children: file.lines.map((line, idx) => /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("tr", { className: `sw-diff-row sw-diff-row-${line.kind}`, children: [
                        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("td", { className: "sw-diff-ln", "aria-hidden": "true", children: line.oldNo ?? "" }),
                        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("td", { className: "sw-diff-ln", "aria-hidden": "true", children: line.newNo ?? "" }),
                        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("td", { className: "sw-diff-code", children: /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("pre", { children: line.content || " " }) })
                      ] }, idx)) }) }) })
                    ]
                  },
                  file.id
                );
              }),
              !loading && preview?.stat && visibleDiffFiles.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("details", { className: "sw-diff-stat-details", children: [
                /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("summary", { children: "查看 diffstat 汇总" }),
                /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("pre", { className: "sw-diff-stat-block", children: preview.stat })
              ] })
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("footer", { className: "sw-modal-foot", children: [
              /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "sw-modal-foot-left", children: [
                applyPhase !== "success" && /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("label", { className: "sw-modal-skip-verify", children: [
                  /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
                    "input",
                    {
                      type: "checkbox",
                      checked: skipVerify,
                      disabled: applyPhase === "applying",
                      onChange: (e) => setSkipVerify(e.target.checked)
                    }
                  ),
                  /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { children: "跳过影子验证直接合入" })
                ] }),
                /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("span", { className: "sw-modal-hint", children: [
                  applyPhase === "success" ? "已安全合入并记录回滚快照 · " : "",
                  "按 ",
                  /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("kbd", { children: "Esc" }),
                  " 关闭"
                ] })
              ] }),
              /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("div", { className: "sw-modal-foot-actions", children: applyPhase === "success" ? /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
                "button",
                {
                  type: "button",
                  className: "sw-modal-btn sw-modal-btn-primary",
                  onClick: onClose,
                  children: "完成并关闭"
                }
              ) : /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)(import_jsx_runtime3.Fragment, { children: [
                /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
                  "button",
                  {
                    type: "button",
                    className: "sw-modal-btn sw-modal-btn-ghost",
                    disabled: applyPhase === "applying",
                    onClick: onClose,
                    children: "取消"
                  }
                ),
                hasConflict && sendBackPhase !== "sent" && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
                  "button",
                  {
                    type: "button",
                    className: "sw-modal-btn sw-modal-btn-warn",
                    disabled: sendBackPhase === "sending",
                    onClick: handleSendBackConflict,
                    children: sendBackPhase === "sending" ? "正在发回…" : `发回 @${workerName} 自动消解冲突`
                  }
                ),
                /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
                  "button",
                  {
                    type: "button",
                    className: "sw-modal-btn sw-modal-btn-primary",
                    disabled: !canConfirmLand,
                    title: hasConflict ? "存在合入冲突，请先发回成员消解冲突" : checkedCount === 0 ? "请至少勾选 1 个变更文件" : void 0,
                    onClick: handleConfirmLand,
                    children: applyPhase === "applying" ? /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)(import_jsx_runtime3.Fragment, { children: [
                      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { className: "sw-diff-spinner sw-diff-spinner-btn", "aria-hidden": "true" }),
                      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { children: skipVerify ? "正在直接合入…" : "影子验证并合入中…" })
                    ] }) : /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)(import_jsx_runtime3.Fragment, { children: [
                      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(MergeIcon, {}),
                      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { children: applyPhase === "error" ? "重试合入主工作树" : previewFiles.length > 0 && checkedCount < previewFiles.length ? `确认合入所选 (${checkedCount}) 文件` : "确认合入主工作树" })
                    ] })
                  }
                )
              ] }) })
            ] })
          ]
        }
      )
    }
  );
  if (typeof document !== "undefined" && document.body) {
    return (0, import_react_dom2.createPortal)(modalNode, document.body);
  }
  return modalNode;
}

// src/ui/EnvDrawer.tsx
var import_react4 = require("react");
var import_jsx_runtime4 = require("react/jsx-runtime");
var DRAWER_TAB_ORDER = ["routing", "agents", "runtime"];
var FALLBACK_ROUTING_PRESETS = [
  {
    id: "balanced",
    name: "均衡默认",
    description: "常规切片走高效工蜂档，验收与审计自动升配 Boost，兼顾速度、质量与成本。",
    builtin: true,
    maxActiveWorkers: 4
  },
  {
    id: "heterogeneous",
    name: "异构全栈",
    description: "按擅长自动混编外部 CLI（UI/重构优先 Claude、算法/验收优先 Codex，未安装自动回退 DSH）。",
    builtin: true,
    roleAgents: { worker: "dsh", verifier: "codex", critic: "claude" },
    maxActiveWorkers: 4
  },
  {
    id: "failover",
    name: "多商容灾",
    description: "高敏感 2 次失败快速熔断 + 45s 冷却探活，按优先级自动切备用线路并锁定单工蜂 KV 缓存。",
    builtin: true,
    circuitBreakerThreshold: 2,
    circuitBreakerCooldownMs: 45e3,
    maxActiveWorkers: 4
  },
  {
    id: "economy",
    name: "极速省钱",
    description: "工蜂采用低推理开销快速并发，仅在失败升级或关键验收时切入高配模型。",
    builtin: true,
    workerReasoningEffort: "low",
    boostReasoningEffort: "medium",
    maxActiveWorkers: 4
  }
];
var CIRCUIT_LABEL = {
  closed: "正常",
  half_open: "半开探活",
  open: "已熔断"
};
var AUTO_DISPATCH_MODES = [
  { id: "off", label: "关闭" },
  { id: "suggest", label: "智能建议" },
  { id: "auto", label: "全自动" }
];
var AUTO_DISPATCH_MODE_LABEL = {
  off: "关闭",
  suggest: "智能建议",
  auto: "全自动"
};
var DEFAULT_AUTO_DISPATCH_SUMMARY = {
  mode: "suggest",
  threshold: 60,
  escalationEnabled: true,
  escalationContextTokens: 6e4,
  escalationTestFailures: 2
};
function formatUsd(amount) {
  if (!Number.isFinite(amount) || amount <= 0) return "$0";
  if (amount < 0.01) return `$${amount.toFixed(4)}`;
  return `$${amount.toFixed(2)}`;
}
function formatTokens(count) {
  if (!Number.isFinite(count) || count <= 0) return "0";
  if (count >= 1e6) return `${(count / 1e6).toFixed(1)}M`;
  if (count >= 1e3) return `${(count / 1e3).toFixed(1)}k`;
  return String(Math.round(count));
}
function formatPressureLabel(load) {
  if (load.throttled || load.pressure === "critical") return "高负载背压";
  if (load.pressure === "high") return "负载偏高";
  if (load.pressure === "elevated") return "适中";
  return "充裕";
}
function resolveDefaultRuntimeSummary(env) {
  const configured = env.defaultAgentEnv ?? "auto";
  const effective = env.effectiveDefaultEnv ?? (env.wsl.available && env.wsl.isolatedEnvReady && configured !== "host" ? "wsl" : "host");
  if (effective === "wsl") {
    const isAuto = configured === "auto";
    return {
      label: isAuto ? "默认底座：WSL2 ext4（自动优先）" : "默认底座：WSL2 ext4（固定）",
      modeTag: isAuto ? "自动优先" : "强制 WSL2",
      badgeClass: "sw-pill sw-pill-ok",
      hint: "新工蜂默认运行在 WSL2 ext4 隔离工作树内；不可用或涉及宿主专属命令时自动回退宿主机。"
    };
  }
  const hostName = env.wsl.platform === "win32" || env.pwsh.available ? "宿主机 pwsh 7" : "宿主机";
  const isFallback = configured !== "host";
  return {
    label: `默认底座：${hostName}`,
    modeTag: configured === "host" ? "手动固定" : "自动回退",
    badgeClass: isFallback ? "sw-pill sw-pill-warn" : "sw-pill",
    hint: configured === "host" ? "已配置为固定使用宿主机执行层；设 defaultAgentEnv 为 auto 可开启 WSL2 ext4 自动优先。" : "WSL2 ext4 隔离底座当前未就绪，已自动回退至宿主机执行层。"
  };
}
function EnvDrawer({
  open,
  sessionId,
  request,
  liveTelemetry = null,
  defaultTab = "routing",
  onClose,
  onPresetApplied
}) {
  const [tab, setTab] = (0, import_react4.useState)(defaultTab);
  const [env, setEnv] = (0, import_react4.useState)(null);
  const [loading, setLoading] = (0, import_react4.useState)(false);
  const [busyAction, setBusyAction] = (0, import_react4.useState)(null);
  const [error, setError] = (0, import_react4.useState)("");
  const [notice, setNotice] = (0, import_react4.useState)("");
  const [probeResults, setProbeResults] = (0, import_react4.useState)([]);
  const [ccPreview, setCcPreview] = (0, import_react4.useState)(null);
  const [selectedCcIds, setSelectedCcIds] = (0, import_react4.useState)(() => /* @__PURE__ */ new Set());
  const mountedRef = (0, import_react4.useRef)(true);
  const acRef = (0, import_react4.useRef)(null);
  (0, import_react4.useEffect)(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      acRef.current?.abort();
    };
  }, []);
  const loadEnvironment = (0, import_react4.useCallback)(async (refresh = false) => {
    acRef.current?.abort();
    const ac = new AbortController();
    acRef.current = ac;
    setLoading(true);
    setError("");
    try {
      const reply = await request("getEnvironment", { sessionId: sessionId || void 0, refresh }, ac.signal);
      if (!mountedRef.current || ac.signal.aborted) return;
      setEnv(reply);
    } catch (err) {
      if (!mountedRef.current || ac.signal.aborted) return;
      setError(err instanceof Error ? err.message : "读取算力与环境状态失败。");
    } finally {
      if (mountedRef.current && !ac.signal.aborted) setLoading(false);
    }
  }, [request, sessionId]);
  (0, import_react4.useEffect)(() => {
    if (!open) return void 0;
    setTab(defaultTab);
    void loadEnvironment(false);
    return void 0;
  }, [open, defaultTab, loadEnvironment]);
  (0, import_react4.useEffect)(() => {
    if (!open || typeof window === "undefined") return void 0;
    const onKeyDown = (ev) => {
      if (ev.key === "Escape" && !ev.defaultPrevented) {
        ev.preventDefault();
        ev.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);
  if (!open) return null;
  const handleTabKeyDown = (e) => {
    const idx = DRAWER_TAB_ORDER.indexOf(tab);
    let nextIdx = -1;
    if (e.key === "ArrowRight") nextIdx = (idx + 1) % DRAWER_TAB_ORDER.length;
    else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + DRAWER_TAB_ORDER.length) % DRAWER_TAB_ORDER.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = DRAWER_TAB_ORDER.length - 1;
    if (nextIdx >= 0) {
      e.preventDefault();
      setTab(DRAWER_TAB_ORDER[nextIdx]);
    }
  };
  const handleApplyPreset = async (presetId) => {
    const ac = new AbortController();
    setBusyAction(`preset-${presetId}`);
    setError("");
    setNotice("");
    try {
      const reply = await request("applyRoutingPreset", { sessionId: sessionId || void 0, presetId, persist: true }, ac.signal);
      if (!mountedRef.current) return;
      if (reply.ok) {
        setEnv((prev) => prev ? { ...prev, activePreset: reply.activePreset } : prev);
        setNotice(`已切换预设：${reply.applied.name}${reply.persisted ? "（已热写入配置）" : "（当前会话生效）"}${reply.warning ? ` · ${reply.warning}` : ""}`);
        onPresetApplied?.(reply.activePreset);
      } else {
        setError(reply.warning || "切换预设失败。");
      }
    } catch (err) {
      if (mountedRef.current) setError(err instanceof Error ? err.message : "切换预设失败。");
    } finally {
      if (mountedRef.current) setBusyAction(null);
    }
  };
  const handleProbeRoutes = async () => {
    const ac = new AbortController();
    setBusyAction("probe-routes");
    setError("");
    setNotice("");
    try {
      const reply = await request("probeRoutes", { sessionId: sessionId || void 0 }, ac.signal);
      if (!mountedRef.current) return;
      setProbeResults(reply.results);
      setEnv((prev) => prev ? { ...prev, routeHealth: reply.routeHealth } : prev);
      const okCount = reply.results.filter((r) => r.ok).length;
      setNotice(`已完成 ${reply.results.length} 条线路探活（${okCount} 条正常）。`);
    } catch (err) {
      if (mountedRef.current) setError(err instanceof Error ? err.message : "线路探活失败。");
    } finally {
      if (mountedRef.current) setBusyAction(null);
    }
  };
  const handlePreviewCcSwitch = async () => {
    const ac = new AbortController();
    setBusyAction("cc-preview");
    setError("");
    setNotice("");
    try {
      const reply = await request("importCcSwitch", { sessionId: sessionId || void 0, dryRun: true }, ac.signal);
      if (!mountedRef.current) return;
      setCcPreview(reply);
      if (!reply.found) {
        setNotice("本机未检测到 ~/.cc-switch/cc-switch.db（零静默扫描，可手动指定路径）。");
      } else {
        const preselected = new Set(reply.candidates.filter((c) => c.enabled !== false).map((c) => c.id));
        setSelectedCcIds(preselected);
        setNotice(`只读扫描发现 ${reply.candidates.length} 个候选供应商（密钥已脱敏）。`);
      }
    } catch (err) {
      if (mountedRef.current) setError(err instanceof Error ? err.message : "读取 CC Switch 数据库失败。");
    } finally {
      if (mountedRef.current) setBusyAction(null);
    }
  };
  const handleConfirmCcImport = async () => {
    const ids = Array.from(selectedCcIds);
    if (ids.length === 0) return;
    const ac = new AbortController();
    setBusyAction("cc-import");
    setError("");
    setNotice("");
    try {
      const reply = await request("importCcSwitch", { sessionId: sessionId || void 0, dryRun: false, selectedIds: ids }, ac.signal);
      if (!mountedRef.current) return;
      setCcPreview(reply);
      if (reply.ok) {
        setNotice(`已导入 ${reply.importedIds.length} 个供应商${reply.skippedIds.length > 0 ? `，跳过 ${reply.skippedIds.length} 个` : ""}。`);
        void loadEnvironment(true);
      } else {
        setError(reply.error || "导入 CC Switch 供应商失败。");
      }
    } catch (err) {
      if (mountedRef.current) setError(err instanceof Error ? err.message : "导入 CC Switch 供应商失败。");
    } finally {
      if (mountedRef.current) setBusyAction(null);
    }
  };
  const handleProbeAgents = async () => {
    const ac = new AbortController();
    setBusyAction("probe-agents");
    setError("");
    setNotice("");
    try {
      const reply = await request("probeAgents", { sessionId: sessionId || void 0, includeWsl: true, forceRefresh: true }, ac.signal);
      if (!mountedRef.current) return;
      setEnv(
        (prev) => prev ? { ...prev, agents: reply.agents, wsl: reply.wsl, pwsh: reply.pwsh } : {
          ok: true,
          activePreset: "balanced",
          routingPresets: FALLBACK_ROUTING_PRESETS,
          routeHealth: [],
          providerLedger: [],
          agents: reply.agents,
          wsl: reply.wsl,
          pwsh: reply.pwsh,
          systemLoad: liveTelemetry?.systemLoad ?? null,
          modelAllowlist: [],
          externalAgentsEnabled: true
        }
      );
      const readyCount = reply.agents.filter((a) => a.available).length;
      setNotice(`已完成环境检测：${readyCount}/${reply.agents.length} 个执行体就绪。`);
    } catch (err) {
      if (mountedRef.current) setError(err instanceof Error ? err.message : "检测外部 Agent 失败。");
    } finally {
      if (mountedRef.current) setBusyAction(null);
    }
  };
  const handleSetAutoDispatch = async (nextMode, nextEscalationEnabled) => {
    const current = env?.autoDispatch ?? DEFAULT_AUTO_DISPATCH_SUMMARY;
    const ac = new AbortController();
    setBusyAction("auto-dispatch");
    setError("");
    setNotice("");
    try {
      const reply = await request(
        "setAutoDispatchMode",
        {
          sessionId: sessionId || void 0,
          mode: nextMode,
          threshold: current.threshold,
          escalationEnabled: nextEscalationEnabled,
          escalationContextTokens: current.escalationContextTokens,
          escalationTestFailures: current.escalationTestFailures,
          persist: true
        },
        ac.signal
      );
      if (!mountedRef.current) return;
      if (reply.ok) {
        setEnv((prev) => prev ? { ...prev, autoDispatch: reply.autoDispatch } : prev);
        const escText = reply.autoDispatch.escalationEnabled ? "动态升级已开启" : "动态升级已关闭";
        setNotice(
          `自动调度已切换为「${AUTO_DISPATCH_MODE_LABEL[reply.autoDispatch.mode]}」· ${escText}${reply.persisted ? "（已热写入配置）" : "（当前会话生效）"}${reply.warning ? ` · ${reply.warning}` : ""}`
        );
      } else {
        setError(reply.warning || "更新自动调度设置失败。");
      }
    } catch (err) {
      if (mountedRef.current) setError(err instanceof Error ? err.message : "更新自动调度设置失败。");
    } finally {
      if (mountedRef.current) setBusyAction(null);
    }
  };
  const presets = env?.routingPresets && env.routingPresets.length > 0 ? env.routingPresets : FALLBACK_ROUTING_PRESETS;
  const activePresetId = env?.activePreset ?? "balanced";
  const routeHealth = liveTelemetry?.routeHealth && liveTelemetry.routeHealth.length > 0 ? liveTelemetry.routeHealth : env?.routeHealth ?? [];
  const providerLedger = liveTelemetry?.providerLedger && liveTelemetry.providerLedger.length > 0 ? liveTelemetry.providerLedger : env?.providerLedger ?? [];
  const agents = env?.agents ?? [];
  const pwsh = env?.pwsh;
  const wsl = env?.wsl;
  const systemLoad = liveTelemetry?.systemLoad ?? env?.systemLoad ?? null;
  const defaultRuntime = env ? resolveDefaultRuntimeSummary(env) : null;
  const autoDispatch = env?.autoDispatch ?? DEFAULT_AUTO_DISPATCH_SUMMARY;
  const escalationCtxK = Math.max(1, Math.round(autoDispatch.escalationContextTokens / 1e3));
  const autoDispatchSummaryLine = autoDispatch.mode === "off" ? "已关闭自动建议 · 本地零 Token < 5ms" : autoDispatch.mode === "auto" ? `评分 ≥ ${Math.max(autoDispatch.threshold + 10, 70)} 自动拉起 · 本地零 Token < 5ms` : `评分 ≥ ${autoDispatch.threshold} 触发 · 本地零 Token < 5ms`;
  return /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
    "div",
    {
      className: "sw-drawer-backdrop",
      role: "presentation",
      onClick: (e) => {
        if (e.target === e.currentTarget) onClose();
      },
      children: /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("aside", { className: "sw-drawer", role: "dialog", "aria-modal": "true", "aria-label": "算力与环境", children: [
        /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-head", children: [
          /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("strong", { className: "sw-drawer-title", children: "算力与环境" }),
          /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-head-actions", children: [
            /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
              "button",
              {
                type: "button",
                className: "sw-btn-outline",
                disabled: loading || busyAction !== null,
                onClick: () => void loadEnvironment(true),
                children: loading ? "刷新中…" : "刷新"
              }
            ),
            /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("button", { type: "button", className: "sw-btn-outline", onClick: onClose, "aria-label": "关闭算力与环境抽屉", children: "关闭" })
          ] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-tabs", role: "tablist", "aria-label": "算力与环境分区", onKeyDown: handleTabKeyDown, children: [
          /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
            "button",
            {
              type: "button",
              role: "tab",
              className: "sw-drawer-tab",
              "aria-selected": tab === "routing",
              tabIndex: tab === "routing" ? 0 : -1,
              onClick: () => setTab("routing"),
              children: "模型路由"
            }
          ),
          /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
            "button",
            {
              type: "button",
              role: "tab",
              className: "sw-drawer-tab",
              "aria-selected": tab === "agents",
              tabIndex: tab === "agents" ? 0 : -1,
              onClick: () => setTab("agents"),
              children: "异构 Agent"
            }
          ),
          /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
            "button",
            {
              type: "button",
              role: "tab",
              className: "sw-drawer-tab",
              "aria-selected": tab === "runtime",
              tabIndex: tab === "runtime" ? 0 : -1,
              onClick: () => setTab("runtime"),
              children: "执行底座"
            }
          )
        ] }),
        error && /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-banner sw-banner-error", role: "alert", children: [
          /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { style: { flex: 1 }, children: error }),
          /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("button", { type: "button", onClick: () => setError(""), children: "关闭" })
        ] }),
        !error && notice && /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-banner sw-banner-info", role: "status", children: [
          /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { style: { flex: 1 }, children: notice }),
          /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("button", { type: "button", onClick: () => setNotice(""), children: "知道了" })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-body", children: [
          tab === "routing" && /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)(import_jsx_runtime4.Fragment, { children: [
            /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-card", children: [
              /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-card-head", children: [
                /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("strong", { children: "路由预设" }),
                /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "sw-stat-label", children: "零重启热切" })
              ] }),
              /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("div", { className: "sw-drawer-preset-grid", children: presets.map((preset) => {
                const isActive = preset.id === activePresetId;
                return /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)(
                  "button",
                  {
                    type: "button",
                    className: `sw-drawer-preset${isActive ? " sw-drawer-preset-active" : ""}`,
                    "aria-pressed": isActive,
                    disabled: busyAction !== null,
                    onClick: () => void handleApplyPreset(preset.id),
                    children: [
                      /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-preset-top", children: [
                        /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { children: preset.name }),
                        isActive && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "sw-pill sw-pill-ok", children: "当前" })
                      ] }),
                      /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "sw-drawer-preset-desc", children: preset.description })
                    ]
                  },
                  preset.id
                );
              }) })
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-card", children: [
              /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-card-head", children: [
                /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("strong", { children: "线路熔断健康" }),
                /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-inline-actions", children: [
                  /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
                    "button",
                    {
                      type: "button",
                      className: "sw-btn-outline",
                      disabled: busyAction !== null,
                      onClick: () => void handleProbeRoutes(),
                      children: busyAction === "probe-routes" ? "测速中…" : "一键测速探活"
                    }
                  ),
                  /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
                    "button",
                    {
                      type: "button",
                      className: "sw-btn-outline",
                      disabled: busyAction !== null,
                      onClick: () => void handlePreviewCcSwitch(),
                      children: busyAction === "cc-preview" ? "读取中…" : "只读导入 CC Switch"
                    }
                  )
                ] })
              ] }),
              routeHealth.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "sw-stat-label", children: "暂无线路采样记录，点击「一键测速探活」检测连通性与 TTFT。" }) : /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("div", { className: "sw-drawer-list", children: routeHealth.map((route) => {
                const probe = probeResults.find((p) => p.routeKey === route.routeKey);
                return /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-row", children: [
                  /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: `sw-circuit-dot sw-circuit-dot-${route.state}`, "aria-hidden": "true" }),
                  /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-row-main", children: [
                    /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("span", { className: "sw-drawer-mono", children: [
                      route.provider,
                      "/",
                      route.model
                    ] }),
                    /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("span", { className: "sw-drawer-row-sub", children: [
                      CIRCUIT_LABEL[route.state],
                      ` · 成功率 ${Math.round(route.successRate * 100)}%`,
                      route.avgTtftMs !== null ? ` · TTFT ${Math.round(route.avgTtftMs)}ms` : "",
                      route.avgTokensPerSec !== null ? ` · ${Math.round(route.avgTokensPerSec)} tok/s` : "",
                      probe && probe.latencyMs !== null ? ` · 探活 ${Math.round(probe.latencyMs)}ms` : ""
                    ] }),
                    route.lastError && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "sw-drawer-row-err", children: route.lastError })
                  ] })
                ] }, route.routeKey);
              }) }),
              ccPreview && ccPreview.candidates.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-cc-preview", children: [
                /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-card-head", children: [
                  /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("span", { className: "sw-stat-label", children: [
                    "CC Switch 候选（",
                    ccPreview.dbPath,
                    "，密钥已脱敏）"
                  ] }),
                  /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
                    "button",
                    {
                      type: "button",
                      className: "sw-btn-primary",
                      disabled: selectedCcIds.size === 0 || busyAction !== null,
                      onClick: () => void handleConfirmCcImport(),
                      children: busyAction === "cc-import" ? "导入中…" : `确认导入 (${selectedCcIds.size})`
                    }
                  )
                ] }),
                /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("div", { className: "sw-drawer-list", children: ccPreview.candidates.map((cand) => {
                  const checked = selectedCcIds.has(cand.id);
                  return /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("label", { className: "sw-drawer-check-row", children: [
                    /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
                      "input",
                      {
                        type: "checkbox",
                        checked,
                        onChange: (e) => {
                          setSelectedCcIds((prev) => {
                            const next = new Set(prev);
                            if (e.target.checked) next.add(cand.id);
                            else next.delete(cand.id);
                            return next;
                          });
                        }
                      }
                    ),
                    /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-row-main", children: [
                      /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("span", { children: [
                        /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("strong", { children: cand.name }),
                        /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("span", { className: "sw-drawer-row-sub", children: [
                          " · ",
                          cand.protocol,
                          " · ",
                          cand.hasApiKey ? cand.apiKeyMasked || "已配置密钥" : "无密钥"
                        ] })
                      ] }),
                      cand.models.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "sw-drawer-mono", children: cand.models.slice(0, 3).join(", ") })
                    ] })
                  ] }, cand.id);
                }) })
              ] })
            ] }),
            providerLedger.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-card", children: [
              /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("strong", { children: "分供应商账本" }),
              /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("div", { className: "sw-drawer-list", children: providerLedger.map((entry) => /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-row", children: [
                /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-row-main", children: [
                  /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("span", { className: "sw-drawer-mono", children: [
                    entry.provider,
                    "/",
                    entry.model
                  ] }),
                  /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("span", { className: "sw-drawer-row-sub", children: [
                    entry.requests,
                    " 请求 · 输入 ",
                    formatTokens(entry.inputTokens + entry.cachedInputTokens),
                    " · 输出 ",
                    formatTokens(entry.outputTokens)
                  ] })
                ] }),
                /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "sw-drawer-mono", children: formatUsd(entry.estimatedCostUsd) })
              ] }, entry.routeKey)) })
            ] })
          ] }),
          tab === "agents" && /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-card", children: [
            /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-card-head", children: [
              /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("strong", { children: "外部与原生执行体" }),
              /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
                "button",
                {
                  type: "button",
                  className: "sw-btn-outline",
                  disabled: busyAction !== null,
                  onClick: () => void handleProbeAgents(),
                  children: busyAction === "probe-agents" ? "检测中…" : "重新检测 Agent"
                }
              )
            ] }),
            agents.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "sw-stat-label", children: "尚未探测外部 Agent，点击「重新检测 Agent」扫描 Windows 与 WSL2。" }) : /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("div", { className: "sw-drawer-list", children: agents.map((agent) => /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-row", children: [
              /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
                "span",
                {
                  className: `sw-circuit-dot ${agent.available ? "sw-circuit-dot-closed" : "sw-circuit-dot-open"}`,
                  "aria-hidden": "true"
                }
              ),
              /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-row-main", children: [
                /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-row-title", children: [
                  /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("strong", { children: agent.displayName }),
                  /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: agent.env === "wsl" ? "sw-runtime-chip sw-runtime-chip-wsl" : "sw-runtime-chip", children: agent.env === "wsl" ? "WSL2 ext4" : agent.id }),
                  agent.version && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "sw-drawer-mono", children: agent.version })
                ] }),
                agent.strengths && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "sw-drawer-row-sub", children: agent.strengths }),
                /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-caps", children: [
                  /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: agent.available ? "sw-pill sw-pill-ok" : "sw-pill", children: agent.available ? "就绪" : "未安装" }),
                  agent.supportsResume && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "sw-pill", children: "可续接" }),
                  agent.supportsReadOnly && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "sw-pill", children: "只读隔离" }),
                  agent.supportsStreaming && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "sw-pill", children: "流式遥测" })
                ] }),
                agent.error && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "sw-drawer-row-err", children: agent.error })
              ] })
            ] }, agent.id)) })
          ] }),
          tab === "runtime" && /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)(import_jsx_runtime4.Fragment, { children: [
            /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-card sw-drawer-card-runtime", children: [
              /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-card-head", children: [
                /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("strong", { children: "当前生效默认底座" }),
                defaultRuntime && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: defaultRuntime.badgeClass, children: defaultRuntime.modeTag })
              ] }),
              !defaultRuntime ? /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "sw-stat-label", children: "正在获取默认执行底座状态…" }) : /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-kv", children: [
                /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "sw-drawer-default-line", children: defaultRuntime.label }),
                /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "sw-drawer-row-sub", children: defaultRuntime.hint })
              ] })
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-card sw-drawer-card-autodispatch", children: [
              /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-card-head", children: [
                /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("strong", { children: "自动调度" }),
                /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
                  "span",
                  {
                    className: autoDispatch.mode === "auto" ? "sw-pill sw-pill-ok" : autoDispatch.mode === "suggest" ? "sw-pill sw-pill-warn" : "sw-pill",
                    children: AUTO_DISPATCH_MODE_LABEL[autoDispatch.mode]
                  }
                )
              ] }),
              /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("div", { className: "sw-seg-pills", role: "group", "aria-label": "自动调度模式", children: AUTO_DISPATCH_MODES.map((opt) => {
                const isActive = autoDispatch.mode === opt.id;
                return /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
                  "button",
                  {
                    type: "button",
                    className: `sw-seg-pill${isActive ? " sw-seg-pill-active" : ""}`,
                    "aria-pressed": isActive,
                    disabled: loading || busyAction !== null,
                    onClick: () => void handleSetAutoDispatch(opt.id, autoDispatch.escalationEnabled),
                    children: opt.label
                  },
                  opt.id
                );
              }) }),
              /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("label", { className: "sw-drawer-toggle-row", children: [
                /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
                  "input",
                  {
                    type: "checkbox",
                    checked: autoDispatch.escalationEnabled,
                    disabled: loading || busyAction !== null,
                    onChange: (e) => void handleSetAutoDispatch(autoDispatch.mode, e.target.checked)
                  }
                ),
                /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "sw-drawer-toggle-label", children: "运行中动态升级" }),
                /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("span", { className: "sw-drawer-row-sub", children: [
                  "（>",
                  escalationCtxK,
                  "k tok 或测试连挂 ≥",
                  autoDispatch.escalationTestFailures,
                  " 次自动提示切 Swarm）"
                ] })
              ] }),
              /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "sw-drawer-row-sub", children: autoDispatchSummaryLine })
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-card", children: [
              /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-card-head", children: [
                /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("strong", { children: "PowerShell 7 执行层" }),
                /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: pwsh?.available ? "sw-pill sw-pill-ok" : "sw-pill sw-pill-warn", children: pwsh?.available ? "就绪" : "未检测到" })
              ] }),
              !pwsh ? /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "sw-stat-label", children: "正在获取 PowerShell 环境信息…" }) : /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-kv", children: [
                pwsh.version && /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("span", { children: [
                  "版本：",
                  pwsh.version
                ] }),
                /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("span", { children: [
                  "验证引擎：",
                  pwsh.shadowEngine
                ] }),
                pwsh.path && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "sw-drawer-mono", children: pwsh.path }),
                /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-caps", children: [
                  pwsh.bundled && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "sw-pill sw-pill-ok", children: "内置便携" }),
                  pwsh.utf8Locked && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "sw-pill", children: "UTF-8 无 BOM" }),
                  pwsh.fallbackBlocked && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "sw-pill", children: "禁用 5.1 回退" })
                ] }),
                pwsh.setupHint && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "sw-drawer-row-sub", children: pwsh.setupHint }),
                pwsh.error && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "sw-drawer-row-err", children: pwsh.error })
              ] })
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-card", children: [
              /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-card-head", children: [
                /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("strong", { children: "WSL2 ext4 隔离底座" }),
                /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: wsl?.available && wsl.isolatedEnvReady ? "sw-pill sw-pill-ok" : wsl?.available ? "sw-pill sw-pill-warn" : "sw-pill", children: wsl?.available && wsl.isolatedEnvReady ? "就绪" : wsl?.available ? "待初始化" : "未启用" })
              ] }),
              !wsl ? /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "sw-stat-label", children: "正在获取 WSL2 环境信息…" }) : /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-kv", children: [
                /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("span", { children: [
                  "平台：",
                  wsl.platform,
                  wsl.inWsl ? " (WSL)" : ""
                ] }),
                wsl.distro && /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("span", { children: [
                  "发行版：",
                  wsl.distro
                ] }),
                wsl.nodeVersion && /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("span", { children: [
                  "隔离 Node：",
                  wsl.nodeVersion
                ] }),
                wsl.gitVersion && /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("span", { children: [
                  "Git：",
                  wsl.gitVersion
                ] }),
                wsl.cleanRoot && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "sw-drawer-mono", children: wsl.cleanRoot }),
                wsl.setupHint && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "sw-drawer-row-sub", children: wsl.setupHint }),
                wsl.error && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "sw-drawer-row-err", children: wsl.error })
              ] })
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-card", children: [
              /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-card-head", children: [
                /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("strong", { children: "本机负载与背压" }),
                systemLoad && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: systemLoad.throttled ? "sw-pill sw-pill-warn" : "sw-pill sw-pill-ok", children: formatPressureLabel(systemLoad) })
              ] }),
              !systemLoad ? /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "sw-stat-label", children: "暂无实时负载采样（蜂群活跃期间自动推送）。" }) : /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-drawer-kv", children: [
                /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("span", { children: [
                  "CPU 占用：",
                  Math.round(systemLoad.cpuPercent),
                  "%"
                ] }),
                /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("span", { children: [
                  "可用内存：",
                  Math.round(systemLoad.freeMemMb),
                  " / ",
                  Math.round(systemLoad.totalMemMb),
                  " MiB（已用 ",
                  Math.round(systemLoad.memUsedPercent),
                  "%）"
                ] }),
                /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("span", { children: [
                  "进程 RSS：",
                  Math.round(systemLoad.rssMb),
                  " MiB"
                ] }),
                /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("span", { children: [
                  "并发建议：",
                  systemLoad.activeWorkers,
                  " / ",
                  systemLoad.recommendedMaxWorkers,
                  "（配置上限 ",
                  systemLoad.configuredMaxWorkers,
                  "）"
                ] })
              ] })
            ] })
          ] })
        ] })
      ] })
    }
  );
}

// src/ui/TriageInbox.tsx
var import_react5 = require("react");
var import_jsx_runtime5 = require("react/jsx-runtime");
function resolveExpiresAtMs(attention) {
  if (typeof attention.expiresAtMs === "number" && Number.isFinite(attention.expiresAtMs) && attention.expiresAtMs > 0) {
    return attention.expiresAtMs;
  }
  if (typeof attention.expiresAt === "string" && attention.expiresAt.length > 0) {
    const parsed = Date.parse(attention.expiresAt);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}
function PendingQuestionCard({
  question,
  busy,
  onAnswerQuestion
}) {
  const [selectedIds, setSelectedIds] = (0, import_react5.useState)(() => /* @__PURE__ */ new Set());
  const [freeText, setFreeText] = (0, import_react5.useState)("");
  const toggleOption = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const handleMultiSubmit = () => {
    const chosen = question.options.filter((opt) => selectedIds.has(opt.id));
    const parts = chosen.map((opt) => opt.value ?? opt.label);
    if (freeText.trim()) parts.push(freeText.trim());
    const answer = parts.join(", ").trim();
    if (!answer) return;
    onAnswerQuestion(question.id, answer, chosen.map((opt) => opt.id));
  };
  const handleFreeTextSubmit = () => {
    const answer = freeText.trim();
    if (!answer) return;
    onAnswerQuestion(question.id, answer);
  };
  return /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("div", { className: "sw-triage-item sw-triage-stage-1", role: "region", "aria-label": "需要你拍板", children: [
    /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("div", { className: "sw-triage-head", children: [
      /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("span", { className: "sw-dot sw-dot-attention", "aria-hidden": "true" }),
      /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("strong", { children: [
        question.title || "需要你拍板",
        question.member ? ` · @${question.member}` : ""
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("span", { className: "sw-pill sw-pill-warn", children: "待答复" })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("div", { className: "sw-triage-prompt", children: question.prompt }),
    question.options.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("div", { className: "sw-choice-list", role: question.multiSelect ? "group" : void 0, "aria-label": question.prompt, children: question.options.map((opt) => {
      const isSelected = selectedIds.has(opt.id);
      return /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)(
        "button",
        {
          type: "button",
          className: "sw-choice-card",
          disabled: busy,
          "aria-pressed": question.multiSelect ? isSelected : void 0,
          onClick: () => {
            if (question.multiSelect) {
              toggleOption(opt.id);
            } else {
              onAnswerQuestion(question.id, opt.value ?? opt.label, [opt.id]);
            }
          },
          children: [
            /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("span", { className: "sw-choice-copy", children: [
              /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("span", { className: "sw-choice-label", children: opt.label }),
              opt.description && /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("span", { className: "sw-choice-desc", children: opt.description })
            ] }),
            opt.recommended && /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("span", { className: "sw-pill sw-pill-ok", children: "推荐" })
          ]
        },
        opt.id
      );
    }) }),
    (question.allowFreeText || question.multiSelect || question.options.length === 0) && /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("div", { className: "sw-triage-free-row", children: [
      (question.allowFreeText || question.options.length === 0) && /* @__PURE__ */ (0, import_jsx_runtime5.jsx)(
        "input",
        {
          type: "text",
          className: "sw-inline-input",
          value: freeText,
          "aria-label": "自由补充回复",
          placeholder: "输入补充说明…",
          onChange: (e) => setFreeText(e.target.value),
          onKeyDown: (e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (question.multiSelect) handleMultiSubmit();
              else handleFreeTextSubmit();
            }
          }
        }
      ),
      /* @__PURE__ */ (0, import_jsx_runtime5.jsx)(
        "button",
        {
          type: "button",
          className: "sw-btn-primary",
          disabled: busy || (question.multiSelect ? selectedIds.size === 0 && !freeText.trim() : !freeText.trim()),
          onClick: question.multiSelect ? handleMultiSubmit : handleFreeTextSubmit,
          children: "提交回复"
        }
      )
    ] })
  ] });
}
function TriageInbox({
  pendingQuestion = null,
  awaitingHuman = null,
  routeHealth = [],
  plan = [],
  members = [],
  nowMs,
  busy,
  onAnswerQuestion,
  onResolveApproval,
  onFocusQuestion,
  onOpenEnvDrawer,
  onBoostMember,
  onPreviewLand
}) {
  const showApproval = Boolean(awaitingHuman && awaitingHuman.kind === "approval");
  const showQuestionLink = Boolean(awaitingHuman && awaitingHuman.kind === "question" && !pendingQuestion);
  const openRoutes = routeHealth.filter((r) => r.state === "open");
  const planById = new Map(plan.map((t) => [t.id, t]));
  const blockedTasks = plan.filter((t) => {
    if (t.status !== "blocked") return false;
    const hasUnfinishedDep = (t.blockedBy ?? []).some((depId) => {
      const dep = planById.get(depId);
      return Boolean(dep && dep.status !== "done");
    });
    return !hasUnfinishedDep;
  });
  const unlandedMembers = members.filter(
    (m) => m.state !== "killed" && m.state !== "working" && m.role !== "coordinator" && m.workspaceMode === "tree" && !m.landed
  );
  const hasAny = Boolean(pendingQuestion) || showApproval || showQuestionLink || openRoutes.length > 0 || blockedTasks.length > 0 || unlandedMembers.length > 0;
  if (!hasAny) return null;
  const approvalExpiresAtMs = showApproval && awaitingHuman ? resolveExpiresAtMs(awaitingHuman) : null;
  const remainingSec = approvalExpiresAtMs !== null ? Math.max(0, Math.ceil((approvalExpiresAtMs - nowMs) / 1e3)) : null;
  return /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("section", { className: "sw-triage", "aria-label": "需要你拍板", children: [
    pendingQuestion && /* @__PURE__ */ (0, import_jsx_runtime5.jsx)(
      PendingQuestionCard,
      {
        question: pendingQuestion,
        busy,
        onAnswerQuestion
      }
    ),
    (showApproval || showQuestionLink) && awaitingHuman && /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("div", { className: "sw-triage-item sw-triage-stage-1", role: "alert", children: [
      /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("div", { className: "sw-triage-head", children: [
        /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("span", { className: "sw-dot sw-dot-attention", "aria-hidden": "true" }),
        /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("strong", { children: [
          showApproval ? "成员请求操作审批" : "需求待确认（主对话）",
          awaitingHuman.member ? ` · @${awaitingHuman.member}` : ""
        ] }),
        remainingSec !== null && /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("span", { className: "sw-pill sw-pill-attention", children: [
          remainingSec,
          "s 后自动拒绝"
        ] })
      ] }),
      awaitingHuman.summary && /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("div", { className: "sw-triage-prompt", children: awaitingHuman.summary }),
      /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("div", { className: "sw-triage-actions", children: showQuestionLink ? /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("button", { type: "button", className: "sw-btn-outline", onClick: onFocusQuestion, children: "定位到提问" }) : awaitingHuman.id ? /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)(import_jsx_runtime5.Fragment, { children: [
        /* @__PURE__ */ (0, import_jsx_runtime5.jsx)(
          "button",
          {
            type: "button",
            className: "sw-btn-primary",
            disabled: busy,
            onClick: () => onResolveApproval(awaitingHuman.id, "allow"),
            children: "允许一次"
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime5.jsx)(
          "button",
          {
            type: "button",
            className: "sw-btn-danger",
            disabled: busy,
            onClick: () => onResolveApproval(awaitingHuman.id, "deny"),
            children: "拒绝"
          }
        )
      ] }) : null })
    ] }),
    openRoutes.map((route) => /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("div", { className: "sw-triage-item sw-triage-stage-2", role: "status", children: [
      /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("div", { className: "sw-triage-head", children: [
        /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("span", { className: "sw-circuit-dot sw-circuit-dot-open", "aria-hidden": "true" }),
        /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("strong", { children: [
          "线路已熔断 · ",
          route.provider,
          "/",
          route.model
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("span", { className: "sw-pill sw-pill-danger", children: [
          "连续失败 ",
          route.consecutiveFailures
        ] })
      ] }),
      route.lastError && /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("div", { className: "sw-triage-prompt", children: route.lastError }),
      /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("div", { className: "sw-triage-actions", children: /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("button", { type: "button", className: "sw-btn-outline", onClick: () => onOpenEnvDrawer("routing"), children: "打开算力与环境" }) })
    ] }, `cb-${route.routeKey}`)),
    blockedTasks.map((task) => /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("div", { className: "sw-triage-item sw-triage-stage-2", role: "status", children: [
      /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("div", { className: "sw-triage-head", children: [
        /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("span", { className: "sw-task-id", children: task.id }),
        /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("strong", { children: task.title }),
        /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("span", { className: "sw-pill sw-pill-danger", children: "阻塞" })
      ] }),
      task.acceptance && /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("div", { className: "sw-triage-prompt", children: task.acceptance }),
      task.owner && onBoostMember && /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("div", { className: "sw-triage-actions", children: /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("button", { type: "button", className: "sw-btn-outline", disabled: busy, onClick: () => onBoostMember(task.owner), children: [
        "升档 @",
        task.owner
      ] }) })
    ] }, `blk-${task.id}`)),
    unlandedMembers.map((member) => {
      const chip = formatRuntimeChip(member.agentRuntime, member.agentEnv);
      return /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("div", { className: "sw-triage-item sw-triage-stage-3 sw-triage-row", children: [
        /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("div", { className: "sw-triage-row-main", children: [
          /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("strong", { className: "sw-triage-row-title", children: [
            "@",
            member.name,
            " 工作树待合入"
          ] }),
          chip && /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("span", { className: `sw-runtime-chip${chip.isWsl ? " sw-runtime-chip-wsl" : ""}`, children: chip.label }),
          /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("span", { className: "sw-pill sw-pill-ok", children: "待验收" })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime5.jsx)(
          "button",
          {
            type: "button",
            className: "sw-btn-primary sw-triage-row-btn",
            disabled: busy,
            onClick: () => onPreviewLand(member),
            children: "预览并合入"
          }
        )
      ] }, `land-${member.name}`);
    })
  ] });
}

// src/ui/Surfaces.tsx
var import_react6 = require("react");
var import_jsx_runtime6 = require("react/jsx-runtime");
var PLUGIN_ID = "dsh-swarm";
var PROJECTION_KEY = "dshSwarm";
var SUMMARY_PROJECTION_KEY = "dshSwarmSummary";
var DOCK_ORDER = 20;
var ACTIVITY_ORDER = 240;
var MODE_SHORT_LABEL = {
  swarm: "Swarm",
  boost: "Boost",
  teamwork: "Teamwork",
  fast: "Fast"
};
var MODE_LABEL = {
  swarm: "Swarm 蜂群",
  boost: "Boost 攻坚",
  teamwork: "Teamwork 团队",
  fast: "Fast 极速"
};
var PHASE_LABEL = {
  idle: "空闲",
  active: "执行中",
  paused: "已暂停",
  done: "已完成",
  cancelled: "已终止"
};
var ROLE_LABEL3 = {
  coordinator: "协调者",
  worker: "执行者",
  verifier: "验证者",
  critic: "攻坚专家"
};
function SwarmHexIcon({ size = 14, className }) {
  return /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)(
    "svg",
    {
      width: size,
      height: size,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 1.75,
      strokeLinecap: "round",
      strokeLinejoin: "round",
      className,
      "aria-hidden": "true",
      children: [
        /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("polygon", { points: "12 2 16 4.3 16 8.9 12 11.2 8 8.9 8 4.3 12 2" }),
        /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("polygon", { points: "6.5 11.8 10.5 14.1 10.5 18.7 6.5 21 2.5 18.7 2.5 14.1 6.5 11.8" }),
        /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("polygon", { points: "17.5 11.8 21.5 14.1 21.5 18.7 17.5 21 13.5 18.7 13.5 14.1 17.5 11.8" })
      ]
    }
  );
}
function PauseGlyph() {
  return /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("svg", { width: 12, height: 12, viewBox: "0 0 16 16", fill: "currentColor", "aria-hidden": "true", children: [
    /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("rect", { x: "3.5", y: "2.5", width: "3", height: "11", rx: "1" }),
    /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("rect", { x: "9.5", y: "2.5", width: "3", height: "11", rx: "1" })
  ] });
}
function PlayGlyph() {
  return /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("svg", { width: 12, height: 12, viewBox: "0 0 16 16", fill: "currentColor", "aria-hidden": "true", children: /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("path", { d: "M4.2 2.8a.8.8 0 0 1 1.2-.68l8 5.2a.8.8 0 0 1 0 1.36l-8 5.2a.8.8 0 0 1-1.2-.68V2.8Z" }) });
}
function PanelGlyph() {
  return /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)(
    "svg",
    {
      width: 12,
      height: 12,
      viewBox: "0 0 16 16",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 1.5,
      strokeLinecap: "round",
      strokeLinejoin: "round",
      "aria-hidden": "true",
      children: [
        /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("rect", { x: "1.75", y: "2.25", width: "12.5", height: "11.5", rx: "2" }),
        /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("line", { x1: "9.75", y1: "2.25", x2: "9.75", y2: "13.75" })
      ]
    }
  );
}
function ChevronGlyph({ open }) {
  return /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(
    "svg",
    {
      width: 12,
      height: 12,
      viewBox: "0 0 16 16",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 1.6,
      strokeLinecap: "round",
      strokeLinejoin: "round",
      "aria-hidden": "true",
      children: open ? /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("polyline", { points: "4 6 8 10 12 6" }) : /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("polyline", { points: "6 4 10 8 6 12" })
    }
  );
}
function SteerGlyph() {
  return /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)(
    "svg",
    {
      width: 12,
      height: 12,
      viewBox: "0 0 16 16",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 1.55,
      strokeLinecap: "round",
      strokeLinejoin: "round",
      "aria-hidden": "true",
      children: [
        /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("path", { d: "M2.5 8h9.5" }),
        /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("polyline", { points: "8.5 4.5 12 8 8.5 11.5" })
      ]
    }
  );
}
function ExportGlyph() {
  return /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)(
    "svg",
    {
      width: 12,
      height: 12,
      viewBox: "0 0 16 16",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 1.55,
      strokeLinecap: "round",
      strokeLinejoin: "round",
      "aria-hidden": "true",
      children: [
        /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("path", { d: "M8 2.5v7" }),
        /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("polyline", { points: "5 6.5 8 9.5 11 6.5" }),
        /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("path", { d: "M3 11.5v1.5a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-1.5" })
      ]
    }
  );
}
function readProjectionValue(sessions, sessionId, key) {
  if (!sessions || !sessionId) return null;
  const val = sessions.list.getSnapshot().projectionsBySession?.[sessionId]?.values?.[key];
  return val && typeof val === "object" ? val : null;
}
function readSwarmProjection(sessions, sessionId) {
  return readProjectionValue(sessions, sessionId, PROJECTION_KEY);
}
function readSwarmSummaryProjection(sessions, sessionId) {
  return readProjectionValue(sessions, sessionId, SUMMARY_PROJECTION_KEY);
}
function useResolvedProjection(helpers, sessionId, explicitValue, key) {
  const hasExplicit = explicitValue !== void 0;
  const subscribe = (0, import_react6.useMemo)(() => {
    if (!helpers || hasExplicit) return () => () => {
    };
    return (onChange) => {
      let currentSessions = helpers.getSessions();
      let offSessionsList = currentSessions?.list.subscribe(onChange);
      const offRegistry = helpers.subscribeSessionsChange(() => {
        const nextSessions = helpers.getSessions();
        if (nextSessions !== currentSessions) {
          offSessionsList?.();
          currentSessions = nextSessions;
          offSessionsList = currentSessions?.list.subscribe(onChange);
        }
        onChange();
      });
      return () => {
        offRegistry();
        offSessionsList?.();
        offSessionsList = void 0;
      };
    };
  }, [helpers, hasExplicit]);
  const getSnapshot = (0, import_react6.useMemo)(() => {
    if (!helpers || hasExplicit) return () => null;
    return () => readProjectionValue(helpers.getSessions(), sessionId, key);
  }, [helpers, hasExplicit, sessionId, key]);
  const reactive = (0, import_react6.useSyncExternalStore)(subscribe, getSnapshot, getSnapshot);
  return hasExplicit ? explicitValue : reactive;
}
function makeConnectedSwarmDock(helpers) {
  return function ConnectedSwarmDock(props) {
    const sessionProp = props.session;
    const sessionId = String(props.sessionId ?? sessionProp?.id ?? "");
    const customState = helpers.useSwarmState ? helpers.useSwarmState(sessionId) : void 0;
    const customSummary = helpers.useSwarmSummary ? helpers.useSwarmSummary(sessionId) : void 0;
    const resolvedState = useResolvedProjection(helpers, sessionId, customState, PROJECTION_KEY);
    const resolvedSummary = useResolvedProjection(helpers, sessionId, customSummary, SUMMARY_PROJECTION_KEY);
    const telemetryEnabled = Boolean(sessionId);
    const customTelemetry = helpers.useLiveTelemetry ? helpers.useLiveTelemetry(sessionId, telemetryEnabled) : void 0;
    if (!sessionId) return null;
    return /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(
      SwarmDock,
      {
        sessionId,
        state: resolvedState,
        telemetry: customTelemetry,
        summary: resolvedSummary,
        openTab: helpers.openTab,
        focusComposer: helpers.focusComposer,
        bridges: helpers
      },
      sessionId
    );
  };
}
function makeConnectedCommandCard(commandName, helpers) {
  return function ConnectedCommandCard(props) {
    const sessionId = String(props.sessionId ?? "");
    const node = props.node ?? { outcome: null };
    const customState = helpers.useSwarmState ? helpers.useSwarmState(sessionId) : void 0;
    const customSummary = helpers.useSwarmSummary ? helpers.useSwarmSummary(sessionId) : void 0;
    const resolvedState = useResolvedProjection(helpers, sessionId, customState, PROJECTION_KEY);
    const resolvedSummary = useResolvedProjection(helpers, sessionId, customSummary, SUMMARY_PROJECTION_KEY);
    const effectiveStatus = resolvedState?.status ?? resolvedSummary?.status;
    const telemetryEnabled = Boolean(sessionId) && (node.outcome === null || effectiveStatus === "active" || effectiveStatus === "paused");
    const customTelemetry = helpers.useLiveTelemetry ? helpers.useLiveTelemetry(sessionId, telemetryEnabled) : void 0;
    return /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(
      SwarmCommandCard,
      {
        sessionId,
        commandName,
        node,
        state: resolvedState,
        telemetry: customTelemetry,
        summary: resolvedSummary,
        request: helpers.request,
        openTab: helpers.openTab,
        bridges: helpers
      }
    );
  };
}
function parseModeFromArgs(args) {
  if (!args) return null;
  if (/(?:^|\s)--boost(?:\s|$)/i.test(args) || /(?:^|\s)--mode=boost(?:\s|$)/i.test(args)) return "boost";
  if (/(?:^|\s)--(?:teamwork|team)(?:\s|$)/i.test(args) || /(?:^|\s)--mode=(?:teamwork|team)(?:\s|$)/i.test(args)) return "teamwork";
  if (/(?:^|\s)--fast(?:\s|$)/i.test(args) || /(?:^|\s)--mode=fast(?:\s|$)/i.test(args)) return "fast";
  if (/(?:^|\s)--swarm(?:\s|$)/i.test(args) || /(?:^|\s)--mode=swarm(?:\s|$)/i.test(args)) return "swarm";
  return null;
}
function stripFlagsFromArgs(args) {
  if (!args) return "";
  return args.replace(/(?:^|\s)--mode=(?:boost|teamwork|team|fast|swarm)(?=\s|$)/gi, " ").replace(/(?:^|\s)--(?:boost|teamwork|team|fast|swarm|resume|export|pause|cancel|status)\b/gi, " ").replace(/\s+/g, " ").trim();
}
function computeStats(state) {
  const totalCount = state.plan.length;
  let doneCount = 0;
  let blockedCount = 0;
  let boostCount = 0;
  for (const task of state.plan) {
    if (task.status === "done") doneCount += 1;
    else if (task.status === "blocked") blockedCount += 1;
    if (task.boosted) boostCount += 1;
  }
  let workingCount = 0;
  let activeMembers = 0;
  for (const member of state.members) {
    if (member.state !== "killed") activeMembers += 1;
    if (member.state === "working") workingCount += 1;
  }
  const progressPct = totalCount > 0 ? Math.round(doneCount / totalCount * 100) : state.status === "done" ? 100 : 0;
  return { doneCount, totalCount, workingCount, activeMembers, blockedCount, boostCount, progressPct };
}
function validTimestamp(ts) {
  return typeof ts === "number" && Number.isFinite(ts) && ts > 0 ? ts : null;
}
function modeModifier(mode) {
  switch (mode) {
    case "boost":
      return "sw-dock-mode-boost";
    case "teamwork":
      return "sw-dock-mode-teamwork";
    case "fast":
      return "sw-dock-mode-fast";
    default:
      return "sw-dock-mode-swarm";
  }
}
function statusModifier(status) {
  switch (status) {
    case "active":
      return "sw-cmd-status-active";
    case "paused":
      return "sw-cmd-status-paused";
    case "done":
      return "sw-cmd-status-done";
    case "cancelled":
      return "sw-cmd-status-cancelled";
    default:
      return "sw-cmd-status-idle";
  }
}
function formatCompactTokens(count) {
  if (!Number.isFinite(count) || count <= 0) return "0";
  if (count < 1e3) return `${Math.round(count)}`;
  if (count < 1e6) {
    const k = count / 1e3;
    return `${k >= 100 ? k.toFixed(0) : k.toFixed(1).replace(/\.0$/, "")}k`;
  }
  return `${(count / 1e6).toFixed(1).replace(/\.0$/, "")}M`;
}
function hasNonZeroTokenTotals(t) {
  if (!t) return false;
  return t.input + t.cachedInput + t.output + t.reasoning > 0 || t.estimatedCostUsd > 0;
}
function resolveTokenTotals(telemetry, summary, state) {
  if (hasNonZeroTokenTotals(telemetry?.tokenTotals)) return telemetry.tokenTotals;
  if (hasNonZeroTokenTotals(summary?.tokenTotals)) return summary.tokenTotals;
  if (hasNonZeroTokenTotals(state?.metrics.tokenUsage)) return state.metrics.tokenUsage;
  return null;
}
function resolveCacheHitPct(totals, telemetry, state) {
  const telemetryHasTokens = hasNonZeroTokenTotals(telemetry?.tokenTotals);
  const explicitRate = telemetryHasTokens ? telemetry?.cacheHitRate : state?.metrics.cacheHitRate;
  if (typeof explicitRate === "number" && Number.isFinite(explicitRate) && (explicitRate > 0 || telemetryHasTokens)) {
    return Math.round(Math.max(0, Math.min(1, explicitRate)) * 100);
  }
  if (!totals) return null;
  const totalInput = totals.input + totals.cachedInput;
  if (totalInput <= 0) return null;
  return Math.round(totals.cachedInput / totalInput * 100);
}
function resolveApprovalRemainingSeconds(awaiting, nowMs) {
  if (!awaiting || awaiting.kind !== "approval") return null;
  const expiresMs = typeof awaiting.expiresAtMs === "number" && Number.isFinite(awaiting.expiresAtMs) ? awaiting.expiresAtMs : awaiting.expiresAt ? Date.parse(awaiting.expiresAt) : Number.NaN;
  if (!Number.isFinite(expiresMs)) return 60;
  return Math.max(0, Math.ceil((expiresMs - nowMs) / 1e3));
}
function formatActivityTicker(telemetry, nowMs) {
  if (!telemetry) return null;
  const workers = Object.values(telemetry.workers);
  if (workers.length === 0) return null;
  let best = null;
  for (const w of workers) {
    const isActive = Boolean(w.currentTool) || w.phase !== void 0 && w.phase !== "idle";
    if (!isActive) continue;
    if (!best) {
      best = w;
      continue;
    }
    const bestIsCoord = best.member === "coordinator";
    const currIsCoord = w.member === "coordinator";
    if (bestIsCoord && !currIsCoord) {
      best = w;
    } else if (bestIsCoord === currIsCoord && w.lastActivityAt > best.lastActivityAt) {
      best = w;
    }
  }
  if (!best) return null;
  const actionText = best.currentTool ? best.targetSummary ? `${best.currentTool} ${best.targetSummary}` : `运行 ${best.currentTool}` : best.phase === "thinking" ? "深度推理中" : best.phase === "streaming" ? "生成输出中" : "执行中";
  const lastActionStart = best.recentActions.length > 0 ? best.recentActions[best.recentActions.length - 1].startedAt : null;
  const originTs = lastActionStart ?? best.turnStartedAt ?? best.lastActivityAt;
  const elapsedSec = originTs > 0 && nowMs >= originTs ? Math.max(0, Math.round((nowMs - originTs) / 1e3)) : null;
  const stepPart = best.step > 0 ? `第${best.step}步` : "执行中";
  const elapsedPart = elapsedSec !== null ? ` (${elapsedSec}s)` : "";
  const label = `@${best.member} · ${stepPart} · ${actionText}${elapsedPart}`;
  return { label, title: label };
}
function focusMainComposerDom(sessionId, customFocus) {
  if (customFocus) {
    customFocus(sessionId);
    return;
  }
  if (typeof document === "undefined") return;
  const selectors = [
    "[data-dsh-composer] textarea",
    ".dsh-composer textarea",
    "main textarea",
    "textarea[placeholder]"
  ];
  for (const sel of selectors) {
    const candidates = document.querySelectorAll(sel);
    for (const el of candidates) {
      if (el.closest(".sw-scope") || el.disabled || el.readOnly) continue;
      el.focus();
      el.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
      return;
    }
  }
}
function triggerMarkdownDownload(filename, markdown) {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(markdown).catch(() => {
    });
  }
  if (typeof document === "undefined" || typeof Blob === "undefined" || typeof URL === "undefined") return;
  if (typeof URL.createObjectURL !== "function") return;
  const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.style.display = "none";
  document.body?.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1e3);
}
var EMPTY_ACTIVITIES = Object.freeze([]);
function awaitingHumanActivityItem(awaiting, onClick) {
  const isApproval = awaiting.kind === "approval";
  const statusText = isApproval ? "待审批" : "等待您确认";
  const prefix = isApproval ? awaiting.member ? `待审批：@${awaiting.member}` : "待审批" : "等待您确认";
  const text = awaiting.summary ? `${prefix} · ${awaiting.summary}` : prefix;
  return {
    id: `attention:${awaiting.kind}:${awaiting.id ?? "current"}`,
    status: "attention",
    text,
    time: validTimestamp(awaiting.expiresAtMs),
    action: { kind: "goto", onClick },
    details: {
      title: isApproval ? "成员请求操作审批" : "需求待确认（grill-me）",
      statusText,
      description: awaiting.summary ? [awaiting.summary] : void 0
    },
    weight: 10
  };
}
function memberActivityItem(member, onClick) {
  const roleLabel = ROLE_LABEL3[member.role];
  const modelText = member.model ? `${member.model.model}${member.model.reasoningEffort ? ` (${member.model.reasoningEffort})` : ""}` : "";
  const description = [
    `角色：${roleLabel}${member.tier === "boost" ? " · Boost" : ""}`,
    `工作区：${member.workspaceMode === "tree" ? "Git 工作树" : "共享工作区"}`
  ];
  if (modelText) description.push(`模型：${modelText}`);
  return {
    id: `member:${member.name}`,
    status: "running",
    text: `@${member.name} · ${roleLabel}`,
    time: validTimestamp(member.updatedAt),
    action: { kind: "goto", onClick },
    details: {
      title: `@${member.name}`,
      statusText: member.tier === "boost" ? "工作中 · Boost" : "工作中",
      description
    },
    weight: member.role === "coordinator" ? 1 : 2
  };
}
function blockedTaskActivityItem(task, onClick) {
  const description = [];
  if (task.owner) description.push(`负责人：@${task.owner}`);
  if (task.acceptance) description.push(`验收：${task.acceptance}`);
  return {
    id: `task:${task.id}`,
    status: "attention",
    text: `阻塞：${task.title}`,
    time: validTimestamp(task.updatedAt),
    action: { kind: "goto", onClick },
    details: {
      title: `${task.id} ${task.title}`,
      statusText: "需要处理",
      description: description.length > 0 ? description : void 0
    },
    weight: 3
  };
}
function projectSwarmSummaryActivityItems(summary, onClick) {
  if (!summary || summary.status === "idle" || summary.status === "cancelled") return EMPTY_ACTIVITIES;
  const items = [];
  const taskSuffix = summary.totalTasks > 0 ? `任务 ${summary.doneTasks}/${summary.totalTasks}` : `${summary.activeCount} 工作中`;
  if (summary.awaitingHuman) {
    items.push(awaitingHumanActivityItem(summary.awaitingHuman, onClick));
  }
  if (summary.status === "active") {
    if (summary.blockedCount > 0) {
      items.push({
        id: `summary-blocked:${summary.handoffId}`,
        status: "attention",
        text: `${summary.blockedCount} 个任务阻塞 · ${summary.title || MODE_SHORT_LABEL[summary.mode]}`,
        time: validTimestamp(summary.updatedAt),
        action: { kind: "goto", onClick },
        details: {
          title: summary.title || "蜂群协作",
          statusText: "存在阻塞任务",
          description: [`模式：${MODE_LABEL[summary.mode]}`, taskSuffix]
        },
        weight: 4
      });
    }
    if (items.length === 0 || summary.activeCount > 0) {
      items.push({
        id: `summary-handoff:${summary.handoffId}`,
        status: "running",
        text: `${MODE_SHORT_LABEL[summary.mode]} · ${taskSuffix}`,
        time: validTimestamp(summary.updatedAt),
        action: { kind: "goto", onClick },
        details: {
          title: summary.title || "蜂群协作",
          statusText: summary.activeCount > 0 ? `${summary.activeCount} 名成员工作中` : "执行中",
          description: [`模式：${MODE_LABEL[summary.mode]}`, taskSuffix]
        },
        weight: 2
      });
    }
    return items;
  }
  if (summary.status === "paused") {
    if (items.length === 0) {
      items.push({
        id: `summary-handoff:${summary.handoffId}`,
        status: "waiting",
        text: `${MODE_SHORT_LABEL[summary.mode]} 已暂停 · ${taskSuffix}`,
        time: null,
        action: { kind: "goto", onClick },
        details: {
          title: summary.title || "蜂群协作",
          statusText: "已暂停",
          description: [`模式：${MODE_LABEL[summary.mode]}`, taskSuffix]
        },
        weight: 1
      });
    }
    return items;
  }
  if (summary.status === "done") {
    items.push({
      id: `summary-handoff:${summary.handoffId}`,
      status: "done",
      text: `${MODE_SHORT_LABEL[summary.mode]} 已完成 · ${taskSuffix}`,
      time: validTimestamp(summary.updatedAt),
      action: { kind: "goto", onClick },
      details: {
        title: summary.title || "蜂群协作",
        statusText: "已完成",
        description: [`模式：${MODE_LABEL[summary.mode]}`, taskSuffix]
      },
      weight: 1
    });
    return items;
  }
  return EMPTY_ACTIVITIES;
}
function pendingQuestionActivityItem(pq, onClick) {
  return {
    id: `question:${pq.id}`,
    status: "attention",
    text: `待拍板：${pq.prompt}`,
    time: validTimestamp(pq.createdAt),
    action: { kind: "goto", onClick },
    details: {
      title: pq.title || "需要您拍板（Choice Cards）",
      statusText: "等待您确认",
      description: [pq.prompt]
    },
    weight: 11
  };
}
function projectSwarmActivityItems(state, onClick, summary, pendingQuestion) {
  if (!state) {
    const items2 = [];
    if (pendingQuestion) items2.push(pendingQuestionActivityItem(pendingQuestion, onClick));
    if (summary) {
      for (const item of projectSwarmSummaryActivityItems(summary, onClick)) {
        if (pendingQuestion && item.id.startsWith("attention:question:")) continue;
        items2.push(item);
      }
    }
    return items2.length > 0 ? items2 : EMPTY_ACTIVITIES;
  }
  if (state.status === "idle") {
    return pendingQuestion ? [pendingQuestionActivityItem(pendingQuestion, onClick)] : EMPTY_ACTIVITIES;
  }
  const items = [];
  const stats = computeStats(state);
  const taskSuffix = stats.totalCount > 0 ? `任务 ${stats.doneCount}/${stats.totalCount}` : `${stats.activeMembers} 名成员`;
  const awaitingHuman = summary?.awaitingHuman ?? state.awaitingHuman ?? null;
  if (pendingQuestion && (state.status === "active" || state.status === "paused")) {
    items.push(pendingQuestionActivityItem(pendingQuestion, onClick));
  } else if (awaitingHuman && (state.status === "active" || state.status === "paused")) {
    items.push(awaitingHumanActivityItem(awaitingHuman, onClick));
  }
  if (state.status === "active") {
    const workingWorkers = state.members.filter((m) => m.state === "working" && m.role !== "coordinator");
    for (const member of workingWorkers) {
      items.push(memberActivityItem(member, onClick));
    }
    const workingCoordinator = state.members.find((m) => m.state === "working" && m.role === "coordinator");
    if (workingWorkers.length === 0 && workingCoordinator) {
      items.push(memberActivityItem(workingCoordinator, onClick));
    }
    for (const task of state.plan) {
      if (task.status === "blocked") {
        items.push(blockedTaskActivityItem(task, onClick));
      }
    }
    if (items.length === 0) {
      items.push({
        id: `handoff:${state.handoffId}`,
        status: "running",
        text: `${MODE_SHORT_LABEL[state.mode]} · ${taskSuffix}`,
        time: validTimestamp(state.updatedAt),
        action: { kind: "goto", onClick },
        details: {
          title: state.title || state.objective || "蜂群协作",
          statusText: "等待成员响应",
          description: [`模式：${MODE_LABEL[state.mode]}`, taskSuffix, `消息 #${state.boardHeadSeq}`]
        },
        weight: 2
      });
    }
    return items;
  }
  if (state.status === "paused") {
    items.push({
      id: `handoff:${state.handoffId}`,
      status: "waiting",
      text: `${MODE_SHORT_LABEL[state.mode]} 已暂停 · ${taskSuffix}`,
      time: null,
      action: { kind: "goto", onClick },
      details: {
        title: state.title || state.objective || "蜂群协作",
        statusText: "已暂停",
        description: [`模式：${MODE_LABEL[state.mode]}`, taskSuffix]
      },
      weight: 1
    });
    return items;
  }
  if (state.status === "done") {
    items.push({
      id: `handoff:${state.handoffId}`,
      status: "done",
      text: `${MODE_SHORT_LABEL[state.mode]} 已完成 · ${taskSuffix}`,
      time: validTimestamp(state.updatedAt),
      action: { kind: "goto", onClick },
      details: {
        title: state.title || state.objective || "蜂群协作",
        statusText: "已完成",
        description: [`模式：${MODE_LABEL[state.mode]}`, taskSuffix, `共 ${state.metrics.turnsUsed} 轮`]
      },
      weight: 1
    });
    return items;
  }
  return EMPTY_ACTIVITIES;
}
function SwarmDock({
  sessionId,
  state: explicitState,
  telemetry: explicitTelemetry,
  summary: explicitSummary,
  request,
  openTab,
  focusComposer,
  bridges
}) {
  const state = useResolvedProjection(bridges, sessionId, explicitState, PROJECTION_KEY);
  const summary = useResolvedProjection(bridges, sessionId, explicitSummary, SUMMARY_PROJECTION_KEY);
  const telemetry = explicitTelemetry ?? null;
  const [busy, setBusy] = (0, import_react6.useState)(false);
  const [approvalBusy, setApprovalBusy] = (0, import_react6.useState)(false);
  const [questionBusy, setQuestionBusy] = (0, import_react6.useState)(false);
  const [resolvedQuestionId, setResolvedQuestionId] = (0, import_react6.useState)("");
  const [selectedOptionIds, setSelectedOptionIds] = (0, import_react6.useState)([]);
  const [steerOpen, setSteerOpen] = (0, import_react6.useState)(false);
  const [steerTarget, setSteerTarget] = (0, import_react6.useState)("");
  const [steerText, setSteerText] = (0, import_react6.useState)("");
  const [steerBusy, setSteerBusy] = (0, import_react6.useState)(false);
  const [steerNotice, setSteerNotice] = (0, import_react6.useState)("");
  const [errorText, setErrorText] = (0, import_react6.useState)("");
  const mountedRef = (0, import_react6.useRef)(true);
  const abortRef = (0, import_react6.useRef)(null);
  const steerInputRef = (0, import_react6.useRef)(null);
  const steerPopoverId = (0, import_react6.useId)();
  const awaitingHuman = telemetry?.awaitingHuman ?? summary?.awaitingHuman ?? state?.awaitingHuman ?? null;
  const rawPendingQuestion = telemetry?.pendingQuestion ?? null;
  const pendingQuestion = rawPendingQuestion && rawPendingQuestion.id !== resolvedQuestionId ? rawPendingQuestion : null;
  const hasChoiceCards = Boolean(pendingQuestion && pendingQuestion.options.length > 0);
  const isSwarmLive = Boolean(state && (state.status === "active" || state.status === "paused"));
  const isSwarmFinished = state?.status === "done" || state?.status === "cancelled";
  const hasPendingAttention = Boolean(pendingQuestion) || !isSwarmFinished && Boolean(awaitingHuman);
  const isApprovalPending = !isSwarmFinished && awaitingHuman?.kind === "approval";
  const deterministicRefTs = telemetry?.ts ?? summary?.updatedAt ?? state?.updatedAt ?? 0;
  const [nowMs, setNowMs] = (0, import_react6.useState)(() => deterministicRefTs);
  (0, import_react6.useEffect)(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);
  const handoffId = state?.handoffId ?? "";
  const pendingQuestionId = rawPendingQuestion?.id ?? "";
  (0, import_react6.useEffect)(() => {
    setErrorText("");
    setSteerOpen(false);
    setSteerText("");
    setSteerNotice("");
  }, [sessionId, handoffId]);
  (0, import_react6.useEffect)(() => {
    setSelectedOptionIds([]);
    setQuestionBusy(false);
    setResolvedQuestionId("");
  }, [sessionId, pendingQuestionId]);
  const hasLiveWorkerActivity = Boolean(
    telemetry && Object.values(telemetry.workers).some((w) => w.currentTool || w.phase !== void 0 && w.phase !== "idle")
  );
  (0, import_react6.useEffect)(() => {
    if (typeof window === "undefined") return void 0;
    if (!isApprovalPending && !hasLiveWorkerActivity) return void 0;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      if (mountedRef.current) setNowMs(Date.now());
    }, 1e3);
    return () => window.clearInterval(timer);
  }, [isApprovalPending, hasLiveWorkerActivity, awaitingHuman?.id, awaitingHuman?.expiresAtMs]);
  (0, import_react6.useEffect)(() => {
    if (steerOpen) {
      steerInputRef.current?.focus();
    }
  }, [steerOpen]);
  if (!isSwarmLive && !hasPendingAttention) {
    return null;
  }
  const rpc = request ?? bridges?.request;
  const stats = state ? computeStats(state) : null;
  const isPaused = state?.status === "paused";
  const phaseLabel = isPaused ? "已暂停" : "执行中";
  const titleText = state?.title || state?.objective || "蜂群协作";
  const dotClass = awaitingHuman || hasChoiceCards || Boolean(pendingQuestion) ? "sw-dock-dot sw-dock-dot-attention" : isPaused ? "sw-dock-dot sw-dock-dot-paused" : "sw-dock-dot sw-dock-dot-active";
  const dockBeeState = awaitingHuman || hasChoiceCards || Boolean(pendingQuestion) ? "blocked" : isPaused ? "paused" : (stats?.workingCount ?? 0) > 0 ? "working" : "waiting";
  const ticker = formatActivityTicker(telemetry, nowMs > 0 ? nowMs : telemetry?.ts ?? 0);
  const tokenTotals = resolveTokenTotals(telemetry, summary, state);
  const cacheHitPct = resolveCacheHitPct(tokenTotals, telemetry, state);
  const totalTokens = tokenTotals ? tokenTotals.input + tokenTotals.cachedInput + tokenTotals.output + tokenTotals.reasoning : 0;
  const approvalRemainingSec = resolveApprovalRemainingSeconds(awaitingHuman, nowMs > 0 ? nowMs : deterministicRefTs);
  const steerableMembers = state ? state.members.filter((m) => m.state !== "killed") : [];
  const defaultSteerMember = steerableMembers.find((m) => m.state === "working" && m.role !== "coordinator")?.name ?? steerableMembers.find((m) => m.role !== "coordinator")?.name ?? steerableMembers[0]?.name ?? "";
  const resolvedSteerTarget = steerableMembers.some((m) => m.name === steerTarget) ? steerTarget : defaultSteerMember;
  const handleTogglePause = () => {
    if (!rpc || busy) return;
    const method = isPaused ? "resume" : "pause";
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setBusy(true);
    setErrorText("");
    void rpc(method, { sessionId }, ac.signal).catch((err) => {
      if (!mountedRef.current || ac.signal.aborted) return;
      setErrorText(err instanceof Error && err.message ? err.message : isPaused ? "继续失败，请重试" : "暂停失败，请重试");
    }).finally(() => {
      if (abortRef.current === ac) abortRef.current = null;
      if (mountedRef.current) setBusy(false);
    });
  };
  const handleResolveApproval = (decision) => {
    if (!rpc || approvalBusy || !awaitingHuman || awaitingHuman.kind !== "approval") return;
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setApprovalBusy(true);
    setErrorText("");
    void rpc(
      "resolveApproval",
      {
        sessionId,
        approvalId: awaitingHuman.id ?? "pending",
        decision
      },
      ac.signal
    ).catch((err) => {
      if (!mountedRef.current || ac.signal.aborted) return;
      setErrorText(err instanceof Error && err.message ? err.message : "审批操作失败，请重试");
    }).finally(() => {
      if (abortRef.current === ac) abortRef.current = null;
      if (mountedRef.current) setApprovalBusy(false);
    });
  };
  const handleAnswerChoice = (opt) => {
    if (!rpc || questionBusy || !pendingQuestion) return;
    if (pendingQuestion.multiSelect) {
      setSelectedOptionIds((prev) => prev.includes(opt.id) ? prev.filter((id) => id !== opt.id) : [...prev, opt.id]);
      return;
    }
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setQuestionBusy(true);
    setErrorText("");
    const targetQuestionId = pendingQuestion.id;
    void rpc(
      "answerQuestion",
      {
        sessionId,
        questionId: targetQuestionId,
        answer: opt.value ?? opt.label,
        selectedOptionIds: [opt.id]
      },
      ac.signal
    ).then((res) => {
      if (!mountedRef.current || ac.signal.aborted) return;
      if (res?.ok && res?.resolved) setResolvedQuestionId(targetQuestionId);
    }).catch((err) => {
      if (!mountedRef.current || ac.signal.aborted) return;
      setErrorText(err instanceof Error && err.message ? err.message : "提交选择失败，请重试");
    }).finally(() => {
      if (abortRef.current === ac) abortRef.current = null;
      if (mountedRef.current) setQuestionBusy(false);
    });
  };
  const handleSubmitMultiChoice = () => {
    if (!rpc || questionBusy || !pendingQuestion || selectedOptionIds.length === 0) return;
    const selectedOpts = pendingQuestion.options.filter((o) => selectedOptionIds.includes(o.id));
    const answerText = selectedOpts.map((o) => o.value ?? o.label).join(", ");
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setQuestionBusy(true);
    setErrorText("");
    const targetQuestionId = pendingQuestion.id;
    void rpc(
      "answerQuestion",
      {
        sessionId,
        questionId: targetQuestionId,
        answer: answerText,
        selectedOptionIds
      },
      ac.signal
    ).then((res) => {
      if (!mountedRef.current || ac.signal.aborted) return;
      if (res?.ok && res?.resolved) setResolvedQuestionId(targetQuestionId);
    }).catch((err) => {
      if (!mountedRef.current || ac.signal.aborted) return;
      setErrorText(err instanceof Error && err.message ? err.message : "提交选择失败，请重试");
    }).finally(() => {
      if (abortRef.current === ac) abortRef.current = null;
      if (mountedRef.current) setQuestionBusy(false);
    });
  };
  const handleSendSteer = () => {
    const trimmed = steerText.trim();
    if (!rpc || steerBusy || !trimmed || !resolvedSteerTarget) return;
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setSteerBusy(true);
    setErrorText("");
    setSteerNotice("");
    void rpc(
      "steerWorker",
      { sessionId, workerName: resolvedSteerTarget, message: trimmed },
      ac.signal
    ).then(() => {
      if (!mountedRef.current || ac.signal.aborted) return;
      setSteerText("");
      setSteerOpen(false);
      setSteerNotice(`已向 @${resolvedSteerTarget} 发送插话指令`);
    }).catch((err) => {
      if (!mountedRef.current || ac.signal.aborted) return;
      setErrorText(err instanceof Error && err.message ? err.message : "插话发送失败，请重试");
    }).finally(() => {
      if (abortRef.current === ac) abortRef.current = null;
      if (mountedRef.current) setSteerBusy(false);
    });
  };
  const handleSteerKeyDown = (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setSteerOpen(false);
      return;
    }
    if (e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      handleSendSteer();
    }
  };
  return /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("div", { className: "sw-scope sw-dock sw-dock-wrap", "data-swarm-dock": "", "data-status": state?.status ?? "idle", children: [
    awaitingHuman?.kind === "approval" && /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)(
      "div",
      {
        className: "sw-dock-attention sw-dock-attention-approval",
        role: "alertdialog",
        "aria-label": "成员请求操作审批",
        children: [
          /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { className: "sw-dot sw-dot-attention", "aria-hidden": "true" }),
          /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("div", { className: "sw-dock-attention-body", children: [
            /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { className: "sw-dock-attention-tag", children: "待审批" }),
            /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("span", { className: "sw-dock-attention-text", title: awaitingHuman.summary, children: [
              awaitingHuman.member ? `@${awaitingHuman.member}：` : "",
              awaitingHuman.summary || "请求执行高权限操作"
            ] })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("span", { className: "sw-dock-countdown sw-tabular", "aria-label": `剩余 ${approvalRemainingSec ?? 60} 秒`, children: [
            approvalRemainingSec ?? 60,
            "s 后自动拒绝"
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("div", { className: "sw-dock-attention-actions", children: [
            /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(
              "button",
              {
                type: "button",
                className: "sw-dock-btn sw-dock-btn-allow",
                disabled: !rpc || approvalBusy,
                onClick: () => handleResolveApproval("allow"),
                children: "允许一次"
              }
            ),
            /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(
              "button",
              {
                type: "button",
                className: "sw-dock-btn sw-dock-btn-deny",
                disabled: !rpc || approvalBusy,
                onClick: () => handleResolveApproval("deny"),
                children: "拒绝"
              }
            )
          ] })
        ]
      }
    ),
    hasChoiceCards && pendingQuestion && /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)(
      "div",
      {
        className: "sw-dock-attention sw-dock-attention-choices",
        role: "region",
        "aria-label": pendingQuestion.title || "需要你拍板",
        children: [
          /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("div", { className: "sw-dock-attention-top", children: [
            /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { className: "sw-dot sw-dot-attention", "aria-hidden": "true" }),
            /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { className: "sw-dock-attention-tag", children: pendingQuestion.title || "需要你拍板" }),
            pendingQuestion.member && /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("span", { className: "sw-runtime-chip", children: [
              "@",
              pendingQuestion.member,
              (() => {
                const m = state?.members.find((x) => x.name === pendingQuestion.member);
                const chip = m ? formatRuntimeChip(m.agentRuntime, m.agentEnv) : null;
                return chip ? ` · ${chip.label}` : "";
              })()
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { className: "sw-dock-attention-text", title: pendingQuestion.prompt, children: pendingQuestion.prompt }),
            /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(
              "button",
              {
                type: "button",
                className: "sw-dock-btn sw-dock-btn-attention",
                onClick: () => focusMainComposerDom(sessionId, focusComposer ?? bridges?.focusComposer),
                children: "定位到提问"
              }
            )
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("div", { className: "sw-dock-choice-row", role: "group", "aria-label": "快捷拍板选项", children: [
            pendingQuestion.options.map((opt) => {
              const isSelected = selectedOptionIds.includes(opt.id);
              return /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)(
                "button",
                {
                  type: "button",
                  className: `sw-dock-choice-btn${isSelected ? " sw-dock-choice-btn-selected" : ""}`,
                  title: opt.description || opt.label,
                  disabled: !rpc || questionBusy,
                  "aria-pressed": pendingQuestion.multiSelect ? isSelected : void 0,
                  onClick: () => handleAnswerChoice(opt),
                  children: [
                    /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { children: opt.label }),
                    opt.recommended && /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { className: "sw-dock-choice-rec", children: "推荐" })
                  ]
                },
                opt.id
              );
            }),
            pendingQuestion.multiSelect && /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(
              "button",
              {
                type: "button",
                className: "sw-dock-btn sw-dock-btn-primary",
                disabled: !rpc || questionBusy || selectedOptionIds.length === 0,
                onClick: handleSubmitMultiChoice,
                children: questionBusy ? "提交中…" : `确认选择 (${selectedOptionIds.length})`
              }
            )
          ] })
        ]
      }
    ),
    !hasChoiceCards && pendingQuestion && /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)(
      "button",
      {
        type: "button",
        className: "sw-dock-attention sw-dock-attention-question",
        "aria-label": pendingQuestion.title || "需要你拍板，点击定位到主对话提问",
        onClick: () => focusMainComposerDom(sessionId, focusComposer ?? bridges?.focusComposer),
        children: [
          /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { className: "sw-dot sw-dot-attention", "aria-hidden": "true" }),
          /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("span", { className: "sw-dock-attention-body", children: [
            /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { className: "sw-dock-attention-tag", children: pendingQuestion.title || "需要你拍板" }),
            /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { className: "sw-dock-attention-text", title: pendingQuestion.prompt, children: pendingQuestion.prompt })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { className: "sw-dock-btn sw-dock-btn-attention", "aria-hidden": "true", children: "定位到提问" })
        ]
      }
    ),
    !pendingQuestion && awaitingHuman?.kind === "question" && /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)(
      "button",
      {
        type: "button",
        className: "sw-dock-attention sw-dock-attention-question",
        "aria-label": "需求待确认，点击定位到主对话提问",
        onClick: () => focusMainComposerDom(sessionId, focusComposer ?? bridges?.focusComposer),
        children: [
          /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { className: "sw-dot sw-dot-attention", "aria-hidden": "true" }),
          /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("span", { className: "sw-dock-attention-body", children: [
            /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { className: "sw-dock-attention-tag", children: "需求待确认" }),
            /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { className: "sw-dock-attention-text", title: awaitingHuman.summary, children: awaitingHuman.summary || "协调者正在主对话等待您的确认，回复后自动继续" })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { className: "sw-dock-btn sw-dock-btn-attention", "aria-hidden": "true", children: "定位到提问" })
        ]
      }
    ),
    isSwarmLive && state && stats && /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("div", { className: "sw-dock-capsule", role: "status", "aria-live": "polite", children: [
      stats.totalCount > 0 && /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("div", { className: "sw-dock-progress", "aria-hidden": "true", children: /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("div", { className: "sw-dock-progress-fill", style: { width: `${stats.progressPct}%` } }) }),
      /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("div", { className: "sw-dock-main", children: [
        /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { className: dotClass, "aria-hidden": "true" }),
        /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { className: "sw-dock-glyph", "aria-hidden": "true", children: /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(PixelBee, { name: "coordinator", isQueen: true, state: dockBeeState, scale: 1 }) }),
        /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { className: `sw-dock-mode ${modeModifier(state.mode)}`, children: MODE_SHORT_LABEL[state.mode] }),
        /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { className: "sw-dock-phase", children: phaseLabel }),
        /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { className: "sw-dock-sep", "aria-hidden": "true", children: "·" }),
        ticker ? /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("span", { className: "sw-dock-ticker", title: ticker.title, children: [
          /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { className: "sw-dot sw-dot-telemetry", "aria-hidden": "true" }),
          /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { className: "sw-dock-ticker-text sw-tabular", children: ticker.label })
        ] }) : /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { className: "sw-dock-title", title: titleText, children: titleText }),
        /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("div", { className: "sw-dock-stats", children: [
          (cacheHitPct !== null || totalTokens > 0) && /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(
            "span",
            {
              className: "sw-dock-telemetry-pill sw-tabular",
              title: tokenTotals ? `Token ${formatCompactTokens(totalTokens)} · 预估费用 $${tokenTotals.estimatedCostUsd.toFixed(4)}` : void 0,
              children: cacheHitPct !== null ? `缓存 ${cacheHitPct}%` : `Token ${formatCompactTokens(totalTokens)}`
            }
          ),
          stats.totalCount > 0 && /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("span", { className: "sw-dock-stat", "aria-label": `任务 ${stats.doneCount}/${stats.totalCount}`, children: [
            /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("span", { className: "sw-dock-stat-full", children: [
              "任务 ",
              stats.doneCount,
              "/",
              stats.totalCount
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("span", { className: "sw-dock-stat-compact", "aria-hidden": "true", children: [
              stats.doneCount,
              "/",
              stats.totalCount
            ] })
          ] }),
          stats.workingCount > 0 && /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("span", { className: "sw-dock-stat", "aria-label": `${stats.workingCount} 工作中`, children: [
            /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("span", { className: "sw-dock-stat-full", children: [
              stats.workingCount,
              " 工作中"
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("span", { className: "sw-dock-stat-compact", "aria-hidden": "true", children: [
              stats.workingCount,
              "工作中"
            ] })
          ] }),
          stats.blockedCount > 0 && /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("span", { className: "sw-dock-stat sw-dock-stat-warn", "aria-label": `${stats.blockedCount} 阻塞`, children: [
            /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("span", { className: "sw-dock-stat-full", children: [
              stats.blockedCount,
              " 阻塞"
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("span", { className: "sw-dock-stat-compact", "aria-hidden": "true", children: [
              stats.blockedCount,
              "阻塞"
            ] })
          ] })
        ] })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("div", { className: "sw-dock-actions", children: [
        rpc && steerableMembers.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)(
          "button",
          {
            type: "button",
            className: `sw-dock-btn${steerOpen ? " sw-dock-btn-active" : ""}`,
            "aria-expanded": steerOpen,
            "aria-controls": steerPopoverId,
            "aria-label": "插话改向",
            onClick: () => setSteerOpen((v) => !v),
            children: [
              /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(SteerGlyph, {}),
              /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { children: "插话" })
            ]
          }
        ),
        rpc && /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(
          "button",
          {
            type: "button",
            className: "sw-dock-btn sw-dock-btn-icon",
            disabled: busy,
            title: isPaused ? "继续蜂群协作" : "暂停蜂群协作",
            "aria-label": isPaused ? "继续蜂群协作" : "暂停蜂群协作",
            onClick: handleTogglePause,
            children: isPaused ? /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(PlayGlyph, {}) : /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(PauseGlyph, {})
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)(
          "button",
          {
            type: "button",
            className: "sw-dock-btn sw-dock-btn-primary",
            "aria-label": "打开协作面板",
            onClick: () => openTab(sessionId),
            children: [
              /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(PanelGlyph, {}),
              /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { children: "打开面板" })
            ]
          }
        )
      ] })
    ] }),
    isSwarmLive && steerOpen && rpc && steerableMembers.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)(
      "div",
      {
        id: steerPopoverId,
        className: "sw-dock-steer-popover",
        role: "region",
        "aria-label": "快速插话改向",
        children: [
          /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(
            "select",
            {
              className: "sw-dock-steer-select",
              "aria-label": "选择插话成员",
              value: resolvedSteerTarget,
              disabled: steerBusy,
              onChange: (e) => setSteerTarget(e.target.value),
              children: steerableMembers.map((m) => /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("option", { value: m.name, children: [
                "@",
                m.name,
                " (",
                ROLE_LABEL3[m.role],
                ")"
              ] }, m.name))
            }
          ),
          /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(
            "input",
            {
              ref: steerInputRef,
              type: "text",
              className: "sw-dock-steer-input",
              placeholder: `给 @${resolvedSteerTarget} 发送即时插话指令…`,
              value: steerText,
              disabled: steerBusy,
              onChange: (e) => setSteerText(e.target.value),
              onKeyDown: handleSteerKeyDown
            }
          ),
          /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(
            "button",
            {
              type: "button",
              className: "sw-dock-btn sw-dock-btn-primary",
              disabled: steerBusy || !steerText.trim(),
              onClick: handleSendSteer,
              children: steerBusy ? "发送中…" : "发送插话"
            }
          ),
          /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(
            "button",
            {
              type: "button",
              className: "sw-dock-btn",
              disabled: steerBusy,
              onClick: () => setSteerOpen(false),
              children: "取消"
            }
          )
        ]
      }
    ),
    steerNotice && /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("div", { className: "sw-dock-notice", role: "status", children: [
      /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { children: steerNotice }),
      /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("button", { type: "button", className: "sw-dock-notice-dismiss", onClick: () => setSteerNotice(""), children: "知道了" })
    ] }),
    errorText && /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("div", { className: "sw-dock-error", role: "alert", children: [
      /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { className: "sw-dock-error-text", children: errorText }),
      /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("button", { type: "button", className: "sw-dock-error-dismiss", onClick: () => setErrorText(""), children: "知道了" })
    ] })
  ] });
}
function SwarmCommandCard({
  sessionId,
  commandName,
  node,
  state: explicitState,
  telemetry: explicitTelemetry,
  summary: explicitSummary,
  request,
  openTab,
  bridges
}) {
  const state = useResolvedProjection(bridges, sessionId, explicitState, PROJECTION_KEY);
  const summary = useResolvedProjection(bridges, sessionId, explicitSummary, SUMMARY_PROJECTION_KEY);
  const telemetry = explicitTelemetry ?? null;
  const [expanded, setExpanded] = (0, import_react6.useState)(false);
  const [exportBusy, setExportBusy] = (0, import_react6.useState)(false);
  const [exportToast, setExportToast] = (0, import_react6.useState)("");
  const [exportError, setExportError] = (0, import_react6.useState)("");
  const mountedRef = (0, import_react6.useRef)(true);
  const abortRef = (0, import_react6.useRef)(null);
  (0, import_react6.useEffect)(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);
  (0, import_react6.useEffect)(() => {
    setExportToast("");
    setExportError("");
  }, [sessionId, state?.handoffId]);
  const outcome = node?.outcome ?? null;
  const running = outcome === null;
  const failed = outcome?.kind === "error";
  const rawBody = outcome?.text?.trim() ?? "";
  const firstLine = rawBody.split(/\r?\n/)[0]?.trim() ?? "";
  const argMode = parseModeFromArgs(node?.args);
  const cleanArgs = stripFlagsFromArgs(node?.args);
  const effectiveMode = !failed ? state?.mode ?? argMode : argMode;
  let statusText = "正在启动…";
  let statusClass = "sw-cmd-status sw-cmd-status-active";
  if (failed) {
    statusText = "执行失败";
    statusClass = "sw-cmd-status sw-cmd-status-error";
  } else if (state && state.status !== "idle") {
    statusText = PHASE_LABEL[state.status];
    statusClass = `sw-cmd-status ${statusModifier(state.status)}`;
  } else if (!running) {
    statusText = "已启动";
    statusClass = "sw-cmd-status sw-cmd-status-done";
  }
  const objective = failed ? firstLine || "命令执行未成功，请展开查看原因。" : state?.objective || cleanArgs || state?.title || firstLine || (running ? "正在初始化蜂群任务与工作树…" : "已交由蜂群协作面板接管。");
  const stats = !failed && state && state.status !== "idle" ? computeStats(state) : null;
  const hasDetails = rawBody.length > 0 && (failed || rawBody.includes("\n") || rawBody !== objective);
  const cmdBeeState = failed ? "blocked" : state?.status === "paused" ? "paused" : state?.status === "cancelled" ? "killed" : state?.status === "done" ? "landed" : running || state?.status === "active" ? "working" : "waiting";
  const rpc = request ?? bridges?.request;
  const isFinished = !failed && Boolean(state && (state.status === "done" || state.status === "cancelled"));
  const tokenTotals = resolveTokenTotals(telemetry, summary, state);
  const cacheHitPct = resolveCacheHitPct(tokenTotals, telemetry, state);
  const totalTokens = tokenTotals ? tokenTotals.input + tokenTotals.cachedInput + tokenTotals.output + tokenTotals.reasoning : 0;
  const cachedSavingsUsd = tokenTotals && tokenTotals.cachedInput > 0 ? tokenTotals.cachedInput / 1e6 * (0.28 - 0.028) : 0;
  const handleExportReport = () => {
    if (!rpc || exportBusy) return;
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setExportBusy(true);
    setExportError("");
    setExportToast("");
    void rpc("exportReport", { sessionId }, ac.signal).then((res) => {
      if (!mountedRef.current || ac.signal.aborted) return;
      const safeId = (res.handoffId || sessionId || "swarm").replace(/[^a-zA-Z0-9_-]/g, "-");
      triggerMarkdownDownload(`swarm-report-${safeId}.md`, res.markdown);
      setExportToast("已复制并导出报告");
    }).catch((err) => {
      if (!mountedRef.current || ac.signal.aborted) return;
      setExportError(err instanceof Error && err.message ? err.message : "导出报告失败");
    }).finally(() => {
      if (abortRef.current === ac) abortRef.current = null;
      if (mountedRef.current) setExportBusy(false);
    });
  };
  return /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)(
    "div",
    {
      className: "sw-scope sw-cmd-card",
      "data-swarm-command": commandName,
      "data-state": failed ? "error" : running ? "running" : state?.status ?? "ok",
      "aria-busy": running || void 0,
      children: [
        /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("div", { className: "sw-bee-tile sw-bee-tile-md sw-bee-tile-queen sw-cmd-bee-tile", "aria-hidden": "true", children: /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(
          PixelBee,
          {
            name: "coordinator",
            isQueen: true,
            state: cmdBeeState,
            scale: 2,
            bobbing: running || state?.status === "active"
          }
        ) }),
        /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("div", { className: "sw-cmd-content", children: [
          /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("div", { className: "sw-cmd-head", children: [
            /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("span", { className: "sw-cmd-name", children: [
              "/",
              commandName
            ] }),
            effectiveMode && /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { className: `sw-cmd-mode ${modeModifier(effectiveMode)}`, children: MODE_LABEL[effectiveMode] }),
            /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("span", { className: statusClass, children: [
              !failed && (running || state?.status === "active") && /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { className: "sw-cmd-dot", "aria-hidden": "true" }),
              statusText
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { className: "sw-cmd-spacer" }),
            isFinished && rpc && /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)(
              "button",
              {
                type: "button",
                className: "sw-cmd-btn sw-cmd-btn-ghost",
                disabled: exportBusy,
                onClick: handleExportReport,
                children: [
                  /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(ExportGlyph, {}),
                  /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { children: exportBusy ? "导出中…" : "导出报告" })
                ]
              }
            ),
            hasDetails && /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)(
              "button",
              {
                type: "button",
                className: "sw-cmd-btn sw-cmd-btn-ghost",
                "aria-expanded": expanded,
                onClick: () => setExpanded((v) => !v),
                children: [
                  /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(ChevronGlyph, { open: expanded }),
                  /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { children: expanded ? "收起详情" : "查看输出" })
                ]
              }
            ),
            /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)(
              "button",
              {
                type: "button",
                className: "sw-cmd-btn sw-cmd-btn-accent",
                onClick: () => openTab(sessionId),
                children: [
                  /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(PanelGlyph, {}),
                  /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { children: "打开右侧协作面板" })
                ]
              }
            )
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("div", { className: failed ? "sw-cmd-objective sw-cmd-objective-error" : "sw-cmd-objective", title: objective, children: objective }),
          stats && /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("div", { className: "sw-cmd-summary-row", children: [
            /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("div", { className: "sw-cmd-chips", children: [
              /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { className: "sw-cmd-chip", children: stats.totalCount > 0 ? `任务 ${stats.doneCount}/${stats.totalCount}` : "任务待拆分" }),
              /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("span", { className: "sw-cmd-chip", children: [
                "成员 ",
                stats.activeMembers,
                "（",
                stats.workingCount,
                " 工作中）"
              ] }),
              stats.blockedCount > 0 && /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("span", { className: "sw-cmd-chip sw-cmd-chip-warn", children: [
                "阻塞 ",
                stats.blockedCount
              ] }),
              stats.boostCount > 0 && /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("span", { className: "sw-cmd-chip sw-cmd-chip-boost", children: [
                "Boost ",
                stats.boostCount
              ] }),
              state && state.boardHeadSeq > 0 && /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("span", { className: "sw-cmd-chip", children: [
                "消息 #",
                state.boardHeadSeq
              ] }),
              (totalTokens > 0 || cacheHitPct !== null) && /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)(
                "span",
                {
                  className: "sw-cmd-chip sw-cmd-chip-telemetry",
                  title: tokenTotals ? `预估费用 $${tokenTotals.estimatedCostUsd.toFixed(4)}` : void 0,
                  children: [
                    totalTokens > 0 ? `Token ${formatCompactTokens(totalTokens)}` : "Token 0",
                    cacheHitPct !== null ? ` · 缓存 ${cacheHitPct}%` : "",
                    cachedSavingsUsd >= 1e-3 ? ` · 省 $${cachedSavingsUsd.toFixed(3)}` : ""
                  ]
                }
              )
            ] }),
            stats.totalCount > 0 && /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(
              "div",
              {
                className: "sw-cmd-progress",
                role: "progressbar",
                "aria-valuenow": stats.progressPct,
                "aria-valuemin": 0,
                "aria-valuemax": 100,
                "aria-label": `任务完成进度 ${stats.progressPct}%`,
                children: /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("div", { className: "sw-cmd-progress-fill", style: { width: `${stats.progressPct}%` } })
              }
            )
          ] }),
          exportToast && /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("div", { className: "sw-cmd-feedback sw-cmd-feedback-ok", role: "status", children: exportToast }),
          exportError && /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("div", { className: "sw-cmd-feedback sw-cmd-feedback-err", role: "alert", children: exportError }),
          expanded && rawBody && /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("pre", { className: failed ? "sw-cmd-body sw-cmd-body-error" : "sw-cmd-body", children: rawBody })
        ] })
      ]
    }
  );
}
function callDisposer(value) {
  if (typeof value === "function") {
    try {
      ;
      value();
    } catch {
    }
  }
}
function registerSwarmSurfaces(ctx, helpers) {
  const disposers = [];
  let disposed = false;
  const track = (raw) => {
    if (typeof raw !== "function") return;
    if (disposed) {
      callDisposer(raw);
      return;
    }
    disposers.push(() => callDisposer(raw));
  };
  try {
    if (typeof ctx.slots?.inject === "function" && typeof ctx.slots.register === "function") {
      const slots = ctx.slots;
      const ConnectedDock = makeConnectedSwarmDock(helpers);
      track(slots.inject("conversation.input.dock", () => slots.register(
        { name: "conversation.input.dock", id: PLUGIN_ID, order: DOCK_ORDER },
        ConnectedDock
      )));
    }
  } catch {
  }
  try {
    if (typeof ctx.slots?.inject === "function" && typeof ctx.slots.register === "function") {
      const slots = ctx.slots;
      const ConnectedHandoffCard = makeConnectedCommandCard("handoff", helpers);
      const ConnectedSwarmCard = makeConnectedCommandCard("swarm", helpers);
      track(slots.inject("conversation.chat.commandview", () => {
        const dHandoff = slots.register(
          { name: "conversation.chat.commandview", key: "handoff" },
          ConnectedHandoffCard
        );
        const dSwarm = slots.register(
          { name: "conversation.chat.commandview", key: "swarm" },
          ConnectedSwarmCard
        );
        return () => {
          callDisposer(dHandoff);
          callDisposer(dSwarm);
        };
      }));
    }
  } catch {
  }
  try {
    if (typeof ctx.slots?.inject === "function" && typeof ctx.slots.register === "function") {
      const slots = ctx.slots;
      track(slots.inject("conversation.session.panel.activity.icon", () => slots.register(
        { name: "conversation.session.panel.activity.icon", key: PLUGIN_ID },
        () => /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(SwarmHexIcon, { size: 16 })
      )));
    }
  } catch {
  }
  const mountActivity = (activities) => {
    if (disposed || !activities || typeof activities.register !== "function") return;
    const clickHandlers = /* @__PURE__ */ new Map();
    const getClickHandler = (sessionId) => {
      let fn = clickHandlers.get(sessionId);
      if (!fn) {
        fn = () => helpers.openTab(sessionId);
        clickHandlers.set(sessionId, fn);
      }
      return fn;
    };
    track(() => clickHandlers.clear());
    try {
      const off = activities.register({
        id: PLUGIN_ID,
        order: ACTIVITY_ORDER,
        showOnIsland: true,
        title: () => "蜂群协作",
        observe: (sessionId) => {
          let cachedState = void 0;
          let cachedSummary = void 0;
          let cachedItems = EMPTY_ACTIVITIES;
          const onClick = getClickHandler(sessionId);
          return {
            getSnapshot: () => {
              const sessions = helpers.getSessions();
              const nextState = readSwarmProjection(sessions, sessionId);
              const nextSummary = readSwarmSummaryProjection(sessions, sessionId);
              if (nextState !== cachedState || nextSummary !== cachedSummary) {
                cachedState = nextState;
                cachedSummary = nextSummary;
                cachedItems = nextState ? projectSwarmActivityItems(nextState, onClick, nextSummary) : projectSwarmSummaryActivityItems(nextSummary, onClick);
              }
              return cachedItems;
            },
            subscribe: (listener) => {
              let currentSessions = helpers.getSessions();
              let offSessionsList = currentSessions?.list.subscribe(listener);
              const offRegistry = helpers.subscribeSessionsChange(() => {
                const nextSessions = helpers.getSessions();
                if (nextSessions !== currentSessions) {
                  offSessionsList?.();
                  currentSessions = nextSessions;
                  offSessionsList = currentSessions?.list.subscribe(listener);
                }
                listener();
              });
              return () => {
                offRegistry();
                offSessionsList?.();
                offSessionsList = void 0;
              };
            }
          };
        }
      });
      track(off);
    } catch {
    }
  };
  try {
    if (ctx.sessionPanelActivities) {
      mountActivity(ctx.sessionPanelActivities);
    } else if (typeof ctx.inject === "function") {
      const offInject = ctx.inject(["sessionPanelActivities"], (scope) => {
        const svc = scope?.sessionPanelActivities;
        mountActivity(svc);
      });
      track(offInject);
    }
  } catch {
  }
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    const copy = disposers.splice(0, disposers.length);
    for (let i = copy.length - 1; i >= 0; i -= 1) {
      copy[i]();
    }
  };
  try {
    ctx.effect?.(() => dispose, "dsh-swarm: native web surfaces");
  } catch {
  }
  return dispose;
}

// src/client.tsx
var import_jsx_runtime7 = require("react/jsx-runtime");
var RELAY_AGENT_OPTIONS = [
  { id: "dsh", label: "DSH 原生" },
  { id: "claude", label: "Claude Code" },
  { id: "codex", label: "Codex CLI" },
  { id: "gemini", label: "Gemini CLI" },
  { id: "opencode", label: "OpenCode" },
  { id: "wsl:dsh", label: "DSH · WSL2 ext4" },
  { id: "wsl:claude", label: "Claude · WSL2 ext4" },
  { id: "wsl:codex", label: "Codex · WSL2 ext4" },
  { id: "wsl:gemini", label: "Gemini · WSL2 ext4" }
];
var PLUGIN_ID2 = "dsh-swarm";
var TAB_KIND = "dsh-swarm";
var RPC_CHANNEL = "/dsh-swarm";
var PROJECTION_KEY2 = "dshSwarm";
var SUMMARY_PROJECTION_KEY2 = "dshSwarmSummary";
var TELEMETRY_SSE_ROUTE = "/api/dsh-swarm/events";
var SSE_BASE_BACKOFF_MS = 1e3;
var SSE_MAX_BACKOFF_MS = 15e3;
var MSG_COLLAPSE_THRESHOLD = 480;
var MAIN_TAB_ORDER = ["overview", "board", "members", "hive"];
var FILTER_TAB_ORDER = ["all", "milestones", "member"];
function parseTelemetryFrame(raw) {
  if (typeof raw !== "string" || raw.length === 0) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const rec = parsed;
    if (rec.v !== 1 || typeof rec.sessionId !== "string") return null;
    if (!rec.workers || typeof rec.workers !== "object") return null;
    if (!rec.tokenTotals || typeof rec.tokenTotals !== "object") return null;
    return parsed;
  } catch {
    return null;
  }
}
function createTelemetryStore(options) {
  const route = options?.route ?? TELEMETRY_SSE_ROUTE;
  const baseBackoffMs = options?.baseBackoffMs ?? SSE_BASE_BACKOFF_MS;
  const maxBackoffMs = options?.maxBackoffMs ?? SSE_MAX_BACKOFF_MS;
  const channels = /* @__PURE__ */ new Map();
  const getFactory = () => {
    if (options?.eventSourceFactory) return options.eventSourceFactory;
    if (typeof EventSource === "undefined") return null;
    return (url) => new EventSource(url, { withCredentials: true });
  };
  const notify = (ch) => {
    for (const listener of Array.from(ch.listeners)) {
      listener();
    }
  };
  const clearTimer = (ch) => {
    if (ch.reconnectTimer !== null) {
      clearTimeout(ch.reconnectTimer);
      ch.reconnectTimer = null;
    }
  };
  const closeSource = (ch) => {
    if (ch.source) {
      ch.source.onopen = null;
      ch.source.onmessage = null;
      ch.source.onerror = null;
      if (ch.frameHandler) {
        try {
          ch.source.removeEventListener("telemetry", ch.frameHandler);
          ch.source.removeEventListener("snapshot", ch.frameHandler);
        } catch {
        }
      }
      try {
        ch.source.close();
      } catch {
      }
      ch.source = null;
      ch.frameHandler = null;
    }
  };
  const scheduleReconnect = (sessionId, ch) => {
    if (ch.disposed || ch.listeners.size === 0 || ch.reconnectTimer !== null) return;
    const delay = Math.min(maxBackoffMs, baseBackoffMs * Math.pow(2, Math.min(ch.attempt, 6)));
    ch.attempt += 1;
    ch.reconnectTimer = setTimeout(() => {
      ch.reconnectTimer = null;
      if (!ch.disposed && ch.listeners.size > 0) {
        connect(sessionId, ch);
      }
    }, delay);
  };
  const connect = (sessionId, ch) => {
    if (ch.disposed || ch.listeners.size === 0 || ch.source !== null) return;
    const factory = getFactory();
    if (!factory) return;
    clearTimer(ch);
    const url = `${route}?sessionId=${encodeURIComponent(sessionId)}`;
    let es;
    try {
      es = factory(url);
    } catch {
      scheduleReconnect(sessionId, ch);
      return;
    }
    ch.source = es;
    const handleFrameEvent = (ev) => {
      if (ch.disposed || ch.source !== es) return;
      const frame = parseTelemetryFrame(ev.data);
      if (!frame) return;
      ch.attempt = 0;
      ch.snapshot = frame;
      notify(ch);
    };
    ch.frameHandler = handleFrameEvent;
    es.onopen = () => {
      if (ch.disposed || ch.source !== es) return;
      ch.attempt = 0;
    };
    es.onmessage = handleFrameEvent;
    es.addEventListener("telemetry", handleFrameEvent);
    es.addEventListener("snapshot", handleFrameEvent);
    es.onerror = () => {
      if (ch.disposed || ch.source !== es) return;
      closeSource(ch);
      scheduleReconnect(sessionId, ch);
    };
  };
  const subscribe = (sessionId, listener) => {
    if (!sessionId) return () => {
    };
    let ch = channels.get(sessionId);
    if (!ch) {
      ch = {
        listeners: /* @__PURE__ */ new Set(),
        source: null,
        frameHandler: null,
        reconnectTimer: null,
        attempt: 0,
        snapshot: null,
        disposed: false
      };
      channels.set(sessionId, ch);
    }
    ch.listeners.add(listener);
    if (ch.source === null && ch.reconnectTimer === null) {
      connect(sessionId, ch);
    }
    let unsubscribed = false;
    return () => {
      if (unsubscribed) return;
      unsubscribed = true;
      const current = channels.get(sessionId);
      if (!current) return;
      current.listeners.delete(listener);
      if (current.listeners.size === 0) {
        current.disposed = true;
        clearTimer(current);
        closeSource(current);
        channels.delete(sessionId);
      }
    };
  };
  const getSnapshot = (sessionId) => {
    if (!sessionId) return null;
    return channels.get(sessionId)?.snapshot ?? null;
  };
  const dispose = () => {
    for (const ch of channels.values()) {
      ch.disposed = true;
      clearTimer(ch);
      closeSource(ch);
      ch.listeners.clear();
    }
    channels.clear();
  };
  return { subscribe, getSnapshot, dispose };
}
var sharedFallbackTelemetryStore = createTelemetryStore();
var HANDOFF_STATUS_LABEL = {
  idle: "空闲",
  active: "执行中",
  paused: "已暂停",
  done: "已完成",
  cancelled: "已终止"
};
var MODE_LABEL2 = {
  swarm: "Swarm 蜂群",
  boost: "Boost 攻坚",
  teamwork: "Teamwork 团队",
  fast: "Fast 极速"
};
var ROLE_LABEL4 = {
  coordinator: "协调者",
  worker: "执行者",
  verifier: "验证者",
  critic: "攻坚专家"
};
var AUTHOR_ROLE_LABEL = {
  coordinator: "协调者",
  worker: "执行者",
  verifier: "验证者",
  critic: "攻坚专家",
  human: "人工",
  system: "系统"
};
var MEMBER_STATE_LABEL2 = {
  working: "工作中",
  waiting: "休眠等待",
  stopped: "已停驻",
  killed: "已终止"
};
var LIVE_PHASE_LABEL = {
  idle: "空闲",
  thinking: "思考中",
  tool: "执行工具",
  streaming: "流式输出"
};
var TASK_STATUS_LABEL2 = {
  pending: "待办",
  in_progress: "进行中",
  verifying: "验收中",
  done: "已完成",
  blocked: "阻塞"
};
var TAG_LABEL2 = {
  note: "",
  done: "完成",
  checkpoint: "检查点",
  blocked: "阻塞",
  stall: "停滞",
  claim: "认领",
  decision: "决策"
};
var LAUNCHPAD_PRESETS = [
  {
    mode: "swarm",
    title: "Swarm 智能蜂群",
    badge: "推荐",
    desc: "按 1 / 2 / 3+ 规模自适应并行切片与独立只读验收",
    prefix: "/handoff ",
    placeholder: "例如：重构认证中间件并补齐边界单测与文档"
  },
  {
    mode: "teamwork",
    title: "Teamwork 依赖协作",
    badge: "DAG",
    desc: "先规划结构化里程碑 DAG，再按依赖与检查点推进",
    prefix: "/handoff --team ",
    placeholder: "例如：拆解前后端接口、数据库迁移与集成验收里程碑"
  },
  {
    mode: "boost",
    title: "Boost 深度质询",
    badge: "高推理",
    desc: "高推理模型 + 对抗评审专家四步闭环攻坚",
    prefix: "/handoff --boost ",
    placeholder: "例如：定位并发死锁根因并给出可验证修复方案"
  },
  {
    mode: "fast",
    title: "Fast 极速直办",
    badge: "免澄清",
    desc: "跳过澄清提问，直接锁定合理假设快速闭环",
    prefix: "/handoff --fast ",
    placeholder: "例如：给导出接口添加 CSV 选项并跑通现有测试"
  }
];
var EMPTY_TOTALS = {
  input: 0,
  cachedInput: 0,
  output: 0,
  reasoning: 0,
  estimatedCostUsd: 0
};
function depChipClass(status) {
  if (status === "done") return "sw-dep-chip sw-dep-chip-done";
  if (status === "blocked") return "sw-dep-chip sw-dep-chip-blocked";
  return "sw-dep-chip";
}
function tagPillClass(tag) {
  switch (tag) {
    case "done":
      return "sw-pill sw-pill-ok";
    case "checkpoint":
      return "sw-pill sw-pill-accent";
    case "blocked":
      return "sw-pill sw-pill-danger";
    case "stall":
      return "sw-pill sw-pill-warn";
    case "decision":
      return "sw-pill sw-pill-boost";
    case "claim":
      return "sw-pill sw-pill-accent";
    default:
      return "sw-pill";
  }
}
function rolePillClass(role) {
  switch (role) {
    case "coordinator":
      return "sw-pill sw-pill-role-coordinator";
    case "worker":
      return "sw-pill sw-pill-role-worker";
    case "verifier":
      return "sw-pill sw-pill-role-verifier";
    case "critic":
      return "sw-pill sw-pill-role-critic";
    case "human":
      return "sw-pill sw-pill-role-human";
    default:
      return "sw-pill sw-pill-role-system";
  }
}
function statusDotClass(status) {
  switch (status) {
    case "active":
      return "sw-ag-live-dot sw-ag-live-dot-ok";
    case "paused":
      return "sw-ag-live-dot sw-ag-live-dot-warn";
    case "cancelled":
      return "sw-ag-live-dot sw-ag-live-dot-bad";
    case "done":
      return "sw-ag-live-dot sw-ag-live-dot-done";
    default:
      return "sw-ag-live-dot";
  }
}
function mapMemberToBeeState(member, isLiveActive = false) {
  if (!member) return "waiting";
  if (member.state === "killed") return "killed";
  if (isLiveActive || member.state === "working") return "working";
  if (member.landed) return "landed";
  if (member.state === "stopped") return "paused";
  return "waiting";
}
function formatTime2(ts) {
  if (!Number.isFinite(ts) || ts <= 0) return "";
  return new Date(ts).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}
function formatTokens2(count) {
  if (!Number.isFinite(count) || count <= 0) return "0";
  if (count >= 1e6) return `${(count / 1e6).toFixed(1)}M`;
  if (count >= 1e3) return `${(count / 1e3).toFixed(1)}k`;
  return String(Math.round(count));
}
function formatRatioPct(ratio) {
  if (!Number.isFinite(ratio) || ratio <= 0) return "0%";
  const clamped = Math.min(1, Math.max(0, ratio));
  return `${Math.round(clamped * 100)}%`;
}
function formatUsd2(amount) {
  if (!Number.isFinite(amount) || amount <= 0) return "$0";
  if (amount < 0.01) return `$${amount.toFixed(4)}`;
  return `$${amount.toFixed(2)}`;
}
function formatElapsed(startedAt, nowMs) {
  if (!startedAt || !Number.isFinite(startedAt) || startedAt <= 0) return "";
  const sec = Math.max(0, Math.floor((nowMs - startedAt) / 1e3));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${min}m${rem < 10 ? "0" : ""}${rem}s`;
}
function formatDurationMs(startedAt, finishedAt) {
  if (!finishedAt || finishedAt < startedAt) return "";
  const ms = finishedAt - startedAt;
  if (ms < 1e3) return `${Math.round(ms)}ms`;
  return `${(ms / 1e3).toFixed(1)}s`;
}
function shortenPath4(p) {
  const normalized = p.replace(/\\/g, "/");
  const parts = normalized.split("/").filter(Boolean);
  if (parts.length <= 3) return p;
  return `…/${parts.slice(-3).join("/")}`;
}
function summarizeLine(raw, maxLen = 78) {
  const compact = raw.replace(/\r?\n+/g, " ").replace(/^\s*(?:@[a-z0-9][a-z0-9_-]{0,23}[\s,;:]*)+\[(?:done|checkpoint|blocked|stall|claim|decision)\]\s*/i, "").replace(/^\s*\[(?:done|checkpoint|blocked|stall|claim|decision)\]\s*/i, "").replace(/\s{2,}/g, " ").trim();
  if (compact.length <= maxLen) return compact;
  return `${compact.slice(0, maxLen - 1)}…`;
}
function sanitizeFilename(raw) {
  const cleaned = raw.trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, "-").replace(/\s+/g, "-");
  return (cleaned || "dsh-swarm-report").slice(0, 48);
}
function isEditableElement(target) {
  if (!target || typeof target !== "object") return false;
  const el = target;
  const tag = typeof el.tagName === "string" ? el.tagName.toUpperCase() : "";
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return el.isContentEditable === true;
}
function findHostComposerTextarea() {
  if (typeof document === "undefined") return null;
  const nodes = document.querySelectorAll("textarea");
  for (const node of nodes) {
    if (node.closest(".sw-panel") || node.closest(".sw-modal-root") || node.closest(".sw-scope")) continue;
    if (node.disabled || node.readOnly) continue;
    return node;
  }
  return null;
}
function focusHostComposer() {
  findHostComposerTextarea()?.focus();
}
function prefillHostComposer(text) {
  const target = findHostComposerTextarea();
  if (!target) return false;
  try {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    if (setter) setter.call(target, text);
    else target.value = text;
    target.dispatchEvent(new Event("input", { bubbles: true }));
    target.focus();
    target.setSelectionRange(text.length, text.length);
    return true;
  } catch {
    return false;
  }
}
async function copyTextToClipboard(text) {
  if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
    }
  }
  if (typeof document !== "undefined" && typeof document.execCommand === "function") {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "true");
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
  return false;
}
function downloadMarkdownFile(filename, markdown) {
  if (typeof document === "undefined" || typeof Blob === "undefined") return false;
  if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return false;
  try {
    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.rel = "noopener";
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1e3);
    return true;
  } catch {
    return false;
  }
}
function resolveLatestLandEntry(member, state) {
  if (!member.landed) return null;
  if (member.landHistory && member.landHistory.length > 0) {
    for (let i = member.landHistory.length - 1; i >= 0; i -= 1) {
      const item = member.landHistory[i];
      if (!item.rolledBack) return item;
    }
  }
  if (state.landHistory && state.landHistory.length > 0) {
    for (let i = state.landHistory.length - 1; i >= 0; i -= 1) {
      const item = state.landHistory[i];
      if (item.member === member.name && !item.rolledBack) return item;
    }
  }
  if (member.lastLandId) {
    return {
      landId: member.lastLandId,
      member: member.name,
      landedAt: member.updatedAt,
      files: []
    };
  }
  return null;
}
function budgetToneClass(budgetDisplayPct) {
  if (budgetDisplayPct >= 100) return "sw-budget-crit";
  if (budgetDisplayPct >= 80) return "sw-budget-warn";
  return "sw-budget-ok";
}
function SwarmIcon({ size = 16, className }) {
  return /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(
    "svg",
    {
      width: size,
      height: size,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      strokeLinecap: "round",
      strokeLinejoin: "round",
      className,
      "aria-hidden": "true",
      children: [
        /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("polygon", { points: "12 2 16 4.3 16 8.9 12 11.2 8 8.9 8 4.3 12 2" }),
        /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("polygon", { points: "6.5 11.8 10.5 14.1 10.5 18.7 6.5 21 2.5 18.7 2.5 14.1 6.5 11.8" }),
        /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("polygon", { points: "17.5 11.8 21.5 14.1 21.5 18.7 17.5 21 13.5 18.7 13.5 14.1 17.5 11.8" })
      ]
    }
  );
}
function ChevronIcon({ open }) {
  return /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", children: open ? /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("polyline", { points: "6 9 12 15 18 9" }) : /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("polyline", { points: "9 18 15 12 9 6" }) });
}
function RefreshIcon() {
  return /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", children: [
    /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("path", { d: "M21 12a9 9 0 1 1-2.64-6.36" }),
    /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("polyline", { points: "21 3 21 9 15 9" })
  ] });
}
function SendIcon() {
  return /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", children: [
    /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("line", { x1: "22", y1: "2", x2: "11", y2: "13" }),
    /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("polygon", { points: "22 2 15 22 11 13 2 9 22 2" })
  ] });
}
function DownloadIcon() {
  return /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", children: [
    /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("path", { d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" }),
    /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("polyline", { points: "7 10 12 15 17 10" }),
    /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("line", { x1: "12", y1: "15", x2: "12", y2: "3" })
  ] });
}
function ActivityPulseIcon() {
  return /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", children: /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("polyline", { points: "22 12 18 12 15 21 9 3 6 12 2 12" }) });
}
function SearchIcon() {
  return /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", children: [
    /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("circle", { cx: "11", cy: "11", r: "7" }),
    /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("line", { x1: "20", y1: "20", x2: "16.2", y2: "16.2" })
  ] });
}
function ProgressRing({
  done,
  inProgress,
  blocked,
  total
}) {
  const r = 7;
  const c = 2 * Math.PI * r;
  if (total <= 0) {
    return /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("svg", { className: "sw-progress-ring", width: 18, height: 18, viewBox: "0 0 18 18", "aria-hidden": "true", children: /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("circle", { cx: 9, cy: 9, r, fill: "none", stroke: "var(--sw-line)", strokeWidth: 2.2 }) });
  }
  const doneLen = done / total * c;
  const activeLen = inProgress / total * c;
  const blockedLen = blocked / total * c;
  return /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("svg", { className: "sw-progress-ring", width: 18, height: 18, viewBox: "0 0 18 18", "aria-hidden": "true", children: [
    /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("circle", { cx: 9, cy: 9, r, fill: "none", stroke: "var(--sw-line)", strokeWidth: 2.2 }),
    doneLen > 0 && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
      "circle",
      {
        cx: 9,
        cy: 9,
        r,
        fill: "none",
        stroke: "var(--sw-ag-ok)",
        strokeWidth: 2.2,
        strokeDasharray: `${doneLen} ${c}`,
        strokeDashoffset: 0,
        transform: "rotate(-90 9 9)"
      }
    ),
    activeLen > 0 && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
      "circle",
      {
        cx: 9,
        cy: 9,
        r,
        fill: "none",
        stroke: "var(--sw-ag-info)",
        strokeWidth: 2.2,
        strokeDasharray: `${activeLen} ${c}`,
        strokeDashoffset: -doneLen,
        transform: "rotate(-90 9 9)"
      }
    ),
    blockedLen > 0 && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
      "circle",
      {
        cx: 9,
        cy: 9,
        r,
        fill: "none",
        stroke: "var(--sw-ag-warn)",
        strokeWidth: 2.2,
        strokeDasharray: `${blockedLen} ${c}`,
        strokeDashoffset: -(doneLen + activeLen),
        transform: "rotate(-90 9 9)"
      }
    )
  ] });
}
function TaskStateGlyph({ status }) {
  if (status === "done") {
    return /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("svg", { className: "sw-ti sw-ti-done", width: 14, height: 14, viewBox: "0 0 16 16", "aria-hidden": "true", children: [
      /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("circle", { cx: 8, cy: 8, r: 6.5, fill: "var(--sw-ag-ok)" }),
      /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("polyline", { points: "4.8 8.2 7.1 10.5 11.4 5.8", fill: "none", stroke: "#ffffff", strokeWidth: 1.7, strokeLinecap: "round", strokeLinejoin: "round" })
    ] });
  }
  if (status === "in_progress") {
    return /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("svg", { className: "sw-ti sw-ti-running", width: 14, height: 14, viewBox: "0 0 16 16", "aria-hidden": "true", children: [
      /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("circle", { cx: 8, cy: 8, r: 6, fill: "none", stroke: "var(--sw-line)", strokeWidth: 1.7 }),
      /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("path", { d: "M8 2a6 6 0 0 1 6 6", fill: "none", stroke: "var(--sw-ag-info)", strokeWidth: 1.8, strokeLinecap: "round" })
    ] });
  }
  if (status === "verifying") {
    return /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("svg", { className: "sw-ti sw-ti-verifying", width: 14, height: 14, viewBox: "0 0 16 16", "aria-hidden": "true", children: [
      /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("circle", { cx: 8, cy: 8, r: 6, fill: "var(--sw-boost-soft)", stroke: "var(--sw-boost)", strokeWidth: 1.6 }),
      /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("circle", { cx: 8, cy: 8, r: 2, fill: "var(--sw-boost)" })
    ] });
  }
  if (status === "blocked") {
    return /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("svg", { className: "sw-ti sw-ti-blocked", width: 14, height: 14, viewBox: "0 0 16 16", "aria-hidden": "true", children: [
      /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("circle", { cx: 8, cy: 8, r: 6.2, fill: "var(--sw-warn-soft)", stroke: "var(--sw-ag-warn)", strokeWidth: 1.6 }),
      /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("line", { x1: 8, y1: 4.6, x2: 8, y2: 8.7, stroke: "var(--sw-ag-warn)", strokeWidth: 1.6, strokeLinecap: "round" }),
      /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("circle", { cx: 8, cy: 11.3, r: 0.95, fill: "var(--sw-ag-warn)" })
    ] });
  }
  return /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("svg", { className: "sw-ti sw-ti-pending", width: 14, height: 14, viewBox: "0 0 16 16", "aria-hidden": "true", children: /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("circle", { cx: 8, cy: 8, r: 5.8, fill: "none", stroke: "var(--sw-fg-faint)", strokeWidth: 1.4, strokeDasharray: "2.6 2.2" }) });
}
function OnboardHiveIllustration() {
  return /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-onboard-stage", "aria-hidden": "true", children: [
    /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("svg", { className: "sw-onboard-arcs", viewBox: "0 0 260 96", fill: "none", children: [
      /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("path", { d: "M74 48 C118 22, 146 18, 190 22", stroke: "var(--sw-queen-crown)", strokeWidth: 1.5, strokeDasharray: "4 4", opacity: 0.85 }),
      /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("path", { d: "M74 48 C122 48, 144 48, 190 48", stroke: "var(--sw-queen-crown)", strokeWidth: 1.5, strokeDasharray: "4 4", opacity: 0.75 }),
      /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("path", { d: "M74 48 C118 74, 146 78, 190 74", stroke: "var(--sw-queen-crown)", strokeWidth: 1.5, strokeDasharray: "4 4", opacity: 0.85 })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("div", { className: "sw-onboard-queen sw-bee-tile sw-bee-tile-md sw-bee-tile-queen", children: /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(PixelBee, { name: "coordinator", isQueen: true, state: "working", scale: 2 }) }),
    /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-onboard-workers", children: [
      /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("div", { className: "sw-onboard-worker sw-bee-tile sw-bee-tile-sm", style: getBeeTileStyle("worker-api", false), children: /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(PixelBee, { name: "worker-api", state: "working", scale: 1, bobbing: true }) }),
      /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("div", { className: "sw-onboard-worker sw-onboard-worker-mid sw-bee-tile sw-bee-tile-sm", style: getBeeTileStyle("worker-ui", false), children: /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(PixelBee, { name: "worker-ui", state: "waiting", scale: 1, bobbing: true }) }),
      /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("div", { className: "sw-onboard-worker sw-bee-tile sw-bee-tile-sm", style: getBeeTileStyle("verifier", false), children: /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(PixelBee, { name: "verifier", state: "working", scale: 1, bobbing: true }) })
    ] })
  ] });
}
var FILE_LINE_RE = /^(?:[A-Za-z]:[\\/])?[A-Za-z0-9_.\-/\\]+\.(?:ts|tsx|js|jsx|mjs|cjs|json|css|scss|md|yml|yaml|sh|ps1|py|rs|go|java|sql|html|svg):\d+(?:-\d+)?$/i;
var INLINE_TOKEN_RE = /`([^`\r\n]{1,160})`|\[(LLMnotBook|notebook|记忆)(?::([^\]\r\n]{1,80}))?\]|(?:(?<![A-Za-z0-9._-])@([a-z0-9][a-z0-9_-]{0,23})(?![A-Za-z0-9_-]|\.[A-Za-z]))|(?<![A-Za-z0-9])#(\d{1,6})(?![A-Za-z0-9])/gi;
function renderRichMessage(text, onJumpSeq) {
  const nodes = [];
  let lastIndex = 0;
  INLINE_TOKEN_RE.lastIndex = 0;
  let match;
  let keyIdx = 0;
  while ((match = INLINE_TOKEN_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    if (match[1] !== void 0) {
      const code = match[1];
      const isFileRef = FILE_LINE_RE.test(code.trim());
      nodes.push(
        /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
          "code",
          {
            className: isFileRef ? "sw-code-ref sw-file-ref" : "sw-code-ref",
            title: isFileRef ? `代码位置引用：${code}` : void 0,
            children: code
          },
          `c-${keyIdx++}`
        )
      );
    } else if (match[2] !== void 0) {
      const label = match[3] ? `${match[2]}: ${match[3]}` : match[2];
      nodes.push(
        /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-nb-cite", title: `LLMnotBook 记忆引用：${label}`, children: label }, `nb-${keyIdx++}`)
      );
    } else if (match[4] !== void 0) {
      nodes.push(
        /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { className: "sw-mention", children: [
          "@",
          match[4]
        ] }, `m-${keyIdx++}`)
      );
    } else if (match[5] !== void 0) {
      const seqNum = Number.parseInt(match[5], 10);
      nodes.push(
        /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(
          "button",
          {
            type: "button",
            className: "sw-seq-ref",
            title: `跳转到消息 #${seqNum}`,
            onClick: () => onJumpSeq(seqNum),
            children: [
              "#",
              seqNum
            ]
          },
          `s-${keyIdx++}`
        )
      );
    }
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}
function readProjection(sessions, sessionId, key) {
  if (!sessions || !sessionId) return null;
  const val = sessions.list.getSnapshot().projectionsBySession?.[sessionId]?.values?.[key];
  return val && typeof val === "object" ? val : null;
}
function useSessionProjection(bridges, sessionId, key) {
  const subscribe = (0, import_react7.useMemo)(() => {
    return (onChange) => {
      let currentSessions;
      let offList;
      const syncListSubscription = () => {
        const nextSessions = bridges.getSessions();
        if (nextSessions === currentSessions) return;
        if (offList) {
          offList();
          offList = void 0;
        }
        currentSessions = nextSessions;
        if (currentSessions) {
          offList = currentSessions.list.subscribe(onChange);
        }
      };
      syncListSubscription();
      const offSessionsChange = bridges.subscribeSessionsChange(() => {
        syncListSubscription();
        onChange();
      });
      return () => {
        offSessionsChange();
        if (offList) offList();
      };
    };
  }, [bridges]);
  const getSnapshot = (0, import_react7.useMemo)(() => {
    return () => readProjection(bridges.getSessions(), sessionId, key);
  }, [bridges, sessionId, key]);
  return (0, import_react7.useSyncExternalStore)(subscribe, getSnapshot, getSnapshot);
}
function resolveApprovalExpiresAtMs(attention) {
  if (typeof attention.expiresAtMs === "number" && Number.isFinite(attention.expiresAtMs) && attention.expiresAtMs > 0) {
    return attention.expiresAtMs;
  }
  if (typeof attention.expiresAt === "string" && attention.expiresAt.length > 0) {
    const parsed = Date.parse(attention.expiresAt);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}
function useLiveTelemetry(bridges, sessionId, enabled = true) {
  const subscribeFn = bridges.subscribeTelemetry ?? sharedFallbackTelemetryStore.subscribe;
  const snapshotFn = bridges.getTelemetrySnapshot ?? sharedFallbackTelemetryStore.getSnapshot;
  const subscribe = (0, import_react7.useMemo)(() => {
    if (!sessionId || !enabled) return () => () => {
    };
    return (listener) => subscribeFn(sessionId, listener);
  }, [subscribeFn, sessionId, enabled]);
  const getSnapshot = (0, import_react7.useMemo)(() => {
    if (!sessionId) return () => null;
    return () => snapshotFn(sessionId);
  }, [snapshotFn, sessionId]);
  return (0, import_react7.useSyncExternalStore)(subscribe, getSnapshot, getSnapshot);
}
function useNowTick(active, intervalMs = 1e3) {
  const [nowMs, setNowMs] = (0, import_react7.useState)(() => Date.now());
  (0, import_react7.useEffect)(() => {
    if (!active || typeof window === "undefined") return void 0;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [active, intervalMs]);
  return nowMs;
}
function ShadowVerifyStrip({ status }) {
  const [tailOpen, setTailOpen] = (0, import_react7.useState)(status.phase === "failed");
  (0, import_react7.useEffect)(() => {
    if (status.phase === "failed") setTailOpen(true);
  }, [status.phase]);
  const isRunning = status.phase === "applying" || status.phase === "verifying";
  const label = status.phase === "applying" ? `正在同步影子集成树（@${status.member}）` : status.phase === "verifying" ? `影子集成验证中（@${status.member}）` : status.phase === "passed" ? `影子验证通过，已合入 @${status.member}` : `影子验证未通过（@${status.member} · 主树完好）`;
  const barClass = isRunning ? "sw-verify-strip sw-verify-strip-running sw-verify-bar-active" : status.phase === "passed" ? "sw-verify-strip sw-verify-strip-ok" : "sw-verify-strip sw-verify-strip-failed";
  return /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: barClass, role: status.phase === "failed" ? "alert" : "status", children: [
    /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-verify-head", children: [
      /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-verify-label", children: label }),
      status.command && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("code", { className: "sw-code-ref", children: status.command }),
      status.tailLines && status.tailLines.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
        "button",
        {
          type: "button",
          className: "sw-verify-toggle",
          "aria-expanded": tailOpen,
          onClick: () => setTailOpen((v) => !v),
          children: tailOpen ? "收起日志" : "查看日志"
        }
      )
    ] }),
    status.summary && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("div", { className: "sw-verify-summary", children: status.summary }),
    tailOpen && status.tailLines && status.tailLines.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("pre", { className: "sw-verify-tail", children: status.tailLines.join("\n") })
  ] });
}
function AttentionBanner({
  attention,
  nowMs,
  busy,
  onFocusQuestion,
  onResolveApproval
}) {
  const expiresAtMs = attention.kind === "approval" ? resolveApprovalExpiresAtMs(attention) : null;
  const remainingSec = expiresAtMs !== null ? Math.max(0, Math.ceil((expiresAtMs - nowMs) / 1e3)) : null;
  return /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-attention-banner", role: "alert", children: [
    /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-dot sw-dot-attention", "aria-hidden": "true" }),
    /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-attention-copy", children: [
      /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("strong", { children: [
        attention.kind === "approval" ? "成员请求操作审批" : "需求待确认（主对话）",
        attention.member ? ` · @${attention.member}` : ""
      ] }),
      attention.summary && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-attention-summary", children: attention.summary })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("div", { className: "sw-attention-actions", children: attention.kind === "question" ? /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("button", { type: "button", className: "sw-btn-outline", onClick: onFocusQuestion, children: "定位到提问" }) : /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(import_jsx_runtime7.Fragment, { children: [
      remainingSec !== null && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { className: "sw-pill sw-pill-attention", children: [
        remainingSec,
        "s 后自动拒绝"
      ] }),
      attention.id && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(import_jsx_runtime7.Fragment, { children: [
        /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
          "button",
          {
            type: "button",
            className: "sw-btn-primary",
            disabled: busy,
            onClick: () => onResolveApproval(attention.id, "allow"),
            children: "允许一次"
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
          "button",
          {
            type: "button",
            className: "sw-btn-danger",
            disabled: busy,
            onClick: () => onResolveApproval(attention.id, "deny"),
            children: "拒绝"
          }
        )
      ] })
    ] }) })
  ] });
}
function OverflowMenu({
  ariaLabel,
  open,
  onOpenChange,
  items,
  end = false,
  align = "right",
  up = false
}) {
  const menuId = (0, import_react7.useId)();
  const wrapRef = (0, import_react7.useRef)(null);
  const triggerRef = (0, import_react7.useRef)(null);
  const menuRef = (0, import_react7.useRef)(null);
  (0, import_react7.useEffect)(() => {
    if (!open || typeof document === "undefined") return void 0;
    const firstItem = menuRef.current?.querySelector('[role="menuitem"]:not(:disabled)');
    firstItem?.focus();
    const handleOutside = (ev) => {
      const target = ev.target;
      if (target && wrapRef.current?.contains(target)) return;
      onOpenChange(false);
    };
    document.addEventListener("pointerdown", handleOutside, true);
    document.addEventListener("mousedown", handleOutside, true);
    return () => {
      document.removeEventListener("pointerdown", handleOutside, true);
      document.removeEventListener("mousedown", handleOutside, true);
    };
  }, [open, onOpenChange]);
  if (items.length === 0) return null;
  const handleMenuKeyDown = (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onOpenChange(false);
      triggerRef.current?.focus();
      return;
    }
    if (e.key === "Tab") {
      onOpenChange(false);
      return;
    }
    const buttons = Array.from(
      menuRef.current?.querySelectorAll('[role="menuitem"]:not(:disabled)') ?? []
    );
    if (buttons.length === 0) return;
    const activeIdx = buttons.indexOf(document.activeElement);
    let nextIdx = -1;
    if (e.key === "ArrowDown") nextIdx = activeIdx >= 0 ? (activeIdx + 1) % buttons.length : 0;
    else if (e.key === "ArrowUp") nextIdx = activeIdx >= 0 ? (activeIdx - 1 + buttons.length) % buttons.length : buttons.length - 1;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = buttons.length - 1;
    if (nextIdx >= 0) {
      e.preventDefault();
      buttons[nextIdx].focus();
    }
  };
  const popoverClasses = [
    "sw-menu-popover",
    align === "left" ? "sw-menu-popover-left" : "",
    up ? "sw-menu-popover-up" : ""
  ].filter(Boolean).join(" ");
  return /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { ref: wrapRef, className: end ? "sw-menu-wrap sw-menu-wrap-end" : "sw-menu-wrap", children: [
    /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
      "button",
      {
        ref: triggerRef,
        type: "button",
        className: "sw-menu-trigger",
        "aria-haspopup": "menu",
        "aria-expanded": open,
        "aria-controls": menuId,
        "aria-label": ariaLabel,
        title: ariaLabel,
        onClick: () => onOpenChange(!open),
        onKeyDown: (e) => {
          if (e.key === "Escape" && open) {
            e.preventDefault();
            e.stopPropagation();
            onOpenChange(false);
          } else if (e.key === "ArrowDown" && !open) {
            e.preventDefault();
            onOpenChange(true);
          }
        },
        children: "···"
      }
    ),
    /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
      "div",
      {
        ref: menuRef,
        id: menuId,
        role: "menu",
        "aria-label": ariaLabel,
        hidden: !open,
        className: popoverClasses,
        onKeyDown: handleMenuKeyDown,
        children: items.map((item) => {
          const itemClass = item.variant === "danger" ? "sw-menu-item sw-menu-item-danger" : item.variant === "boost" ? "sw-menu-item sw-menu-item-boost" : item.variant === "unland" ? "sw-menu-item sw-menu-item-unland" : "sw-menu-item";
          return /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(import_react7.Fragment, { children: [
            item.separatorBefore && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("div", { role: "separator", className: "sw-menu-sep" }),
            /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
              "button",
              {
                type: "button",
                role: "menuitem",
                tabIndex: open ? 0 : -1,
                disabled: item.disabled,
                className: itemClass,
                onClick: () => {
                  onOpenChange(false);
                  item.onSelect();
                },
                children: item.label
              }
            )
          ] }, item.id);
        })
      }
    )
  ] });
}
function SwarmPanel({
  sessionId,
  bridges,
  defaultTab = "overview"
}) {
  const projected = useSessionProjection(bridges, sessionId, PROJECTION_KEY2);
  const summaryProjected = useSessionProjection(bridges, sessionId, SUMMARY_PROJECTION_KEY2);
  const [fallbackState, setFallbackState] = (0, import_react7.useState)(null);
  const effectiveStatus = projected?.status ?? fallbackState?.status ?? summaryProjected?.status;
  const telemetryEnabled = Boolean(sessionId);
  const telemetry = useLiveTelemetry(bridges, sessionId, telemetryEnabled);
  const [resolvedQuestionId, setResolvedQuestionId] = (0, import_react7.useState)(null);
  const rawPendingQuestion = telemetry?.pendingQuestion ?? null;
  const pendingQuestion = rawPendingQuestion && rawPendingQuestion.id !== resolvedQuestionId ? rawPendingQuestion : null;
  const [mainTab, setMainTab] = (0, import_react7.useState)(defaultTab);
  const [olderPosts, setOlderPosts] = (0, import_react7.useState)([]);
  const [hasMoreOlder, setHasMoreOlder] = (0, import_react7.useState)(false);
  const [planOpen, setPlanOpen] = (0, import_react7.useState)(true);
  const [filterTab, setFilterTab] = (0, import_react7.useState)("all");
  const [memberFilter, setMemberFilter] = (0, import_react7.useState)("");
  const [boardQuery, setBoardQuery] = (0, import_react7.useState)("");
  const [memberQuery, setMemberQuery] = (0, import_react7.useState)("");
  const [showRetired, setShowRetired] = (0, import_react7.useState)(false);
  const [expandedMsgs, setExpandedMsgs] = (0, import_react7.useState)(() => /* @__PURE__ */ new Set());
  const [highlightSeq, setHighlightSeq] = (0, import_react7.useState)(null);
  const [landTarget, setLandTarget] = (0, import_react7.useState)(null);
  const [draft, setDraft] = (0, import_react7.useState)("");
  const [busyKey, setBusyKey] = (0, import_react7.useState)(null);
  const [error, setError] = (0, import_react7.useState)("");
  const [notice, setNotice] = (0, import_react7.useState)("");
  const [openMenuKey, setOpenMenuKey] = (0, import_react7.useState)(null);
  const [envDrawerOpen, setEnvDrawerOpen] = (0, import_react7.useState)(false);
  const [envDrawerTab, setEnvDrawerTab] = (0, import_react7.useState)("routing");
  const [activeChannel, setActiveChannel] = (0, import_react7.useState)("");
  const [telemetryDetailsOpen, setTelemetryDetailsOpen] = (0, import_react7.useState)(() => {
    const initialBudget = telemetry?.budgetPct ?? projected?.metrics.budgetPct ?? summaryProjected?.budgetPct ?? 0;
    return Math.round(initialBudget * 100) >= 80;
  });
  const [launchMode, setLaunchMode] = (0, import_react7.useState)("swarm");
  const [launchGoal, setLaunchGoal] = (0, import_react7.useState)("");
  const [confirmCancelOpen, setConfirmCancelOpen] = (0, import_react7.useState)(false);
  const [confirmKillMember, setConfirmKillMember] = (0, import_react7.useState)(null);
  const [openActivityMembers, setOpenActivityMembers] = (0, import_react7.useState)(() => /* @__PURE__ */ new Set());
  const [steerMember, setSteerMember] = (0, import_react7.useState)(null);
  const [steerDraft, setSteerDraft] = (0, import_react7.useState)("");
  const [rejectMember, setRejectMember] = (0, import_react7.useState)(null);
  const [rejectReason, setRejectReason] = (0, import_react7.useState)("");
  const [rejectForceBoost, setRejectForceBoost] = (0, import_react7.useState)(false);
  const [switchModelMember, setSwitchModelMember] = (0, import_react7.useState)(null);
  const [switchModelInput, setSwitchModelInput] = (0, import_react7.useState)("");
  const [switchProviderInput, setSwitchProviderInput] = (0, import_react7.useState)("");
  const [relayMember, setRelayMember] = (0, import_react7.useState)(null);
  const [relayTargetAgent, setRelayTargetAgent] = (0, import_react7.useState)("claude");
  const [relayNote, setRelayNote] = (0, import_react7.useState)("");
  const mountedRef = (0, import_react7.useRef)(true);
  const draftRef = (0, import_react7.useRef)(null);
  const launchGoalRef = (0, import_react7.useRef)(null);
  const msgRefs = (0, import_react7.useRef)(/* @__PURE__ */ new Map());
  const activeControllersRef = (0, import_react7.useRef)(/* @__PURE__ */ new Set());
  const jumpTimersRef = (0, import_react7.useRef)([]);
  const clearJumpTimers = () => {
    if (typeof window === "undefined") return;
    for (const id of jumpTimersRef.current) window.clearTimeout(id);
    jumpTimersRef.current = [];
  };
  const state = projected ?? fallbackState;
  const awaitingHuman = telemetry?.awaitingHuman ?? summaryProjected?.awaitingHuman ?? state?.awaitingHuman ?? null;
  const approvalExpiresAtMs = awaitingHuman?.kind === "approval" ? resolveApprovalExpiresAtMs(awaitingHuman) : null;
  const hasLiveClock = Boolean(
    approvalExpiresAtMs !== null || state?.members.some((m) => m.state === "working") || telemetry && Object.values(telemetry.workers).some((w) => w.currentTool !== null || w.phase === "thinking" || w.phase === "streaming")
  );
  const nowMs = useNowTick(hasLiveClock, 1e3);
  (0, import_react7.useEffect)(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearJumpTimers();
      for (const ac of activeControllersRef.current) ac.abort();
      activeControllersRef.current.clear();
    };
  }, []);
  const handoffId = state?.handoffId ?? "";
  (0, import_react7.useEffect)(() => {
    setFallbackState(null);
    setDraft("");
    setOlderPosts([]);
    setHasMoreOlder(false);
    setFilterTab("all");
    setMemberFilter("");
    setBoardQuery("");
    setMemberQuery("");
    setShowRetired(false);
    setExpandedMsgs(/* @__PURE__ */ new Set());
    setHighlightSeq(null);
    setLandTarget(null);
    setConfirmCancelOpen(false);
    setConfirmKillMember(null);
    setOpenActivityMembers(/* @__PURE__ */ new Set());
    setOpenMenuKey(null);
    setActiveChannel("");
    setEnvDrawerOpen(false);
    setSteerMember(null);
    setSteerDraft("");
    setRejectMember(null);
    setRejectReason("");
    setRejectForceBoost(false);
    setSwitchModelMember(null);
    setSwitchModelInput("");
    setSwitchProviderInput("");
    setRelayMember(null);
    setRelayNote("");
    setResolvedQuestionId(null);
    setError("");
    setNotice("");
  }, [sessionId]);
  (0, import_react7.useEffect)(() => {
    setOlderPosts([]);
    setHasMoreOlder(false);
    setFilterTab("all");
    setMemberFilter("");
    setBoardQuery("");
    setMemberQuery("");
    setShowRetired(false);
    setExpandedMsgs(/* @__PURE__ */ new Set());
    setHighlightSeq(null);
    setLandTarget(null);
    setConfirmCancelOpen(false);
    setConfirmKillMember(null);
    setOpenActivityMembers(/* @__PURE__ */ new Set());
    setOpenMenuKey(null);
    setActiveChannel("");
    setSteerMember(null);
    setSteerDraft("");
    setRejectMember(null);
    setRejectReason("");
    setRejectForceBoost(false);
    setSwitchModelMember(null);
    setSwitchModelInput("");
    setSwitchProviderInput("");
    setRelayMember(null);
    setRelayNote("");
    setError("");
    setNotice("");
  }, [handoffId]);
  (0, import_react7.useEffect)(() => {
    setOpenMenuKey(null);
  }, [mainTab]);
  (0, import_react7.useEffect)(() => {
    if (state && state.truncatedBeforeSeq > 0 && olderPosts.length === 0) {
      setHasMoreOlder(true);
    }
  }, [state?.truncatedBeforeSeq, olderPosts.length]);
  const handlePanelKeyDown = (e) => {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.nativeEvent.isComposing) return;
    if (isEditableElement(e.target)) return;
    const idx = e.key === "1" ? 0 : e.key === "2" ? 1 : e.key === "3" ? 2 : e.key === "4" ? 3 : -1;
    if (idx >= 0) {
      e.preventDefault();
      setMainTab(MAIN_TAB_ORDER[idx]);
    }
  };
  const callRpc = (0, import_react7.useCallback)(async (key, method, params, onSuccess) => {
    const ac = new AbortController();
    let timedOut = false;
    const timeoutId = typeof window !== "undefined" ? window.setTimeout(() => {
      timedOut = true;
      ac.abort();
    }, 15e3) : void 0;
    activeControllersRef.current.add(ac);
    setBusyKey(key);
    setError("");
    setNotice("");
    try {
      const reply = await bridges.request(method, params, ac.signal);
      if (!mountedRef.current || ac.signal.aborted) return;
      onSuccess(reply);
    } catch (err) {
      if (!mountedRef.current) return;
      if (timedOut) {
        setError("请求超时，请检查连接后重试。");
      } else if (!ac.signal.aborted) {
        setError(err instanceof Error ? err.message : "操作失败，请重试。");
      }
    } finally {
      if (timeoutId !== void 0 && typeof window !== "undefined") window.clearTimeout(timeoutId);
      activeControllersRef.current.delete(ac);
      if (mountedRef.current) setBusyKey(null);
    }
  }, [bridges]);
  const landDiffRequest = (0, import_react7.useMemo)(() => {
    return (async (method, params, signal) => {
      return await bridges.request(method, params, signal);
    });
  }, [bridges]);
  const envDrawerRequest = (0, import_react7.useMemo)(() => {
    return (async (method, params, signal) => {
      return await bridges.request(method, params, signal);
    });
  }, [bridges]);
  const refreshState = () => {
    void callRpc("refresh", "getState", { sessionId }, (reply) => {
      setFallbackState(reply.state);
    });
  };
  const silentRefreshFallback = () => {
    if (projected !== null) return;
    const ac = new AbortController();
    activeControllersRef.current.add(ac);
    void bridges.request("getState", { sessionId }, ac.signal).then((reply) => {
      if (mountedRef.current && !ac.signal.aborted) setFallbackState(reply.state);
    }).catch(() => {
    }).finally(() => {
      activeControllersRef.current.delete(ac);
    });
  };
  (0, import_react7.useEffect)(() => {
    if (projected === null) {
      const ac = new AbortController();
      void bridges.request("getState", { sessionId }, ac.signal).then((reply) => {
        if (mountedRef.current) setFallbackState(reply.state);
      }).catch(() => {
      });
      return () => ac.abort();
    }
    return void 0;
  }, [bridges, sessionId, projected === null]);
  const taskStatusById = (0, import_react7.useMemo)(() => {
    const map = /* @__PURE__ */ new Map();
    if (!state) return map;
    for (const t of state.plan) map.set(t.id, t.status);
    return map;
  }, [state]);
  const memberByName = (0, import_react7.useMemo)(() => {
    const map = /* @__PURE__ */ new Map();
    if (!state) return map;
    for (const m of state.members) map.set(m.name.toLowerCase(), m);
    return map;
  }, [state]);
  const mergedBoard = (0, import_react7.useMemo)(() => {
    if (!state) return [];
    if (olderPosts.length === 0) return state.board;
    const bySeq = /* @__PURE__ */ new Map();
    for (const p of olderPosts) bySeq.set(p.seq, p);
    for (const p of state.board) bySeq.set(p.seq, p);
    return Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq);
  }, [state, olderPosts]);
  const latestMsgByAuthor = (0, import_react7.useMemo)(() => {
    const map = /* @__PURE__ */ new Map();
    for (const msg of mergedBoard) {
      map.set(msg.author.toLowerCase(), msg);
    }
    return map;
  }, [mergedBoard]);
  const availableChannels = (0, import_react7.useMemo)(() => {
    const seen = /* @__PURE__ */ new Set();
    const out = [];
    for (const msg of mergedBoard) {
      const ch = (msg.channel || "main").trim();
      if (!ch || seen.has(ch)) continue;
      seen.add(ch);
      out.push(ch);
    }
    return out;
  }, [mergedBoard]);
  const hasNonMainChannels = availableChannels.some((ch) => ch !== "main");
  const filteredBoard = (0, import_react7.useMemo)(() => {
    let list = mergedBoard;
    if (hasNonMainChannels && activeChannel) {
      list = list.filter((msg) => (msg.channel || "main") === activeChannel);
    }
    if (filterTab === "milestones") {
      list = list.filter((msg) => msg.tag !== "note");
    } else if (filterTab === "member" && memberFilter) {
      const target = memberFilter.toLowerCase();
      list = list.filter(
        (msg) => msg.author.toLowerCase() === target || msg.mentions.some((m) => m === target || m === "all")
      );
    }
    const q = boardQuery.trim().toLowerCase();
    if (q) {
      const qSeq = q.startsWith("#") ? Number.parseInt(q.slice(1), 10) : Number.NaN;
      list = list.filter(
        (msg) => Number.isFinite(qSeq) && msg.seq === qSeq || msg.author.toLowerCase().includes(q) || msg.text.toLowerCase().includes(q) || msg.mentions.some((m) => m.toLowerCase().includes(q))
      );
    }
    return list;
  }, [mergedBoard, hasNonMainChannels, activeChannel, filterTab, memberFilter, boardQuery]);
  const handleMainTabKeyDown = (e) => {
    const idx = MAIN_TAB_ORDER.indexOf(mainTab);
    let nextIdx = -1;
    if (e.key === "ArrowRight") nextIdx = (idx + 1) % MAIN_TAB_ORDER.length;
    else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + MAIN_TAB_ORDER.length) % MAIN_TAB_ORDER.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = MAIN_TAB_ORDER.length - 1;
    if (nextIdx >= 0) {
      e.preventDefault();
      setMainTab(MAIN_TAB_ORDER[nextIdx]);
    }
  };
  const handleFilterKeyDown = (e) => {
    const idx = FILTER_TAB_ORDER.indexOf(filterTab);
    let nextIdx = -1;
    if (e.key === "ArrowRight") nextIdx = (idx + 1) % FILTER_TAB_ORDER.length;
    else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + FILTER_TAB_ORDER.length) % FILTER_TAB_ORDER.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = FILTER_TAB_ORDER.length - 1;
    if (nextIdx >= 0) {
      e.preventDefault();
      const nextTab = FILTER_TAB_ORDER[nextIdx];
      setFilterTab(nextTab);
      if (nextTab === "member" && !memberFilter && state && state.members.length > 0) {
        setMemberFilter(state.members[0].name);
      }
    }
  };
  const handleLoadOlder = () => {
    if (!state || mergedBoard.length === 0) return;
    const earliestSeq = mergedBoard[0].seq;
    void callRpc("load-older", "getBoardPage", { sessionId, beforeSeq: earliestSeq, limit: 50 }, (reply) => {
      setOlderPosts((prev) => {
        const bySeq = /* @__PURE__ */ new Map();
        for (const p of reply.posts) bySeq.set(p.seq, p);
        for (const p of prev) bySeq.set(p.seq, p);
        return Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq);
      });
      setHasMoreOlder(reply.hasMore);
    });
  };
  const handleJumpSeq = (seq) => {
    setMainTab("board");
    setFilterTab("all");
    setBoardQuery("");
    const existsInLoaded = mergedBoard.some((m) => m.seq === seq);
    if (!existsInLoaded) {
      setNotice(`消息 #${seq} 位于更早历史中，请先点击「加载更早消息」。`);
      return;
    }
    setHighlightSeq(seq);
    clearJumpTimers();
    if (typeof window === "undefined") return;
    const reduced = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const scrollTimer = window.setTimeout(() => {
      const el = msgRefs.current.get(seq);
      if (el) el.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "center" });
    }, 30);
    const clearTimer = window.setTimeout(() => {
      setHighlightSeq((curr) => curr === seq ? null : curr);
    }, 2200);
    jumpTimersRef.current = [scrollTimer, clearTimer];
  };
  const handleFilterMember = (name) => {
    setMainTab("board");
    setFilterTab("member");
    setMemberFilter(name);
    setBoardQuery("");
  };
  const handleInsertMention = (name) => {
    const token = `@${name} `;
    setDraft((prev) => prev.includes(token) ? prev : `${prev}${prev && !prev.endsWith(" ") ? " " : ""}${token}`);
    draftRef.current?.focus();
  };
  const handleSendHuman = () => {
    const text = draft.trim();
    if (!text) return;
    const targetChannel = hasNonMainChannels && activeChannel ? activeChannel : "main";
    void callRpc("post", "postHumanMessage", { sessionId, text, channel: targetChannel }, (reply) => {
      setDraft("");
      if (reply.state) setFallbackState(reply.state);
      const wokeText = reply.woke.length > 0 ? `，已唤醒：${reply.woke.map((w) => `@${w}`).join("、")}` : "";
      setNotice(`已发布消息 #${reply.seq}${wokeText}`);
    });
  };
  const handleAnswerQuestion = (questionId, answer, selectedOptionIds) => {
    void callRpc(`answer-${questionId}`, "answerQuestion", { sessionId, questionId, answer, selectedOptionIds }, (r) => {
      if (r.ok && r.resolved) {
        setResolvedQuestionId(questionId);
        const isAutoCard = questionId.startsWith("autodisp-") || questionId.startsWith("autoesc-");
        setNotice(isAutoCard ? "已提交选择。" : "已提交回复，协作将继续推进。");
        if (isAutoCard) refreshState();
      } else {
        setError(r.error || "提交答复失败，可能问题已过期。");
      }
    });
  };
  const handleSwitchModelSubmit = (workerName) => {
    const raw = switchModelInput.trim();
    if (!raw) return;
    const slashIdx = raw.indexOf("/");
    const provider = switchProviderInput.trim() || (slashIdx > 0 ? raw.slice(0, slashIdx) : void 0);
    const model = slashIdx > 0 ? raw.slice(slashIdx + 1) : raw;
    void callRpc(
      `switch-${workerName}`,
      "switchMemberModel",
      { sessionId, workerName, provider, model, pinSticky: true },
      (r) => {
        if (r.ok) {
          setSwitchModelMember(null);
          setSwitchModelInput("");
          setSwitchProviderInput("");
          setNotice(`已将 @${workerName} 切换至 ${r.model ? `${r.model.provider}/${r.model.model}` : model}（已锁定粘性缓存）。`);
          silentRefreshFallback();
        } else {
          setError(r.error || "切换模型/线路失败。");
        }
      }
    );
  };
  const handleRelaySubmit = (fromWorker) => {
    const targetAgent = relayTargetAgent.trim();
    if (!targetAgent) return;
    void callRpc(
      `relay-${fromWorker}`,
      "relayToWorker",
      {
        sessionId,
        fromWorker,
        targetAgent,
        note: relayNote.trim() || void 0,
        includeDiff: true,
        keepSource: true
      },
      (r) => {
        if (r.ok) {
          if (r.state) setFallbackState(r.state);
          setRelayMember(null);
          setRelayNote("");
          setNotice(`已将 @${fromWorker} 接力给 @${r.toWorker}（${r.targetAgent}）${r.seq ? `（#${r.seq}）` : ""}。`);
        } else {
          setError(r.error || "接力失败。");
        }
      }
    );
  };
  const openEnvDrawer = (nextTab = "routing") => {
    setEnvDrawerTab(nextTab);
    setEnvDrawerOpen(true);
  };
  const handleExportReport = () => {
    void callRpc("export-report", "exportReport", { sessionId }, (reply) => {
      const fileName = `${sanitizeFilename(reply.title || reply.handoffId || "swarm-report")}.md`;
      const downloaded = downloadMarkdownFile(fileName, reply.markdown);
      void copyTextToClipboard(reply.markdown).then((copied) => {
        if (!mountedRef.current) return;
        if (copied && downloaded) setNotice(`已复制并导出 Markdown 交付报告（${fileName}）。`);
        else if (downloaded) setNotice(`已导出 Markdown 交付报告（${fileName}）。`);
        else if (copied) setNotice("已复制 Markdown 交付报告到剪贴板。");
        else setNotice("报告已生成（当前环境不支持自动复制或下载）。");
      });
    });
  };
  const handleOpenWorkerSessionById = (workerSessionId) => {
    const ws = bridges.getUiWorkspace();
    if (!ws || !workerSessionId) {
      setError("当前界面不支持打开子成员会话。");
      return;
    }
    void Promise.resolve(ws.openSession(workerSessionId)).catch((err) => {
      setError(err instanceof Error ? err.message : "打开成员会话失败。");
    });
  };
  const handleBoostMember = (memberName) => {
    void callRpc(`boost-${memberName}`, "boostWorker", { sessionId, workerName: memberName }, (r) => {
      setNotice(`已将 @${memberName} 升档至 Boost（${r.model.model}）。`);
    });
  };
  const handleBoostTask = (taskId) => {
    const task = state?.plan.find((t) => t.id === taskId);
    if (!task?.owner) {
      setError(`任务 ${taskId} 尚未指定负责人，请先在协调者中指派后再升档 Boost。`);
      return;
    }
    handleBoostMember(task.owner);
  };
  const handleLanded = (result) => {
    if (result.ok) {
      const idSuffix = result.landId ? `（${result.landId.slice(0, 12)}）` : "";
      setNotice(`已将 @${result.workerName} 合入主工作树（${result.appliedFiles.length} 个文件）${idSuffix}。`);
      silentRefreshFallback();
    } else {
      setError(result.conflict ? `合入冲突：${result.conflict}` : result.summary);
    }
  };
  const handleRollbackLand = (memberName, landId) => {
    void callRpc(`unland-${memberName}`, "rollbackLand", { sessionId, landId }, (r) => {
      if (r.ok) {
        setNotice(`已撤销 @${memberName} 的合入（恢复 ${r.restoredFiles.length} 个、移除 ${r.removedFiles.length} 个文件）。`);
        silentRefreshFallback();
      } else {
        setError(r.error || r.summary || "撤销合入失败。");
      }
    });
  };
  const handleSteerSubmit = (workerName, message) => {
    const trimmed = message.trim();
    if (!trimmed) return;
    void callRpc(`steer-${workerName}`, "steerWorker", { sessionId, workerName, message: trimmed }, (r) => {
      if (r.state) setFallbackState(r.state);
      setSteerMember(null);
      setSteerDraft("");
      const modeLabel = r.delivery === "steered" ? "已实时插话改向" : r.delivery === "dispatched" ? "已唤醒并改向" : "已入队改向";
      setNotice(`${modeLabel} @${workerName}${r.seq ? `（#${r.seq}）` : ""}。`);
    });
  };
  const handleSteerFromHive = async (workerName, message) => {
    const trimmed = message.trim();
    if (!trimmed) return;
    const ac = new AbortController();
    activeControllersRef.current.add(ac);
    setBusyKey(`steer-${workerName}`);
    setError("");
    try {
      const r = await bridges.request("steerWorker", { sessionId, workerName, message: trimmed }, ac.signal);
      if (!mountedRef.current || ac.signal.aborted) return;
      if (r.state) setFallbackState(r.state);
      const modeLabel = r.delivery === "steered" ? "已实时插话改向" : r.delivery === "dispatched" ? "已唤醒并改向" : "已入队改向";
      setNotice(`${modeLabel} @${workerName}${r.seq ? `（#${r.seq}）` : ""}。`);
    } catch (err) {
      if (mountedRef.current && !ac.signal.aborted) {
        setError(err instanceof Error ? err.message : "插话改向失败，请重试。");
      }
      throw err;
    } finally {
      activeControllersRef.current.delete(ac);
      if (mountedRef.current) setBusyKey(null);
    }
  };
  const handleRejectRetrySubmit = (workerName) => {
    const reason = rejectReason.trim();
    if (!reason) return;
    void callRpc(
      `reject-${workerName}`,
      "rejectAndRetryWorker",
      { sessionId, workerName, reason, forceBoost: rejectForceBoost || void 0 },
      (r) => {
        if (r.state) setFallbackState(r.state);
        setRejectMember(null);
        setRejectReason("");
        setRejectForceBoost(false);
        const boostHint = r.escalated ? "并已升档 Boost" : "";
        setNotice(`已驳回并要求 @${workerName} 重做（第 ${r.attempts} 次尝试${boostHint}）。`);
      }
    );
  };
  const handleResolveApproval = (approvalId, decision) => {
    void callRpc(`approval-${approvalId}`, "resolveApproval", { sessionId, approvalId, decision }, (r) => {
      setNotice(r.decision === "allow" ? "已允许此次操作。" : "已拒绝此次操作。");
    });
  };
  const handleToggleActivityDrawer = (memberName) => {
    setOpenActivityMembers((prev) => {
      const next = new Set(prev);
      if (next.has(memberName)) next.delete(memberName);
      else next.add(memberName);
      return next;
    });
  };
  const handleConfirmKillMember = (member, discardUnlanded) => {
    void callRpc(
      `kill-${member.name}`,
      "killWorker",
      { sessionId, workerName: member.name, discardUnlanded: discardUnlanded || void 0 },
      (r) => {
        setFallbackState(r.state);
        setConfirmKillMember(null);
        setNotice(`已终止成员 @${r.killed}。`);
      }
    );
  };
  const handleConfirmCancel = () => {
    void callRpc("cancel", "cancel", { sessionId, reason: "用户确认终止协作" }, (r) => {
      setFallbackState(r.state);
      setConfirmCancelOpen(false);
      setNotice("已终止本次协作。");
    });
  };
  const activePreset = LAUNCHPAD_PRESETS.find((p) => p.mode === launchMode) ?? LAUNCHPAD_PRESETS[0];
  const launchCommand = `${activePreset.prefix}${launchGoal.trim()}`;
  const handleLaunchPrefill = (preset, goalText) => {
    const cmd = `${preset.prefix}${goalText.trim()}`;
    const inserted = bridges.prefillComposer ? bridges.prefillComposer(sessionId, cmd) : prefillHostComposer(cmd);
    void copyTextToClipboard(cmd).then((copied) => {
      if (!mountedRef.current) return;
      if (inserted && copied) setNotice(`已填入主输入框并复制：${cmd.trim()}`);
      else if (inserted) setNotice(`已填入主输入框：${cmd.trim()}`);
      else if (copied) setNotice(`已复制启动命令（请粘贴至主对话发送）：${cmd.trim()}`);
      else setNotice(`请手动复制至主对话发送：${cmd.trim()}`);
    });
  };
  if (!state || state.status === "idle") {
    return /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-panel sw-scope", onKeyDown: handlePanelKeyDown, children: [
      error && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-banner sw-banner-error", role: "alert", children: [
        /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { style: { flex: 1 }, children: error }),
        /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("button", { type: "button", onClick: () => setError(""), children: "关闭" })
      ] }),
      !error && notice && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-banner sw-banner-info", role: "status", children: [
        /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { style: { flex: 1 }, children: notice }),
        /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("button", { type: "button", onClick: () => setNotice(""), children: "知道了" })
      ] }),
      pendingQuestion && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("div", { className: "sw-idle-triage", children: /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
        TriageInbox,
        {
          pendingQuestion,
          awaitingHuman: null,
          routeHealth: [],
          plan: [],
          members: [],
          nowMs,
          busy: busyKey !== null,
          onAnswerQuestion: handleAnswerQuestion,
          onResolveApproval: handleResolveApproval,
          onFocusQuestion: () => bridges.focusComposer ? bridges.focusComposer(sessionId) : focusHostComposer(),
          onOpenEnvDrawer: openEnvDrawer,
          onPreviewLand: (member) => setLandTarget(member)
        }
      ) }),
      /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-empty sw-launchpad", children: [
        /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-launchpad-hero", children: [
          /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(OnboardHiveIllustration, {}),
          /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("strong", { children: "当前会话未启动蜂群协作" }),
          /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { children: [
            "选择一种协作模式，一键预填 ",
            /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("code", { children: "/handoff <目标>" }),
            " 或 ",
            /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("code", { children: "/swarm <目标>" }),
            "："
          ] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("div", { className: "sw-launch-grid", role: "radiogroup", "aria-label": "协作模式", children: LAUNCHPAD_PRESETS.map((preset) => {
          const selected = launchMode === preset.mode;
          return /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(
            "button",
            {
              type: "button",
              role: "radio",
              "aria-checked": selected,
              className: `sw-launch-card${selected ? " sw-launch-card-active" : ""}`,
              onClick: () => {
                setLaunchMode(preset.mode);
                launchGoalRef.current?.focus();
              },
              children: [
                /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-launch-card-head", children: [
                  /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-launch-card-title", children: preset.title }),
                  /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: preset.mode === "swarm" ? "sw-pill sw-pill-accent" : preset.mode === "boost" ? "sw-pill sw-pill-boost" : "sw-pill", children: preset.badge })
                ] }),
                /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-launch-card-desc", children: preset.desc }),
                /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("code", { className: "sw-launch-card-cmd", children: preset.prefix.trim() })
              ]
            },
            preset.mode
          );
        }) }),
        /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-launch-composer", children: [
          /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
            "textarea",
            {
              ref: launchGoalRef,
              value: launchGoal,
              "aria-label": "输入协作目标",
              placeholder: activePreset.placeholder,
              onChange: (e) => setLaunchGoal(e.target.value),
              onKeyDown: (e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  handleLaunchPrefill(activePreset, launchGoal);
                }
              }
            }
          ),
          /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-launch-actions", children: [
            /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
              "button",
              {
                type: "button",
                className: "sw-btn-primary",
                onClick: () => handleLaunchPrefill(activePreset, launchGoal),
                children: "填入主输入框"
              }
            ),
            /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
              "button",
              {
                type: "button",
                className: "sw-btn-outline",
                onClick: () => {
                  void copyTextToClipboard(launchCommand).then(() => {
                    if (mountedRef.current) setNotice(`已复制命令：${launchCommand.trim()}`);
                  });
                },
                children: "复制命令"
              }
            ),
            /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("button", { type: "button", className: "sw-btn-outline", onClick: refreshState, disabled: busyKey !== null, children: [
              /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(RefreshIcon, {}),
              "刷新状态"
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("button", { type: "button", className: "sw-btn-outline", onClick: () => openEnvDrawer("routing"), children: [
              /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-circuit-dot sw-circuit-dot-closed", "aria-hidden": "true" }),
              "算力与环境"
            ] })
          ] })
        ] })
      ] }),
      envDrawerOpen && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
        EnvDrawer,
        {
          open: true,
          sessionId,
          request: envDrawerRequest,
          liveTelemetry: telemetry,
          defaultTab: envDrawerTab,
          onClose: () => setEnvDrawerOpen(false),
          onPresetApplied: (pid) => setNotice(`已切换路由预设：${pid}`)
        }
      )
    ] });
  }
  const doneCount = state.plan.filter((t) => t.status === "done").length;
  const inProgressCount = state.plan.filter((t) => t.status === "in_progress" || t.status === "verifying").length;
  const blockedCount = state.plan.filter((t) => t.status === "blocked").length;
  const totalCount = state.plan.length;
  const progressPct = totalCount > 0 ? Math.round(doneCount / totalCount * 100) : state.status === "done" ? 100 : 0;
  const isFinished = state.status === "done" || state.status === "cancelled";
  const activeMembers = state.members.filter((m) => m.state !== "killed");
  const unlandedTreeMembers = activeMembers.filter((m) => m.role !== "coordinator" && m.workspaceMode === "tree" && !m.landed);
  const unlandedCount = unlandedTreeMembers.length;
  const readyToLandCount = unlandedTreeMembers.filter((m) => m.state !== "working").length;
  const milestoneCount = mergedBoard.filter((m) => m.tag !== "note").length;
  const hasScreenshots = mergedBoard.some((m) => m.screenshots.length > 0);
  const liveTokens = telemetry?.tokenTotals;
  const liveHasTokens = Boolean(
    liveTokens && (liveTokens.input + liveTokens.cachedInput + liveTokens.output + liveTokens.reasoning > 0 || liveTokens.estimatedCostUsd > 0 || (telemetry?.budgetPct ?? 0) > 0)
  );
  const tokenTotals = liveHasTokens && liveTokens ? liveTokens : state.metrics.tokenUsage ?? summaryProjected?.tokenTotals ?? EMPTY_TOTALS;
  const cacheHitRate = liveHasTokens && telemetry ? telemetry.cacheHitRate : state.metrics.cacheHitRate ?? 0;
  const boostShare = liveHasTokens && telemetry ? telemetry.boostShare : state.metrics.boostShare ?? 0;
  const budgetPct = (liveHasTokens || (telemetry?.budgetPct ?? 0) > 0) && telemetry ? telemetry.budgetPct : state.metrics.budgetPct ?? summaryProjected?.budgetPct ?? 0;
  const hasTokenTelemetry = tokenTotals.input > 0 || tokenTotals.cachedInput > 0 || tokenTotals.output > 0 || budgetPct > 0;
  const totalInput = tokenTotals.input + tokenTotals.cachedInput;
  const budgetDisplayPct = Math.round(budgetPct * 100);
  const budgetClampedPct = Math.min(100, Math.max(0, budgetDisplayPct));
  const shadowVerify = telemetry?.shadowVerify ?? null;
  const telemetryAlertHigh = budgetDisplayPct >= 80;
  const effectiveTelemetryDetailsOpen = telemetryDetailsOpen || telemetryAlertHigh;
  const headerCacheTextClass = budgetDisplayPct >= 100 ? "sw-meta-btn sw-meta-crit" : budgetDisplayPct >= 80 ? "sw-meta-btn sw-meta-warn" : "sw-meta-btn";
  const headerMenuItems = [
    ...!isFinished ? [{
      id: "export",
      label: "导出报告",
      disabled: busyKey !== null,
      onSelect: handleExportReport
    }] : [],
    {
      id: "refresh",
      label: "刷新状态",
      disabled: busyKey !== null,
      onSelect: refreshState
    },
    ...!isFinished ? [{
      id: "cancel",
      label: "终止",
      variant: "danger",
      separatorBefore: true,
      disabled: busyKey !== null,
      onSelect: () => setConfirmCancelOpen(true)
    }] : []
  ];
  const normalizedMemberQuery = memberQuery.trim().toLowerCase();
  const visibleMembers = normalizedMemberQuery ? state.members.filter(
    (m) => m.name.toLowerCase().includes(normalizedMemberQuery) || ROLE_LABEL4[m.role].includes(normalizedMemberQuery) || (m.model?.model.toLowerCase().includes(normalizedMemberQuery) ?? false)
  ) : state.members;
  const coordinatorMembers = visibleMembers.filter((m) => m.role === "coordinator" && m.state !== "killed");
  const workingMembers = visibleMembers.filter((m) => m.role !== "coordinator" && m.state === "working");
  const idleMembers = visibleMembers.filter((m) => m.role !== "coordinator" && (m.state === "waiting" || m.state === "stopped"));
  const retiredMembers = visibleMembers.filter((m) => m.state === "killed");
  const coordMember = state.members.find((m) => m.role === "coordinator");
  const coordLive = coordMember ? telemetry?.workers?.[coordMember.name] : void 0;
  const coordBeeState = state.status === "paused" ? "paused" : state.status === "cancelled" ? "killed" : state.status === "done" ? "landed" : mapMemberToBeeState(coordMember, Boolean(coordLive && (coordLive.currentTool !== null || coordLive.phase === "thinking")));
  const renderMemberRow = (member) => {
    const isRoot = member.role === "coordinator";
    const isKilled = member.state === "killed";
    const isUnlandedTree = !isRoot && member.workspaceMode === "tree" && !member.landed && !isKilled;
    const canLand = isUnlandedTree;
    const canBoost = !isRoot && !isKilled && member.tier !== "boost";
    const canKill = !isRoot && !isKilled;
    const canSteer = !isRoot && !isKilled;
    const latestLand = resolveLatestLandEntry(member, state);
    const canUnland = !isRoot && !isKilled && member.workspaceMode === "tree" && latestLand !== null;
    const live = telemetry?.workers?.[member.name];
    const isLiveActive = Boolean(live && (live.currentTool !== null || live.phase === "thinking" || live.phase === "streaming"));
    const activityOpen = openActivityMembers.has(member.name);
    const elapsed = formatElapsed(live?.turnStartedAt, nowMs);
    const phaseLabel = live?.phase ? LIVE_PHASE_LABEL[live.phase] : "";
    const beeState = mapMemberToBeeState(member, isLiveActive);
    const latestPost = latestMsgByAuthor.get(member.name.toLowerCase());
    const cornerDotClass = isKilled ? "sw-bee-corner-dot sw-bee-corner-dot-bad" : member.state === "stopped" ? "sw-bee-corner-dot sw-bee-corner-dot-warn" : isLiveActive || member.state === "working" ? "sw-bee-corner-dot" : "sw-bee-corner-dot sw-bee-corner-dot-idle";
    const memberMenuKey = `member:${member.name}`;
    const memberMenuOpen = openMenuKey === memberMenuKey;
    const openSteerBar = () => {
      setRejectMember(null);
      setConfirmKillMember(null);
      setSteerMember((curr) => curr === member.name ? null : member.name);
      setSteerDraft("");
    };
    const openRejectBar = () => {
      setSteerMember(null);
      setConfirmKillMember(null);
      setRejectMember((curr) => curr === member.name ? null : member.name);
      setRejectReason("");
      setRejectForceBoost(false);
    };
    const showPrimarySteer = !isRoot && !isKilled && !canLand && !member.landed && canSteer;
    const memberMenuItems = [];
    if (isKilled) {
      if (member.sessionId) {
        memberMenuItems.push({
          id: "view-session",
          label: "查看会话（只读）",
          onSelect: () => handleOpenWorkerSessionById(member.sessionId)
        });
      }
    } else if (!isRoot) {
      if (member.landed && canUnland && latestLand) {
        memberMenuItems.push({
          id: "unland",
          label: "撤销此次合入",
          variant: "unland",
          disabled: busyKey !== null,
          onSelect: () => handleRollbackLand(member.name, latestLand.landId)
        });
      }
      if (!showPrimarySteer && canSteer) {
        memberMenuItems.push({
          id: "steer",
          label: "插话改向",
          disabled: busyKey !== null,
          onSelect: openSteerBar
        });
      }
      if (canSteer) {
        memberMenuItems.push({
          id: "reject",
          label: "驳回重做",
          disabled: busyKey !== null,
          onSelect: openRejectBar
        });
      }
      if (canBoost) {
        memberMenuItems.push({
          id: "boost",
          label: "升档 Boost",
          variant: "boost",
          disabled: busyKey !== null,
          onSelect: () => handleBoostMember(member.name)
        });
      }
      memberMenuItems.push({
        id: "switch-model",
        label: "切换模型/线路",
        disabled: busyKey !== null,
        onSelect: () => {
          setSteerMember(null);
          setRejectMember(null);
          setRelayMember(null);
          setConfirmKillMember(null);
          setSwitchProviderInput(member.routeProvider ?? member.model?.provider ?? "");
          setSwitchModelInput(member.routeModel ?? member.model?.model ?? "");
          setSwitchModelMember((curr) => curr === member.name ? null : member.name);
        }
      });
      memberMenuItems.push({
        id: "relay",
        label: "接力给其他 Agent",
        disabled: busyKey !== null,
        onSelect: () => {
          setSteerMember(null);
          setRejectMember(null);
          setSwitchModelMember(null);
          setConfirmKillMember(null);
          setRelayTargetAgent(member.agentEnv === "wsl" ? "wsl:claude" : "claude");
          setRelayNote("");
          setRelayMember((curr) => curr === member.name ? null : member.name);
        }
      });
      if (member.sessionId) {
        memberMenuItems.push({
          id: "view-session",
          label: "查看会话（只读）",
          onSelect: () => handleOpenWorkerSessionById(member.sessionId)
        });
      }
      if (canKill) {
        memberMenuItems.push({
          id: "kill",
          label: "终止",
          variant: "danger",
          separatorBefore: memberMenuItems.length > 0,
          disabled: busyKey !== null,
          onSelect: () => {
            setSteerMember(null);
            setRejectMember(null);
            setConfirmKillMember(member.name);
          }
        });
      }
    }
    const liveLineText = live && (isLiveActive || live.step > 0) ? `第 ${live.step} 步${live.currentTool ? ` · ${live.currentTool}` : phaseLabel ? ` · ${phaseLabel}` : ""}${live.targetSummary ? ` · ${live.targetSummary}` : ""}${elapsed ? ` (${elapsed})` : ""}` : "";
    return /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(
      "div",
      {
        className: `sw-member${isKilled ? " sw-member-killed" : ""}${memberMenuOpen ? " sw-member-menu-open" : ""}`,
        children: [
          /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-member-grid-row", children: [
            /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(
              "div",
              {
                className: `sw-bee-tile sw-bee-tile-md${isRoot ? " sw-bee-tile-queen" : ""}`,
                style: getBeeTileStyle(member.name, isRoot),
                "aria-hidden": "true",
                children: [
                  /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(PixelBee, { name: member.name, isQueen: isRoot, state: beeState, scale: 2 }),
                  /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: cornerDotClass })
                ]
              }
            ),
            /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-member-content", children: [
              /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-member-head", children: [
                /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { className: "sw-member-name", children: [
                  "@",
                  member.name
                ] }),
                (() => {
                  const chip = formatRuntimeChip(member.agentRuntime, member.agentEnv);
                  return chip ? /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: chip.isWsl ? "sw-runtime-chip sw-runtime-chip-wsl" : "sw-runtime-chip", children: chip.label }) : null;
                })(),
                /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: rolePillClass(member.role), children: ROLE_LABEL4[member.role] }),
                /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-pill", children: MEMBER_STATE_LABEL2[member.state] }),
                member.tier === "boost" && member.boostEffective === false && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-pill sw-pill-warn", title: "未检测到可用高推理模型，已回退默认模型", children: "Boost 回退默认模型" }),
                member.tier === "boost" && member.boostEffective === true && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-pill sw-pill-boost", children: "Boost 已生效" }),
                member.tier === "boost" && member.boostEffective === void 0 && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-pill sw-pill-boost", children: "Boost" }),
                member.landed && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-pill sw-pill-ok", children: "已合入" }),
                /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { className: "sw-member-mono-tail", children: [
                  member.model ? `${member.model.model}${member.model.reasoningEffort ? ` (${member.model.reasoningEffort})` : ""}` : "",
                  member.lastPostedSeq ? `${member.model ? " · " : ""}#${member.lastPostedSeq}` : ""
                ] })
              ] }),
              /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-member-detail", children: [
                /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { className: "sw-quiet-chip", children: [
                  member.workspaceMode === "tree" ? "Git 工作树" : "共享工作区",
                  member.workspacePath ? ` · ${shortenPath4(member.workspacePath)}` : ""
                ] }),
                member.forkedFrom && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { className: "sw-quiet-chip", children: [
                  "分叉自 @",
                  member.forkedFrom
                ] }),
                live && live.oscillationCount > 0 && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { className: "sw-pill sw-pill-warn", title: "连续测试失败振荡计数", children: [
                  "振荡 ×",
                  live.oscillationCount
                ] })
              ] }),
              liveLineText ? /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("div", { className: isLiveActive ? "sw-member-line sw-shimmer-text" : "sw-member-line", title: liveLineText, children: liveLineText }) : member.killReason ? /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-member-line", children: [
                "终止原因：",
                member.killReason
              ] }) : latestPost ? /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(
                "button",
                {
                  type: "button",
                  className: "sw-member-line sw-member-line-btn",
                  title: `跳转到消息 #${latestPost.seq}`,
                  onClick: () => handleJumpSeq(latestPost.seq),
                  children: [
                    "#",
                    latestPost.seq,
                    " ",
                    summarizeLine(latestPost.text)
                  ]
                }
              ) : null,
              /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-member-actions", children: [
                canLand && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
                  "button",
                  {
                    type: "button",
                    className: "sw-btn-primary",
                    disabled: busyKey !== null,
                    onClick: () => setLandTarget(member),
                    children: "预览并合入"
                  }
                ),
                /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(
                  "button",
                  {
                    type: "button",
                    className: activityOpen ? "sw-btn-primary" : "sw-btn-outline",
                    "aria-expanded": activityOpen,
                    onClick: () => handleToggleActivityDrawer(member.name),
                    children: [
                      /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(ActivityPulseIcon, {}),
                      "实时动态"
                    ]
                  }
                ),
                showPrimarySteer && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
                  "button",
                  {
                    type: "button",
                    className: "sw-btn-outline",
                    disabled: busyKey !== null,
                    onClick: openSteerBar,
                    children: "插话改向"
                  }
                ),
                memberMenuItems.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
                  OverflowMenu,
                  {
                    ariaLabel: `@${member.name} 更多操作`,
                    open: memberMenuOpen,
                    onOpenChange: (next) => setOpenMenuKey(next ? memberMenuKey : null),
                    items: memberMenuItems,
                    end: true,
                    align: "right"
                  }
                )
              ] })
            ] })
          ] }),
          activityOpen && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("div", { className: "sw-activity-drawer", role: "region", "aria-label": `@${member.name} 实时动态`, children: !live ? /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-objective", children: "暂无实时遥测流（等待成员开始下一步工具调用）。" }) : /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(import_jsx_runtime7.Fragment, { children: [
            /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-activity-summary", children: [
              /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { children: [
                "状态：",
                live.phase ? LIVE_PHASE_LABEL[live.phase] : "空闲"
              ] }),
              /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { children: [
                "步数：",
                live.step
              ] }),
              elapsed && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { children: [
                "耗时：",
                elapsed
              ] }),
              /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { children: [
                "输入：",
                formatTokens2(live.tokens.input + live.tokens.cachedInput)
              ] }),
              /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { children: [
                "输出：",
                formatTokens2(live.tokens.output)
              ] })
            ] }),
            live.recentActions.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-objective", children: "尚无近期工具调用记录。" }) : /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("ul", { className: "sw-activity-list", children: live.recentActions.slice(-8).reverse().map((act, idx) => /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("li", { className: "sw-activity-item", children: [
              /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: act.ok === false ? "sw-activity-dot-err" : act.ok === true ? "sw-activity-dot-ok" : "sw-activity-dot-run" }),
              /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-activity-tool", children: act.tool }),
              /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-activity-target", title: act.targetSummary, children: act.targetSummary }),
              /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-activity-dur", children: formatDurationMs(act.startedAt, act.finishedAt) })
            ] }, `${act.startedAt}-${idx}`)) })
          ] }) }),
          steerMember === member.name && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(
            "div",
            {
              className: "sw-inline-action-bar",
              onKeyDown: (e) => {
                if (e.key === "Escape") {
                  e.stopPropagation();
                  setSteerMember(null);
                }
              },
              children: [
                /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
                  "input",
                  {
                    type: "text",
                    className: "sw-inline-input",
                    value: steerDraft,
                    "aria-label": `向 @${member.name} 插话改向`,
                    placeholder: `给 @${member.name} 发送实时纠偏指令…`,
                    onChange: (e) => setSteerDraft(e.target.value),
                    onKeyDown: (e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        handleSteerSubmit(member.name, steerDraft);
                      }
                    }
                  }
                ),
                /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
                  "button",
                  {
                    type: "button",
                    className: "sw-btn-primary",
                    disabled: !steerDraft.trim() || busyKey !== null,
                    onClick: () => handleSteerSubmit(member.name, steerDraft),
                    children: "发送改向"
                  }
                ),
                /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("button", { type: "button", className: "sw-btn-outline", onClick: () => setSteerMember(null), children: "取消" })
              ]
            }
          ),
          rejectMember === member.name && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(
            "div",
            {
              className: "sw-inline-action-bar sw-inline-action-stack",
              onKeyDown: (e) => {
                if (e.key === "Escape") {
                  e.stopPropagation();
                  setRejectMember(null);
                }
              },
              children: [
                /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
                  "input",
                  {
                    type: "text",
                    className: "sw-inline-input",
                    value: rejectReason,
                    "aria-label": `驳回 @${member.name} 的原因`,
                    placeholder: "输入驳回原因与验收要求…",
                    onChange: (e) => setRejectReason(e.target.value),
                    onKeyDown: (e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        handleRejectRetrySubmit(member.name);
                      }
                    }
                  }
                ),
                /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-inline-action-row", children: [
                  /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("label", { className: "sw-inline-check", children: [
                    /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
                      "input",
                      {
                        type: "checkbox",
                        checked: rejectForceBoost,
                        onChange: (e) => setRejectForceBoost(e.target.checked)
                      }
                    ),
                    /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { children: "同时升档 Boost" })
                  ] }),
                  /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
                    "button",
                    {
                      type: "button",
                      className: "sw-btn-danger",
                      disabled: !rejectReason.trim() || busyKey !== null,
                      onClick: () => handleRejectRetrySubmit(member.name),
                      children: "确认驳回重做"
                    }
                  ),
                  /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("button", { type: "button", className: "sw-btn-outline", onClick: () => setRejectMember(null), children: "取消" })
                ] })
              ]
            }
          ),
          switchModelMember === member.name && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(
            "div",
            {
              className: "sw-inline-action-bar sw-inline-action-stack",
              onKeyDown: (e) => {
                if (e.key === "Escape") {
                  e.stopPropagation();
                  setSwitchModelMember(null);
                }
              },
              children: [
                /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-inline-action-row", children: [
                  /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
                    "input",
                    {
                      type: "text",
                      className: "sw-inline-input",
                      value: switchProviderInput,
                      "aria-label": `@${member.name} 供应商`,
                      placeholder: "供应商（可选）",
                      onChange: (e) => setSwitchProviderInput(e.target.value)
                    }
                  ),
                  /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
                    "input",
                    {
                      type: "text",
                      className: "sw-inline-input",
                      value: switchModelInput,
                      "aria-label": `@${member.name} 目标模型`,
                      placeholder: "模型 ID 或 provider/model",
                      onChange: (e) => setSwitchModelInput(e.target.value),
                      onKeyDown: (e) => {
                        if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                          e.preventDefault();
                          handleSwitchModelSubmit(member.name);
                        }
                      }
                    }
                  )
                ] }),
                /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-inline-action-row", children: [
                  /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
                    "button",
                    {
                      type: "button",
                      className: "sw-btn-primary",
                      disabled: !switchModelInput.trim() || busyKey !== null,
                      onClick: () => handleSwitchModelSubmit(member.name),
                      children: "应用并锁定缓存"
                    }
                  ),
                  /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("button", { type: "button", className: "sw-btn-outline", onClick: () => setSwitchModelMember(null), children: "取消" })
                ] })
              ]
            }
          ),
          relayMember === member.name && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(
            "div",
            {
              className: "sw-inline-action-bar sw-inline-action-stack",
              onKeyDown: (e) => {
                if (e.key === "Escape") {
                  e.stopPropagation();
                  setRelayMember(null);
                }
              },
              children: [
                /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-inline-action-row", children: [
                  /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
                    "select",
                    {
                      className: "sw-inline-select",
                      value: relayTargetAgent,
                      "aria-label": `接力 @${member.name} 的目标执行体`,
                      onChange: (e) => setRelayTargetAgent(e.target.value),
                      children: RELAY_AGENT_OPTIONS.map((opt) => /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("option", { value: opt.id, children: opt.label }, opt.id))
                    }
                  ),
                  /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
                    "input",
                    {
                      type: "text",
                      className: "sw-inline-input",
                      value: relayNote,
                      "aria-label": `接力 @${member.name} 的交接说明`,
                      placeholder: "交接备注（可选）",
                      onChange: (e) => setRelayNote(e.target.value),
                      onKeyDown: (e) => {
                        if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                          e.preventDefault();
                          handleRelaySubmit(member.name);
                        }
                      }
                    }
                  )
                ] }),
                /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-inline-action-row", children: [
                  /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
                    "button",
                    {
                      type: "button",
                      className: "sw-btn-primary",
                      disabled: busyKey !== null,
                      onClick: () => handleRelaySubmit(member.name),
                      children: "发起接力"
                    }
                  ),
                  /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("button", { type: "button", className: "sw-btn-outline", onClick: () => setRelayMember(null), children: "取消" })
                ] })
              ]
            }
          ),
          confirmKillMember === member.name && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-confirm-bar", role: "alertdialog", "aria-label": `确认终止 @${member.name}`, children: [
            /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-confirm-text", children: isUnlandedTree ? `该成员尚有未合入变更，确认丢弃并终止 @${member.name}？` : `确认终止成员 @${member.name}？` }),
            /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-confirm-actions", children: [
              isUnlandedTree && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("button", { type: "button", className: "sw-btn-outline", disabled: busyKey !== null, onClick: handleExportReport, children: "先导出报告" }),
              /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("button", { type: "button", className: "sw-btn-outline", onClick: () => setConfirmKillMember(null), children: "返回保留" }),
              /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
                "button",
                {
                  type: "button",
                  className: "sw-btn-danger",
                  disabled: busyKey !== null,
                  onClick: () => handleConfirmKillMember(member, isUnlandedTree),
                  children: isUnlandedTree ? "确认丢弃并终止" : "确认终止"
                }
              )
            ] })
          ] })
        ]
      },
      member.name
    );
  };
  return /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-panel sw-scope", onKeyDown: handlePanelKeyDown, children: [
    /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("header", { className: "sw-header", children: [
      /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-header-top", children: [
        /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("h2", { className: "sw-title", title: state.title || "蜂群协作任务", children: state.title || "蜂群协作任务" }),
        /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { className: "sw-ag-status", children: [
          /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: statusDotClass(state.status), "aria-hidden": "true" }),
          /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { children: HANDOFF_STATUS_LABEL[state.status] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-controls", children: [
          state.status === "active" && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
            "button",
            {
              type: "button",
              className: "sw-btn-outline",
              disabled: busyKey !== null,
              onClick: () => callRpc("pause", "pause", { sessionId }, (r) => {
                setFallbackState(r.state);
                setNotice("已暂停协作。");
              }),
              children: "暂停"
            }
          ),
          state.status === "paused" && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
            "button",
            {
              type: "button",
              className: "sw-btn-primary",
              disabled: busyKey !== null,
              onClick: () => callRpc("resume", "resume", { sessionId }, (r) => {
                setFallbackState(r.state);
                setNotice("已继续协作。");
              }),
              children: "继续"
            }
          ),
          isFinished && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(
            "button",
            {
              type: "button",
              className: "sw-btn-outline",
              disabled: busyKey !== null,
              title: "导出 Markdown 交付报告",
              onClick: handleExportReport,
              children: [
                /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(DownloadIcon, {}),
                "导出报告"
              ]
            }
          ),
          /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
            OverflowMenu,
            {
              ariaLabel: "更多协作操作",
              open: openMenuKey === "header",
              onOpenChange: (next) => setOpenMenuKey(next ? "header" : null),
              items: headerMenuItems,
              align: "right"
            }
          )
        ] })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-header-meta", children: [
        /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { children: MODE_LABEL2[state.mode] }),
        totalCount > 0 && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(import_jsx_runtime7.Fragment, { children: [
          /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { "aria-hidden": "true", children: "·" }),
          /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { children: [
            doneCount,
            "/",
            totalCount
          ] })
        ] }),
        hasTokenTelemetry && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(import_jsx_runtime7.Fragment, { children: [
          /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { "aria-hidden": "true", children: "·" }),
          /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(
            "button",
            {
              type: "button",
              className: headerCacheTextClass,
              title: `输入 ${formatTokens2(totalInput)} · 输出 ${formatTokens2(tokenTotals.output)} · 缓存命中 ${formatRatioPct(cacheHitRate)} · Boost 占比 ${formatRatioPct(boostShare)}${budgetDisplayPct > 0 ? ` · 预算 ${budgetDisplayPct}%` : ""}（点击查看详表）`,
              onClick: () => {
                setMainTab("overview");
                setTelemetryDetailsOpen(true);
              },
              children: [
                "缓存 ",
                formatRatioPct(cacheHitRate),
                tokenTotals.estimatedCostUsd > 0 ? ` (${formatUsd2(tokenTotals.estimatedCostUsd)})` : ""
              ]
            }
          )
        ] }),
        readyToLandCount > 0 && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(import_jsx_runtime7.Fragment, { children: [
          /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { "aria-hidden": "true", children: "·" }),
          /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { className: "sw-meta-warn", children: [
            readyToLandCount,
            " 待合入"
          ] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { "aria-hidden": "true", children: "·" }),
        /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { children: [
          "轮次 ",
          state.metrics.turnsUsed
        ] }),
        state.metrics.boostEscalations > 0 && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(import_jsx_runtime7.Fragment, { children: [
          /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { "aria-hidden": "true", children: "·" }),
          /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { children: [
            "升档 ",
            state.metrics.boostEscalations
          ] })
        ] }),
        state.metrics.failovers > 0 && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(import_jsx_runtime7.Fragment, { children: [
          /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { "aria-hidden": "true", children: "·" }),
          /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { children: [
            "容灾 ",
            state.metrics.failovers
          ] })
        ] }),
        state.metrics.stallNudges > 0 && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(import_jsx_runtime7.Fragment, { children: [
          /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { "aria-hidden": "true", children: "·" }),
          /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { children: [
            "唤醒 ",
            state.metrics.stallNudges
          ] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { "aria-hidden": "true", children: "·" }),
        /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(
          "button",
          {
            type: "button",
            className: "sw-meta-btn sw-meta-env-btn",
            "aria-label": "打开算力与环境",
            onClick: () => openEnvDrawer("routing"),
            children: [
              /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
                "span",
                {
                  className: `sw-circuit-dot ${telemetry?.routeHealth?.some((r) => r.state === "open") ? "sw-circuit-dot-open" : telemetry?.routeHealth?.some((r) => r.state === "half_open") ? "sw-circuit-dot-half_open" : "sw-circuit-dot-closed"}`,
                  "aria-hidden": "true"
                }
              ),
              /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { children: "算力与环境" })
            ]
          }
        )
      ] }),
      confirmCancelOpen && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-confirm-bar", role: "alertdialog", "aria-label": "确认终止协作", children: [
        /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-confirm-text", children: unlandedCount > 0 ? `当前仍有 ${unlandedCount} 个未合入工作树，确认丢弃并终止协作？` : "确认终止当前蜂群协作？" }),
        /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-confirm-actions", children: [
          /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("button", { type: "button", className: "sw-btn-outline", disabled: busyKey !== null, onClick: handleExportReport, children: "先导出报告" }),
          /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("button", { type: "button", className: "sw-btn-outline", onClick: () => setConfirmCancelOpen(false), children: "返回保留" }),
          /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("button", { type: "button", className: "sw-btn-danger", disabled: busyKey !== null, onClick: handleConfirmCancel, children: "确认丢弃并终止" })
        ] })
      ] }),
      totalCount > 0 && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
        "div",
        {
          className: "sw-hairline-progress",
          role: "progressbar",
          "aria-label": `任务进度 ${progressPct}%`,
          "aria-valuenow": progressPct,
          "aria-valuemin": 0,
          "aria-valuemax": 100,
          children: /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("div", { className: "sw-hairline-progress-fill", style: { width: `${progressPct}%` } })
        }
      )
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(
      "nav",
      {
        className: "sw-nav",
        role: "tablist",
        "aria-label": "蜂群协作视图",
        title: "Alt+1~4 快速切换视图",
        onKeyDown: handleMainTabKeyDown,
        children: [
          /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
            "button",
            {
              type: "button",
              role: "tab",
              className: "sw-nav-tab",
              "aria-selected": mainTab === "overview",
              tabIndex: mainTab === "overview" ? 0 : -1,
              onClick: () => setMainTab("overview"),
              children: /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { children: "总览" })
            }
          ),
          /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(
            "button",
            {
              type: "button",
              role: "tab",
              className: "sw-nav-tab",
              "aria-selected": mainTab === "board",
              tabIndex: mainTab === "board" ? 0 : -1,
              onClick: () => setMainTab("board"),
              children: [
                /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { children: "消息板" }),
                state.boardHeadSeq > 0 && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { className: "sw-tab-count", children: [
                  "#",
                  state.boardHeadSeq
                ] })
              ]
            }
          ),
          /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(
            "button",
            {
              type: "button",
              role: "tab",
              className: "sw-nav-tab",
              "aria-selected": mainTab === "members",
              tabIndex: mainTab === "members" ? 0 : -1,
              onClick: () => setMainTab("members"),
              children: [
                /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { children: "成员与树" }),
                readyToLandCount > 0 && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-tab-count sw-tab-count-warn", "aria-label": `${readyToLandCount} 个待合入`, children: readyToLandCount })
              ]
            }
          ),
          /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
            "button",
            {
              type: "button",
              role: "tab",
              className: "sw-nav-tab",
              "aria-selected": mainTab === "hive",
              tabIndex: mainTab === "hive" ? 0 : -1,
              onClick: () => setMainTab("hive"),
              children: /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { children: "蜂巢图" })
            }
          )
        ]
      }
    ),
    awaitingHuman && mainTab !== "overview" && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
      AttentionBanner,
      {
        attention: awaitingHuman,
        nowMs,
        busy: busyKey !== null,
        onFocusQuestion: () => bridges.focusComposer ? bridges.focusComposer(sessionId) : focusHostComposer(),
        onResolveApproval: handleResolveApproval
      }
    ),
    shadowVerify && shadowVerify.phase !== "idle" && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(ShadowVerifyStrip, { status: shadowVerify }),
    error && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-banner sw-banner-error", role: "alert", children: [
      /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { style: { flex: 1 }, children: error }),
      /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("button", { type: "button", onClick: () => setError(""), children: "关闭" })
    ] }),
    !error && notice && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-banner sw-banner-info", role: "status", children: [
      /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { style: { flex: 1 }, children: notice }),
      /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("button", { type: "button", onClick: () => setNotice(""), children: "知道了" })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-body", children: [
      mainTab === "overview" && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(import_jsx_runtime7.Fragment, { children: [
        /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
          TriageInbox,
          {
            pendingQuestion,
            awaitingHuman,
            routeHealth: telemetry?.routeHealth,
            plan: state.plan,
            members: state.members,
            nowMs,
            busy: busyKey !== null,
            onAnswerQuestion: handleAnswerQuestion,
            onResolveApproval: handleResolveApproval,
            onFocusQuestion: () => bridges.focusComposer ? bridges.focusComposer(sessionId) : focusHostComposer(),
            onOpenEnvDrawer: openEnvDrawer,
            onBoostMember: handleBoostMember,
            onPreviewLand: (member) => setLandTarget(member)
          }
        ),
        isFinished && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("section", { className: "sw-finish-card", children: [
          /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-finish-copy", children: [
            /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("strong", { children: [
              "本次协作",
              state.status === "done" ? "已完成交付" : "已终止"
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { children: "可一键导出包含架构决策、成员贡献与避坑摘要的 Markdown 报告。" })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(
            "button",
            {
              type: "button",
              className: "sw-btn-primary",
              disabled: busyKey !== null,
              onClick: handleExportReport,
              children: [
                /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(DownloadIcon, {}),
                "导出报告"
              ]
            }
          )
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("section", { className: "sw-goal-card", children: [
          /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-goal-copy", children: [
            /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-goal-kicker", children: "目标" }),
            /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("h3", { className: "sw-goal-title", children: state.title || "蜂群协作任务" }),
            state.objective && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("p", { className: "sw-goal-desc", children: state.objective })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("div", { className: "sw-bee-tile sw-bee-tile-md sw-bee-tile-queen", "aria-hidden": "true", children: /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(PixelBee, { name: "coordinator", isQueen: true, state: coordBeeState, scale: 2 }) })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("section", { className: "sw-overview-hive-card", children: [
          /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-overview-hive-head", children: [
            /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
              ProgressRing,
              {
                done: doneCount,
                inProgress: inProgressCount,
                blocked: blockedCount,
                total: totalCount
              }
            ),
            /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-overview-progress-text", children: totalCount > 0 ? `${doneCount} / ${totalCount} 项任务已完成` : `${activeMembers.length} 位成员协作中` }),
            blockedCount > 0 && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { className: "sw-pill sw-pill-warn", children: [
              blockedCount,
              " 阻塞"
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
              "button",
              {
                type: "button",
                className: "sw-link-btn",
                onClick: () => setMainTab("hive"),
                children: "查看完整蜂巢 →"
              }
            )
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("div", { className: "sw-overview-hive-preview", children: /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
            HiveDagView,
            {
              state,
              board: mergedBoard,
              defaultView: "hive",
              liveTelemetry: telemetry?.workers,
              shadowVerify,
              onOpenSession: handleOpenWorkerSessionById,
              onBoostTask: handleBoostTask,
              onBoostMember: handleBoostMember,
              onJumpSeq: handleJumpSeq,
              onFilterMember: handleFilterMember,
              onPreviewLand: (member) => setLandTarget(member),
              onSteerMember: handleSteerFromHive,
              compact: true,
              previewOnly: true
            }
          ) })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("section", { className: "sw-telemetry-card", "aria-label": "Token 与缓存效率看板", children: [
          /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(
            "button",
            {
              type: "button",
              className: "sw-telemetry-card-head sw-telemetry-toggle",
              "aria-expanded": effectiveTelemetryDetailsOpen,
              onClick: () => setTelemetryDetailsOpen((v) => !v),
              children: [
                /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(ChevronIcon, { open: effectiveTelemetryDetailsOpen }),
                /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-telemetry-title", children: "Token · KV 缓存" }),
                /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { className: "sw-telemetry-summary-line", children: [
                  "缓存 ",
                  formatRatioPct(cacheHitRate),
                  boostShare > 0 ? ` · Boost ${formatRatioPct(boostShare)}` : "",
                  tokenTotals.estimatedCostUsd > 0 ? ` · ${formatUsd2(tokenTotals.estimatedCostUsd)}` : ""
                ] }),
                budgetDisplayPct >= 100 ? /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-pill sw-pill-danger", children: "已触达 100% 熔断" }) : budgetDisplayPct >= 80 ? /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-pill sw-pill-warn", children: "已达 80% 预警" }) : /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-pill sw-pill-telemetry", children: telemetry && telemetryEnabled ? "实时 SSE" : "快照模式" })
              ]
            }
          ),
          /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-telemetry-details", hidden: !effectiveTelemetryDetailsOpen, children: [
            /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-telemetry-grid", children: [
              /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-telemetry-metric", children: [
                /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-stat-label", children: "总输入" }),
                /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("strong", { children: formatTokens2(totalInput) })
              ] }),
              /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-telemetry-metric", children: [
                /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-stat-label", children: "缓存命中" }),
                /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("strong", { className: "sw-meter-cache-text", children: formatRatioPct(cacheHitRate) })
              ] }),
              /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-telemetry-metric", children: [
                /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-stat-label", children: "输出" }),
                /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("strong", { children: formatTokens2(tokenTotals.output) })
              ] }),
              /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-telemetry-metric", children: [
                /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-stat-label", children: "Boost 占比" }),
                /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("strong", { className: "sw-meter-boost-text", children: formatRatioPct(boostShare) })
              ] })
            ] }),
            budgetDisplayPct > 0 && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-progress-row", children: [
              /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { children: "预算消耗" }),
              /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
                "div",
                {
                  className: "sw-budget-track",
                  role: "progressbar",
                  "aria-label": `预算消耗 ${budgetDisplayPct}%`,
                  "aria-valuenow": budgetDisplayPct,
                  "aria-valuemin": 0,
                  "aria-valuemax": 100,
                  children: /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
                    "div",
                    {
                      className: `sw-budget-fill ${budgetToneClass(budgetDisplayPct)}`,
                      style: { width: `${budgetClampedPct}%` }
                    }
                  )
                }
              ),
              /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { children: [
                budgetDisplayPct,
                "%"
              ] })
            ] }),
            tokenTotals.estimatedCostUsd > 0 && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-telemetry-foot", children: [
              /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { children: [
                "估算费用：",
                formatUsd2(tokenTotals.estimatedCostUsd)
              ] }),
              tokenTotals.reasoning > 0 && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { children: [
                "推理 Token：",
                formatTokens2(tokenTotals.reasoning)
              ] })
            ] }),
            telemetry?.providerLedger && telemetry.providerLedger.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-ledger-mini", children: [
              /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-stat-label", children: "分供应商账本" }),
              telemetry.providerLedger.map((entry) => /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-ledger-mini-row", children: [
                /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { className: "sw-ledger-mini-key", children: [
                  entry.provider,
                  "/",
                  entry.model
                ] }),
                /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { children: [
                  entry.requests,
                  " 次 · ",
                  formatUsd2(entry.estimatedCostUsd)
                ] })
              ] }, entry.routeKey))
            ] }),
            telemetry?.systemLoad && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-load-mini", children: [
              /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { children: [
                "本机负载：CPU ",
                Math.round(telemetry.systemLoad.cpuPercent),
                "%"
              ] }),
              /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { children: [
                "可用内存 ",
                Math.round(telemetry.systemLoad.freeMemMb),
                " MiB"
              ] }),
              telemetry.systemLoad.throttled && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-pill sw-pill-warn", children: "背压限流" })
            ] })
          ] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("section", { className: "sw-section", children: [
          /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(
            "button",
            {
              type: "button",
              className: "sw-section-head",
              "aria-expanded": planOpen,
              onClick: () => setPlanOpen((v) => !v),
              children: [
                /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(ChevronIcon, { open: planOpen }),
                /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { children: "团队任务清单" }),
                /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { className: "sw-section-count", children: [
                  doneCount,
                  "/",
                  totalCount
                ] })
              ]
            }
          ),
          planOpen && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-thread-list", children: [
            totalCount === 0 && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("div", { className: "sw-thread-empty", children: "尚未拆分结构化任务清单" }),
            state.plan.map((task) => {
              const ownerMember = task.owner ? memberByName.get(task.owner.toLowerCase()) : void 0;
              const ownerLive = task.owner ? telemetry?.workers?.[task.owner] : void 0;
              const ownerLiveActive = Boolean(ownerLive && (ownerLive.currentTool !== null || ownerLive.phase === "thinking" || ownerLive.phase === "streaming"));
              const ownerBeeState = mapMemberToBeeState(ownerMember, ownerLiveActive);
              const liveToolSummary = ownerLiveActive && ownerLive ? `${ownerLive.currentTool ?? LIVE_PHASE_LABEL[ownerLive.phase ?? "thinking"]}${ownerLive.targetSummary ? ` · ${ownerLive.targetSummary}` : ""}` : "";
              return /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-thread-row", children: [
                /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(TaskStateGlyph, { status: task.status }),
                /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-thread-main", children: [
                  /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-task-head", children: [
                    /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-task-id", children: task.id }),
                    /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-task-title", children: task.title }),
                    task.boosted && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-pill sw-pill-boost", children: "Boost" }),
                    task.owner && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { className: "sw-wchip", title: `${task.owner} · ${TASK_STATUS_LABEL2[task.status]}`, children: [
                      /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
                        PixelBee,
                        {
                          name: task.owner,
                          isQueen: ownerMember?.role === "coordinator",
                          state: ownerBeeState,
                          scale: 1
                        }
                      ),
                      /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { children: [
                        "@",
                        task.owner
                      ] }),
                      (() => {
                        const ownerChip = formatRuntimeChip(ownerMember?.agentRuntime, ownerMember?.agentEnv);
                        return ownerChip ? /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: ownerChip.isWsl ? "sw-runtime-chip sw-runtime-chip-wsl" : "sw-runtime-chip", children: ownerChip.label }) : null;
                      })()
                    ] })
                  ] }),
                  liveToolSummary && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("div", { className: "sw-thread-sub sw-shimmer-text", children: liveToolSummary }),
                  /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-task-meta", children: [
                    /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { children: TASK_STATUS_LABEL2[task.status] }),
                    task.blockedBy && task.blockedBy.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { className: "sw-dep-chips", children: [
                      /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { children: "依赖：" }),
                      task.blockedBy.map((depId) => {
                        const depStatus = taskStatusById.get(depId);
                        const depLabel = depStatus ? ` (${TASK_STATUS_LABEL2[depStatus]})` : "";
                        return /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: depChipClass(depStatus), title: `前置任务 ${depId}${depLabel}`, children: depId }, depId);
                      })
                    ] }),
                    task.attempts > 0 && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { children: [
                      "尝试：",
                      task.attempts,
                      " 次"
                    ] }),
                    task.ownedPaths && task.ownedPaths.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-path", title: task.ownedPaths.join("\n"), children: task.ownedPaths.join(", ") })
                  ] }),
                  task.acceptance && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("div", { className: "sw-thread-sub", children: task.acceptance })
                ] })
              ] }, task.id);
            })
          ] })
        ] }),
        hasScreenshots && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
          ScreenshotReel,
          {
            sessionId,
            board: mergedBoard,
            onJumpSeq: handleJumpSeq
          }
        )
      ] }),
      mainTab === "board" && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(import_jsx_runtime7.Fragment, { children: [
        /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-board-toolbar", children: [
          /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-search-box", children: [
            /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(SearchIcon, {}),
            /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
              "input",
              {
                type: "search",
                value: boardQuery,
                "aria-label": "搜索公共板消息",
                placeholder: "搜索消息、@成员 或 #seq…",
                onChange: (e) => setBoardQuery(e.target.value)
              }
            )
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(
            "div",
            {
              className: "sw-tablist",
              role: "tablist",
              "aria-label": "公共板筛选模式",
              onKeyDown: handleFilterKeyDown,
              children: [
                /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(
                  "button",
                  {
                    type: "button",
                    role: "tab",
                    className: "sw-tab",
                    "aria-selected": filterTab === "all",
                    tabIndex: filterTab === "all" ? 0 : -1,
                    onClick: () => setFilterTab("all"),
                    children: [
                      "全部 (",
                      mergedBoard.length,
                      ")"
                    ]
                  }
                ),
                /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(
                  "button",
                  {
                    type: "button",
                    role: "tab",
                    className: "sw-tab",
                    "aria-selected": filterTab === "milestones",
                    tabIndex: filterTab === "milestones" ? 0 : -1,
                    onClick: () => setFilterTab("milestones"),
                    children: [
                      "关键里程碑 (",
                      milestoneCount,
                      ")"
                    ]
                  }
                ),
                /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
                  "button",
                  {
                    type: "button",
                    role: "tab",
                    className: "sw-tab",
                    "aria-selected": filterTab === "member",
                    tabIndex: filterTab === "member" ? 0 : -1,
                    onClick: () => {
                      setFilterTab("member");
                      if (!memberFilter && state.members.length > 0) {
                        setMemberFilter(state.members[0].name);
                      }
                    },
                    children: "仅看某成员"
                  }
                )
              ]
            }
          )
        ] }),
        hasNonMainChannels && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-channels", role: "group", "aria-label": "消息频道", children: [
          /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
            "button",
            {
              type: "button",
              className: `sw-channel-tab${activeChannel === "" ? " sw-channel-tab-active" : ""}`,
              "aria-pressed": activeChannel === "",
              onClick: () => setActiveChannel(""),
              children: "全部频道"
            }
          ),
          availableChannels.map((ch) => /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(
            "button",
            {
              type: "button",
              className: `sw-channel-tab${activeChannel === ch ? " sw-channel-tab-active" : ""}`,
              "aria-pressed": activeChannel === ch,
              onClick: () => setActiveChannel(ch),
              children: [
                "#",
                ch
              ]
            },
            ch
          ))
        ] }),
        filterTab === "member" && state.members.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("div", { className: "sw-filter-bar", role: "group", "aria-label": "选择成员", children: state.members.map((m) => /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(
          "button",
          {
            type: "button",
            className: "sw-filter-chip",
            "aria-pressed": memberFilter === m.name,
            onClick: () => setMemberFilter(m.name),
            children: [
              "@",
              m.name
            ]
          },
          m.name
        )) }),
        (olderPosts.length > 0 ? hasMoreOlder : state.truncatedBeforeSeq > 0) && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
          "button",
          {
            type: "button",
            className: "sw-load-more",
            disabled: busyKey !== null,
            onClick: handleLoadOlder,
            children: busyKey === "load-older" ? "正在加载…" : "加载更早消息"
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-board-list", children: [
          filteredBoard.length === 0 && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("div", { className: "sw-thread-empty", children: "暂无匹配消息" }),
          filteredBoard.map((msg) => {
            const isHumanOrSystem = msg.authorRole === "human" || msg.authorRole === "system";
            const isQueenMsg = msg.authorRole === "coordinator";
            const authorMember = memberByName.get(msg.author.toLowerCase());
            const authorBeeState = mapMemberToBeeState(authorMember, false);
            const isLong = msg.text.length > MSG_COLLAPSE_THRESHOLD;
            const isExpanded = expandedMsgs.has(msg.seq);
            const shownText = isLong && !isExpanded ? `${msg.text.slice(0, MSG_COLLAPSE_THRESHOLD)}…` : msg.text;
            return /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(
              "article",
              {
                ref: (el) => {
                  if (el) msgRefs.current.set(msg.seq, el);
                  else msgRefs.current.delete(msg.seq);
                },
                className: `sw-msg-row${highlightSeq === msg.seq ? " sw-msg-highlight" : ""}`,
                children: [
                  isHumanOrSystem ? /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
                    "div",
                    {
                      className: `sw-bee-tile sw-bee-tile-sm ${msg.authorRole === "human" ? "sw-avatar-human" : "sw-avatar-system"}`,
                      "aria-hidden": "true",
                      children: msg.authorRole === "human" ? "我" : "系"
                    }
                  ) : /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
                    "div",
                    {
                      className: `sw-bee-tile sw-bee-tile-sm${isQueenMsg ? " sw-bee-tile-queen" : ""}`,
                      style: getBeeTileStyle(msg.author, isQueenMsg),
                      "aria-hidden": "true",
                      children: /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(PixelBee, { name: msg.author, isQueen: isQueenMsg, state: authorBeeState, scale: 1 })
                    }
                  ),
                  /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-msg-body", children: [
                    /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-msg-head", children: [
                      /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-msg-author", children: msg.author }),
                      /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: rolePillClass(msg.authorRole), children: AUTHOR_ROLE_LABEL[msg.authorRole] }),
                      msg.mentions.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { className: "sw-msg-to", children: [
                        "→ ",
                        msg.mentions.slice(0, 3).map((m) => `@${m}`).join(" "),
                        msg.mentions.length > 3 ? ` +${msg.mentions.length - 3}` : ""
                      ] }),
                      msg.tag !== "note" && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: tagPillClass(msg.tag), children: TAG_LABEL2[msg.tag] }),
                      msg.channel && msg.channel !== "main" && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { className: "sw-msg-channel", children: [
                        "#",
                        msg.channel
                      ] }),
                      /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { className: "sw-msg-meta-right", children: [
                        /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(
                          "button",
                          {
                            type: "button",
                            className: "sw-seq-btn",
                            title: `引用消息 #${msg.seq}`,
                            onClick: () => {
                              setDraft((prev) => `${prev}${prev && !prev.endsWith(" ") ? " " : ""}#${msg.seq} `);
                              draftRef.current?.focus();
                            },
                            children: [
                              "#",
                              msg.seq
                            ]
                          }
                        ),
                        /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-msg-time", children: formatTime2(msg.ts) })
                      ] })
                    ] }),
                    /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("p", { className: "sw-msg-text", children: renderRichMessage(shownText, handleJumpSeq) }),
                    isLong && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
                      "button",
                      {
                        type: "button",
                        className: "sw-link-btn sw-msg-expand",
                        onClick: () => {
                          setExpandedMsgs((prev) => {
                            const next = new Set(prev);
                            if (next.has(msg.seq)) next.delete(msg.seq);
                            else next.add(msg.seq);
                            return next;
                          });
                        },
                        children: isExpanded ? "收起" : "展开全文"
                      }
                    ),
                    msg.screenshots.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("div", { className: "sw-shot-links", children: msg.screenshots.map((shot) => /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(
                      "button",
                      {
                        type: "button",
                        className: "sw-shot-link-btn",
                        title: `在总览画廊中查看截图：${shot}`,
                        onClick: () => setMainTab("overview"),
                        children: [
                          "截图：",
                          shortenPath4(shot)
                        ]
                      },
                      shot
                    )) })
                  ] })
                ]
              },
              `${msg.handoffId}-${msg.seq}`
            );
          })
        ] })
      ] }),
      mainTab === "members" && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-roster-wrap", children: [
        /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-search-box", children: [
          /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(SearchIcon, {}),
          /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
            "input",
            {
              type: "search",
              value: memberQuery,
              "aria-label": "搜索成员",
              placeholder: "搜索成员名、角色或模型…",
              onChange: (e) => setMemberQuery(e.target.value)
            }
          )
        ] }),
        visibleMembers.length === 0 && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("div", { className: "sw-thread-empty", children: "暂无匹配成员" }),
        coordinatorMembers.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-roster-group", children: [
          /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("div", { className: "sw-roster-group-head", children: "蜂王协调者" }),
          /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("div", { className: "sw-member-grid", children: coordinatorMembers.map(renderMemberRow) })
        ] }),
        workingMembers.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-roster-group", children: [
          /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-roster-group-head", children: [
            "活跃执行 (",
            workingMembers.length,
            ")"
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("div", { className: "sw-member-grid", children: workingMembers.map(renderMemberRow) })
        ] }),
        idleMembers.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-roster-group", children: [
          /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-roster-group-head", children: [
            "待命停驻 (",
            idleMembers.length,
            ")"
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("div", { className: "sw-member-grid", children: idleMembers.map(renderMemberRow) })
        ] }),
        retiredMembers.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-roster-group", children: [
          /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(
            "button",
            {
              type: "button",
              className: "sw-roster-retired-toggle",
              "aria-expanded": showRetired,
              onClick: () => setShowRetired((v) => !v),
              children: [
                /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(ChevronIcon, { open: showRetired }),
                /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { children: [
                  "已终止 (",
                  retiredMembers.length,
                  ")"
                ] })
              ]
            }
          ),
          /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("div", { className: "sw-member-grid", hidden: !showRetired, children: retiredMembers.map(renderMemberRow) })
        ] })
      ] }),
      mainTab === "hive" && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
        HiveDagView,
        {
          state,
          board: mergedBoard,
          defaultView: "hive",
          liveTelemetry: telemetry?.workers,
          shadowVerify,
          onOpenSession: handleOpenWorkerSessionById,
          onBoostTask: handleBoostTask,
          onBoostMember: handleBoostMember,
          onJumpSeq: handleJumpSeq,
          onFilterMember: handleFilterMember,
          onPreviewLand: (member) => setLandTarget(member),
          onSteerMember: handleSteerFromHive,
          compact: true
        }
      )
    ] }),
    mainTab === "board" && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("footer", { className: "sw-composer", children: isFinished ? /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { className: "sw-composer-hint", children: [
      "本次协作",
      state.status === "done" ? "已完成" : "已终止",
      "，公共板处于只读归档状态。输入 /handoff <目标> 可发起新一轮协作。"
    ] }) : /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(import_jsx_runtime7.Fragment, { children: [
      /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-quick-mentions", children: [
        /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("button", { type: "button", className: "sw-quick-chip", onClick: () => handleInsertMention("coordinator"), children: "@coordinator" }),
        /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("button", { type: "button", className: "sw-quick-chip", onClick: () => handleInsertMention("all"), children: "@all" }),
        activeMembers.filter((m) => m.role !== "coordinator").map((m) => /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("button", { type: "button", className: "sw-quick-chip", onClick: () => handleInsertMention(m.name), children: [
          "@",
          m.name
        ] }, m.name))
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "sw-composer-box", children: [
        /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
          "textarea",
          {
            ref: draftRef,
            value: draft,
            "aria-label": "在公共消息板发送人工插话",
            placeholder: "在公共板插话（例如：@coordinator 请先优先验收测试模块）",
            onChange: (e) => setDraft(e.target.value),
            onKeyDown: (e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                handleSendHuman();
              }
            }
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)(
          "button",
          {
            type: "button",
            className: "sw-btn-primary",
            disabled: !draft.trim() || busyKey !== null,
            onClick: handleSendHuman,
            children: [
              /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(SendIcon, {}),
              "发送"
            ]
          }
        )
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { className: "sw-composer-hint", children: "Ctrl+Enter 发送 · 使用 @成员 精准唤醒，点击 #seq 可引用或跳转 · Alt+1~4 切换视图" })
    ] }) }),
    landTarget && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
      LandDiffModal,
      {
        open: true,
        sessionId,
        workerName: landTarget.name,
        workerRole: landTarget.role === "coordinator" ? void 0 : landTarget.role,
        workerAgentRuntime: landTarget.agentRuntime,
        workerAgentEnv: landTarget.agentEnv,
        workspacePath: landTarget.workspacePath,
        ownedPaths: landTarget.ownedPaths,
        request: landDiffRequest,
        shadowVerify,
        onClose: () => setLandTarget(null),
        onLanded: handleLanded,
        onSteerSent: (workerName) => setNotice(`已发回 @${workerName} 自动消解冲突。`)
      }
    ),
    envDrawerOpen && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
      EnvDrawer,
      {
        open: true,
        sessionId,
        request: envDrawerRequest,
        liveTelemetry: telemetry,
        defaultTab: envDrawerTab,
        onClose: () => setEnvDrawerOpen(false),
        onPresetApplied: (pid) => setNotice(`已切换路由预设：${pid}`)
      }
    )
  ] });
}
var inject = ["slots", "sidebarRightTabs", "sidebarRight", "connection"];
function apply(ctx) {
  let sessionsRef;
  let uiWorkspaceRef;
  const sessionsListeners = /* @__PURE__ */ new Set();
  const autoOpenedHandoffs = /* @__PURE__ */ new Set();
  const lastSeenActiveBySession = /* @__PURE__ */ new Map();
  const telemetryStore = createTelemetryStore();
  ctx.effect(() => () => {
    telemetryStore.dispose();
  }, "dsh-swarm: telemetry SSE store");
  const notifySessionsChange = () => {
    for (const listener of sessionsListeners) listener();
  };
  const request = async (method, params, signal) => {
    const res = await ctx.connection.rpc.call(RPC_CHANNEL, method, params, signal);
    if (!res.ok) throw new Error(res.error.message);
    return res.value;
  };
  const openTab = (sessionId) => {
    ctx.sidebarRight.openTabIn(sessionId, TAB_KIND);
  };
  const bridges = {
    request,
    getSessions: () => sessionsRef,
    getUiWorkspace: () => uiWorkspaceRef,
    openTab,
    subscribeSessionsChange: (listener) => {
      sessionsListeners.add(listener);
      return () => {
        sessionsListeners.delete(listener);
      };
    },
    subscribeTelemetry: telemetryStore.subscribe,
    getTelemetrySnapshot: telemetryStore.getSnapshot,
    prefillComposer: (_sessionId, text) => prefillHostComposer(text),
    focusComposer: () => focusHostComposer()
  };
  ctx.effect(
    () => ctx.sidebarRightTabs.register({
      id: PLUGIN_ID2,
      kind: TAB_KIND,
      priority: "extension",
      title: () => "蜂群协作",
      guide: [
        {
          id: TAB_KIND,
          order: 56,
          title: () => "蜂群协作",
          description: () => "Swarm · Boost · Teamwork 多代理协同看板",
          icon: SwarmIcon
        }
      ]
    }),
    "dsh-swarm: sidebar tab"
  );
  ctx.slots.inject(
    "sidebar.right.pane.tab",
    () => ctx.slots.register(
      { name: "sidebar.right.pane.tab", key: PLUGIN_ID2 },
      (props) => {
        const sessionId = String(props.sessionId ?? "");
        return /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(SwarmPanel, { sessionId, bridges }, sessionId);
      }
    )
  );
  ctx.slots.inject(
    "conversation.session.header.actions",
    () => ctx.slots.register(
      { name: "conversation.session.header.actions", id: PLUGIN_ID2, order: 55 },
      (props) => {
        const sessionId = String(props.sessionId ?? "");
        return /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
          "button",
          {
            type: "button",
            title: "蜂群协作",
            "aria-label": "蜂群协作",
            onClick: () => openTab(sessionId),
            style: {
              display: "inline-flex",
              alignItems: "center",
              padding: 5,
              color: "inherit",
              border: 0,
              background: "transparent",
              cursor: "pointer"
            },
            children: /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(SwarmIcon, { size: 17 })
          }
        );
      }
    )
  );
  const disposeSurfaces = registerSwarmSurfaces(ctx, {
    request,
    openTab,
    getSessions: () => sessionsRef,
    subscribeSessionsChange: bridges.subscribeSessionsChange,
    focusComposer: bridges.focusComposer,
    useLiveTelemetry: (sessionId, enabled = true) => useLiveTelemetry(bridges, sessionId, enabled),
    useSwarmSummary: (sessionId) => useSessionProjection(bridges, sessionId, SUMMARY_PROJECTION_KEY2)
  });
  ctx.effect(() => disposeSurfaces, "dsh-swarm: native surfaces");
  ctx.inject(["commandUi"], (raw) => {
    const scope = raw;
    scope.on("command/executed", (sessionId, cmd, result) => {
      if ((cmd === "handoff" || cmd === "swarm") && result.kind === "success") {
        openTab(sessionId);
      }
    });
  });
  ctx.inject(["sessions"], (raw) => {
    const scope = raw;
    const sessions = scope.sessions;
    if (!sessions) return;
    sessionsRef = sessions;
    notifySessionsChange();
    const checkAutoOpen = () => {
      const map = sessions.list.getSnapshot().projectionsBySession;
      if (!map) return;
      for (const [sid, entry] of Object.entries(map)) {
        const val = entry?.values?.[PROJECTION_KEY2];
        if (!val || val.status !== "active") continue;
        const key = `${sid}:${val.handoffId}`;
        if (lastSeenActiveBySession.get(sid) === val.handoffId) continue;
        lastSeenActiveBySession.set(sid, val.handoffId);
        if (!autoOpenedHandoffs.has(key)) {
          autoOpenedHandoffs.add(key);
          openTab(sid);
        }
      }
    };
    const off = sessions.list.subscribe(checkAutoOpen);
    const registerEffect = typeof scope.effect === "function" ? scope.effect.bind(scope) : ctx.effect.bind(ctx);
    registerEffect(() => () => {
      off();
      autoOpenedHandoffs.clear();
      lastSeenActiveBySession.clear();
      if (sessionsRef === sessions) {
        sessionsRef = void 0;
        notifySessionsChange();
      }
    }, "dsh-swarm: sessions projection bridge");
  });
  ctx.inject(["uiWorkspace"], (raw) => {
    const scope = raw;
    const ws = scope.uiWorkspace;
    if (!ws) return;
    uiWorkspaceRef = ws;
    const registerEffect = typeof scope.effect === "function" ? scope.effect.bind(scope) : ctx.effect.bind(ctx);
    registerEffect(() => () => {
      if (uiWorkspaceRef === ws) uiWorkspaceRef = void 0;
    }, "dsh-swarm: uiWorkspace bridge");
  });
}
return module.exports; }, meta: () => ({ stylesheets: { 'dsh-swarm.css': { text: () => "/* src/ui/tokens.css */\n/* ==========================================================================\n * dsh-swarm Visual Design Tokens & Shared Motion Primitives\n * Native to @deepseek-ai/dsh@0.3.0-rc.4 (Light + Dark + Custom Themes)\n *\n * Rules:\n * - Every custom property is strictly prefixed `--sw-*`.\n * - Every utility/primitive class is strictly prefixed `.sw-*`.\n * - Every keyframe is strictly prefixed `sw-*`.\n * - Zero bare element resets; zero collision with dsh (--dsw-* and --dsh-*) or LLMnotBook.\n * - Declared on `body` (and `.sw-scope`) because DSH defines `--dsw-alias-*`\n *   on `body` and `body[data-ds-dark-theme]`, inheriting downward.\n * ========================================================================== */\n\nbody,\n.sw-scope {\n  /* ------------------------------------------------------------------------\n   * 1. Surfaces & Elevation Layers (Google Antigravity Low-Chrome Monochrome)\n   * ------------------------------------------------------------------------ */\n  --sw-bg: var(--dsw-alias-bg-base, light-dark(#f7f7f8, #141517));\n  --sw-bg-sidebar: var(--dsw-specific-sidebar-fill, light-dark(#f7f7f8, #17181a));\n  --sw-bg-subtle: var(--dsw-alias-bg-module-platform, light-dark(#eff0f2, #232427));\n  --sw-bg-card: var(--dsw-alias-card-fill, light-dark(#ffffff, #1e1f22));\n  --sw-bg-card-hover: var(--dsw-alias-card-fill-hover, light-dark(#f4f5f6, #25272b));\n  --sw-bg-elevated: var(--dsw-alias-bg-layer-2, light-dark(#ffffff, #28292d));\n  --sw-bg-elevated-hi: var(--dsw-alias-bg-layer-3, light-dark(#ffffff, #313338));\n  --sw-secondary: light-dark(#e6e7e9, #2a2c30);\n  --sw-fill: color-mix(in srgb, var(--sw-fg) 6.5%, transparent);\n  --sw-line: light-dark(rgba(0, 0, 0, 0.08), rgba(255, 255, 255, 0.085));\n  --sw-card-border: light-dark(rgba(0, 0, 0, 0.095), rgba(255, 255, 255, 0.105));\n  --sw-bg-code: var(--dsw-alias-markdown-code-block, light-dark(#f4f5f7, #191a1d));\n  --sw-bg-inline-code: var(--dsw-alias-markdown-inline-code, light-dark(#eceef1, #27292d));\n  --sw-bg-glass: var(--dsw-specific-menu, light-dark(rgba(249, 250, 251, 0.84), rgba(30, 31, 35, 0.80)));\n  --sw-backdrop-glass: var(--dsw-menu-backdrop-filter, blur(24px) saturate(145%));\n  --sw-bg-menu: var(--dsw-alias-bg-layer-3, light-dark(#ffffff, #26272b));\n  --sw-border-menu: var(--dsw-alias-border-l3, light-dark(rgba(15, 17, 21, 0.12), rgba(255, 255, 255, 0.14)));\n  --sw-bg-mask: var(--dsw-alias-bg-mask-1, light-dark(rgba(15, 17, 21, 0.28), rgba(0, 0, 0, 0.54)));\n  --sw-bg-mask-photo: var(--dsw-alias-bg-mask-photo, #0b0c0e);\n\n  /* Interactive surface fills (Antigravity 5% / 9% monochrome tint scale) */\n  --sw-hover: var(--dsw-alias-interactive-bg-hover, light-dark(rgba(29, 31, 33, 0.05), rgba(255, 255, 255, 0.06)));\n  --sw-active: var(--dsw-alias-interactive-bg-active, light-dark(rgba(29, 31, 33, 0.09), rgba(255, 255, 255, 0.11)));\n  --sw-field: color-mix(in srgb, var(--sw-fg) 5.5%, transparent);\n\n  /* ------------------------------------------------------------------------\n   * 2. Foreground / Ink Hierarchy (WCAG AA+ across Light & Dark)\n   * ------------------------------------------------------------------------ */\n  --sw-fg: var(--dsw-alias-label-primary, light-dark(#0f1115, #f5f6f8));\n  --sw-fg-2: var(--dsw-alias-label-secondary, light-dark(#525860, #c8cdd4));\n  --sw-fg-muted: var(--dsw-alias-label-tertiary, light-dark(#727882, #9aa0a9));\n  --sw-fg-faint: var(--dsw-alias-label-caption, light-dark(#9fa6b0, #6d737d));\n  --sw-fg-on-accent: var(--dsw-alias-label-on-color, #ffffff);\n\n  /* High-contrast primary CTA (matches DSH Button.primary: deep ink in Light, crisp white in Dark) */\n  --sw-btn-primary-bg: var(--dsw-alias-button-primary-fill, light-dark(#0f1115, #f5f6f8));\n  --sw-btn-primary-hover: var(--dsw-alias-button-primary-hover, light-dark(#2b303a, #e2e5ea));\n  --sw-btn-primary-fg: var(--dsw-alias-label-primary-foreground, light-dark(#ffffff, #0f1115));\n\n  /* ------------------------------------------------------------------------\n   * 3. Borders, Hairlines & Shadows\n   * ------------------------------------------------------------------------ */\n  --sw-hairline: var(--dsh-hairline-width, 1px);\n  --sw-border-subtle: var(--dsw-alias-border-l1, light-dark(rgba(15, 17, 21, 0.055), rgba(255, 255, 255, 0.065)));\n  --sw-border: var(--dsw-alias-border-l2, light-dark(rgba(15, 17, 21, 0.095), rgba(255, 255, 255, 0.115)));\n  --sw-border-strong: var(--dsw-alias-border-l3, light-dark(rgba(15, 17, 21, 0.15), rgba(255, 255, 255, 0.18)));\n  --sw-border-focus: var(--dsw-alias-state-business-primary, light-dark(#4176e6, #7aaaff));\n\n  --sw-shadow-xs: 0 1px 2px 0 light-dark(rgba(15, 17, 21, 0.05), rgba(0, 0, 0, 0.30));\n  --sw-shadow-panel: var(\n    --dsw-elevation-panel,\n    0 0 0 0.5px var(--sw-border),\n    0 3px 10px 0 light-dark(rgba(15, 17, 21, 0.05), rgba(0, 0, 0, 0.34))\n  );\n  --sw-shadow-modal: var(\n    --dsw-elevation-prominent,\n    0 0 0 0.5px var(--sw-border-strong),\n    0 12px 36px 0 light-dark(rgba(15, 17, 21, 0.16), rgba(0, 0, 0, 0.56))\n  );\n  --sw-shadow-popover: 0 0 0 0.5px var(--sw-border-menu),\n    0 10px 28px -4px light-dark(rgba(15, 17, 21, 0.16), rgba(0, 0, 0, 0.58)),\n    0 3px 8px -2px light-dark(rgba(15, 17, 21, 0.08), rgba(0, 0, 0, 0.36));\n  --sw-shadow-glow: 0 0 0 3px color-mix(in srgb, var(--sw-accent) 18%, transparent);\n\n  /* ------------------------------------------------------------------------\n   * 4. Brand, Antigravity Botanical Hues & Honeycomb / Pixel-Bee Palette\n   * ------------------------------------------------------------------------ */\n  /* Primary interactive accent (Antigravity / DSH Azure) */\n  --sw-accent: var(--dsw-alias-state-business-primary, light-dark(#0b6bcb, #6cb6ff));\n  --sw-accent-soft: color-mix(in srgb, var(--sw-accent) 11%, transparent);\n  --sw-accent-border: color-mix(in srgb, var(--sw-accent) 26%, transparent);\n\n  /* Antigravity Native Botanical Status Hues (from styles.css & hive.css) */\n  --sw-ag-ok: light-dark(#4d843b, #7aae66);\n  --sw-ag-warn: light-dark(#a17c14, #d1ba43);\n  --sw-ag-bad: light-dark(#c53939, #e46c6c);\n  --sw-ag-info: light-dark(#007acc, #6cb6ff);\n\n  /* Queen Bee Tile & Warm Honeycomb Palette (from hive.js) */\n  --sw-queen-tile: #1c1b22;\n  --sw-queen-crown: #f7ce5b;\n  --sw-queen-crown-hi: #ffe9a6;\n  --sw-queen-crown-sh: #c98a2b;\n  --sw-queen-gem: #e4566a;\n  --sw-queen-pattern: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='28' height='24.25' viewBox='0 0 28 24.25'%3E%3Cpath d='M14 0l12.12 7v14l-12.12 7L1.88 21V7z' fill='none' stroke='rgba(255,255,255,0.085)' stroke-width='1.2'/%3E%3C/svg%3E\");\n  --sw-honey-cell: light-dark(#ffffff, #212226);\n  --sw-honey-cell-hub: light-dark(#fdf9ee, #24211c);\n  --sw-honey-stroke: light-dark(rgba(29, 31, 33, 0.12), rgba(255, 255, 255, 0.13));\n  --sw-honey-hub-stroke: light-dark(rgba(185, 137, 25, 0.36), rgba(247, 206, 91, 0.34));\n\n  /* Success / Done / Healthy Live Dot (harmonized to Antigravity botanical green) */\n  --sw-ok: light-dark(#3f7a2e, #7aae66);\n  --sw-ok-dot: light-dark(#63984f, #7aae66);\n  --sw-ok-soft: color-mix(in srgb, var(--sw-ok) 12%, transparent);\n  --sw-ok-border: color-mix(in srgb, var(--sw-ok) 28%, transparent);\n\n  /* Warning / Paused / Waiting-On / Stall (harmonized to Antigravity warm honey-gold) */\n  --sw-warn: light-dark(#9a6f0b, #d5be48);\n  --sw-warn-dot: light-dark(#bca136, #cab43e);\n  --sw-warn-soft: color-mix(in srgb, var(--sw-warn) 13%, transparent);\n  --sw-warn-border: color-mix(in srgb, var(--sw-warn) 30%, transparent);\n\n  /* Danger / Blocked / Error / Merge Conflict */\n  --sw-danger: light-dark(#c53939, #ea7070);\n  --sw-danger-dot: light-dark(#cb3d3d, #e46c6c);\n  --sw-danger-soft: color-mix(in srgb, var(--sw-danger) 11%, transparent);\n  --sw-danger-border: color-mix(in srgb, var(--sw-danger) 28%, transparent);\n\n  /* Info / Active In-Progress Task */\n  --sw-info: var(--sw-accent);\n  --sw-info-soft: var(--sw-accent-soft);\n  --sw-info-border: var(--sw-accent-border);\n\n  /* Boost / Verifying / High-Reasoning Escalation (Violet + Warm Amber sheen) */\n  --sw-boost: light-dark(#6d28d9, #b794ff);\n  --sw-boost-amber: light-dark(#c27803, #fbbf24);\n  --sw-boost-soft: color-mix(in srgb, var(--sw-boost) 12%, transparent);\n  --sw-boost-border: color-mix(in srgb, var(--sw-boost) 32%, transparent);\n  --sw-boost-gradient: linear-gradient(\n    135deg,\n    color-mix(in srgb, var(--sw-boost) 15%, transparent),\n    color-mix(in srgb, var(--sw-boost-amber) 13%, transparent)\n  );\n\n  /* Phase C: Real-Time Telemetry Pulse & Inline Activity Stream */\n  --sw-telemetry: light-dark(#0284c7, #38bdf8);\n  --sw-telemetry-dot: light-dark(#0ea5e9, #38bdf8);\n  --sw-telemetry-soft: color-mix(in srgb, var(--sw-telemetry) 11%, transparent);\n  --sw-telemetry-border: color-mix(in srgb, var(--sw-telemetry) 28%, transparent);\n  --sw-telemetry-ring: color-mix(in srgb, var(--sw-telemetry) 36%, transparent);\n\n  /* Phase C: Token / KV-Cache Hit / Cost & Budget Circuit-Breaker Meter */\n  --sw-meter-bg: var(--sw-bg-subtle);\n  --sw-meter-track: color-mix(in srgb, var(--sw-fg) 9%, transparent);\n  --sw-meter-cache: var(--sw-ok);\n  --sw-meter-cache-soft: var(--sw-ok-soft);\n  --sw-meter-input: var(--sw-accent);\n  --sw-meter-boost: var(--sw-boost);\n  --sw-meter-budget-ok: var(--sw-ok);\n  --sw-meter-budget-warn: var(--sw-warn);\n  --sw-meter-budget-crit: var(--sw-danger);\n\n  /* Phase C: Human-in-the-Loop Attention (grill-me Clarification & 60s Approval Banner) */\n  --sw-attention: light-dark(#c2410c, #fb923c);\n  --sw-attention-dot: light-dark(#ea580c, #fb923c);\n  --sw-attention-soft: color-mix(in srgb, var(--sw-attention) 12%, transparent);\n  --sw-attention-border: color-mix(in srgb, var(--sw-attention) 32%, transparent);\n  --sw-attention-gradient: linear-gradient(\n    135deg,\n    color-mix(in srgb, var(--sw-attention) 15%, var(--sw-bg-card)),\n    color-mix(in srgb, var(--sw-warn) 10%, var(--sw-bg-card))\n  );\n\n  /* Phase C: Verified Shadow Integration Queue Progress Bar */\n  --sw-verify: light-dark(#4f46e5, #818cf8);\n  --sw-verify-soft: color-mix(in srgb, var(--sw-verify) 12%, transparent);\n  --sw-verify-border: color-mix(in srgb, var(--sw-verify) 30%, transparent);\n  --sw-verify-stripe: repeating-linear-gradient(\n    -45deg,\n    color-mix(in srgb, var(--sw-verify) 18%, transparent) 0 8px,\n    color-mix(in srgb, var(--sw-verify) 7%, transparent) 8px 16px\n  );\n  --sw-shadow-verify: var(--sw-verify);\n  --sw-shadow-verify-soft: var(--sw-verify-soft);\n  --sw-shadow-verify-border: var(--sw-verify-border);\n\n  /* Phase C: File Scope / Build-Artifact Warnings & Reversible Unland Badges */\n  --sw-file-scope-warn-fg: var(--sw-warn);\n  --sw-file-scope-warn-bg: var(--sw-warn-soft);\n  --sw-file-scope-warn-border: var(--sw-warn-border);\n  --sw-file-artifact-fg: var(--sw-fg-muted);\n  --sw-file-artifact-bg: var(--sw-bg-subtle);\n  --sw-file-artifact-border: var(--sw-border-strong);\n  --sw-unland: light-dark(#be123c, #fb7185);\n  --sw-unland-soft: color-mix(in srgb, var(--sw-unland) 11%, transparent);\n  --sw-unland-border: color-mix(in srgb, var(--sw-unland) 28%, transparent);\n\n  /* ------------------------------------------------------------------------\n   * 5. Semantic Role Colors (Hive Hexes, Roster Badges, DAG Owners, Board)\n   * ------------------------------------------------------------------------ */\n  /* 协调者 (Coordinator) — Sovereign Gold */\n  --sw-role-coord: light-dark(#a16207, #f5c04f);\n  --sw-role-coord-fill: light-dark(#d99b1e, #e5ad3b);\n  --sw-role-coord-soft: color-mix(in srgb, var(--sw-role-coord-fill) 13%, transparent);\n  --sw-role-coord-border: color-mix(in srgb, var(--sw-role-coord-fill) 34%, transparent);\n\n  /* 执行者 (Worker) — DeepSeek Sky Blue */\n  --sw-role-worker: light-dark(#1d5ed8, #78aeff);\n  --sw-role-worker-fill: light-dark(#3b82f6, #60a5fa);\n  --sw-role-worker-soft: color-mix(in srgb, var(--sw-role-worker-fill) 12%, transparent);\n  --sw-role-worker-border: color-mix(in srgb, var(--sw-role-worker-fill) 30%, transparent);\n\n  /* 验证者 (Verifier) — Crisp Emerald */\n  --sw-role-verifier: light-dark(#15803d, #4ed17e);\n  --sw-role-verifier-fill: light-dark(#16a34a, #4ade80);\n  --sw-role-verifier-soft: color-mix(in srgb, var(--sw-role-verifier-fill) 12%, transparent);\n  --sw-role-verifier-border: color-mix(in srgb, var(--sw-role-verifier-fill) 30%, transparent);\n\n  /* 攻坚专家 (Critic / Boost) — Royal Violet */\n  --sw-role-critic: light-dark(#6d28d9, #b794ff);\n  --sw-role-critic-fill: light-dark(#7c3aed, #a78bfa);\n  --sw-role-critic-soft: color-mix(in srgb, var(--sw-role-critic-fill) 13%, transparent);\n  --sw-role-critic-border: color-mix(in srgb, var(--sw-role-critic-fill) 32%, transparent);\n\n  /* 人工 (Human) — Crisp Teal-Cyan */\n  --sw-role-human: light-dark(#0e7490, #5eead4);\n  --sw-role-human-soft: color-mix(in srgb, var(--sw-role-human) 12%, transparent);\n  --sw-role-human-border: color-mix(in srgb, var(--sw-role-human) 28%, transparent);\n\n  /* 系统 (System) — Quiet Slate */\n  --sw-role-system: var(--sw-fg-muted);\n  --sw-role-system-soft: var(--sw-bg-subtle);\n  --sw-role-system-border: var(--sw-border);\n\n  /* ------------------------------------------------------------------------\n   * 6. Unified Diff Palette (Aligned with DSH FileDiff Tokens)\n   * ------------------------------------------------------------------------ */\n  --sw-diff-add-bg: var(--dsw-alias-file-diff-added-bg, light-dark(rgb(230, 244, 231), rgb(31, 49, 36)));\n  --sw-diff-add-gutter: var(--dsw-alias-file-diff-added-gutter, light-dark(rgb(237, 247, 237), rgb(19, 32, 22)));\n  --sw-diff-add-fg: var(--dsw-alias-file-diff-added-marker, light-dark(rgb(1, 138, 55), rgb(78, 209, 126)));\n  --sw-diff-del-bg: var(--dsw-alias-file-diff-deleted-bg, light-dark(rgb(252, 230, 226), rgb(60, 31, 27)));\n  --sw-diff-del-gutter: var(--dsw-alias-file-diff-deleted-gutter, light-dark(rgb(253, 236, 233), rgb(40, 19, 14)));\n  --sw-diff-del-fg: var(--dsw-alias-file-diff-deleted-marker, light-dark(rgb(186, 39, 35), rgb(250, 102, 98)));\n  --sw-diff-hunk-bg: color-mix(in srgb, var(--sw-accent) 9%, var(--sw-bg-code));\n  --sw-diff-hunk-fg: var(--sw-accent);\n\n  /* ------------------------------------------------------------------------\n   * 7. Backward-Compatibility Aliases (for legacy style.css selectors)\n   * ------------------------------------------------------------------------ */\n  --sw-edge: var(--sw-border);\n  --sw-edge-strong: var(--sw-border-strong);\n  --sw-quiet: var(--sw-fg-muted);\n  --sw-surface: var(--sw-bg-subtle);\n\n  /* ------------------------------------------------------------------------\n   * 8. Typography (Chinese-first, DirectWrite & CoreText Tuned)\n   * Note: Mono stack deliberately avoids bare `monospace` tail so Windows CJK\n   * never falls back to SimSun. Weights stay on 400/500/600 to prevent jitter.\n   * ------------------------------------------------------------------------ */\n  --sw-font-sans: var(\n    --dsw-font-family,\n    'PingFang SC', 'Microsoft YaHei UI', 'Microsoft YaHei', 'Noto Sans SC',\n    'Hiragino Sans GB', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif\n  );\n  --sw-font-mono: var(\n    --ds-font-family-code,\n    'SF Mono', 'JetBrains Mono', 'Fira Code', Consolas, Menlo,\n    'PingFang SC', 'Microsoft YaHei UI'\n  );\n\n  --sw-text-2xs: 11px;\n  --sw-text-xs: 12px;\n  --sw-text-sm: 13px;\n  --sw-text-md: 14px;\n  --sw-text-lg: 15px;\n\n  --sw-leading-tight: 1.35;\n  --sw-leading-normal: 1.5;\n  --sw-leading-relaxed: 1.6;\n\n  --sw-weight-normal: 400;\n  --sw-weight-medium: 500;\n  --sw-weight-semibold: 600;\n\n  /* ------------------------------------------------------------------------\n   * 9. Spacing Scale (4px harmonic grid) & Radii (DSH Superellipse Scale)\n   * ------------------------------------------------------------------------ */\n  --sw-space-1: 4px;\n  --sw-space-2: 8px;\n  --sw-space-3: 12px;\n  --sw-space-4: 16px;\n  --sw-space-5: 20px;\n  --sw-space-6: 24px;\n\n  --sw-radius-xs: var(--dsw-radius-xs, 4px);\n  --sw-radius-sm: var(--dsw-radius-sm, 8px);\n  --sw-radius-md: var(--dsw-radius-md, 12px);\n  --sw-radius-lg: var(--dsw-radius-lg, 16px);\n  --sw-radius-xl: var(--dsw-radius-xl, 20px);\n  --sw-radius-pill: 999px;\n\n  /* ------------------------------------------------------------------------\n   * 10. Motion, Focus & Layering\n   * ------------------------------------------------------------------------ */\n  --sw-ease: var(--ds-ease-in-out, cubic-bezier(0.4, 0, 0.2, 1));\n  --sw-ease-spring: cubic-bezier(0.22, 1, 0.36, 1);\n  --sw-dur-fast: 120ms;\n  --sw-dur-base: 180ms;\n  --sw-dur-slow: 280ms;\n\n  --sw-focus-ring: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--sw-border-focus));\n\n  --sw-z-sticky: 10;\n  --sw-z-popover: 40;\n  --sw-z-drawer: 60;\n  --sw-z-modal: 1000;\n  --sw-z-lightbox: 1020;\n\n  /* Phase D: CC Switch 3-State Circuit Breaker & Mira Runtime / Triage Tokens */\n  --sw-circuit-closed: var(--sw-ok-dot);\n  --sw-circuit-half: var(--sw-warn-dot);\n  --sw-circuit-open: var(--sw-danger-dot);\n  --sw-runtime-bg: var(--sw-fill);\n  --sw-runtime-border: var(--sw-line);\n  --sw-runtime-wsl-bg: color-mix(in srgb, var(--sw-ag-info) 10%, var(--sw-fill));\n  --sw-runtime-wsl-border: color-mix(in srgb, var(--sw-ag-info) 24%, var(--sw-line));\n}\n\n/* Guarantee `light-dark()` resolves dark inside DSH dark theme even if a\n * standalone test harness toggles `body[data-ds-dark-theme]` directly, AND\n * keep a distinct Dark surface ladder: DSH maps both `--dsw-alias-bg-module-platform`\n * and `--dsw-alias-bg-layer-3` to `#353638` in Dark mode, so rebinding\n * `--sw-bg-subtle` to `--dsw-alias-bg-layer-1` (`#232324`) preserves crisp\n * contrast between segmented tab rails and active `--sw-bg-elevated-hi` pills. */\nbody[data-ds-dark-theme],\nbody[data-ds-dark-theme] .sw-scope {\n  --sw-bg-subtle: var(--dsw-alias-bg-layer-1, #232324);\n}\n\nbody[data-ds-dark-theme] :where(\n  .sw-scope,\n  .sw-panel,\n  .sw-dock,\n  .sw-dock-wrap,\n  .sw-cmd-card,\n  .sw-activity,\n  .sw-modal,\n  .sw-modal-root,\n  .sw-modal-backdrop,\n  .sw-lightbox-backdrop,\n  .sw-hive,\n  .sw-hive-root,\n  .sw-hv-root,\n  .sw-dag,\n  .sw-reel,\n  .sw-reel-root,\n  .sw-reel-lightbox,\n  .sw-drawer,\n  .sw-drawer-backdrop,\n  .sw-triage\n) {\n  color-scheme: dark;\n}\n\nbody:not([data-ds-dark-theme]) :where(\n  .sw-scope,\n  .sw-panel,\n  .sw-dock,\n  .sw-dock-wrap,\n  .sw-cmd-card,\n  .sw-activity,\n  .sw-modal,\n  .sw-modal-root,\n  .sw-modal-backdrop,\n  .sw-lightbox-backdrop,\n  .sw-hive,\n  .sw-hive-root,\n  .sw-hv-root,\n  .sw-dag,\n  .sw-reel,\n  .sw-reel-root,\n  .sw-reel-lightbox,\n  .sw-drawer,\n  .sw-drawer-backdrop,\n  .sw-triage\n) {\n  color-scheme: light;\n}\n\n/* ==========================================================================\n * Shared Tactile Keyframes (strictly `sw-*` prefixed)\n * ========================================================================== */\n\n@keyframes sw-pulse-ring {\n  0% {\n    transform: scale(1);\n    opacity: 0.55;\n  }\n  70%,\n  100% {\n    transform: scale(2.5);\n    opacity: 0;\n  }\n}\n\n@keyframes sw-pulse-dot {\n  0%,\n  100% {\n    opacity: 1;\n  }\n  50% {\n    opacity: 0.48;\n  }\n}\n\n@keyframes sw-edge-flow {\n  to {\n    stroke-dashoffset: -16;\n  }\n}\n\n@keyframes sw-fade-in {\n  from {\n    opacity: 0;\n  }\n  to {\n    opacity: 1;\n  }\n}\n\n@keyframes sw-rise-in {\n  from {\n    opacity: 0;\n    transform: translateY(6px);\n  }\n  to {\n    opacity: 1;\n    transform: translateY(0);\n  }\n}\n\n@keyframes sw-highlight-flash {\n  0% {\n    background: color-mix(in srgb, var(--sw-accent) 22%, var(--sw-bg-card));\n    border-color: var(--sw-accent);\n  }\n  100% {\n    background: var(--sw-bg-card);\n    border-color: var(--sw-border);\n  }\n}\n\n@keyframes sw-shimmer {\n  from {\n    background-position: 200% 0;\n  }\n  to {\n    background-position: -200% 0;\n  }\n}\n\n@keyframes sw-telemetry-breathe {\n  0%,\n  100% {\n    box-shadow: 0 0 0 0 var(--sw-telemetry-ring);\n  }\n  50% {\n    box-shadow: 0 0 0 4px transparent;\n  }\n}\n\n@keyframes sw-verify-march {\n  from {\n    background-position: 0 0;\n  }\n  to {\n    background-position: 22.6px 0;\n  }\n}\n\n@keyframes sw-menu-pop {\n  from {\n    opacity: 0;\n    transform: translateY(-3px) scale(0.98);\n  }\n  to {\n    opacity: 1;\n    transform: translateY(0) scale(1);\n  }\n}\n\n@keyframes sw-bee-flap-0 {\n  0%,\n  49.99% {\n    opacity: 1;\n  }\n  50%,\n  100% {\n    opacity: 0;\n  }\n}\n\n@keyframes sw-bee-flap-1 {\n  0%,\n  49.99% {\n    opacity: 0;\n  }\n  50%,\n  100% {\n    opacity: 1;\n  }\n}\n\n@keyframes sw-bee-bob {\n  0%,\n  100% {\n    transform: translateY(0);\n  }\n  50% {\n    transform: translateY(-2.5px);\n  }\n}\n\n@keyframes sw-hv-march {\n  to {\n    stroke-dashoffset: -8;\n  }\n}\n\n@keyframes sw-spin {\n  to {\n    transform: rotate(360deg);\n  }\n}\n\n@keyframes sw-drawer-in {\n  from {\n    opacity: 0;\n    transform: translateX(12px);\n  }\n  to {\n    opacity: 1;\n    transform: translateX(0);\n  }\n}\n\n/* ==========================================================================\n * Shared Lightweight Primitives (`.sw-*` only, DSH corner-shape safe)\n * ========================================================================== */\n\n.sw-tabular {\n  font-variant-numeric: tabular-nums;\n}\n\n/* Pair `corner-shape: round` with uncapped radii so DSH's global\n * `superellipse(1.5)` never squares off capsules or circular dots. */\n.sw-round {\n  border-radius: var(--sw-radius-pill);\n  corner-shape: round;\n}\n\n.sw-circle {\n  border-radius: 50%;\n  corner-shape: round;\n}\n\n.sw-glass {\n  background: var(--sw-bg-glass);\n  backdrop-filter: var(--sw-backdrop-glass);\n  -webkit-backdrop-filter: var(--sw-backdrop-glass);\n  box-shadow: var(--sw-shadow-panel);\n}\n\n.sw-sr-only {\n  position: absolute;\n  width: 1px;\n  height: 1px;\n  padding: 0;\n  margin: -1px;\n  overflow: hidden;\n  clip-path: inset(50%);\n  white-space: nowrap;\n  border: 0;\n}\n\n/* Live status dot primitive (working / waiting / paused / stopped / killed) */\n.sw-dot {\n  position: relative;\n  display: inline-block;\n  flex: none;\n  width: 7px;\n  height: 7px;\n  border-radius: 50%;\n  corner-shape: round;\n  background: var(--sw-fg-faint);\n}\n\n.sw-dot-working {\n  background: var(--sw-ok-dot);\n}\n\n.sw-dot-working::after {\n  content: '';\n  position: absolute;\n  inset: 0;\n  border-radius: 50%;\n  corner-shape: round;\n  background: var(--sw-ok-dot);\n  opacity: 0.5;\n  animation: sw-pulse-ring 2.2s var(--sw-ease-spring) infinite;\n  pointer-events: none;\n}\n\n.sw-dot-waiting {\n  background: transparent;\n  box-shadow: inset 0 0 0 1.5px var(--sw-accent);\n}\n\n.sw-dot-paused,\n.sw-dot-stopped {\n  background: var(--sw-warn-dot);\n}\n\n.sw-dot-killed {\n  background: var(--sw-fg-faint);\n  opacity: 0.55;\n}\n\n.sw-dot-telemetry {\n  background: var(--sw-telemetry-dot);\n}\n\n.sw-dot-telemetry::after {\n  content: '';\n  position: absolute;\n  inset: 0;\n  border-radius: 50%;\n  corner-shape: round;\n  background: var(--sw-telemetry-dot);\n  opacity: 0.48;\n  animation: sw-pulse-ring 1.9s var(--sw-ease-spring) infinite;\n  pointer-events: none;\n}\n\n.sw-dot-attention {\n  background: var(--sw-attention-dot);\n}\n\n.sw-dot-attention::after {\n  content: '';\n  position: absolute;\n  inset: 0;\n  border-radius: 50%;\n  corner-shape: round;\n  background: var(--sw-attention-dot);\n  opacity: 0.52;\n  animation: sw-pulse-ring 1.7s var(--sw-ease-spring) infinite;\n  pointer-events: none;\n}\n\n/* Phase C semantic pills & bars (compose cleanly with `.sw-pill` at (0,2,0) specificity) */\n.sw-pill-telemetry,\n.sw-pill.sw-pill-telemetry {\n  background: var(--sw-telemetry-soft);\n  border-color: var(--sw-telemetry-border);\n  color: var(--sw-telemetry);\n}\n\n.sw-pill-attention,\n.sw-pill.sw-pill-attention {\n  background: var(--sw-attention-soft);\n  border-color: var(--sw-attention-border);\n  color: var(--sw-attention);\n}\n\n.sw-pill-verify,\n.sw-pill.sw-pill-verify {\n  background: var(--sw-verify-soft);\n  border-color: var(--sw-verify-border);\n  color: var(--sw-verify);\n}\n\n.sw-pill-unland,\n.sw-pill.sw-pill-unland {\n  background: var(--sw-unland-soft);\n  border-color: var(--sw-unland-border);\n  color: var(--sw-unland);\n}\n\n.sw-pill-scope-warn,\n.sw-pill.sw-pill-scope-warn {\n  background: var(--sw-file-scope-warn-bg);\n  border-color: var(--sw-file-scope-warn-border);\n  color: var(--sw-file-scope-warn-fg);\n}\n\n.sw-pill-artifact,\n.sw-pill.sw-pill-artifact {\n  background: var(--sw-file-artifact-bg);\n  border-color: var(--sw-file-artifact-border);\n  color: var(--sw-file-artifact-fg);\n}\n\n.sw-telemetry-pulse {\n  animation: sw-telemetry-breathe 2s var(--sw-ease) infinite;\n}\n\n.sw-verify-bar-active {\n  background-image: var(--sw-verify-stripe);\n  background-size: 22.6px 22.6px;\n  animation: sw-verify-march 0.9s linear infinite;\n}\n\n/* Role pill modifiers (compose with `.sw-pill`; (0,2,0) beats base `.sw-pill`\n * loaded later in `style.css` so semantic role colors always win cleanly). */\n.sw-pill-role-coordinator,\n.sw-pill.sw-pill-role-coordinator {\n  background: var(--sw-role-coord-soft);\n  border-color: var(--sw-role-coord-border);\n  color: var(--sw-role-coord);\n}\n\n.sw-pill-role-worker,\n.sw-pill.sw-pill-role-worker {\n  background: var(--sw-role-worker-soft);\n  border-color: var(--sw-role-worker-border);\n  color: var(--sw-role-worker);\n}\n\n.sw-pill-role-verifier,\n.sw-pill.sw-pill-role-verifier {\n  background: var(--sw-role-verifier-soft);\n  border-color: var(--sw-role-verifier-border);\n  color: var(--sw-role-verifier);\n}\n\n.sw-pill-role-critic,\n.sw-pill.sw-pill-role-critic {\n  background: var(--sw-boost-gradient);\n  border-color: var(--sw-role-critic-border);\n  color: var(--sw-role-critic);\n}\n\n.sw-pill-role-human,\n.sw-pill.sw-pill-role-human {\n  background: var(--sw-role-human-soft);\n  border-color: var(--sw-role-human-border);\n  color: var(--sw-role-human);\n}\n\n.sw-pill-role-system,\n.sw-pill.sw-pill-role-system {\n  background: var(--sw-role-system-soft);\n  border-color: var(--sw-role-system-border);\n  color: var(--sw-role-system);\n}\n\n/* ==========================================================================\n * Shared Progressive-Disclosure Overflow Menu Primitives (`.sw-menu-*`)\n * Used across `SwarmPanel` header, `成员与树` cards, and `HiveDagView` drawers.\n * ========================================================================== */\n\n.sw-menu-wrap {\n  position: relative;\n  display: inline-flex;\n  align-items: center;\n  flex: none;\n}\n\n.sw-menu-wrap-end {\n  margin-left: auto;\n}\n\n.sw-menu-trigger,\n.sw-scope .sw-menu-trigger {\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  width: 26px;\n  height: 26px;\n  padding: 0;\n  border-radius: var(--sw-radius-sm);\n  border: var(--sw-hairline) solid var(--sw-border);\n  background: var(--sw-bg-card);\n  color: var(--sw-fg-2);\n  font-family: var(--sw-font-sans);\n  font-size: var(--sw-text-sm);\n  font-weight: var(--sw-weight-semibold);\n  line-height: 1;\n  letter-spacing: 0.5px;\n  cursor: pointer;\n  flex: none;\n  transition: background-color var(--sw-dur-fast) var(--sw-ease),\n    border-color var(--sw-dur-fast) var(--sw-ease),\n    color var(--sw-dur-fast) var(--sw-ease);\n}\n\n.sw-menu-trigger:hover:not(:disabled),\n.sw-scope .sw-menu-trigger:hover:not(:disabled),\n.sw-menu-trigger[aria-expanded='true'],\n.sw-scope .sw-menu-trigger[aria-expanded='true'] {\n  background: var(--sw-bg-card-hover);\n  border-color: var(--sw-border-strong);\n  color: var(--sw-fg);\n}\n\n.sw-menu-trigger:focus-visible,\n.sw-scope .sw-menu-trigger:focus-visible {\n  outline: var(--sw-focus-ring);\n  outline-offset: 1px;\n}\n\n.sw-menu-popover {\n  position: absolute;\n  top: calc(100% + 5px);\n  right: 0;\n  z-index: var(--sw-z-popover);\n  min-width: 168px;\n  max-width: 244px;\n  padding: 4px;\n  display: flex;\n  flex-direction: column;\n  gap: 1px;\n  border-radius: var(--sw-radius-md);\n  border: var(--sw-hairline) solid var(--sw-border-menu);\n  background: var(--sw-bg-menu);\n  box-shadow: var(--sw-shadow-popover);\n  color: var(--sw-fg);\n  animation: sw-menu-pop var(--sw-dur-fast) var(--sw-ease-spring);\n}\n\n.sw-menu-popover[hidden] {\n  display: none !important;\n}\n\n.sw-menu-popover-left {\n  right: auto;\n  left: 0;\n}\n\n.sw-menu-popover-up {\n  top: auto;\n  bottom: calc(100% + 5px);\n}\n\n.sw-menu-item,\n.sw-scope .sw-menu-item {\n  display: flex;\n  align-items: center;\n  justify-content: flex-start;\n  gap: 7px;\n  width: 100%;\n  min-height: 28px;\n  padding: 5px 9px;\n  border: none;\n  border-radius: calc(var(--sw-radius-sm) - 2px);\n  background: transparent;\n  color: var(--sw-fg);\n  font-family: var(--sw-font-sans);\n  font-size: var(--sw-text-xs);\n  font-weight: var(--sw-weight-medium);\n  line-height: 1.35;\n  text-align: left;\n  white-space: nowrap;\n  cursor: pointer;\n  transition: background-color var(--sw-dur-fast) var(--sw-ease),\n    color var(--sw-dur-fast) var(--sw-ease);\n}\n\n.sw-menu-item svg,\n.sw-scope .sw-menu-item svg {\n  width: 14px;\n  height: 14px;\n  flex: none;\n}\n\n.sw-menu-item:hover:not(:disabled),\n.sw-scope .sw-menu-item:hover:not(:disabled),\n.sw-menu-item:focus-visible,\n.sw-scope .sw-menu-item:focus-visible {\n  background: var(--sw-hover);\n  outline: none;\n}\n\n.sw-menu-item:disabled,\n.sw-scope .sw-menu-item:disabled {\n  opacity: 0.45;\n  cursor: default;\n}\n\n.sw-menu-item-boost,\n.sw-scope .sw-menu-item-boost {\n  color: var(--sw-boost);\n}\n\n.sw-menu-item-boost:hover:not(:disabled),\n.sw-scope .sw-menu-item-boost:hover:not(:disabled),\n.sw-menu-item-boost:focus-visible,\n.sw-scope .sw-menu-item-boost:focus-visible {\n  background: var(--sw-boost-soft);\n}\n\n.sw-menu-item-unland,\n.sw-scope .sw-menu-item-unland {\n  color: var(--sw-unland);\n}\n\n.sw-menu-item-unland:hover:not(:disabled),\n.sw-scope .sw-menu-item-unland:hover:not(:disabled),\n.sw-menu-item-unland:focus-visible,\n.sw-scope .sw-menu-item-unland:focus-visible {\n  background: var(--sw-unland-soft);\n}\n\n.sw-menu-item-danger,\n.sw-scope .sw-menu-item-danger {\n  color: var(--sw-danger);\n}\n\n.sw-menu-item-danger:hover:not(:disabled),\n.sw-scope .sw-menu-item-danger:hover:not(:disabled),\n.sw-menu-item-danger:focus-visible,\n.sw-scope .sw-menu-item-danger:focus-visible {\n  background: var(--sw-danger-soft);\n}\n\n.sw-menu-sep {\n  height: 1px;\n  margin: 3px 4px;\n  background: var(--sw-border-subtle);\n  flex: none;\n}\n\n/* ==========================================================================\n * Antigravity Native Pixel-Bee Sprites, Worker Chips & Shimmer Primitives\n * ========================================================================== */\n\n.sw-bee-tile {\n  position: relative;\n  display: inline-grid;\n  place-items: center;\n  flex: none;\n  border-radius: 8px;\n  box-shadow: inset 0 0 0 1px var(--sw-card-border);\n  overflow: visible;\n}\n\n.sw-bee-tile-queen {\n  background-color: var(--sw-queen-tile);\n  background-image: var(--sw-queen-pattern);\n  box-shadow: inset 0 0 0 1px rgba(247, 206, 91, 0.28);\n}\n\n.sw-bee-tile-xs {\n  width: 24px;\n  height: 20px;\n  border-radius: 6px;\n}\n\n.sw-bee-tile-sm {\n  width: 32px;\n  height: 28px;\n  border-radius: 8px;\n}\n\n.sw-bee-tile-md {\n  width: 50px;\n  height: 44px;\n  border-radius: 10px;\n}\n\n.sw-bee-tile-lg {\n  width: 68px;\n  height: 58px;\n  border-radius: 11px;\n}\n\n.sw-bee-svg {\n  display: block;\n  flex: none;\n  shape-rendering: crispEdges;\n  image-rendering: pixelated;\n  overflow: visible;\n}\n\n.sw-bee-wing-f1 {\n  opacity: 0;\n}\n\n.sw-bee-working .sw-bee-wing-f0 {\n  animation: sw-bee-flap-0 0.2s steps(1, end) infinite;\n}\n\n.sw-bee-working .sw-bee-wing-f1 {\n  animation: sw-bee-flap-1 0.2s steps(1, end) infinite;\n}\n\n.sw-bee-waiting .sw-bee-wing-f0 {\n  animation: sw-bee-flap-0 0.9s steps(1, end) infinite;\n}\n\n.sw-bee-waiting .sw-bee-wing-f1 {\n  animation: sw-bee-flap-1 0.9s steps(1, end) infinite;\n}\n\n.sw-bee-bobbing {\n  animation: sw-bee-bob 1.25s ease-in-out infinite;\n}\n\n.sw-bee-killed {\n  filter: grayscale(1);\n  opacity: 0.45;\n}\n\n.sw-bee-corner-dot {\n  position: absolute;\n  right: -2px;\n  bottom: -2px;\n  width: 9px;\n  height: 9px;\n  border-radius: 50%;\n  corner-shape: round;\n  box-shadow: 0 0 0 2px var(--sw-bg-sidebar);\n  background: var(--sw-ok-dot);\n  z-index: 2;\n}\n\n.sw-bee-corner-dot-warn {\n  background: var(--sw-warn-dot);\n}\n\n.sw-bee-corner-dot-bad {\n  background: var(--sw-danger-dot);\n}\n\n/* Antigravity 1x (22x18) inline pixel-bee worker pill (.o2-wchip) */\n.sw-wchip {\n  display: inline-flex;\n  align-items: center;\n  gap: 4px;\n  height: 22px;\n  padding: 0 7px 0 3px;\n  border-radius: var(--sw-radius-pill);\n  corner-shape: round;\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-medium);\n  color: var(--sw-fg-2);\n  background: color-mix(in srgb, var(--sw-secondary) 78%, transparent);\n  white-space: nowrap;\n  flex: none;\n}\n\n/* Antigravity in-progress live activity shimmer (.animate-shimmer-text) */\n.sw-shimmer-text {\n  background: linear-gradient(\n    90deg,\n    var(--sw-fg-muted) 0%,\n    var(--sw-fg-muted) 32%,\n    var(--sw-fg) 48%,\n    var(--sw-fg-muted) 64%,\n    var(--sw-fg-muted) 100%\n  );\n  background-size: 220% 100%;\n  -webkit-background-clip: text;\n  background-clip: text;\n  color: transparent;\n  animation: sw-shimmer 2.1s linear infinite;\n}\n\n/* ==========================================================================\n * Phase D: CC Switch Circuit Dots, Runtime Micro-Badges, Env Drawer,\n * Mira 3-Stage \"Needs You\" Triage Inbox & 44px Choice Cards, Channels Bar\n * ========================================================================== */\n\n/* 3-state circuit breaker indicator dots */\n.sw-circuit-dot {\n  display: inline-block;\n  width: 7px;\n  height: 7px;\n  border-radius: 50%;\n  corner-shape: round;\n  flex: none;\n  background: var(--sw-circuit-closed);\n}\n\n.sw-circuit-dot-closed {\n  background: var(--sw-circuit-closed);\n}\n\n.sw-circuit-dot-half_open {\n  background: var(--sw-circuit-half);\n}\n\n.sw-circuit-dot-open {\n  background: var(--sw-circuit-open);\n}\n\n/* Low-chrome runtime / WSL2 source micro-badge (e.g. Claude, Codex, Claude · WSL) */\n.sw-runtime-chip {\n  display: inline-flex;\n  align-items: center;\n  gap: 4px;\n  height: 18px;\n  padding: 0 6px;\n  border-radius: 5px;\n  border: var(--sw-hairline) solid var(--sw-runtime-border);\n  background: var(--sw-runtime-bg);\n  color: var(--sw-fg-2);\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-medium);\n  line-height: 1;\n  white-space: nowrap;\n  flex: none;\n}\n\n.sw-runtime-chip-wsl {\n  background: var(--sw-runtime-wsl-bg);\n  border-color: var(--sw-runtime-wsl-border);\n  color: var(--sw-fg);\n}\n\n/* Slide-over Compute & Environment Drawer (.sw-drawer-*) */\n.sw-drawer-backdrop {\n  position: absolute;\n  inset: 0;\n  z-index: var(--sw-z-drawer);\n  background: var(--sw-bg-mask);\n  display: flex;\n  justify-content: flex-end;\n  animation: sw-fade-in var(--sw-dur-fast) var(--sw-ease);\n}\n\n.sw-drawer-backdrop[hidden] {\n  display: none !important;\n}\n\n.sw-drawer {\n  width: min(100%, 460px);\n  height: 100%;\n  display: flex;\n  flex-direction: column;\n  background: var(--sw-bg-sidebar);\n  border-left: var(--sw-hairline) solid var(--sw-card-border);\n  box-shadow: var(--sw-shadow-modal);\n  color: var(--sw-fg);\n  animation: sw-drawer-in var(--sw-dur-base) var(--sw-ease-spring);\n}\n\n.sw-drawer-head {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 8px;\n  padding: 12px 14px 0;\n}\n\n.sw-drawer-tabs {\n  display: flex;\n  gap: 16px;\n  padding: 4px 14px 0;\n  border-bottom: var(--sw-hairline) solid var(--sw-line);\n}\n\n.sw-drawer-tab,\n.sw-scope .sw-drawer-tab {\n  position: relative;\n  height: 32px;\n  padding: 0;\n  border: 0;\n  background: transparent;\n  color: var(--sw-fg-muted);\n  font-family: var(--sw-font-sans);\n  font-size: var(--sw-text-xs);\n  font-weight: var(--sw-weight-medium);\n  cursor: pointer;\n}\n\n.sw-drawer-tab[aria-selected='true'],\n.sw-scope .sw-drawer-tab[aria-selected='true'] {\n  color: var(--sw-fg);\n  font-weight: var(--sw-weight-semibold);\n}\n\n.sw-drawer-tab[aria-selected='true']::after {\n  content: '';\n  position: absolute;\n  left: 0;\n  right: 0;\n  bottom: -1px;\n  height: 2px;\n  border-radius: 2px 2px 0 0;\n  background: var(--sw-fg);\n}\n\n.sw-drawer-body {\n  flex: 1 1 auto;\n  min-height: 0;\n  overflow-y: auto;\n  padding: 12px 14px 20px;\n  display: flex;\n  flex-direction: column;\n  gap: 10px;\n}\n\n.sw-drawer-card {\n  padding: 10px 12px;\n  border-radius: 10px;\n  background: var(--sw-bg-card);\n  border: var(--sw-hairline) solid var(--sw-card-border);\n  display: flex;\n  flex-direction: column;\n  gap: 6px;\n}\n\n/* Mira 3-Stage \"Needs You\" Triage Inbox & 44px Thumb-Friendly Choice Cards */\n.sw-triage {\n  display: flex;\n  flex-direction: column;\n  gap: 8px;\n}\n\n.sw-triage:empty,\n.sw-triage[hidden] {\n  display: none !important;\n}\n\n.sw-triage-item {\n  padding: 10px 12px;\n  border-radius: 10px;\n  background: var(--sw-bg-card);\n  border: var(--sw-hairline) solid var(--sw-card-border);\n  display: flex;\n  flex-direction: column;\n  gap: 8px;\n}\n\n.sw-triage-stage-1 {\n  border-color: var(--sw-warn-border);\n  background: color-mix(in srgb, var(--sw-warn) 6%, var(--sw-bg-card));\n}\n\n.sw-triage-stage-2 {\n  border-color: var(--sw-danger-border);\n  background: color-mix(in srgb, var(--sw-danger) 5%, var(--sw-bg-card));\n}\n\n.sw-triage-stage-3 {\n  border-color: var(--sw-ok-border);\n  background: color-mix(in srgb, var(--sw-ok) 5%, var(--sw-bg-card));\n}\n\n.sw-choice-list {\n  display: flex;\n  flex-direction: column;\n  gap: 6px;\n}\n\n.sw-choice-card,\n.sw-scope .sw-choice-card {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 10px;\n  width: 100%;\n  min-height: 44px;\n  padding: 8px 11px;\n  border-radius: 8px;\n  border: var(--sw-hairline) solid var(--sw-card-border);\n  background: var(--sw-bg-card);\n  color: var(--sw-fg);\n  font-family: var(--sw-font-sans);\n  font-size: var(--sw-text-sm);\n  text-align: left;\n  cursor: pointer;\n  transition: background-color var(--sw-dur-fast) var(--sw-ease),\n    border-color var(--sw-dur-fast) var(--sw-ease);\n}\n\n.sw-choice-card:hover:not(:disabled),\n.sw-scope .sw-choice-card:hover:not(:disabled) {\n  background: var(--sw-bg-card-hover);\n  border-color: var(--sw-border-strong);\n}\n\n.sw-choice-card[aria-pressed='true'],\n.sw-choice-card[aria-checked='true'],\n.sw-scope .sw-choice-card[aria-pressed='true'],\n.sw-scope .sw-choice-card[aria-checked='true'] {\n  border-color: var(--sw-accent);\n  background: var(--sw-accent-soft);\n}\n\n/* Antigravity Progressive-Disclosure Channels Strip (.channel-tabs) */\n.sw-channels {\n  display: flex;\n  align-items: center;\n  gap: 4px;\n  overflow-x: auto;\n  scrollbar-width: none;\n}\n\n.sw-channels::-webkit-scrollbar {\n  display: none;\n}\n\n.sw-channel-tab,\n.sw-scope .sw-channel-tab {\n  flex: none;\n  display: inline-flex;\n  align-items: center;\n  gap: 5px;\n  height: 25px;\n  padding: 0 9px;\n  border: 0;\n  border-radius: 6px;\n  background: transparent;\n  color: var(--sw-fg-muted);\n  font-family: var(--sw-font-sans);\n  font-size: var(--sw-text-xs);\n  white-space: nowrap;\n  cursor: pointer;\n}\n\n.sw-channel-tab:hover,\n.sw-scope .sw-channel-tab:hover {\n  background: var(--sw-hover);\n  color: var(--sw-fg);\n}\n\n.sw-channel-tab-active,\n.sw-scope .sw-channel-tab-active {\n  background: var(--sw-fill);\n  color: var(--sw-fg);\n  font-weight: var(--sw-weight-medium);\n}\n\n.sw-msg-channel {\n  display: inline-flex;\n  align-items: center;\n  height: 18px;\n  padding: 0 6px;\n  border: 0;\n  border-radius: 9px;\n  corner-shape: round;\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-2xs);\n  background: var(--sw-accent-soft);\n  color: var(--sw-fg-2);\n  white-space: nowrap;\n}\n\n/* Accessibility: zero motion when user requests reduced motion */\n@media (prefers-reduced-motion: reduce) {\n  .sw-dot-working::after,\n  .sw-dot-telemetry::after,\n  .sw-dot-attention::after {\n    animation: none;\n    display: none;\n  }\n\n  .sw-bee-working .sw-bee-wing-f0,\n  .sw-bee-waiting .sw-bee-wing-f0 {\n    animation: none !important;\n    opacity: 1 !important;\n  }\n\n  .sw-bee-working .sw-bee-wing-f1,\n  .sw-bee-waiting .sw-bee-wing-f1 {\n    animation: none !important;\n    opacity: 0 !important;\n  }\n\n  .sw-shimmer-text {\n    animation: none !important;\n    background: none !important;\n    -webkit-background-clip: border-box;\n    background-clip: border-box;\n    color: var(--sw-fg-2);\n  }\n\n  .sw-panel,\n  .sw-panel *,\n  .sw-dock,\n  .sw-dock *,\n  .sw-dock-wrap,\n  .sw-dock-wrap *,\n  .sw-cmd-card,\n  .sw-cmd-card *,\n  .sw-activity,\n  .sw-activity *,\n  .sw-modal,\n  .sw-modal *,\n  .sw-modal-root,\n  .sw-modal-root *,\n  .sw-modal-backdrop,\n  .sw-modal-backdrop *,\n  .sw-lightbox-backdrop,\n  .sw-lightbox-backdrop *,\n  .sw-hive,\n  .sw-hive *,\n  .sw-hive-root,\n  .sw-hive-root *,\n  .sw-hv-root,\n  .sw-hv-root *,\n  .sw-dag,\n  .sw-dag *,\n  .sw-reel,\n  .sw-reel *,\n  .sw-reel-root,\n  .sw-reel-root *,\n  .sw-reel-lightbox,\n  .sw-reel-lightbox *,\n  .sw-drawer,\n  .sw-drawer *,\n  .sw-drawer-backdrop,\n  .sw-drawer-backdrop *,\n  .sw-triage,\n  .sw-triage * {\n    animation-duration: 0.01ms !important;\n    animation-iteration-count: 1 !important;\n    transition-duration: 0.01ms !important;\n    scroll-behavior: auto !important;\n  }\n}\n\n\n/* src/style.css */\n/* ==========================================================================\n * dsh-swarm Right-Sidebar 4-Tab Shell Styles\n * Visual language modeled 1:1 on Google Antigravity native `swarm_board`:\n * - Low-chrome monochrome skeleton, quiet text metadata, underline Tabs\n * - 2px hairline progress line, Goal Hero + Queen tile, embedded live mini-hive\n * - Borderless 32px+1fr hover chat rows, 50px+1fr pixel-bee member roster\n * Consumes design tokens strictly from `src/ui/tokens.css` (zero hex colors).\n * ========================================================================== */\n\n.sw-panel {\n  position: relative;\n  container-type: inline-size;\n  display: flex;\n  flex-direction: column;\n  height: 100%;\n  min-height: 0;\n  min-width: 0;\n  background: var(--sw-bg-sidebar);\n  color: var(--sw-fg);\n  font-family: var(--sw-font-sans);\n  font-size: var(--sw-text-sm);\n  line-height: 1.5;\n  letter-spacing: 0;\n  overflow-wrap: anywhere;\n}\n\n.sw-panel * {\n  box-sizing: border-box;\n  min-width: 0;\n  letter-spacing: 0;\n}\n\n:where(.sw-panel > .sw-header, .sw-panel > .sw-empty, .sw-panel > .sw-composer, .sw-section-head, .sw-btn-outline, .sw-btn-primary, .sw-icon-btn, .sw-search-box) svg {\n  width: 14px;\n  height: 14px;\n  flex: none;\n  stroke-width: 1.75;\n}\n\n:where(.sw-panel) button,\n:where(.sw-panel) input,\n:where(.sw-panel) textarea,\n:where(.sw-panel) select {\n  font: inherit;\n  color: inherit;\n}\n\n:where(.sw-panel) button {\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  gap: 5px;\n  cursor: pointer;\n  padding: 4px 9px;\n  background: transparent;\n  border: var(--sw-hairline) solid transparent;\n  border-radius: var(--sw-radius-sm);\n  transition: background-color var(--sw-dur-fast) var(--sw-ease),\n    border-color var(--sw-dur-fast) var(--sw-ease),\n    color var(--sw-dur-fast) var(--sw-ease);\n}\n\n:where(.sw-panel) button:hover:not(:disabled) {\n  background: var(--sw-hover);\n}\n\n:where(.sw-panel) button:disabled {\n  opacity: 0.45;\n  cursor: default;\n}\n\n.sw-panel :focus-visible {\n  outline: none;\n  box-shadow: var(--sw-focus-ring);\n}\n\n/* --------------------------------------------------------------------------\n * Antigravity Low-Chrome Sticky Header\n * -------------------------------------------------------------------------- */\n.sw-header {\n  position: relative;\n  z-index: calc(var(--sw-z-sticky) + 2);\n  padding: 12px 14px 8px;\n  background: var(--sw-bg-sidebar);\n  display: flex;\n  flex-direction: column;\n  gap: 5px;\n  flex: none;\n}\n\n.sw-header-top {\n  display: flex;\n  align-items: center;\n  gap: 8px;\n}\n\n.sw-title {\n  flex: 1;\n  margin: 0;\n  font-size: var(--sw-text-md);\n  font-weight: var(--sw-weight-semibold);\n  line-height: 1.3;\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n}\n\n.sw-ag-status {\n  display: inline-flex;\n  align-items: center;\n  gap: 5px;\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-medium);\n  color: var(--sw-fg-2);\n  white-space: nowrap;\n  flex: none;\n}\n\n.sw-ag-live-dot {\n  width: 7px;\n  height: 7px;\n  border-radius: 50%;\n  corner-shape: round;\n  flex: none;\n  background: var(--sw-fg-faint);\n}\n\n.sw-ag-live-dot-ok {\n  background: var(--sw-ag-ok);\n  animation: sw-pulse-dot 2s ease-in-out infinite;\n}\n\n.sw-ag-live-dot-warn {\n  background: var(--sw-ag-warn);\n}\n\n.sw-ag-live-dot-bad {\n  background: var(--sw-ag-bad);\n}\n\n.sw-ag-live-dot-done {\n  background: var(--sw-ag-ok);\n}\n\n.sw-header-meta {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  gap: 5px;\n  font-size: var(--sw-text-xs);\n  color: var(--sw-fg-muted);\n  font-variant-numeric: tabular-nums;\n  line-height: 1.35;\n}\n\n.sw-meta-btn {\n  display: inline !important;\n  padding: 0 2px !important;\n  border: none !important;\n  background: transparent !important;\n  border-radius: var(--sw-radius-xs) !important;\n  color: var(--sw-fg-2);\n  font-size: var(--sw-text-xs);\n  font-variant-numeric: tabular-nums;\n}\n\n.sw-meta-btn:hover:not(:disabled) {\n  background: var(--sw-hover) !important;\n  color: var(--sw-fg);\n}\n\n.sw-meta-warn {\n  color: var(--sw-ag-warn);\n  font-weight: var(--sw-weight-medium);\n}\n\n.sw-meta-crit {\n  color: var(--sw-ag-bad);\n  font-weight: var(--sw-weight-semibold);\n}\n\n.sw-hairline-progress {\n  width: 100%;\n  height: 2px;\n  margin-top: 2px;\n  border-radius: var(--sw-radius-pill);\n  corner-shape: round;\n  background: var(--sw-line);\n  overflow: hidden;\n}\n\n.sw-hairline-progress-fill {\n  height: 100%;\n  background: var(--sw-ag-ok);\n  border-radius: var(--sw-radius-pill);\n  corner-shape: round;\n  transition: width var(--sw-dur-base) var(--sw-ease);\n}\n\n.sw-controls {\n  display: inline-flex;\n  align-items: center;\n  gap: 4px;\n  flex: none;\n}\n\n.sw-btn-outline {\n  border-color: var(--sw-card-border) !important;\n  background: var(--sw-bg-card) !important;\n  font-size: var(--sw-text-xs);\n  font-weight: var(--sw-weight-medium);\n  padding: 3px 9px !important;\n  height: 26px;\n}\n\n.sw-btn-outline:hover:not(:disabled) {\n  border-color: var(--sw-border-strong) !important;\n  background: var(--sw-bg-card-hover) !important;\n}\n\n.sw-btn-primary {\n  background: var(--sw-btn-primary-bg) !important;\n  color: var(--sw-btn-primary-fg) !important;\n  font-weight: var(--sw-weight-medium);\n  font-size: var(--sw-text-xs);\n  padding: 3px 10px !important;\n  height: 26px;\n}\n\n.sw-btn-primary:hover:not(:disabled) {\n  background: var(--sw-btn-primary-hover) !important;\n}\n\n.sw-btn-danger {\n  color: var(--sw-danger) !important;\n  border-color: var(--sw-danger-border) !important;\n  background: transparent !important;\n  font-size: var(--sw-text-xs);\n  font-weight: var(--sw-weight-medium);\n  padding: 3px 9px !important;\n  height: 26px;\n}\n\n.sw-btn-danger:hover:not(:disabled) {\n  background: var(--sw-danger-soft) !important;\n}\n\n.sw-link-btn {\n  padding: 2px 4px !important;\n  border: none !important;\n  background: transparent !important;\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-medium);\n  color: var(--sw-accent) !important;\n  white-space: nowrap;\n}\n\n.sw-link-btn:hover:not(:disabled) {\n  background: var(--sw-accent-soft) !important;\n}\n\n/* Status & role pills (minimal quiet tint) */\n.sw-pill {\n  display: inline-flex;\n  align-items: center;\n  gap: 4px;\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-medium);\n  line-height: 1;\n  padding: 3px 6px;\n  border-radius: var(--sw-radius-pill);\n  corner-shape: round;\n  background: var(--sw-fill);\n  border: var(--sw-hairline) solid transparent;\n  color: var(--sw-fg-2);\n  white-space: nowrap;\n  font-variant-numeric: tabular-nums;\n}\n\n.sw-pill-accent {\n  background: var(--sw-accent-soft);\n  border-color: var(--sw-accent-border);\n  color: var(--sw-accent);\n}\n\n.sw-pill-ok {\n  background: var(--sw-ok-soft);\n  border-color: var(--sw-ok-border);\n  color: var(--sw-ok);\n}\n\n.sw-pill-warn {\n  background: var(--sw-warn-soft);\n  border-color: var(--sw-warn-border);\n  color: var(--sw-warn);\n}\n\n.sw-pill-danger {\n  background: var(--sw-danger-soft);\n  border-color: var(--sw-danger-border);\n  color: var(--sw-danger);\n}\n\n.sw-pill-boost {\n  background: var(--sw-boost-gradient);\n  border-color: var(--sw-boost-border);\n  color: var(--sw-boost);\n}\n\n/* Inline 2-step destructive confirmation bar */\n.sw-confirm-bar {\n  display: flex;\n  flex-direction: column;\n  gap: 6px;\n  padding: 8px 10px;\n  border-radius: var(--sw-radius-sm);\n  background: var(--sw-danger-soft);\n  border: var(--sw-hairline) solid var(--sw-danger-border);\n  animation: sw-fade-in var(--sw-dur-fast) var(--sw-ease);\n}\n\n.sw-confirm-text {\n  font-size: var(--sw-text-xs);\n  font-weight: var(--sw-weight-medium);\n  color: var(--sw-danger);\n}\n\n.sw-confirm-actions {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 5px;\n  justify-content: flex-end;\n}\n\n/* --------------------------------------------------------------------------\n * Antigravity Plain Underline 4-Tab Bar\n * -------------------------------------------------------------------------- */\n.sw-nav {\n  display: flex;\n  align-items: stretch;\n  gap: 18px;\n  height: 34px;\n  padding: 0 14px;\n  border-bottom: var(--sw-hairline) solid var(--sw-line);\n  background: var(--sw-bg-sidebar);\n  flex: none;\n  overflow-x: auto;\n  scrollbar-width: none;\n}\n\n.sw-nav::-webkit-scrollbar {\n  display: none;\n}\n\n.sw-nav-tab {\n  position: relative;\n  display: inline-flex !important;\n  align-items: center;\n  gap: 5px;\n  height: 100%;\n  padding: 0 !important;\n  border: none !important;\n  border-radius: 0 !important;\n  background: transparent !important;\n  color: var(--sw-fg-muted);\n  font-size: var(--sw-text-sm) !important;\n  font-weight: var(--sw-weight-medium);\n  white-space: nowrap;\n  flex: none;\n}\n\n.sw-nav-tab:hover:not([aria-selected='true']) {\n  color: var(--sw-fg-2);\n  background: transparent !important;\n}\n\n.sw-nav-tab[aria-selected='true'] {\n  color: var(--sw-fg) !important;\n  font-weight: var(--sw-weight-semibold);\n}\n\n.sw-nav-tab[aria-selected='true']::after {\n  content: '';\n  position: absolute;\n  left: 0;\n  right: 0;\n  bottom: -1px;\n  height: 2px;\n  border-radius: 2px 2px 0 0;\n  background: var(--sw-fg);\n}\n\n.sw-tab-count {\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-medium);\n  color: var(--sw-fg-faint);\n  font-variant-numeric: tabular-nums;\n}\n\n.sw-tab-count-warn {\n  padding: 1px 5px;\n  border-radius: var(--sw-radius-pill);\n  corner-shape: round;\n  background: var(--sw-warn-soft);\n  color: var(--sw-warn);\n}\n\n/* --------------------------------------------------------------------------\n * Attention, Shadow Verification & Feedback Banners\n * -------------------------------------------------------------------------- */\n.sw-attention-banner {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  gap: 8px;\n  margin: 8px 14px 0;\n  padding: 8px 10px;\n  border-radius: var(--sw-radius-sm);\n  background: var(--sw-attention-gradient);\n  border: var(--sw-hairline) solid var(--sw-attention-border);\n  font-size: var(--sw-text-xs);\n  color: var(--sw-fg);\n  animation: sw-fade-in var(--sw-dur-fast) var(--sw-ease);\n  flex: none;\n}\n\n.sw-attention-copy {\n  flex: 1;\n  min-width: 140px;\n  display: flex;\n  flex-direction: column;\n  gap: 2px;\n}\n\n.sw-attention-copy strong {\n  color: var(--sw-attention);\n  font-weight: var(--sw-weight-semibold);\n}\n\n.sw-attention-summary {\n  color: var(--sw-fg-2);\n  font-size: var(--sw-text-2xs);\n}\n\n.sw-attention-actions {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  gap: 5px;\n}\n\n.sw-verify-strip {\n  display: flex;\n  flex-direction: column;\n  gap: 4px;\n  margin: 8px 14px 0;\n  padding: 7px 10px;\n  border-radius: var(--sw-radius-sm);\n  border: var(--sw-hairline) solid var(--sw-verify-border);\n  background: var(--sw-verify-soft);\n  font-size: var(--sw-text-xs);\n  flex: none;\n}\n\n.sw-verify-strip-ok {\n  border-color: var(--sw-ok-border);\n  background: var(--sw-ok-soft);\n}\n\n.sw-verify-strip-failed {\n  border-color: var(--sw-danger-border);\n  background: var(--sw-danger-soft);\n}\n\n.sw-verify-head {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  gap: 6px;\n}\n\n.sw-verify-label {\n  font-weight: var(--sw-weight-semibold);\n  color: var(--sw-verify);\n}\n\n.sw-verify-strip-ok .sw-verify-label {\n  color: var(--sw-ok);\n}\n\n.sw-verify-strip-failed .sw-verify-label {\n  color: var(--sw-danger);\n}\n\n.sw-verify-toggle {\n  margin-left: auto;\n  font-size: var(--sw-text-2xs) !important;\n  padding: 2px 6px !important;\n  border-color: var(--sw-border) !important;\n}\n\n.sw-verify-summary {\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg-2);\n}\n\n.sw-verify-tail {\n  margin: 2px 0 0;\n  padding: 6px 8px;\n  max-height: 120px;\n  overflow: auto;\n  border-radius: var(--sw-radius-xs);\n  background: var(--sw-bg-code);\n  border: var(--sw-hairline) solid var(--sw-border-subtle);\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-2xs);\n  line-height: 1.4;\n  white-space: pre-wrap;\n}\n\n.sw-banner {\n  display: flex;\n  align-items: center;\n  gap: 6px;\n  margin: 8px 14px 0;\n  padding: 6px 10px;\n  border-radius: var(--sw-radius-sm);\n  font-size: var(--sw-text-xs);\n  border: var(--sw-hairline) solid transparent;\n  animation: sw-fade-in var(--sw-dur-fast) var(--sw-ease);\n  flex: none;\n}\n\n.sw-banner-error {\n  background: var(--sw-danger-soft);\n  border-color: var(--sw-danger-border);\n  color: var(--sw-danger);\n}\n\n.sw-banner-info {\n  background: var(--sw-accent-soft);\n  border-color: var(--sw-accent-border);\n  color: var(--sw-accent);\n}\n\n/* --------------------------------------------------------------------------\n * Scrollable Tab Body (flex: none on direct children prevents clip bug!)\n * -------------------------------------------------------------------------- */\n.sw-body {\n  flex: 1;\n  overflow-y: auto;\n  overscroll-behavior: contain;\n  padding: 12px 14px 16px;\n  display: flex;\n  flex-direction: column;\n  gap: 10px;\n}\n\n:where(.sw-body > *) {\n  flex: none;\n}\n\n/* Finished delivery banner */\n.sw-finish-card {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  gap: 8px;\n  padding: 10px 12px;\n  border-radius: var(--sw-radius-md);\n  background: var(--sw-ok-soft);\n  border: var(--sw-hairline) solid var(--sw-ok-border);\n}\n\n.sw-finish-copy {\n  flex: 1;\n  min-width: 150px;\n  display: flex;\n  flex-direction: column;\n  gap: 2px;\n  font-size: var(--sw-text-xs);\n  color: var(--sw-fg-2);\n}\n\n.sw-finish-copy strong {\n  color: var(--sw-ok);\n  font-size: var(--sw-text-sm);\n}\n\n/* Overview 1: Goal Hero Card (Antigravity `.o2-goal` + Queen Tile) */\n.sw-goal-card {\n  display: flex;\n  align-items: center;\n  gap: 12px;\n  padding: 12px 14px;\n  border-radius: var(--sw-radius-md);\n  background: var(--sw-bg-card);\n  border: var(--sw-hairline) solid var(--sw-card-border);\n}\n\n.sw-goal-copy {\n  flex: 1;\n  display: flex;\n  flex-direction: column;\n  gap: 3px;\n}\n\n.sw-goal-kicker {\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-semibold);\n  color: var(--sw-fg-muted);\n}\n\n.sw-goal-title {\n  margin: 0;\n  font-size: var(--sw-text-lg);\n  font-weight: var(--sw-weight-semibold);\n  line-height: 1.35;\n  color: var(--sw-fg);\n}\n\n.sw-goal-desc {\n  margin: 0;\n  font-size: var(--sw-text-sm);\n  line-height: 1.5;\n  color: var(--sw-fg-2);\n}\n\n/* Overview 2: Progress Ring + Embedded Live Mini-Hive Preview Card */\n.sw-overview-hive-card {\n  border-radius: var(--sw-radius-md);\n  background: var(--sw-bg-card);\n  border: var(--sw-hairline) solid var(--sw-card-border);\n  overflow: hidden;\n  display: flex;\n  flex-direction: column;\n}\n\n.sw-overview-hive-head {\n  display: flex;\n  align-items: center;\n  gap: 8px;\n  padding: 9px 12px;\n  border-bottom: var(--sw-hairline) solid var(--sw-line);\n}\n\n.sw-progress-ring {\n  flex: none;\n}\n\n.sw-overview-progress-text {\n  flex: 1;\n  font-size: var(--sw-text-xs);\n  font-weight: var(--sw-weight-semibold);\n  color: var(--sw-fg);\n  font-variant-numeric: tabular-nums;\n  white-space: nowrap;\n  overflow: hidden;\n  text-overflow: ellipsis;\n}\n\n.sw-overview-hive-preview {\n  min-height: 176px;\n}\n\n/* Overview 3: Single-Line Collapsible Token / KV-Cache Summary Strip */\n.sw-telemetry-card {\n  border-radius: var(--sw-radius-md);\n  border: var(--sw-hairline) solid var(--sw-card-border);\n  background: var(--sw-bg-card);\n  display: flex;\n  flex-direction: column;\n  overflow: hidden;\n}\n\n.sw-telemetry-card-head {\n  display: flex;\n  align-items: center;\n  gap: 6px;\n  font-size: var(--sw-text-xs);\n  font-weight: var(--sw-weight-semibold);\n}\n\n.sw-telemetry-toggle {\n  width: 100%;\n  padding: 8px 11px !important;\n  border-radius: 0 !important;\n  border: none !important;\n  justify-content: flex-start !important;\n  text-align: left;\n  flex-wrap: nowrap;\n}\n\n.sw-telemetry-toggle svg {\n  width: 13px;\n  height: 13px;\n  flex: none;\n  color: var(--sw-fg-muted);\n}\n\n.sw-telemetry-title {\n  flex: none;\n  white-space: nowrap;\n}\n\n.sw-telemetry-summary-line {\n  flex: 1;\n  min-width: 0;\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-medium);\n  color: var(--sw-fg-muted);\n  white-space: nowrap;\n  overflow: hidden;\n  text-overflow: ellipsis;\n  font-variant-numeric: tabular-nums;\n}\n\n.sw-telemetry-details {\n  border-top: var(--sw-hairline) solid var(--sw-line);\n  padding: 8px 11px 10px;\n  display: flex;\n  flex-direction: column;\n  gap: 8px;\n}\n\n.sw-telemetry-details[hidden] {\n  display: none !important;\n}\n\n.sw-telemetry-grid {\n  display: grid;\n  grid-template-columns: repeat(4, minmax(0, 1fr));\n  gap: 6px;\n}\n\n.sw-telemetry-metric {\n  display: flex;\n  flex-direction: column;\n  gap: 2px;\n  padding: 6px 7px;\n  border-radius: var(--sw-radius-sm);\n  background: var(--sw-fill);\n  font-variant-numeric: tabular-nums;\n}\n\n.sw-stat-label {\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg-muted);\n}\n\n.sw-telemetry-metric strong {\n  font-size: var(--sw-text-md);\n  font-weight: var(--sw-weight-semibold);\n}\n\n.sw-meter-cache-text {\n  color: var(--sw-meter-cache);\n}\n\n.sw-meter-boost-text {\n  color: var(--sw-meter-boost);\n}\n\n.sw-progress-row {\n  display: flex;\n  align-items: center;\n  gap: 8px;\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg-muted);\n  font-variant-numeric: tabular-nums;\n}\n\n.sw-budget-track {\n  flex: 1;\n  min-width: 60px;\n  height: 4px;\n  border-radius: var(--sw-radius-pill);\n  corner-shape: round;\n  background: var(--sw-meter-track);\n  overflow: hidden;\n}\n\n.sw-budget-fill {\n  height: 100%;\n  border-radius: var(--sw-radius-pill);\n  corner-shape: round;\n  transition: width var(--sw-dur-base) var(--sw-ease);\n}\n\n.sw-budget-ok {\n  background: var(--sw-meter-budget-ok);\n}\n\n.sw-budget-warn {\n  background: var(--sw-meter-budget-warn);\n}\n\n.sw-budget-crit {\n  background: var(--sw-meter-budget-crit);\n}\n\n.sw-telemetry-foot {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 10px;\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg-muted);\n  font-variant-numeric: tabular-nums;\n}\n\n/* Overview 4: Antigravity Threads-Style Task List */\n.sw-section {\n  flex: none;\n  border: var(--sw-hairline) solid var(--sw-card-border);\n  border-radius: var(--sw-radius-md);\n  background: var(--sw-bg-card);\n  overflow: hidden;\n}\n\n.sw-section-head {\n  width: 100%;\n  display: flex;\n  align-items: center;\n  gap: 6px;\n  padding: 9px 12px !important;\n  border-radius: 0 !important;\n  font-size: var(--sw-text-xs);\n  font-weight: var(--sw-weight-semibold);\n  color: var(--sw-fg);\n  text-align: left;\n  justify-content: flex-start !important;\n}\n\n.sw-section-count {\n  margin-left: auto;\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-medium);\n  color: var(--sw-fg-muted);\n  font-variant-numeric: tabular-nums;\n}\n\n.sw-thread-list {\n  border-top: var(--sw-hairline) solid var(--sw-line);\n  display: flex;\n  flex-direction: column;\n}\n\n.sw-thread-empty {\n  padding: 14px 12px;\n  font-size: var(--sw-text-xs);\n  color: var(--sw-fg-muted);\n  text-align: center;\n}\n\n.sw-thread-row {\n  display: flex;\n  align-items: flex-start;\n  gap: 9px;\n  padding: 9px 12px;\n  border-bottom: var(--sw-hairline) solid var(--sw-line);\n  transition: background-color var(--sw-dur-fast) var(--sw-ease);\n}\n\n.sw-thread-row:last-child {\n  border-bottom: none;\n}\n\n.sw-thread-row:hover {\n  background: var(--sw-hover);\n}\n\n.sw-ti {\n  margin-top: 3px;\n  flex: none;\n}\n\n.sw-ti-running {\n  animation: sw-spin-slow 1.6s linear infinite;\n}\n\n@keyframes sw-spin-slow {\n  to {\n    transform: rotate(360deg);\n  }\n}\n\n.sw-thread-main {\n  flex: 1;\n  display: flex;\n  flex-direction: column;\n  gap: 3px;\n}\n\n.sw-task-head {\n  display: flex;\n  align-items: center;\n  gap: 6px;\n  flex-wrap: wrap;\n}\n\n.sw-task-id {\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg-faint);\n  font-variant-numeric: tabular-nums;\n}\n\n.sw-task-title {\n  flex: 1;\n  min-width: 110px;\n  font-size: var(--sw-text-sm);\n  font-weight: var(--sw-weight-medium);\n  color: var(--sw-fg);\n}\n\n.sw-task-meta {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 6px;\n  align-items: center;\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg-muted);\n  font-variant-numeric: tabular-nums;\n}\n\n.sw-thread-sub {\n  font-size: var(--sw-text-xs);\n  color: var(--sw-fg-muted);\n  line-height: 1.45;\n}\n\n.sw-dep-chips {\n  display: inline-flex;\n  flex-wrap: wrap;\n  gap: 4px;\n  align-items: center;\n}\n\n.sw-dep-chip {\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-2xs);\n  padding: 0 5px;\n  border-radius: var(--sw-radius-xs);\n  border: var(--sw-hairline) solid var(--sw-line);\n  background: var(--sw-fill);\n  color: var(--sw-fg-muted);\n}\n\n.sw-dep-chip-done {\n  color: var(--sw-ok);\n  border-color: var(--sw-ok-border);\n  background: var(--sw-ok-soft);\n}\n\n.sw-dep-chip-blocked {\n  color: var(--sw-danger);\n  border-color: var(--sw-danger-border);\n  background: var(--sw-danger-soft);\n}\n\n.sw-path {\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg-faint);\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n  max-width: 100%;\n}\n\n/* --------------------------------------------------------------------------\n * Search Box (shared by Board & Members)\n * -------------------------------------------------------------------------- */\n.sw-search-box {\n  display: flex;\n  align-items: center;\n  gap: 6px;\n  height: 30px;\n  padding: 0 9px;\n  border-radius: var(--sw-radius-sm);\n  background: var(--sw-field);\n  border: var(--sw-hairline) solid var(--sw-line);\n  color: var(--sw-fg-muted);\n}\n\n.sw-search-box:focus-within {\n  border-color: var(--sw-border-focus);\n}\n\n.sw-search-box input {\n  flex: 1;\n  border: none;\n  outline: none;\n  background: transparent;\n  font-size: var(--sw-text-xs);\n  color: var(--sw-fg);\n}\n\n/* --------------------------------------------------------------------------\n * Antigravity `50px + 1fr` Pixel-Bee Member Roster (`成员与树`)\n * -------------------------------------------------------------------------- */\n.sw-roster-wrap {\n  display: flex;\n  flex-direction: column;\n  gap: 12px;\n}\n\n.sw-roster-group {\n  display: flex;\n  flex-direction: column;\n  gap: 6px;\n}\n\n.sw-roster-group-head {\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-semibold);\n  color: var(--sw-fg-muted);\n  padding: 0 2px;\n}\n\n.sw-roster-retired-toggle {\n  justify-content: flex-start !important;\n  padding: 4px 2px !important;\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-semibold);\n  color: var(--sw-fg-muted);\n}\n\n.sw-roster-retired-toggle svg {\n  width: 12px;\n  height: 12px;\n}\n\n.sw-member-grid {\n  display: flex;\n  flex-direction: column;\n  gap: 6px;\n}\n\n.sw-member-grid[hidden] {\n  display: none !important;\n}\n\n.sw-member {\n  padding: 10px 11px;\n  border: var(--sw-hairline) solid var(--sw-card-border);\n  border-radius: var(--sw-radius-md);\n  background: var(--sw-bg-card);\n  display: flex;\n  flex-direction: column;\n  gap: 7px;\n  overflow: visible;\n  transition: border-color var(--sw-dur-fast) var(--sw-ease);\n}\n\n.sw-member:hover {\n  border-color: var(--sw-border-strong);\n}\n\n.sw-member-menu-open {\n  position: relative;\n  z-index: var(--sw-z-popover);\n}\n\n.sw-member-killed {\n  opacity: 0.65;\n}\n\n.sw-member-grid-row {\n  display: grid;\n  grid-template-columns: 50px minmax(0, 1fr);\n  gap: 10px;\n  align-items: flex-start;\n}\n\n.sw-bee-corner-dot-idle {\n  background: var(--sw-fg-faint);\n}\n\n.sw-member-content {\n  display: flex;\n  flex-direction: column;\n  gap: 4px;\n}\n\n.sw-member-head {\n  display: flex;\n  align-items: center;\n  gap: 5px;\n  flex-wrap: wrap;\n}\n\n.sw-member-name {\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-sm);\n  font-weight: var(--sw-weight-semibold);\n  color: var(--sw-fg);\n}\n\n.sw-member-mono-tail {\n  margin-left: auto;\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg-faint);\n  font-variant-numeric: tabular-nums;\n  white-space: nowrap;\n}\n\n.sw-member-detail {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 5px;\n  align-items: center;\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg-muted);\n}\n\n.sw-quiet-chip {\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg-muted);\n  background: var(--sw-fill);\n  padding: 1px 6px;\n  border-radius: var(--sw-radius-xs);\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n  max-width: 100%;\n}\n\n.sw-member-line {\n  font-size: var(--sw-text-xs);\n  color: var(--sw-fg-2);\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n}\n\n.sw-member-line-btn {\n  display: block !important;\n  text-align: left;\n  padding: 1px 0 !important;\n  border: none !important;\n  background: transparent !important;\n  color: var(--sw-fg-muted);\n  max-width: 100%;\n}\n\n.sw-member-line-btn:hover:not(:disabled) {\n  color: var(--sw-fg);\n  background: transparent !important;\n}\n\n.sw-member-actions {\n  display: flex;\n  flex-wrap: nowrap;\n  align-items: center;\n  gap: 5px;\n  margin-top: 2px;\n}\n\n/* Inline Live Activity Drawer */\n.sw-activity-drawer {\n  display: flex;\n  flex-direction: column;\n  gap: 6px;\n  padding: 8px 9px;\n  border-radius: var(--sw-radius-sm);\n  background: var(--sw-bg-subtle);\n  border: var(--sw-hairline) solid var(--sw-telemetry-border);\n  font-size: var(--sw-text-2xs);\n  animation: sw-fade-in var(--sw-dur-fast) var(--sw-ease);\n}\n\n.sw-activity-summary {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 8px;\n  color: var(--sw-fg-2);\n  font-variant-numeric: tabular-nums;\n}\n\n.sw-activity-list {\n  margin: 0;\n  padding: 0;\n  list-style: none;\n  display: flex;\n  flex-direction: column;\n  gap: 4px;\n}\n\n.sw-activity-item {\n  display: flex;\n  align-items: center;\n  gap: 6px;\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg-2);\n}\n\n.sw-activity-dot-ok,\n.sw-activity-dot-err,\n.sw-activity-dot-run {\n  width: 6px;\n  height: 6px;\n  border-radius: 50%;\n  corner-shape: round;\n  flex: none;\n}\n\n.sw-activity-dot-ok {\n  background: var(--sw-ok-dot);\n}\n\n.sw-activity-dot-err {\n  background: var(--sw-danger-dot);\n}\n\n.sw-activity-dot-run {\n  background: var(--sw-telemetry-dot);\n}\n\n.sw-activity-tool {\n  color: var(--sw-telemetry);\n  font-weight: var(--sw-weight-semibold);\n  flex: none;\n}\n\n.sw-activity-target {\n  flex: 1;\n  color: var(--sw-fg-muted);\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n}\n\n.sw-activity-dur {\n  color: var(--sw-fg-faint);\n  font-variant-numeric: tabular-nums;\n  flex: none;\n}\n\n/* Inline Steer / Reject bars */\n.sw-inline-action-bar {\n  display: flex;\n  align-items: center;\n  gap: 5px;\n  padding: 6px 8px;\n  border-radius: var(--sw-radius-sm);\n  background: var(--sw-bg);\n  border: var(--sw-hairline) solid var(--sw-border-strong);\n}\n\n.sw-inline-action-stack {\n  flex-direction: column;\n  align-items: stretch;\n}\n\n.sw-inline-action-row {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  gap: 6px;\n}\n\n.sw-inline-input {\n  flex: 1;\n  min-width: 120px;\n  border: var(--sw-hairline) solid var(--sw-border);\n  border-radius: var(--sw-radius-xs);\n  background: var(--sw-bg-card);\n  padding: 4px 7px;\n  font-size: var(--sw-text-xs);\n  outline: none;\n}\n\n.sw-inline-input:focus {\n  border-color: var(--sw-border-focus);\n}\n\n.sw-inline-check {\n  display: inline-flex;\n  align-items: center;\n  gap: 4px;\n  margin-right: auto;\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg-2);\n  cursor: pointer;\n}\n\n/* --------------------------------------------------------------------------\n * Antigravity Borderless `32px + 1fr` Hover Chat Feed (`消息板`)\n * -------------------------------------------------------------------------- */\n.sw-board-toolbar {\n  display: flex;\n  flex-direction: column;\n  gap: 7px;\n  padding-bottom: 6px;\n  border-bottom: var(--sw-hairline) solid var(--sw-line);\n}\n\n.sw-tablist {\n  display: flex;\n  align-items: center;\n  gap: 4px;\n  flex-wrap: wrap;\n}\n\n.sw-tab {\n  font-size: var(--sw-text-xs) !important;\n  font-weight: var(--sw-weight-medium);\n  padding: 2px 8px !important;\n  border-radius: var(--sw-radius-pill) !important;\n  corner-shape: round;\n  color: var(--sw-fg-muted);\n  border: var(--sw-hairline) solid transparent !important;\n  font-variant-numeric: tabular-nums;\n}\n\n.sw-tab[aria-selected='true'] {\n  background: var(--sw-active) !important;\n  color: var(--sw-fg) !important;\n  font-weight: var(--sw-weight-semibold);\n}\n\n.sw-filter-bar {\n  display: flex;\n  align-items: center;\n  gap: 4px;\n  flex-wrap: wrap;\n}\n\n.sw-filter-chip {\n  font-size: var(--sw-text-2xs) !important;\n  padding: 2px 8px !important;\n  border-radius: var(--sw-radius-pill) !important;\n  corner-shape: round;\n  border: var(--sw-hairline) solid var(--sw-line) !important;\n  color: var(--sw-fg-muted);\n}\n\n.sw-filter-chip[aria-pressed='true'] {\n  background: var(--sw-accent-soft) !important;\n  border-color: var(--sw-accent-border) !important;\n  color: var(--sw-accent) !important;\n  font-weight: var(--sw-weight-semibold);\n}\n\n.sw-load-more {\n  width: 100%;\n  font-size: var(--sw-text-xs);\n  color: var(--sw-accent) !important;\n  border: var(--sw-hairline) dashed var(--sw-border-strong) !important;\n  padding: 6px 8px !important;\n}\n\n.sw-board-list {\n  display: flex;\n  flex-direction: column;\n  margin: 0 -14px;\n}\n\n.sw-msg-row {\n  display: grid;\n  grid-template-columns: 32px minmax(0, 1fr);\n  gap: 10px;\n  align-items: flex-start;\n  padding: 9px 14px;\n  border-bottom: var(--sw-hairline) solid var(--sw-line);\n  transition: background-color var(--sw-dur-fast) var(--sw-ease);\n}\n\n.sw-msg-row:hover {\n  background: var(--sw-hover);\n}\n\n.sw-msg-highlight {\n  background: var(--sw-accent-soft);\n  animation: sw-highlight-flash 1.8s var(--sw-ease);\n}\n\n.sw-avatar-human {\n  background: var(--sw-role-human-soft);\n  color: var(--sw-role-human);\n  font-size: var(--sw-text-xs);\n  font-weight: var(--sw-weight-semibold);\n}\n\n.sw-avatar-system {\n  background: var(--sw-fill);\n  color: var(--sw-fg-muted);\n  font-size: var(--sw-text-xs);\n  font-weight: var(--sw-weight-semibold);\n}\n\n.sw-msg-body {\n  display: flex;\n  flex-direction: column;\n  gap: 3px;\n}\n\n.sw-msg-head {\n  display: flex;\n  align-items: center;\n  gap: 5px;\n  flex-wrap: wrap;\n  font-size: var(--sw-text-2xs);\n}\n\n.sw-msg-author {\n  font-weight: var(--sw-weight-semibold);\n  color: var(--sw-fg);\n}\n\n.sw-msg-to {\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg-muted);\n}\n\n.sw-msg-meta-right {\n  margin-left: auto;\n  display: inline-flex;\n  align-items: center;\n  gap: 5px;\n  flex: none;\n}\n\n.sw-seq-btn {\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-medium);\n  color: var(--sw-fg-muted) !important;\n  background: var(--sw-fill) !important;\n  padding: 1px 5px !important;\n  border-radius: var(--sw-radius-xs) !important;\n  font-variant-numeric: tabular-nums;\n}\n\n.sw-seq-btn:hover:not(:disabled) {\n  color: var(--sw-accent) !important;\n  background: var(--sw-accent-soft) !important;\n}\n\n.sw-msg-time {\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg-faint);\n  font-variant-numeric: tabular-nums;\n}\n\n.sw-msg-text {\n  margin: 0;\n  font-size: var(--sw-text-sm);\n  line-height: 1.55;\n  color: var(--sw-fg-2);\n  white-space: pre-wrap;\n  overflow-wrap: anywhere;\n  user-select: text;\n}\n\n.sw-msg-expand {\n  align-self: flex-start;\n}\n\n.sw-mention {\n  display: inline;\n  padding: 0 4px;\n  border-radius: var(--sw-radius-xs);\n  background: var(--sw-accent-soft);\n  color: var(--sw-accent);\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-xs);\n  font-weight: var(--sw-weight-medium);\n}\n\n.sw-code-ref {\n  display: inline;\n  padding: 0 4px;\n  border-radius: var(--sw-radius-xs);\n  background: var(--sw-bg-inline-code);\n  border: var(--sw-hairline) solid var(--sw-border-subtle);\n  color: var(--sw-fg);\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-xs);\n  overflow-wrap: anywhere;\n}\n\n.sw-file-ref {\n  color: var(--sw-telemetry);\n  border-color: var(--sw-telemetry-border);\n  background: var(--sw-telemetry-soft);\n}\n\n.sw-nb-cite {\n  display: inline-flex;\n  align-items: center;\n  padding: 0 5px;\n  border-radius: var(--sw-radius-pill);\n  corner-shape: round;\n  background: var(--sw-role-coord-soft);\n  border: var(--sw-hairline) solid var(--sw-role-coord-border);\n  color: var(--sw-role-coord);\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-medium);\n  vertical-align: baseline;\n}\n\n.sw-seq-ref {\n  display: inline;\n  padding: 0 4px !important;\n  border-radius: var(--sw-radius-xs) !important;\n  background: var(--sw-fill) !important;\n  border: var(--sw-hairline) solid var(--sw-line) !important;\n  color: var(--sw-accent) !important;\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-semibold);\n  line-height: 1.3;\n  vertical-align: baseline;\n  font-variant-numeric: tabular-nums;\n}\n\n.sw-shot-links {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 5px;\n  margin-top: 2px;\n}\n\n.sw-shot-link-btn {\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-2xs) !important;\n  color: var(--sw-accent) !important;\n  background: var(--sw-fill) !important;\n  border: var(--sw-hairline) solid var(--sw-line) !important;\n  padding: 2px 7px !important;\n  border-radius: var(--sw-radius-xs) !important;\n  max-width: 100%;\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n}\n\n/* Composer footer (mounted on `消息板` tab) */\n.sw-composer {\n  border-top: var(--sw-hairline) solid var(--sw-line);\n  padding: 8px 14px 10px;\n  display: flex;\n  flex-direction: column;\n  gap: 6px;\n  background: var(--sw-bg-sidebar);\n  flex: none;\n}\n\n.sw-quick-mentions {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 4px;\n  align-items: center;\n  max-height: 54px;\n  overflow-y: auto;\n}\n\n.sw-quick-chip {\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-2xs) !important;\n  padding: 2px 7px !important;\n  border-radius: var(--sw-radius-pill) !important;\n  corner-shape: round;\n  border: var(--sw-hairline) solid var(--sw-line) !important;\n  color: var(--sw-accent) !important;\n  background: var(--sw-bg-card) !important;\n}\n\n.sw-composer-box {\n  display: flex;\n  gap: 6px;\n  align-items: flex-end;\n  border: var(--sw-hairline) solid var(--sw-card-border);\n  border-radius: var(--sw-radius-md);\n  background: var(--sw-bg-card);\n  padding: 6px 8px;\n}\n\n.sw-composer-box:focus-within {\n  border-color: var(--sw-border-focus);\n  box-shadow: var(--sw-shadow-glow);\n}\n\n.sw-composer-box textarea {\n  flex: 1;\n  border: none;\n  outline: none;\n  background: transparent;\n  resize: vertical;\n  min-height: 36px;\n  max-height: 120px;\n  font-size: var(--sw-text-sm);\n  line-height: 1.45;\n  padding: 0;\n}\n\n.sw-composer-hint {\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg-faint);\n}\n\n/* --------------------------------------------------------------------------\n * Empty State & Antigravity `onboardView` Pixel-Bee Launchpad\n * -------------------------------------------------------------------------- */\n.sw-idle-triage {\n  flex: none;\n  padding: 12px 14px 0;\n}\n\n.sw-empty {\n  flex: 1;\n  display: flex;\n  flex-direction: column;\n  align-items: stretch;\n  justify-content: flex-start;\n  gap: 12px;\n  padding: 20px 14px;\n  color: var(--sw-fg-muted);\n  overflow-y: auto;\n}\n\n.sw-launchpad-hero {\n  display: flex;\n  flex-direction: column;\n  align-items: center;\n  text-align: center;\n  gap: 6px;\n}\n\n.sw-onboard-stage {\n  position: relative;\n  width: 100%;\n  max-width: 260px;\n  height: 96px;\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  padding: 0 22px;\n  margin-bottom: 4px;\n}\n\n.sw-onboard-arcs {\n  position: absolute;\n  inset: 0;\n  width: 100%;\n  height: 100%;\n  pointer-events: none;\n}\n\n.sw-onboard-queen {\n  position: relative;\n  z-index: 1;\n}\n\n.sw-onboard-workers {\n  position: relative;\n  z-index: 1;\n  display: flex;\n  flex-direction: column;\n  gap: 5px;\n}\n\n.sw-onboard-worker-mid {\n  transform: translateX(6px);\n}\n\n.sw-empty strong {\n  font-size: var(--sw-text-md);\n  font-weight: var(--sw-weight-semibold);\n  color: var(--sw-fg);\n}\n\n.sw-empty code {\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-xs);\n  padding: 1px 6px;\n  border-radius: var(--sw-radius-xs);\n  background: var(--sw-fill);\n  color: var(--sw-fg-2);\n}\n\n.sw-launch-grid {\n  display: grid;\n  grid-template-columns: repeat(2, minmax(0, 1fr));\n  gap: 8px;\n}\n\n.sw-launch-card {\n  display: flex !important;\n  flex-direction: column;\n  align-items: flex-start !important;\n  justify-content: flex-start !important;\n  gap: 5px;\n  padding: 10px !important;\n  border-radius: var(--sw-radius-md) !important;\n  border: var(--sw-hairline) solid var(--sw-card-border) !important;\n  background: var(--sw-bg-card) !important;\n  text-align: left;\n}\n\n.sw-launch-card:hover:not(:disabled) {\n  border-color: var(--sw-border-strong) !important;\n  background: var(--sw-bg-card-hover) !important;\n}\n\n.sw-launch-card-active {\n  border-color: var(--sw-fg) !important;\n  background: var(--sw-bg-elevated) !important;\n}\n\n.sw-launch-card-head {\n  display: flex;\n  width: 100%;\n  align-items: center;\n  justify-content: space-between;\n  gap: 5px;\n  flex-wrap: wrap;\n}\n\n.sw-launch-card-title {\n  font-size: var(--sw-text-xs);\n  font-weight: var(--sw-weight-semibold);\n  color: var(--sw-fg);\n}\n\n.sw-launch-card-desc {\n  font-size: var(--sw-text-2xs);\n  line-height: 1.4;\n  color: var(--sw-fg-muted);\n}\n\n.sw-launch-card-cmd {\n  margin-top: auto;\n  font-size: var(--sw-text-2xs) !important;\n}\n\n.sw-launch-composer {\n  display: flex;\n  flex-direction: column;\n  gap: 8px;\n  padding: 10px;\n  border-radius: var(--sw-radius-md);\n  border: var(--sw-hairline) solid var(--sw-card-border);\n  background: var(--sw-bg-card);\n}\n\n.sw-launch-composer textarea {\n  width: 100%;\n  min-height: 58px;\n  max-height: 130px;\n  resize: vertical;\n  border: var(--sw-hairline) solid var(--sw-line);\n  border-radius: var(--sw-radius-sm);\n  background: var(--sw-field);\n  padding: 7px 9px;\n  font-size: var(--sw-text-xs);\n  line-height: 1.45;\n  outline: none;\n}\n\n.sw-launch-composer textarea:focus {\n  border-color: var(--sw-border-focus);\n}\n\n.sw-launch-actions {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 6px;\n}\n\n/* --------------------------------------------------------------------------\n * Narrow-Sidebar Responsiveness (`<=380px`, container + viewport fallback)\n * -------------------------------------------------------------------------- */\n@container (max-width: 380px) {\n  .sw-nav {\n    gap: 13px;\n    padding: 0 12px;\n  }\n\n  .sw-nav-tab {\n    font-size: var(--sw-text-xs) !important;\n  }\n\n  .sw-tab-count {\n    display: none;\n  }\n\n  .sw-telemetry-grid {\n    grid-template-columns: repeat(2, minmax(0, 1fr));\n  }\n\n  .sw-launch-grid {\n    grid-template-columns: 1fr;\n  }\n\n  .sw-member-mono-tail {\n    margin-left: 0;\n    width: 100%;\n  }\n}\n\n@media (max-width: 380px) {\n  .sw-nav {\n    gap: 13px;\n    padding: 0 12px;\n  }\n\n  .sw-nav-tab {\n    font-size: var(--sw-text-xs) !important;\n  }\n\n  .sw-tab-count {\n    display: none;\n  }\n\n  .sw-telemetry-grid {\n    grid-template-columns: repeat(2, minmax(0, 1fr));\n  }\n\n  .sw-launch-grid {\n    grid-template-columns: 1fr;\n  }\n\n  .sw-member-mono-tail {\n    margin-left: 0;\n    width: 100%;\n  }\n}\n\n@media (prefers-reduced-motion: reduce) {\n  .sw-verify-bar-active,\n  .sw-ti-running,\n  .sw-ag-live-dot-ok,\n  .sw-onboard-worker .sw-bee-bobbing {\n    animation: none;\n  }\n}\n\n/* --------------------------------------------------------------------------\n * Phase D: EnvDrawer, TriageInbox, Runtime Chip, Ledger & Load Monitor Helpers\n * -------------------------------------------------------------------------- */\n.sw-meta-env-btn {\n  display: inline-flex !important;\n  align-items: center;\n  gap: 5px;\n  padding: 1px 7px !important;\n  border: var(--sw-hairline) solid var(--sw-line) !important;\n  background: var(--sw-fill) !important;\n  border-radius: var(--sw-radius-pill) !important;\n  corner-shape: round;\n}\n\n.sw-inline-select {\n  border: var(--sw-hairline) solid var(--sw-border);\n  border-radius: var(--sw-radius-xs);\n  background: var(--sw-bg-card);\n  color: var(--sw-fg);\n  padding: 4px 6px;\n  font-size: var(--sw-text-xs);\n  outline: none;\n  flex: none;\n}\n\n.sw-inline-select:focus {\n  border-color: var(--sw-border-focus);\n}\n\n.sw-ledger-mini {\n  display: flex;\n  flex-direction: column;\n  gap: 3px;\n  padding-top: 6px;\n  border-top: var(--sw-hairline) solid var(--sw-line);\n  font-size: var(--sw-text-2xs);\n  font-variant-numeric: tabular-nums;\n}\n\n.sw-ledger-mini-row {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 8px;\n  color: var(--sw-fg-2);\n}\n\n.sw-ledger-mini-key {\n  font-family: var(--sw-font-mono);\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n}\n\n.sw-load-mini {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  gap: 8px;\n  padding-top: 6px;\n  border-top: var(--sw-hairline) solid var(--sw-line);\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg-muted);\n  font-variant-numeric: tabular-nums;\n}\n\n.sw-drawer-title {\n  font-size: var(--sw-text-md);\n  font-weight: var(--sw-weight-semibold);\n}\n\n.sw-drawer-head-actions {\n  display: inline-flex;\n  align-items: center;\n  gap: 6px;\n}\n\n.sw-drawer-card-head {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  justify-content: space-between;\n  gap: 6px;\n}\n\n.sw-drawer-inline-actions {\n  display: inline-flex;\n  flex-wrap: wrap;\n  align-items: center;\n  gap: 5px;\n}\n\n.sw-drawer-preset-grid {\n  display: grid;\n  grid-template-columns: repeat(2, minmax(0, 1fr));\n  gap: 6px;\n}\n\n.sw-drawer-preset {\n  display: flex !important;\n  flex-direction: column;\n  align-items: flex-start !important;\n  justify-content: flex-start !important;\n  gap: 4px;\n  padding: 8px 9px !important;\n  border-radius: var(--sw-radius-sm) !important;\n  border: var(--sw-hairline) solid var(--sw-card-border) !important;\n  background: var(--sw-bg) !important;\n  text-align: left;\n}\n\n.sw-drawer-preset-active {\n  border-color: var(--sw-fg) !important;\n  background: var(--sw-bg-elevated) !important;\n}\n\n.sw-drawer-preset-top {\n  display: flex;\n  width: 100%;\n  align-items: center;\n  justify-content: space-between;\n  gap: 4px;\n  font-size: var(--sw-text-xs);\n  font-weight: var(--sw-weight-semibold);\n}\n\n.sw-drawer-preset-desc {\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg-muted);\n  line-height: 1.4;\n}\n\n.sw-drawer-list {\n  display: flex;\n  flex-direction: column;\n  gap: 6px;\n}\n\n.sw-drawer-row {\n  display: flex;\n  align-items: flex-start;\n  gap: 8px;\n  padding: 7px 8px;\n  border-radius: var(--sw-radius-sm);\n  background: var(--sw-fill);\n  font-size: var(--sw-text-xs);\n}\n\n.sw-drawer-check-row {\n  display: flex;\n  align-items: flex-start;\n  gap: 8px;\n  padding: 6px 8px;\n  border-radius: var(--sw-radius-sm);\n  background: var(--sw-fill);\n  font-size: var(--sw-text-xs);\n  cursor: pointer;\n}\n\n.sw-drawer-row-main {\n  flex: 1;\n  display: flex;\n  flex-direction: column;\n  gap: 2px;\n}\n\n.sw-drawer-row-title {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  gap: 5px;\n}\n\n.sw-drawer-row-sub {\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg-muted);\n  line-height: 1.4;\n}\n\n.sw-drawer-row-err {\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-danger);\n  line-height: 1.35;\n}\n\n.sw-drawer-mono {\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg-2);\n  overflow-wrap: anywhere;\n  font-variant-numeric: tabular-nums;\n}\n\n.sw-drawer-caps {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 4px;\n  margin-top: 2px;\n}\n\n.sw-drawer-kv {\n  display: flex;\n  flex-direction: column;\n  gap: 4px;\n  font-size: var(--sw-text-xs);\n  color: var(--sw-fg-2);\n}\n\n.sw-drawer-card-runtime {\n  background: var(--sw-bg-card);\n  border-color: var(--sw-card-border);\n}\n\n.sw-drawer-default-line {\n  font-size: var(--sw-text-xs);\n  font-weight: var(--sw-weight-medium);\n  color: var(--sw-fg);\n}\n\n.sw-drawer-card-autodispatch {\n  display: flex;\n  flex-direction: column;\n  gap: 8px;\n}\n\n.sw-seg-pills {\n  display: inline-flex;\n  align-items: center;\n  gap: 4px;\n  padding: 2px;\n  border-radius: var(--sw-radius-pill);\n  corner-shape: round;\n  border: var(--sw-hairline) solid var(--sw-line);\n  background: var(--sw-fill);\n  width: fit-content;\n  max-width: 100%;\n  flex-wrap: wrap;\n}\n\n.sw-seg-pill {\n  border: var(--sw-hairline) solid transparent !important;\n  background: transparent !important;\n  color: var(--sw-fg-2) !important;\n  border-radius: var(--sw-radius-pill) !important;\n  corner-shape: round;\n  padding: 3px 10px !important;\n  font-size: var(--sw-text-xs);\n  font-weight: var(--sw-weight-medium);\n  line-height: 1.3;\n  white-space: nowrap;\n}\n\n.sw-seg-pill-active {\n  background: var(--sw-bg-card) !important;\n  color: var(--sw-fg) !important;\n  border-color: var(--sw-card-border) !important;\n}\n\n.sw-drawer-toggle-row {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  gap: 6px;\n  font-size: var(--sw-text-xs);\n  color: var(--sw-fg);\n  cursor: pointer;\n}\n\n.sw-drawer-toggle-label {\n  font-weight: var(--sw-weight-medium);\n  white-space: nowrap;\n}\n\n.sw-cc-preview {\n  display: flex;\n  flex-direction: column;\n  gap: 6px;\n  padding-top: 8px;\n  border-top: var(--sw-hairline) solid var(--sw-line);\n}\n\n.sw-triage-head {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  gap: 6px;\n  font-size: var(--sw-text-xs);\n}\n\n.sw-triage-item.sw-triage-row {\n  flex-direction: row;\n  align-items: center;\n  justify-content: space-between;\n  padding: 7px 11px;\n  gap: 8px;\n}\n\n.sw-triage-row-main {\n  min-width: 0;\n  flex: 1;\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  gap: 6px;\n  font-size: var(--sw-text-xs);\n}\n\n.sw-triage-row-title {\n  min-width: 0;\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n}\n\n.sw-triage-row-btn {\n  flex: none;\n  white-space: nowrap;\n}\n\n.sw-triage-prompt {\n  font-size: var(--sw-text-xs);\n  color: var(--sw-fg-2);\n  line-height: 1.45;\n}\n\n.sw-triage-actions {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  gap: 6px;\n}\n\n.sw-triage-free-row {\n  display: flex;\n  align-items: center;\n  gap: 6px;\n}\n\n.sw-choice-copy {\n  flex: 1;\n  display: flex;\n  flex-direction: column;\n  gap: 2px;\n}\n\n.sw-choice-label {\n  font-weight: var(--sw-weight-medium);\n  color: var(--sw-fg);\n}\n\n.sw-choice-desc {\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg-muted);\n}\n\n@container (max-width: 380px) {\n  .sw-drawer-preset-grid {\n    grid-template-columns: 1fr;\n  }\n}\n\n@media (max-width: 380px) {\n  .sw-drawer-preset-grid {\n    grid-template-columns: 1fr;\n  }\n}\n\n\n/* src/ui/hive.css */\n/* Scoped styles for HiveDagView (DAG + Axial-Hex Hive) & ScreenshotReel.\n * Strictly consumes global --sw-* design tokens from src/ui/tokens.css\n * (mounted by scripts/build.mjs ahead of hive.css).\n * Zero collision with dsh host styles, LLMnotBook, style.css, or surfaces.css.\n */\n\n.sw-hv-root,\n.sw-reel-root,\n.sw-reel-lightbox {\n  box-sizing: border-box;\n  font-family: var(--sw-font-sans);\n  color: var(--sw-fg);\n  font-size: var(--sw-text-sm);\n  line-height: var(--sw-leading-normal);\n  min-width: 0;\n}\n\n.sw-hv-root *,\n.sw-reel-root *,\n.sw-reel-lightbox * {\n  box-sizing: border-box;\n  min-width: 0;\n}\n\n:where(.sw-hv-root, .sw-reel-root, .sw-reel-lightbox) :is(button, select, input) {\n  font: inherit;\n  color: inherit;\n}\n\n.sw-hv-root :focus-visible,\n.sw-reel-root :focus-visible,\n.sw-reel-lightbox :focus-visible {\n  outline: var(--sw-focus-ring);\n  outline-offset: 2px;\n}\n\n/* =========================================================================\n * Shared Toolbar, Segmented Switcher & Pills\n * ========================================================================= */\n\n.sw-hv-root {\n  display: flex;\n  flex-direction: column;\n  gap: 10px;\n}\n\n.sw-hv-topbar {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: var(--sw-space-2);\n  flex-wrap: wrap;\n}\n\n.sw-hv-seg {\n  display: inline-flex;\n  align-items: center;\n  gap: 2px;\n  padding: 2px;\n  max-width: 100%;\n  flex-wrap: wrap;\n  border-radius: var(--sw-radius-sm);\n  background: var(--sw-bg-subtle);\n  border: var(--sw-hairline) solid var(--sw-border);\n}\n\n.sw-hv-seg-btn {\n  display: inline-flex;\n  align-items: center;\n  gap: 5px;\n  height: 24px;\n  padding: 0 7px;\n  border: var(--sw-hairline) solid transparent;\n  border-radius: var(--sw-radius-xs);\n  background: transparent;\n  color: var(--sw-fg-muted);\n  font-size: var(--sw-text-xs);\n  font-weight: var(--sw-weight-medium);\n  cursor: pointer;\n  white-space: nowrap;\n  transition: background-color var(--sw-dur-fast) var(--sw-ease), color var(--sw-dur-fast) var(--sw-ease), border-color var(--sw-dur-fast) var(--sw-ease);\n}\n\n.sw-hv-seg-btn:hover:not(:disabled) {\n  color: var(--sw-fg);\n  background: var(--sw-hover);\n}\n\n.sw-hv-seg-btn[aria-selected='true'],\n.sw-hv-seg-btn[aria-pressed='true'] {\n  background: var(--sw-bg-elevated-hi);\n  color: var(--sw-fg);\n  border-color: var(--sw-border);\n  font-weight: var(--sw-weight-semibold);\n  box-shadow: var(--sw-shadow-xs);\n}\n\n.sw-hv-mini-stats {\n  display: inline-flex;\n  align-items: center;\n  gap: var(--sw-space-2);\n  flex-wrap: wrap;\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg-muted);\n  font-variant-numeric: tabular-nums;\n}\n\n.sw-hv-stat-item {\n  display: inline-flex;\n  align-items: center;\n  gap: var(--sw-space-1);\n  white-space: nowrap;\n}\n\n.sw-hv-stat-dot {\n  width: 6px;\n  height: 6px;\n  border-radius: 50%;\n  corner-shape: round;\n  flex: none;\n}\n\n.sw-hv-split {\n  display: grid;\n  grid-template-columns: repeat(auto-fit, minmax(min(100%, 360px), 1fr));\n  gap: 10px;\n  align-items: start;\n}\n\n.sw-hv-narrow .sw-hv-split {\n  grid-template-columns: minmax(0, 1fr);\n}\n\n.sw-hv-narrow .sw-hv-topbar {\n  gap: 6px;\n}\n\n.sw-hv-narrow .sw-hv-seg-btn {\n  padding: 0 6px;\n}\n\n.sw-hv-card {\n  position: relative;\n  border: var(--sw-hairline) solid var(--sw-border);\n  border-radius: var(--sw-radius-md);\n  background: var(--sw-bg-card);\n  overflow: visible;\n  display: flex;\n  flex-direction: column;\n}\n\n.sw-hv-card-menu-open {\n  z-index: var(--sw-z-popover);\n}\n\n.sw-hv-card-head {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: var(--sw-space-2);\n  padding: var(--sw-space-2) 11px;\n  border-bottom: var(--sw-hairline) solid var(--sw-border);\n  border-radius: calc(var(--sw-radius-md) - var(--sw-hairline)) calc(var(--sw-radius-md) - var(--sw-hairline)) 0 0;\n  background: var(--sw-bg-subtle);\n  flex-wrap: wrap;\n}\n\n.sw-hv-card > .sw-hv-empty:last-child,\n.sw-hv-card > .sw-dag-legend:last-child,\n.sw-hv-card > .sw-dag-drawer:last-child,\n.sw-hv-card > .sw-hive-inspector:last-child,\n.sw-hv-card > .sw-hive-legend:last-child {\n  border-radius: 0 0 calc(var(--sw-radius-md) - var(--sw-hairline)) calc(var(--sw-radius-md) - var(--sw-hairline));\n}\n\n.sw-hv-card-title {\n  display: inline-flex;\n  align-items: center;\n  gap: 6px;\n  font-size: var(--sw-text-xs);\n  font-weight: var(--sw-weight-semibold);\n  color: var(--sw-fg);\n  white-space: nowrap;\n}\n\n.sw-hv-card-count {\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-medium);\n  color: var(--sw-fg-muted);\n  font-variant-numeric: tabular-nums;\n}\n\n.sw-hv-btn {\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  gap: var(--sw-space-1);\n  height: 24px;\n  padding: 0 var(--sw-space-2);\n  border-radius: var(--sw-radius-sm);\n  border: var(--sw-hairline) solid var(--sw-border);\n  background: var(--sw-bg-card);\n  color: var(--sw-fg);\n  font-size: var(--sw-text-xs);\n  font-weight: var(--sw-weight-medium);\n  cursor: pointer;\n  white-space: nowrap;\n  transition: background-color var(--sw-dur-fast) var(--sw-ease), border-color var(--sw-dur-fast) var(--sw-ease), color var(--sw-dur-fast) var(--sw-ease);\n}\n\n.sw-hv-btn:hover:not(:disabled) {\n  background: var(--sw-hover);\n  border-color: var(--sw-border-strong);\n}\n\n.sw-hv-btn:disabled {\n  opacity: 0.42;\n  cursor: default;\n}\n\n.sw-hv-btn-accent {\n  color: var(--sw-accent);\n  border-color: var(--sw-accent-border);\n  background: var(--sw-accent-soft);\n}\n\n.sw-hv-btn-accent:hover:not(:disabled) {\n  border-color: var(--sw-accent);\n  background: color-mix(in srgb, var(--sw-accent) 18%, transparent);\n}\n\n.sw-hv-btn-boost {\n  color: var(--sw-role-critic);\n  border-color: var(--sw-boost-border);\n  background: var(--sw-boost-gradient);\n}\n\n.sw-hv-btn-boost:hover:not(:disabled) {\n  border-color: var(--sw-role-critic);\n  background: color-mix(in srgb, var(--sw-role-critic) 20%, transparent);\n}\n\n.sw-hv-btn-telemetry {\n  color: var(--sw-telemetry);\n  border-color: var(--sw-telemetry-border);\n  background: var(--sw-telemetry-soft);\n}\n\n.sw-hv-btn-telemetry:hover:not(:disabled) {\n  border-color: var(--sw-telemetry);\n  background: color-mix(in srgb, var(--sw-telemetry) 18%, transparent);\n}\n\n.sw-hv-btn-icon {\n  width: 24px;\n  padding: 0;\n}\n\n.sw-hv-badge {\n  display: inline-flex;\n  align-items: center;\n  gap: 3px;\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-medium);\n  line-height: 1;\n  padding: 3px 7px;\n  border-radius: var(--sw-radius-pill);\n  corner-shape: round;\n  border: var(--sw-hairline) solid var(--sw-border);\n  background: var(--sw-bg-subtle);\n  color: var(--sw-fg-muted);\n  white-space: nowrap;\n  font-variant-numeric: tabular-nums;\n}\n\n.sw-hv-badge-gold {\n  color: var(--sw-role-coord);\n  background: var(--sw-role-coord-soft);\n  border-color: var(--sw-role-coord-border);\n}\n\n.sw-hv-badge-worker {\n  color: var(--sw-role-worker);\n  background: var(--sw-role-worker-soft);\n  border-color: var(--sw-role-worker-border);\n}\n\n.sw-hv-badge-ok {\n  color: var(--sw-ok);\n  background: var(--sw-ok-soft);\n  border-color: var(--sw-ok-border);\n}\n\n.sw-hv-badge-warn {\n  color: var(--sw-warn);\n  background: var(--sw-warn-soft);\n  border-color: var(--sw-warn-border);\n}\n\n.sw-hv-badge-danger {\n  color: var(--sw-danger);\n  background: var(--sw-danger-soft);\n  border-color: var(--sw-danger-border);\n}\n\n.sw-hv-badge-boost {\n  color: var(--sw-role-critic);\n  background: var(--sw-boost-gradient);\n  border-color: var(--sw-boost-border);\n}\n\n.sw-hv-badge-accent {\n  color: var(--sw-accent);\n  background: var(--sw-accent-soft);\n  border-color: var(--sw-accent-border);\n}\n\n.sw-hv-badge-verify {\n  color: var(--sw-verify);\n  background: var(--sw-verify-soft);\n  border-color: var(--sw-verify-border);\n}\n\n.sw-hv-badge-telemetry {\n  color: var(--sw-telemetry);\n  background: var(--sw-telemetry-soft);\n  border-color: var(--sw-telemetry-border);\n}\n\n.sw-hv-mono {\n  font-family: var(--sw-font-mono);\n}\n\n.sw-hv-empty {\n  padding: 26px 18px;\n  display: flex;\n  flex-direction: column;\n  align-items: center;\n  justify-content: center;\n  text-align: center;\n  gap: var(--sw-space-2);\n  color: var(--sw-fg-muted);\n}\n\n.sw-hv-empty strong {\n  font-size: var(--sw-text-sm);\n  font-weight: var(--sw-weight-semibold);\n  color: var(--sw-fg);\n}\n\n.sw-hv-empty span {\n  font-size: var(--sw-text-xs);\n  max-width: 300px;\n}\n\n.sw-hv-empty code {\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-2xs);\n  padding: 1px 5px;\n  border-radius: var(--sw-radius-xs);\n  background: var(--sw-accent-soft);\n  color: var(--sw-accent);\n}\n\n/* =========================================================================\n * DAG View (.sw-dag-*)\n * ========================================================================= */\n\n.sw-dag-toolbar-right {\n  display: inline-flex;\n  align-items: center;\n  gap: var(--sw-space-1);\n}\n\n.sw-dag-zoom-label {\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg-muted);\n  min-width: 34px;\n  text-align: center;\n  font-variant-numeric: tabular-nums;\n}\n\n.sw-dag-viewport {\n  position: relative;\n  overflow: auto;\n  scrollbar-width: thin;\n  padding: 6px;\n  max-height: 400px;\n  background-image: radial-gradient(\n    var(--sw-border) 1px,\n    transparent 1px\n  );\n  background-size: 16px 16px;\n}\n\n.sw-dag-viewport-compact {\n  max-height: 290px;\n}\n\n.sw-dag-svg {\n  display: block;\n  margin: 0 auto;\n  transition: width var(--sw-dur-base) var(--sw-ease), height var(--sw-dur-base) var(--sw-ease);\n}\n\n.sw-dag-edge {\n  fill: none;\n  stroke: var(--sw-border-strong);\n  stroke-width: 1.75;\n  stroke-linecap: round;\n  transition: opacity var(--sw-dur-fast) var(--sw-ease), stroke var(--sw-dur-fast) var(--sw-ease), stroke-width var(--sw-dur-fast) var(--sw-ease);\n}\n\n.sw-dag-edge-done {\n  stroke: var(--sw-ok);\n  opacity: 0.72;\n}\n\n.sw-dag-edge-blocked {\n  stroke: var(--sw-danger);\n  opacity: 0.85;\n}\n\n.sw-dag-edge-cycle {\n  stroke: var(--sw-warn);\n  stroke-dasharray: 5 4;\n}\n\n.sw-dag-edge-active {\n  stroke: var(--sw-accent);\n  stroke-width: 2.3;\n  opacity: 1;\n}\n\n.sw-dag-edge-dim {\n  opacity: 0.16;\n}\n\n.sw-dag-node {\n  cursor: pointer;\n  outline: none;\n  transition: opacity var(--sw-dur-fast) var(--sw-ease);\n}\n\n.sw-dag-node-dim {\n  opacity: 0.34;\n}\n\n.sw-dag-node-bg {\n  fill: var(--sw-honey-cell);\n  stroke: var(--sw-card-border);\n  stroke-width: 1;\n  transition: stroke var(--sw-dur-fast) var(--sw-ease), fill var(--sw-dur-fast) var(--sw-ease);\n}\n\n.sw-dag-node:hover .sw-dag-node-bg {\n  stroke: var(--sw-border-strong);\n}\n\n.sw-dag-node:focus-visible .sw-dag-node-bg {\n  stroke: var(--sw-border-focus);\n  stroke-width: 2;\n}\n\n.sw-dag-node-sel .sw-dag-node-bg {\n  stroke: var(--sw-accent);\n  stroke-width: 1.8;\n  fill: color-mix(in srgb, var(--sw-accent) 6%, var(--sw-honey-cell));\n}\n\n.sw-dag-node-in_progress .sw-dag-node-tint { fill: color-mix(in srgb, var(--sw-ag-info) 5%, transparent); }\n.sw-dag-node-verifying .sw-dag-node-tint { fill: color-mix(in srgb, var(--sw-boost) 5%, transparent); }\n.sw-dag-node-done .sw-dag-node-tint { fill: color-mix(in srgb, var(--sw-ok) 6%, transparent); }\n.sw-dag-node-blocked .sw-dag-node-tint { fill: color-mix(in srgb, var(--sw-warn) 7%, transparent); }\n\n.sw-dag-node-pulse {\n  fill: none;\n  stroke: var(--sw-role-worker);\n  stroke-width: 1.5;\n  opacity: 0;\n  animation: sw-hv-node-pulse 2s var(--sw-ease-spring) infinite;\n  pointer-events: none;\n}\n\n.sw-dag-node-live-ring {\n  fill: none;\n  stroke: var(--sw-telemetry);\n  stroke-width: 2;\n  opacity: 0.72;\n  animation: sw-hv-telemetry-glow 1.9s var(--sw-ease) infinite;\n  pointer-events: none;\n}\n\n.sw-dag-node-verify-ring {\n  fill: none;\n  stroke: var(--sw-verify);\n  stroke-width: 2;\n  stroke-dasharray: 6 3;\n  opacity: 0.82;\n  animation: sw-hv-telemetry-glow 1.4s var(--sw-ease) infinite;\n  pointer-events: none;\n}\n\n@keyframes sw-hv-node-pulse {\n  0% { opacity: 0.65; stroke-width: 2; }\n  100% { opacity: 0; stroke-width: 6; }\n}\n\n@keyframes sw-hv-telemetry-glow {\n  0%, 100% { opacity: 0.35; }\n  50% { opacity: 0.92; }\n}\n\n.sw-dag-id {\n  font-family: var(--sw-font-mono);\n  font-size: 10.5px;\n  font-weight: var(--sw-weight-semibold);\n  fill: var(--sw-fg-muted);\n}\n\n.sw-dag-title {\n  font-family: var(--sw-font-sans);\n  font-size: 12px;\n  font-weight: var(--sw-weight-semibold);\n  fill: var(--sw-fg);\n}\n\n.sw-dag-meta {\n  font-family: var(--sw-font-sans);\n  font-size: 10px;\n  fill: var(--sw-fg-muted);\n  font-variant-numeric: tabular-nums;\n}\n\n.sw-dag-meta-mono {\n  font-family: var(--sw-font-mono);\n  font-size: 10px;\n  fill: var(--sw-fg-muted);\n}\n\n.sw-dag-legend {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  gap: 6px var(--sw-space-3);\n  padding: 6px 11px;\n  border-top: var(--sw-hairline) solid var(--sw-border);\n  background: var(--sw-bg-subtle);\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg-muted);\n}\n\n.sw-dag-drawer {\n  border-top: var(--sw-hairline) solid var(--sw-border);\n  padding: 10px var(--sw-space-3);\n  background: color-mix(in srgb, var(--sw-accent) 4%, var(--sw-bg-card));\n  display: flex;\n  flex-direction: column;\n  gap: var(--sw-space-2);\n  animation: sw-rise-in var(--sw-dur-base) var(--sw-ease-spring);\n}\n\n.sw-dag-drawer-head {\n  display: flex;\n  align-items: flex-start;\n  justify-content: space-between;\n  gap: var(--sw-space-2);\n}\n\n.sw-dag-drawer-title {\n  margin: 0;\n  font-size: var(--sw-text-sm);\n  font-weight: var(--sw-weight-semibold);\n  line-height: var(--sw-leading-tight);\n  color: var(--sw-fg);\n}\n\n.sw-dag-drawer-row {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  gap: 5px;\n  font-size: var(--sw-text-xs);\n}\n\n.sw-dag-drawer-lbl {\n  color: var(--sw-fg-muted);\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-semibold);\n  margin-right: 2px;\n}\n\n.sw-dag-acceptance {\n  margin: 0;\n  padding: 6px 9px;\n  border-radius: var(--sw-radius-sm);\n  border-left: 3px solid var(--sw-accent);\n  background: var(--sw-bg-subtle);\n  font-size: var(--sw-text-xs);\n  color: var(--sw-fg-2);\n  white-space: pre-wrap;\n  overflow-wrap: anywhere;\n}\n\n.sw-dag-path-list {\n  display: flex;\n  flex-wrap: wrap;\n  gap: var(--sw-space-1);\n}\n\n.sw-dag-path-chip {\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-2xs);\n  padding: 2px 6px;\n  border-radius: var(--sw-radius-xs);\n  background: var(--sw-bg-inline-code);\n  border: var(--sw-hairline) solid var(--sw-border);\n  color: var(--sw-fg);\n  overflow-wrap: anywhere;\n}\n\n.sw-dag-dep-btn {\n  display: inline-flex;\n  align-items: center;\n  gap: 3px;\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-2xs);\n  padding: 2px 6px;\n  border-radius: var(--sw-radius-xs);\n  border: var(--sw-hairline) solid var(--sw-border);\n  background: var(--sw-bg-card);\n  cursor: pointer;\n}\n\n.sw-dag-dep-btn:hover {\n  border-color: var(--sw-accent);\n  color: var(--sw-accent);\n}\n\n/* =========================================================================\n * Antigravity Flat-Top Warm Honeycomb View (.sw-hive-*)\n * ========================================================================= */\n\n.sw-hv-preview-only .sw-hive-preview {\n  border: none;\n  border-radius: 0;\n  background: transparent;\n}\n\n.sw-hive-stage {\n  position: relative;\n  padding: 10px 8px 8px;\n  overflow: hidden;\n  background:\n    radial-gradient(circle at 50% 50%, color-mix(in srgb, var(--sw-queen-crown) 7%, transparent) 0%, transparent 62%),\n    var(--sw-bg-card);\n}\n\n.sw-hive-stage-preview {\n  padding: 6px 4px 4px;\n  background: transparent;\n}\n\n.sw-hive-svg {\n  display: block;\n  width: 100%;\n  height: auto;\n  max-height: 390px;\n  margin: 0 auto;\n  overflow: visible;\n}\n\n.sw-hive-svg-compact {\n  max-height: 290px;\n}\n\n.sw-hive-svg-preview {\n  max-height: 220px;\n}\n\n.sw-hive-hex {\n  cursor: pointer;\n  outline: none;\n  transition: opacity var(--sw-dur-base) var(--sw-ease);\n}\n\n.sw-hive-hex-dim {\n  opacity: 0.34;\n}\n\n.sw-hive-hex-killed {\n  opacity: 0.42;\n}\n\n.sw-hive-poly {\n  fill: var(--sw-honey-cell);\n  stroke: var(--sw-honey-stroke);\n  stroke-width: 1.25;\n  stroke-linejoin: round;\n  transition: fill var(--sw-dur-fast) var(--sw-ease), stroke var(--sw-dur-fast) var(--sw-ease), stroke-width var(--sw-dur-fast) var(--sw-ease);\n}\n\n.sw-hive-hex-hub .sw-hive-poly {\n  fill: var(--sw-honey-cell-hub);\n  stroke: var(--sw-honey-hub-stroke);\n  stroke-width: 1.6;\n}\n\n.sw-hive-prog-ring {\n  fill: none;\n  stroke-width: 2.5;\n  stroke-linejoin: round;\n  stroke-linecap: round;\n  pointer-events: none;\n}\n\n.sw-hive-hex-killed .sw-hive-poly {\n  fill: var(--sw-bg-subtle);\n  stroke: var(--sw-border-strong);\n  stroke-dasharray: 4 3;\n}\n\n.sw-hive-hex:hover .sw-hive-poly {\n  stroke: var(--sw-border-strong);\n  stroke-width: 2;\n  filter: brightness(1.03);\n}\n\n.sw-hive-hex-sel .sw-hive-poly {\n  stroke: var(--sw-accent);\n  stroke-width: 2.5;\n}\n\n.sw-hive-hex-replay-sender .sw-hive-poly {\n  stroke: var(--sw-queen-crown);\n  stroke-width: 2.6;\n}\n\n.sw-hive-hex-replay-target .sw-hive-poly {\n  stroke: var(--sw-accent);\n  stroke-width: 2.4;\n}\n\n.sw-hive-pulse-ring {\n  fill: none;\n  stroke-width: 2;\n  stroke-linejoin: round;\n  pointer-events: none;\n  transform-box: fill-box;\n  transform-origin: center;\n  animation: sw-hive-ripple 2.1s var(--sw-ease-spring) infinite;\n}\n\n.sw-hive-telemetry-ring {\n  fill: none;\n  stroke: var(--sw-telemetry);\n  stroke-width: 2.2;\n  stroke-linejoin: round;\n  pointer-events: none;\n  opacity: 0.78;\n  animation: sw-hv-telemetry-glow 1.85s var(--sw-ease) infinite;\n}\n\n.sw-hive-verify-ring {\n  fill: none;\n  stroke: var(--sw-verify);\n  stroke-width: 2.3;\n  stroke-dasharray: 5 3;\n  stroke-linejoin: round;\n  pointer-events: none;\n  opacity: 0.85;\n  animation: sw-hv-telemetry-glow 1.35s var(--sw-ease) infinite;\n}\n\n.sw-hive-hex-live .sw-hive-poly {\n  stroke: var(--sw-telemetry);\n}\n\n.sw-hive-hex-verifying .sw-hive-poly {\n  stroke: var(--sw-verify);\n}\n\n.sw-hive-step-pill rect {\n  fill: color-mix(in srgb, var(--sw-telemetry) 15%, var(--sw-bg-card));\n  stroke: var(--sw-telemetry-border);\n  stroke-width: 0.9;\n}\n\n.sw-hive-step-pill text {\n  font-family: var(--sw-font-mono);\n  font-size: 7.6px;\n  font-weight: var(--sw-weight-semibold);\n  font-variant-numeric: tabular-nums;\n  fill: var(--sw-telemetry);\n}\n\n.sw-hive-step-pill-verify rect {\n  fill: color-mix(in srgb, var(--sw-verify) 15%, var(--sw-bg-card));\n  stroke: var(--sw-verify-border);\n}\n\n.sw-hive-step-pill-verify text {\n  fill: var(--sw-verify);\n}\n\n.sw-hive-runtime-chip rect {\n  fill: color-mix(in srgb, var(--sw-fg) 6%, var(--sw-bg-card));\n  stroke: var(--sw-runtime-border);\n  stroke-width: 0.9;\n}\n\n.sw-hive-runtime-chip text {\n  font-family: var(--sw-font-mono);\n  font-size: 7.4px;\n  font-weight: var(--sw-weight-medium);\n  fill: var(--sw-fg-2);\n}\n\n.sw-hive-runtime-chip-wsl rect {\n  fill: color-mix(in srgb, var(--sw-ag-info) 12%, var(--sw-bg-card));\n  stroke: var(--sw-runtime-wsl-border);\n}\n\n.sw-hive-runtime-chip-wsl text {\n  fill: var(--sw-fg);\n}\n\n@keyframes sw-hive-ripple {\n  0% { transform: scale(1); opacity: 0.72; }\n  100% { transform: scale(1.24); opacity: 0; }\n}\n\n.sw-hive-label {\n  font-family: var(--sw-font-mono);\n  font-size: 9.5px;\n  font-weight: var(--sw-weight-semibold);\n  fill: var(--sw-fg);\n  text-anchor: middle;\n  pointer-events: none;\n}\n\n.sw-hive-label-sm {\n  font-size: 8.6px;\n}\n\n.sw-hive-sub {\n  font-family: var(--sw-font-sans);\n  font-size: 8.5px;\n  fill: var(--sw-fg-muted);\n  text-anchor: middle;\n  pointer-events: none;\n}\n\n.sw-hive-sub-warn {\n  fill: var(--sw-warn);\n  font-weight: var(--sw-weight-medium);\n}\n\n.sw-hive-edge {\n  fill: none;\n  stroke-linecap: round;\n  pointer-events: none;\n  transition: opacity var(--sw-dur-base) var(--sw-ease);\n}\n\n.sw-hive-edge-hist {\n  opacity: 0.14;\n  stroke-width: 1.1;\n}\n\n.sw-hive-edge-active {\n  opacity: 0.72;\n  stroke-width: 1.65;\n  stroke-dasharray: 4 4;\n  animation: sw-edge-flow 1.1s linear infinite;\n}\n\n.sw-hive-edge-wait {\n  stroke: var(--sw-warn);\n  stroke-width: 1.6;\n  stroke-dasharray: 4 4;\n  opacity: 0.65;\n  animation: sw-hv-march 1s linear infinite;\n}\n\n@keyframes sw-hv-march {\n  to {\n    stroke-dashoffset: -8;\n  }\n}\n\n.sw-hive-edge-dot {\n  pointer-events: none;\n}\n\n.sw-hive-hover-bar {\n  position: absolute;\n  left: 10px;\n  bottom: var(--sw-space-2);\n  max-width: calc(100% - 20px);\n  padding: 3px 9px;\n  border-radius: var(--sw-radius-pill);\n  corner-shape: round;\n  background: var(--sw-bg-glass);\n  border: var(--sw-hairline) solid var(--sw-border);\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg);\n  display: inline-flex;\n  align-items: center;\n  gap: 6px;\n  backdrop-filter: var(--sw-backdrop-glass);\n  -webkit-backdrop-filter: var(--sw-backdrop-glass);\n  box-shadow: var(--sw-shadow-xs);\n  pointer-events: none;\n  white-space: nowrap;\n  overflow: hidden;\n  text-overflow: ellipsis;\n}\n\n.sw-hive-hover-tool {\n  max-width: 140px;\n  overflow: hidden;\n  text-overflow: ellipsis;\n  color: var(--sw-telemetry);\n}\n\n/* Timeline replay scrubber */\n.sw-hive-replay {\n  border-top: var(--sw-hairline) solid var(--sw-border);\n  padding: var(--sw-space-2) 11px;\n  background: var(--sw-bg-subtle);\n  display: flex;\n  flex-direction: column;\n  gap: 6px;\n}\n\n.sw-hive-replay-controls {\n  display: flex;\n  align-items: center;\n  gap: 6px;\n}\n\n.sw-hive-scrubber {\n  flex: 1;\n  height: 18px;\n  margin: 0;\n  appearance: none;\n  -webkit-appearance: none;\n  background: transparent;\n  cursor: pointer;\n}\n\n.sw-hive-scrubber::-webkit-slider-runnable-track {\n  height: 3px;\n  border-radius: 999px;\n  background: var(--sw-secondary);\n}\n\n.sw-hive-scrubber::-webkit-slider-thumb {\n  appearance: none;\n  -webkit-appearance: none;\n  width: 10px;\n  height: 16px;\n  margin-top: -6.5px;\n  border-radius: 4px;\n  background: var(--sw-fg);\n  box-shadow: 0 0 0 2px var(--sw-bg-card);\n}\n\n.sw-hive-scrubber::-moz-range-track {\n  height: 3px;\n  border-radius: 999px;\n  background: var(--sw-secondary);\n}\n\n.sw-hive-scrubber::-moz-range-thumb {\n  width: 10px;\n  height: 16px;\n  border-radius: 4px;\n  border: 0;\n  background: var(--sw-fg);\n}\n\n.sw-hive-truncated {\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg-muted);\n}\n\n.sw-hive-replay-msg {\n  display: flex;\n  align-items: baseline;\n  gap: 6px;\n  font-size: var(--sw-text-xs);\n  color: var(--sw-fg-muted);\n  padding: var(--sw-space-1) var(--sw-space-2);\n  border-radius: var(--sw-radius-sm);\n  background: var(--sw-bg-card);\n  border: var(--sw-hairline) solid var(--sw-border);\n}\n\n.sw-hive-replay-snippet {\n  flex: 1;\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n  color: var(--sw-fg);\n}\n\n.sw-hive-seq-btn {\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-semibold);\n  color: var(--sw-accent);\n  background: var(--sw-accent-soft);\n  border: none;\n  border-radius: var(--sw-radius-xs);\n  padding: 1px 6px;\n  cursor: pointer;\n  white-space: nowrap;\n  flex: none;\n  font-variant-numeric: tabular-nums;\n}\n\n.sw-hive-seq-btn:hover {\n  filter: brightness(1.06);\n}\n\n/* Member inspector card */\n.sw-hive-inspector {\n  border-top: var(--sw-hairline) solid var(--sw-border);\n  padding: 10px var(--sw-space-3);\n  background: color-mix(in srgb, var(--sw-role-coord-fill) 4%, var(--sw-bg-card));\n  display: flex;\n  flex-direction: column;\n  gap: 7px;\n  animation: sw-rise-in var(--sw-dur-base) var(--sw-ease-spring);\n}\n\n.sw-hive-inspector-head {\n  display: flex;\n  align-items: center;\n  gap: 7px;\n  flex-wrap: wrap;\n}\n\n.sw-hive-inspector-name {\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-sm);\n  font-weight: var(--sw-weight-semibold);\n  color: var(--sw-fg);\n}\n\n.sw-hive-inspector-meta {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 6px;\n  align-items: center;\n  font-size: var(--sw-text-xs);\n  color: var(--sw-fg-muted);\n}\n\n.sw-hive-legend {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 6px var(--sw-space-3);\n  padding: 6px 11px;\n  border-top: var(--sw-hairline) solid var(--sw-border);\n  background: var(--sw-bg-subtle);\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg-muted);\n}\n\n/* =========================================================================\n * Phase C: Live Telemetry, Quick Actions, Inline Steer & Shadow Verify\n * ========================================================================= */\n\n.sw-hv-quick-actions {\n  display: flex;\n  flex-wrap: nowrap;\n  align-items: center;\n  gap: 5px;\n  width: 100%;\n  min-width: 0;\n}\n\n.sw-hv-quick-actions > .sw-hv-btn {\n  flex: 0 1 auto;\n  overflow: hidden;\n  text-overflow: ellipsis;\n}\n\n.sw-hv-quick-actions > .sw-menu-wrap {\n  flex: none;\n}\n\n.sw-hv-quick-actions .sw-menu-trigger {\n  height: 24px;\n  width: 24px;\n}\n\n.sw-hv-live-dot {\n  width: 6px;\n  height: 6px;\n  border-radius: 50%;\n  corner-shape: round;\n  background: var(--sw-fg-faint);\n  flex: none;\n}\n\n.sw-hv-live-dot-active {\n  background: var(--sw-telemetry-dot);\n  animation: sw-hv-telemetry-glow 1.6s var(--sw-ease) infinite;\n}\n\n.sw-hv-live-panel {\n  display: flex;\n  flex-direction: column;\n  gap: 6px;\n  padding: 8px 9px;\n  border-radius: var(--sw-radius-sm);\n  border: var(--sw-hairline) solid var(--sw-telemetry-border);\n  background: color-mix(in srgb, var(--sw-telemetry) 6%, var(--sw-bg-card));\n  font-size: var(--sw-text-xs);\n}\n\n.sw-hv-live-head {\n  display: flex;\n  align-items: center;\n  flex-wrap: wrap;\n  gap: 6px;\n}\n\n.sw-hv-live-phase {\n  font-weight: var(--sw-weight-semibold);\n  color: var(--sw-fg);\n}\n\n.sw-hv-live-elapsed {\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg-2);\n  font-variant-numeric: tabular-nums;\n}\n\n.sw-hv-live-current {\n  display: flex;\n  align-items: baseline;\n  gap: 6px;\n  flex-wrap: wrap;\n  padding: 4px 7px;\n  border-radius: var(--sw-radius-xs);\n  background: var(--sw-bg-card);\n  border: var(--sw-hairline) solid var(--sw-border);\n}\n\n.sw-hv-live-tool {\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-semibold);\n  color: var(--sw-telemetry);\n  flex: none;\n}\n\n.sw-hv-live-target {\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg-2);\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n  max-width: 100%;\n}\n\n.sw-hv-live-list {\n  list-style: none;\n  margin: 0;\n  padding: 0;\n  display: flex;\n  flex-direction: column;\n  gap: 3px;\n}\n\n.sw-hv-live-item {\n  display: grid;\n  grid-template-columns: 12px auto minmax(0, 1fr) auto;\n  align-items: center;\n  gap: 6px;\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg-muted);\n}\n\n.sw-hv-live-mark {\n  text-align: center;\n  font-weight: var(--sw-weight-semibold);\n  color: var(--sw-telemetry);\n}\n\n.sw-hv-live-mark-ok {\n  color: var(--sw-ok);\n}\n\n.sw-hv-live-mark-err {\n  color: var(--sw-danger);\n}\n\n.sw-hv-live-item-tool {\n  color: var(--sw-fg-2);\n  font-weight: var(--sw-weight-medium);\n  white-space: nowrap;\n}\n\n.sw-hv-live-item-target {\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n}\n\n.sw-hv-live-item-dur {\n  color: var(--sw-fg-2);\n  font-variant-numeric: tabular-nums;\n  white-space: nowrap;\n}\n\n.sw-hv-live-empty {\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg-muted);\n}\n\n.sw-hv-steer-box {\n  display: flex;\n  flex-direction: column;\n  gap: 4px;\n}\n\n.sw-hv-steer-row {\n  display: flex;\n  align-items: center;\n  gap: 5px;\n  flex-wrap: wrap;\n}\n\n.sw-hv-steer-input {\n  flex: 1 1 160px;\n  height: 26px;\n  padding: 0 8px;\n  border-radius: var(--sw-radius-sm);\n  border: var(--sw-hairline) solid var(--sw-border-strong);\n  background: var(--sw-field);\n  color: var(--sw-fg);\n  font-size: var(--sw-text-xs);\n}\n\n.sw-hv-steer-input::placeholder {\n  color: var(--sw-fg-faint);\n}\n\n.sw-hv-steer-err {\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-danger);\n}\n\n.sw-hv-shadow-bar {\n  display: flex;\n  align-items: center;\n  gap: 7px;\n  padding: 6px 10px;\n  border-radius: var(--sw-radius-sm);\n  border: var(--sw-hairline) solid var(--sw-verify-border);\n  background-color: var(--sw-verify-soft);\n  font-size: var(--sw-text-xs);\n  color: var(--sw-fg);\n  min-width: 0;\n}\n\n.sw-hv-shadow-bar-text {\n  flex: 1;\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n  color: var(--sw-fg-2);\n  font-size: var(--sw-text-2xs);\n}\n\n.sw-hv-shadow-card {\n  display: flex;\n  flex-direction: column;\n  gap: 4px;\n  padding: 7px 9px;\n  border-radius: var(--sw-radius-sm);\n  border: var(--sw-hairline) solid var(--sw-verify-border);\n  background-color: var(--sw-verify-soft);\n  font-size: var(--sw-text-xs);\n}\n\n.sw-hv-shadow-head {\n  display: flex;\n  align-items: center;\n  flex-wrap: wrap;\n  gap: 6px;\n}\n\n.sw-hv-shadow-member {\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-semibold);\n  color: var(--sw-fg);\n}\n\n.sw-hv-shadow-meta {\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg-muted);\n}\n\n.sw-hv-shadow-cmd {\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg);\n  overflow-wrap: anywhere;\n}\n\n.sw-hv-shadow-summary {\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg-2);\n  overflow-wrap: anywhere;\n}\n\n.sw-hv-shadow-tail {\n  margin: 2px 0 0;\n  padding: 5px 7px;\n  border-radius: var(--sw-radius-xs);\n  border: var(--sw-hairline) solid var(--sw-border);\n  background: var(--sw-bg-code);\n  color: var(--sw-fg-2);\n  font-family: var(--sw-font-mono);\n  font-size: 10.5px;\n  line-height: 1.4;\n  white-space: pre-wrap;\n  overflow-wrap: anywhere;\n  max-height: 108px;\n  overflow: auto;\n}\n\n/* =========================================================================\n * Screenshot Progress Reel (.sw-reel-*)\n * ========================================================================= */\n\n.sw-reel-root {\n  border: var(--sw-hairline) solid var(--sw-border);\n  border-radius: var(--sw-radius-md);\n  background: var(--sw-bg-card);\n  overflow: hidden;\n  display: flex;\n  flex-direction: column;\n}\n\n.sw-reel-head {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: var(--sw-space-2);\n  padding: var(--sw-space-2) 11px;\n  border-bottom: var(--sw-hairline) solid var(--sw-border);\n  background: var(--sw-bg-subtle);\n  flex-wrap: wrap;\n}\n\n.sw-reel-title {\n  display: inline-flex;\n  align-items: center;\n  gap: 6px;\n  font-size: var(--sw-text-xs);\n  font-weight: var(--sw-weight-semibold);\n}\n\n.sw-reel-body {\n  padding: 10px;\n  display: flex;\n  flex-direction: column;\n  gap: var(--sw-space-2);\n}\n\n.sw-reel-compare-bar {\n  display: flex;\n  align-items: center;\n  gap: 6px;\n  flex-wrap: wrap;\n  font-size: var(--sw-text-xs);\n}\n\n.sw-reel-select {\n  flex: 1;\n  min-width: 110px;\n  height: 26px;\n  padding: 0 7px;\n  border-radius: var(--sw-radius-sm);\n  border: var(--sw-hairline) solid var(--sw-border);\n  background: var(--sw-field);\n  color: var(--sw-fg);\n  font-size: var(--sw-text-xs);\n}\n\n.sw-reel-stage {\n  position: relative;\n  width: 100%;\n  aspect-ratio: 16 / 10;\n  border-radius: 8px;\n  overflow: hidden;\n  border: var(--sw-hairline) solid var(--sw-card-border);\n  background: #0b0c0e;\n  user-select: none;\n  touch-action: none;\n}\n\n.sw-reel-img {\n  position: absolute;\n  inset: 0;\n  width: 100%;\n  height: 100%;\n  object-fit: contain;\n  display: block;\n}\n\n.sw-reel-img-single {\n  cursor: zoom-in;\n}\n\n.sw-reel-compare-layer {\n  position: absolute;\n  inset: 0;\n  pointer-events: none;\n}\n\n.sw-reel-compare-divider {\n  position: absolute;\n  top: 0;\n  bottom: 0;\n  width: 2px;\n  margin-left: -1px;\n  background: rgba(255, 255, 255, 0.92);\n  box-shadow: 0 0 8px rgba(0, 0, 0, 0.45);\n  z-index: 3;\n  pointer-events: none;\n}\n\n.sw-reel-compare-knob {\n  position: absolute;\n  top: 50%;\n  left: 50%;\n  transform: translate(-50%, -50%);\n  width: 28px;\n  height: 28px;\n  border-radius: 50%;\n  corner-shape: round;\n  background: var(--sw-fg-on-accent);\n  color: #0f1115;\n  border: var(--sw-hairline) solid rgba(0, 0, 0, 0.25);\n  box-shadow: 0 3px 10px rgba(0, 0, 0, 0.32);\n  display: grid;\n  place-items: center;\n  font-size: var(--sw-text-xs);\n  font-weight: var(--sw-weight-semibold);\n}\n\n.sw-reel-compare-range {\n  position: absolute;\n  inset: 0;\n  width: 100%;\n  height: 100%;\n  margin: 0;\n  opacity: 0;\n  cursor: ew-resize;\n  z-index: 4;\n}\n\n.sw-reel-tag {\n  position: absolute;\n  top: var(--sw-space-2);\n  z-index: 5;\n  padding: 2px 8px;\n  border-radius: var(--sw-radius-xs);\n  background: rgba(12, 14, 18, 0.84);\n  color: #f8fafc;\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-medium);\n  backdrop-filter: blur(6px);\n  border: var(--sw-hairline) solid rgba(255, 255, 255, 0.22);\n  display: inline-flex;\n  align-items: center;\n  gap: 5px;\n  max-width: 68%;\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n  font-variant-numeric: tabular-nums;\n}\n\n.sw-reel-tag-retry {\n  height: 18px;\n  padding: 0 6px;\n  border-radius: var(--sw-radius-xs);\n  border: var(--sw-hairline) solid rgba(255, 255, 255, 0.35);\n  background: #f8fafc;\n  color: #0f172a;\n  font-size: 10px;\n  font-weight: var(--sw-weight-semibold);\n  line-height: 1;\n  cursor: pointer;\n}\n\n.sw-reel-tag-retry:hover {\n  background: #e2e8f0;\n}\n\n.sw-reel-tag-left { left: var(--sw-space-2); }\n.sw-reel-tag-right { right: var(--sw-space-2); }\n\n.sw-reel-zoom-btn {\n  position: absolute;\n  top: var(--sw-space-2);\n  right: var(--sw-space-2);\n  z-index: 5;\n  width: 26px;\n  height: 26px;\n  border-radius: 6px;\n  border: none;\n  background: rgba(0, 0, 0, 0.7);\n  color: #fff;\n  display: grid;\n  place-items: center;\n  cursor: pointer;\n}\n\n.sw-reel-zoom-btn:hover {\n  background: rgba(0, 0, 0, 0.88);\n}\n\n.sw-reel-nav {\n  position: absolute;\n  top: 50%;\n  transform: translateY(-50%);\n  z-index: 5;\n  width: 28px;\n  height: 40px;\n  border-radius: var(--sw-radius-xs);\n  border: var(--sw-hairline) solid rgba(255, 255, 255, 0.2);\n  background: rgba(12, 14, 18, 0.72);\n  color: #f8fafc;\n  display: grid;\n  place-items: center;\n  cursor: pointer;\n  font-size: 18px;\n  line-height: 1;\n}\n\n.sw-reel-nav:hover:not(:disabled) {\n  background: rgba(12, 14, 18, 0.88);\n}\n\n.sw-reel-nav:disabled {\n  opacity: 0.25;\n  cursor: default;\n}\n\n.sw-reel-nav-prev { left: 6px; }\n.sw-reel-nav-next { right: 6px; }\n\n.sw-reel-fallback {\n  position: absolute;\n  inset: 0;\n  display: flex;\n  flex-direction: column;\n  align-items: center;\n  justify-content: center;\n  gap: 6px;\n  padding: var(--sw-space-4);\n  text-align: center;\n  color: var(--sw-fg-muted);\n  background: var(--sw-bg-subtle);\n}\n\n.sw-reel-fallback strong {\n  color: var(--sw-fg);\n  font-size: var(--sw-text-xs);\n  font-weight: var(--sw-weight-semibold);\n}\n\n.sw-reel-fallback-hint {\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg-2);\n  max-width: 320px;\n  line-height: 1.45;\n}\n\n.sw-reel-lightbox .sw-reel-fallback {\n  background: rgba(15, 17, 23, 0.92);\n  color: rgba(248, 250, 252, 0.86);\n}\n\n.sw-reel-lightbox .sw-reel-fallback strong {\n  color: #f8fafc;\n}\n\n.sw-reel-lightbox .sw-reel-fallback-hint {\n  color: rgba(226, 232, 240, 0.86);\n}\n\n.sw-reel-lightbox .sw-reel-fallback .sw-hv-btn {\n  background: rgba(255, 255, 255, 0.12);\n  border-color: rgba(255, 255, 255, 0.28);\n  color: #f8fafc;\n}\n\n.sw-reel-lightbox .sw-reel-fallback .sw-hv-btn:hover:not(:disabled) {\n  background: rgba(255, 255, 255, 0.22);\n}\n\n.sw-reel-caption-bar {\n  display: flex;\n  align-items: flex-start;\n  justify-content: space-between;\n  gap: var(--sw-space-2);\n  padding: 6px 8px;\n  border-radius: var(--sw-radius-xs);\n  background: var(--sw-bg-subtle);\n  border: var(--sw-hairline) solid var(--sw-border-subtle);\n}\n\n.sw-reel-caption-main {\n  flex: 1;\n  display: flex;\n  flex-direction: column;\n  gap: 2px;\n}\n\n.sw-reel-caption {\n  margin: 0;\n  font-size: var(--sw-text-xs);\n  font-weight: var(--sw-weight-medium);\n  color: var(--sw-fg);\n  overflow-wrap: anywhere;\n}\n\n.sw-reel-meta {\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg-2);\n  display: flex;\n  flex-wrap: wrap;\n  gap: 6px;\n  align-items: center;\n  font-variant-numeric: tabular-nums;\n}\n\n/* Antigravity o2-rtrack dot-notched scrubber timeline */\n.sw-reel-track {\n  position: relative;\n  height: 22px;\n  margin-top: 2px;\n}\n\n.sw-reel-track::before {\n  content: '';\n  position: absolute;\n  left: 0;\n  right: 0;\n  top: 10px;\n  height: 2px;\n  border-radius: 2px;\n  background: var(--sw-secondary);\n}\n\n.sw-reel-track > i {\n  position: absolute;\n  top: 8px;\n  width: 6px;\n  height: 6px;\n  margin-left: -3px;\n  border-radius: 999px;\n  background: color-mix(in srgb, var(--sw-fg-faint) 75%, transparent);\n  pointer-events: none;\n}\n\n.sw-reel-track > i.sw-reel-track-dot-on {\n  background: var(--sw-fg);\n}\n\n.sw-reel-scrub {\n  position: absolute;\n  inset: 0;\n  width: 100%;\n  height: 22px;\n  margin: 0;\n  background: transparent;\n  appearance: none;\n  -webkit-appearance: none;\n  cursor: pointer;\n}\n\n.sw-reel-scrub::-webkit-slider-thumb {\n  appearance: none;\n  -webkit-appearance: none;\n  width: 12px;\n  height: 18px;\n  border-radius: 5px;\n  background: var(--sw-fg);\n  box-shadow: 0 0 0 3px var(--sw-bg-card);\n}\n\n.sw-reel-scrub::-moz-range-thumb {\n  width: 12px;\n  height: 18px;\n  border-radius: 5px;\n  background: var(--sw-fg);\n  border: 0;\n}\n\n.sw-reel-strip {\n  display: flex;\n  gap: 6px;\n  overflow-x: auto;\n  scrollbar-width: thin;\n  padding: 2px 2px var(--sw-space-1);\n}\n\n.sw-reel-thumb {\n  position: relative;\n  flex: none;\n  width: 84px;\n  aspect-ratio: 16 / 10;\n  padding: 0;\n  border-radius: var(--sw-radius-xs);\n  overflow: hidden;\n  border: 1.5px solid var(--sw-border);\n  background: var(--sw-bg-subtle);\n  cursor: pointer;\n  opacity: 0.68;\n  transition: opacity var(--sw-dur-fast) var(--sw-ease), border-color var(--sw-dur-fast) var(--sw-ease);\n}\n\n.sw-reel-thumb:hover {\n  opacity: 0.94;\n}\n\n.sw-reel-thumb[aria-current='true'] {\n  opacity: 1;\n  border-color: var(--sw-accent);\n  box-shadow: 0 0 0 1px var(--sw-accent);\n}\n\n.sw-reel-thumb-img {\n  width: 100%;\n  height: 100%;\n  object-fit: cover;\n  display: block;\n}\n\n.sw-reel-thumb-fallback {\n  width: 100%;\n  height: 100%;\n  display: grid;\n  place-items: center;\n  color: var(--sw-fg-muted);\n}\n\n.sw-reel-thumb-seq {\n  position: absolute;\n  left: 3px;\n  bottom: 3px;\n  padding: 1px var(--sw-space-1);\n  border-radius: var(--sw-radius-xs);\n  background: rgba(12, 14, 18, 0.86);\n  color: #f8fafc;\n  font-family: var(--sw-font-mono);\n  font-size: 9.5px;\n  font-weight: var(--sw-weight-medium);\n  line-height: 1.2;\n  font-variant-numeric: tabular-nums;\n}\n\n.sw-reel-lightbox-counter {\n  font-size: var(--sw-text-xs);\n  color: rgba(248, 250, 252, 0.86);\n  font-variant-numeric: tabular-nums;\n}\n\n/* Fullscreen Lightbox Modal */\n.sw-reel-lightbox {\n  position: fixed;\n  inset: 0;\n  z-index: var(--sw-z-lightbox);\n  background: var(--sw-bg-mask-photo);\n  color: var(--sw-fg-on-accent);\n  display: flex;\n  flex-direction: column;\n  gap: 10px;\n  padding: 14px var(--sw-space-4);\n  animation: sw-fade-in var(--sw-dur-base) var(--sw-ease);\n}\n\n.sw-reel-lightbox-head {\n  display: flex;\n  align-items: center;\n  gap: 10px;\n  flex-wrap: wrap;\n}\n\n.sw-reel-lightbox-head .sw-hv-btn {\n  background: rgba(255, 255, 255, 0.08);\n  border-color: rgba(255, 255, 255, 0.18);\n  color: var(--sw-fg-on-accent);\n}\n\n.sw-reel-lightbox-head .sw-hv-btn:hover:not(:disabled) {\n  background: rgba(255, 255, 255, 0.16);\n}\n\n.sw-reel-lightbox-spacer {\n  flex: 1;\n}\n\n.sw-reel-lightbox-stage {\n  position: relative;\n  flex: 1;\n  min-height: 0;\n  border-radius: var(--sw-radius-md);\n  overflow: hidden;\n  background: rgba(255, 255, 255, 0.03);\n  border: var(--sw-hairline) solid rgba(255, 255, 255, 0.1);\n}\n\n.sw-reel-lightbox-scroll {\n  position: absolute;\n  inset: 0;\n  display: grid;\n  place-items: center;\n  overflow: hidden;\n}\n\n.sw-reel-lightbox-scroll-fit {\n  grid-template: minmax(0, 1fr) / minmax(0, 1fr);\n}\n\n.sw-reel-lightbox-scroll-zoom {\n  overflow: auto;\n  place-items: start;\n}\n\n.sw-reel-lightbox-img {\n  max-width: 100%;\n  max-height: 100%;\n  object-fit: contain;\n  cursor: zoom-in;\n  display: block;\n}\n\n.sw-reel-lightbox-img-zoom {\n  max-width: none;\n  max-height: none;\n  cursor: zoom-out;\n}\n\n.sw-reel-lightbox-foot {\n  display: flex;\n  flex-direction: column;\n  gap: 6px;\n}\n\n.sw-reel-lightbox-cap {\n  margin: 0;\n  font-size: var(--sw-text-sm);\n  color: var(--sw-fg-on-accent);\n}\n\n.sw-reel-lightbox-meta {\n  font-size: var(--sw-text-xs);\n  color: rgba(248, 250, 252, 0.84);\n  font-family: var(--sw-font-mono);\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n}\n\n/* =========================================================================\n * Reduced Motion Compliance\n * ========================================================================= */\n\n@media (prefers-reduced-motion: reduce) {\n  .sw-dag-node-pulse,\n  .sw-dag-node-live-ring,\n  .sw-dag-node-verify-ring,\n  .sw-hive-pulse-ring,\n  .sw-hive-telemetry-ring,\n  .sw-hive-verify-ring,\n  .sw-hive-edge-active,\n  .sw-hive-edge-wait,\n  .sw-hv-live-dot-active,\n  .sw-verify-bar-active,\n  .sw-dag-drawer,\n  .sw-hive-inspector,\n  .sw-reel-lightbox {\n    animation: none !important;\n  }\n\n  .sw-dag-svg,\n  .sw-dag-edge,\n  .sw-dag-node,\n  .sw-dag-node-bg,\n  .sw-hive-hex,\n  .sw-hive-poly,\n  .sw-hive-edge,\n  .sw-hv-seg-btn,\n  .sw-hv-btn,\n  .sw-reel-thumb {\n    transition: none !important;\n  }\n}\n\n\n/* src/ui/surfaces.css */\n/* Scoped styles for native DSH surfaces & Git Tree LandDiffModal.\n * Strictly consumes `--sw-*` design tokens from `src/ui/tokens.css` (bundled first).\n * Zero bare element resets; zero hardcoded hex colors; `corner-shape: round` on all\n * circles & pills; standard weights (400/500/600) only; tabular numerals on counts.\n */\n\n/* ---------------------------------------------------------------------------\n * 1. Composer Dock (`conversation.input.dock`, order: 20)\n * --------------------------------------------------------------------------- */\n\n.sw-dock-wrap {\n  container-type: inline-size;\n  box-sizing: border-box;\n  width: calc(\n    100% -\n    var(--dsh-composer-side-clearance, 0px) -\n    var(--dsh-composer-side-clearance, 0px) -\n    var(--dsh-composer-dock-inset, 0px) -\n    var(--dsh-composer-dock-inset, 0px) -\n    var(--dsh-composer-dock-inset, 0px) -\n    var(--dsh-composer-dock-inset, 0px)\n  );\n  margin: 0 auto 6px;\n  font-family: var(--sw-font-sans);\n  color: var(--sw-fg);\n}\n\n.sw-dock-wrap *,\n.sw-cmd-card *,\n.sw-modal-backdrop * {\n  box-sizing: border-box;\n}\n\n.sw-dock-capsule {\n  position: relative;\n  isolation: isolate;\n  overflow: hidden;\n  display: flex;\n  align-items: center;\n  gap: var(--sw-space-2);\n  width: 100%;\n  max-width: calc(var(--dsh-composer-card-max-width, 960px) - 4 * var(--dsh-composer-dock-inset, 0px));\n  height: 34px;\n  margin: 0 auto;\n  padding: 3px 6px 3px 10px;\n  border-radius: var(--sw-radius-md);\n  border: var(--sw-hairline) solid var(--sw-card-border);\n  box-shadow: var(--sw-shadow-xs);\n  font-size: var(--sw-text-xs);\n  line-height: var(--sw-leading-tight);\n}\n\n.sw-dock-capsule::before {\n  position: absolute;\n  z-index: -1;\n  inset: 0;\n  border-radius: inherit;\n  background: color-mix(in srgb, var(--sw-bg-card) 92%, transparent);\n  backdrop-filter: var(--sw-backdrop-glass);\n  -webkit-backdrop-filter: var(--sw-backdrop-glass);\n  content: '';\n  pointer-events: none;\n}\n\n.sw-dock-progress {\n  position: absolute;\n  left: 0;\n  right: 0;\n  bottom: 0;\n  height: 2px;\n  background: var(--sw-accent-soft);\n  pointer-events: none;\n}\n\n.sw-dock-progress-fill {\n  height: 100%;\n  background: linear-gradient(90deg, var(--sw-accent), var(--sw-ok));\n  transition: width var(--sw-dur-base) var(--sw-ease-spring);\n}\n\n.sw-dock-main {\n  display: flex;\n  align-items: center;\n  gap: 7px;\n  flex: 1 1 auto;\n  min-width: 0;\n  overflow: hidden;\n}\n\n.sw-dock-dot {\n  position: relative;\n  width: 7px;\n  height: 7px;\n  border-radius: 50%;\n  corner-shape: round;\n  flex: none;\n}\n\n.sw-dock-dot-active {\n  background: var(--sw-ok-dot);\n}\n\n.sw-dock-dot-active::after {\n  content: '';\n  position: absolute;\n  inset: 0;\n  border-radius: 50%;\n  corner-shape: round;\n  background: var(--sw-ok-dot);\n  opacity: 0.5;\n  animation: sw-pulse-ring 2.2s var(--sw-ease-spring) infinite;\n  pointer-events: none;\n}\n\n.sw-dock-dot-paused {\n  background: var(--sw-warn-dot);\n  box-shadow: 0 0 0 3px var(--sw-warn-soft);\n}\n\n.sw-dock-dot-attention {\n  background: var(--sw-attention-dot);\n}\n\n.sw-dock-dot-attention::after {\n  content: '';\n  position: absolute;\n  inset: 0;\n  border-radius: 50%;\n  corner-shape: round;\n  background: var(--sw-attention-dot);\n  opacity: 0.52;\n  animation: sw-pulse-ring 1.7s var(--sw-ease-spring) infinite;\n  pointer-events: none;\n}\n\n.sw-dock-ticker {\n  display: inline-flex;\n  align-items: center;\n  gap: 6px;\n  flex: 1 1 auto;\n  min-width: 0;\n  overflow: hidden;\n  color: var(--sw-telemetry);\n}\n\n.sw-dock-ticker-text {\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n  font-size: var(--sw-text-xs);\n  font-weight: var(--sw-weight-medium);\n}\n\n.sw-dock-telemetry-pill {\n  display: inline-flex;\n  align-items: center;\n  flex: none;\n  padding: 2px 7px;\n  border-radius: var(--sw-radius-pill);\n  corner-shape: round;\n  border: var(--sw-hairline) solid var(--sw-telemetry-border);\n  background: var(--sw-telemetry-soft);\n  color: var(--sw-telemetry);\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-medium);\n  white-space: nowrap;\n}\n\n.sw-dock-glyph {\n  display: inline-flex;\n  flex: none;\n  color: var(--sw-accent);\n}\n\n.sw-dock-mode {\n  display: inline-flex;\n  align-items: center;\n  flex: none;\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-semibold);\n  line-height: 1;\n  padding: 3px 7px;\n  border-radius: var(--sw-radius-pill);\n  corner-shape: round;\n  white-space: nowrap;\n}\n\n.sw-dock-mode-swarm {\n  background: var(--sw-role-worker-soft);\n  color: var(--sw-role-worker);\n  border: var(--sw-hairline) solid var(--sw-role-worker-border);\n}\n\n.sw-dock-mode-boost {\n  background: var(--sw-boost-gradient);\n  color: var(--sw-boost);\n  border: var(--sw-hairline) solid var(--sw-boost-border);\n}\n\n.sw-dock-mode-teamwork {\n  background: var(--sw-accent-soft);\n  color: var(--sw-accent);\n  border: var(--sw-hairline) solid var(--sw-accent-border);\n}\n\n.sw-dock-mode-fast {\n  background: var(--sw-role-coord-soft);\n  color: var(--sw-role-coord);\n  border: var(--sw-hairline) solid var(--sw-role-coord-border);\n}\n\n.sw-dock-phase {\n  flex: none;\n  font-weight: var(--sw-weight-semibold);\n  color: var(--sw-fg);\n  white-space: nowrap;\n}\n\n.sw-dock-sep {\n  color: var(--sw-fg-faint);\n  flex: none;\n}\n\n.sw-dock-title {\n  flex: 1 1 auto;\n  min-width: 0;\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n  color: var(--sw-fg-2);\n}\n\n.sw-dock-stats {\n  display: inline-flex;\n  align-items: center;\n  gap: var(--sw-space-2);\n  flex: none;\n  font-variant-numeric: tabular-nums;\n}\n\n.sw-dock-stat {\n  color: var(--sw-fg-muted);\n  white-space: nowrap;\n  font-size: var(--sw-text-xs);\n}\n\n.sw-dock-stat-compact {\n  display: none;\n}\n\n.sw-dock-stat-warn {\n  color: var(--sw-danger);\n  font-weight: var(--sw-weight-semibold);\n}\n\n.sw-dock-actions {\n  display: inline-flex;\n  align-items: center;\n  gap: 5px;\n  flex: none;\n}\n\n.sw-dock-btn {\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  gap: var(--sw-space-1);\n  height: 24px;\n  padding: 0 9px;\n  border-radius: var(--sw-radius-pill);\n  corner-shape: round;\n  border: var(--sw-hairline) solid var(--sw-border);\n  background: transparent;\n  color: var(--sw-fg);\n  font: inherit;\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-medium);\n  white-space: nowrap;\n  cursor: pointer;\n  transition: background-color var(--sw-dur-fast) var(--sw-ease),\n    border-color var(--sw-dur-fast) var(--sw-ease),\n    color var(--sw-dur-fast) var(--sw-ease);\n}\n\n.sw-dock-btn:hover:not(:disabled) {\n  background: var(--sw-hover);\n  border-color: var(--sw-border-strong);\n}\n\n.sw-dock-btn:disabled {\n  opacity: 0.48;\n  cursor: default;\n}\n\n.sw-dock-btn:focus-visible {\n  outline: var(--sw-focus-ring);\n  outline-offset: 1px;\n}\n\n.sw-dock-btn-icon {\n  width: 24px;\n  height: 24px;\n  padding: 0;\n  flex: none;\n}\n\n.sw-dock-btn-primary {\n  background: var(--sw-accent-soft);\n  border-color: var(--sw-accent-border);\n  color: var(--sw-accent);\n  font-weight: var(--sw-weight-semibold);\n}\n\n.sw-dock-btn-primary:hover:not(:disabled) {\n  background: color-mix(in srgb, var(--sw-accent) 18%, transparent);\n  border-color: var(--sw-accent);\n}\n\n.sw-dock-btn-active {\n  background: var(--sw-telemetry-soft);\n  border-color: var(--sw-telemetry-border);\n  color: var(--sw-telemetry);\n}\n\n.sw-dock-attention {\n  display: flex;\n  align-items: center;\n  gap: var(--sw-space-2);\n  width: 100%;\n  max-width: calc(var(--dsh-composer-card-max-width, 960px) - 4 * var(--dsh-composer-dock-inset, 0px));\n  margin: 0 auto var(--sw-space-1);\n  padding: 6px 10px;\n  border-radius: var(--sw-radius-md);\n  border: var(--sw-hairline) solid var(--sw-attention-border);\n  background: var(--sw-attention-gradient);\n  box-shadow: var(--sw-shadow-xs);\n  font: inherit;\n  font-size: var(--sw-text-xs);\n  line-height: var(--sw-leading-tight);\n  text-align: left;\n  color: var(--sw-fg);\n  animation: sw-rise-in var(--sw-dur-fast) var(--sw-ease-spring);\n}\n\n.sw-dock-attention-question {\n  cursor: pointer;\n}\n\n.sw-dock-attention-question:hover {\n  border-color: var(--sw-attention);\n}\n\n.sw-dock-attention-question:focus-visible {\n  outline: var(--sw-focus-ring);\n  outline-offset: 1px;\n}\n\n.sw-dock-attention-choices {\n  flex-direction: column;\n  align-items: stretch;\n  gap: 6px;\n}\n\n.sw-dock-attention-top {\n  display: flex;\n  align-items: center;\n  gap: 6px;\n  min-width: 0;\n}\n\n.sw-dock-choice-row {\n  display: flex;\n  align-items: center;\n  flex-wrap: wrap;\n  gap: 5px;\n}\n\n.sw-dock-choice-btn {\n  display: inline-flex;\n  align-items: center;\n  gap: 5px;\n  min-height: 28px;\n  padding: 3px 10px;\n  border-radius: var(--sw-radius-pill);\n  corner-shape: round;\n  border: var(--sw-hairline) solid var(--sw-card-border);\n  background: var(--sw-bg-card);\n  color: var(--sw-fg);\n  font: inherit;\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-medium);\n  cursor: pointer;\n  transition: background-color var(--sw-dur-fast) var(--sw-ease),\n    border-color var(--sw-dur-fast) var(--sw-ease);\n}\n\n.sw-dock-choice-btn:hover:not(:disabled) {\n  background: var(--sw-bg-card-hover);\n  border-color: var(--sw-border-strong);\n}\n\n.sw-dock-choice-btn:disabled {\n  opacity: 0.5;\n  cursor: default;\n}\n\n.sw-dock-choice-btn:focus-visible {\n  outline: var(--sw-focus-ring);\n  outline-offset: 1px;\n}\n\n.sw-dock-choice-btn-selected {\n  border-color: var(--sw-accent);\n  background: var(--sw-accent-soft);\n  color: var(--sw-accent);\n  font-weight: var(--sw-weight-semibold);\n}\n\n.sw-dock-choice-rec {\n  padding: 1px 5px;\n  border-radius: var(--sw-radius-pill);\n  corner-shape: round;\n  background: var(--sw-ok-soft);\n  color: var(--sw-ok);\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-semibold);\n}\n\n.sw-dock-attention-body {\n  display: flex;\n  align-items: center;\n  gap: 6px;\n  flex: 1 1 auto;\n  min-width: 0;\n  overflow: hidden;\n}\n\n.sw-dock-attention-tag {\n  flex: none;\n  padding: 2px 7px;\n  border-radius: var(--sw-radius-pill);\n  corner-shape: round;\n  background: var(--sw-attention-soft);\n  border: var(--sw-hairline) solid var(--sw-attention-border);\n  color: var(--sw-attention);\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-semibold);\n  white-space: nowrap;\n}\n\n.sw-dock-attention-text {\n  flex: 1 1 auto;\n  min-width: 0;\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n  color: var(--sw-fg);\n  font-weight: var(--sw-weight-medium);\n}\n\n.sw-dock-countdown {\n  flex: none;\n  padding: 2px 8px;\n  border-radius: var(--sw-radius-pill);\n  corner-shape: round;\n  background: var(--sw-warn-soft);\n  border: var(--sw-hairline) solid var(--sw-warn-border);\n  color: var(--sw-warn);\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-semibold);\n  white-space: nowrap;\n}\n\n.sw-dock-attention-actions {\n  display: inline-flex;\n  align-items: center;\n  gap: 5px;\n  flex: none;\n}\n\n.sw-dock-btn-allow {\n  background: var(--sw-ok-soft);\n  border-color: var(--sw-ok-border);\n  color: var(--sw-ok);\n  font-weight: var(--sw-weight-semibold);\n}\n\n.sw-dock-btn-allow:hover:not(:disabled) {\n  background: color-mix(in srgb, var(--sw-ok) 18%, transparent);\n  border-color: var(--sw-ok);\n}\n\n.sw-dock-btn-deny {\n  background: var(--sw-danger-soft);\n  border-color: var(--sw-danger-border);\n  color: var(--sw-danger);\n  font-weight: var(--sw-weight-semibold);\n}\n\n.sw-dock-btn-deny:hover:not(:disabled) {\n  background: color-mix(in srgb, var(--sw-danger) 18%, transparent);\n  border-color: var(--sw-danger);\n}\n\n.sw-dock-btn-attention {\n  background: var(--sw-attention-soft);\n  border-color: var(--sw-attention-border);\n  color: var(--sw-attention);\n  font-weight: var(--sw-weight-semibold);\n}\n\n.sw-dock-btn-attention:hover:not(:disabled) {\n  background: color-mix(in srgb, var(--sw-attention) 20%, transparent);\n  border-color: var(--sw-attention);\n}\n\n.sw-dock-steer-popover {\n  display: flex;\n  align-items: center;\n  gap: 6px;\n  width: 100%;\n  max-width: calc(var(--dsh-composer-card-max-width, 960px) - 4 * var(--dsh-composer-dock-inset, 0px));\n  margin: var(--sw-space-1) auto 0;\n  padding: 6px 8px;\n  border-radius: var(--sw-radius-md);\n  border: var(--sw-hairline) solid var(--sw-border-strong);\n  background: var(--sw-bg-elevated);\n  box-shadow: var(--sw-shadow-panel);\n  font-size: var(--sw-text-xs);\n  animation: sw-rise-in var(--sw-dur-fast) var(--sw-ease-spring);\n}\n\n.sw-dock-steer-select {\n  flex: none;\n  max-width: 150px;\n  height: 26px;\n  padding: 0 6px;\n  border-radius: var(--sw-radius-sm);\n  border: var(--sw-hairline) solid var(--sw-border);\n  background: var(--sw-field);\n  color: var(--sw-fg);\n  font: inherit;\n  font-size: var(--sw-text-2xs);\n}\n\n.sw-dock-steer-input {\n  flex: 1 1 auto;\n  min-width: 0;\n  height: 26px;\n  padding: 0 8px;\n  border-radius: var(--sw-radius-sm);\n  border: var(--sw-hairline) solid var(--sw-border);\n  background: var(--sw-field);\n  color: var(--sw-fg);\n  font: inherit;\n  font-size: var(--sw-text-xs);\n}\n\n.sw-dock-steer-select:focus-visible,\n.sw-dock-steer-input:focus-visible {\n  outline: var(--sw-focus-ring);\n  outline-offset: 1px;\n}\n\n.sw-dock-notice {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: var(--sw-space-2);\n  max-width: calc(var(--dsh-composer-card-max-width, 960px) - 4 * var(--dsh-composer-dock-inset, 0px));\n  margin: var(--sw-space-1) auto 0;\n  padding: var(--sw-space-1) 10px;\n  border-radius: var(--sw-radius-sm);\n  background: var(--sw-ok-soft);\n  border: var(--sw-hairline) solid var(--sw-ok-border);\n  color: var(--sw-ok);\n  font-size: var(--sw-text-2xs);\n}\n\n.sw-dock-notice-dismiss {\n  flex: none;\n  border: none;\n  background: transparent;\n  color: inherit;\n  font: inherit;\n  font-weight: var(--sw-weight-semibold);\n  cursor: pointer;\n  padding: 2px 6px;\n  border-radius: var(--sw-radius-xs);\n}\n\n.sw-dock-error {\n  display: flex;\n  align-items: center;\n  gap: var(--sw-space-2);\n  max-width: calc(var(--dsh-composer-card-max-width, 960px) - 4 * var(--dsh-composer-dock-inset, 0px));\n  margin: var(--sw-space-1) auto 0;\n  padding: var(--sw-space-1) 10px;\n  border-radius: var(--sw-radius-sm);\n  background: var(--sw-danger-soft);\n  border: var(--sw-hairline) solid var(--sw-danger-border);\n  color: var(--sw-danger);\n  font-size: var(--sw-text-2xs);\n}\n\n.sw-dock-error-text {\n  flex: 1 1 auto;\n  min-width: 0;\n  overflow-wrap: anywhere;\n}\n\n.sw-dock-error-dismiss {\n  flex: none;\n  border: none;\n  background: transparent;\n  color: inherit;\n  font: inherit;\n  font-weight: var(--sw-weight-semibold);\n  cursor: pointer;\n  padding: 2px 6px;\n  border-radius: var(--sw-radius-xs);\n}\n\n.sw-dock-error-dismiss:hover {\n  background: color-mix(in srgb, var(--sw-danger) 14%, transparent);\n}\n\n@container (max-width: 640px) {\n  .sw-dock-sep,\n  .sw-dock-title {\n    display: none;\n  }\n}\n\n@container (max-width: 580px) {\n  .sw-dock-capsule {\n    padding: 3px 5px 3px 9px;\n    gap: 5px;\n  }\n  .sw-dock-glyph,\n  .sw-dock-stat-full,\n  .sw-dock-actions .sw-dock-btn:not(.sw-dock-btn-icon) svg {\n    display: none;\n  }\n  .sw-dock-stat-compact {\n    display: inline;\n  }\n  .sw-dock-main {\n    gap: 5px;\n  }\n  .sw-dock-mode,\n  .sw-dock-telemetry-pill {\n    padding: 2px 6px;\n  }\n  .sw-dock-stats {\n    gap: 5px;\n  }\n  .sw-dock-actions {\n    gap: 4px;\n  }\n  .sw-dock-btn:not(.sw-dock-btn-icon) {\n    padding: 0 7px;\n  }\n}\n\n@container (max-width: 420px) {\n  .sw-dock-capsule {\n    height: auto;\n    min-height: 34px;\n    flex-wrap: wrap;\n    padding: 6px 10px 7px;\n    gap: 6px;\n  }\n  .sw-dock-main {\n    flex-wrap: wrap;\n    row-gap: 4px;\n  }\n  .sw-dock-ticker {\n    flex-basis: 100%;\n  }\n  .sw-dock-stats {\n    margin-left: auto;\n  }\n  .sw-dock-actions {\n    width: 100%;\n    justify-content: flex-end;\n  }\n  .sw-dock-attention,\n  .sw-dock-steer-popover {\n    flex-wrap: wrap;\n  }\n  .sw-dock-attention-actions {\n    width: 100%;\n    justify-content: flex-end;\n  }\n  .sw-dock-steer-select {\n    max-width: 100%;\n  }\n  .sw-dock-steer-input {\n    flex-basis: 100%;\n  }\n}\n\n@media (max-width: 420px) {\n  .sw-dock-capsule {\n    height: auto;\n    min-height: 34px;\n    flex-wrap: wrap;\n    padding: 6px 10px 7px;\n    gap: 6px;\n  }\n  .sw-dock-main {\n    flex-wrap: wrap;\n    row-gap: 4px;\n  }\n  .sw-dock-sep,\n  .sw-dock-title {\n    display: none;\n  }\n  .sw-dock-ticker {\n    flex-basis: 100%;\n  }\n  .sw-dock-stats {\n    margin-left: auto;\n  }\n  .sw-dock-actions {\n    width: 100%;\n    justify-content: flex-end;\n  }\n  .sw-dock-attention,\n  .sw-dock-steer-popover {\n    flex-wrap: wrap;\n  }\n  .sw-dock-attention-actions {\n    width: 100%;\n    justify-content: flex-end;\n  }\n  .sw-dock-steer-select {\n    max-width: 100%;\n  }\n  .sw-dock-steer-input {\n    flex-basis: 100%;\n  }\n}\n\n/* ---------------------------------------------------------------------------\n * 2. Inline `/handoff` & `/swarm` Command View (`conversation.chat.commandview`)\n * --------------------------------------------------------------------------- */\n\n.sw-cmd-card {\n  display: flex;\n  align-items: flex-start;\n  gap: var(--sw-space-3);\n  padding: 11px 13px;\n  border-radius: var(--sw-radius-md);\n  border: var(--sw-hairline) solid var(--sw-card-border);\n  background: var(--sw-bg-card);\n  color: var(--sw-fg);\n  font-family: var(--sw-font-sans);\n  font-size: var(--sw-text-sm);\n  line-height: var(--sw-leading-normal);\n  box-shadow: var(--sw-shadow-xs);\n}\n\n.sw-cmd-card[data-state='error'] {\n  border-color: var(--sw-danger-border);\n  background: color-mix(in srgb, var(--sw-danger) 4%, var(--sw-bg-card));\n}\n\n.sw-cmd-card[data-state='paused'] {\n  border-color: var(--sw-warn-border);\n}\n\n.sw-cmd-card[data-state='done'] {\n  border-color: var(--sw-ok-border);\n}\n\n.sw-cmd-bee-tile {\n  margin-top: 1px;\n}\n\n.sw-cmd-content {\n  flex: 1 1 auto;\n  min-width: 0;\n  display: flex;\n  flex-direction: column;\n  gap: var(--sw-space-2);\n}\n\n.sw-cmd-head {\n  display: flex;\n  align-items: center;\n  gap: 7px;\n  flex-wrap: wrap;\n}\n\n.sw-cmd-brand {\n  display: inline-flex;\n  flex: none;\n  color: var(--sw-accent);\n}\n\n.sw-cmd-name {\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-xs);\n  font-weight: var(--sw-weight-semibold);\n  color: var(--sw-accent);\n}\n\n.sw-cmd-mode {\n  display: inline-flex;\n  align-items: center;\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-semibold);\n  line-height: 1;\n  padding: 3px 7px;\n  border-radius: var(--sw-radius-pill);\n  corner-shape: round;\n  white-space: nowrap;\n}\n\n.sw-cmd-status {\n  display: inline-flex;\n  align-items: center;\n  gap: 5px;\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-semibold);\n  line-height: 1;\n  padding: 3px 8px;\n  border-radius: var(--sw-radius-pill);\n  corner-shape: round;\n  border: var(--sw-hairline) solid transparent;\n  white-space: nowrap;\n}\n\n.sw-cmd-status-active {\n  background: var(--sw-accent-soft);\n  color: var(--sw-accent);\n  border-color: var(--sw-accent-border);\n}\n\n.sw-cmd-status-paused {\n  background: var(--sw-warn-soft);\n  color: var(--sw-warn);\n  border-color: var(--sw-warn-border);\n}\n\n.sw-cmd-status-done {\n  background: var(--sw-ok-soft);\n  color: var(--sw-ok);\n  border-color: var(--sw-ok-border);\n}\n\n.sw-cmd-status-cancelled,\n.sw-cmd-status-error {\n  background: var(--sw-danger-soft);\n  color: var(--sw-danger);\n  border-color: var(--sw-danger-border);\n}\n\n.sw-cmd-status-idle {\n  background: var(--sw-bg-subtle);\n  color: var(--sw-fg-muted);\n}\n\n.sw-cmd-dot {\n  width: 6px;\n  height: 6px;\n  border-radius: 50%;\n  corner-shape: round;\n  background: currentColor;\n  animation: sw-pulse-dot 1.5s var(--sw-ease) infinite;\n}\n\n.sw-cmd-spacer {\n  flex: 1 1 auto;\n}\n\n.sw-cmd-btn {\n  display: inline-flex;\n  align-items: center;\n  gap: var(--sw-space-1);\n  height: 25px;\n  padding: 0 9px;\n  border-radius: var(--sw-radius-sm);\n  border: var(--sw-hairline) solid transparent;\n  font: inherit;\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-medium);\n  cursor: pointer;\n  white-space: nowrap;\n  transition: background-color var(--sw-dur-fast) var(--sw-ease),\n    border-color var(--sw-dur-fast) var(--sw-ease);\n}\n\n.sw-cmd-btn:focus-visible {\n  outline: var(--sw-focus-ring);\n  outline-offset: 1px;\n}\n\n.sw-cmd-btn-ghost {\n  background: transparent;\n  border-color: var(--sw-border);\n  color: var(--sw-fg-2);\n}\n\n.sw-cmd-btn-ghost:hover {\n  background: var(--sw-hover);\n  color: var(--sw-fg);\n}\n\n.sw-cmd-btn-accent {\n  background: var(--sw-accent-soft);\n  border-color: var(--sw-accent-border);\n  color: var(--sw-accent);\n  font-weight: var(--sw-weight-semibold);\n}\n\n.sw-cmd-btn-accent:hover {\n  background: color-mix(in srgb, var(--sw-accent) 18%, transparent);\n  border-color: var(--sw-accent);\n}\n\n.sw-cmd-objective {\n  color: var(--sw-fg);\n  font-size: var(--sw-text-sm);\n  line-height: var(--sw-leading-normal);\n  overflow-wrap: anywhere;\n  display: -webkit-box;\n  -webkit-line-clamp: 3;\n  -webkit-box-orient: vertical;\n  overflow: hidden;\n}\n\n.sw-cmd-objective-error {\n  color: var(--sw-danger);\n}\n\n.sw-cmd-summary-row {\n  display: flex;\n  align-items: center;\n  gap: 10px;\n  flex-wrap: wrap;\n}\n\n.sw-cmd-chips {\n  display: flex;\n  align-items: center;\n  gap: 6px;\n  flex-wrap: wrap;\n  font-variant-numeric: tabular-nums;\n}\n\n.sw-cmd-chip {\n  font-size: var(--sw-text-2xs);\n  padding: 2px 7px;\n  border-radius: var(--sw-radius-pill);\n  corner-shape: round;\n  border: var(--sw-hairline) solid var(--sw-border-subtle);\n  color: var(--sw-fg-muted);\n  background: var(--sw-bg-subtle);\n  white-space: nowrap;\n}\n\n.sw-cmd-chip-warn {\n  color: var(--sw-danger);\n  border-color: var(--sw-danger-border);\n  background: var(--sw-danger-soft);\n}\n\n.sw-cmd-chip-boost {\n  color: var(--sw-boost);\n  border-color: var(--sw-boost-border);\n  background: var(--sw-boost-soft);\n}\n\n.sw-cmd-chip-telemetry {\n  color: var(--sw-telemetry);\n  border-color: var(--sw-telemetry-border);\n  background: var(--sw-telemetry-soft);\n}\n\n.sw-cmd-feedback {\n  font-size: var(--sw-text-2xs);\n  padding: 4px 8px;\n  border-radius: var(--sw-radius-xs);\n}\n\n.sw-cmd-feedback-ok {\n  background: var(--sw-ok-soft);\n  border: var(--sw-hairline) solid var(--sw-ok-border);\n  color: var(--sw-ok);\n}\n\n.sw-cmd-feedback-err {\n  background: var(--sw-danger-soft);\n  border: var(--sw-hairline) solid var(--sw-danger-border);\n  color: var(--sw-danger);\n}\n\n.sw-cmd-progress {\n  flex: 1 1 80px;\n  min-width: 72px;\n  max-width: 180px;\n  height: 4px;\n  border-radius: var(--sw-radius-pill);\n  corner-shape: round;\n  background: var(--sw-bg-subtle);\n  overflow: hidden;\n}\n\n.sw-cmd-progress-fill {\n  height: 100%;\n  background: linear-gradient(90deg, var(--sw-accent), var(--sw-ok));\n  border-radius: var(--sw-radius-pill);\n  corner-shape: round;\n  transition: width var(--sw-dur-base) var(--sw-ease-spring);\n}\n\n.sw-cmd-body {\n  margin: 0;\n  padding: 9px 11px;\n  max-height: 240px;\n  overflow: auto;\n  border-radius: var(--sw-radius-sm);\n  border: var(--sw-hairline) solid var(--sw-border-subtle);\n  background: var(--sw-bg-code);\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-xs);\n  line-height: var(--sw-leading-normal);\n  white-space: pre-wrap;\n  overflow-wrap: anywhere;\n}\n\n.sw-cmd-body-error {\n  color: var(--sw-danger);\n  border-color: var(--sw-danger-border);\n}\n\n/* ---------------------------------------------------------------------------\n * 3. LandDiffModal & Unified Diff Viewer (`.sw-modal-*`, `.sw-diff-*`)\n * --------------------------------------------------------------------------- */\n\n.sw-modal-backdrop {\n  position: fixed;\n  inset: 0;\n  z-index: var(--sw-z-modal);\n  display: flex;\n  align-items: center;\n  justify-content: center;\n  padding: var(--sw-space-5);\n  background: var(--sw-bg-mask);\n  backdrop-filter: blur(6px);\n  -webkit-backdrop-filter: blur(6px);\n  font-family: var(--sw-font-sans);\n  color: var(--sw-fg);\n  animation: sw-fade-in var(--sw-dur-fast) var(--sw-ease);\n}\n\n.sw-modal-dialog {\n  width: min(960px, 100%);\n  max-height: min(86vh, 920px);\n  display: flex;\n  flex-direction: column;\n  overflow: hidden;\n  border-radius: var(--sw-radius-xl);\n  border: var(--sw-hairline) solid var(--sw-card-border);\n  background: var(--sw-bg-elevated);\n  box-shadow: var(--sw-shadow-modal);\n  animation: sw-rise-in var(--sw-dur-base) var(--sw-ease-spring);\n}\n\n.sw-modal-head {\n  display: flex;\n  align-items: flex-start;\n  gap: var(--sw-space-3);\n  padding: var(--sw-space-4) 18px 14px;\n  border-bottom: var(--sw-hairline) solid var(--sw-line);\n  flex: none;\n}\n\n.sw-modal-bee-tile {\n  margin-top: 2px;\n}\n\n.sw-modal-head-icon {\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  width: 32px;\n  height: 32px;\n  border-radius: var(--sw-radius-sm);\n  background: var(--sw-accent-soft);\n  color: var(--sw-accent);\n  flex: none;\n}\n\n.sw-modal-title-group {\n  flex: 1 1 auto;\n  min-width: 0;\n}\n\n.sw-modal-title {\n  margin: 0;\n  display: flex;\n  align-items: center;\n  gap: var(--sw-space-2);\n  flex-wrap: wrap;\n  font-size: var(--sw-text-lg);\n  font-weight: var(--sw-weight-semibold);\n  line-height: var(--sw-leading-tight);\n}\n\n.sw-modal-role {\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-semibold);\n  padding: 2px 7px;\n  border-radius: var(--sw-radius-pill);\n  corner-shape: round;\n  border: var(--sw-hairline) solid var(--sw-border);\n}\n\n.sw-modal-subtitle {\n  margin: 3px 0 0;\n  display: flex;\n  flex-wrap: wrap;\n  gap: var(--sw-space-1) var(--sw-space-3);\n  font-size: var(--sw-text-xs);\n  color: var(--sw-fg-muted);\n}\n\n.sw-modal-meta-item {\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-2xs);\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n  max-width: 100%;\n}\n\n.sw-modal-close {\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  width: 30px;\n  height: 30px;\n  padding: 0;\n  border: none;\n  border-radius: var(--sw-radius-sm);\n  background: transparent;\n  color: var(--sw-fg-muted);\n  cursor: pointer;\n  flex: none;\n}\n\n.sw-modal-close:hover:not(:disabled) {\n  background: var(--sw-hover);\n  color: var(--sw-fg);\n}\n\n.sw-modal-close:focus-visible {\n  outline: var(--sw-focus-ring);\n  outline-offset: -2px;\n}\n\n.sw-modal-banner {\n  display: flex;\n  align-items: flex-start;\n  gap: 9px;\n  padding: 10px 18px;\n  font-size: var(--sw-text-xs);\n  line-height: var(--sw-leading-normal);\n  border-bottom: var(--sw-hairline) solid var(--sw-border-subtle);\n  flex: none;\n}\n\n.sw-modal-banner svg {\n  flex: none;\n  margin-top: 2px;\n}\n\n.sw-modal-banner-body {\n  flex: 1 1 auto;\n  min-width: 0;\n  display: flex;\n  flex-direction: column;\n  gap: 2px;\n  overflow-wrap: anywhere;\n}\n\n.sw-modal-banner-ok {\n  background: var(--sw-ok-soft);\n  color: var(--sw-ok);\n}\n\n.sw-modal-banner-danger {\n  background: var(--sw-danger-soft);\n  color: var(--sw-danger);\n}\n\n.sw-modal-banner-warn {\n  background: var(--sw-warn-soft);\n  color: var(--sw-warn);\n}\n\n.sw-modal-banner-note {\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-medium);\n}\n\n.sw-modal-banner-actions {\n  display: inline-flex;\n  align-items: center;\n  gap: 6px;\n  flex: none;\n  flex-wrap: wrap;\n}\n\n.sw-shadow-verify-panel {\n  display: flex;\n  flex-direction: column;\n  gap: 6px;\n  padding: 10px 18px;\n  border-bottom: var(--sw-hairline) solid var(--sw-verify-border);\n  background: var(--sw-verify-soft);\n  color: var(--sw-verify);\n  font-size: var(--sw-text-xs);\n  flex: none;\n}\n\n.sw-shadow-verify-passed {\n  border-bottom-color: var(--sw-ok-border);\n  background: var(--sw-ok-soft);\n  color: var(--sw-ok);\n}\n\n.sw-shadow-verify-failed {\n  border-bottom-color: var(--sw-danger-border);\n  background: var(--sw-danger-soft);\n  color: var(--sw-danger);\n}\n\n.sw-shadow-verify-head {\n  display: flex;\n  align-items: center;\n  gap: var(--sw-space-2);\n  flex-wrap: wrap;\n}\n\n.sw-shadow-verify-title {\n  font-weight: var(--sw-weight-semibold);\n}\n\n.sw-shadow-verify-cmd {\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-2xs);\n  padding: 1px 6px;\n  border-radius: var(--sw-radius-xs);\n  border: var(--sw-hairline) solid currentColor;\n  opacity: 0.9;\n  max-width: 100%;\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n}\n\n.sw-shadow-verify-bar {\n  height: 4px;\n  border-radius: var(--sw-radius-pill);\n  corner-shape: round;\n  border: var(--sw-hairline) solid var(--sw-verify-border);\n}\n\n.sw-shadow-verify-summary {\n  color: var(--sw-fg-2);\n  font-size: var(--sw-text-2xs);\n}\n\n.sw-shadow-verify-tail {\n  margin: 0;\n  padding: 6px 8px;\n  max-height: 110px;\n  overflow: auto;\n  border-radius: var(--sw-radius-xs);\n  border: var(--sw-hairline) solid var(--sw-border-subtle);\n  background: var(--sw-bg-code);\n  color: var(--sw-fg);\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-2xs);\n  line-height: var(--sw-leading-normal);\n  white-space: pre-wrap;\n  overflow-wrap: anywhere;\n}\n\n.sw-diff-toolbar {\n  display: flex;\n  flex-direction: column;\n  gap: var(--sw-space-2);\n  padding: 10px 18px;\n  border-bottom: var(--sw-hairline) solid var(--sw-border-subtle);\n  background: var(--sw-bg-subtle);\n  flex: none;\n}\n\n.sw-diff-counts {\n  display: flex;\n  align-items: center;\n  gap: var(--sw-space-2);\n  flex-wrap: wrap;\n  font-size: var(--sw-text-xs);\n  font-variant-numeric: tabular-nums;\n}\n\n.sw-diff-stat-total {\n  font-weight: var(--sw-weight-semibold);\n}\n\n.sw-diff-selected-count {\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg-muted);\n}\n\n.sw-diff-select-controls {\n  display: inline-flex;\n  align-items: center;\n  gap: 5px;\n  flex-wrap: wrap;\n}\n\n.sw-diff-mini-btn {\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  height: 22px;\n  padding: 0 7px;\n  border-radius: var(--sw-radius-xs);\n  border: var(--sw-hairline) solid var(--sw-border);\n  background: var(--sw-bg-card);\n  color: var(--sw-fg-2);\n  font: inherit;\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-medium);\n  cursor: pointer;\n  white-space: nowrap;\n  transition: border-color var(--sw-dur-fast) var(--sw-ease),\n    background-color var(--sw-dur-fast) var(--sw-ease),\n    color var(--sw-dur-fast) var(--sw-ease);\n}\n\n.sw-diff-mini-btn:hover:not(:disabled) {\n  border-color: var(--sw-border-strong);\n  background: var(--sw-hover);\n  color: var(--sw-fg);\n}\n\n.sw-diff-mini-btn:disabled {\n  opacity: 0.48;\n  cursor: default;\n}\n\n.sw-diff-mini-btn:focus-visible {\n  outline: var(--sw-focus-ring);\n  outline-offset: 1px;\n}\n\n.sw-diff-count {\n  padding: 2px 7px;\n  border-radius: var(--sw-radius-pill);\n  corner-shape: round;\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-semibold);\n}\n\n.sw-diff-count-a {\n  background: var(--sw-ok-soft);\n  color: var(--sw-ok);\n}\n\n.sw-diff-count-m {\n  background: var(--sw-role-worker-soft);\n  color: var(--sw-role-worker);\n}\n\n.sw-diff-count-d {\n  background: var(--sw-danger-soft);\n  color: var(--sw-danger);\n}\n\n.sw-diff-count-r {\n  background: var(--sw-boost-soft);\n  color: var(--sw-boost);\n}\n\n.sw-diff-line-totals {\n  margin-left: auto;\n  display: inline-flex;\n  gap: var(--sw-space-2);\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-xs);\n  font-weight: var(--sw-weight-semibold);\n  font-variant-numeric: tabular-nums;\n}\n\n.sw-diff-add-num {\n  color: var(--sw-diff-add-fg);\n}\n\n.sw-diff-del-num {\n  color: var(--sw-diff-del-fg);\n}\n\n.sw-diff-file-pills {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 6px;\n  max-height: 92px;\n  overflow-y: auto;\n}\n\n.sw-diff-file-chip {\n  display: inline-flex;\n  align-items: center;\n  gap: 4px;\n  max-width: 100%;\n}\n\n.sw-diff-file-chip-unchecked {\n  opacity: 0.62;\n}\n\n.sw-diff-file-checkbox {\n  width: 14px;\n  height: 14px;\n  margin: 0;\n  accent-color: var(--sw-accent);\n  cursor: pointer;\n  flex: none;\n}\n\n.sw-diff-warn-badge {\n  display: inline-flex;\n  align-items: center;\n  padding: 1px 5px;\n  border-radius: var(--sw-radius-pill);\n  corner-shape: round;\n  border: var(--sw-hairline) solid transparent;\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-semibold);\n  line-height: 1.2;\n  white-space: nowrap;\n  flex: none;\n}\n\n.sw-diff-full-badge {\n  display: inline-flex;\n  align-items: center;\n  padding: 1px 6px;\n  border-radius: var(--sw-radius-pill);\n  corner-shape: round;\n  background: var(--sw-ok-soft);\n  border: var(--sw-hairline) solid var(--sw-ok-border);\n  color: var(--sw-ok);\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-semibold);\n  white-space: nowrap;\n  flex: none;\n}\n\n.sw-diff-file-pill {\n  display: inline-flex;\n  align-items: center;\n  gap: 5px;\n  max-width: 100%;\n  padding: 3px var(--sw-space-2);\n  border-radius: var(--sw-radius-pill);\n  corner-shape: round;\n  border: var(--sw-hairline) solid var(--sw-border);\n  background: var(--sw-bg-card);\n  color: var(--sw-fg-2);\n  font: inherit;\n  font-size: var(--sw-text-2xs);\n  cursor: pointer;\n  transition: border-color var(--sw-dur-fast) var(--sw-ease),\n    background-color var(--sw-dur-fast) var(--sw-ease),\n    color var(--sw-dur-fast) var(--sw-ease);\n}\n\n.sw-diff-file-pill:hover {\n  border-color: var(--sw-border-strong);\n  color: var(--sw-fg);\n}\n\n.sw-diff-file-pill-active {\n  border-color: var(--sw-accent);\n  background: var(--sw-accent-soft);\n  color: var(--sw-accent);\n  font-weight: var(--sw-weight-semibold);\n}\n\n.sw-diff-file-name {\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-2xs);\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n  max-width: 240px;\n}\n\n.sw-diff-status-badge {\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  padding: 1px 5px;\n  border-radius: var(--sw-radius-xs);\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-semibold);\n  line-height: 1.25;\n  flex: none;\n}\n\n.sw-diff-file-a {\n  color: var(--sw-ok);\n  background: var(--sw-ok-soft);\n  border-color: var(--sw-ok-border);\n}\n\n.sw-diff-file-m {\n  color: var(--sw-role-worker);\n  background: var(--sw-role-worker-soft);\n  border-color: var(--sw-role-worker-border);\n}\n\n.sw-diff-file-d {\n  color: var(--sw-danger);\n  background: var(--sw-danger-soft);\n  border-color: var(--sw-danger-border);\n}\n\n.sw-diff-file-r {\n  color: var(--sw-boost);\n  background: var(--sw-boost-soft);\n  border-color: var(--sw-boost-border);\n}\n\n.sw-modal-body {\n  flex: 1 1 auto;\n  min-height: 180px;\n  overflow-y: auto;\n  overscroll-behavior: contain;\n  padding: 14px 18px;\n  display: flex;\n  flex-direction: column;\n  gap: var(--sw-space-3);\n}\n\n.sw-diff-loading,\n.sw-diff-empty {\n  flex: 1;\n  min-height: 160px;\n  display: flex;\n  flex-direction: column;\n  align-items: center;\n  justify-content: center;\n  gap: var(--sw-space-2);\n  text-align: center;\n  color: var(--sw-fg-muted);\n  font-size: var(--sw-text-sm);\n}\n\n.sw-diff-empty strong {\n  color: var(--sw-fg);\n  font-size: var(--sw-text-md);\n}\n\n.sw-diff-spinner {\n  width: 18px;\n  height: 18px;\n  border-radius: 50%;\n  corner-shape: round;\n  border: 2px solid var(--sw-accent-border);\n  border-top-color: var(--sw-accent);\n  animation: sw-surface-spin 0.75s linear infinite;\n}\n\n.sw-diff-spinner-btn {\n  width: 13px;\n  height: 13px;\n  border-width: 2px;\n  border-color: color-mix(in srgb, currentColor 28%, transparent);\n  border-top-color: currentColor;\n}\n\n.sw-diff-card {\n  border: var(--sw-hairline) solid var(--sw-border-subtle);\n  border-radius: var(--sw-radius-sm);\n  overflow: hidden;\n  background: var(--sw-bg-card);\n}\n\n.sw-diff-card-unchecked {\n  opacity: 0.68;\n}\n\n.sw-diff-truncated-note {\n  padding: 10px 12px;\n  font-size: var(--sw-text-xs);\n  color: var(--sw-fg-muted);\n  background: var(--sw-bg-subtle);\n}\n\n.sw-diff-truncated-err {\n  color: var(--sw-danger);\n  background: var(--sw-danger-soft);\n}\n\n.sw-diff-card-head {\n  display: flex;\n  align-items: center;\n  gap: var(--sw-space-2);\n  padding: 7px 11px;\n  border-bottom: var(--sw-hairline) solid var(--sw-border-subtle);\n  background: var(--sw-bg-subtle);\n  font-size: var(--sw-text-xs);\n}\n\n.sw-diff-card-path {\n  flex: 1 1 auto;\n  min-width: 0;\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-xs);\n  font-weight: var(--sw-weight-semibold);\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n}\n\n.sw-diff-card-stats {\n  display: inline-flex;\n  gap: 6px;\n  flex: none;\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-2xs);\n  font-weight: var(--sw-weight-semibold);\n  font-variant-numeric: tabular-nums;\n}\n\n.sw-diff-scroll {\n  overflow-x: auto;\n  overscroll-behavior-x: contain;\n}\n\n.sw-diff-table {\n  width: 100%;\n  border-collapse: collapse;\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-xs);\n  line-height: var(--sw-leading-normal);\n  font-variant-numeric: tabular-nums;\n  background: var(--sw-bg-code);\n}\n\n.sw-diff-ln {\n  width: 44px;\n  min-width: 38px;\n  padding: 0 7px;\n  text-align: right;\n  vertical-align: top;\n  color: var(--sw-fg-faint);\n  user-select: none;\n  border-right: var(--sw-hairline) solid var(--sw-border-subtle);\n  background: var(--sw-bg-subtle);\n}\n\n.sw-diff-code {\n  padding: 0 10px;\n  vertical-align: top;\n}\n\n.sw-diff-code pre {\n  margin: 0;\n  font: inherit;\n  white-space: pre;\n}\n\n.sw-diff-row-add {\n  background: var(--sw-diff-add-bg);\n}\n\n.sw-diff-row-add .sw-diff-ln {\n  background: var(--sw-diff-add-gutter);\n  color: var(--sw-diff-add-fg);\n}\n\n.sw-diff-row-del {\n  background: var(--sw-diff-del-bg);\n}\n\n.sw-diff-row-del .sw-diff-ln {\n  background: var(--sw-diff-del-gutter);\n  color: var(--sw-diff-del-fg);\n}\n\n.sw-diff-row-hunk {\n  background: var(--sw-diff-hunk-bg);\n  color: var(--sw-diff-hunk-fg);\n}\n\n.sw-diff-row-meta {\n  color: var(--sw-fg-muted);\n  background: var(--sw-bg-subtle);\n}\n\n.sw-diff-row-conflict {\n  background: var(--sw-warn-soft);\n  color: var(--sw-warn);\n  font-weight: var(--sw-weight-semibold);\n}\n\n.sw-diff-stat-details {\n  font-size: var(--sw-text-xs);\n  color: var(--sw-fg-muted);\n}\n\n.sw-diff-stat-details summary {\n  cursor: pointer;\n  user-select: none;\n  padding: 2px 0;\n}\n\n.sw-diff-stat-block {\n  margin: 6px 0 0;\n  padding: 10px var(--sw-space-3);\n  border-radius: var(--sw-radius-sm);\n  border: var(--sw-hairline) solid var(--sw-border-subtle);\n  background: var(--sw-bg-code);\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-xs);\n  line-height: var(--sw-leading-normal);\n  overflow-x: auto;\n  white-space: pre;\n}\n\n.sw-modal-foot {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: var(--sw-space-3);\n  flex-wrap: wrap;\n  padding: var(--sw-space-3) 18px;\n  border-top: var(--sw-hairline) solid var(--sw-border-subtle);\n  background: var(--sw-bg-subtle);\n  flex: none;\n}\n\n.sw-modal-hint {\n  font-size: var(--sw-text-2xs);\n  color: var(--sw-fg-muted);\n}\n\n.sw-modal-hint code,\n.sw-modal-hint kbd {\n  font-family: var(--sw-font-mono);\n  font-size: var(--sw-text-2xs);\n  padding: 1px 5px;\n  border-radius: var(--sw-radius-xs);\n  border: var(--sw-hairline) solid var(--sw-border);\n  background: var(--sw-bg-card);\n}\n\n.sw-modal-foot-actions {\n  display: inline-flex;\n  align-items: center;\n  gap: var(--sw-space-2);\n  margin-left: auto;\n}\n\n.sw-modal-btn {\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  gap: 6px;\n  height: 32px;\n  padding: 0 14px;\n  border-radius: var(--sw-radius-sm);\n  border: var(--sw-hairline) solid transparent;\n  font: inherit;\n  font-size: var(--sw-text-xs);\n  font-weight: var(--sw-weight-semibold);\n  white-space: nowrap;\n  cursor: pointer;\n  transition: background-color var(--sw-dur-fast) var(--sw-ease),\n    border-color var(--sw-dur-fast) var(--sw-ease),\n    color var(--sw-dur-fast) var(--sw-ease);\n}\n\n.sw-modal-btn:disabled {\n  opacity: 0.48;\n  cursor: default;\n}\n\n.sw-modal-btn:focus-visible {\n  outline: var(--sw-focus-ring);\n  outline-offset: 2px;\n}\n\n.sw-modal-btn-ghost {\n  background: transparent;\n  border-color: var(--sw-border-strong);\n  color: var(--sw-fg);\n}\n\n.sw-modal-btn-ghost:hover:not(:disabled) {\n  background: var(--sw-hover);\n}\n\n.sw-modal-btn-primary {\n  background: var(--sw-btn-primary-bg);\n  color: var(--sw-btn-primary-fg);\n}\n\n.sw-modal-btn-primary:hover:not(:disabled) {\n  background: var(--sw-btn-primary-hover);\n}\n\n.sw-modal-btn-warn {\n  background: var(--sw-attention-soft);\n  border-color: var(--sw-attention-border);\n  color: var(--sw-attention);\n}\n\n.sw-modal-btn-warn:hover:not(:disabled) {\n  background: color-mix(in srgb, var(--sw-attention) 20%, transparent);\n  border-color: var(--sw-attention);\n}\n\n.sw-modal-foot-left {\n  display: inline-flex;\n  align-items: center;\n  gap: var(--sw-space-3);\n  flex-wrap: wrap;\n}\n\n.sw-modal-skip-verify {\n  display: inline-flex;\n  align-items: center;\n  gap: 6px;\n  font-size: var(--sw-text-xs);\n  color: var(--sw-fg-2);\n  cursor: pointer;\n  user-select: none;\n}\n\n.sw-modal-skip-verify input {\n  width: 14px;\n  height: 14px;\n  margin: 0;\n  accent-color: var(--sw-warn);\n  cursor: pointer;\n}\n\n@media (max-width: 640px) {\n  .sw-modal-backdrop {\n    padding: 10px;\n  }\n  .sw-modal-dialog {\n    max-height: 92vh;\n  }\n  .sw-modal-head,\n  .sw-shadow-verify-panel,\n  .sw-diff-toolbar,\n  .sw-modal-body,\n  .sw-modal-foot {\n    padding-left: var(--sw-space-3);\n    padding-right: var(--sw-space-3);\n  }\n  .sw-modal-hint {\n    display: none;\n  }\n}\n\n/* ---------------------------------------------------------------------------\n * 4. Shared Keyframe (tokens.css owns sw-pulse-ring / sw-pulse-dot / sw-fade-in / sw-rise-in)\n * --------------------------------------------------------------------------- */\n\n@keyframes sw-surface-spin {\n  to { transform: rotate(360deg); }\n}\n\n@media (prefers-reduced-motion: reduce) {\n  .sw-dock-dot-active::after,\n  .sw-dock-dot-attention::after,\n  .sw-cmd-dot,\n  .sw-diff-spinner,\n  .sw-modal-backdrop,\n  .sw-modal-dialog,\n  .sw-dock-attention,\n  .sw-dock-steer-popover,\n  .sw-verify-bar-active {\n    animation: none;\n  }\n  .sw-dock-progress-fill,\n  .sw-cmd-progress-fill,\n  .sw-dock-btn,\n  .sw-dock-choice-btn,\n  .sw-cmd-btn,\n  .sw-modal-btn,\n  .sw-diff-mini-btn,\n  .sw-diff-file-pill {\n    transition: none;\n  }\n}\n" } } }) });
//# sourceMappingURL=client.js.map
