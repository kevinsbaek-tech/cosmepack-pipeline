/* 되돌림 감지 시험 — 검사가 정말 잡아내는지 확인한다.
 *
 *  시험이 "통과"하는 것만으로는 검사가 살아 있다는 증거가 되지 않는다. 그래서 일부러 코드를
 *  되돌려 보고, 시험이 **실패하는지** 본다. 실패하지 않으면 그 검사는 비어 있는 것이다.
 *
 *  ⚠️ 운영 파일을 고치지 않는다. 임시 폴더에 복사해 거기서만 되돌린다.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.join(__dirname, "..");

function edit(dir, file, from, to) {
  const p = path.join(dir, file);
  const src = fs.readFileSync(p, "utf8");
  const n = src.split(from).length - 1;
  if (n !== 1) throw new Error(`되돌릴 자리를 ${n}군데 찾았다 (1군데여야 한다): ${from.slice(0, 60)}`);
  fs.writeFileSync(p, src.replace(from, to));
}

const MUTATIONS = [
  { name: "1 거래조건을 확정본에 넣지 않는다",
    apply: (d) => edit(d, "src/app.jsx", "    snap.terms = terms;", "") },
  { name: "2 인사말을 확정본에 넣지 않는다",
    apply: (d) => edit(d, "src/app.jsx", "    snap.greeting = greeting;", "") },
  { name: "3 일부러 비운 것을 기본 문구로 되메운다",
    apply: (d) => edit(d, "src/app.jsx",
      "    const terms = resolveDocTerms(d, false);",
      "    const terms = textLinesFilled(resolveDocTerms(d, false)) ? resolveDocTerms(d, false) : TERMS.slice();") },
  { name: "4 비운 사실을 표시로 남기지 않는다",
    apply: (d) => edit(d, "src/app.jsx", "    snap.termsBlank = !textLinesFilled(terms);", "    snap.termsBlank = false;") },
  { name: "5 문구 출처를 늘 '기본' 이라고 한다",
    apply: (d) => edit(d, "src/app.jsx", "    snap.termsSource = lineSource(terms, TERMS);", '    snap.termsSource = "기본";') },
  { name: "6 고객사 고유 ID 를 확정본에 넣지 않는다",
    apply: (d) => edit(d, "src/app.jsx", '    snap.clientId = String(d.clientId == null ? "" : d.clientId);', "") },
  { name: "7 작성일자에 오늘 날짜를 넣는다",
    apply: (d) => edit(d, "src/app.jsx",
      "  const created = String(d.createdAt == null ? \"\" : d.createdAt).trim();\n  if (created) return created.slice(0, 10);\n  return \"\";",
      "  return \"\";") },
  { name: "8 얼린 사본 화면에도 오늘 날짜를 찍는다",
    apply: (d) => edit(d, "src/app.jsx",
      '(resolveIssuedDate(data) || (data.frozen ? "-" : todayDisplay()))',
      "todayDisplay()") },
  { name: "9 사진 상태를 늘 '보존' 이라고 한다",
    apply: (d) => edit(d, "src/app.jsx", '    snap.photoState = withImage > 0 ? "보존" : "원래없음";', '    snap.photoState = "보존";') },
  { name: "10 용량 초과로 사진을 뺐다는 사실을 남기지 않는다",
    apply: (d) => edit(d, "src/app.jsx", '      if (snapshot.snapshotVersion) stripped.photoState = "용량초과제외";', "") },
  { name: "11 사진을 뺀 뒤 장수를 0 으로 다시 센다",
    apply: (d) => edit(d, "src/app.jsx",
      '      if (snapshot.snapshotVersion) stripped.photoState = "용량초과제외";',
      '      if (snapshot.snapshotVersion) stripped.photoState = "용량초과제외";\n      stripped.photoCount = 0;') },
  { name: "12 인보이스 확정본에도 새 칸을 붙인다",
    apply: (d) => edit(d, "src/app.jsx", '      isProposal: (docKind || "invoice") === "proposal",', "      isProposal: true,") },
  { name: "13 제안서 발송 모달에 지금 화면의 문구를 넘기지 않는다",
    apply: (d) => edit(d, "src/app.jsx",
      "          proposal={{ ...data, items, greeting, terms, supplier, validUntil, clientName, code }}",
      "          proposal={{ ...data, items }}") },
  { name: "14 승인링크 발송 모달에 지금 화면의 문구를 넘기지 않는다",
    apply: (d) => edit(d, "src/app.jsx",
      "          invoice={{ ...data, items, greeting, terms, supplier, validUntil, clientName, code }}",
      "          invoice={{ ...data, items }}") },
  { name: "15 화면이 공용 해소 함수를 쓰지 않는다",
    apply: (d) => edit(d, "src/app.jsx",
      "    setTerms(resolveDocTerms(data, isInvoice));",
      "    setTerms(Array.isArray(data.terms) && data.terms.length ? data.terms.slice() : (isInvoice ? INVOICE_TERMS : TERMS));") },
  { name: "16 공급자 정보를 확정본에 넣지 않는다",
    apply: (d) => edit(d, "src/app.jsx", "    snap.supplier = {", "    snap.supplierUnused = {") },
  { name: "17 계좌번호까지 확정본에 넣는다",
    apply: (d) => edit(d, "src/app.jsx",
      '      tel: supplier.tel || "", fax: supplier.fax || "", brand: supplier.brand || "",',
      '      tel: supplier.tel || "", fax: supplier.fax || "", brand: supplier.brand || "", bank: supplier.bank || "",') },
  { name: "18 구조 버전을 적지 않는다",
    apply: (d) => edit(d, "src/app.jsx", "    snap.snapshotVersion = 2;", "") },
  { name: "19 수량별 선택견적 안내문을 얼리지 않는다",
    apply: (d) => edit(d, "src/app.jsx", "              ※ {data.altQuoteNotice || ALT_QUOTE_NOTICE}", "              ※ {ALT_QUOTE_NOTICE}") },
  { name: "20 과세조건을 확정본에 넣지 않는다",
    apply: (d) => edit(d, "src/app.jsx", '    snap.taxMode = "exclusive";', "") },
  { name: "21 빈 문자열만 있어도 문구가 있다고 본다",
    apply: (d) => edit(d, "src/app.jsx",
      '  return Array.isArray(arr) && arr.some((x) => String(x == null ? "" : x).trim() !== "");',
      "  return Array.isArray(arr);") },
  { name: "22 발송본 열람 화면이 얼린 사본임을 표시하지 않는다",
    apply: (d) => edit(d, "src/app.jsx", ', frozen: true };', " };") },
  /* ✓ 발송본확정 배지 */
  { name: "B1 발송완료라는 이유만으로 배지를 붙인다 (PDF 보관을 보지 않는다)",
    apply: (d) => edit(d, "src/app.jsx",
      "      if (pdf있음) { 확정.add(docId); continue; }",
      "      확정.add(docId); if (pdf있음) { continue; }") },
  { name: "B2 보관 지문을 확인하지 않는다",
    apply: (d) => edit(d, "src/app.jsx",
      'String(v.sentPdfSha256 || "").trim() !== ""', "true") },
  { name: "B3 인보이스 발송본에도 제안서 배지를 붙인다",
    apply: (d) => edit(d, "src/app.jsx",
      '      if (String(v && v.docKind || "") !== "proposal") continue;\n', "") },
  { name: "B4 배지를 모든 제안서에 붙인다",
    apply: (d) => edit(d, "src/app.jsx",
      "          {발송본확정된제안서.has(String(p.id)) && (", "          {true && (") },
  { name: "B5 고객 열람 횟수 표시를 없앤다",
    apply: (d) => edit(d, "src/app.jsx",
      '{Number(p.viewCount) > 0 && <span className="ml-1 font-normal opacity-70">👁{p.viewCount}</span>}', "") },
  { name: "B6 배지를 상태 배지 옆(가로)으로 옮긴다",
    apply: (d) => edit(d, "src/app.jsx",
      '<div className="flex flex-col items-center gap-1">', '<div className="flex flex-row items-center gap-1">') },
  { name: "B7 제안서마다 서버에 따로 묻는다 (목록이 느려진다)",
    apply: (d) => edit(d, "src/app.jsx",
      "    const 확정 = new Set();", "    const 확정 = new Set(); await fetch('/api/x');") },
  { name: "B8 옛 방식 미보관까지 'PDF 보관 실패' 라고 한다",
    apply: (d) => edit(d, "src/app.jsx",
      "      if (확정일 && 확정일 >= PDF_보관_시작일) 보관실패.add(docId);",
      "      보관실패.add(docId);") },
  { name: "B8-1 확정일이 아니라 발송일로 가른다 (확정은 전에, 발송만 뒤에 한 건을 잘못 센다)",
    apply: (d) => edit(d, "src/app.jsx",
      '      const 확정일 = String(v.createdAt || "").trim().slice(0, 10);',
      '      const 확정일 = 발송.slice(0, 10);') },
  { name: "B8-2 확정 시각을 못 읽어도 실패라고 단정한다",
    apply: (d) => edit(d, "src/app.jsx",
      "      if (확정일 && 확정일 >= PDF_보관_시작일) 보관실패.add(docId);",
      "      if (!확정일 || 확정일 >= PDF_보관_시작일) 보관실패.add(docId);") },
  { name: "B9 발송완료 필요 배지를 없앤다",
    apply: (d) => edit(d, "src/app.jsx", "      if (발송 === \"\") { 발송필요.add(docId); continue; }",
      "      if (발송 === \"\") { continue; }") },

];

