// src/platform/feature.ts
var MAX_PACKAGE_BYTES = 1024 * 1024;
var MAX_NATIVE_BYTES = 8 * MAX_PACKAGE_BYTES;
var FEATURE_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

// src/entry.ts
var name = "lingshu-entry";
function apply(ctx, row) {
  if (!row || ![row.owner, row.slot].every((key2) => typeof key2 === "string" && FEATURE_ID.test(key2))) {
    throw new Error("Invalid Lingshu entry point");
  }
  const key = "lingshu.entry." + row.owner + "." + row.slot;
  ctx.inject([key], async (child) => {
    const plugin = child.get(key);
    await child.plugin(plugin, row.options ?? {});
  });
}
export {
  apply,
  name
};
//# sourceMappingURL=entry.js.map
