/* 파트너센터 공개·미공개 처리 창구 (직원 전용)
 *
 *  POST /api/portal-publish
 *    { versionIds: ["…"], publish: true|false, preview?: true }
 *    → { ok, results: [{ versionId, allow, reason, state }], counts: { 가능, 불가 } }
 *
 *  2026-12-21 「파이프라인 중심 제안서 공개 구조 개편」 최종 승인 지시서 §2.
 *
 *  이 창구가 있는 이유
 *    · 브라우저가 Firestore 에 공개 상태를 **직접 쓰지 못하게** 하기 위해서다.
 *      공개 기록(portal_publishes)은 보안 규칙에서 쓰기가 막혀 있고, 서버만 적는다.
 *    · 브라우저는 **발송본 번호와 공개/미공개** 두 가지만 보낸다.
 *      처리자·처리일시·발송완료·PDF 소유 정보는 서버가 직접 읽어 확인한다 (§51).
 *
 *  건드리지 않는 것
 *    · 발송 기록(sentAt·sentBy) · 발송일 · PDF 원본 · SHA-256 — 한 글자도 쓰지 않는다 (§134).
 *    · 기존 직원 로그인 방식 — 이미 쓰고 있는 직원 토큰을 그대로 확인만 한다 (§55).
 */
"use strict";

const { makeDeps, callerOf, send, bodyOf, guard } = require("./_lib/runtime.js");
const { makePdfStore } = require("./_lib/pdf-store.js");
const { decidePublish, publishRecord, checkRecord, STATE } = require("./_lib/portal-publish.js");
const { makeFirestoreRest } = require("./_lib/firestore-rest.js");

const PUBLISH_COLLECTION = "portal_publishes";
const VERSIONS_COLLECTION = "doc_versions";
const CLIENTS_COLLECTION = "clients";
const LINKS_DATABASE = "mfg-links";
const LINKS_COLLECTION = "client_links";
const MAX_IDS = 100;

/** 제작관리가 적어 두는 업체 연결 기록 — **다른 데이터베이스**다. 서버만 읽는다. */
function linksDb(getToken) {
  return makeFirestoreRest(
    process.env.GCP_PROJECT_ID,
    getToken,
    undefined,
    LINKS_DATABASE,
  );
}

/** 연결 기록 한 줄 → 판정이 쓰는 모양. 읽지 못했으면 undefined 를 그대로 올려 보낸다. */
function shapeLink(row) {
  if (row === undefined) return undefined;          // 읽지 못함
  if (!row) return null;                            // 연결 없음
  const stamp = Date.parse(String(row.updatedAt || row.linkedAt || "")) || 0;
  return { active: row.active === true, linkId: String(row.linkId || ""), updatedAt: stamp };
}

module.exports = guard(async (req, res) => {
  if (req.method !== "POST") return send(res, 405, { ok: false, message: "POST 로 불러 주세요." });

  /* ── 누가 부르는가 — 토큰으로만 가린다. 브라우저가 보낸 이름은 믿지 않는다 ── */
  const caller = await callerOf(req);
  if (!caller) return send(res, 401, { ok: false, message: "직원 로그인이 필요합니다." });

  const body = bodyOf(req);
  const want = body.publish === true;
  const preview = body.preview === true;
  const ids = [...new Set((Array.isArray(body.versionIds) ? body.versionIds : [])
    .map((s) => String(s || "").trim()).filter(Boolean))].slice(0, MAX_IDS);
  if (ids.length === 0) return send(res, 400, { ok: false, message: "발송본을 고르지 않았습니다." });

  const deps = makeDeps();
  const fsdb = deps.fsdb;
  const store = makePdfStore({ getAccessToken: deps.getAccessToken });
  const links = linksDb(deps.getAccessToken);
  const now = Date.now();
  const atText = new Date().toISOString();

  /* 같은 업체·같은 고객사를 여러 번 읽지 않는다 */
  const clientCache = new Map();
  const linkCache = new Map();

  const results = [];
  for (const versionId of ids) {
    let version = null;
    try { version = await fsdb.get(VERSIONS_COLLECTION, versionId); }
    catch (e) { results.push({ versionId, allow: false, reason: "발송본읽기실패", state: STATE.확인불가 }); continue; }

    const existing = await safe(() => fsdb.get(PUBLISH_COLLECTION, versionId), undefined);
    if (existing === undefined) {
      results.push({ versionId, allow: false, reason: "공개기록읽기실패", state: STATE.확인불가 });
      continue;
    }

    /* 미공개로 거두는 길은 아래 조회들을 거치지 않는다 — 빠르고, 막는 방향이라 안전하다 */
    let clientExists = null;
    let link;
    let pdfObject = null;
    const sentClientId = String(((version && version.snapshot) || {}).clientId || "").trim();

    if (want) {
      if (sentClientId) {
        if (clientCache.has(sentClientId)) clientExists = clientCache.get(sentClientId);
        else {
          clientExists = await safe(async () => !!(await fsdb.get(CLIENTS_COLLECTION, sentClientId)), null);
          clientCache.set(sentClientId, clientExists);
        }
        if (linkCache.has(sentClientId)) link = linkCache.get(sentClientId);
        else {
          link = shapeLink(await safe(() => links.get(LINKS_COLLECTION, sentClientId), undefined));
          linkCache.set(sentClientId, link);
        }
      }
      const path = String((version && version.sentPdfPath) || "").trim();
      if (path) pdfObject = await safe(() => store.stat(path), null);
    }

    const verdict = decidePublish({ caller, version, publish: want, existing, clientExists, link, pdfObject, now });
    results.push({ versionId, allow: verdict.allow, reason: verdict.reason, state: verdict.state });

    /* ── 미리 보기 — 세기만 하고 **아무것도 적지 않는다** (지시서 §132) ── */
    if (preview) continue;

    /* 막혔으면 **사유만** 남긴다. 공개 여부(publish)는 건드리지 않는다.
       이게 있어야 목록에 「연결 확인 필요 · 확인 불가」를 정확히 보여 줄 수 있다 (§113). */
    if (!verdict.allow) {
      if (want) {
        await safe(() => fsdb.patch(PUBLISH_COLLECTION, versionId,
          checkRecord({ caller, version, versionId, reason: verdict.reason, state: verdict.state, atText })), null);
      }
      continue;
    }
    if (verdict.reason === "이미미공개") continue;

    const record = publishRecord({ caller, version, versionId, publish: want, existing, link, atText });
    try {
      await fsdb.patch(PUBLISH_COLLECTION, versionId, record);
    } catch (e) {
      const i = results.length - 1;
      results[i] = { versionId, allow: false, reason: "저장실패", state: STATE.확인불가 };
      continue;
    }
    try {
      await deps.log({
        kind: "portal-publish", versionId, docId: String((version && version.docId) || ""),
        publish: want, by: caller.username, role: caller.role,
      });
    } catch (e) { /* 기록 실패가 업무를 막지 않는다 */ }
  }

  const 가능 = results.filter((r) => r.allow).length;
  return send(res, 200, {
    ok: true,
    preview,
    publish: want,
    results,
    counts: { 가능, 불가: results.length - 가능 },
  });
});

/** 실패하면 fallback 을 돌려준다 — "못 읽었다"와 "없다"를 섞지 않기 위한 자리 */
async function safe(fn, fallback) {
  try { return await fn(); } catch (e) { return fallback; }
}
