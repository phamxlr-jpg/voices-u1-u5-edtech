/**
 * Voices U1–U5 Study & Exam Lab — Main Application Controller
 * Mobile-First Minimalist UI, Fixed Corner Utility Menu (Zero Overlap), Pure Vanilla JS
 */
(function () {
  "use strict";

  const STORAGE_KEY = "VOICES_U1_U5_STATE_V1";
  const SmartGrader = window.SmartGrader;

  // ---------------------------------------------------------------------------
  // 1. Load & Index Curriculum Data from <script type="application/json" id="exam-data">
  // ---------------------------------------------------------------------------
  function loadCurriculum() {
    const el = document.getElementById("exam-data");
    if (!el) throw new Error("Missing #exam-data JSON script element.");
    return JSON.parse(el.textContent);
  }

  const MODULES = loadCurriculum();
  const QUESTION_INDEX = new Map();
  const EXERCISE_INDEX = new Map();

  (function buildIndices() {
    for (const mod of MODULES) {
      for (const sec of mod.sections) {
        for (const ex of sec.exercises) {
          EXERCISE_INDEX.set(ex.id, { ex, sec, mod });
          if (ex.gradable === false || ex.type === "writing") continue;
          for (const q of ex.questions) {
            QUESTION_INDEX.set(q.id, {
              q,
              ex,
              sec,
              mod,
              requiresAudio: Boolean(q.requiresAudio || ex.requiresAudio || sec.requiresAudio)
            });
          }
        }
      }
    }
  })();

  // ---------------------------------------------------------------------------
  // 2. Application State & LocalStorage Persistence
  // ---------------------------------------------------------------------------
  function createDefaultState() {
    return {
      mode: "practice", // "practice" | "exam" | "mistakes"
      activeModuleId: MODULES[0].id,
      activeSectionId: MODULES[0].sections[0].id,
      hideAudio: false,
      enableTts: true,
      focusMode: false,
      readingFontScale: 1.0,
      practiceAnswers: {},
      practiceChecked: {},
      practiceHints: {},
      practiceRevealed: {},
      masteredQuestions: {},
      writingDrafts: {},
      writingChecks: {},
      modelShown: {},
      mistakes: {},
      mistakeFilterModule: "all",
      mistakePracticeAnswers: {},
      mistakeChecked: {},
      examConfig: {
        scope: "all",
        excludeAudio: true,
        count: 30,
        minutes: 30
      },
      activeExam: null,
      examHistory: []
    };
  }

  function loadState() {
    const base = createDefaultState();
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return base;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return base;
      return {
        ...base,
        ...parsed,
        examConfig: { ...base.examConfig, ...(parsed.examConfig || {}) }
      };
    } catch (_e) {
      return base;
    }
  }

  let state = loadState();

  const ui = {
    sidebarOpen: false,
    cornerMenuOpen: false,
    passageDrawerOpen: false,
    backupModalOpen: false,
    examNavMobileOpen: false,
    matchingArmedQId: null,
    examTimerId: null,
    examContextOpen: {}
  };

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_e) {
      // Ignore storage quota errors
    }
  }

  function getVisibleSections(mod) {
    if (!state.hideAudio) return mod.sections;
    return mod.sections.filter((s) => !s.requiresAudio);
  }

  function getVisibleExercises(sec) {
    if (!state.hideAudio) return sec.exercises;
    return sec.exercises.filter((ex) => !ex.requiresAudio);
  }

  function ensureValidNavigation() {
    const mod = MODULES.find((m) => m.id === state.activeModuleId) || MODULES[0];
    state.activeModuleId = mod.id;
    let visibleSections = getVisibleSections(mod);
    if (visibleSections.length === 0) visibleSections = mod.sections;
    const sec = visibleSections.find((s) => s.id === state.activeSectionId) || visibleSections[0];
    state.activeSectionId = sec.id;
  }

  function getActiveModuleAndSection() {
    ensureValidNavigation();
    const mod = MODULES.find((m) => m.id === state.activeModuleId) || MODULES[0];
    const secs = getVisibleSections(mod);
    const sec = secs.find((s) => s.id === state.activeSectionId) || secs[0] || mod.sections[0];
    return { mod, sec };
  }

  // ---------------------------------------------------------------------------
  // 3. Utilities & Web Speech API (TTS)
  // ---------------------------------------------------------------------------
  function esc(str) {
    if (str === null || str === undefined) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function deterministicShuffle(arr, seedStr) {
    const copy = arr.map((item, idx) => ({ item, idx }));
    let hash = 2166136261;
    for (let i = 0; i < seedStr.length; i++) {
      hash ^= seedStr.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    for (let i = copy.length - 1; i > 0; i--) {
      hash ^= i + 97;
      hash = Math.imul(hash, 16777619);
      const j = Math.abs(hash) % (i + 1);
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    if (copy.length > 2 && copy.every((x, i) => x.idx === i)) {
      const first = copy[0];
      copy[0] = copy[1];
      copy[1] = first;
    }
    return copy;
  }

  function countWords(text) {
    if (!text) return 0;
    const trimmed = String(text).trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }

  function formatSeconds(sec) {
    const safe = Math.max(0, Math.floor(Number(sec) || 0));
    const m = Math.floor(safe / 60);
    const s = safe % 60;
    return String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0");
  }

  function stopSpeech() {
    try {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    } catch (_e) {
      // Ignore safely
    }
  }

  function speakEnglish(text) {
    if (!state.enableTts) return;
    if (!text || typeof window === "undefined" || !("speechSynthesis" in window)) {
      alert("Trình duyệt hiện tại không hỗ trợ Web Speech API (TTS).");
      return;
    }
    try {
      const synth = window.speechSynthesis;
      if (synth.speaking) synth.cancel();
      const utter = new SpeechSynthesisUtterance(String(text));
      utter.lang = "en-GB";
      utter.rate = 0.94;
      const voices = synth.getVoices ? synth.getVoices() : [];
      const enVoice =
        voices.find((v) => v.lang && v.lang.toLowerCase().startsWith("en-gb")) ||
        voices.find((v) => v.lang && v.lang.toLowerCase().startsWith("en"));
      if (enVoice) utter.voice = enVoice;
      synth.speak(utter);
    } catch (_e) {
      // Ignore TTS runtime errors safely
    }
  }

  function renderTtsButton(text, label) {
    if (!state.enableTts || !text) return "";
    return `<button type="button" class="tts-btn" data-action="tts" data-tts="${esc(text)}" title="Nghe đọc mẫu (TTS)">🔊${label ? " " + esc(label) : ""}</button>`;
  }

  // ---------------------------------------------------------------------------
  // 4. Progress Helpers
  // ---------------------------------------------------------------------------
  function calcProgressForQuestions(qIds) {
    const total = qIds.length;
    if (total === 0) return { done: 0, total: 0, pct: 0 };
    let done = 0;
    for (const id of qIds) {
      if (state.masteredQuestions[id]) done++;
    }
    return { done, total, pct: Math.round((done / total) * 100) };
  }

  function getSectionGradableIds(sec) {
    const ids = [];
    for (const ex of getVisibleExercises(sec)) {
      if (ex.gradable === false || ex.type === "writing") continue;
      for (const q of ex.questions) ids.push(q.id);
    }
    return ids;
  }

  function getModuleGradableIds(mod) {
    const ids = [];
    for (const sec of getVisibleSections(mod)) {
      ids.push(...getSectionGradableIds(sec));
    }
    return ids;
  }

  function getAllVisibleGradableIds() {
    const ids = [];
    for (const mod of MODULES) ids.push(...getModuleGradableIds(mod));
    return ids;
  }

  // ---------------------------------------------------------------------------
  // 5. Evaluation Bridge
  // ---------------------------------------------------------------------------
  function assembleWordOrderSentence(q, pickedIndices) {
    if (!Array.isArray(pickedIndices) || pickedIndices.length === 0) return "";
    const words = pickedIndices.map((idx) => q.tokens[idx]).filter((w) => w !== undefined);
    if (words.length === 0) return "";
    let sentence = words.join(" ").replace(/\s+([,?!.])/g, "$1");
    if (q.endPunctuation && !/[.?!]$/.test(sentence)) sentence += q.endPunctuation;
    return sentence;
  }

  function evaluateQuestion(q, rawAnswer, ex) {
    let inputForGrader = rawAnswer;
    if (ex && ex.type === "ordering" && ex.variant === "words") {
      inputForGrader = assembleWordOrderSentence(q, rawAnswer);
    }
    if (q.pairInputs) {
      const pair = Array.isArray(rawAnswer) ? rawAnswer : ["", ""];
      if (!String(pair[0] || "").trim() && !String(pair[1] || "").trim()) {
        return {
          isCorrect: false,
          isEmpty: true,
          normalizedUser: "",
          primaryAnswer: q.displayAnswer || q.acceptedAnswers.join(", ")
        };
      }
      inputForGrader = pair;
    }
    return SmartGrader.checkAnswer(inputForGrader, q.acceptedAnswers, {
      ...(q.graderOptions || {}),
      displayAnswer: q.displayAnswer
    });
  }

  function isAnswerNonEmpty(q, rawAnswer, ex) {
    return !evaluateQuestion(q, rawAnswer, ex).isEmpty;
  }

  function recordQuestionOutcome(qId, evalResult) {
    if (evalResult.isCorrect) {
      state.masteredQuestions[qId] = true;
    } else if (!evalResult.isEmpty) {
      const prev = state.mistakes[qId] || { count: 0 };
      state.mistakes[qId] = {
        lastWrongAnswer: evalResult.normalizedUser || "(Chưa đúng)",
        count: (prev.count || 0) + 1,
        updatedAt: new Date().toISOString()
      };
    }
  }

  // ---------------------------------------------------------------------------
  // 6. Shared UI Renderers
  // ---------------------------------------------------------------------------
  function renderContextTable(tbl) {
    if (!tbl) return "";
    const ths = tbl.headers.map((h) => `<th>${esc(h)}</th>`).join("");
    const trs = tbl.rows
      .map(
        (row) =>
          `<tr>${row
            .map((cell) => {
              const str = String(cell);
              return str.includes("✓")
                ? `<td><span class="tick-mark">${esc(str)}</span></td>`
                : `<td>${esc(str)}</td>`;
            })
            .join("")}</tr>`
      )
      .join("");
    return `
      <div class="context-table-wrap">
        <table class="context-table">
          ${tbl.caption ? `<caption>${esc(tbl.caption)}</caption>` : ""}
          <thead><tr>${ths}</tr></thead>
          <tbody>${trs}</tbody>
        </table>
      </div>
    `;
  }

  function renderContextBox(box) {
    if (!box) return "";
    return `
      <div class="context-box">
        ${box.title ? `<div class="context-box-title">${esc(box.title)}</div>` : ""}
        ${(box.lines || []).map((line) => `<p>${esc(line)}</p>`).join("")}
      </div>
    `;
  }

  function renderWordBank(bank) {
    if (!bank || bank.length === 0) return "";
    return `
      <div class="word-bank" aria-label="Word bank">
        <span class="word-bank-label">Từ gợi ý (Word Bank):</span>
        ${bank.map((w) => `<span class="word-bank-chip">${esc(w)}</span>`).join("")}
      </div>
    `;
  }

  function renderPassageContent(passage) {
    if (!passage) return "";
    return `
      <div class="passage-toolbar">
        <div>
          <h3 class="passage-title">📖 ${esc(passage.title)}</h3>
          ${passage.meta ? `<small class="passage-meta">${esc(passage.meta)}</small>` : ""}
        </div>
        <div>${renderTtsButton(passage.ttsText, "Nghe bài")}</div>
      </div>
      <div class="passage-body" style="--reading-size: ${state.readingFontScale.toFixed(2)}rem;">
        ${passage.intro ? `<div class="passage-intro">${esc(passage.intro)}</div>` : ""}
        ${(passage.blocks || [])
          .map(
            (b) => `
          <article class="passage-block">
            <div class="passage-block-header">
              <span class="passage-author">${esc(b.author || "")}</span>
              ${b.meta ? `<span class="passage-meta">${esc(b.meta)}</span>` : ""}
            </div>
            <p class="passage-text">${esc(b.text)}</p>
          </article>
        `
          )
          .join("")}
      </div>
    `;
  }

  function renderQuestionFeedback(q, ex, rawAnswer, isChecked, isRevealed, showHint) {
    let html = "";
    if (showHint && q.hintVi) {
      html += `<div class="q-hint-box">💡 <strong>Gợi ý:</strong> ${esc(q.hintVi)}</div>`;
    }
    if (!isChecked && !isRevealed) return html;

    if (isRevealed && !isChecked) {
      html += `
        <div class="q-feedback ok">
          <div>✓ <strong>Đáp án:</strong> <span class="diff-right">${esc(q.displayAnswer)}</span></div>
          ${q.explanationVi ? `<div class="explain-vi">📌 ${esc(q.explanationVi)}</div>` : ""}
        </div>
      `;
      return html;
    }

    const res = evaluateQuestion(q, rawAnswer, ex);
    if (res.isCorrect) {
      html += `
        <div class="q-feedback ok">
          <div>✓ <strong>Chính xác!</strong> <span class="diff-right">${esc(q.displayAnswer)}</span></div>
          ${q.explanationVi ? `<div class="explain-vi">📌 ${esc(q.explanationVi)}</div>` : ""}
        </div>
      `;
    } else {
      const userText = res.isEmpty ? "(Chưa trả lời)" : res.normalizedUser;
      html += `
        <div class="q-feedback err">
          <div>
            ✗ <span class="diff-wrong">${esc(userText)}</span>
            → <span class="diff-right">${esc(q.displayAnswer)}</span>
          </div>
          ${q.explanationVi ? `<div class="explain-vi">📌 ${esc(q.explanationVi)}</div>` : ""}
        </div>
      `;
    }
    return html;
  }

  // ---------------------------------------------------------------------------
  // 7. Renderers for All 8 Exercise Types
  // ---------------------------------------------------------------------------
  function renderExerciseCard(ex, sec) {
    if (ex.gradable === false || ex.type === "writing") {
      return renderWritingExerciseCard(ex);
    }

    const isChecked = Boolean(state.practiceChecked[ex.id]);
    const isRevealed = Boolean(state.practiceRevealed[ex.id]);
    const showHint = Boolean(state.practiceHints[ex.id]);

    let bodyHtml = "";
    bodyHtml += renderContextTable(ex.contextTable);
    bodyHtml += renderContextBox(ex.contextBox);
    bodyHtml += renderWordBank(ex.wordBank);

    if (ex.type === "inline-cloze") {
      bodyHtml += renderInlineClozeBody(ex, isChecked, isRevealed, showHint);
    } else if (ex.type === "mcq") {
      bodyHtml += ex.questions
        .map((q) => renderMcqQuestion(q, ex, state.practiceAnswers[q.id], isChecked, isRevealed, showHint, "practice"))
        .join("");
    } else if (ex.type === "matching") {
      bodyHtml += renderMatchingBody(ex, isChecked, isRevealed, showHint);
    } else if (ex.type === "ordering") {
      bodyHtml += renderOrderingBody(ex, isChecked, isRevealed, showHint);
    } else if (ex.type === "classification") {
      bodyHtml += renderClassificationBody(ex, isChecked, isRevealed, showHint);
    } else {
      bodyHtml += ex.questions
        .map((q) => renderRewriteQuestion(q, ex, state.practiceAnswers[q.id], isChecked, isRevealed, showHint, "practice"))
        .join("");
    }

    const audioBadge = ex.requiresAudio || sec.requiresAudio
      ? `<span class="audio-pill">🎧 Audio</span>`
      : "";

    return `
      <section class="exercise-card" id="ex-${esc(ex.id)}">
        <div class="exercise-header">
          <div style="display:flex;align-items:flex-start;gap:0.5rem;flex:1;">
            <span class="exercise-num-badge">${esc(ex.number)}</span>
            <h3 class="exercise-title">${esc(ex.title)}</h3>
          </div>
          ${audioBadge}
        </div>
        ${ex.instructionVi ? `<p class="exercise-inst">${esc(ex.instructionVi)}</p>` : ""}
        ${bodyHtml}
        <div class="exercise-actions">
          <button type="button" class="btn btn-primary" data-action="ex-check" data-ex-id="${esc(ex.id)}">✓ Kiểm tra</button>
          <button type="button" class="btn" data-action="ex-hint" data-ex-id="${esc(ex.id)}">💡 ${showHint ? "Ẩn gợi ý" : "Gợi ý"}</button>
          <button type="button" class="btn" data-action="ex-reveal" data-ex-id="${esc(ex.id)}">👁️ ${isRevealed ? "Ẩn đáp án" : "Đáp án"}</button>
          <button type="button" class="btn btn-danger" data-action="ex-reset" data-ex-id="${esc(ex.id)}">↺ Làm lại</button>
        </div>
      </section>
    `;
  }

  function renderInlineClozeBody(ex, isChecked, isRevealed, showHint) {
    const qMap = new Map(ex.questions.map((q) => [q.id, q]));

    const linesHtml = ex.paragraphs
      .map((p) => {
        const rendered = esc(p.template).replace(/\{\{([^}]+)\}\}/g, (_m, qId) => {
          const q = qMap.get(qId);
          if (!q) return "";
          const val = state.practiceAnswers[q.id] ?? "";
          let statusClass = "";
          if (isChecked) {
            statusClass = evaluateQuestion(q, val, ex).isCorrect ? "is-correct" : "is-wrong";
          } else if (isRevealed) {
            statusClass = "is-correct";
          }
          const displayVal = isRevealed && !isChecked ? q.acceptedAnswers[0] : val;

          if (Array.isArray(q.inlineOptions)) {
            return `
              <span class="inline-gap-wrap">
                <span class="gap-num">(${esc(q.num)})</span>
                <select class="inline-gap-select ${statusClass}" data-store="practice" data-q-id="${esc(q.id)}" aria-label="Câu ${esc(q.num)}">
                  <option value="">-- Chọn --</option>
                  ${q.inlineOptions
                    .map((opt) => `<option value="${esc(opt)}" ${displayVal === opt ? "selected" : ""}>${esc(opt)}</option>`)
                    .join("")}
                </select>
              </span>
            `;
          }

          return `
            <span class="inline-gap-wrap">
              <span class="gap-num">(${esc(q.num)})</span>
              <input
                type="text"
                class="inline-gap-input ${statusClass}"
                data-store="practice"
                data-q-id="${esc(q.id)}"
                value="${esc(displayVal)}"
                placeholder="..."
                aria-label="Chỗ trống ${esc(q.num)}"
              />
              ${renderTtsButton(q.ttsText, "")}
            </span>
          `;
        });
        return `<p class="cloze-line">${p.speaker ? `<span class="cloze-speaker">${esc(p.speaker)}:</span>` : ""}${rendered}</p>`;
      })
      .join("");

    let detailsHtml = "";
    if (isChecked || isRevealed || showHint) {
      detailsHtml = `
        <div style="margin-top:0.75rem;display:grid;gap:0.4rem;">
          ${ex.questions
            .map(
              (q) => `
            <div>
              <strong style="font-size:0.82rem;color:var(--primary);">(${esc(q.num)})</strong>
              ${renderQuestionFeedback(q, ex, state.practiceAnswers[q.id], isChecked, isRevealed, showHint)}
            </div>
          `
            )
            .join("")}
        </div>
      `;
    }
    return `<div class="cloze-container">${linesHtml}</div>${detailsHtml}`;
  }

  function renderMcqQuestion(q, ex, rawAnswer, isChecked, isRevealed, showHint, storeName) {
    const isMulti = Boolean(q.multiSelect);
    const selectedSet = new Set(
      isMulti ? (Array.isArray(rawAnswer) ? rawAnswer : []) : rawAnswer ? [String(rawAnswer)] : []
    );
    const acceptedNormSet = new Set(
      q.acceptedAnswers.map((a) => SmartGrader.normalizeText(a, q.graderOptions))
    );

    let itemStateClass = "";
    if (isChecked) {
      itemStateClass = evaluateQuestion(q, rawAnswer, ex).isCorrect ? "state-correct" : "state-wrong";
    }

    const optsHtml = q.options
      .map((opt) => {
        const isSel = selectedSet.has(opt.value);
        const isAcc = acceptedNormSet.has(SmartGrader.normalizeText(opt.value, q.graderOptions));
        let cls = isSel ? "selected" : "";
        if (isChecked) {
          if (isAcc) cls = "correct-choice";
          else if (isSel && !isAcc) cls = "wrong-choice";
        } else if (isRevealed && isAcc) {
          cls = "correct-choice";
        }
        const indicator = isMulti ? (isSel ? "☑" : "☐") : isSel ? "◉" : "○";
        return `
          <button
            type="button"
            class="mcq-btn ${cls}"
            data-action="mcq-pick"
            data-store="${esc(storeName)}"
            data-q-id="${esc(q.id)}"
            data-multi="${isMulti ? "1" : "0"}"
            data-value="${esc(opt.value)}"
          >
            <span aria-hidden="true">${indicator}</span>
            <span>${esc(opt.label)}</span>
          </button>
        `;
      })
      .join("");

    return `
      <div class="question-item ${itemStateClass}" id="qwrap-${esc(q.id)}">
        <div class="q-top-row">
          <div class="q-prompt">
            <span class="q-num-label">${esc(q.num)}.</span>
            ${q.prompt}
            ${isMulti ? `<span class="keyword-badge">Chọn nhiều</span>` : ""}
          </div>
          ${renderTtsButton(q.ttsText, "")}
        </div>
        <div class="mcq-options">${optsHtml}</div>
        ${renderQuestionFeedback(q, ex, rawAnswer, isChecked, isRevealed, showHint)}
      </div>
    `;
  }

  function renderMatchingBody(ex, isChecked, isRevealed, showHint) {
    const usedValues = new Set(ex.questions.map((q) => state.practiceAnswers[q.id]).filter(Boolean));
    const armedBelongsHere = ex.questions.some((q) => q.id === ui.matchingArmedQId);

    // Desktop-only click-to-pair pool (hidden cleanly on mobile so dropdowns stay fast & uncluttered)
    const poolHtml = `
      <div class="matching-pool-desktop" aria-label="Danh sách thẻ nối nhanh">
        <span class="word-bank-label">Nối nhanh trên PC (bấm câu bên dưới rồi bấm thẻ ở đây, hoặc chọn ở menu thả xuống):</span>
        ${ex.pool
          .map((item) => {
            const cls = [
              "pool-option-chip",
              usedValues.has(item.value) ? "used" : "",
              armedBelongsHere ? "active-target" : ""
            ]
              .filter(Boolean)
              .join(" ");
            return `<button type="button" class="${cls}" data-action="match-pool-pick" data-ex-id="${esc(ex.id)}" data-value="${esc(item.value)}">${esc(item.label)}</button>`;
          })
          .join("")}
      </div>
    `;

    const rowsHtml = ex.questions
      .map((q) =>
        renderSingleMatchingRow(q, ex, state.practiceAnswers[q.id], isChecked, isRevealed, showHint, "practice", true)
      )
      .join("");

    return poolHtml + rowsHtml;
  }

  function renderSingleMatchingRow(q, ex, rawAnswer, isChecked, isRevealed, showHint, storeName, allowClickArm) {
    const val = isRevealed && !isChecked ? q.acceptedAnswers[0] : rawAnswer || "";
    let itemStateClass = "";
    if (isChecked) {
      itemStateClass = evaluateQuestion(q, rawAnswer, ex).isCorrect ? "state-correct" : "state-wrong";
    }
    const isArmed = allowClickArm && ui.matchingArmedQId === q.id;

    return `
      <div class="question-item ${itemStateClass}" id="qwrap-${esc(q.id)}">
        <div class="matching-row">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:0.4rem;flex:1;">
            ${
              allowClickArm
                ? `<button type="button" class="matching-left-btn ${isArmed ? "armed" : ""}" data-action="match-arm" data-q-id="${esc(q.id)}"><span class="q-num-label">${esc(q.num)}.</span> ${esc(q.prompt)}</button>`
                : `<div class="q-prompt"><span class="q-num-label">${esc(q.num)}.</span> ${esc(q.prompt)}</div>`
            }
            ${renderTtsButton(q.ttsText, "")}
          </div>
          <select class="matching-select" data-store="${esc(storeName)}" data-q-id="${esc(q.id)}" aria-label="Nối cặp câu ${esc(q.num)}">
            <option value="">-- Chọn đáp án nối --</option>
            ${ex.pool
              .map((p) => `<option value="${esc(p.value)}" ${val === p.value ? "selected" : ""}>${esc(p.label)}</option>`)
              .join("")}
          </select>
        </div>
        ${renderQuestionFeedback(q, ex, rawAnswer, isChecked, isRevealed, showHint)}
      </div>
    `;
  }

  function renderOrderingBody(ex, isChecked, isRevealed, showHint) {
    if (ex.variant === "steps") {
      return ex.questions
        .map((q) => renderStepOrderQuestion(q, ex, state.practiceAnswers[q.id], isChecked, isRevealed, showHint, "practice"))
        .join("");
    }
    return ex.questions
      .map((q) => renderWordOrderQuestion(q, ex, state.practiceAnswers[q.id], isChecked, isRevealed, showHint, "practice"))
      .join("");
  }

  function renderWordOrderQuestion(q, ex, rawAnswer, isChecked, isRevealed, showHint, storeName) {
    const pickedIndices = Array.isArray(rawAnswer) ? rawAnswer : [];
    const pickedSet = new Set(pickedIndices);
    const shuffled = deterministicShuffle(q.tokens, q.id);
    const previewSentence = assembleWordOrderSentence(q, pickedIndices);

    let itemStateClass = "";
    if (isChecked) {
      itemStateClass = evaluateQuestion(q, rawAnswer, ex).isCorrect ? "state-correct" : "state-wrong";
    }

    const trayHtml =
      pickedIndices.length === 0
        ? `<span class="word-order-placeholder">Bấm từng từ bên dưới để ghép câu...</span>`
        : pickedIndices
            .map((tokIdx, pos) => {
              const tok = q.tokens[tokIdx];
              return `<button type="button" class="word-chip in-tray" data-action="word-remove" data-store="${esc(storeName)}" data-q-id="${esc(q.id)}" data-pos="${pos}">${esc(tok)}</button>`;
            })
            .join("") +
          (q.endPunctuation && !pickedIndices.some((i) => /[.?!]$/.test(q.tokens[i]))
            ? `<span style="font-weight:800;font-size:1.1rem;padding:0 0.15rem;">${esc(q.endPunctuation)}</span>`
            : "");

    const bankHtml = shuffled
      .map(({ item, idx }) => {
        if (pickedSet.has(idx)) return "";
        const isPunct = item === "," || item === "?";
        return `<button type="button" class="word-chip ${isPunct ? "punct-chip" : ""}" data-action="word-add" data-store="${esc(storeName)}" data-q-id="${esc(q.id)}" data-idx="${idx}">${esc(item)}</button>`;
      })
      .join("");

    return `
      <div class="question-item ${itemStateClass}" id="qwrap-${esc(q.id)}">
        <div class="q-top-row">
          <div class="q-prompt">
            <span class="q-num-label">${esc(q.num)}.</span>
            <span style="color:var(--text-muted);font-size:0.84rem;">${esc(q.tokens.join(" / "))}</span>
          </div>
          <div style="display:flex;gap:0.3rem;">
            ${renderTtsButton(q.ttsText, "")}
            <button type="button" class="btn btn-sm" data-action="word-clear" data-store="${esc(storeName)}" data-q-id="${esc(q.id)}">↺ Xếp lại</button>
          </div>
        </div>
        <div class="word-order-tray">${trayHtml}</div>
        ${previewSentence ? `<div style="font-size:0.83rem;color:var(--text-secondary);margin-bottom:0.4rem;">→ <strong>${esc(previewSentence)}</strong></div>` : ""}
        <div class="word-chip-bank">${bankHtml}</div>
        ${renderQuestionFeedback(q, ex, rawAnswer, isChecked, isRevealed, showHint)}
      </div>
    `;
  }

  function renderStepOrderQuestion(q, ex, rawAnswer, isChecked, isRevealed, showHint, storeName) {
    const orderedKeys = Array.isArray(rawAnswer) ? rawAnswer : [];
    let itemStateClass = "";
    if (isChecked) {
      itemStateClass = evaluateQuestion(q, rawAnswer, ex).isCorrect ? "state-correct" : "state-wrong";
    }

    const stepsHtml = q.steps
      .map((st) => {
        const rankIdx = orderedKeys.indexOf(st.key);
        const picked = rankIdx !== -1;
        return `
          <button type="button" class="step-card ${picked ? "picked" : ""}" data-action="step-toggle" data-store="${esc(storeName)}" data-q-id="${esc(q.id)}" data-key="${esc(st.key)}">
            <span>${esc(st.label)}</span>
            <span class="step-rank-badge">${picked ? rankIdx + 1 : "•"}</span>
          </button>
        `;
      })
      .join("");

    return `
      <div class="question-item ${itemStateClass}" id="qwrap-${esc(q.id)}">
        <div class="q-top-row">
          <div class="q-prompt"><span class="q-num-label">${esc(q.num)}:</span> ${esc(q.prompt)}</div>
          <button type="button" class="btn btn-sm" data-action="step-clear" data-store="${esc(storeName)}" data-q-id="${esc(q.id)}">↺ Xếp lại</button>
        </div>
        <div class="step-order-list">${stepsHtml}</div>
        ${orderedKeys.length > 0 ? `<div style="margin-top:0.45rem;font-size:0.83rem;color:var(--primary);font-weight:700;">Thứ tự: ${orderedKeys.map((k, i) => `${i + 1}.(${k})`).join(" → ")}</div>` : ""}
        ${renderQuestionFeedback(q, ex, rawAnswer, isChecked, isRevealed, showHint)}
      </div>
    `;
  }

  function renderRewriteQuestion(q, ex, rawAnswer, isChecked, isRevealed, showHint, storeName) {
    let itemStateClass = "";
    if (isChecked) {
      itemStateClass = evaluateQuestion(q, rawAnswer, ex).isCorrect ? "state-correct" : "state-wrong";
    }

    let controlHtml = "";
    if (q.tfCorrect) {
      const obj = rawAnswer && typeof rawAnswer === "object" ? rawAnswer : { isTrue: null, correction: "" };
      controlHtml = `
        <div class="tf-correct-controls">
          <button type="button" class="mcq-btn ${obj.isTrue === true ? "selected" : ""}" data-action="tf-pick" data-store="${esc(storeName)}" data-q-id="${esc(q.id)}" data-tf="true">✓ Đúng</button>
          <button type="button" class="mcq-btn ${obj.isTrue === false ? "selected" : ""}" data-action="tf-pick" data-store="${esc(storeName)}" data-q-id="${esc(q.id)}" data-tf="false">✗ Sai (Sửa câu)</button>
        </div>
        ${
          obj.isTrue === false
            ? `<div class="rewrite-input-row"><input type="text" class="full-text-input" data-store="${esc(storeName)}" data-tf-corr="1" data-q-id="${esc(q.id)}" value="${esc(obj.correction || "")}" placeholder="Nhập lại câu đã sửa đúng..." /></div>`
            : ""
        }
      `;
    } else if (q.pairInputs) {
      const pair = Array.isArray(rawAnswer) ? rawAnswer : ["", ""];
      const ph = q.pairInputs.placeholders || ["Đáp án 1", "Đáp án 2"];
      controlHtml = `
        <div class="pair-inputs-wrap">
          <input type="text" class="pair-input" data-store="${esc(storeName)}" data-pair-idx="0" data-q-id="${esc(q.id)}" value="${esc(pair[0] || "")}" placeholder="${esc(ph[0])}" aria-label="${esc(ph[0])}" />
          <strong>${esc(q.pairInputs.separator || "and")}</strong>
          <input type="text" class="pair-input" data-store="${esc(storeName)}" data-pair-idx="1" data-q-id="${esc(q.id)}" value="${esc(pair[1] || "")}" placeholder="${esc(ph[1])}" aria-label="${esc(ph[1])}" />
        </div>
      `;
    } else {
      const strVal = isRevealed && !isChecked ? q.acceptedAnswers[0] : rawAnswer ?? "";
      controlHtml = `
        <div class="rewrite-input-row">
          <input type="text" class="full-text-input" data-store="${esc(storeName)}" data-q-id="${esc(q.id)}" value="${esc(strVal)}" placeholder="${esc(q.placeholder || "Nhập đáp án...")}" aria-label="Câu ${esc(q.num)}" />
          ${q.prefillText ? `<button type="button" class="btn btn-sm" data-action="prefill" data-store="${esc(storeName)}" data-q-id="${esc(q.id)}" data-text="${esc(q.prefillText)}">📋 Chèn câu gốc</button>` : ""}
        </div>
      `;
    }

    return `
      <div class="question-item ${itemStateClass}" id="qwrap-${esc(q.id)}">
        <div class="q-top-row">
          <div class="q-prompt">
            <span class="q-num-label">${esc(q.num)}.</span>
            ${q.prompt}
            ${q.keyword ? `<span class="keyword-badge">(${esc(q.keyword)})</span>` : ""}
          </div>
          ${renderTtsButton(q.ttsText, "")}
        </div>
        ${controlHtml}
        ${renderQuestionFeedback(q, ex, rawAnswer, isChecked, isRevealed, showHint)}
      </div>
    `;
  }

  function renderClassificationBody(ex, isChecked, isRevealed, showHint) {
    if (ex.subType === "token-select") {
      return ex.questions
        .map((q) => renderTokenSelectQuestion(q, ex, state.practiceAnswers[q.id], isChecked, isRevealed, showHint, "practice"))
        .join("");
    }

    const ths = ex.columns.map((c) => `<th>${esc(c.label)}</th>`).join("");
    const rows = ex.questions
      .map((q) => {
        const cur = isRevealed && !isChecked ? q.acceptedAnswers[0] : state.practiceAnswers[q.id] || "";
        const res = isChecked ? evaluateQuestion(q, state.practiceAnswers[q.id], ex) : null;
        const cells = ex.columns
          .map((col) => {
            const isSel = cur === col.value;
            let cls = isSel ? "selected" : "";
            if (isChecked) {
              if (q.acceptedAnswers.includes(col.value)) cls = "is-correct";
              else if (isSel) cls = "is-wrong";
            }
            return `<td><button type="button" class="classify-cell-btn ${cls}" data-action="classify-pick" data-store="practice" data-q-id="${esc(q.id)}" data-value="${esc(col.value)}" aria-label="${esc(q.num)} - ${esc(col.label)}">${isSel || (isChecked && q.acceptedAnswers.includes(col.value)) ? "✓" : "○"}</button></td>`;
          })
          .join("");

        return `
          <tr>
            <td>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:0.4rem;">
                <span><span class="q-num-label">${esc(q.num)}.</span> ${q.prompt}</span>
                ${renderTtsButton(q.ttsText, "")}
              </div>
              ${res || isRevealed || showHint ? renderQuestionFeedback(q, ex, state.practiceAnswers[q.id], isChecked, isRevealed, showHint) : ""}
            </td>
            ${cells}
          </tr>
        `;
      })
      .join("");

    return `
      <div class="classify-table-wrap">
        <table class="classify-table">
          <thead><tr><th>Câu / Từ</th>${ths}</tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `;
  }

  function renderTokenSelectQuestion(q, ex, rawAnswer, isChecked, isRevealed, showHint, storeName) {
    const picked = new Set(Array.isArray(rawAnswer) ? rawAnswer : []);
    let itemStateClass = "";
    if (isChecked) {
      itemStateClass = evaluateQuestion(q, rawAnswer, ex).isCorrect ? "state-correct" : "state-wrong";
    }

    const tokensHtml = q.tokens
      .map((tok) => `<button type="button" class="selectable-token ${picked.has(tok) ? "selected" : ""}" data-action="token-toggle" data-store="${esc(storeName)}" data-q-id="${esc(q.id)}" data-token="${esc(tok)}">${esc(tok)}</button>`)
      .join("");

    return `
      <div class="question-item ${itemStateClass}" id="qwrap-${esc(q.id)}">
        <div class="q-top-row">
          <div class="q-prompt"><span class="q-num-label">${esc(q.num)}:</span> Chọn từ trong câu:</div>
          ${renderTtsButton(q.ttsText, "")}
        </div>
        <div class="token-select-row">${tokensHtml}</div>
        ${renderQuestionFeedback(q, ex, rawAnswer, isChecked, isRevealed, showHint)}
      </div>
    `;
  }

  function renderWritingExerciseCard(ex) {
    const isModelOpen = Boolean(state.modelShown[ex.id]);

    let pronHtml = "";
    if (ex.pronunciationTable) {
      const pt = ex.pronunciationTable;
      pronHtml = `
        <div class="context-table-wrap">
          <table class="context-table">
            <thead><tr>${pt.headers.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead>
            <tbody>
              ${pt.rows
                .map(
                  (r) =>
                    `<tr>${r
                      .map((word) =>
                        state.enableTts
                          ? `<td style="text-align:center;"><button type="button" class="pron-speak-btn" data-action="tts" data-tts="${esc(word)}">🔊 ${esc(word)}</button></td>`
                          : `<td style="text-align:center;font-weight:600;">${esc(word)}</td>`
                      )
                      .join("")}</tr>`
                )
                .join("")}
            </tbody>
          </table>
        </div>
      `;
    }

    const promptsHtml = (ex.prompts || [])
      .map((p) => {
        const draft = state.writingDrafts[p.id] || "";
        const wc = countWords(draft);
        const target = ex.wordCountTarget;
        const inTarget = target ? wc >= target.min && wc <= target.max : wc > 0;
        return `
          <div style="margin-bottom:0.75rem;">
            <label class="field-label" for="w-${esc(p.id)}">${esc(p.label)}</label>
            <textarea id="w-${esc(p.id)}" class="writing-textarea" rows="${p.rows || 3}" data-writing-id="${esc(p.id)}" data-min="${target ? target.min : 0}" data-max="${target ? target.max : 0}" placeholder="Nhập bài viết / ghi chú tự luyện (tự động lưu)...">${esc(draft)}</textarea>
            <div class="word-counter-bar ${inTarget ? "in-target" : ""}" id="wc-${esc(p.id)}">
              <span>Số từ: <strong>${wc}</strong></span>
              ${target ? `<span>Mục tiêu: ${target.min}–${target.max} từ ${inTarget ? "✓ Đạt" : ""}</span>` : `<span>Đã tự lưu</span>`}
            </div>
          </div>
        `;
      })
      .join("");

    const checklistHtml =
      ex.checklist && ex.checklist.length > 0
        ? `
      <div class="checklist-box">
        <strong style="font-size:0.84rem;color:var(--primary);">✓ Checklist tự kiểm tra:</strong>
        ${ex.checklist
          .map((item, idx) => {
            const key = `${ex.id}_${idx}`;
            return `<label class="checklist-item"><input type="checkbox" data-check-key="${esc(key)}" ${state.writingChecks[key] ? "checked" : ""} /><span>${esc(item)}</span></label>`;
          })
          .join("")}
      </div>
    `
        : "";

    const modelHtml =
      isModelOpen && ex.modelAnswer
        ? `
      <div class="model-answer-panel">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;margin-bottom:0.35rem;">
          <strong>📘 ${esc(ex.modelAnswer.title)}</strong>
          ${renderTtsButton(ex.modelAnswer.ttsText, "Nghe mẫu")}
        </div>
        <div>${esc(ex.modelAnswer.text)}</div>
      </div>
    `
        : "";

    return `
      <section class="exercise-card" id="ex-${esc(ex.id)}">
        <div class="exercise-header">
          <div style="display:flex;align-items:flex-start;gap:0.5rem;flex:1;">
            <span class="exercise-num-badge">${esc(ex.number)}</span>
            <h3 class="exercise-title">${esc(ex.title)}</h3>
          </div>
          <span class="skill-pill">Tự luyện</span>
        </div>
        ${ex.instructionVi ? `<p class="exercise-inst">${esc(ex.instructionVi)}</p>` : ""}
        ${renderContextTable(ex.contextTable)}
        ${renderContextBox(ex.contextBox)}
        ${pronHtml}
        ${promptsHtml}
        ${checklistHtml}
        <div style="margin-top:0.75rem;">
          <button type="button" class="btn btn-primary" style="width:100%;" data-action="toggle-model" data-ex-id="${esc(ex.id)}">
            📘 ${isModelOpen ? "Ẩn đáp án mẫu" : "Xem đáp án mẫu (Model Answer) & Checklist"}
          </button>
        </div>
        ${modelHtml}
      </section>
    `;
  }

  // ---------------------------------------------------------------------------
  // 8. Standalone Single-Question Renderer (Exam Mode & Mistakes Notebook)
  // ---------------------------------------------------------------------------
  function renderStandaloneQuestionCard(meta, idxNumber, rawAnswer, isChecked, storeName, extraHeaderHtml) {
    const { q, ex, sec, mod } = meta;
    const hasContext = Boolean(sec.passage || ex.contextTable || ex.contextBox);
    const ctxOpen = Boolean(ui.examContextOpen[q.id]);

    const contextToggleHtml = hasContext
      ? `
      <div style="margin-bottom:0.55rem;">
        <button type="button" class="btn btn-sm" data-action="toggle-q-context" data-q-id="${esc(q.id)}">
          📖 ${ctxOpen ? "Thu gọn bài đọc / ngữ cảnh" : "Xem bài đọc / bảng ngữ cảnh"}
        </button>
        ${
          ctxOpen
            ? `<div style="margin-top:0.55rem;">${sec.passage ? `<div class="passage-panel">${renderPassageContent(sec.passage)}</div>` : ""}${renderContextTable(ex.contextTable)}${renderContextBox(ex.contextBox)}</div>`
            : ""
        }
      </div>
    `
      : "";

    let questionBody = "";
    if (ex.type === "mcq") {
      questionBody = renderMcqQuestion(q, ex, rawAnswer, isChecked, false, false, storeName);
    } else if (ex.type === "matching") {
      questionBody = renderSingleMatchingRow(q, ex, rawAnswer, isChecked, false, false, storeName, false);
    } else if (ex.type === "ordering") {
      questionBody =
        ex.variant === "steps"
          ? renderStepOrderQuestion(q, ex, rawAnswer, isChecked, false, false, storeName)
          : renderWordOrderQuestion(q, ex, rawAnswer, isChecked, false, false, storeName);
    } else if (ex.type === "classification") {
      if (ex.subType === "token-select") {
        questionBody = renderTokenSelectQuestion(q, ex, rawAnswer, isChecked, false, false, storeName);
      } else {
        questionBody = renderMcqQuestion(
          { ...q, options: ex.columns.map((c) => ({ value: c.value, label: c.label })) },
          ex,
          rawAnswer,
          isChecked,
          false,
          false,
          storeName
        );
      }
    } else if (ex.type === "inline-cloze") {
      if (Array.isArray(q.inlineOptions)) {
        questionBody = renderMcqQuestion(
          { ...q, prompt: esc(q.examPrompt || ""), options: q.inlineOptions.map((o) => ({ value: o, label: o })) },
          ex,
          rawAnswer,
          isChecked,
          false,
          false,
          storeName
        );
      } else {
        questionBody = renderRewriteQuestion(
          { ...q, prompt: esc(q.examPrompt || "") },
          ex,
          rawAnswer,
          isChecked,
          false,
          false,
          storeName
        );
      }
    } else {
      questionBody = renderRewriteQuestion(q, ex, rawAnswer, isChecked, false, false, storeName);
    }

    return `
      <div class="exercise-card" id="exam-q-${idxNumber}">
        <div class="section-meta-line" style="margin-bottom:0.5rem;">
          <div>
            <strong>Câu ${idxNumber}</strong> · ${esc(mod.code)} · <span class="skill-pill">${esc(sec.skill)}</span>
            ${meta.requiresAudio ? `<span class="audio-pill">🎧 Audio</span>` : ""}
          </div>
          <div>${extraHeaderHtml || ""}</div>
        </div>
        ${ex.wordBank ? renderWordBank(ex.wordBank) : ""}
        ${contextToggleHtml}
        ${questionBody}
      </div>
    `;
  }

  // ---------------------------------------------------------------------------
  // 9. Exam Mode Engine
  // ---------------------------------------------------------------------------
  function getCandidateExamQuestions(scope, excludeAudio) {
    const pool = [];
    for (const meta of QUESTION_INDEX.values()) {
      if (excludeAudio && meta.requiresAudio) continue;
      if (scope === "all") pool.push(meta.q.id);
      else if (scope === "reviews") {
        if (meta.mod.id === "review1" || meta.mod.id === "review2") pool.push(meta.q.id);
      } else if (meta.mod.id === scope) pool.push(meta.q.id);
    }
    return pool;
  }

  function startNewExam() {
    const cfg = state.examConfig;
    const candidates = getCandidateExamQuestions(cfg.scope, cfg.excludeAudio);
    if (candidates.length === 0) {
      alert("Không có câu hỏi phù hợp trong phạm vi đã chọn.");
      return;
    }
    const shuffled = [...candidates];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = shuffled[i];
      shuffled[i] = shuffled[j];
      shuffled[j] = t;
    }
    const pickedIds = shuffled.slice(0, Math.min(Number(cfg.count) || 30, shuffled.length));
    const totalSeconds = Math.max(60, (Number(cfg.minutes) || 30) * 60);

    state.activeExam = {
      id: "exam_" + Date.now(),
      scope: cfg.scope,
      excludeAudio: cfg.excludeAudio,
      questionIds: pickedIds,
      answers: {},
      flags: {},
      totalSeconds,
      remainingSeconds: totalSeconds,
      startedAt: new Date().toISOString(),
      submitted: false,
      result: null
    };
    ui.examNavMobileOpen = false;
    saveState();
    syncExamTimer();
    renderApp();
  }

  function syncExamTimer() {
    if (ui.examTimerId) {
      clearInterval(ui.examTimerId);
      ui.examTimerId = null;
    }
    if (!state.activeExam || state.activeExam.submitted) return;

    ui.examTimerId = setInterval(() => {
      if (!state.activeExam || state.activeExam.submitted) {
        clearInterval(ui.examTimerId);
        ui.examTimerId = null;
        return;
      }
      state.activeExam.remainingSeconds = Math.max(0, state.activeExam.remainingSeconds - 1);
      saveState();

      const timeStr = "⏱️ " + formatSeconds(state.activeExam.remainingSeconds);
      const urgent = state.activeExam.remainingSeconds <= 120;
      const deskEl = document.getElementById("live-exam-timer");
      if (deskEl) {
        deskEl.textContent = timeStr;
        deskEl.classList.toggle("urgent", urgent);
      }
      const mobEl = document.getElementById("mobile-exam-timer");
      if (mobEl) {
        mobEl.textContent = timeStr;
        mobEl.classList.toggle("urgent", urgent);
      }

      if (state.activeExam.remainingSeconds <= 0) submitActiveExam(true);
    }, 1000);
  }

  function submitActiveExam(autoTimeout) {
    const exState = state.activeExam;
    if (!exState || exState.submitted) return;
    if (ui.examTimerId) {
      clearInterval(ui.examTimerId);
      ui.examTimerId = null;
    }

    const total = exState.questionIds.length;
    let correct = 0;
    const byModule = {};
    const bySkill = {};

    for (const qId of exState.questionIds) {
      const meta = QUESTION_INDEX.get(qId);
      if (!meta) continue;
      const res = evaluateQuestion(meta.q, exState.answers[qId], meta.ex);
      if (res.isCorrect) {
        correct++;
        state.masteredQuestions[qId] = true;
      } else {
        const prev = state.mistakes[qId] || { count: 0 };
        state.mistakes[qId] = {
          lastWrongAnswer: res.isEmpty ? "(Bỏ trống khi thi)" : res.normalizedUser,
          count: (prev.count || 0) + 1,
          updatedAt: new Date().toISOString()
        };
      }

      const mKey = meta.mod.code + ": " + meta.mod.title;
      if (!byModule[mKey]) byModule[mKey] = { correct: 0, total: 0 };
      byModule[mKey].total++;
      if (res.isCorrect) byModule[mKey].correct++;

      const sKey = meta.sec.skill;
      if (!bySkill[sKey]) bySkill[sKey] = { correct: 0, total: 0 };
      bySkill[sKey].total++;
      if (res.isCorrect) bySkill[sKey].correct++;
    }

    const pct = total > 0 ? Math.round((correct / total) * 100) : 0;
    const score10 = total > 0 ? Number(((correct / total) * 10).toFixed(2)) : 0;
    const usedSec = Math.max(0, exState.totalSeconds - exState.remainingSeconds);

    exState.submitted = true;
    exState.result = {
      correct,
      total,
      pct,
      score10,
      usedSec,
      autoTimeout: Boolean(autoTimeout),
      byModule,
      bySkill
    };

    const scopeLabels = { all: "Tổng hợp U1–U5", reviews: "Review 1 & 2" };
    const modObj = MODULES.find((m) => m.id === exState.scope);
    const scopeLabel = modObj ? `${modObj.code}: ${modObj.title}` : scopeLabels[exState.scope] || exState.scope;

    state.examHistory.unshift({
      id: exState.id,
      date: new Date().toLocaleString("vi-VN"),
      scopeLabel,
      score10,
      pct,
      correct,
      total,
      usedSec
    });
    if (state.examHistory.length > 30) state.examHistory.length = 30;

    saveState();
    renderApp();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function renderExamView() {
    if (!state.activeExam) return renderExamSetupScreen();
    if (state.activeExam.submitted) return renderExamResultScreen();
    return renderLiveExamScreen();
  }

  function renderExamSetupScreen() {
    const cfg = state.examConfig;
    const availCount = getCandidateExamQuestions(cfg.scope, cfg.excludeAudio).length;
    const actualCount = Math.min(Number(cfg.count) || 30, availCount);

    const historyHtml =
      state.examHistory.length === 0
        ? `<p style="color:var(--text-muted);font-size:0.88rem;margin:0;">Chưa có lịch sử điểm thi.</p>`
        : `
        <div class="context-table-wrap" style="margin-top:0.55rem;margin-bottom:0;">
          <table class="context-table">
            <thead><tr><th>Thời gian</th><th>Phạm vi</th><th>Điểm</th><th>Đúng</th></tr></thead>
            <tbody>
              ${state.examHistory
                .slice(0, 8)
                .map(
                  (h) => `
                <tr>
                  <td>${esc(h.date)}</td>
                  <td>${esc(h.scopeLabel)}</td>
                  <td><strong style="color:var(--primary);">${Number(h.score10).toFixed(2)}/10</strong></td>
                  <td>${h.correct}/${h.total} (${h.pct}%)</td>
                </tr>
              `
                )
                .join("")}
            </tbody>
          </table>
        </div>
      `;

    return `
      <div class="exam-config-card">
        <h2 style="margin:0 0 0.35rem;font-size:1.15rem;">⏱️ Tạo đề kiểm tra (Exam Mode)</h2>
        <div class="config-grid">
          <div>
            <label class="field-label" for="cfg-scope">Phạm vi</label>
            <select id="cfg-scope" class="field-select" data-exam-cfg="scope">
              <option value="all" ${cfg.scope === "all" ? "selected" : ""}>Tổng hợp U1–U5 & Reviews</option>
              <option value="reviews" ${cfg.scope === "reviews" ? "selected" : ""}>Review 1 & Review 2</option>
              ${MODULES.map((m) => `<option value="${esc(m.id)}" ${cfg.scope === m.id ? "selected" : ""}>${esc(m.code)}: ${esc(m.title)}</option>`).join("")}
            </select>
          </div>
          <div>
            <label class="field-label" for="cfg-count">Số câu</label>
            <select id="cfg-count" class="field-select" data-exam-cfg="count">
              <option value="20" ${Number(cfg.count) === 20 ? "selected" : ""}>20 câu</option>
              <option value="30" ${Number(cfg.count) === 30 ? "selected" : ""}>30 câu</option>
              <option value="50" ${Number(cfg.count) === 50 ? "selected" : ""}>50 câu</option>
            </select>
          </div>
          <div>
            <label class="field-label" for="cfg-minutes">Thời gian</label>
            <select id="cfg-minutes" class="field-select" data-exam-cfg="minutes">
              <option value="15" ${Number(cfg.minutes) === 15 ? "selected" : ""}>15 phút</option>
              <option value="30" ${Number(cfg.minutes) === 30 ? "selected" : ""}>30 phút</option>
              <option value="45" ${Number(cfg.minutes) === 45 ? "selected" : ""}>45 phút</option>
              <option value="60" ${Number(cfg.minutes) === 60 ? "selected" : ""}>60 phút</option>
            </select>
          </div>
        </div>

        <label class="checklist-item" style="padding:0.55rem 0.7rem;background:var(--warn-bg);border:1px solid var(--warn-border);border-radius:var(--radius-sm);margin-bottom:0.85rem;">
          <input type="checkbox" data-exam-cfg="excludeAudio" ${cfg.excludeAudio ? "checked" : ""} />
          <span><strong>Bỏ qua câu Listening & Phát âm cần Audio</strong></span>
        </label>

        <button type="button" class="btn btn-primary" style="width:100%;" data-action="exam-start">
          🚀 Bắt đầu làm bài (${actualCount} câu · ${cfg.minutes} phút)
        </button>
      </div>

      <div class="exam-config-card">
        <h3 style="margin:0 0 0.4rem;font-size:1rem;">📈 Lịch sử điểm thi</h3>
        ${historyHtml}
      </div>
    `;
  }

  function renderLiveExamScreen() {
    const exState = state.activeExam;
    let answeredCount = 0;

    const questionsHtml = exState.questionIds
      .map((qId, idx) => {
        const meta = QUESTION_INDEX.get(qId);
        if (!meta) return "";
        const raw = exState.answers[qId];
        if (isAnswerNonEmpty(meta.q, raw, meta.ex)) answeredCount++;
        const isFlagged = Boolean(exState.flags[qId]);
        const flagBtn = `
          <button type="button" class="btn btn-sm" style="${isFlagged ? "background:var(--warn-bg);border-color:#f59e0b;color:var(--warn-text);" : ""}" data-action="exam-flag" data-q-id="${esc(qId)}">
            🚩 ${isFlagged ? "Đã gắn cờ" : "Gắn cờ"}
          </button>
        `;
        return renderStandaloneQuestionCard(meta, idx + 1, raw, false, "exam", flagBtn);
      })
      .join("");

    const navDots = exState.questionIds
      .map((qId, idx) => {
        const meta = QUESTION_INDEX.get(qId);
        const hasAns = meta ? isAnswerNonEmpty(meta.q, exState.answers[qId], meta.ex) : false;
        const isFlagged = Boolean(exState.flags[qId]);
        const cls = ["q-nav-dot", hasAns ? "answered" : "", isFlagged ? "flagged" : ""].filter(Boolean).join(" ");
        return `<button type="button" class="${cls}" data-action="exam-jump" data-idx="${idx + 1}">${idx + 1}</button>`;
      })
      .join("");

    return `
      <div class="exam-mobile-bar">
        <span id="mobile-exam-timer" class="exam-mobile-timer ${exState.remainingSeconds <= 120 ? "urgent" : ""}">⏱️ ${formatSeconds(exState.remainingSeconds)}</span>
        <span style="font-size:0.82rem;color:var(--text-secondary);"><strong>${answeredCount}/${exState.questionIds.length}</strong> câu</span>
        <div style="display:flex;gap:0.35rem;">
          <button type="button" class="btn btn-sm" data-action="toggle-exam-nav">📋 ${ui.examNavMobileOpen ? "Ẩn DS" : "DS câu"}</button>
          <button type="button" class="btn btn-sm btn-primary" data-action="exam-submit">✓ Nộp</button>
        </div>
      </div>

      <div class="exam-live-shell">
        <div>${questionsHtml}</div>
        <aside class="exam-nav-panel ${ui.examNavMobileOpen ? "mobile-open" : ""}" aria-label="Bảng điều hướng câu hỏi">
          <div id="live-exam-timer" class="timer-display ${exState.remainingSeconds <= 120 ? "urgent" : ""}">⏱️ ${formatSeconds(exState.remainingSeconds)}</div>
          <div style="font-size:0.82rem;color:var(--text-secondary);margin-bottom:0.55rem;text-align:center;">
            Đã làm: <strong>${answeredCount} / ${exState.questionIds.length}</strong> · Tự lưu ✓
          </div>
          <div class="q-nav-grid">${navDots}</div>
          <button type="button" class="btn btn-primary" style="width:100%;margin-bottom:0.45rem;" data-action="exam-submit">✓ Nộp bài & Chấm điểm</button>
          <button type="button" class="btn btn-danger" style="width:100%;" data-action="exam-cancel">✕ Hủy đề thi</button>
        </aside>
      </div>
    `;
  }

  function renderExamResultScreen() {
    const exState = state.activeExam;
    const r = exState.result;

    const renderBreakdownRows = (obj) =>
      Object.entries(obj)
        .map(([label, stat]) => {
          const p = stat.total > 0 ? Math.round((stat.correct / stat.total) * 100) : 0;
          const color = p >= 80 ? "var(--ok-text)" : p < 70 ? "var(--err-text)" : "var(--accent)";
          return `
            <div style="display:flex;justify-content:space-between;gap:0.5rem;font-size:0.84rem;padding:0.28rem 0;border-bottom:1px dashed var(--border-subtle);">
              <span>${esc(label)} (${stat.correct}/${stat.total})</span>
              <strong style="color:${color};">${p}%</strong>
            </div>
          `;
        })
        .join("");

    const reviewCards = exState.questionIds
      .map((qId, idx) => {
        const meta = QUESTION_INDEX.get(qId);
        return meta ? renderStandaloneQuestionCard(meta, idx + 1, exState.answers[qId], true, "exam", "") : "";
      })
      .join("");

    return `
      <div class="exam-result-card" style="max-width:980px;">
        <div class="score-hero">
          <div>
            <div style="font-size:0.82rem;font-weight:700;color:var(--primary);">
              ${r.autoTimeout ? "⏰ Hết giờ — Tự động nộp" : "🎉 Kết quả bài kiểm tra"}
            </div>
            <div class="score-big">${Number(r.score10).toFixed(2)} / 10 (${r.pct}%)</div>
            <div style="font-size:0.88rem;color:var(--text-secondary);">
              Đúng <strong>${r.correct}/${r.total}</strong> câu · Thời gian: <strong>${formatSeconds(r.usedSec)}</strong>
            </div>
          </div>
          <div style="display:flex;gap:0.45rem;flex-wrap:wrap;">
            <button type="button" class="btn btn-primary" data-action="exam-new">🔄 Đề mới</button>
            <button type="button" class="btn btn-accent" data-action="switch-mode" data-mode="mistakes">📓 Sổ tay lỗi sai (${Object.keys(state.mistakes).length})</button>
          </div>
        </div>
        <div class="analytics-grid">
          <div class="stat-card"><h4 style="margin:0 0 0.4rem;font-size:0.9rem;">📊 Theo Học phần</h4>${renderBreakdownRows(r.byModule)}</div>
          <div class="stat-card"><h4 style="margin:0 0 0.4rem;font-size:0.9rem;">🎯 Theo Kỹ năng</h4>${renderBreakdownRows(r.bySkill)}</div>
        </div>
      </div>
      <div style="max-width:980px;margin:0 auto;">${reviewCards}</div>
    `;
  }

  // ---------------------------------------------------------------------------
  // 10. Mistakes Notebook View
  // ---------------------------------------------------------------------------
  function renderMistakesView() {
    const allMistakeIds = Object.keys(state.mistakes).filter((id) => QUESTION_INDEX.has(id));
    if (allMistakeIds.length === 0) {
      return `
        <div class="exam-config-card" style="text-align:center;padding:2rem 1rem;">
          <div style="font-size:2.2rem;margin-bottom:0.4rem;">🎉</div>
          <h2 style="margin:0 0 0.35rem;font-size:1.15rem;">Sổ tay lỗi sai đang trống!</h2>
          <p style="color:var(--text-muted);font-size:0.9rem;margin:0 auto 1rem;max-width:420px;">
            Mọi câu làm sai khi Ôn tập hoặc Thi thử sẽ tự động gom về đây để bạn luyện lại.
          </p>
          <button type="button" class="btn btn-primary" data-action="switch-mode" data-mode="practice">📚 Về Ôn tập</button>
        </div>
      `;
    }

    const filteredIds = allMistakeIds.filter((qId) => {
      if (state.mistakeFilterModule === "all") return true;
      const meta = QUESTION_INDEX.get(qId);
      return meta && meta.mod.id === state.mistakeFilterModule;
    });

    const cardsHtml = filteredIds
      .map((qId, idx) => {
        const meta = QUESTION_INDEX.get(qId);
        const info = state.mistakes[qId];
        const headerActions = `
          <div style="display:flex;gap:0.35rem;flex-wrap:wrap;align-items:center;">
            <span class="tab-badge">Sai ${info.count || 1}×</span>
            <button type="button" class="btn btn-sm btn-primary" data-action="mistake-check" data-q-id="${esc(qId)}">✓ Kiểm tra</button>
            <button type="button" class="btn btn-sm" data-action="mistake-remove" data-q-id="${esc(qId)}">🗑️ Xóa</button>
          </div>
        `;
        return renderStandaloneQuestionCard(meta, idx + 1, state.mistakePracticeAnswers[qId], Boolean(state.mistakeChecked[qId]), "mistakes", headerActions);
      })
      .join("");

    return `
      <div class="section-banner">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;">
          <h2 class="section-title">📓 Sổ tay lỗi sai (${allMistakeIds.length})</h2>
          <div style="display:flex;gap:0.4rem;flex-wrap:wrap;">
            <select class="field-select" style="width:auto;min-height:36px;" data-action="mistake-filter">
              <option value="all" ${state.mistakeFilterModule === "all" ? "selected" : ""}>Tất cả (${allMistakeIds.length})</option>
              ${MODULES.map((m) => {
                const c = allMistakeIds.filter((id) => QUESTION_INDEX.get(id).mod.id === m.id).length;
                return `<option value="${esc(m.id)}" ${state.mistakeFilterModule === m.id ? "selected" : ""}>${esc(m.code)} (${c})</option>`;
              }).join("")}
            </select>
            <button type="button" class="btn btn-danger btn-sm" data-action="mistake-clear-all">🗑️ Xóa hết</button>
          </div>
        </div>
      </div>
      ${filteredIds.length > 0 ? cardsHtml : `<div class="exercise-card">Không có lỗi sai trong học phần đã lọc.</div>`}
    `;
  }

  // ---------------------------------------------------------------------------
  // 11. Practice Stage, Sidebar & Fixed Corner Utility Menu
  // ---------------------------------------------------------------------------
  function renderSidebar() {
    const overall = calcProgressForQuestions(getAllVisibleGradableIds());
    const modulesHtml = MODULES.map((mod) => {
      const modProg = calcProgressForQuestions(getModuleGradableIds(mod));
      const isModActive = mod.id === state.activeModuleId;
      const secs = getVisibleSections(mod);
      return `
        <div class="module-group ${isModActive ? "active" : ""}">
          <button type="button" class="module-btn" data-action="select-module" data-mod-id="${esc(mod.id)}">
            <div class="module-btn-top">
              <span class="module-code">${esc(mod.code)}</span>
              <span class="module-pct">${modProg.done}/${modProg.total} (${modProg.pct}%)</span>
            </div>
            <div class="module-name">${esc(mod.title)}</div>
            <div class="progress-track"><div class="progress-fill" style="width:${modProg.pct}%;"></div></div>
          </button>
          ${
            isModActive
              ? `
            <ul class="section-list">
              ${secs
                .map((sec) => {
                  const sProg = calcProgressForQuestions(getSectionGradableIds(sec));
                  const isSecActive = sec.id === state.activeSectionId && state.mode === "practice";
                  return `
                    <li>
                      <button type="button" class="section-nav-btn ${isSecActive ? "active" : ""}" data-action="select-section" data-mod-id="${esc(mod.id)}" data-sec-id="${esc(sec.id)}">
                        <span>${sec.requiresAudio ? "🎧 " : ""}${esc(sec.title)}</span>
                        <span class="section-mini-meta">${sProg.total > 0 ? `${sProg.pct}%` : "Mở"}</span>
                      </button>
                    </li>
                  `;
                })
                .join("")}
            </ul>
          `
              : ""
          }
        </div>
      `;
    }).join("");

    return `
      <div class="sidebar-backdrop ${ui.sidebarOpen ? "open" : ""}" data-action="close-sidebar"></div>
      <aside class="unit-sidebar ${ui.sidebarOpen ? "open" : ""}" aria-label="Danh mục 7 học phần">
        <div class="sidebar-header-mobile">
          <strong>📚 7 Học phần (U1–U5)</strong>
          <button type="button" class="btn btn-sm" data-action="close-sidebar">✕ Đóng</button>
        </div>
        <div class="overall-progress-card">
          <div class="overall-progress-row">
            <span>Tiến độ chung</span>
            <span>${overall.done}/${overall.total} (${overall.pct}%)</span>
          </div>
          <div class="progress-track"><div class="progress-fill" style="width:${overall.pct}%;"></div></div>
        </div>
        ${modulesHtml}
      </aside>
    `;
  }

  function renderPracticeStage() {
    const { mod, sec } = getActiveModuleAndSection();
    const secProg = calcProgressForQuestions(getSectionGradableIds(sec));
    const exercises = getVisibleExercises(sec);

    const bannerHtml = `
      <div class="section-banner">
        <div class="section-meta-line">
          <div>
            <span>${esc(mod.code)}</span> · <span class="skill-pill">${esc(sec.skill)}</span>
            ${sec.requiresAudio ? `<span class="audio-pill">🎧 Cần Audio</span>` : ""}
          </div>
          ${secProg.total > 0 ? `<strong>${secProg.done}/${secProg.total} (${secProg.pct}%)</strong>` : ""}
        </div>
        <h2 class="section-title">${esc(sec.title)}</h2>
        ${secProg.total > 0 ? `<div class="progress-track" style="margin-top:0.45rem;"><div class="progress-fill" style="width:${secProg.pct}%;"></div></div>` : ""}
        ${
          sec.audioNote
            ? `
          <div class="audio-note-bar">
            <span>🎧 ${esc(sec.audioNote)}</span>
            <button type="button" class="btn btn-sm" data-action="toggle-hide-audio">🔇 Ẩn bài Audio</button>
          </div>
        `
            : ""
        }
      </div>
    `;

    const exercisesHtml =
      exercises.length === 0
        ? `
        <div class="exercise-card" style="text-align:center;">
          <p style="margin:0 0 0.75rem;color:var(--text-secondary);">Bài tập phần này cần Audio và hiện đang được <strong>Tắt (Ẩn)</strong>.</p>
          <button type="button" class="btn btn-primary" data-action="toggle-hide-audio">🎧 Bật hiện bài Nghe / Audio</button>
        </div>
      `
        : exercises.map((ex) => renderExerciseCard(ex, sec)).join("");

    const allNavPairs = [];
    for (const m of MODULES) {
      for (const s of getVisibleSections(m)) {
        allNavPairs.push({ modId: m.id, secId: s.id, label: `${m.code} · ${s.skill}` });
      }
    }
    const curIdx = allNavPairs.findIndex((x) => x.secId === sec.id);
    const prevItem = curIdx > 0 ? allNavPairs[curIdx - 1] : null;
    const nextItem = curIdx !== -1 && curIdx < allNavPairs.length - 1 ? allNavPairs[curIdx + 1] : null;

    const pagerHtml = `
      <div style="display:flex;justify-content:space-between;gap:0.5rem;margin-top:1rem;">
        ${prevItem ? `<button type="button" class="btn" data-action="select-section" data-mod-id="${esc(prevItem.modId)}" data-sec-id="${esc(prevItem.secId)}">← ${esc(prevItem.label)}</button>` : `<span></span>`}
        ${nextItem ? `<button type="button" class="btn btn-primary" data-action="select-section" data-mod-id="${esc(nextItem.modId)}" data-sec-id="${esc(nextItem.secId)}">${esc(nextItem.label)} →</button>` : `<span></span>`}
      </div>
    `;

    if (sec.layout === "reading-split" && sec.passage) {
      return `
        ${bannerHtml}
        <div class="reading-split-layout">
          <!-- Mobile: Collapsible inline passage (zero floating overlap; quick drawer also in top bar!) -->
          <details class="passage-panel mobile-passage-collapse" open>
            <summary>
              <span>📖 Bài đọc: ${esc(sec.passage.title)}</span>
              <span style="font-size:0.78rem;color:var(--text-muted);">Thu gọn / Mở</span>
            </summary>
            <div style="margin-top:0.65rem;">${renderPassageContent(sec.passage)}</div>
          </details>
          <!-- Desktop: Sticky independent left column -->
          <div class="passage-panel desktop-passage-sticky">${renderPassageContent(sec.passage)}</div>
          <div>${exercisesHtml}</div>
        </div>
        <div class="passage-drawer-modal ${ui.passageDrawerOpen ? "open" : ""}" data-action="close-passage-drawer">
          <div class="passage-drawer-sheet" data-stop-prop="1">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:0.5rem;">
              <strong>📖 Bài đọc tham chiếu</strong>
              <button type="button" class="btn btn-sm" data-action="close-passage-drawer">✕ Đóng</button>
            </div>
            ${renderPassageContent(sec.passage)}
          </div>
        </div>
        ${pagerHtml}
      `;
    }

    return bannerHtml + exercisesHtml + pagerHtml;
  }

  function renderCornerMenu(mistakeCount) {
    if (!ui.cornerMenuOpen) return "";
    const audioShown = !state.hideAudio;
    const examLive = Boolean(state.activeExam && !state.activeExam.submitted);

    return `
      <div class="corner-menu-backdrop" data-action="close-corner-menu"></div>
      <div class="corner-menu-panel" role="dialog" aria-label="Menu tiện ích & cài đặt">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:0.4rem;">
          <strong style="font-size:0.95rem;">⚙️ Menu & Tùy chọn</strong>
          <button type="button" class="btn btn-sm" data-action="close-corner-menu">✕</button>
        </div>

        <div class="menu-section-label">Chế độ học</div>
        <div class="menu-mode-grid">
          <button type="button" class="menu-nav-item ${state.mode === "practice" ? "active" : ""}" data-action="switch-mode" data-mode="practice">
            <span>📚 Ôn tập theo phần</span>
            <span>${state.mode === "practice" ? "✓" : ""}</span>
          </button>
          <button type="button" class="menu-nav-item ${state.mode === "exam" ? "active" : ""}" data-action="switch-mode" data-mode="exam">
            <span>⏱️ Làm bài kiểm tra</span>
            <span>${examLive ? `<span class="tab-badge neutral">Đang thi</span>` : state.mode === "exam" ? "✓" : ""}</span>
          </button>
          <button type="button" class="menu-nav-item ${state.mode === "mistakes" ? "active" : ""}" data-action="switch-mode" data-mode="mistakes">
            <span>📓 Sổ tay lỗi sai</span>
            <span>${mistakeCount > 0 ? `<span class="tab-badge">${mistakeCount}</span>` : "0"}</span>
          </button>
        </div>

        <div class="menu-section-label">Âm thanh & Phần Nghe</div>
        <button type="button" class="setting-switch-row" data-action="toggle-hide-audio" role="switch" aria-checked="${audioShown}">
          <span class="setting-switch-info">
            <span class="setting-switch-title">🎧 Bài tập Nghe (Listening / Audio)</span>
            <span class="setting-switch-desc">${audioShown ? "Đang hiện các bài cần Audio" : "Đã tắt / ẩn toàn bộ bài cần Audio"}</span>
          </span>
          <span class="switch-pill ${audioShown ? "on" : ""}" aria-hidden="true"></span>
        </button>

        <button type="button" class="setting-switch-row" data-action="toggle-tts" role="switch" aria-checked="${state.enableTts}">
          <span class="setting-switch-info">
            <span class="setting-switch-title">🔊 Giọng đọc mẫu tiếng Anh (TTS)</span>
            <span class="setting-switch-desc">${state.enableTts ? "Đang bật nút loa 🔊 đọc mẫu" : "Đã tắt toàn bộ nút loa đọc mẫu"}</span>
          </span>
          <span class="switch-pill ${state.enableTts ? "on" : ""}" aria-hidden="true"></span>
        </button>

        <div class="menu-section-label">Hiển thị & Tập trung</div>
        <button type="button" class="setting-switch-row" data-action="toggle-focus-mode" role="switch" aria-checked="${state.focusMode}">
          <span class="setting-switch-info">
            <span class="setting-switch-title">🎯 Giao diện siêu tối giản</span>
            <span class="setting-switch-desc">${state.focusMode ? "Đang ẩn các mô tả phụ khi làm bài" : "Hiện đầy đủ hướng dẫn tiếng Việt"}</span>
          </span>
          <span class="switch-pill ${state.focusMode ? "on" : ""}" aria-hidden="true"></span>
        </button>

        <div class="font-control-row">
          <span style="font-size:0.84rem;font-weight:700;">🔤 Cỡ chữ bài đọc</span>
          <div style="display:flex;gap:0.3rem;">
            <button type="button" class="btn btn-sm" data-action="font-dec">A-</button>
            <button type="button" class="btn btn-sm" data-action="font-reset">${Math.round(state.readingFontScale * 100)}%</button>
            <button type="button" class="btn btn-sm" data-action="font-inc">A+</button>
          </div>
        </div>

        <div class="menu-section-label">Dữ liệu học tập</div>
        <button type="button" class="menu-nav-item" data-action="open-backup-modal">
          <span>💾 Sao lưu JSON / Khôi phục / Reset</span>
          <span>›</span>
        </button>
      </div>
    `;
  }

  function renderBackupModal() {
    if (!ui.backupModalOpen) return "";
    const exportPayload = JSON.stringify(
      {
        version: 1,
        exportedAt: new Date().toISOString(),
        masteredQuestions: state.masteredQuestions,
        practiceAnswers: state.practiceAnswers,
        writingDrafts: state.writingDrafts,
        writingChecks: state.writingChecks,
        mistakes: state.mistakes,
        examHistory: state.examHistory
      },
      null,
      2
    );

    return `
      <div class="modal-overlay open" data-action="close-backup-modal">
        <div class="modal-dialog" data-stop-prop="1" role="dialog" aria-modal="true" aria-label="Quản lý dữ liệu học tập">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:0.65rem;">
            <h3 style="margin:0;font-size:1rem;">💾 Sao lưu, Khôi phục & Reset</h3>
            <button type="button" class="btn btn-sm" data-action="close-backup-modal">✕ Đóng</button>
          </div>
          <div style="display:flex;gap:0.45rem;flex-wrap:wrap;margin-bottom:0.85rem;">
            <button type="button" class="btn btn-primary" data-action="download-json">⬇️ Tải JSON</button>
            <label class="btn" style="cursor:pointer;">
              ⬆️ Nhập file JSON
              <input type="file" accept=".json,application/json" id="import-json-file" style="display:none;" />
            </label>
            <button type="button" class="btn btn-danger" data-action="reset-all-progress">🗑️ Reset tiến độ</button>
          </div>
          <label class="field-label" for="json-backup-box">Chuỗi JSON sao lưu:</label>
          <textarea id="json-backup-box" class="writing-textarea" rows="5" style="font-family:monospace;font-size:0.78rem;">${esc(exportPayload)}</textarea>
          <div style="margin-top:0.5rem;display:flex;justify-content:flex-end;">
            <button type="button" class="btn" data-action="import-json-text">📥 Khôi phục từ ô JSON</button>
          </div>
        </div>
      </div>
    `;
  }

  // ---------------------------------------------------------------------------
  // 12. Top-Level Render Pipeline
  // ---------------------------------------------------------------------------
  function renderApp() {
    const { mod, sec } = getActiveModuleAndSection();
    document.body.classList.toggle("focus-mode", Boolean(state.focusMode));

    const root = document.getElementById("app");
    if (!root) return;

    const mistakeCount = Object.keys(state.mistakes).filter((id) => QUESTION_INDEX.has(id)).length;
    const examLive = Boolean(state.activeExam && !state.activeExam.submitted);
    const hasMobilePassage = state.mode === "practice" && sec.layout === "reading-split" && Boolean(sec.passage);

    const headerTitle =
      state.mode === "practice"
        ? `${mod.code} · ${sec.skill}`
        : state.mode === "exam"
          ? "Kiểm tra (Exam Mode)"
          : "Sổ tay lỗi sai";

    const headerHtml = `
      <header class="app-header">
        <div class="header-inner">
          <div class="brand-group">
            ${
              state.mode === "practice"
                ? `<button type="button" class="icon-btn mobile-only" data-action="open-sidebar" aria-label="Mở danh mục 7 học phần">☰</button>`
                : ""
            }
            <div class="brand-logo" aria-hidden="true">V</div>
            <h1 class="header-context-title">${esc(headerTitle)}</h1>
          </div>

          <nav class="desktop-mode-tabs" aria-label="Chế độ hoạt động">
            <button type="button" class="mode-tab ${state.mode === "practice" ? "active" : ""}" data-action="switch-mode" data-mode="practice">📚 Ôn tập</button>
            <button type="button" class="mode-tab ${state.mode === "exam" ? "active" : ""}" data-action="switch-mode" data-mode="exam">⏱️ Kiểm tra ${examLive ? `<span class="tab-badge neutral">Đang thi</span>` : ""}</button>
            <button type="button" class="mode-tab ${state.mode === "mistakes" ? "active" : ""}" data-action="switch-mode" data-mode="mistakes">📓 Lỗi sai ${mistakeCount > 0 ? `<span class="tab-badge">${mistakeCount}</span>` : ""}</button>
          </nav>

          <div class="header-right-tools">
            ${
              hasMobilePassage
                ? `<button type="button" class="passage-pill-btn" data-action="open-passage-drawer" aria-label="Mở bài đọc tham chiếu">📖 Bài đọc</button>`
                : ""
            }
            <button
              type="button"
              class="icon-btn corner-menu-btn ${ui.cornerMenuOpen ? "active" : ""}"
              data-action="toggle-corner-menu"
              aria-expanded="${ui.cornerMenuOpen}"
              aria-label="Mở menu tùy chọn, âm thanh và chuyển chế độ"
              title="Menu tiện ích (Bật/tắt nghe, TTS, chế độ thi, sao lưu)"
            >
              <span>⚙️</span>
              <span>Menu</span>
              ${mistakeCount > 0 ? `<span class="corner-dot" title="${mistakeCount} câu lỗi sai">${mistakeCount > 99 ? "99+" : mistakeCount}</span>` : ""}
            </button>
          </div>
        </div>
      </header>
    `;

    let mainHtml = "";
    if (state.mode === "practice") {
      mainHtml = `
        <div class="workspace-shell">
          ${renderSidebar()}
          <main class="main-stage">${renderPracticeStage()}</main>
        </div>
      `;
    } else if (state.mode === "exam") {
      mainHtml = `<main class="main-stage" style="max-width:1180px;margin:0 auto;">${renderExamView()}</main>`;
    } else {
      mainHtml = `<main class="main-stage" style="max-width:980px;margin:0 auto;">${renderMistakesView()}</main>`;
    }

    root.innerHTML = headerHtml + mainHtml + renderCornerMenu(mistakeCount) + renderBackupModal();
  }

  // ---------------------------------------------------------------------------
  // 13. Event Delegation
  // ---------------------------------------------------------------------------
  function getAnswerStore(storeName) {
    if (storeName === "exam") return state.activeExam ? state.activeExam.answers : {};
    if (storeName === "mistakes") return state.mistakePracticeAnswers;
    return state.practiceAnswers;
  }

  function clearCheckedForQuestion(qId, storeName) {
    if (storeName === "mistakes") delete state.mistakeChecked[qId];
    else if (storeName === "practice") {
      const meta = QUESTION_INDEX.get(qId);
      if (meta) delete state.practiceChecked[meta.ex.id];
    }
  }

  document.addEventListener("input", (e) => {
    const t = e.target;
    if (!(t instanceof HTMLElement)) return;

    if (t.dataset.writingId) {
      const wId = t.dataset.writingId;
      state.writingDrafts[wId] = t.value;
      saveState();
      const counterEl = document.getElementById("wc-" + wId);
      if (counterEl) {
        const wc = countWords(t.value);
        const min = Number(t.dataset.min || 0);
        const max = Number(t.dataset.max || 0);
        const inTarget = min > 0 ? wc >= min && wc <= max : wc > 0;
        counterEl.classList.toggle("in-target", inTarget);
        counterEl.innerHTML = `<span>Số từ: <strong>${wc}</strong></span>${min > 0 ? `<span>Mục tiêu: ${min}–${max} từ ${inTarget ? "✓ Đạt" : ""}</span>` : `<span>Đã tự lưu</span>`}`;
      }
      return;
    }

    if (t.dataset.store && t.dataset.qId && t.tagName === "INPUT") {
      const store = getAnswerStore(t.dataset.store);
      const qId = t.dataset.qId;
      if (t.dataset.pairIdx !== undefined) {
        const prev = Array.isArray(store[qId]) ? [...store[qId]] : ["", ""];
        prev[Number(t.dataset.pairIdx)] = t.value;
        store[qId] = prev;
      } else if (t.dataset.tfCorr === "1") {
        const prev = store[qId] && typeof store[qId] === "object" ? { ...store[qId] } : { isTrue: false, correction: "" };
        prev.correction = t.value;
        store[qId] = prev;
      } else {
        store[qId] = t.value;
      }
      clearCheckedForQuestion(qId, t.dataset.store);
      saveState();
    }
  });

  document.addEventListener("change", (e) => {
    const t = e.target;
    if (!(t instanceof HTMLElement)) return;

    if (t.dataset.store && t.dataset.qId && t.tagName === "SELECT") {
      const store = getAnswerStore(t.dataset.store);
      store[t.dataset.qId] = t.value;
      clearCheckedForQuestion(t.dataset.qId, t.dataset.store);
      saveState();
      renderApp();
      return;
    }
    if (t.dataset.checkKey) {
      state.writingChecks[t.dataset.checkKey] = t.checked;
      saveState();
      return;
    }
    if (t.dataset.examCfg) {
      const key = t.dataset.examCfg;
      if (key === "excludeAudio") state.examConfig.excludeAudio = t.checked;
      else if (key === "count" || key === "minutes") state.examConfig[key] = Number(t.value);
      else state.examConfig[key] = t.value;
      saveState();
      renderApp();
      return;
    }
    if (t.dataset.action === "mistake-filter") {
      state.mistakeFilterModule = t.value;
      saveState();
      renderApp();
      return;
    }
    if (t.id === "import-json-file" && t.files && t.files[0]) {
      const reader = new FileReader();
      reader.onload = () => applyImportedJson(String(reader.result || ""));
      reader.readAsText(t.files[0]);
    }
  });

  document.addEventListener("click", (e) => {
    const target = e.target;
    if (!(target instanceof HTMLElement)) return;

    const stopEl = target.closest("[data-stop-prop]");
    const actionEl = target.closest("[data-action]");
    if (!actionEl) return;
    if (
      stopEl &&
      (actionEl.dataset.action === "close-passage-drawer" || actionEl.dataset.action === "close-backup-modal") &&
      actionEl !== target &&
      !target.closest("button[data-action]")
    ) {
      return;
    }

    const action = actionEl.dataset.action;

    switch (action) {
      case "toggle-corner-menu": {
        ui.cornerMenuOpen = !ui.cornerMenuOpen;
        if (ui.cornerMenuOpen) {
          ui.sidebarOpen = false;
          ui.passageDrawerOpen = false;
        }
        renderApp();
        break;
      }
      case "close-corner-menu": {
        ui.cornerMenuOpen = false;
        renderApp();
        break;
      }
      case "switch-mode": {
        state.mode = actionEl.dataset.mode || "practice";
        ui.sidebarOpen = false;
        ui.cornerMenuOpen = false;
        saveState();
        renderApp();
        window.scrollTo({ top: 0, behavior: "smooth" });
        break;
      }
      case "open-sidebar": {
        ui.sidebarOpen = true;
        ui.cornerMenuOpen = false;
        renderApp();
        break;
      }
      case "close-sidebar": {
        ui.sidebarOpen = false;
        renderApp();
        break;
      }
      case "select-module": {
        const mod = MODULES.find((m) => m.id === actionEl.dataset.modId);
        if (mod) {
          state.activeModuleId = mod.id;
          const secs = getVisibleSections(mod);
          state.activeSectionId = (secs[0] || mod.sections[0]).id;
          state.mode = "practice";
          saveState();
          renderApp();
        }
        break;
      }
      case "select-section": {
        state.activeModuleId = actionEl.dataset.modId || state.activeModuleId;
        state.activeSectionId = actionEl.dataset.secId || state.activeSectionId;
        state.mode = "practice";
        ui.sidebarOpen = false;
        ui.passageDrawerOpen = false;
        ui.cornerMenuOpen = false;
        saveState();
        renderApp();
        window.scrollTo({ top: 0, behavior: "smooth" });
        break;
      }
      case "toggle-hide-audio": {
        state.hideAudio = !state.hideAudio;
        saveState();
        renderApp();
        break;
      }
      case "toggle-tts": {
        state.enableTts = !state.enableTts;
        if (!state.enableTts) stopSpeech();
        saveState();
        renderApp();
        break;
      }
      case "toggle-focus-mode": {
        state.focusMode = !state.focusMode;
        saveState();
        renderApp();
        break;
      }
      case "tts": {
        speakEnglish(actionEl.dataset.tts || "");
        break;
      }
      case "font-inc": {
        state.readingFontScale = Math.min(1.35, state.readingFontScale + 0.08);
        saveState();
        renderApp();
        break;
      }
      case "font-dec": {
        state.readingFontScale = Math.max(0.85, state.readingFontScale - 0.08);
        saveState();
        renderApp();
        break;
      }
      case "font-reset": {
        state.readingFontScale = 1.0;
        saveState();
        renderApp();
        break;
      }
      case "open-passage-drawer": {
        ui.passageDrawerOpen = true;
        ui.cornerMenuOpen = false;
        renderApp();
        break;
      }
      case "close-passage-drawer": {
        ui.passageDrawerOpen = false;
        renderApp();
        break;
      }
      case "toggle-exam-nav": {
        ui.examNavMobileOpen = !ui.examNavMobileOpen;
        renderApp();
        break;
      }
      case "mcq-pick": {
        const storeName = actionEl.dataset.store;
        const qId = actionEl.dataset.qId;
        const val = actionEl.dataset.value;
        const store = getAnswerStore(storeName);
        if (actionEl.dataset.multi === "1") {
          const cur = new Set(Array.isArray(store[qId]) ? store[qId] : []);
          if (cur.has(val)) cur.delete(val);
          else cur.add(val);
          store[qId] = Array.from(cur);
        } else {
          store[qId] = val;
        }
        clearCheckedForQuestion(qId, storeName);
        saveState();
        renderApp();
        break;
      }
      case "match-arm": {
        const qId = actionEl.dataset.qId;
        ui.matchingArmedQId = ui.matchingArmedQId === qId ? null : qId;
        renderApp();
        break;
      }
      case "match-pool-pick": {
        const exId = actionEl.dataset.exId;
        const val = actionEl.dataset.value;
        const entry = EXERCISE_INDEX.get(exId);
        if (!entry) break;
        let targetQId = ui.matchingArmedQId;
        if (!targetQId || !entry.ex.questions.some((q) => q.id === targetQId)) {
          const firstEmpty = entry.ex.questions.find((q) => !state.practiceAnswers[q.id]);
          targetQId = firstEmpty ? firstEmpty.id : entry.ex.questions[0].id;
        }
        state.practiceAnswers[targetQId] = val;
        ui.matchingArmedQId = null;
        delete state.practiceChecked[exId];
        saveState();
        renderApp();
        break;
      }
      case "word-add": {
        const storeName = actionEl.dataset.store;
        const qId = actionEl.dataset.qId;
        const idx = Number(actionEl.dataset.idx);
        const store = getAnswerStore(storeName);
        const cur = Array.isArray(store[qId]) ? [...store[qId]] : [];
        if (!cur.includes(idx)) cur.push(idx);
        store[qId] = cur;
        clearCheckedForQuestion(qId, storeName);
        saveState();
        renderApp();
        break;
      }
      case "word-remove": {
        const storeName = actionEl.dataset.store;
        const qId = actionEl.dataset.qId;
        const store = getAnswerStore(storeName);
        const cur = Array.isArray(store[qId]) ? [...store[qId]] : [];
        cur.splice(Number(actionEl.dataset.pos), 1);
        store[qId] = cur;
        clearCheckedForQuestion(qId, storeName);
        saveState();
        renderApp();
        break;
      }
      case "word-clear":
      case "step-clear": {
        const storeName = actionEl.dataset.store;
        const qId = actionEl.dataset.qId;
        delete getAnswerStore(storeName)[qId];
        clearCheckedForQuestion(qId, storeName);
        saveState();
        renderApp();
        break;
      }
      case "step-toggle": {
        const storeName = actionEl.dataset.store;
        const qId = actionEl.dataset.qId;
        const key = actionEl.dataset.key;
        const store = getAnswerStore(storeName);
        const cur = Array.isArray(store[qId]) ? [...store[qId]] : [];
        const pos = cur.indexOf(key);
        if (pos !== -1) cur.splice(pos, 1);
        else cur.push(key);
        store[qId] = cur;
        clearCheckedForQuestion(qId, storeName);
        saveState();
        renderApp();
        break;
      }
      case "tf-pick": {
        const storeName = actionEl.dataset.store;
        const qId = actionEl.dataset.qId;
        const store = getAnswerStore(storeName);
        const prev = store[qId] && typeof store[qId] === "object" ? store[qId] : { correction: "" };
        store[qId] = { isTrue: actionEl.dataset.tf === "true", correction: prev.correction || "" };
        clearCheckedForQuestion(qId, storeName);
        saveState();
        renderApp();
        break;
      }
      case "prefill": {
        const storeName = actionEl.dataset.store;
        const qId = actionEl.dataset.qId;
        getAnswerStore(storeName)[qId] = actionEl.dataset.text || "";
        clearCheckedForQuestion(qId, storeName);
        saveState();
        renderApp();
        break;
      }
      case "classify-pick": {
        const storeName = actionEl.dataset.store;
        const qId = actionEl.dataset.qId;
        getAnswerStore(storeName)[qId] = actionEl.dataset.value;
        clearCheckedForQuestion(qId, storeName);
        saveState();
        renderApp();
        break;
      }
      case "token-toggle": {
        const storeName = actionEl.dataset.store;
        const qId = actionEl.dataset.qId;
        const tok = actionEl.dataset.token;
        const store = getAnswerStore(storeName);
        const cur = new Set(Array.isArray(store[qId]) ? store[qId] : []);
        if (cur.has(tok)) cur.delete(tok);
        else cur.add(tok);
        store[qId] = Array.from(cur);
        clearCheckedForQuestion(qId, storeName);
        saveState();
        renderApp();
        break;
      }
      case "ex-check": {
        const exId = actionEl.dataset.exId;
        const entry = EXERCISE_INDEX.get(exId);
        if (!entry) break;
        state.practiceChecked[exId] = true;
        state.practiceRevealed[exId] = false;
        for (const q of entry.ex.questions) {
          recordQuestionOutcome(q.id, evaluateQuestion(q, state.practiceAnswers[q.id], entry.ex));
        }
        saveState();
        renderApp();
        break;
      }
      case "ex-hint": {
        const exId = actionEl.dataset.exId;
        state.practiceHints[exId] = !state.practiceHints[exId];
        saveState();
        renderApp();
        break;
      }
      case "ex-reveal": {
        const exId = actionEl.dataset.exId;
        state.practiceRevealed[exId] = !state.practiceRevealed[exId];
        if (state.practiceRevealed[exId]) state.practiceChecked[exId] = false;
        saveState();
        renderApp();
        break;
      }
      case "ex-reset": {
        const exId = actionEl.dataset.exId;
        const entry = EXERCISE_INDEX.get(exId);
        if (!entry) break;
        delete state.practiceChecked[exId];
        delete state.practiceRevealed[exId];
        delete state.practiceHints[exId];
        for (const q of entry.ex.questions) delete state.practiceAnswers[q.id];
        saveState();
        renderApp();
        break;
      }
      case "toggle-model": {
        const exId = actionEl.dataset.exId;
        state.modelShown[exId] = !state.modelShown[exId];
        saveState();
        renderApp();
        break;
      }
      case "toggle-q-context": {
        const qId = actionEl.dataset.qId;
        ui.examContextOpen[qId] = !ui.examContextOpen[qId];
        renderApp();
        break;
      }
      case "exam-start": {
        startNewExam();
        break;
      }
      case "exam-flag": {
        if (!state.activeExam) break;
        const qId = actionEl.dataset.qId;
        state.activeExam.flags[qId] = !state.activeExam.flags[qId];
        saveState();
        renderApp();
        break;
      }
      case "exam-jump": {
        ui.examNavMobileOpen = false;
        renderApp();
        const el = document.getElementById("exam-q-" + actionEl.dataset.idx);
        if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
        break;
      }
      case "exam-submit": {
        if (!state.activeExam) break;
        const unanswered = state.activeExam.questionIds.filter((qId) => {
          const m = QUESTION_INDEX.get(qId);
          return m && !isAnswerNonEmpty(m.q, state.activeExam.answers[qId], m.ex);
        }).length;
        const msg =
          unanswered > 0
            ? `Còn ${unanswered} câu chưa trả lời. Xác nhận nộp bài ngay?`
            : "Xác nhận nộp bài và chấm điểm ngay?";
        if (confirm(msg)) submitActiveExam(false);
        break;
      }
      case "exam-cancel": {
        if (confirm("Hủy đề thi đang làm hiện tại?")) {
          if (ui.examTimerId) clearInterval(ui.examTimerId);
          ui.examTimerId = null;
          state.activeExam = null;
          saveState();
          renderApp();
        }
        break;
      }
      case "exam-new": {
        state.activeExam = null;
        saveState();
        renderApp();
        break;
      }
      case "mistake-check": {
        const qId = actionEl.dataset.qId;
        const meta = QUESTION_INDEX.get(qId);
        if (!meta) break;
        state.mistakeChecked[qId] = true;
        if (evaluateQuestion(meta.q, state.mistakePracticeAnswers[qId], meta.ex).isCorrect) {
          state.masteredQuestions[qId] = true;
        }
        saveState();
        renderApp();
        break;
      }
      case "mistake-remove": {
        const qId = actionEl.dataset.qId;
        delete state.mistakes[qId];
        delete state.mistakePracticeAnswers[qId];
        delete state.mistakeChecked[qId];
        saveState();
        renderApp();
        break;
      }
      case "mistake-clear-all": {
        if (confirm("Xóa toàn bộ các câu trong Sổ tay lỗi sai?")) {
          state.mistakes = {};
          state.mistakePracticeAnswers = {};
          state.mistakeChecked = {};
          saveState();
          renderApp();
        }
        break;
      }
      case "open-backup-modal": {
        ui.cornerMenuOpen = false;
        ui.backupModalOpen = true;
        renderApp();
        break;
      }
      case "close-backup-modal": {
        ui.backupModalOpen = false;
        renderApp();
        break;
      }
      case "download-json": {
        const box = document.getElementById("json-backup-box");
        const blob = new Blob([box ? box.value : JSON.stringify(state, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "voices-u1-u5-progress.json";
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        break;
      }
      case "import-json-text": {
        const box = document.getElementById("json-backup-box");
        if (box) applyImportedJson(box.value);
        break;
      }
      case "reset-all-progress": {
        if (confirm("CẢNH BÁO: Xóa toàn bộ tiến độ, lịch sử điểm thi và sổ tay lỗi sai?")) {
          if (ui.examTimerId) clearInterval(ui.examTimerId);
          ui.examTimerId = null;
          state = createDefaultState();
          ui.backupModalOpen = false;
          ui.cornerMenuOpen = false;
          saveState();
          renderApp();
        }
        break;
      }
    }
  });

  function applyImportedJson(rawJson) {
    try {
      const parsed = JSON.parse(rawJson);
      if (!parsed || typeof parsed !== "object") throw new Error("Invalid JSON");
      if (parsed.masteredQuestions) state.masteredQuestions = parsed.masteredQuestions;
      if (parsed.practiceAnswers) state.practiceAnswers = parsed.practiceAnswers;
      if (parsed.writingDrafts) state.writingDrafts = parsed.writingDrafts;
      if (parsed.writingChecks) state.writingChecks = parsed.writingChecks;
      if (parsed.mistakes) state.mistakes = parsed.mistakes;
      if (Array.isArray(parsed.examHistory)) state.examHistory = parsed.examHistory;
      ui.backupModalOpen = false;
      saveState();
      renderApp();
      alert("Đã khôi phục dữ liệu học tập thành công!");
    } catch (_err) {
      alert("Chuỗi JSON không hợp lệ. Vui lòng kiểm tra lại!");
    }
  }

  syncExamTimer();
  renderApp();
})();
