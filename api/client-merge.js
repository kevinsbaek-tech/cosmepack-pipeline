/* 업체 병합 창구 (관리자 전용)
 *
 *  POST /api/client-merge
 *    { primaryId, subIds:[...], reason, preview?: true }
 *    → { ok, checks:[{subId, subName, ok, reasons, compare, counts}], moved?, remaining? }
 *
 *  2026-12-22 「업체 병합 기능 정상화」 지시서 §90~§104.
 *
 *  ⚠️ 병합은 **서버에서 관리자 권한을 확인한 뒤에만** 한다 (§92).
 *  ⚠️ 브라우저는 대응표(client_merges)를 쓰지 못한다 — 보안 규칙으로 막혀 있고 여기서만 적는다 (§94).
 *  ⚠️ 일부만 옮긴 상태로 "완료"라고 적지 않는다 (§98).
 *  ⚠️ 중간에 실패하면 보조 업체의 연결을 **그대로 둔다** — 끊지 않는다 (§102).
 *  ⚠️ 다시 불러도 안전하다. 이미 옮긴 것은 다시 옮기지 않고, 남은 것만 이어서 옮긴다 (§100).
 *  ⚠️ 발송본(doc_versions)·PDF·공개 기록(portal_publishes)에는 **한 글자도 쓰지 않는다** (§108·§124).
 */
"use strict";

const { makeDeps, callerOf, send, bodyOf, guard } = require("./_lib/runtime.js");
const { makeFirestoreRest } = require("./_lib/firestore-rest.js");
const {
  MERGES_COLLECTION, MOVE_LIMIT,
  resolveClientId, compareClients, checkMerge, buildPrimaryPatch, mergeRecord,
} = require("./_lib/client-merge.js");

const CLIENTS = "clients";
const LINKS_DATABASE = "mfg-links";
const LINKS_COLLECTION = "client_links";

/** 옮길 자료 — 어느 모음의 어느 칸이 업체를 가리키는지 (운영 데이터 기준으로 확인한 목록) */
const MOVE_PLAN = [
  /* 제안서만 고객사 ID 칸을 가지고 있다. 이름과 ID 를 **둘 다** 맞춘다. */
  { collection: "proposals", byId: true, label: "제안서" },
  /* 아래 셋은 업체명으로만 연결돼 있다. 이름을 맞추고 ID 칸도 채워 둔다. */
  { collection: "invoices", byId: false, label: "인보이스" },
  { collection: "samples", byId: false, label: "샘플인보이스" },
  { collection: "task_assignments", byId: false, label: "업무지시" },
];

function linksDb(getToken) {
  return makeFirestoreRest(process.env.GCP_PROJECT_ID, getToken, undefined, LINKS_DATABASE);
}

async function safe(fn, fallback) {
  try { return await fn(); } catch (e) { return fallback; }
}

