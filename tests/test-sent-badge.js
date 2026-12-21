/* ✓ 발송본확정 배지 — 코드 자체를 검사한다.
 *
 *  대표님이 못 박으신 것
 *    · 실제로 확정되고 **PDF 원본 보관까지 끝난** 제안서에만 붙는다
 *    · 발송완료라는 이유만으로 붙이지 않는다
 *    · PDF 생성·보관이 실패한 건에는 붙지 않는다
 *    · 기존 상태 배지와 고객 열람 횟수는 그대로 둔다
 *    · 제안서마다 서버에 따로 묻지 않는다 (목록이 느려지면 안 된다)
 *    · 따로 등록하거나 기존 자료를 고쳐 넣지 않는다 — 있는 기록으로 저절로 붙는다
 */
"use strict";
const fs = require("fs");
const path = require("path");
const SRC = fs.readFileSync(path.join(__dirname, "..", "src", "app.jsx"), "utf8");

let pass = 0;
const fails = [];
const ok = (name, cond) => { if (cond) pass++; else fails.push(name); };

/* 목록 화면 안쪽만 떼어 본다 */
const 시작 = SRC.indexOf("function ProposalListView({");
ok("제안서 목록 화면을 찾았다", 시작 > 0);
const 목록 = SRC.slice(시작, SRC.indexOf("function InvoiceListView(", 시작));

/* ── 1. 어디서 데이터를 가져오는가 ─────────────────────────── */

const 추림 = 목록.slice(목록.indexOf("const 제안서연동상태"),
  목록.indexOf("const 제안서연동상태") + 2000);

ok("★발송본확정 목록을 만든다", 추림.length > 100);
ok("★★이미 들고 있는 docVersions 로만 계산한다 (서버에 더 묻지 않는다)",
  /useMemo\(/.test(추림) && /\[docVersions\]\)/.test(추림));
