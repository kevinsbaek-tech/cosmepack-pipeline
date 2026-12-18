/* 발송용 제안서 PDF 만들기 — 서버에서 처리하는 부분
 *
 *  대표님 지시대로 **브라우저가 보낸 값을 믿지 않는다.**
 *    · 직원 토큰을 확인한다 (로그인한 직원만)
 *    · 고객사번호·금액·품목을 브라우저에서 받지 않는다 — 제안서 번호만 받아서
 *      **서버가 Firestore 에서 직접 읽는다**
 *    · 읽은 내용을 고객용 거르개(허용 목록)에 한 번 더 통과시킨 뒤 그린다
 *      → 원가·이익·공장 정보가 PDF 에 섞일 길이 없다
 *    · 그린 PDF 를 Storage 에 보관하고(덮어쓰기 금지) SHA-256 을 함께 돌려준다
 *      → 직원이 내려받은 파일과 보관본이 같은 파일임을 대조할 수 있다
 *
 *  ⚠️ 과거에 발송한 PDF 를 다시 만들지 않는다. 이 길은 **새 PDF 를 만들 때만** 쓴다.
 */
"use strict";

const crypto = require("crypto");
const { renderProposalHtml } = require("./proposal-pdf-template.js");

/** 보관 경로에 쓸 수 있는 꼴로 다듬는다 */
function slug(v, fallback) {
  const s = String(v == null ? "" : v).replace(/[^A-Za-z0-9_-]/g, "");
  return s || fallback;
}

/** 발송본 번호 — 한 제안서에서 여러 번 만들어도 서로 덮어쓰지 않는다 */
function newVersionId(now) {
  const t = (now ? new Date(now) : new Date()).toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);
  return "v" + t + "-" + crypto.randomBytes(4).toString("hex");
}

/**
 * @param {object} deps
 *   deps.getProposal(id)   서버가 Firestore 에서 직접 읽는다
 *   deps.scrub(doc)        고객용 허용 목록 거르개
 *   deps.renderPdf(html)   HTML 을 PDF 바이트로 (Chrome)
 *   deps.store             pdf-store 의 보관소
 *   deps.log(entry)        기록
 */
function makeProposalPdf(deps) {
  return async function createSentPdf({ proposalId, staff }, opts) {
    const o = opts || {};
    if (!staff || !staff.username) {
      return { ok: false, status: 401, message: "로그인이 필요합니다." };
    }
    const id = String(proposalId || "").trim();
    if (!id) return { ok: false, status: 400, message: "제안서를 지정해 주세요." };

    /* ① 브라우저가 아니라 **서버가** 제안서를 읽는다 */
    const raw = await deps.getProposal(id);
    if (!raw) return { ok: false, status: 404, message: "제안서를 찾을 수 없습니다." };

    /* ② 고객용 거르개를 한 번 더 통과시킨다 — 원가·이익·공장 정보가 들어갈 길을 막는다 */
    const doc = deps.scrub(raw);

    const clientId = slug(raw.clientId || raw.clientDocId, "");
    if (!clientId) {
      return { ok: false, status: 409, message: "이 제안서에 연결된 고객사가 없어 보관할 수 없습니다. 업체를 먼저 연결해 주세요." };
    }

    /* ③ 서버 양식으로 그린다 */
    const html = renderProposalHtml(Object.assign({}, doc, {
      issuedDate: doc.issuedDate || raw.issuedDate || raw.createdAt || "",
    }));
    const bytes = await deps.renderPdf(html);
    if (!bytes || !bytes.length) {
      return { ok: false, status: 500, message: "PDF 를 만들지 못했습니다. 잠시 뒤 다시 시도해 주세요." };
    }

    /* ④ 보관한다. 같은 이름이 이미 있으면 보관소가 거절한다 (덮어쓰기 금지) */
    const versionId = o.versionId || newVersionId(o.now);
    let saved;
    try {
      saved = await deps.store.save({
        clientId, proposalId: slug(id, "p"), versionId, bytes,
      });
    } catch (e) {
      return { ok: false, status: 409, message: (e && e.message) || "PDF 보관에 실패했습니다." };
    }

    /* ⑤ 보관된 것과 같은 바이트를 그대로 돌려준다 — 직원이 받는 파일 = 보관된 파일 */
    if (deps.log) {
      try {
        await deps.log({
          event: "sent_pdf_created", proposalId: id, clientId,
          versionId, path: saved.path, sha256: saved.sha256, size: saved.size,
          by: staff.username, at: o.now || Date.now(),
        });
      } catch (e) { /* 기록 실패가 발송을 막지는 않는다 */ }
    }

    return {
      ok: true, status: 200,
      versionId,
      path: saved.path,
      sha256: saved.sha256,
      size: saved.size,
      clientId,
      fileName: (doc.code || doc.proposalTitle || "제안서") + ".pdf",
      bytes,
    };
  };
}

module.exports = { makeProposalPdf, newVersionId, slug };
