/**
 * Smart Grader Engine for Voices U1-U5 EdTech App
 * Handles normalization, contractions, multi-answer arrays, unordered sets/pairs,
 * subset picks, and True/False + Correction items without false negatives.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.SmartGrader = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  /**
   * Normalize English string for fair comparison:
   * - Trim & collapse multiple spaces
   * - Normalize curly apostrophes/quotes to straight ASCII
   * - Case-insensitive unless options.caseSensitive is true
   * - Remove space before punctuation (, . ? !)
   * - Strip optional trailing period/exclamation unless options.strictEndPunctuation is true
   */
  function normalizeText(str, options) {
    const opts = options || {};
    if (str === null || str === undefined) return "";
    let s = String(str);

    // Normalize apostrophes and quotes
    s = s
      .replace(/[\u2018\u2019\u02BC\u2032`´]/g, "'")
      .replace(/[\u201C\u201D\u201E]/g, '"')
      .replace(/[\u2013\u2014]/g, "-");

    // Collapse whitespace and trim
    s = s.replace(/\s+/g, " ").trim();

    // Remove accidental space before punctuation marks
    s = s.replace(/\s+([,.?!:;])/g, "$1");
    // Ensure single space after comma if missing (e.g. "Every morning,I" -> "Every morning, I")
    s = s.replace(/,([^\s])/g, ", $1");

    // Strip trailing period (and flexible ./! swap unless strictEndPunctuation)
    if (!opts.strictEndPunctuation) {
      s = s.replace(/[.!]+$/g, "").trim();
      // Also strip trailing '?' if question mark was already printed outside the blank
      if (opts.ignoreQuestionMark) {
        s = s.replace(/\?+$/g, "").trim();
      }
    }

    // If internal comma is not strictly tested, keep commas as-is by default,
    // or strip optional commas if opts.ignoreCommas is true
    if (opts.ignoreCommas) {
      s = s.replace(/,/g, "").replace(/\s+/g, " ").trim();
    }

    if (!opts.caseSensitive) {
      s = s.toLowerCase();
    }

    return s;
  }

  /**
   * Split user input (or array) into normalized tokens for unordered-set / pair matching
   */
  function toNormalizedList(input, options) {
    if (Array.isArray(input)) {
      return input
        .map((item) => normalizeText(item, options))
        .filter((x) => x.length > 0);
    }
    if (input === null || input === undefined) return [];
    const raw = String(input).trim();
    if (!raw) return [];
    // Split by comma, semicolon, slash, or standalone " and " if comma isn't used
    let parts;
    if (raw.includes(",") || raw.includes(";") || raw.includes("/")) {
      parts = raw.split(/[,;/]+/);
    } else if (/\band\b/i.test(raw) && (options && options.splitOnAnd)) {
      parts = raw.split(/\band\b/i);
    } else {
      parts = [raw];
    }
    return parts
      .map((item) => normalizeText(item, options))
      .filter((x) => x.length > 0);
  }

  /**
   * Core Smart Grader function: checkAnswer(userInput, acceptedAnswers, options)
   * Returns { isCorrect: boolean, isEmpty: boolean, normalizedUser: string, primaryAnswer: string }
   */
  function checkAnswer(userInput, acceptedAnswers, options) {
    const opts = options || {};
    const mode = opts.mode || "standard";
    const answers = Array.isArray(acceptedAnswers)
      ? acceptedAnswers
      : [acceptedAnswers];
    const primaryAnswer =
      opts.displayAnswer ||
      (answers.length > 0 && answers[0] !== undefined ? String(answers[0]) : "");

    // Mode 1: True/False + Correction (e.g., Unit 3 Reading Ex 3)
    if (mode === "tf-correct") {
      // userInput expected as { isTrue: boolean | null, correction: string }
      if (
        !userInput ||
        typeof userInput !== "object" ||
        (userInput.isTrue !== true && userInput.isTrue !== false)
      ) {
        return {
          isCorrect: false,
          isEmpty: true,
          normalizedUser: "",
          primaryAnswer
        };
      }
      const expectedTrue = Boolean(opts.expectedTrue);
      if (expectedTrue) {
        const ok = userInput.isTrue === true;
        return {
          isCorrect: ok,
          isEmpty: false,
          normalizedUser: userInput.isTrue ? "✓ Đúng (Correct)" : "✗ Sai (False)",
          primaryAnswer: "✓ Câu đúng (Correct)"
        };
      } else {
        // Must mark False AND provide a valid corrected sentence
        if (userInput.isTrue !== false) {
          return {
            isCorrect: false,
            isEmpty: false,
            normalizedUser: "✓ Đúng (Correct)",
            primaryAnswer
          };
        }
        const corrText = String(userInput.correction || "").trim();
        if (!corrText) {
          return {
            isCorrect: false,
            isEmpty: true,
            normalizedUser: "✗ Sai (chưa nhập câu sửa)",
            primaryAnswer
          };
        }
        const textCheck = checkAnswer(corrText, answers, {
          ...opts,
          mode: "standard"
        });
        return {
          isCorrect: textCheck.isCorrect,
          isEmpty: false,
          normalizedUser: "✗ Sai → " + corrText,
          primaryAnswer
        };
      }
    }

    // Mode 2: Unordered set / pair / multi-select / token-select
    if (mode === "unordered-set") {
      const userList = toNormalizedList(userInput, opts);
      if (userList.length === 0) {
        return {
          isCorrect: false,
          isEmpty: true,
          normalizedUser: "",
          primaryAnswer
        };
      }
      const userUnique = Array.from(new Set(userList)).sort();

      // Accepted answers can be:
      // - An array of required items (when opts.isTargetSet === true), OR
      // - Multiple alternative valid sets (array of arrays), OR comma-separated set string
      const candidateSets = opts.candidateSets
        ? opts.candidateSets
        : [answers];

      for (const cand of candidateSets) {
        const targetList = toNormalizedList(cand, opts);
        const targetUnique = Array.from(new Set(targetList)).sort();
        if (
          userUnique.length === targetUnique.length &&
          userUnique.every((val, idx) => val === targetUnique[idx])
        ) {
          return {
            isCorrect: true,
            isEmpty: false,
            normalizedUser: Array.isArray(userInput)
              ? userInput.join(", ")
              : String(userInput),
            primaryAnswer
          };
        }
      }

      return {
        isCorrect: false,
        isEmpty: false,
        normalizedUser: Array.isArray(userInput)
          ? userInput.join(", ")
          : String(userInput),
        primaryAnswer
      };
    }

    // Mode 3: Subset pick (e.g., "Find three ways of saying how much" from valid pool of 6)
    if (mode === "subset-pick") {
      const requiredCount = Number(opts.requiredCount || 3);
      const userList = toNormalizedList(userInput, opts);
      if (userList.length === 0) {
        return {
          isCorrect: false,
          isEmpty: true,
          normalizedUser: "",
          primaryAnswer
        };
      }
      const validPool = new Set(toNormalizedList(answers, opts));
      const userUnique = Array.from(new Set(userList));
      const allValid = userUnique.every((item) => validPool.has(item));
      const countOk = opts.allowMore
        ? userUnique.length >= requiredCount
        : userUnique.length === requiredCount;

      return {
        isCorrect: allValid && countOk,
        isEmpty: false,
        normalizedUser: Array.isArray(userInput)
          ? userInput.join(", ")
          : String(userInput),
        primaryAnswer
      };
    }

    // Mode 4: Ordered sequence (e.g., Step Ordering a-f -> ["a","c","e","d","b","f"])
    if (mode === "ordered-list") {
      const arr = Array.isArray(userInput) ? userInput : [];
      if (arr.length === 0) {
        return {
          isCorrect: false,
          isEmpty: true,
          normalizedUser: "",
          primaryAnswer
        };
      }
      const target = answers.map((x) => normalizeText(x, opts));
      const given = arr.map((x) => normalizeText(x, opts));
      const ok =
        given.length === target.length &&
        given.every((v, idx) => v === target[idx]);
      return {
        isCorrect: ok,
        isEmpty: false,
        normalizedUser: arr.join(" → "),
        primaryAnswer: answers.join(" → ")
      };
    }

    // Mode 5: Standard text / MCQ / Word Order / Rewrite / Inline Cloze
    const rawStr =
      userInput === null || userInput === undefined ? "" : String(userInput);
    if (rawStr.trim().length === 0) {
      return {
        isCorrect: false,
        isEmpty: true,
        normalizedUser: "",
        primaryAnswer
      };
    }

    const normUser = normalizeText(rawStr, opts);
    for (const acc of answers) {
      const normAcc = normalizeText(acc, opts);
      if (normUser === normAcc) {
        return {
          isCorrect: true,
          isEmpty: false,
          normalizedUser: rawStr.trim(),
          primaryAnswer
        };
      }
    }

    return {
      isCorrect: false,
      isEmpty: false,
      normalizedUser: rawStr.trim(),
      primaryAnswer
    };
  }

  return {
    normalizeText,
    toNormalizedList,
    checkAnswer
  };
});
