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

  /* ── 2026-12-21 파트너센터 공개 구조 개편 ───────────────────────── */

  { name: "C1 발송완료 전에도 공개한다",
    apply: (d) => edit(d, "api/_lib/portal-publish.js",
      '  if (text(v.sentAt) === "") return deny("발송완료전", STATE.미공개);', "") },
  { name: "C2 PDF 원본이 없어도 공개한다",
    apply: (d) => edit(d, "api/_lib/portal-publish.js",
      '  if (!hasSentPdf(v)) return deny("PDF원본없음", STATE.미공개);', "") },
  { name: "C3 저장소를 못 읽었는데 있다고 본다",
    apply: (d) => edit(d, "api/_lib/portal-publish.js",
      '  if (pdf == null) return deny("PDF확인불가", STATE.확인불가);', "") },
  { name: "C4 발송 당시 고객사 ID 가 없어도 공개한다",
    apply: (d) => edit(d, "api/_lib/portal-publish.js",
      '  if (sentClientId === "") return deny("고객사ID없음", STATE.연결확인필요);', "") },
  { name: "C5 업체 목록을 못 읽었는데 있다고 본다",
    apply: (d) => edit(d, "api/_lib/portal-publish.js",
      "  if (p.clientExists == null) return deny(\"고객사확인불가\", STATE.확인불가);", "") },
  { name: "C6 파트너센터 연결을 보지 않는다",
    apply: (d) => edit(d, "api/_lib/portal-publish.js",
      '  if (link === null) return deny("연결없음", STATE.연결확인필요);', "") },
  { name: "C7 연결 정보를 못 읽었는데 정상이라고 본다",
    apply: (d) => edit(d, "api/_lib/portal-publish.js",
      '  if (link === undefined) return deny("연결확인불가", STATE.확인불가);', "") },
  { name: "C8 연결 정보가 아무리 낡아도 믿는다",
    apply: (d) => edit(d, "api/_lib/portal-publish.js",
      "  if (stamp <= 0 || now - stamp > LINK_STALE_MS) return deny(\"연결정보낡음\", STATE.확인불가);", "") },
  { name: "C9 공개 취소한 건을 일반 직원도 되살린다",
    apply: (d) => edit(d, "api/_lib/portal-publish.js",
      '  if (existing && existing.revoked === true && caller.role !== "admin") {', "  if (false) {") },
  { name: "C10 처리자를 브라우저가 보낸 값으로 적는다",
    apply: (d) => edit(d, "api/_lib/portal-publish.js",
      "  const by = text(p.caller && p.caller.username);", "  const by = text(p.by);") },
  { name: "C11 공개 취소 표시를 남기지 않는다 (거둔 건이 되살아난다)",
    apply: (d) => edit(d, "api/_lib/portal-publish.js",
      "    revoked: want ? false : (existing ? existing.revoked === true || existing.publish === true : false),",
      "    revoked: false,") },
  { name: "C12 창구가 토큰을 보지 않는다",
    apply: (d) => edit(d, "api/portal-publish.js",
      '  if (!caller) return send(res, 401, { ok: false, message: "직원 로그인이 필요합니다." });', "") },
  { name: "C13 미리 보기인데 기록을 적는다",
    apply: (d) => edit(d, "api/portal-publish.js", "    if (preview) continue;", "")  },
  { name: "C14 공개 기록을 발송본 문서에 적는다 (브라우저가 고칠 수 있게 된다)",
    apply: (d) => edit(d, "api/portal-publish.js",
      "      await fsdb.patch(PUBLISH_COLLECTION, versionId, record);",
      "      await fsdb.patch(VERSIONS_COLLECTION, versionId, record);") },
  { name: "C15 한 번에 처리할 건수를 제한하지 않는다",
    apply: (d) => edit(d, "api/portal-publish.js", ".slice(0, MAX_IDS)", "") },
  { name: "C16 보안 규칙에서 공개 기록 쓰기를 열어 준다",
    apply: (d) => edit(d, "test-auth/rules/final.rules",
      "    match /portal_publishes/{doc=**} {\n      allow read: if isStaff();\n      allow write: if false;",
      "    match /portal_publishes/{doc=**} {\n      allow read, write: if isStaff();") },
  { name: "C17 포괄 규칙에서 공개 기록을 빼지 않는다 (하나라도 허용하면 뚫린다)",
    apply: (d) => edit(d, "test-auth/rules/final.rules",
      "\n        && col != 'portal_publishes'", "") },
  { name: "C18 공개 기록을 못 받았는데 미공개라고 단정한다",
    apply: (d) => edit(d, "src/app.jsx",
      '    if (!loaded) { out.set(docId, { state: PORTAL_STATE.확인불가, versionId, reason: "공개기록미수신" }); continue; }', "") },
  { name: "C19 발송본이 바뀌어도 공개로 표시한다",
    apply: (d) => edit(d, "src/app.jsx",
      '        out.set(docId, { state: PORTAL_STATE.확인불가, versionId, reason: "발송본이바뀜" });\n        continue;',
      "        /* 지운다 */") },
  { name: "C20 기록이 없어도 공개로 본다 (아무 선택 없이 공개)",
    apply: (d) => edit(d, "src/app.jsx",
      '    out.set(docId, { state: PORTAL_STATE.미공개, versionId, reason: rec ? "미공개선택" : "선택없음" });',
      '    out.set(docId, { state: PORTAL_STATE.공개, versionId, reason: "선택없음" });') },
  { name: "C21 목록 상태를 제안서마다 서버에 묻는다",
    apply: (d) => edit(d, "src/app.jsx",
      "  const 파트너센터상태 = useMemo(", "  const 파트너센터상태 = (await fetch('/api/x'), ((") },
  { name: "C22 발송 팝업에서 공개 선택 없이도 기록한다",
    apply: (d) => edit(d, "src/app.jsx",
      '              if (portalChoice === "") { setSendErr("④ 파트너센터 공개 여부를 먼저 골라 주세요."); return; }', "") },
  { name: "C24 일괄 처리 전에 건수를 보여 주지 않는다",
    apply: (d) => edit(d, "src/app.jsx",
      "      const pre = await callPortalPublish(ids, publish, true);",
      "      const pre = { ok: true, counts: { 가능: 0, 불가: 0 }, results: [] };") },
  { name: "C25 임시 업체 번호를 알아보지 못한다",
    apply: (d) => edit(d, "src/app.jsx",
      "  return /^[0-9]+(\\.[0-9]+)?$/.test(v);", "  return false;") },
  { name: "C26 고객사 ID 가 없어도 발송본을 확정한다",
    apply: (d) => edit(d, "src/app.jsx",
      '    return { ok: false, code: "고객사ID없음", message:', '    return { ok: true, code: "고객사ID없음", message:') },
  { name: "C27 없는 업체를 가리켜도 확정한다",
    apply: (d) => edit(d, "src/app.jsx",
      '    return { ok: false, code: "고객사없음", message:', '    return { ok: true, code: "고객사없음", message:') },
  { name: "C28 이름과 번호가 어긋나도 확정한다",
    apply: (d) => edit(d, "src/app.jsx",
      '    return { ok: false, code: "이름불일치", message:', '    return { ok: true, code: "이름불일치", message:') },
  { name: "C29 업체 목록을 못 받았는데 없는 업체라고 막는다 (발송 자체가 막힌다)",
    apply: (d) => edit(d, "src/app.jsx",
      "  if (list.length === 0) return { ok: true };", "") },
  { name: "C30 확정 길목에서 고객사를 확인하지 않는다",
    apply: (d) => edit(d, "src/app.jsx",
      "      const 확인 = checkClientBeforeConfirm(doc, clientsList);",
      "      const 확인 = { ok: true };") },
  { name: "C31 업체를 새로 만들어도 임시 번호를 그대로 둔다",
    apply: (d) => edit(d, "src/app.jsx",
      "      const saved = await fsAdd(COLLECTIONS.clients, payload);",
      "      const saved = { id: 임시번호 };") },


  /* ══════════ 2026-12-22 업체 병합 정상화 ══════════ */
  { name: "D1 진행 중인 병합도 소유 관계로 인정한다",
    apply: (d) => edit(d, "api/_lib/client-merge.js",
      '    if (!row || row.status !== "완료") return cur;',
      "    if (!row) return cur;") },
  { name: "D2 순환 연결을 막지 않는다 (영영 돈다)",
    apply: (d) => edit(d, "api/_lib/client-merge.js",
      "    if (!next || seen.has(next)) return cur;      // 순환 — 더 가지 않는다",
      "    if (!next) return cur;") },
  { name: "D3 이미 병합된 업체를 또 병합한다",
    apply: (d) => edit(d, "api/_lib/client-merge.js",
      '    reasons.push("이미 병합된 업체입니다.");            // 중복 병합 차단 (§86)',
      "    void 0;") },
  { name: "D4 같은 옛 ID 를 다른 대표에도 붙인다",
    apply: (d) => edit(d, "api/_lib/client-merge.js",
      '      reasons.push("이 업체는 이미 다른 대표 업체로 병합되어 있습니다.");',
      "      void 0;") },
  { name: "D5 파트너센터 연결을 못 읽어도 병합을 진행한다",
    apply: (d) => edit(d, "api/_lib/client-merge.js",
      '      reasons.push("파트너센터 연결 상태를 읽지 못했습니다. 확인 전에는 병합하지 않습니다.");',
      "      void 0;") },
  { name: "D6 서로 다른 고객사에 연결된 업체를 그냥 병합한다",
    apply: (d) => edit(d, "api/_lib/client-merge.js",
      '      reasons.push("두 업체가 서로 다른 파트너센터 고객사에 연결되어 있습니다.");',
      "      void 0;") },
  { name: "D7 대표 업체의 정보를 보조 값으로 덮어쓴다",
    apply: (d) => edit(d, "api/_lib/client-merge.js",
      "      if (빈값(primary && primary[k]) && 빈값(filled[k]) && !빈값(c[k])) filled[k] = c[k];",
      "      if (!빈값(c[k])) filled[k] = c[k];") },
  { name: "D8 병합 상태를 처음부터 완료로 적는다",
    apply: (d) => edit(d, "api/_lib/client-merge.js",
      'status: text(p.status) || "진행중",',
      'status: text(p.status) || "완료",') },
  { name: "D9 관리자가 아니어도 병합할 수 있다",
    apply: (d) => edit(d, "api/client-merge.js",
      'caller.role !== "admin"',
      "false") },
  { name: "F1 제안서에 문서 안의 옛 숫자 번호를 넣는다 (413·474 가 생긴 경로)",
    apply: (d) => edit(d, "src/app.jsx",
      "                clientId: clientDocId(c), // 고객 관리 이력 연동",
      "                clientId: c.id, // 고객 관리 이력 연동") },
  { name: "F2 옛 숫자 id 칸이 문서 번호를 덮어쓰게 둔다",
    apply: (d) => edit(d, "src/app.jsx",
      "  return Object.assign({}, data, { id: id, _docId: id, legacyId: 옛번호 });",
      "  return Object.assign({ id: id }, data, { _docId: id, legacyId: 옛번호 });") },
  { name: "F2b 저장 전 문서 확인을 건너뛴다",
    apply: (d) => edit(d, "src/app.jsx",
      "  if (FS_DOCID_WINS.indexOf(collectionName) < 0) return;",
      "  return;") },
  { name: "F2c 업체 삭제 보호를 지나친다",
    apply: (d) => edit(d, "src/app.jsx",
      "    const 걸림 = clientDeleteBlockers(c);",
      "    const 걸림 = [];") },
  { name: "F2d 저장에 실패해도 화면을 바꾸고 넘어간다",
    apply: (d) => edit(d, "src/app.jsx",
      '        setToast("⚠️ 저장하지 못했습니다: " + ((e && e.message) || "알 수 없는 오류") + " 다시 시도해 주세요.");\n        return;',
      '        setToast("저장 실패");') },
  { name: "F3 숫자 id 도 번호로 받아들인다",
    apply: (d) => edit(d, "src/app.jsx",
      '  return typeof c.id === "string" ? c.id.trim() : "";',
      "  return String(c.id == null ? \"\" : c.id);") },
  { name: "F4 병합 창이 옛 숫자 번호를 서버에 보낸다",
    apply: (d) => edit(d, "src/app.jsx",
      "  const subIds = list.filter((c) => clientDocId(c) !== primaryId).map((c) => clientDocId(c)).filter(Boolean);",
      "  const subIds = list.filter((c) => c.id !== primaryId).map((c) => c.id);") },
  { name: "E1 과거 번호 연결을 관리자가 아니어도 할 수 있다",
    apply: (d) => edit(d, "api/client-alias.js",
      'if (caller.role !== "admin") {',
      "if (false) {") },
  { name: "G1 바꾸기 전 값을 적어 두지 않는다 (되돌릴 수 없게 된다)",
    apply: (d) => edit(d, "api/client-merge.js",
      "          before.push({",
      "          if (false) before.push({") },
  { name: "G2 고객사 번호가 없던 문서를 보조 업체였던 것처럼 적는다",
    apply: (d) => edit(d, "api/client-merge.js",
      "            전번호: row.clientId === undefined ? null : String(row.clientId || \"\"),",
      "            전번호: String(row.clientId || subId),") },
  { name: "G3 되돌리기가 병합 뒤 바뀐 문서까지 덮어쓴다 (나중 작업을 지운다)",
    apply: (d) => edit(d, "api/client-merge.js",
      "      if (지금번호 !== 대표 || 지금이름 !== 대표이름) {",
      "      if (false) {") },
  { name: "G4 되돌리기가 대응표를 지워 이력을 없앤다",
    apply: (d) => edit(d, "api/client-merge.js",
      '      { status: "되돌림", undoneAt: new Date().toISOString(), undoneBy: String(caller.username || ""),',
      '      { undoneAt: new Date().toISOString(), undoneBy: String(caller.username || ""),') },
  { name: "I1 삭제 창구가 관리자가 아니어도 지운다",
    apply: (d) => edit(d, "api/record-delete.js",
      'if (caller.role !== "admin") {',
      "if (false) {") },
  { name: "I2 참조를 못 읽어도 지운다",
    apply: (d) => edit(d, "api/record-delete.js",
      "  if (rows === undefined) return undefined;",
      "  if (rows === undefined) return 0;") },
  { name: "I3 걸린 것이 있어도 지운다",
    apply: (d) => edit(d, "api/record-delete.js",
      'if (!check.ok) return send(res, 409, { ok: false, message: "지울 수 없습니다.", check });',
      "if (false) return send(res, 409, { ok: false });") },
  { name: "I4 병합 이력이 있어도 지운다",
    apply: (d) => edit(d, "api/record-delete.js",
      '    더하기("이 업체로 병합된 이력", 병합된것, "이 업체를 대표로 하는 병합 이력");',
      "    void 병합된것;") },
  { name: "I5 파트너센터 연결을 보지 않는다",
    apply: (d) => edit(d, "api/record-delete.js",
      '    else if (link && link.active === true) reasons.push("파트너센터에 연결된 업체입니다");',
      "    else void link;") },
  { name: "I6 브라우저가 업체를 직접 지운다",
    apply: (d) => edit(d, "src/app.jsx",
      '      const r = await callRecordDelete("client", id, "업체관리에서 삭제");',
      '      const r = { ok: true };') },
  { name: "I7 규칙이 업체 삭제를 다시 연다",
    apply: (d) => edit(d, "test-auth/rules/final.rules",
      "    match /clients/{doc=**} {\n      allow read, create, update: if isStaff();\n      allow delete: if false;\n    }",
      "    match /clients/{doc=**} {\n      allow read, write: if isStaff();\n    }") },
  { name: "H4 공장 삭제 보호를 지나친다",
    apply: (d) => edit(d, "src/app.jsx",
      "    const 걸림 = factoryDeleteBlockers(f);",
      "    const 걸림 = [];") },
  { name: "H5 제품 삭제 보호를 지나친다",
    apply: (d) => edit(d, "src/app.jsx",
      "    const 걸림 = productDeleteBlockers(p);",
      "    const 걸림 = [];") },
  { name: "H1 충돌이 남아도 되돌리기를 완료로 처리한다",
    apply: (d) => edit(d, "api/client-merge.js",
      "    if (남은충돌 > 0) {",
      "    if (false) {") },
  { name: "H2 숫자로 저장된 번호를 빠뜨린다 (글자만 찾는다)",
    apply: (d) => edit(d, "api/client-alias.js",
      "    if (숫자번호 === null) return a;",
      "    return a;") },
  { name: "H3 한쪽을 못 읽어도 세었다고 한다",
    apply: (d) => edit(d, "api/client-alias.js",
      "    if (b === undefined) return undefined;",
      "    if (b === undefined) return a;") },
  { name: "E1b 관리자가 적어 넣은 번호를 근거 없이 그대로 믿는다",
    apply: (d) => edit(d, "api/client-alias.js",
      '    reasons.push("그 업체의 기록에서 이 과거 번호를 찾지 못했습니다. 근거 없이 잇지 않습니다.");',
      "    void 0;") },
  { name: "E1c 근거 확인이 아무 번호나 통과시킨다",
    apply: (d) => edit(d, "api/client-alias.js",
      '  const 근거일치 = !!client && 문서속번호 !== "" && 문서속번호 !== clientId && 문서속번호 === legacyId;',
      "  const 근거일치 = !!client;") },
  { name: "E2 지금 쓰이는 업체 번호도 과거 번호로 이어 버린다",
    apply: (d) => edit(d, "api/client-alias.js",
      '    reasons.push("그 번호는 지금 쓰이는 업체 번호입니다. 연결이 아니라 업체 병합으로 처리해 주세요.");',
      "    void 0;") },
  { name: "E3 한 번호를 두 업체로 이어도 막지 않는다",
    apply: (d) => edit(d, "api/client-alias.js",
      '    reasons.push("그 번호는 이미 다른 업체로 이어져 있습니다.");',
      "    void 0;") },
  { name: "E4 맞물려 도는 연결을 막지 않는다",
    apply: (d) => edit(d, "api/client-alias.js",
      '    reasons.push("서로 맞물려 돌아가는 연결입니다.");',
      "    void 0;") },
  { name: "E5 걸린 것이 있어도 그냥 적는다",
    apply: (d) => edit(d, "api/client-alias.js",
      'if (!check.ok) return send(res, 409, { ok: false, message: "연결할 수 없습니다.", check });',
      "if (false) return send(res, 409, { ok: false });") },
  { name: "E6 확인하기에서도 적어 버린다",
    apply: (d) => edit(d, "api/client-alias.js",
      "  if (preview) return send(res, 200, { ok: true, preview: true, legacyId, clientId, check });",
      "  if (false) return send(res, 200, { ok: true });") },
  { name: "E7 연결하면서 공개까지 바꾼다",
    apply: (d) => edit(d, "api/client-alias.js",
      "    await fsdb.patch(MERGES_COLLECTION, legacyId, record);",
      "    await fsdb.patch(MERGES_COLLECTION, legacyId, record);\n    await fsdb.patch(PUBLISHES, legacyId, { publish: true });") },
  { name: "D11 업체 번호를 문서 번호로 바로잡지 않는다 (옛 내부 번호로 병합한다)",
    apply: (d) => edit(d, "api/client-merge.js",
      "    doc.id = String(id);",
      "    doc.id = doc.id === undefined ? String(id) : String(doc.id);") },
  { name: "D12 대응표에 옛 내부 번호를 남기지 않는다",
    apply: (d) => edit(d, "api/_lib/client-merge.js",
      "    subLegacyId: text(p.sub && p.sub.legacyId),",
      "    subLegacyId: \"\",") },
  { name: "D10 보조 업체를 지워 버린다 (옛 잘못)",
    apply: (d) => edit(d, "api/client-merge.js",
      '      await fsdb.patch(CLIENTS, subId, { mergedInto: primaryId, mergedAt: atText, mergedBy: String(caller.username || "") });',
      "      await fsdb.remove(CLIENTS, subId);") },
];

/** 폴더를 통째로 베낀다 (없으면 조용히 넘어간다) */
function copyDir(from, to) {
  if (!fs.existsSync(from)) return;
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, e.name), b = path.join(to, e.name);
    if (e.isDirectory()) copyDir(a, b);
    else fs.copyFileSync(a, b);
  }
}

const TESTS = ["tests/test-snapshot.js", "tests/test-sent-badge.js", "tests/test-portal-publish.js", "tests/test-sent-pdf-wiring.js", "tests/test-client-merge.js"];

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
    /* 서버 창구와 보안 규칙도 함께 베낀다 — 공개 구조 시험이 그 파일들을 읽는다
       (2026-12-21 공개 구조 개편). node_modules 는 베끼지 않는다 — 시험이 쓰지 않는다. */
    copyDir(path.join(ROOT, "api"), path.join(dir, "api"));
    copyDir(path.join(ROOT, "test-auth", "rules"), path.join(dir, "test-auth", "rules"));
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
