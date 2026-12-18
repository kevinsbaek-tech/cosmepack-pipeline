/* 발송 PDF 보관소와 출력 양식 시험 (네트워크 없이 — fetch 를 가짜로 바꿔 끼운다)
 *
 *  대표님이 못 박으신 원칙이 코드로 지켜지는지 본다.
 *    · 보관한 PDF 를 덮어쓸 수 없다
 *    · SHA-256 을 함께 기록하고, 읽을 때 다시 재어 확인한다
 *    · 다른 고객사의 PDF 에 손댈 수 없다
 *    · 지우는 길이 아예 없다
 *    · 출력 양식은 서버가 들고 있고, 브라우저가 보낸 HTML·바깥 주소를 실행하지 않는다
 *
 *  돌리는 법:  node test-auth/tests/test-pdf-store.js
 */
"use strict";

const assert = require("assert");
const crypto = require("crypto");
const { makePdfStore, pdfPath, sha256Hex, pathBelongsToClient } = require("../../api/_lib/pdf-store.js");
const { renderProposalHtml, safeImage } = require("../../api/_lib/proposal-pdf-template.js");

let pass = 0;
const fails = [];
async function ok(name, fn) {
  try { await fn(); pass++; }
  catch (e) { fails.push(name + " — " + ((e && e.message) || e)); }
}

function fakeFetch(handler) {
  const calls = [];
  const fn = async (url, opts) => {
    calls.push({ url: String(url), opts: opts || {} });
    const r = handler(String(url), opts || {}, calls.length);
    return {
      ok: r.status >= 200 && r.status < 300,
      status: r.status,
      json: async () => r.body || {},
      text: async () => JSON.stringify(r.body || {}),
      arrayBuffer: async () => (r.bytes || Buffer.alloc(0)),
    };
  };
  fn.calls = calls;
  return fn;
}
const store = (f) => makePdfStore({ getAccessToken: async () => "TOKEN-ZZ", fetch: f, bucket: "zz-bucket" });
const PDF = Buffer.from("%PDF-1.7\n코스메팩 제안서 견본\n%%EOF");

