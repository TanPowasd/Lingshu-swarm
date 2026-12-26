window.__ModuleLoader__.load({ id: "dsh-swarm", factory: (require) => { const module = { exports: {} }; const exports = module.exports;
"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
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
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/client.tsx
var client_exports = {};
__export(client_exports, {
  apply: () => apply,
  inject: () => inject
});
module.exports = __toCommonJS(client_exports);

// src/platform/center.tsx
var import_react4 = require("react");

// src/platform/feature.ts
var MAX_PACKAGE_BYTES = 1024 * 1024;
var MAX_NATIVE_BYTES = 8 * MAX_PACKAGE_BYTES;
var PLATFORM_CHANNEL = "/lingshu";
var FEATURE_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
var RESERVED_IDS = /* @__PURE__ */ new Set(["help", "list", "features", "catalog", "modules", "constructor"]);

// src/platform/catalog.ts
async function mountFeature(host, id, mount, enabled, subscribe) {
  if (!host.plugin) {
    mount(host, enabled, subscribe);
    return () => {
    };
  }
  const child = host.plugin({ name: "lingshu-ui-" + id, apply: (scope) => mount(scope, enabled, subscribe) });
  try {
    await child;
    return () => child.dispose();
  } catch (error) {
    await child.dispose();
    throw error;
  }
}
function isCatalog(value) {
  if (!Array.isArray(value)) return false;
  const seen = /* @__PURE__ */ new Set();
  for (const item of value) {
    if (typeof item?.id !== "string" || !FEATURE_ID.test(item.id) || RESERVED_IDS.has(item.id) || seen.has(item.id) || typeof item.title !== "string" || typeof item.description !== "string" || typeof item.command !== "string" || item.skill !== void 0 && item.skill !== "lingshu-" + item.id || item.reason !== void 0 && typeof item.reason !== "string" || !["ready", "pending", "blocked", "disabled", "failed"].includes(item.status) || !Array.isArray(item.requires) || !item.requires.every((id) => typeof id === "string" && FEATURE_ID.test(id) && (seen.has(id) || item.status === "blocked" || item.status === "disabled"))) return false;
    seen.add(item.id);
  }
  return true;
}
function createCatalog(host, modules, read, signal, loadPanel) {
  const listeners = /* @__PURE__ */ new Set();
  const subscribe = (listener) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  const mounted = /* @__PURE__ */ new Map();
  const enabled = /* @__PURE__ */ new Set();
  const broken = /* @__PURE__ */ new Map();
  let state = { items: [], loading: false, revision: 0, profile: "" };
  const update = (next) => {
    if (signal.aborted) return;
    state = next;
    for (const notify of listeners) notify();
  };
  signal.addEventListener("abort", () => {
    listeners.clear();
    enabled.clear();
    for (const { dispose } of [...mounted.values()].reverse()) void dispose();
    mounted.clear();
  }, { once: true });
  let pending;
  async function refresh(force = false) {
    if (signal.aborted) return;
    if (pending) {
      await pending;
      if (!force || signal.aborted) return;
      if (pending) return pending;
    }
    pending = pull().finally(() => {
      pending = void 0;
    });
    return pending;
  }
  async function pull() {
    update({ ...state, loading: true, error: void 0 });
    try {
      const raw = await read();
      if (signal.aborted) return;
      const directory = Array.isArray(raw) ? { items: raw, revision: 0, profile: "" } : raw;
      if (!Number.isSafeInteger(directory?.revision) || typeof directory.profile !== "string") throw new Error("Invalid directory");
      const result = directory.items;
      if (!isCatalog(result)) throw new Error("Invalid feature catalog");
      const byId = new Map(result.map((item) => [item.id, item]));
      enabled.clear();
      for (const item of result) {
        if (item.status === "ready" && item.requires.every((dep) => enabled.has(dep))) enabled.add(item.id);
      }
      for (const [id, digest] of broken) {
        if (!enabled.has(id) || digest !== byId.get(id)?.digest || forceRetry && host.plugin) broken.delete(id);
      }
      forceRetry = false;
      for (const [id, { dispose, digest }] of [...mounted].reverse()) {
        if (!enabled.has(id) || digest !== byId.get(id)?.digest) {
          mounted.delete(id);
          await dispose();
        }
      }
      const items = [];
      for (const item of result) {
        if (signal.aborted) return;
        const { id } = item;
        if (item.status !== "ready") {
          items.push(item);
          continue;
        }
        if (!enabled.has(id) || item.requires.some((dependency) => !enabled.has(dependency))) {
          enabled.delete(id);
          const dispose = mounted.get(id)?.dispose;
          mounted.delete(id);
          await dispose?.();
          items.push({ ...item, status: "blocked", reason: "依赖的浏览器组件未能加载。" });
          continue;
        }
        if (!mounted.has(id) && !broken.has(id)) {
          try {
            const module2 = item.origin === "native" && item.customPanel ? await loadPanel?.(item) : modules[id];
            if (signal.aborted) return;
            if (!module2 && item.customPanel) throw new Error("Panel unavailable");
            const dispose = module2?.mount ? await mountFeature(host, id, module2.mount, enabled, subscribe) : () => {
            };
            if (signal.aborted) {
              await dispose();
              return;
            }
            mounted.set(id, { digest: item.digest, dispose, module: module2 });
          } catch {
            broken.set(id, item.digest);
          }
        }
        if (broken.has(id)) {
          enabled.delete(id);
          items.push({ ...item, status: "failed", reason: "浏览器组件加载失败，请刷新目录重试。" });
        } else items.push(item);
      }
      update({ ...directory, items, loading: false });
    } catch {
      update({ ...state, loading: false, error: "暂时无法读取功能目录，请检查连接和工作区权限后重试。" });
    }
  }
  let forceRetry = false;
  return {
    refresh,
    retry: () => {
      forceRetry = true;
      return refresh(true);
    },
    panel: (id) => mounted.get(id)?.module?.default,
    snapshot: () => state,
    subscribe
  };
}

// src/platform/Installer.tsx
var import_react = require("react");
var import_jsx_runtime = require("react/jsx-runtime");
var originName = { builtin: "内置", portable: "轻量模块", native: "本机原生" };
function ModuleFacts({ item }) {
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("dl", { className: "sw-module-facts", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("dt", { children: "模块标识" }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("dd", { children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: item.id }),
      item.version && " · v" + item.version
    ] }),
    item.author && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("dt", { children: "作者声明" }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("dd", { children: item.author })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("dt", { children: "类型" }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("dd", { children: originName[item.origin ?? "builtin"] }),
    !!item.requires.length && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("dt", { children: "依赖" }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("dd", { children: item.requires.join("、") })
    ] }),
    item.tool && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("dt", { children: "AI 工具" }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("dd", { children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: item.tool }) })
    ] }),
    item.skill && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("dt", { children: "技能" }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("dd", { children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("code", { children: [
        "/",
        item.skill
      ] }) })
    ] }),
    item.digest && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("dt", { children: "内容指纹" }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("dd", { children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { className: "sw-module-hash", children: item.digest }) })
    ] })
  ] });
}
function TrustNotice() {
  return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "sw-center-warning", children: "原生模块可以用宿主权限读写文件、访问网络、注册工具和运行界面代码。仅启用你信任的本机代码。内容指纹用于核对版本，不能证明作者身份。" });
}
function Inbox({ path }) {
  const [message, setMessage] = (0, import_react.useState)("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(path);
      setMessage("路径已复制");
    } catch {
      setMessage("请选中下方路径手动复制。");
    }
  };
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-module-inbox", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-center-row", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { children: "本机模块目录" }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "sw-center-back", onClick: () => void copy(), children: "复制路径" })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { children: "把可信的 .lingshu.json 放入宿主机的这个目录，再刷新列表。目录不存在时可自行创建。原生模块最大 8 MiB。" }),
    message && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { role: "status", children: message }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { children: path })
  ] });
}
function Installer({ call, submit, busy, installed, target }) {
  const picker = (0, import_react.useRef)(null);
  const [preview, setPreview] = (0, import_react.useState)();
  const [available, setAvailable] = (0, import_react.useState)();
  const [attempt, refresh] = (0, import_react.useState)(0);
  const [error, setError] = (0, import_react.useState)("");
  const [reading, setReading] = (0, import_react.useState)(false);
  const [trust, setTrust] = (0, import_react.useState)(false);
  const [over, setOver] = (0, import_react.useState)(false);
  const controller = (0, import_react.useRef)(null);
  const locked = busy || reading;
  (0, import_react.useEffect)(() => {
    const abort = new AbortController();
    controller.current = abort;
    call("modules/available", {}, abort.signal).then(
      (reply) => {
        if (!abort.signal.aborted) setAvailable(reply);
      },
      () => {
        if (!abort.signal.aborted) setError("无法读取本机模块，请刷新重试。");
      }
    );
    return () => abort.abort();
  }, [attempt, call]);
  async function inspect(input) {
    const signal = controller.current?.signal;
    if (locked || signal?.aborted) return;
    setError("");
    setTrust(false);
    setReading(true);
    try {
      let source;
      if (input instanceof File) {
        if (input.size > MAX_PACKAGE_BYTES) throw new Error("轻量模块最大 1 MiB。原生模块请放入本机模块目录，再刷新列表。");
        source = { file: new TextDecoder("utf-8", { fatal: true }).decode(await input.arrayBuffer()) };
      } else if (input.origin === "builtin") {
        setPreview({ item: input });
        return;
      } else source = { local: input.digest };
      const item = await call("modules/preview", source, signal);
      if (target && item.id !== target.id) throw new Error("请选择「" + target.title + "」的其他版本。");
      if (!signal?.aborted) setPreview({ source, item });
    } catch (cause) {
      if (!signal?.aborted) setError(cause instanceof Error ? cause.message : "未能读取模块文件。");
    } finally {
      setReading(false);
    }
  }
  if (preview) {
    const { item, source } = preview;
    const prior = installed.find((f) => f.id === item.id);
    const requiresTrust = prior?.enabled && item.origin === "native";
    const apply2 = () => {
      if (!source) return submit({ op: "restore", id: item.id }, item.id, "已重新安装「" + item.title + "」，可在下方启用。");
      if (!prior?.digest) return submit({ op: "install", source, digest: item.digest }, item.id, "已安装「" + item.title + "」，可在下方启用。");
      return submit({
        op: "replace",
        id: item.id,
        source,
        previous: prior.digest,
        digest: item.digest,
        ...requiresTrust && trust ? { trust: item.digest } : {}
      }, item.id, "「" + item.title + "」已替换为 v" + item.version + "。");
    };
    return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "sw-center-install", children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("section", { className: "sw-center-card", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "sw-center-meta", children: prior ? "替换预览" : "安装预览" }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h3", { children: item.title }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { children: item.description }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(ModuleFacts, { item }),
      item.skillDescription && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("details", { className: "sw-module-skill", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("summary", { children: "查看提供给 AI 的技能指引" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { children: item.skillDescription }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("pre", { children: item.instructions })
      ] }),
      item.origin === "native" ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(TrustNotice, {}) : item.origin === "portable" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "sw-center-meta", children: "轻量模块仅接收输入字段，由宿主隔离执行。请自行核对工具和技能描述。" }),
      prior ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", { children: [
        "将替换 v",
        prior.version,
        "。",
        prior.enabled ? "新版将立即生效，启动失败会尝试恢复原版本。" : "替换后仍保持停用。"
      ] }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { children: "安装后默认停用。启用后，当前配置下的所有会话都可使用此功能。" }),
      requiresTrust && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { className: "sw-module-trust", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "input",
          {
            type: "checkbox",
            checked: trust,
            onChange: (e) => setTrust(e.currentTarget.checked)
          }
        ),
        "我信任并允许运行新版原生代码"
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-center-actions", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "button",
          {
            type: "button",
            className: "sw-center-action sw-center-primary",
            disabled: busy || requiresTrust && !trust,
            onClick: () => void apply2(),
            children: busy ? "处理中…" : prior ? "确认替换" : "确认安装"
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "sw-center-back", disabled: busy, onClick: () => setPreview(void 0), children: "取消" })
      ] })
    ] }) });
  }
  const choices = available?.modules.filter((item) => (!target || target.id === item.id) && !installed.some((current) => current.id === item.id && current.digest === item.digest));
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-center-install", children: [
    target && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", { children: [
      "当前版本 · ",
      target.title,
      " v",
      target.version
    ] }),
    available?.inbox && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Inbox, { path: available.inbox }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
      "input",
      {
        hidden: true,
        type: "file",
        ref: picker,
        accept: ".json,application/json",
        "aria-label": "选择模块包",
        onChange: (event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void inspect(file);
        }
      }
    ),
    target?.origin !== "native" && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
      "button",
      {
        type: "button",
        className: "sw-module-drop",
        "data-over": over,
        disabled: locked,
        onDragOver: (event) => {
          event.preventDefault();
          setOver(true);
        },
        onDragLeave: () => setOver(false),
        onDrop: (event) => {
          event.preventDefault();
          setOver(false);
          const files = event.dataTransfer.files;
          if (files.length !== 1) {
            setError("请一次选择一个模块包。");
            return;
          }
          void inspect(files[0]);
        },
        onClick: () => picker.current?.click(),
        children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("svg", { width: "26", height: "26", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.6", "aria-hidden": "true", children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3M12 15V4m-5 5 5-5 5 5", strokeLinecap: "round", strokeLinejoin: "round" }) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { children: reading ? "正在校验…" : "选择文件或拖放到这里" }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "sw-center-meta", children: "轻量模块 · .lingshu.json · 最大 1 MiB" })
        ]
      }
    ),
    error && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { role: "alert", className: "sw-center-warning", children: error }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "sw-center-row", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { children: target ? "可替换的版本" : "可安装的模块" }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "sw-center-back", disabled: locked, onClick: () => {
        setError("");
        setAvailable(void 0);
        refresh((x) => x + 1);
      }, children: "刷新列表" })
    ] }),
    !available ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { children: "正在读取…" }) : !choices?.length && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { className: "sw-center-meta", children: target ? "没有发现其他版本。加入模块包后，点「刷新列表」重新检查。" : "没有发现待安装的本机模块。" }),
    choices?.map((item) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
      "button",
      {
        type: "button",
        className: "sw-center-card",
        disabled: locked,
        onClick: () => void inspect(item),
        children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "sw-center-row", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { children: item.title }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "sw-center-meta", children: [
              originName[item.origin ?? "builtin"],
              item.version && " · " + item.version
            ] })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "sw-center-desc", children: item.description }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "sw-center-link", children: [
            item.origin === "builtin" ? "重新安装" : installed.some((f) => f.id === item.id) ? "比较并替换" : "查看并安装",
            " →"
          ] })
        ]
      },
      item.digest ?? item.id
    )),
    !!available?.rejected && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", { role: "alert", className: "sw-center-warning", children: [
      "有 ",
      available.rejected,
      " 个本机条目未通过检查，已跳过。"
    ] })
  ] });
}

