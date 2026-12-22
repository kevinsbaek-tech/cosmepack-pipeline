/* 업체 상호 변경 창구 (관리자 전용)
 *
 *  POST /api/client-rename
 *    { clientId, name, reason, preview?: true }
 *    → { ok, oldName, newName, counts, results? }
 *
 *  2026-12-22 「운영 데이터 저장 안정성 최종 개선」 지시서 3항.
 *
 *  왜 서버로 옮겼는가
 *    업체 상호를 바꾸면 그 업체를 가리키는 제안서·인보이스·샘플·업무지시의 업체명도 함께
 *    바뀐다(연쇄 수정). 이 기능 자체는 필요하므로 **없애지 않는다.** 다만 여러 자료를 한꺼번에
 *    건드리는 작업이라, 브라우저가 아니라 **관리자 권한을 확인한 서버**에서 한다 (§63).
 *
 *  지키는 것
 *    · 바꾸기 전에 **대상과 영향 문서를 센다** (preview) — §55
 *    · 한 건씩 **지금 서버에 있는 값을 다시 읽어** 옛 이름일 때만 바꾼다 — §56·§58
 *      (그 사이 다른 직원이 고쳤으면 건드리지 않는다)
 *    · **업체명 칸만** 쓴다. 금액·수량·품목·진행 상태·고객사 ID 는 손대지 않는다 — §57
 *    · 하나라도 남거나 못 읽으면 **완료로 처리하지 않는다** — §60
 *    · 처리자·처리일시·결과를 기록에 남긴다 — §61
 *    · 발송본(doc_versions)·PDF·지문·공개 기록에는 한 글자도 쓰지 않는다
 */
"use strict";

const { makeDeps, callerOf, send, bodyOf, guard } = require("./_lib/runtime.js");
const { MOVE_LIMIT } = require("./_lib/client-merge.js");

const CLIENTS = "clients";

/** 업체명으로 연결된 모음들 — 어느 칸이 업체를 가리키는지 */
const RENAME_PLAN = [
  { collection: "proposals", label: "제안서" },
  { collection: "invoices", label: "인보이스" },
  { collection: "samples", label: "샘플인보이스" },
  { collection: "task_assignments", label: "업무지시" },
];

async function safe(fn, fallback) {
  try { return await fn(); } catch (e) { return fallback; }
}

/* 업체 문서 안에 남아 있는 옛 숫자 id 칸이 문서 번호를 덮어쓴다 — 제자리로 돌려놓는다 */
function 번호고정(doc, id) {
  if (!doc) return doc;
  doc.legacyId = doc.id === undefined ? null : String(doc.id);
  doc.id = String(id);
  return doc;
}

