# Voices U1–U5 | Ứng dụng Ôn tập & Kiểm tra Tương tác

Ứng dụng web học tập (EdTech) tự chứa hoàn toàn trên trình duyệt, bám sát 100% nội dung đề cương **Voices Units 1–5 & Reviews 1–2** (trang 1–14) và đối chiếu chính xác với **Answer Key** (trang 15–18).

## Cách sử dụng ngay (Không cần cài đặt)
- Mở trực tiếp file **[index.html](./index.html)** bằng bất kỳ trình duyệt hiện đại nào (Chrome, Edge, Safari, Firefox) trên máy tính hoặc điện thoại.
- Dữ liệu tiến độ, bài viết nháp, đề thi đang làm dở và **Sổ tay lỗi sai** tự động lưu vào `localStorage` của trình duyệt (có tính năng **Xuất / Nhập file JSON** trong mục `💾 Dữ liệu`).

## Cấu trúc dự án Modular (Dành cho IDE)
- `index.html` — Bản đóng gói độc lập duy nhất (HTML5 + CSS3 + Vanilla JS + `<script type="application/json" id="exam-data">`).
- `src/data/` — Ngân hàng dữ liệu JSON chuẩn hóa cho 7 học phần (`unit1.json` → `unit5.json`, `review1.json`, `review2.json`): **39 chuyên mục, 103 bài tập, 459 câu hỏi chấm tự động + 19 bài tự luyện/viết**.
- `src/grader.js` — Bộ chấm điểm thông minh `SmartGrader` (`checkAnswer`).
- `src/styles.css` — Hệ thống giao diện Mobile-First, tương phản cao chuẩn WCAG AA.
- `src/app.js` — Bộ điều khiển 8 dạng bài tập, Practice Mode, Exam Mode, Mistakes Notebook và Web Speech API (TTS).
- `build.js` — Script đóng gói toàn bộ mã nguồn modular thành `index.html`.
- `tests/` — Bộ kiểm thử tự động kiểm tra toàn vẹn JSON, `SmartGrader` và cú pháp bundle.

## Lệnh phát triển & Kiểm thử
```powershell
node build.js
node --test tests/*.test.js
```
