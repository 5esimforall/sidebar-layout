import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const read = path => readFileSync(new URL(`../module/${path}`, import.meta.url), "utf8");
const css = read("styles/sidebar-layout.css");
const editorMarker = "/* --- Redesigned Layout Editor Window";
const [liveSidebarCss, editorTail] = css.split(editorMarker);
const editorCss = editorMarker + editorTail;
const strip = text => text.replace(/\/\*[\s\S]*?\*\//g, "");
const editorRules = strip(editorCss);

test("editor window consumes the synced Bifrost theme", () => {
  assert.deepEqual(JSON.parse(read("module.json")).styles, ["styles/shared/theme.css", "styles/sidebar-layout.css"]);
  assert.match(read("styles/shared/theme.css"), /^\/\* Generated from bifrost\/src\/theme\.css\. /);
  assert.match(read("scripts/editor.mjs"), /classes: \["sidebar-layout-app", "bifrost-theme"\]/);
});

test("only the editor window reads shared tokens", () => {
  assert.ok(editorTail, "editor section marker present");
  assert.doesNotMatch(strip(liveSidebarCss), /--bf-|#sidebar-layout-editor/, "live sidebar rules stay on Foundry's palette");
  assert.doesNotMatch(editorRules, /#(?!sidebar-layout-editor\b)[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|(?<![\w-])(?:white|black)(?![\w-])/i, "no literal colors");
  assert.doesNotMatch(editorRules, /--bf-[\w-]+\s*:/, "tokens are defined only by the shared theme");
  assert.doesNotMatch(editorRules, /--sl-/, "no local palette variables");
  assert.doesNotMatch(editorRules, /--color-(?!scheme)/, "no direct Foundry palette variables");
  assert.doesNotMatch(editorRules, /theme-(?:dark|light)|prefers-color-scheme/, "no per-theme rules");
  assert.doesNotMatch(editorRules, /\.window-content[^{]*\{[^}]*background/, "the shared theme paints the window surface");
  for (const status of ["info", "success", "danger"]) {
    assert.ok(editorRules.includes(`color-mix(in srgb, var(--bf-${status}) 12%, transparent)`), `${status} fill`);
    assert.ok(editorRules.includes(`color-mix(in srgb, var(--bf-${status}) 45%, transparent)`), `${status} border`);
  }
});

test("element resets leave component colors to their own classes", () => {
  assert.match(editorRules, /#sidebar-layout-editor \.sl-editor :where\(button\) \{[^}]*background: var\(--bf-field\);/);
  assert.doesNotMatch(editorRules, /\.sl-editor button(?!:disabled)/, "element selectors would outrank component classes");
});

test("controls expose keyboard focus and pressed or expanded state", () => {
  assert.match(editorCss, /#sidebar-layout-editor :is\(button, a, input, select, textarea, summary\):focus-visible \{\s*outline: 2px solid var\(--bf-focus\);/);
  assert.match(editorCss, /#sidebar-layout-editor \.sl-preview-btn:focus-visible \{\s*outline-offset: -2px;/, "rail buttons use an inset ring");
  assert.match(editorCss, /\.sl-preview-btn\[aria-pressed="true"\] \{[^}]*background: var\(--bf-selected\);/);
  assert.match(editorCss, /\.sl-slot:has\(> \.sl-slot-header > \.sl-checkbox:checked\) \{[^}]*background: var\(--bf-selected\);/);
  assert.match(editorCss, /\.sl-group-avatar\[aria-expanded="true"\]/);
  assert.match(editorCss, /\.sl-add-member-toggle\[aria-expanded="true"\]/);
  assert.doesNotMatch(editorCss, /is-active|is-selected|is-open|outline: none;\s*border-color/);
  assert.doesNotMatch(read("scripts/editor.mjs"), /is-active|is-selected|is-open/);
});

test("type scale stays on the shared steps", () => {
  const sizes = new Set([...editorRules.matchAll(/font-size: ([^;]+);/g)].map(match => match[1]));
  assert.deepEqual([...sizes].sort(), ["11px", "12px", "13px", "14px"]);
});