module.exports = guard(async (req, res) => {
  if (req.method !== "POST") return send(res, 405, { ok: false, message: "POST 로 불러 주세요." });

  const caller = await callerOf(req);
  if (!caller) return send(res, 401, { ok: false, message: "직원 로그인이 필요합니다." });
  /* ★ 여러 자료에 영향을 주는 작업이므로 관리자만 (§63) */
  if (caller.role !== "admin") {
    return send(res, 403, { ok: false, message: "업체 상호 변경은 관리자만 할 수 있습니다. (연결된 제안서·인보이스가 함께 바뀝니다)" });
  }

  const body = bodyOf(req);
  const preview = body.preview === true;
  const clientId = String(body.clientId || "").trim();
  const newName = String(body.name || "").trim();
  const reason = String(body.reason || "").trim();

  if (!clientId) return send(res, 400, { ok: false, message: "어느 업체인지 알려 주세요." });
  if (!newName) return send(res, 400, { ok: false, message: "새 상호를 적어 주세요." });
  if (/^[0-9]+(\.[0-9]+)?$/.test(clientId)) {
    return send(res, 400, { ok: false, message: "옛 임시 번호로는 업체를 찾지 못합니다. 화면을 새로고침한 뒤 다시 해 주세요." });
  }

  const deps = makeDeps();
  const fsdb = deps.fsdb;
  const atText = new Date().toISOString();

  const client = 번호고정(await safe(() => fsdb.get(CLIENTS, clientId), undefined), clientId);
  if (client === undefined) return send(res, 503, { ok: false, message: "업체를 읽지 못했습니다. 잠시 뒤 다시 해 주세요." });
  if (!client) return send(res, 404, { ok: false, message: "그 업체를 찾지 못했습니다." });
  if (client.mergedInto) {
    return send(res, 409, { ok: false, message: "병합되어 더 이상 쓰지 않는 업체입니다. 대표 업체에서 고쳐 주세요." });
  }

  const oldName = String(client.name == null ? "" : client.name).trim();
  if (oldName === newName) {
    return send(res, 400, { ok: false, message: "지금 상호와 같습니다. 바꿀 것이 없습니다." });
  }

  /* ── ① 영향 문서를 센다 (§55) ── */
  const counts = {};
  const rowsByPlan = {};
  let 셀수없음 = false;
  for (const plan of RENAME_PLAN) {
    const rows = oldName
      ? await safe(() => fsdb.findAllBy(plan.collection, "clientName", oldName, MOVE_LIMIT), undefined)
      : [];
    if (rows === undefined) { 셀수없음 = true; counts[plan.label] = null; continue; }
    rowsByPlan[plan.collection] = rows;
    counts[plan.label] = rows.length;
  }
  if (셀수없음) {
    return send(res, 503, { ok: false, message: "함께 바뀔 자료를 모두 세지 못했습니다. 잠시 뒤 다시 해 주세요.", counts });
  }

  /* 같은 이름을 쓰는 **다른 업체**가 있으면 그 자료까지 끌려온다 — 미리 알린다 */
  const 같은이름 = oldName
    ? await safe(() => fsdb.findAllBy(CLIENTS, "name", oldName, 20), [])
    : [];
  const 겹침 = (같은이름 || []).filter((c) => String(c.id) !== clientId && !c.mergedInto).length;

  if (preview) {
    return send(res, 200, {
      ok: true, preview: true, clientId, oldName, newName, counts,
      sameNameOthers: 겹침,
      note: 겹침 > 0
        ? "같은 이름을 쓰는 다른 업체가 " + 겹침 + "곳 있습니다. 그 업체의 자료도 함께 바뀝니다. 먼저 병합을 검토해 주세요."
        : "",
    });
  }

  if (reason.length < 2) {
    return send(res, 400, { ok: false, message: "상호를 바꾸는 이유를 적어 주세요.", counts });
  }

  /* ── ② 업체 문서부터 바꾼다 ── */
  const 업체저장 = await safe(() => fsdb.patch(CLIENTS, clientId, {
    name: newName,
    nameChangedAt: atText,
    nameChangedBy: String(caller.username || ""),
    nameBefore: oldName,
  }), undefined);
  if (업체저장 === undefined) {
    return send(res, 503, { ok: false, message: "업체 상호를 저장하지 못했습니다. 아무것도 바꾸지 않았습니다.", counts });
  }

  /* ── ③ 연결된 자료를 한 건씩 — **지금 값을 다시 읽어** 옛 이름일 때만 바꾼다 (§56·§58) ── */
  const results = { 바꿈: 0, 건너뜀: 0, 못읽음: 0, 상세: [] };
  for (const plan of RENAME_PLAN) {
    const rows = rowsByPlan[plan.collection] || [];
    for (const row of rows.slice(0, MOVE_LIMIT)) {
      const now = await safe(() => fsdb.get(plan.collection, row.id), undefined);
      if (now === undefined) { results.못읽음 += 1; continue; }
      if (!now) { results.건너뜀 += 1; continue; }
      const 지금이름 = String(now.clientName == null ? "" : now.clientName).trim();
      if (지금이름 !== oldName) {
        /* 그 사이 다른 직원이 고쳤다 — 덮어쓰지 않는다 */
        results.건너뜀 += 1;
        results.상세.push({ 모음: plan.collection, 문서: String(row.id), 왜: "그 사이 다른 값으로 바뀌었습니다." });
        continue;
      }
      /* ⚠️ 업체명 칸만 쓴다 (§57) */
      const done = await safe(() => fsdb.patch(plan.collection, row.id, { clientName: newName }), undefined);
      if (done === undefined) { results.못읽음 += 1; continue; }
      results.바꿈 += 1;
    }
  }

  const 남음 = results.건너뜀 + results.못읽음;
  await safe(() => deps.log({
    kind: "client-rename", clientId, oldName, newName, by: caller.username,
    reason, changed: results.바꿈, skipped: results.건너뜀, unread: results.못읽음, at: atText,
  }), null);

  /* ── ④ 하나라도 남으면 **완료로 처리하지 않는다** (§60) ── */
  if (남음 > 0) {
    return send(res, 200, {
      ok: false, 완료: false, clientId, oldName, newName, counts,
      message: "업체 상호는 바꿨지만 함께 바꾸지 못한 자료가 " + 남음 + "건 있습니다. 확인한 뒤 다시 실행해 주세요.",
      바꿈: results.바꿈, 건너뜀: results.건너뜀, 못읽음: results.못읽음, 상세: results.상세.slice(0, 20),
    });
  }

  return send(res, 200, {
    ok: true, 완료: true, clientId, oldName, newName, counts,
    바꿈: results.바꿈, 건너뜀: 0, 못읽음: 0,
    처리자: String(caller.username || ""), 처리일시: atText,
  });
});
