/* 발송용 제안서 PDF 만들기 (직원 전용)
 *
 *  POST /api/proposal-pdf   { proposalId }
 *    → { ok, versionId, path, sha256, size, fileName, pdfBase64 }
 *
 *  · 직원 토큰이 없으면 아무것도 하지 않는다
 *  · 고객사·금액·품목을 브라우저에서 받지 않는다 — 제안서 번호만 받아 서버가 직접 읽는다
 *  · 고객용 허용 목록 거르개를 한 번 더 통과시킨 뒤 서버 양식으로 그린다
 *  · Storage 에 보관(덮어쓰기 금지)하고, **보관한 그 바이트를 그대로** 돌려준다
 *    → 직원이 내려받는 파일과 보관본이 같은 파일이다 (sha256 으로 대조할 수 있다)
 */
"use strict";

const { makeDeps, callerOf, send, bodyOf, guard } = require("./_lib/runtime.js");
const { makePdfStore } = require("./_lib/pdf-store.js");
const { makeProposalPdf } = require("./_lib/proposal-pdf.js");
const { scrub } = require("./_lib/customer-api.js");

/* Chrome 은 요청이 올 때만 불러온다 — 다른 길(로그인 등)이 이 꾸러미에 묶이지 않게 한다 */
async function renderPdf(html) {
  const chromium = require("@sparticuz/chromium");
  const puppeteer = require("puppeteer-core");
  /* 바깥으로 나가지 않는다: 양식 안에는 data: 그림만 들어 있다 */
  const browser = await puppeteer.launch({
    args: chromium.args,
    defaultViewport: chromium.defaultViewport,
    executablePath: await chromium.executablePath(),
    headless: chromium.headless,
  });
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: "load", timeout: 30000 });
    const pdf = await page.pdf({
      format: "A4", printBackground: true, preferCSSPageSize: true,
    });
    return Buffer.from(pdf);
  } finally {
    try { await browser.close(); } catch (e) { /* 닫기 실패가 결과를 바꾸지는 않는다 */ }
  }
}

module.exports = guard(async (req, res) => {
  if (req.method !== "POST") return send(res, 405, { ok: false, message: "허용되지 않은 방식" });
  const caller = await callerOf(req);
  if (!caller) return send(res, 401, { ok: false, message: "로그인이 필요합니다." });

  const deps = makeDeps();
  const store = makePdfStore({ getAccessToken: deps.getAccessToken });
  const create = makeProposalPdf({
    getProposal: (id) => deps.fsdb.get("proposals", id),
    scrub,
    renderPdf,
    store,
    log: deps.log,
  });

  const body = bodyOf(req) || {};
  const r = await create({ proposalId: body.proposalId, staff: caller });
  if (!r.ok) return send(res, r.status, { ok: false, message: r.message });

  /* 보관한 바이트를 그대로 내려보낸다 */
  return send(res, 200, {
    ok: true,
    versionId: r.versionId,
    path: r.path,
    sha256: r.sha256,
    size: r.size,
    clientId: r.clientId,
    fileName: r.fileName,
    pdfBase64: r.bytes.toString("base64"),
  });
});