module.exports = guard(async (req, res) => {
  if (req.method !== "POST") return send(res, 405, { ok: false, message: "POST 로 불러 주세요." });

  const caller = await callerOf(req);
  if (!caller) return send(res, 401, { ok: false, message: "직원 로그인이 필요합니다." });
  /* ★ 업체 병합은 관리자만 (§41·§92). 일반 직원은 여기서 끝난다. */
  if (caller.role !== "admin") {
    return send(res, 403, { ok: false, message: "업체 병합은 관리자만 할 수 있습니다." });
  }

  const body = bodyOf(req);
  const preview = body.preview === true;

  /* ───────────────────────────────────────────────────────────
     되돌리기 — 병합으로 바꾼 **그 문서들만** 원래 값으로 돌려놓는다.
       ⚠️ 대응표만 지우는 것으로는 되돌아가지 않는다. 자료가 이미 바뀌어 있다.
       ⚠️ 병합 뒤에 사람이 다시 고친 문서는 **건드리지 않는다** (나중 작업을 지우지 않는다).
       ⚠️ 발송본·PDF·지문·발송일·공개 기록은 여기서도 손대지 않는다.
     ─────────────────────────────────────────────────────────── */
  if (body.undo === true) {
    const subId = String(body.subId || "").trim();
    if (!subId) return send(res, 400, { ok: false, message: "되돌릴 병합을 알려 주세요." });

    const deps2 = makeDeps();
    const fs2 = deps2.fsdb;
    const rec = await safe(() => fs2.get(MERGES_COLLECTION, subId), undefined);
    if (rec === undefined) return send(res, 503, { ok: false, message: "병합 기록을 읽지 못했습니다." });
    if (!rec) return send(res, 404, { ok: false, message: "병합 기록이 없습니다." });
    if (rec.kind === "과거번호연결") {
      return send(res, 400, { ok: false, message: "과거 번호 연결은 병합이 아닙니다. 되돌리기 대상이 아닙니다." });
    }
    const 목록 = Array.isArray(rec.before) ? rec.before : [];
    const 대표 = String(rec.primaryId || "");
    const 대표이름 = String(rec.primaryName || "");

    const plan = { 되돌림: 0, 건너뜀: 0, 못읽음: 0, 상세: [] };
    for (const b of 목록.slice(0, MOVE_LIMIT)) {
      const 모음 = String(b.모음 || ""), 문서 = String(b.문서 || "");
      if (!모음 || !문서) { plan.건너뜀 += 1; continue; }
      const cur = await safe(() => fs2.get(모음, 문서), undefined);
      if (cur === undefined) { plan.못읽음 += 1; continue; }
      if (!cur) { plan.건너뜀 += 1; plan.상세.push({ 모음, 문서, 왜: "문서가 없습니다" }); continue; }
      /* 지금 값이 **병합이 넣은 값 그대로**일 때만 되돌린다 */
      const 지금번호 = String(cur.clientId == null ? "" : cur.clientId);
      const 지금이름 = String(cur.clientName == null ? "" : cur.clientName);
      if (지금번호 !== 대표 || 지금이름 !== 대표이름) {
        plan.건너뜀 += 1;
        plan.상세.push({ 모음, 문서, 왜: "병합 뒤에 바뀌었습니다. 그대로 둡니다." });
        continue;
      }
      if (!preview) {
        const patch = {};
        if (b.전이름 !== null && b.전이름 !== undefined) patch.clientName = String(b.전이름);
        if (b.전번호 !== null && b.전번호 !== undefined) patch.clientId = String(b.전번호);
        if (Object.keys(patch).length) {
          const done = await safe(() => fs2.patch(모음, 문서, patch), undefined);
          if (done === undefined) { plan.못읽음 += 1; continue; }
        }
      }
      plan.되돌림 += 1;
    }

    if (preview) {
      return send(res, 200, { ok: true, preview: true, undo: true, subId,
        되돌릴건수: plan.되돌림, 건너뛸건수: plan.건너뜀, 못읽음: plan.못읽음, 상세: plan.상세.slice(0, 20),
        보조업체복구: true, 공개변화없음: true });
    }

    /* ★ 남은 충돌이 있으면 **되돌리기 완료로 처리하지 않는다** (지시서 6항).
          일부만 돌려놓고 보조 업체와 대응표만 옛 상태로 되돌리면,
          남은 문서가 대표 업체를 가리킨 채 고객사 연결이 다시 어긋난다.
       ⚠️ 이때 보조 업체의 '병합됨' 표시도 **풀지 않는다** — 상태가 서로 어긋나지 않게. */
    const 남은충돌 = plan.건너뜀 + plan.못읽음;
    if (남은충돌 > 0) {
      await safe(() => fs2.patch(MERGES_COLLECTION, subId,
        { status: "되돌리는중", undoTriedAt: new Date().toISOString(), undoTriedBy: String(caller.username || ""),
          undone: plan.되돌림, undoSkipped: plan.건너뜀, undoUnread: plan.못읽음 }), null);
      await safe(() => deps2.log({ kind: "client-merge-undo-partial", subId, by: caller.username,
        undone: plan.되돌림, skipped: plan.건너뜀 }), null);
      return send(res, 200, { ok: false, undo: true, subId, 완료: false,
        message: "되돌리지 못한 자료가 " + 남은충돌 + "건 있습니다. 확인한 뒤 다시 실행해 주세요. 업체는 병합 상태 그대로 두었습니다.",
        되돌림: plan.되돌림, 건너뜀: plan.건너뜀, 못읽음: plan.못읽음, 상세: plan.상세.slice(0, 20) });
    }

    /* 보조 업체를 목록에 다시 올린다 (지운 적이 없으므로 표시만 지우면 된다) */
    const 풀기 = await safe(() => fs2.patch(CLIENTS, subId, { mergedInto: "", mergedAt: "", mergedBy: "" }), undefined);
    if (풀기 === undefined) {
      return send(res, 503, { ok: false, undo: true, subId, 완료: false,
        message: "자료는 모두 되돌렸지만 업체 표시를 풀지 못했습니다. 다시 실행해 주세요.",
        되돌림: plan.되돌림 });
    }
    /* 대응표는 '되돌림' 으로 남긴다 — 지우지 않는다 (이력 보존) */
    await safe(() => fs2.patch(MERGES_COLLECTION, subId,
      { status: "되돌림", undoneAt: new Date().toISOString(), undoneBy: String(caller.username || ""),
        undone: plan.되돌림, undoSkipped: 0, undoUnread: 0 }), null);
    await safe(() => deps2.log({ kind: "client-merge-undo", subId, by: caller.username, undone: plan.되돌림 }), null);

    return send(res, 200, { ok: true, undo: true, subId, 완료: true,
      되돌림: plan.되돌림, 건너뜀: 0, 못읽음: 0 });
  }

  const primaryId = String(body.primaryId || "").trim();
  const reason = String(body.reason || "").trim();
  const subIds = [...new Set((Array.isArray(body.subIds) ? body.subIds : [])
    .map((s) => String(s || "").trim()).filter(Boolean))].filter((id) => id !== primaryId).slice(0, 20);
  if (!primaryId || subIds.length === 0) {
    return send(res, 400, { ok: false, message: "대표 업체와 병합할 업체를 골라 주세요." });
  }
  if (!preview && reason.length < 2) {
    return send(res, 400, { ok: false, message: "같은 업체라고 보는 근거를 적어 주세요." });
  }

  const deps = makeDeps();
  const fsdb = deps.fsdb;
  const links = linksDb(deps.getAccessToken);
  const atText = new Date().toISOString();

  /* 업체 문서 안에 **옛 임시 번호가 든 id 칸**이 남아 있다 (운영 271개 전부).
     읽어 온 객체의 id 를 그 칸이 덮어써서, 문서 번호와 다른 값이 들어온다.
     병합은 **문서 번호**로만 한다 — 읽자마자 제자리로 돌려놓는다. */
  function 번호고정(doc, id) {
    if (!doc) return doc;
    doc.legacyId = doc.id === undefined ? null : String(doc.id);
    doc.id = String(id);
    return doc;
  }

  /* ── 자료 읽기 ── */
  const primary = 번호고정(await safe(() => fsdb.get(CLIENTS, primaryId), undefined), primaryId);
  if (primary === undefined) return send(res, 503, { ok: false, message: "업체를 읽지 못했습니다." });

  /* 대응표 전체 — 순환·중복을 보려면 지금 있는 것을 다 알아야 한다 */
  const mergeRows = await safe(() => fsdb.findAllBy(MERGES_COLLECTION, "status", "완료", 500), undefined);
  if (mergeRows === undefined) return send(res, 503, { ok: false, message: "병합 이력을 읽지 못했습니다." });
  const merges = new Map(mergeRows.map((r) => [String(r.id), r]));

  async function linkOf(id) {
    const row = await safe(() => links.get(LINKS_COLLECTION, id), undefined);
    if (row === undefined) return undefined;          // 못 읽음
    if (!row) return null;                            // 연결 없음
    return { active: row.active === true, mfgClientId: String(row.mfgClientId || "") };
  }

  const linkMap = new Map();
  linkMap.set(primaryId, await linkOf(primaryId));

  const checks = [];
  const 통과 = [];
  for (const subId of subIds) {
    const sub = 번호고정(await safe(() => fsdb.get(CLIENTS, subId), undefined), subId);
    if (sub === undefined) {
      checks.push({ subId, subName: "", ok: false, reasons: ["업체를 읽지 못했습니다."] });
      continue;
    }
    linkMap.set(subId, await linkOf(subId));
    const verdict = checkMerge({ primary, sub, merges, links: linkMap });

    /* 옮길 자료가 몇 건인지 미리 센다 (§31) */
    const counts = {};
    let 셀수없음 = false;
    for (const plan of MOVE_PLAN) {
      const byName = await safe(() => fsdb.findAllBy(plan.collection, "clientName", String(sub.name || ""), 500), undefined);
      let n = byName === undefined ? null : byName.length;
      if (plan.byId) {
        const byId = await safe(() => fsdb.findAllBy(plan.collection, "clientId", subId, 500), undefined);
        if (byId === undefined || byName === undefined) n = null;
        else {
          const ids = new Set(byName.map((x) => x.id));
          n = byName.length + byId.filter((x) => !ids.has(x.id)).length;
        }
      }
      if (n === null) 셀수없음 = true;
      counts[plan.label] = n;
    }
    if (셀수없음) { verdict.ok = false; verdict.reasons.push("옮길 자료를 모두 세지 못했습니다."); }

    checks.push({
      subId, subName: String(sub.name || ""),
      ok: verdict.ok, reasons: verdict.reasons,
      compare: compareClients(primary, sub),
      counts,
    });
    if (verdict.ok) 통과.push(sub);
  }

  /* ── 미리 보기 — 세어서 보여 주기만 하고 **아무것도 쓰지 않는다** (§96) ── */
  if (preview) {
    return send(res, 200, { ok: true, preview: true, primaryId, primaryName: String(primary.name || ""), checks });
  }
  if (통과.length === 0) {
    return send(res, 409, { ok: false, message: "병합할 수 있는 업체가 없습니다.", checks });
  }

  /* ── 실제 병합 ── */
  const results = [];
  for (const sub of 통과) {
    const subId = String(sub.id);
    const base = {
      sub, primary, reason, caller, atText,
      linkBefore: { sub: linkMap.get(subId) || null, primary: linkMap.get(primaryId) || null },
    };

    /* ① 먼저 대응표에 **진행중**으로 적는다 — 중간에 멈춰도 흔적이 남는다 (§98) */
    try {
      await fsdb.patch(MERGES_COLLECTION, subId, mergeRecord(Object.assign({}, base, { status: "진행중" })));
    } catch (e) {
      results.push({ subId, ok: false, message: "병합 이력을 적지 못해 시작하지 않았습니다." });
      continue;
    }

    /* ② 자료 옮기기 — 업체명과 고객사 ID 를 **둘 다** 대표 기준으로 (§60) */
    const moved = {};
    let 남음 = 0;
    let 실패 = "";
    const before = [];        // 되돌리기 목록 — 바꾸기 전 값
    for (const plan of MOVE_PLAN) {
      moved[plan.label] = 0;
      try {
        const byName = await fsdb.findAllBy(plan.collection, "clientName", String(sub.name || ""), MOVE_LIMIT);
        const rows = byName.slice();
        if (plan.byId) {
          const byId = await fsdb.findAllBy(plan.collection, "clientId", subId, MOVE_LIMIT);
          const have = new Set(rows.map((x) => x.id));
          for (const r of byId) if (!have.has(r.id)) rows.push(r);
        }
        for (const row of rows.slice(0, MOVE_LIMIT)) {
          /* ★ 바꾸기 **전** 값을 먼저 적어 둔다 — 되돌릴 때 한 건씩 제자리로 돌려놓기 위해서다.
             (건수만 남기면 '원래 고객사 번호가 없었는지 보조 업체였는지' 를 알 수 없다) */
          before.push({
            모음: plan.collection,
            문서: String(row.id),
            전이름: row.clientName === undefined ? null : String(row.clientName || ""),
            전번호: row.clientId === undefined ? null : String(row.clientId || ""),
          });
          /* ⚠️ 이름과 ID 만 바꾼다. 금액·수량·작성일·진행 상태는 건드리지 않는다 (§64) */
          await fsdb.patch(plan.collection, row.id, {
            clientName: String(primary.name || ""),
            clientId: primaryId,
          });
          moved[plan.label] += 1;
        }
        if (rows.length > MOVE_LIMIT) 남음 += rows.length - MOVE_LIMIT;
      } catch (e) {
        실패 = plan.label + " 를 옮기다 멈췄습니다.";
        break;
      }
    }

    if (실패) {
      await safe(() => fsdb.patch(MERGES_COLLECTION, subId,
        mergeRecord(Object.assign({}, base, { status: "진행중", moved, before, error: 실패 }))), null);
      results.push({ subId, ok: false, message: 실패 + " 보조 업체는 그대로 두었습니다. 다시 실행하면 이어서 옮깁니다.", moved });
      continue;
    }
    if (남음 > 0) {
      await safe(() => fsdb.patch(MERGES_COLLECTION, subId,
        mergeRecord(Object.assign({}, base, { status: "진행중", moved, before }))), null);
      results.push({ subId, ok: false, message: "남은 자료 " + 남음 + "건이 있습니다. 다시 실행해 주세요.", moved, remaining: 남음 });
      continue;
    }

    /* ③ 남은 것이 없는지 **다시 세어** 확인한다 — 세어 보고 나서야 완료로 적는다 (§98·§104) */
    let 확인됨 = true;
    for (const plan of MOVE_PLAN) {
      const left = await safe(() => fsdb.findAllBy(plan.collection, "clientName", String(sub.name || ""), 5), undefined);
      if (left === undefined || left.length > 0) { 확인됨 = false; break; }
      if (plan.byId) {
        const leftId = await safe(() => fsdb.findAllBy(plan.collection, "clientId", subId, 5), undefined);
        if (leftId === undefined || leftId.length > 0) { 확인됨 = false; break; }
      }
    }
    if (!확인됨) {
      await safe(() => fsdb.patch(MERGES_COLLECTION, subId,
        mergeRecord(Object.assign({}, base, { status: "진행중", moved, before, error: "옮긴 뒤 확인에 실패" }))), null);
      results.push({ subId, ok: false, message: "옮긴 결과를 확인하지 못했습니다. 다시 실행해 주세요.", moved });
      continue;
    }

    /* ④ 대표 업체에 정보 합치기 — 덮어쓰지 않고 빈 칸만 채운다 */
    await safe(() => fsdb.patch(CLIENTS, primaryId, buildPrimaryPatch(primary, [sub])), null);

    /* ⑤ 보조 업체는 **지우지 않는다.** 목록에서만 감춘다 (§70·§84) */
    try {
      await fsdb.patch(CLIENTS, subId, { mergedInto: primaryId, mergedAt: atText, mergedBy: String(caller.username || "") });
    } catch (e) {
      results.push({ subId, ok: false, message: "보조 업체를 감추지 못했습니다. 자료는 모두 옮겼습니다.", moved });
      continue;
    }

    /* ⑥ 여기까지 온 것만 **완료**로 적는다 */
    await safe(() => fsdb.patch(MERGES_COLLECTION, subId,
      mergeRecord(Object.assign({}, base, { status: "완료", moved, before }))), null);
    await safe(() => deps.log({ kind: "client-merge", subId, primaryId, by: caller.username, moved }), null);
    results.push({ subId, subName: String(sub.name || ""), ok: true, moved });
  }

  return send(res, 200, { ok: true, primaryId, primaryName: String(primary.name || ""), checks, results });
});
