const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const SmartGrader = require("../src/grader.js");

const DATA_DIR = path.join(__dirname, "..", "src", "data");
const MODULE_FILES = [
  "unit1.json",
  "unit2.json",
  "review1.json",
  "unit3.json",
  "unit4.json",
  "review2.json",
  "unit5.json"
];

function loadAllModules() {
  return MODULE_FILES.map((file) => {
    const raw = fs.readFileSync(path.join(DATA_DIR, file), "utf8");
    return JSON.parse(raw);
  });
}

test("All 7 JSON module files parse cleanly and match required hierarchy", () => {
  const modules = loadAllModules();
  assert.equal(modules.length, 7);
  assert.deepEqual(
    modules.map((m) => m.id),
    ["unit1", "unit2", "review1", "unit3", "unit4", "review2", "unit5"]
  );
});

test("All section, exercise, and question IDs are globally unique and complete", () => {
  const modules = loadAllModules();
  const seenSections = new Set();
  const seenExercises = new Set();
  const seenQuestions = new Set();
  let gradableCount = 0;
  let openCount = 0;

  for (const mod of modules) {
    assert.ok(mod.sections && mod.sections.length > 0, `${mod.id} has sections`);
    for (const sec of mod.sections) {
      assert.ok(!seenSections.has(sec.id), `Duplicate section ID: ${sec.id}`);
      seenSections.add(sec.id);

      if (sec.layout === "reading-split") {
        assert.ok(sec.passage && sec.passage.blocks.length > 0, `${sec.id} has reading passage`);
      }

      for (const ex of sec.exercises) {
        assert.ok(!seenExercises.has(ex.id), `Duplicate exercise ID: ${ex.id}`);
        seenExercises.add(ex.id);

        if (ex.gradable === false || ex.type === "writing") {
          openCount++;
          assert.ok(ex.modelAnswer && ex.modelAnswer.text, `${ex.id} has modelAnswer`);
          continue;
        }

        assert.ok(Array.isArray(ex.questions) && ex.questions.length > 0, `${ex.id} has questions`);

        // Validate inline-cloze placeholders match question IDs 1-to-1
        if (ex.type === "inline-cloze") {
          const joined = ex.paragraphs.map((p) => p.template).join(" ");
          const matches = [...joined.matchAll(/\{\{([^}]+)\}\}/g)].map((m) => m[1]);
          const qIds = ex.questions.map((q) => q.id);
          assert.deepEqual(matches, qIds, `Inline-cloze placeholders mismatch in ${ex.id}`);
        }

        for (const q of ex.questions) {
          assert.ok(!seenQuestions.has(q.id), `Duplicate question ID: ${q.id}`);
          seenQuestions.add(q.id);
          gradableCount++;

          assert.ok(
            Array.isArray(q.acceptedAnswers) && q.acceptedAnswers.length > 0,
            `Missing acceptedAnswers in ${q.id}`
          );
          assert.ok(q.displayAnswer, `Missing displayAnswer in ${q.id}`);
          assert.ok(q.hintVi, `Missing hintVi in ${q.id}`);
          assert.ok(q.explanationVi, `Missing explanationVi in ${q.id}`);
        }
      }
    }
  }

  console.log(`Verified ${seenSections.size} sections, ${seenExercises.size} exercises, ${gradableCount} gradable questions, ${openCount} self-practice/writing tasks.`);
  assert.ok(gradableCount >= 240, `Expected >= 240 gradable questions, got ${gradableCount}`);
});

test("Word-order tokens can assemble primary accepted answer accurately", () => {
  const modules = loadAllModules();
  for (const mod of modules) {
    for (const sec of mod.sections) {
      for (const ex of sec.exercises) {
        if (ex.type === "ordering" && ex.variant === "words") {
          for (const q of ex.questions) {
            // Check that tokens match words of primary accepted answer
            const primary = q.acceptedAnswers[0];
            // Simulate assembling from tokens
            const remaining = [...q.tokens];
            let target = primary;
            if (q.endPunctuation && target.endsWith(q.endPunctuation)) {
              target = target.slice(0, -q.endPunctuation.length);
            }
            // Sort tokens longest-first to greedily consume from target or check token bag
            const normTarget = SmartGrader.normalizeText(primary);
            // Build sentence by matching token order in primary
            const orderedTokens = [];
            let cursor = target.trim();
            while (cursor.length > 0) {
              const idx = remaining.findIndex((tok) => {
                if (tok === ",") return cursor.startsWith(",");
                if (tok === "?") return cursor.startsWith("?");
                return cursor.toLowerCase().startsWith(tok.toLowerCase());
              });
              assert.notEqual(
                idx,
                -1,
                `Cannot assemble "${primary}" from tokens ${JSON.stringify(q.tokens)} in ${q.id} (stuck at "${cursor}")`
              );
              const chosen = remaining.splice(idx, 1)[0];
              orderedTokens.push(chosen);
              cursor = cursor.slice(chosen.length).trim();
            }
            assert.equal(
              remaining.length,
              0,
              `Leftover unused tokens ${JSON.stringify(remaining)} in ${q.id}`
            );

            // Reconstruct sentence the exact same way UI does
            let built = orderedTokens.join(" ").replace(/\s+([,?!.])/g, "$1");
            if (q.endPunctuation && !/[.?!]$/.test(built)) {
              built += q.endPunctuation;
            }
            const res = SmartGrader.checkAnswer(built, q.acceptedAnswers, q.graderOptions);
            assert.equal(res.isCorrect, true, `Built sentence "${built}" failed grader in ${q.id} (expected ${normTarget})`);
          }
        }
      }
    }
  }
});