// src/platform/ModuleControls.tsx
var import_react2 = require("react");
var import_jsx_runtime2 = require("react/jsx-runtime");
function ModuleControls({ item, submit, busy, items, askTrust, onUpdate }) {
  const [confirm, setConfirm] = (0, import_react2.useState)(askTrust ? "enable" : void 0);
  const [trust, setTrust] = (0, import_react2.useState)(false);
  const active = item.enabled ?? item.status === "ready";
  const native = item.origin === "native";
  const users = items.filter((other) => other.requires.includes(item.id));
  const action = async (op) => {
    const result = await submit(
      { op, id: item.id, ...op === "enable" && native ? { trust: item.digest } : {} },
      item.id,
      "「" + item.title + "」已" + { uninstall: "卸载", enable: "启用", disable: "禁用" }[op] + "。"
    );
    if (result) setConfirm(void 0);
  };
  if (confirm) return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("section", { className: "sw-module-confirm", role: "group", "aria-label": "确认模块操作", children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("strong", { children: [
      confirm === "uninstall" ? "卸载" : confirm === "enable" ? "启用" : "禁用",
      "「",
      item.title,
      "」？"
    ] }),
    confirm === "enable" ? /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_jsx_runtime2.Fragment, { children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(TrustNotice, {}),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "sw-center-meta", children: "请核对即将运行的版本指纹" }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("code", { className: "sw-module-hash", children: item.digest }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { className: "sw-module-trust", children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("input", { type: "checkbox", checked: trust, onChange: (e) => setTrust(e.currentTarget.checked) }),
        "我信任此版本的原生代码，允许它使用宿主权限"
      ] })
    ] }) : /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_jsx_runtime2.Fragment, { children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("p", { children: [
        "影响当前配置的所有会话。",
        confirm === "disable" ? "模块仍保留在已安装列表，可随时重启。" : item.origin === "builtin" ? "从当前配置移除。可在安装页恢复，不会删除已有会话和工作树。" : "将删除此模块的安装副本和启用记录。原始模块包和已有会话保留。"
      ] }),
      users.some((f) => confirm === "uninstall" || f.enabled) && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("p", { className: "sw-center-warning", children: [
        "需要先",
        confirm === "uninstall" ? "卸载" : "禁用",
        "依赖它的模块",
        users.filter((f) => confirm === "uninstall" || f.enabled).map((f) => "「" + f.title + "」").join("、")
      ] })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "sw-center-actions", children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
        "button",
        {
          type: "button",
          className: "sw-center-action " + (confirm === "uninstall" ? "sw-module-danger" : "sw-center-primary"),
          disabled: busy || confirm === "enable" && !trust,
          onClick: () => void action(confirm),
          children: busy ? "处理中…" : confirm === "enable" ? "信任并启用" : confirm === "disable" ? "确认禁用" : "确认卸载"
        }
      ),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { type: "button", disabled: busy, className: "sw-center-back", onClick: () => {
        setConfirm(void 0);
        setTrust(false);
      }, children: "取消" })
    ] })
  ] });
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { className: "sw-module-controls", children: /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "sw-center-row", children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "sw-center-actions", children: [
      active && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
        "button",
        {
          type: "button",
          className: "sw-center-action",
          disabled: busy,
          onClick: () => setConfirm("disable"),
          children: "禁用"
        }
      ),
      (!active || item.status === "failed") && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
        "button",
        {
          type: "button",
          className: "sw-center-action sw-center-primary",
          disabled: busy,
          onClick: () => native ? setConfirm("enable") : void action("enable"),
          children: busy ? "处理中…" : active ? "重试启用" : "启用"
        }
      ),
      item.digest && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { type: "button", className: "sw-center-back", disabled: busy, onClick: onUpdate, children: "更新模块" }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("details", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("summary", { children: "模块信息" }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(ModuleFacts, { item })
      ] })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
      "button",
      {
        type: "button",
        className: "sw-center-back sw-module-remove",
        disabled: busy,
        onClick: () => setConfirm("uninstall"),
        children: "卸载"
      }
    )
  ] }) });
}