(async () => {
  /* ═══════ 1. 보관 ═══════ */
  await ok("1 새 PDF 를 보관하면 경로와 지문을 돌려준다", async () => {
    const f = fakeFetch(() => ({ status: 200, body: { generation: "17" } }));
    const r = await store(f).save({ clientId: "C1", proposalId: "P1", versionId: "V1", bytes: PDF });
    assert.equal(r.path, "sent-pdf/C1/P1/V1.pdf");
    assert.equal(r.sha256, crypto.createHash("sha256").update(PDF).digest("hex"));
    assert.equal(r.size, PDF.length);
    assert.equal(r.generation, "17");
  });

  await ok("2 ★같은 발송본을 다시 올리면 거절한다 (덮어쓰기 금지)", async () => {
    const f = fakeFetch(() => ({ status: 412, body: {} }));   // ifGenerationMatch=0 이 걸렸을 때
    let 막힘 = false;
    try { await store(f).save({ clientId: "C1", proposalId: "P1", versionId: "V1", bytes: PDF }); }
    catch (e) { 막힘 = /덮어쓰지 않습니다/.test(e.message); }
    assert.ok(막힘, "덮어쓰기가 막히지 않았다");
  });

  await ok("3 ★덮어쓰기 금지 조건을 실제로 붙여 보낸다", async () => {
    const f = fakeFetch(() => ({ status: 200, body: {} }));
    await store(f).save({ clientId: "C1", proposalId: "P1", versionId: "V1", bytes: PDF });
    assert.ok(f.calls[0].url.indexOf("ifGenerationMatch=0") >= 0, "조건을 붙이지 않았다: " + f.calls[0].url);
    assert.equal(f.calls[0].opts.headers["content-type"], "application/pdf");
    assert.equal(f.calls[0].opts.headers.authorization, "Bearer TOKEN-ZZ");
  });

  await ok("4 빈 파일은 보관하지 않는다", async () => {
    const f = fakeFetch(() => ({ status: 200, body: {} }));
    let 막힘 = false;
    try { await store(f).save({ clientId: "C1", proposalId: "P1", versionId: "V1", bytes: Buffer.alloc(0) }); }
    catch (e) { 막힘 = true; }
    assert.ok(막힘);
    assert.equal(f.calls.length, 0, "빈 파일인데 서버로 보냈다");
  });

  /* ═══════ 2. 경로 장난 막기 ═══════ */
  await ok("5 ★경로에 장난을 칠 수 없다", () => {
    for (const 나쁜값 of ["../다른고객", "C1/../C2", "C 1", "C1?x=1", "", "a".repeat(81)]) {
      let 막힘 = false;
      try { pdfPath({ clientId: 나쁜값, proposalId: "P1", versionId: "V1" }); } catch (e) { 막힘 = true; }
      assert.ok(막힘, "막지 못한 값: " + JSON.stringify(나쁜값));
    }
    assert.equal(pdfPath({ clientId: "C-1_a", proposalId: "P1", versionId: "V1" }), "sent-pdf/C-1_a/P1/V1.pdf");
  });

  await ok("6 ★다른 고객사의 PDF 는 자기 것이 아니다", () => {
    assert.equal(pathBelongsToClient("sent-pdf/C1/P1/V1.pdf", "C1"), true);
    assert.equal(pathBelongsToClient("sent-pdf/C2/P1/V1.pdf", "C1"), false, "남의 PDF 를 자기 것이라 했다");
    assert.equal(pathBelongsToClient("sent-pdf/C10/P1/V1.pdf", "C1"), false, "앞글자만 같은 고객사를 통과시켰다");
    assert.equal(pathBelongsToClient("sent-pdf/C1/P1/V1.pdf.txt", "C1"), false);
    assert.equal(pathBelongsToClient("", "C1"), false);
  });

  /* ═══════ 3. 읽기와 무결성 ═══════ */
  await ok("7 보관된 PDF 를 읽어 온다", async () => {
    const f = fakeFetch(() => ({ status: 200, bytes: PDF }));
    const r = await store(f).read("sent-pdf/C1/P1/V1.pdf");
    assert.equal(r.size, PDF.length);
    assert.equal(r.sha256, sha256Hex(PDF));
  });

  await ok("8 ★내용이 바뀌었으면 내보내지 않는다", async () => {
    const f = fakeFetch(() => ({ status: 200, bytes: Buffer.from("%PDF-1.7 누가 바꿔치기함") }));
    let 막힘 = false;
    try { await store(f).read("sent-pdf/C1/P1/V1.pdf", sha256Hex(PDF)); }
    catch (e) { 막힘 = /무결성/.test(e.message); }
    assert.ok(막힘, "바뀐 파일을 그대로 내보냈다");
  });

  await ok("9 없는 PDF 는 없다고 알려 준다", async () => {
    const f = fakeFetch(() => ({ status: 404, body: {} }));
    assert.equal(await store(f).read("sent-pdf/C1/P1/없음.pdf"), null);
  });

  await ok("10 ★지우는 길이 아예 없다", () => {
    const s = store(fakeFetch(() => ({ status: 200, body: {} })));
    for (const 이름 of ["delete", "remove", "destroy", "erase", "unlink"]) {
      assert.equal(typeof s[이름], "undefined", "지우는 함수가 있다: " + 이름);
    }
  });

  /* ═══════ 4. 출력 양식 — 서버가 들고 있고, 받은 값은 글자로만 쓴다 ═══════ */
  await ok("11 ★브라우저가 보낸 태그가 살아나지 않는다", () => {
    const html = renderProposalHtml({
      clientName: '<script>alert(1)</script>',
      code: '"><img src=x onerror=alert(1)>',
      items: [{ productName: "<b>굵게</b>", notes: "</td></tr><script>bad()</script>" }],
    });
    assert.ok(html.indexOf("<script>alert(1)</script>") < 0, "스크립트가 그대로 들어갔다");
    /* 글자로 바뀌었는지가 핵심이다 — 태그로 살아나면 안 된다 */
    assert.ok(/&lt;img src=x onerror=alert\(1\)&gt;/.test(html), "글자로 바꿔 넣지 않았다");
    assert.ok(!/<img(?![^>]*src="data:image\/)/.test(html), "data: 가 아닌 img 태그가 살아났다");
    assert.ok(html.indexOf("&lt;script&gt;") >= 0, "글자로 바꿔 넣지 않았다");
    assert.ok(html.indexOf("<b>굵게</b>") < 0, "품명의 태그가 살아났다");
  });

  await ok("12 ★바깥 주소는 넣지 않는다 (서버가 바깥으로 나가지 않는다)", () => {
    for (const 나쁜값 of ["https://evil.example/x.png", "http://127.0.0.1:8080/secret",
                          "//evil.example/x.png", "file:///etc/passwd", "javascript:alert(1)",
                          "data:text/html,<script>bad()</script>"]) {
      assert.equal(safeImage(나쁜값), "", "통과시킨 값: " + 나쁜값);
    }
    const 좋은값 = "data:image/png;base64,iVBORw0KGgo=";
    assert.equal(safeImage(좋은값), 좋은값);

    const html = renderProposalHtml({
      supplierLogo: "https://evil.example/logo.png",
      items: [{ productName: "크림", image: "https://evil.example/p.png" }],
    });
    assert.ok(html.indexOf("evil.example") < 0, "바깥 주소가 양식에 들어갔다");
    assert.ok(html.indexOf("No Image") >= 0, "사진이 없을 때 자리를 비워 두지 않았다");
    assert.ok(!/<link|@import|src="https?:/.test(html), "바깥에서 불러오는 것이 남아 있다");
  });

  await ok("13 고객 문서에 필요한 내용이 그대로 찍힌다", () => {
    const html = renderProposalHtml({
      code: "P-2026-1219-01", clientName: "(주)에스켈코스메틱",
      issuedDate: "2026-12-19", validUntil: "2027-01-18",
      greeting: "안녕하십니까.\n코스메팩입니다.",
      terms: "계약금 30% / 중도금 40% / 잔금 30%",
      totalAmount: 10010000, vat: 1001000, grandTotal: 11011000,
      supplier: { company: "주식회사 비케이브로", ceo: "백상선", bizNo: "000-00-00000", tel: "02-000-0000" },
      items: [{ productName: "핸드크림 튜브용기 50ml", specSize: "50ml", material: "PE 2겹",
                quantity: 5000, unitPrice: 964, totalPrice: 4820000, notes: "실크 2도",
                image: "data:image/png;base64,iVBORw0KGgo=" }],
    });
    for (const 있어야할것 of ["제품공급제안서", "P-2026-1219-01", "(주)에스켈코스메틱", "貴下",
                              "2026-12-19", "2027-01-18", "안녕하십니까.", "코스메팩입니다.",
                              "거래조건", "계약금 30% / 중도금 40% / 잔금 30%",
                              "핸드크림 튜브용기 50ml", "50ml", "PE 2겹",
                              "5,000", "964", "4,820,000", "10,010,000", "1,001,000", "11,011,000",
                              "주식회사 비케이브로", "백상선", "000-00-00000", "02-000-0000",
                              "data:image/png;base64,iVBORw0KGgo="]) {
      assert.ok(html.indexOf(있어야할것) >= 0, "빠진 내용: " + 있어야할것);
    }
    assert.ok(html.indexOf("안녕하십니까.<br>코스메팩입니다.") >= 0, "인사말 줄바꿈이 살아 있지 않다");
  });

  await ok("14 ★원가·이익·공장 정보가 섞여 들어와도 찍히지 않는다", () => {
    const html = renderProposalHtml({
      clientName: "가나다",
      calcSnapshot: { unitCostKrw: 656.42, totalProfit: 1535313 },
      items: [{ productName: "크림", unitPrice: 964, totalPrice: 100,
                factory: "万美包装", wechatGroup: "万美-BKBRO", rmbCost: 3.2,
                link: "https://detail.1688.com/offer/123.html" }],
    });
    for (const 새면안될것 of ["656.42", "1535313", "万美包装", "万美-BKBRO", "1688.com", "3.2"]) {
      assert.ok(html.indexOf(새면안될것) < 0, "고객 문서에 찍혔다: " + 새면안될것);
    }
  });

  await ok("15 A4 세로 · 여백 8mm 12mm 를 그대로 쓴다", () => {
    const html = renderProposalHtml({ clientName: "가나다" });
    assert.ok(/@page\s*{\s*size:\s*A4 portrait;\s*margin:\s*8mm 12mm;/.test(html), "A4 설정이 다르다");
    assert.ok(html.indexOf("186mm") >= 0, "인쇄 폭이 기존과 다르다");
    assert.ok(/Noto Sans KR/.test(html) && /Noto Sans SC|Microsoft YaHei/.test(html), "한글·중문 글꼴 지정이 없다");
  });

  console.log("");
  console.log("발송 PDF 보관·출력 양식 — 통과 " + pass + "건 / 실패 " + fails.length + "건");
  if (fails.length) {
    for (const x of fails) console.log("  실패: " + x);
    process.exit(1);
  }
  console.log("이상 없음");
})();
