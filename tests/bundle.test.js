const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const INDEX_PATH = path.join(__dirname, "..", "index.html");

test("Standalone index.html exists, has valid JSON #exam-data, and valid JS syntax", () => {
  assert.ok(fs.existsSync(INDEX_PATH), "index.html must exist");
  const html = fs.readFileSync(INDEX_PATH, "utf8");

  // Ensure no placeholder truncation comments exist anywhere
  assert.equal(/thêm các câu còn lại/i.test(html), false, "Must not contain placeholder comments");

  // Extract #exam-data JSON block and parse it
  const jsonMatch = html.match(/<script type="application\/json" id="exam-data">([\s\S]*?)<\/script>/);
  assert.ok(jsonMatch, "Must contain <script type='application/json' id='exam-data'>");
  const parsed = JSON.parse(jsonMatch[1]);
  assert.equal(parsed.length, 7, "Must contain all 7 modules");

  // Extract executable <script> blocks and syntax-check them with Node VM
  const scriptMatches = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scriptMatches.length, 2, "Must contain SmartGrader and App script blocks");
  for (const [idx, m] of scriptMatches.entries()) {
    assert.doesNotThrow(
      () => new vm.Script(m[1], { filename: `inline-script-${idx}.js` }),
      `SyntaxError in inline script #${idx}`
    );
  }
});