// src/platform/PortablePanel.tsx
var import_react3 = require("react");
var import_jsx_runtime3 = require("react/jsx-runtime");
function PortablePanel({ feature, request }) {
  const form = feature.form;
  const initial = () => Object.fromEntries(form.fields.map((field) => [field.name, field.initial ?? field.choices?.[0] ?? ""]));
  const [fields, setFields] = (0, import_react3.useState)(initial);
  const [result, setResult] = (0, import_react3.useState)();
  const [error, setError] = (0, import_react3.useState)("");
  const [busy, setBusy] = (0, import_react3.useState)(false);
  const [copied, setCopied] = (0, import_react3.useState)("");
  const output = (0, import_react3.useRef)(null);
  const running = (0, import_react3.useRef)(null);
  (0, import_react3.useEffect)(() => () => running.current?.abort(), []);
  async function run() {
    if (running.current) return;
    const controller = new AbortController();
    running.current = controller;
    setError("");
    setBusy(true);
    setCopied("");
    setResult(void 0);
    try {
      const reply = await request("run", { fields }, controller.signal);
      if (!controller.signal.aborted) setResult(reply.text);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "运行失败。");
    } finally {
      if (running.current === controller) {
        running.current = null;
        setBusy(false);
      }
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(result ?? "");
      setCopied("已复制");
    } catch {
      output.current?.select();
      setCopied("请手动复制");
    }
  }
  return /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("form", { className: "sw-module-form", onSubmit: (event) => {
    event.preventDefault();
    void run();
  }, children: [
    form.fields.map((field) => {
      const shared = {
        name: field.name,
        required: field.required,
        disabled: busy,
        value: fields[field.name],
        onChange(event) {
          setFields({ ...fields, [field.name]: event.currentTarget.value });
          setError("");
          setCopied("");
          setResult(void 0);
        }
      };
      return /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("label", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("span", { children: [
          field.label,
          field.required && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { className: "sw-center-meta", children: " · 必填" })
        ] }),
        field.type === "select" ? /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("select", { ...shared, children: field.choices?.map((choice) => /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("option", { children: choice }, choice)) }) : field.type === "textarea" ? /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("textarea", { ...shared, placeholder: field.placeholder, rows: 6, maxLength: 65536 }) : /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("input", { ...shared, type: "text", placeholder: field.placeholder, maxLength: 65536 })
      ] }, field.name);
    }),
    /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "sw-center-actions", children: [
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("button", { type: "submit", className: "sw-center-action sw-center-primary", disabled: busy, children: busy ? "处理中…" : form.action }),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("button", { type: "button", className: "sw-center-back", onClick: () => {
        if (busy) {
          running.current?.abort();
          return;
        }
        setFields(initial());
        setError("");
        setCopied("");
        setResult(void 0);
      }, children: busy ? "停止" : "重置" })
    ] }),
    error && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("div", { className: "sw-center-warning", role: "alert", children: error }),
    result !== void 0 && /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "sw-center-output", children: [
      /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "sw-center-row", children: [
        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("strong", { children: "处理结果" }),
        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("button", { type: "button", className: "sw-center-back", onClick: () => void copy(), children: copied || "复制结果" })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("textarea", { "aria-label": "处理结果", ref: output, readOnly: true, rows: 6, value: result })
    ] })
  ] });
}