ok("★★제안서마다 따로 조회하지 않는다",
  !/fsGet|fetch\(|getDocs|onSnapshot|await /.test(추림));
ok("한 번만 계산하고 다시 쓴다 (목록이 느려지지 않는다)", /useMemo/.test(추림));
ok("★빠르게 찾을 수 있게 Set 으로 모은다", /new Set\(\)/.test(추림));

/* ── 2. 붙이는 조건 — 네 가지가 모두 있어야 한다 ─────────────── */

ok("★제안서 종류만 본다 (인보이스·계약서 발송본은 아니다)",
  /docKind[\s\S]{0,40}!==\s*"proposal"[\s\S]{0,20}continue/.test(추림));
ok("★★발송완료 기록을 본다", /sentAt/.test(추림));
ok("★★보관 경로를 본다", /sentPdfPath/.test(추림));
ok("★★보관 지문을 본다", /sentPdfSha256/.test(추림));
ok("★★발송완료만으로는 확정 배지가 붙지 않는다 — PDF 가 묶였을 때**만** 넣는다",
  /if \(pdf있음\) \{ 확정\.add\(docId\); continue; \}/.test(추림) &&
  (추림.match(/확정\.add\(/g) || []).length === 1 &&
  /sentPdfPath/.test(추림) && /sentPdfSha256/.test(추림));
ok("★공개 허락 여부를 보지 않는다 (파트너센터와 별개)",
  !/disclos|공개허락|portalEnabled/i.test(추림));

/* ── 2-2. 나머지 두 가지 상태 (지시서 §51~§61) ────────────── */

ok("★발송완료가 아직이면 '발송완료 필요' 로 모은다", /발송필요\.add\(docId\)/.test(추림));
ok("★★PDF 가 안 묶였을 때만 '보관 실패' 로 모은다", /보관실패\.add\(docId\)/.test(추림));
ok("★★과거 발송본을 보관 실패라고 하지 않는다 (지시서 §61)",
  /PDF_보관_시작일/.test(추림) && /확정일 >= PDF_보관_시작일/.test(추림));
ok("★★가르는 기준이 발송일이 아니라 **확정일** 이다",
  /const 확정일 = String\(v\.createdAt \|\| ""\)/.test(추림) &&
  !/발송\.slice\(0, 10\) >= PDF_보관_시작일/.test(추림));
ok("★★확정 시각을 읽지 못하면 실패라고 단정하지 않는다",
  /if \(확정일 && 확정일 >= PDF_보관_시작일\)/.test(추림));
ok("★보관 시작일이 실제 그날이다", /const PDF_보관_시작일 = "2026-12-19";/.test(SRC));
ok("★한 제안서에 여러 발송본이면 좋은 쪽이 이긴다",
  /for \(const id of 확정\)/.test(추림) && /발송필요\.delete\(id\)/.test(추림));

/* ── 3. 화면에 어떻게 붙는가 ──────────────────────────────── */

const 칸 = 목록.slice(목록.indexOf('<td className="px-3 py-3">\n          <div className="flex flex-col'),
  목록.indexOf('<td className="px-2 py-3 align-top"><ActionButtons'));

ok("★배지 글이 '✓ 발송본확정' 이다", /✓ 발송본확정/.test(칸));
ok("★있는 건에만 붙는다", /발송본확정된제안서\.has\(String\(p\.id\)\)/.test(칸));
ok("★연한 보라 바탕에 진한 보라 글씨다", /bg-violet-100/.test(칸) && /text-violet-700/.test(칸));
ok("★기존 상태 배지보다 작다",
  /text-\[10px\]/.test(칸) && 칸.indexOf("text-xs font-semibold rounded-full") > 0);
ok("★상태 배지 **아래** 가운데에 놓인다",
  /flex flex-col items-center/.test(칸) && 칸.indexOf("✓ 발송본확정") > 칸.indexOf("REVIEW_STATUS_LABELS"));
ok("무엇인지 알려 주는 설명이 붙어 있다", /title="발송본을 확정하고/.test(칸));

ok("★'PDF 보관 실패' 배지가 있다", /PDF 보관 실패/.test(칸) && /bg-rose-100/.test(칸));
ok("★'발송완료 필요' 배지가 있다", /발송완료 필요/.test(칸) && /bg-amber-100/.test(칸));
ok("★세 배지 모두 같은 칸 안에 세로로 놓인다",
  /flex flex-col items-center/.test(칸) &&
  칸.indexOf("PDF 보관 실패") > 칸.indexOf("REVIEW_STATUS_LABELS") &&
  칸.indexOf("발송완료 필요") > 칸.indexOf("REVIEW_STATUS_LABELS"));

/* ── 4. 기존 것을 건드리지 않았는가 ───────────────────────── */

ok("★★기존 상태 배지가 그대로다",
  /REVIEW_STATUS_COLORS\[reviewStatus\]/.test(칸) && /REVIEW_STATUS_LABELS\[reviewStatus\]/.test(칸));
ok("★★고객 열람 횟수 표시가 그대로다", /👁\{p\.viewCount\}/.test(칸));
ok("★★상태를 바꾸는 드롭다운이 그대로다", /onReviewStatusChange\(p, e\.target\.value\)/.test(칸));
ok("★★자동 전환 상태는 여전히 드롭다운으로 못 바꾼다",
  /REVIEW_STATUS_AUTO_ONLY\.includes\(reviewStatus\)/.test(칸));
ok("열 구성(제안번호·발송일시·고객사명·대표 제품명·총 제안금액·발송·승인 상태·관리)이 그대로다",
  (목록.match(/발송·승인 상태/g) || []).length >= 2 && /총 제안금액/.test(목록));
ok("★검색·정렬·업체별 모아보기가 그대로다",
  /const filtered = useMemo/.test(목록) && /const grouped = useMemo/.test(목록));

/* ── 5. 자료를 고쳐 넣지 않는가 ──────────────────────────── */

ok("★★배지를 붙이려고 자료를 쓰지 않는다 (읽기만 한다)",
  !/fsUpdate|fsAdd|fsSet|setDocVersions/.test(추림));
ok("★★옛 제안서에 표시를 심어 넣지 않는다 (있는 기록으로 판단한다)",
  !/migrat|일괄|backfill/i.test(추림));

console.log("");
console.log("발송본확정 배지 — 통과 " + pass + "건 / 실패 " + fails.length + "건");
if (fails.length) {
  for (const f of fails) console.log("  실패: " + f);
  process.exit(1);
}
console.log("이상 없음");
