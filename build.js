/**
 * Build Script — Compiles modular data, CSS, SmartGrader, and App controller
 * into a single zero-dependency standalone `index.html` file.
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, "src", "data");
const MODULE_FILES = [
  "unit1.json",
  "unit2.json",
  "review1.json",
  "unit3.json",
  "unit4.json",
  "review2.json",
  "unit5.json"
];

const modules = MODULE_FILES.map((f) =>
  JSON.parse(fs.readFileSync(path.join(DATA_DIR, f), "utf8"))
);

// Escape '<' and '>' as Unicode escapes so HTML parser never misinterprets JSON content,
// while JSON.parse() restores exact characters 100% losslessly.
const safeJson = JSON.stringify(modules)
  .replace(/</g, "\\u003c")
  .replace(/>/g, "\\u003e")
  .replace(/\u2028/g, "\\u2028")
  .replace(/\u2029/g, "\\u2029");

const css = fs.readFileSync(path.join(ROOT, "src", "styles.css"), "utf8");
const graderJs = fs.readFileSync(path.join(ROOT, "src", "grader.js"), "utf8");
const appJs = fs.readFileSync(path.join(ROOT, "src", "app.js"), "utf8");

if (graderJs.includes("</script") || appJs.includes("</script")) {
  throw new Error("JS source must not contain literal </script");
}

const html = `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Voices U1–U5 | Ứng dụng Ôn tập & Kiểm tra Tương tác</title>
  <meta name="description" content="Ứng dụng ôn tập và kiểm tra tương tác tiếng Anh giáo trình Voices (Units 1–5 & Reviews 1–2) bám sát 100% đề cương và đáp án gốc." />
  <style>
${css}
  </style>
</head>
<body>
  <div id="app">
    <noscript>Vui lòng bật JavaScript trên trình duyệt để sử dụng ứng dụng ôn tập Voices U1–U5.</noscript>
  </div>

  <!-- Toàn bộ ngân hàng câu hỏi & đáp án (459 câu chấm tự động + 19 bài tự luyện) lưu an toàn chuẩn JSON -->
  <script type="application/json" id="exam-data">${safeJson}</script>

  <!-- Bộ chấm điểm thông minh (Smart Grader) & Ứng dụng tương tác -->
  <script>
${graderJs}
  </script>
  <script>
${appJs}
  </script>
</body>
</html>
`;

const outPath = path.join(ROOT, "index.html");
fs.writeFileSync(outPath, html, "utf8");

const sizeKb = (Buffer.byteLength(html, "utf8") / 1024).toFixed(1);
console.log(`Built standalone index.html successfully (${sizeKb} KB) at ${outPath}`);