// src/platform/native-panel.ts
var React = __toESM(require("react"), 1);
var jsxRuntime = __toESM(require("react/jsx-runtime"), 1);
var ReactDOM = __toESM(require("react-dom"), 1);
async function loadNativePanel(call, item) {
  if (item.origin !== "native" || !item.digest || !item.customPanel) throw new Error("No trusted client");
  const bundle = await call("modules/client", { id: item.id, digest: item.digest });
  if (bundle.digest !== item.digest || typeof bundle.code !== "string") throw new Error("Stale panel");
  const url = URL.createObjectURL(new Blob([bundle.code], { type: "text/javascript" }));
  try {
    const entry = await import(
      /* @vite-ignore */
      url
    );
    const panel = entry.default(React, jsxRuntime, ReactDOM);
    if (typeof panel?.default !== "function") throw new Error("Expected a React component");
    return {
      default: panel.default,
      mount(host, enabled, subscribe) {
        if (bundle.style) host.effect(() => {
          const style = document.createElement("style");
          style.dataset.lingshuModule = item.id;
          style.textContent = bundle.style ?? "";
          document.head.appendChild(style);
          return () => style.remove();
        }, "lingshu: module stylesheet");
        panel.mount?.(host, enabled, subscribe);
      }
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

// src/platform/center.tsx
var import_jsx_runtime4 = require("react/jsx-runtime");
var TAB = "lingshu";
var status = { ready: "已启用", pending: "等待宿主", blocked: "缺少依赖", disabled: "已关闭", failed: "启动失败" };
function CenterIcon({ size = 18 }) {
  return /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("svg", { width: size, height: size, fill: "none", viewBox: "0 0 24 24", stroke: "currentColor", strokeWidth: "1.7", "aria-hidden": "true", children: [
    /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("rect", { x: "3", y: "3", width: "7", height: "7", rx: "2" }),
    /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("rect", { x: "3", y: "14", width: "7", height: "7", rx: "2" }),
    /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("rect", { x: "14", y: "14", width: "7", height: "7", rx: "2" }),
    /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("path", { d: "M17.5 3v7M14 6.5h7", strokeLinecap: "round" })
  ] });
}
var PanelBoundary = class extends import_react4.Component {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("p", { role: "alert", children: "此功能暂时无法显示。可返回目录使用其他功能。" }) : this.props.children;
  }
};
function Entrypoints({ item }) {
  return /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("span", { className: "sw-center-entries", children: [
    /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("span", { children: [
      "命令 ",
      /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("code", { children: item.command })
    ] }),
    item.skill && item.status === "ready" && /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("span", { children: [
      "技能 ",
      /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("code", { children: [
        "/",
        item.skill
      ] })
    ] })
  ] });
}
function FeatureContent({ item, sessionId, call, ctx, catalog, submit, busy, items, askTrust, onUpdate }) {
  const Panel = item.origin === "portable" && item.form ? PortablePanel : catalog.panel(item.id);
  const request = (0, import_react4.useCallback)(async (method, payload, signal) => {
    if (!FEATURE_ID.test(method)) throw new Error("无效的功能方法。");
    return await call(item.id + "/" + method, { ...payload, sessionId }, signal);
  }, [item.id, sessionId, call]);
  const openTab = (0, import_react4.useCallback)((kind) => ctx.sidebarRight.openTabIn(sessionId, kind), [sessionId, ctx]);
  const hasTab = (0, import_react4.useCallback)((kind, id) => {
    const tab = ctx.sidebarRightTabs.get?.(kind);
    return !!tab && (!id || tab.id === id);
  }, [ctx]);
  return /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("section", { className: "sw-center-detail", children: [
    /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-center-card", children: [
      /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-center-row", children: [
        /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("h3", { children: item.title }),
        /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { "data-status": item.status, children: status[item.status] })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("p", { children: item.description }),
      /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(Entrypoints, { item }),
      item.reason && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("p", { className: "sw-center-warning", children: item.reason }),
      item.requires.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("p", { className: "sw-center-meta", children: [
        "依赖 ",
        item.requires.join("、")
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(ModuleControls, { item, submit, busy, items, askTrust, onUpdate })
    ] }),
    Panel && item.status === "ready" && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(PanelBoundary, { children: /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(Panel, { feature: item, sessionId, request, openTab, hasTab }) })
  ] });
}
function FeatureCenter({ catalog, call, ctx, sessionId, broadcast }) {
  const { items, loading, error, revision, profile, warning } = (0, import_react4.useSyncExternalStore)(catalog.subscribe, catalog.snapshot, catalog.snapshot);
  const [query, setQuery] = (0, import_react4.useState)("");
  const [selected, select] = (0, import_react4.useState)("");
  const [askTrust, setAskTrust] = (0, import_react4.useState)(false);
  const [installing, install] = (0, import_react4.useState)(false);
  const [busy, setBusy] = (0, import_react4.useState)(false);
  const running = (0, import_react4.useRef)(false);
  const [feedback, report] = (0, import_react4.useState)();
  const current = items.find((item) => item.id === selected);
  const matches = (0, import_react4.useMemo)(() => {
    const key = query.trim().toLowerCase();
    return items.filter((item) => [item.title, item.command, "/lingshu-" + item.id, item.tool, item.description, status[item.status]].join(" ").toLowerCase().includes(key));
  }, [items, query]);
  const submit = async (op, id, success, stay) => {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    report(void 0);
    try {
      await call("modules/change", { ...op, revision });
      broadcast();
      if (op.op === "enable") await catalog.retry();
      else await catalog.refresh(true);
      install(false);
      setAskTrust(false);
      if (!stay) {
        select(op.op === "uninstall" ? "" : id);
        setQuery("");
      }
      const failedPanel = catalog.snapshot().items.find((f) => f.id === id && f.status === "failed");
      report(failedPanel ? { failed: true, text: failedPanel.reason || "页面加载失败。" } : { text: success });
      return true;
    } catch (cause) {
      report({ text: cause instanceof Error ? cause.message : "暂时无法更新，请重试。", failed: true });
      await catalog.refresh(true);
      return false;
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  const back = () => {
    if (!installing) select("");
    install(false);
    report(void 0);
    setAskTrust(false);
  };
  const openInstaller = () => {
    report(void 0);
    setAskTrust(false);
    install(true);
  };
  const toggle = (item) => {
    if (!item.enabled && item.origin === "native") {
      setAskTrust(true);
      report(void 0);
      select(item.id);
      return;
    }
    void submit(
      { op: item.enabled ? "disable" : "enable", id: item.id },
      item.id,
      "「" + item.title + "」已" + (item.enabled ? "禁用" : "启用") + "。",
      true
    );
  };
  const locked = busy || loading || !!warning || !!error;
  return /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-scope sw-center", children: [
    /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-center-row sw-center-toolbar", children: [
      current || installing ? /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("button", { type: "button", className: "sw-center-back", disabled: busy, onClick: back, children: [
        "← ",
        current && installing ? "模块详情" : "功能目录"
      ] }) : /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("h3", { children: "功能目录" }),
      /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-center-actions", children: [
        !installing && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
          "button",
          {
            className: "sw-center-back",
            type: "button",
            disabled: busy || loading,
            onClick: () => {
              report(void 0);
              void catalog.retry();
            },
            children: loading ? "读取中…" : error ? "重试" : "刷新目录"
          }
        ),
        !current && !installing && items.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)(
          "button",
          {
            type: "button",
            className: "sw-center-action sw-center-primary",
            disabled: locked,
            onClick: openInstaller,
            children: [
              /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { "aria-hidden": "true", children: "＋ " }),
              "安装模块"
            ]
          }
        ),
        installing && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("strong", { children: current ? "更新模块" : "安装模块" })
      ] })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "sw-center-row sw-center-summary", children: [
      /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("span", { children: [
        profile || "当前",
        " 配置 · ",
        items.filter((item) => item.status === "ready").length,
        " / ",
        items.length,
        " 已启用"
      ] }),
      feedback && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("button", { type: "button", className: "sw-center-back", onClick: () => report(void 0), children: "清除提示" })
    ] }),
    error && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("p", { role: "alert", className: "sw-center-warning", children: error }),
    warning && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("p", { role: "alert", className: "sw-center-warning", children: warning }),
    feedback && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("p", { role: feedback.failed ? "alert" : "status", className: feedback.failed ? "sw-center-warning" : "sw-center-success", children: feedback.text }),
    installing ? /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(Installer, { call, submit, busy: locked, installed: items, target: current }, revision) : current ? /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
      FeatureContent,
      {
        item: current,
        items,
        sessionId,
        catalog,
        call,
        ctx,
        busy: locked,
        submit,
        onUpdate: openInstaller,
        askTrust: askTrust && current.origin === "native" && !current.enabled
      },
      current.id + (current.digest ?? "") + current.status
    ) : !items.length ? !warning && !error && /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("section", { className: "sw-center-empty", children: [
      /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "sw-center-symbol", children: /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(CenterIcon, { size: 26 }) }),
      /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("h3", { children: loading ? "正在读取功能目录…" : "还没有安装模块" }),
      /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("p", { children: [
        "选择本机模块，或导入轻量模块包。",
        /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("br", {}),
        "安装后可以在这里启用、更新和卸载。"
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)(
        "button",
        {
          type: "button",
          className: "sw-center-action sw-center-primary",
          disabled: locked,
          onClick: openInstaller,
          children: [
            /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { "aria-hidden": "true", children: "＋ " }),
            "安装模块"
          ]
        }
      ),
      /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("p", { className: "sw-center-meta", children: "模块按配置管理，所有会话共享开关。" })
    ] }) : /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)(import_jsx_runtime4.Fragment, { children: [
      /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
        "input",
        {
          type: "search",
          "aria-label": "搜索灵枢功能",
          placeholder: "搜索功能、命令或技能",
          value: query,
          onChange: (event) => setQuery(event.currentTarget.value)
        }
      ),
      matches.map((item) => /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("article", { className: "sw-center-item", children: [
        /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("button", { type: "button", className: "sw-center-card", onClick: () => {
          report(void 0);
          select(item.id);
        }, children: [
          /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("span", { className: "sw-center-row", children: [
            /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("span", { className: "sw-center-name", children: [
              /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("strong", { children: item.title }),
              /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("span", { className: "sw-center-tiny", children: [
                originName[item.origin ?? "builtin"],
                item.version && " · " + item.version
              ] })
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { "data-status": item.status, children: status[item.status] })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "sw-center-desc", children: item.reason ?? item.description }),
          /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("span", { className: "sw-center-row", children: [
            /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(Entrypoints, { item }),
            /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { "aria-hidden": "true", children: "→" })
          ] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
          "button",
          {
            role: "switch",
            type: "button",
            className: "sw-module-switch",
            "aria-checked": item.enabled ?? item.status === "ready",
            disabled: locked,
            title: item.enabled ? "禁用" : "启用",
            "aria-label": item.title + "启用状态",
            onClick: () => toggle(item)
          }
        )
      ] }, item.id)),
      !error && !loading && !matches.length && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("p", { role: "status", children: "没有匹配的功能。" }),
      /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("p", { className: "sw-center-meta", children: [
        "开关对当前配置的所有会话生效。点开模块使用或卸载，输入 ",
        /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("code", { children: "/lingshu" }),
        " 查看命令。"
      ] })
    ] })
  ] });
}
async function mountCenter(ctx, modules) {
  const lifetime = new AbortController();
  ctx.effect(() => () => lifetime.abort(), "lingshu: client lifetime");
  const call = async (name, payload, signal) => {
    const combined = AbortSignal.any([lifetime.signal, AbortSignal.timeout(3e4), ...signal ? [signal] : []]);
    const reply = await ctx.connection.rpc.call(PLATFORM_CHANNEL, name, payload, combined);
    if (!reply.ok) throw new Error(reply.error.message);
    return reply.value;
  };
  const catalog = createCatalog(
    ctx,
    modules,
    () => call("catalog", { management: true }, AbortSignal.timeout(1e4)),
    lifetime.signal,
    (item) => loadNativePanel(call, item)
  );
  let channel;
  const reload = () => {
    void catalog.refresh(true);
  };
  const broadcast = () => channel?.postMessage("changed");
  ctx.on?.("connection/reset", reload);
  if (typeof window !== "undefined") ctx.effect(() => {
    if (typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel("lingshu:modules");
      channel.onmessage = reload;
    }
    window.addEventListener("focus", reload);
    return () => {
      channel?.close();
      channel = void 0;
      window.removeEventListener("focus", reload);
    };
  }, "lingshu: resync module directory");
  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: TAB,
    kind: TAB,
    priority: "extension",
    title: () => "灵枢",
    guide: [{ id: TAB, title: () => "灵枢", description: () => "查看项目功能与可用命令", icon: CenterIcon, order: 54 }]
  }), "lingshu: feature center");
  ctx.slots.inject("sidebar.right.pane.tab", () => ctx.slots.register(
    { name: "sidebar.right.pane.tab", key: TAB },
    (props) => /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
      FeatureCenter,
      {
        sessionId: String(props.sessionId ?? ""),
        catalog,
        ctx,
        call,
        broadcast
      },
      String(props.sessionId)
    )
  ));
  ctx.slots.inject("conversation.session.header.actions", () => ctx.slots.register(
    { name: "conversation.session.header.actions", id: TAB, order: 54 },
    (props) => /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
      "button",
      {
        type: "button",
        className: "sw-center-open",
        "aria-label": "灵枢功能中心",
        title: "灵枢功能中心",
        onClick: () => ctx.sidebarRight.openTabIn(String(props.sessionId ?? ""), TAB),
        children: /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(CenterIcon, {})
      }
    )
  ));
  await catalog.refresh();
}