const TESTS = ["tests/test-snapshot.js", "tests/test-sent-badge.js", "tests/test-sent-pdf-wiring.js"];

function runTests(dir) {
  for (const t of TESTS) {
    try {
      execFileSync(process.execPath, [t], { cwd: dir, stdio: "pipe" });
    } catch (e) {
      return t;            // 실패한 시험 = 되돌림을 잡아냈다
    }
  }
  return null;
}

/* 먼저 원본이 통과하는지 확인한다 — 원본이 실패하면 되돌림 시험은 의미가 없다 */
if (runTests(ROOT)) {
  console.log("원본 시험이 이미 실패한다. 먼저 그것부터 고쳐야 한다.");
  process.exit(1);
}

let caught = 0;
const survived = [];
for (const mu of MUTATIONS) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pipe-mut-"));
  try {
    fs.mkdirSync(path.join(dir, "src"));
    fs.copyFileSync(path.join(ROOT, "src/app.jsx"), path.join(dir, "src/app.jsx"));
    fs.mkdirSync(path.join(dir, "tests"));
    for (const f of fs.readdirSync(path.join(ROOT, "tests"))) {
      fs.copyFileSync(path.join(ROOT, "tests", f), path.join(dir, "tests", f));
    }
    mu.apply(dir);
    const failed = runTests(dir);
    if (failed) { caught++; console.log(`  잡아냈다: ${mu.name}  (${path.basename(failed)})`); }
    else { survived.push(mu.name); console.log(`  ⚠️ 놓쳤다: ${mu.name}`); }
  } catch (e) {
    survived.push(mu.name + " — 되돌리지 못함: " + (e && e.message));
    console.log(`  ⚠️ 되돌리지 못함: ${mu.name} (${e && e.message})`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

console.log(`\n되돌림 ${MUTATIONS.length}가지 / 문제 ${survived.length}건`);
console.log(survived.length ? "문제 있음 — 위 ⚠️ 항목을 지켜 주는 검사가 없다" : "이상 없음 — 검사를 되돌리면 모두 실패한다");
process.exit(survived.length ? 1 : 0);