test("SmartGrader passes all acceptedAnswers & edge cases across entire bank", () => {
  const modules = loadAllModules();
  for (const mod of modules) {
    for (const sec of mod.sections) {
      for (const ex of sec.exercises) {
        if (ex.gradable === false || ex.type === "writing") continue;
        for (const q of ex.questions) {
          const opts = q.graderOptions || {};
          const mode = opts.mode || "standard";

          // Empty check
          const emptyRes = SmartGrader.checkAnswer("", q.acceptedAnswers, opts);
          assert.equal(emptyRes.isCorrect, false, `Empty input should be false for ${q.id}`);
          assert.equal(emptyRes.isEmpty, true, `Empty input should flag isEmpty for ${q.id}`);

          if (mode === "tf-correct") {
            if (opts.expectedTrue) {
              assert.equal(
                SmartGrader.checkAnswer({ isTrue: true, correction: "" }, q.acceptedAnswers, opts).isCorrect,
                true
              );
              assert.equal(
                SmartGrader.checkAnswer({ isTrue: false, correction: "abc" }, q.acceptedAnswers, opts).isCorrect,
                false
              );
            } else {
              for (const ans of q.acceptedAnswers) {
                assert.equal(
                  SmartGrader.checkAnswer({ isTrue: false, correction: "  " + ans + "  " }, q.acceptedAnswers, opts).isCorrect,
                  true,
                  `Failed tf-correct variant "${ans}" in ${q.id}`
                );
              }
              assert.equal(
                SmartGrader.checkAnswer({ isTrue: true, correction: "" }, q.acceptedAnswers, opts).isCorrect,
                false
              );
            }
          } else if (mode === "unordered-set") {
            // Reversed order must pass!
            const reversed = [...q.acceptedAnswers].reverse();
            assert.equal(
              SmartGrader.checkAnswer(reversed, q.acceptedAnswers, opts).isCorrect,
              true,
              `Reversed array failed unordered-set in ${q.id}`
            );
            assert.equal(
              SmartGrader.checkAnswer(reversed.join(" , "), q.acceptedAnswers, opts).isCorrect,
              true,
              `Comma-joined reversed string failed unordered-set in ${q.id}`
            );
          } else if (mode === "subset-pick") {
            const pick = q.acceptedAnswers.slice(0, opts.requiredCount || 3);
            assert.equal(
              SmartGrader.checkAnswer(pick.join(", "), q.acceptedAnswers, opts).isCorrect,
              true,
              `Subset pick failed in ${q.id}`
            );
          } else if (mode === "ordered-list") {
            assert.equal(
              SmartGrader.checkAnswer([...q.acceptedAnswers], q.acceptedAnswers, opts).isCorrect,
              true,
              `Ordered list failed in ${q.id}`
            );
            assert.equal(
              SmartGrader.checkAnswer([...q.acceptedAnswers].reverse(), q.acceptedAnswers, opts).isCorrect,
              false,
              `Reversed ordered list should fail in ${q.id}`
            );
          } else {
            // Standard mode: test every variant with curly apostrophes, extra spaces, mixed case
            for (const ans of q.acceptedAnswers) {
              const messy = "   " + ans.replace(/'/g, "’").toUpperCase() + "   ";
              const res = SmartGrader.checkAnswer(messy, q.acceptedAnswers, opts);
              assert.equal(
                res.isCorrect,
                true,
                `Variant "${messy}" failed in ${q.id}`
              );
            }
            const wrong = SmartGrader.checkAnswer("__definitely_wrong_answer__", q.acceptedAnswers, opts);
            assert.equal(wrong.isCorrect, false);
          }
        }
      }
    }
  }
});

test("Apostrophe exercise strictly rejects missing apostrophes", () => {
  const resMissing = SmartGrader.checkAnswer(
    "Its really hard to understand everything.",
    ["It's really hard to understand everything."]
  );
  assert.equal(resMissing.isCorrect, false);

  const resCurly = SmartGrader.checkAnswer(
    "It’s really hard to understand everything",
    ["It's really hard to understand everything."]
  );
  assert.equal(resCurly.isCorrect, true);
});

test("First conditional punctuation strictly checks comma placement", () => {
  const resNoComma = SmartGrader.checkAnswer(
    "If it's messy I'll be angry.",
    ["If it's messy, I'll be angry."]
  );
  assert.equal(resNoComma.isCorrect, false);

  const resWithComma = SmartGrader.checkAnswer(
    "If it's messy, I'll be angry.",
    ["If it's messy, I'll be angry."]
  );
  assert.equal(resWithComma.isCorrect, true);
});