// src/client.tsx
var inject = ["slots", "sidebarRightTabs", "sidebarRight", "connection"];
async function apply(ctx) {
  await mountCenter(ctx, {});
}
return module.exports; }, meta: () => ({ stylesheets: { 'dsh-swarm.css': { text: () => "/* src/platform/center.css */\n/* Self-contained center palette. No extension styles are required. */\n.sw-center, .sw-center-open {\n  --sw-radius-sm: var(--dsw-radius-sm, 8px);\n  --sw-bg-subtle: var(--dsw-alias-bg-module-platform, light-dark(#eff0f2, #232427));\n  --sw-text-sm: 13px;\n  --sw-font-sans: var(\n    --dsw-font-family,\n    'PingFang SC', 'Microsoft YaHei UI', 'Microsoft YaHei', 'Noto Sans SC',\n    'Hiragino Sans GB', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif\n  );\n  --sw-fg: var(--dsw-alias-label-primary, light-dark(#0f1115, #f5f6f8));\n  --sw-text-lg: 15px;\n  --sw-text-md: 14px;\n  --sw-text-xs: 12px;\n  --sw-fg-muted: var(--dsw-alias-label-tertiary, light-dark(#727882, #9aa0a9));\n  --sw-font-mono: var(\n    --ds-font-family-code,\n    'SF Mono', 'JetBrains Mono', 'Fira Code', Consolas, Menlo,\n    'PingFang SC', 'Microsoft YaHei UI'\n  );\n  --sw-accent: var(--dsw-alias-state-business-primary, light-dark(#0b6bcb, #6cb6ff));\n  --sw-card-border: light-dark(rgba(0, 0, 0, 0.095), rgba(255, 255, 255, 0.105));\n  --sw-radius-md: var(--dsw-radius-md, 12px);\n  --sw-bg-card: var(--dsw-alias-card-fill, light-dark(#ffffff, #1e1f22));\n  --sw-bg-card-hover: var(--dsw-alias-card-fill-hover, light-dark(#f4f5f6, #25272b));\n  --sw-accent-border: color-mix(in srgb, var(--sw-accent) 26%, transparent);\n  --sw-fg-2: var(--dsw-alias-label-secondary, light-dark(#525860, #c8cdd4));\n  --sw-ok: light-dark(#3f7a2e, #7aae66);\n  --sw-warn: light-dark(#9a6f0b, #d5be48);\n  --sw-accent-soft: color-mix(in srgb, var(--sw-accent) 11%, transparent);\n  --sw-fill: color-mix(in srgb, var(--sw-fg) 6.5%, transparent);\n  --sw-warn-soft: color-mix(in srgb, var(--sw-warn) 13%, transparent);\n  --sw-ok-soft: color-mix(in srgb, var(--sw-ok) 12%, transparent);\n  --sw-danger: light-dark(#c53939, #ea7070);\n  --sw-danger-soft: color-mix(in srgb, var(--sw-danger) 11%, transparent);\n  --sw-bg-code: var(--dsw-alias-markdown-code-block, light-dark(#f4f5f7, #191a1d));\n  --sw-field: color-mix(in srgb, var(--sw-fg) 5.5%, transparent);\n}\n\n.sw-center-open {\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  background: transparent;\n  color: inherit;\n  border: none;\n  border-radius: var(--sw-radius-sm);\n  padding: 5px;\n  cursor: pointer;\n}\n.sw-center-open:hover { background: var(--sw-bg-subtle); }\n\n.sw-center {\n  box-sizing: border-box;\n  width: 100%;\n  height: 100%;\n  min-width: 0;\n  overflow-y: auto;\n  padding: 16px 14px;\n  font: 400 var(--sw-text-sm)/1.55 var(--sw-font-sans);\n  color: var(--sw-fg);\n  overflow-wrap: anywhere;\n}\n.sw-center-row {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 8px;\n  flex-wrap: wrap;\n}\n.sw-center h3 { margin: 0; font-size: var(--sw-text-lg); font-weight: 600; }\n.sw-center strong { font-size: var(--sw-text-md); font-weight: 600; }\n.sw-center-meta, .sw-center time { font-size: var(--sw-text-xs); color: var(--sw-fg-muted); }\n.sw-center input[type=\"search\"] {\n  width: 100%;\n  box-sizing: border-box;\n  margin: 6px 0 4px;\n  padding: 8px 12px;\n  border-radius: var(--sw-radius-sm);\n  background: var(--sw-bg-subtle);\n  border: 1px solid transparent;\n  font: inherit;\n  color: inherit;\n}\n.sw-center code {\n  font: 400 var(--sw-text-xs)/1.6 var(--sw-font-mono);\n  color: var(--sw-accent);\n}\n.sw-center-entries {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 4px 16px;\n  color: var(--sw-fg-muted);\n  font-size: var(--sw-text-xs);\n}\n.sw-center-entries code { user-select: text; }\n.sw-center .sw-center-card {\n  display: grid;\n  gap: 7px;\n  grid-template-columns: minmax(0, 1fr);\n  width: 100%;\n  margin: 10px 0;\n  padding: 14px;\n  box-sizing: border-box;\n  border: 1px solid var(--sw-card-border);\n  border-radius: var(--sw-radius-md);\n  background: var(--sw-bg-card);\n  color: inherit;\n  text-align: left;\n  font: inherit;\n  white-space: normal;\n}\n.sw-center button { cursor: pointer; }\n.sw-center button.sw-center-card:hover { background: var(--sw-bg-card-hover); border-color: var(--sw-accent-border); }\n.sw-center-desc, .sw-center-detail { color: var(--sw-fg-2); }\n.sw-center [data-status] { font-size: var(--sw-text-xs); color: var(--sw-fg-muted); }\n.sw-center [data-status]::before {\n  content: \"\";\n  display: inline-block;\n  border-radius: 50%;\n  margin-right: 6px;\n  width: 6px;\n  height: 6px;\n  background: currentColor;\n  vertical-align: 2px;\n}\n.sw-center [data-status=\"ready\"] { color: var(--sw-ok); }\n.sw-center [data-status=\"failed\"], .sw-center [data-status=\"blocked\"] { color: var(--sw-warn); }\n.sw-center-action, .sw-center-back {\n  font: inherit;\n  background: transparent;\n  color: var(--sw-accent);\n  border: 0;\n  padding: 3px 0;\n}\n.sw-center-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; }\n.sw-center .sw-center-action {\n  background: var(--sw-accent-soft);\n  border-radius: var(--sw-radius-sm);\n  font-weight: 500;\n  padding: 7px 12px;\n}\n.sw-center .sw-center-action:disabled { opacity: .65; cursor: wait; }\n.sw-center :is(button, input):focus-visible, .sw-center-open:focus-visible {\n  outline: 2px solid var(--sw-accent);\n  outline-offset: 2px;\n}\n.sw-center p { margin: 6px 0; }\n.sw-center button:disabled { opacity: .58; cursor: not-allowed; }\n.sw-center-toolbar { min-height: 34px; }\n.sw-center-summary { margin: 4px 0 8px; color: var(--sw-fg-muted); font-size: var(--sw-text-xs); }\n.sw-center-name { display: flex; gap: 9px; flex-wrap: wrap; align-items: center; }\n.sw-center-tiny {\n  font-size: var(--sw-text-xs);\n  color: var(--sw-fg-2);\n  background: var(--sw-fill);\n  padding: 1px 6px;\n  border-radius: var(--sw-radius-sm);\n}\n.sw-center-link { color: var(--sw-accent); }\n.sw-center .sw-center-primary {\n  background: light-dark(#2563ce, #99bcff);\n  color: light-dark(white, #132449);\n  padding-inline: 13px;\n}\n.sw-center .sw-center-action:hover:not(:disabled) { filter: brightness(.94); }\n.sw-center :is(.sw-center-back, summary):hover { text-decoration: underline; }\n.sw-center :is(summary, select, input[type=checkbox]) { cursor: pointer; }\n.sw-center :is(summary, select, textarea):focus-visible { outline: 2px solid var(--sw-accent); outline-offset: 2px; }\n.sw-center p.sw-center-warning, .sw-center .sw-center-warning, .sw-center p.sw-center-success {\n  border-radius: var(--sw-radius-sm);\n  padding: 9px 12px;\n  font-size: var(--sw-text-sm);\n  line-height: 1.6;\n}\n.sw-center-warning { color: var(--sw-warn); background: var(--sw-warn-soft); }\n.sw-center-success { color: var(--sw-ok); background: var(--sw-ok-soft); }\n.sw-center .sw-module-remove { color: var(--sw-danger); }\n.sw-center .sw-module-danger { background: var(--sw-danger-soft); color: var(--sw-danger); }\n.sw-module-controls, .sw-module-confirm {\n  padding-top: 12px;\n  margin-top: 5px;\n  border-top: 1px solid var(--sw-card-border);\n}\n.sw-module-confirm { display: grid; gap: 6px; grid-template-columns: minmax(0, 1fr); }\n.sw-module-confirm strong { color: var(--sw-fg); }\n.sw-module-trust { display: flex; align-items: center; gap: 7px; margin: 5px 0; }\n.sw-module-trust input { flex-shrink: 0; width: 16px; height: 16px; accent-color: var(--sw-accent); }\n.sw-module-facts {\n  margin: 6px 0;\n  font-size: var(--sw-text-xs);\n  display: grid;\n  grid-template-columns: max-content minmax(0, 1fr);\n  gap: 4px 15px;\n}\n.sw-module-facts dt { color: var(--sw-fg-muted); }\n.sw-module-facts dd { margin: 0; }\n.sw-center code.sw-module-hash { color: var(--sw-fg-2); user-select: all; word-break: break-all; }\n.sw-center-empty {\n  display: grid;\n  justify-items: center;\n  gap: 10px;\n  margin: clamp(36px, 12vh, 110px) auto 20px;\n  max-width: 320px;\n  text-align: center;\n}\n.sw-center-empty p { margin: 0 0 8px; line-height: 1.8; }\n.sw-center-empty p:first-of-type { color: var(--sw-fg-2); }\n.sw-center-empty .sw-center-meta { margin-top: 10px; }\n.sw-center-symbol {\n  color: var(--sw-accent);\n  background: var(--sw-accent-soft);\n  border-radius: 16px;\n  display: grid;\n  place-items: center;\n  width: 54px;\n  height: 54px;\n  margin-bottom: 6px;\n}\n.sw-module-inbox { margin: 14px 0 18px; font-size: var(--sw-text-xs); color: var(--sw-fg-2); }\n.sw-module-inbox strong { color: var(--sw-fg); }\n.sw-module-inbox code {\n  display: block;\n  user-select: all;\n  background: var(--sw-bg-subtle);\n  padding: 8px 11px;\n  border-radius: var(--sw-radius-sm);\n  overflow-wrap: anywhere;\n}\n.sw-module-skill { color: var(--sw-fg-2); }\n.sw-module-skill pre {\n  max-height: 210px;\n  overflow: auto;\n  font: inherit;\n  white-space: pre-wrap;\n  overflow-wrap: anywhere;\n  padding: 10px;\n  background: var(--sw-bg-code);\n  border-radius: var(--sw-radius-sm);\n}\n.sw-module-drop {\n  display: flex;\n  flex-direction: column;\n  align-items: center;\n  gap: 6px;\n  width: 100%;\n  box-sizing: border-box;\n  padding: 22px 12px;\n  margin: 14px 0 22px;\n  color: var(--sw-accent);\n  background: color-mix(in srgb, var(--sw-accent) 4%, transparent);\n  border: 1px dashed var(--sw-accent-border);\n  border-radius: var(--sw-radius-md);\n  font: inherit;\n}\n.sw-module-drop:hover, .sw-module-drop[data-over=true] { background: var(--sw-accent-soft); border-color: var(--sw-accent); }\n.sw-module-drop > * { pointer-events: none; }\n.sw-module-form { display: grid; gap: 15px; margin-top: 16px; grid-template-columns: minmax(0, 1fr); }\n.sw-module-form label, .sw-center-output { display: grid; gap: 5px; grid-template-columns: minmax(0, 1fr); }\n.sw-module-form label > span { color: var(--sw-fg); font-weight: 500; }\n.sw-module-form :is(input, select, textarea) {\n  box-sizing: border-box;\n  width: 100%;\n  min-width: 0;\n  background: var(--sw-field);\n  color: var(--sw-fg);\n  border: 1px solid var(--sw-card-border);\n  font: inherit;\n  border-radius: var(--sw-radius-sm);\n  padding: 8px 10px;\n}\n.sw-module-form select option { background: var(--sw-bg-card); color: var(--sw-fg); }\n.sw-module-form textarea { resize: vertical; }\n.sw-center-output textarea { font-family: var(--sw-font-mono); }\n.sw-center-install .sw-center-card { gap: 10px; }\n.sw-center-item { position: relative; }\n.sw-center-item .sw-center-card > :first-child { padding-inline-end: 46px; }\n.sw-module-switch {\n  appearance: none;\n  position: absolute;\n  inset-inline-end: 14px;\n  top: 15px;\n  border: none;\n  padding: 0;\n  width: 34px;\n  height: 20px;\n  background: color-mix(in srgb, var(--sw-fg-muted) 60%, transparent);\n  border-radius: 99px;\n}\n.sw-module-switch::after {\n  content: \"\";\n  position: absolute;\n  left: 3px;\n  top: 3px;\n  width: 14px;\n  height: 14px;\n  border-radius: 50%;\n  background: #fff;\n  box-shadow: 0 1px 3px #0002;\n}\n.sw-module-switch[aria-checked=\"true\"] { background: light-dark(#2563ce, #5489dc); }\n.sw-module-switch[aria-checked=\"true\"]::after { transform: translateX(14px); }\n@media (prefers-reduced-motion: no-preference) {\n  .sw-module-switch::after { transition: transform 120ms ease-out; }\n}\n" } } }) });
//# sourceMappingURL=client.js.map
