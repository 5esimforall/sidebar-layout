import {readFileSync, readdirSync} from "node:fs";

const root = new URL("../", import.meta.url);
const read = path => JSON.parse(readFileSync(new URL(path, root), "utf8"));
const scripts = new URL("module/scripts/", root);
const keys = new Set();
for (const file of readdirSync(scripts).filter(file => file.endsWith(".mjs"))) {
  const source = readFileSync(new URL(file, scripts), "utf8");
  for (const [key] of source.matchAll(/\bSIDEBARLAYOUT\.[A-Za-z0-9_.]+/g)) keys.add(key);
}

const en = read("module/lang/en.json");
const cn = read("module/lang/cn.json");
const issues = {
  "Missing en": [...keys].filter(key => !Object.hasOwn(en, key)),
  "Missing cn": [...keys].filter(key => !Object.hasOwn(cn, key)),
  enOnly: Object.keys(en).filter(key => !Object.hasOwn(cn, key)),
  cnOnly: Object.keys(cn).filter(key => !Object.hasOwn(en, key))
};
for (const [kind, list] of Object.entries(issues)) {
  if (!list.length) continue;
  console.error(`${kind} keys: ${list.join(", ")}`);
  process.exitCode = 1;
}
if (!process.exitCode) {
  console.log(`Localization OK: ${keys.size} used keys, ${Object.keys(en).length} en / ${Object.keys(cn).length} cn entries`);
}
