/* 과거 고객사 번호 연결 창구 (관리자 전용)
 *
 *  POST /api/client-alias
 *    { legacyId, clientId, reason, preview?: true }
 *    → { ok, preview?, check: { ok, reasons, 업체명, 걸린제안서, 발송본, 공개 }, saved? }
 *
 *  2026-12-22 「기존 고객사 ID 불일치 복구」 지시서 3항.
 *
 *  무엇을 하나
 *    옛 발송본에 **얼어 있는 과거 고객사 번호**를 지금 업체의 문서 번호로 잇는다.
 *    잇는 방법은 병합과 **똑같은 대응표**(client_merges)에 한 줄을 적는 것뿐이다.
 *    중계 API 와 제작관리가 이미 그 대응표로 소유 관계를 푼다.
 *
 *  ⚠️ 발송본·PDF 원본·SHA-256·발송일·발송 당시 고객사 번호는 **한 글자도 바꾸지 않는다.**
 *  ⚠️ 이어도 **공개되지 않는다.** 공개는 공개 창구에서 따로 정한다 (§126).
 *  ⚠️ 서버에서 관리자 권한을 확인한 뒤에만 적는다. 브라우저는 대응표를 쓰지 못한다.
 *  ⚠️ 중복·충돌을 먼저 보고, 하나라도 걸리면 적지 않는다.
 *  ⚠️ 업체명이 같다는 이유로 잇지 않는다 — 근거는 사람이 적어 넣는다.
 */
"use strict";

const { makeDeps, callerOf, send, bodyOf, guard } = require("./_lib/runtime.js");
const { MERGES_COLLECTION, resolveClientId, mergeRecord } = require("./_lib/client-merge.js");

const CLIENTS = "clients";
const VERSIONS = "doc_versions";
const PROPOSALS = "proposals";
const PUBLISHES = "portal_publishes";

async function safe(fn, fallback) {
  try { return await fn(); } catch (e) { return fallback; }
}

module.exports = guard(async (req, res) => {
  if (req.method !== "POST") return send(res, 405, { ok: false, message: "POST 로 불러 주세요." });

  const caller = await callerOf(req);
  if (!caller) return send(res, 401, { ok: false, message: "직원 로그인이 필요합니다." });
  /* ★ 과거 번호 연결도 관리자만 — 병합과 같은 기준이다 */
  if (caller.role !== "admin") {
    return send(res, 403, { ok: false, message: "과거 고객사 번호 연결은 관리자만 할 수 있습니다." });
  }

  const body = bodyOf(req);
  const preview = body.preview === true;
  const legacyId = String(body.legacyId || "").trim();
  const clientId = String(body.clientId || "").trim();
  const reason = String(body.reason || "").trim();

  if (!legacyId || !clientId) {
    return send(res, 400, { ok: false, message: "과거 번호와 이을 업체를 모두 알려 주세요." });
  }
  if (legacyId === clientId) {
    return send(res, 400, { ok: false, message: "같은 번호입니다." });
  }
  if (legacyId.length > 200 || clientId.length > 200) {
    return send(res, 400, { ok: false, message: "번호가 너무 깁니다." });
  }
  if (!preview && reason.length < 2) {
    return send(res, 400, { ok: false, message: "같은 업체라고 보는 근거를 적어 주세요." });
  }

  const deps = makeDeps();
  const fsdb = deps.fsdb;
  const atText = new Date().toISOString();
  const reasons = [];

  /* ── ① 이을 업체가 실제로 있는가 ── */
  const client = await safe(() => fsdb.get(CLIENTS, clientId), undefined);
  if (client === undefined) return send(res, 503, { ok: false, message: "업체를 읽지 못했습니다." });
  if (!client) reasons.push("이을 업체를 찾지 못했습니다.");
  const clientName = client ? String(client.name || "") : "";

  /* ── ①-2 ★ 서버가 **직접** 근거를 확인한다 ──
        업체 문서 안에 남아 있는 옛 내부 번호(id 칸)가 이 과거 번호와 같아야 한다.
        ⚠️ 관리자가 적어 넣은 번호를 그대로 믿지 않는다 (지시서 3항).
        ⚠️ 업체명이 같다는 것은 근거가 되지 않는다.
        ⚠️ fsdb.get 은 {id: 문서번호, ...칸} 모양이라, 문서 안에 id 칸이 있으면
           client.id 가 그 값이다. 칸이 없으면 문서 번호가 그대로 들어온다. */
  const 문서속번호 = client ? String(client.id == null ? "" : client.id).trim() : "";
  const 근거일치 = !!client && 문서속번호 !== "" && 문서속번호 !== clientId && 문서속번호 === legacyId;
  if (client && !근거일치) {
    reasons.push("그 업체의 기록에서 이 과거 번호를 찾지 못했습니다. 근거 없이 잇지 않습니다.");
  }
  if (client && String(client.mergedInto || "").trim()) {
    reasons.push("이을 업체가 이미 다른 업체로 병합되어 있습니다. 대표 업체로 이어 주세요.");
  }

  /* ── ② 과거 번호가 **지금 쓰이는 업체 번호**면 안 된다 ──
        쓰이는 번호를 다른 업체로 돌리면 멀쩡한 제안서의 주인이 바뀐다. */
  const 쓰임 = await safe(() => fsdb.get(CLIENTS, legacyId), undefined);
  if (쓰임 === undefined) return send(res, 503, { ok: false, message: "과거 번호를 확인하지 못했습니다." });
  if (쓰임) {
    reasons.push("그 번호는 지금 쓰이는 업체 번호입니다. 연결이 아니라 업체 병합으로 처리해 주세요.");
  }

  /* ── ③ 이미 이어져 있는가 · 다른 업체로 이어져 있는가 (중복·충돌) ── */
  const mergeRows = await safe(() => fsdb.findAllBy(MERGES_COLLECTION, "status", "완료", 500), undefined);
  if (mergeRows === undefined) return send(res, 503, { ok: false, message: "대응표를 읽지 못했습니다." });
  const merges = new Map(mergeRows.map((r) => [String(r.id), r]));

  const 기존 = merges.get(legacyId);
  if (기존 && String(기존.primaryId || "") === clientId) {
    reasons.push("이미 같은 업체로 이어져 있습니다.");
  } else if (기존) {
    reasons.push("그 번호는 이미 다른 업체로 이어져 있습니다.");
  }
  /* 이을 업체를 따라갔더니 과거 번호가 나오면 고리가 생긴다 */
  if (resolveClientId(clientId, merges) === legacyId) {
    reasons.push("서로 맞물려 돌아가는 연결입니다.");
  }
  /* 이을 업체 자신이 이미 다른 업체로 이어져 있으면, 그 끝(대표)으로 이어야 한다 */
  const 끝 = resolveClientId(clientId, merges);
  if (끝 !== clientId) {
    reasons.push("이을 업체가 이미 다른 업체로 이어져 있습니다. 끝 업체로 이어 주세요.");
  }

  /* ── ④ 무엇이 영향을 받는가 — 적기 전에 보여 준다 ── */
  /* ⚠️ 번호가 **숫자로 저장된 문서**가 있다. 글자로만 찾으면 영향 자료를 빠뜨린다
        (2026-12-22 지시서 2항). 글자와 숫자를 **둘 다** 찾아서 합친다. */
  const 숫자번호 = /^[0-9]+(\.[0-9]+)?$/.test(legacyId) ? Number(legacyId) : null;
  async function 둘다(모음, 칸) {
    const a = await safe(() => fsdb.findAllBy(모음, 칸, legacyId, 200), undefined);
    if (a === undefined) return undefined;
    if (숫자번호 === null) return a;
    const b = await safe(() => fsdb.findAllBy(모음, 칸, 숫자번호, 200), undefined);
    if (b === undefined) return undefined;
    const 본것 = new Set(a.map((x) => String(x.id)));
    return a.concat(b.filter((x) => !본것.has(String(x.id))));
  }
  const 발송본 = await 둘다(VERSIONS, "snapshot.clientId");
  const 제안서 = await 둘다(PROPOSALS, "clientId");
  if (발송본 === undefined || 제안서 === undefined) {
    reasons.push("영향을 받는 자료를 세지 못했습니다.");
  }

  /* 그 발송본들이 지금 공개 중인가 — 연결로 공개가 바뀌지 않음을 보이기 위해 함께 센다 */
  let 공개중 = 0;
  if (Array.isArray(발송본) && 발송본.length) {
    const ids = 발송본.map((v) => String(v.id)).slice(0, 100);
    for (const id of ids) {
      const rec = await safe(() => fsdb.get(PUBLISHES, id), undefined);
      if (rec && rec.publish === true && rec.revoked !== true) 공개중 += 1;
    }
  }

  const check = {
    ok: reasons.length === 0,
    reasons,
    업체명: clientName,
    /* 서버가 직접 확인한 근거 — 화면에도 보여 준다 */
    근거: 근거일치 ? "업체 기록의 옛 내부 번호와 일치" : "확인되지 않음",
    발송본: Array.isArray(발송본) ? 발송본.length : null,
    제안서: Array.isArray(제안서) ? 제안서.length : null,
    지금공개중: 공개중,
    제안서코드: Array.isArray(제안서) ? 제안서.map((p) => String(p.code || "")).filter(Boolean).slice(0, 20) : null,
  };

  if (preview) return send(res, 200, { ok: true, preview: true, legacyId, clientId, check });
  if (!check.ok) return send(res, 409, { ok: false, message: "연결할 수 없습니다.", check });

  /* ── ⑤ 대응표에 한 줄 적는다 — **이것이 전부다** ──
        발송본·PDF·공개 기록에는 아무것도 쓰지 않는다. */
  const record = mergeRecord({
    sub: { id: legacyId, name: "(과거 번호)" },
    primary: { id: clientId, name: clientName },
    reason,
    caller,
    atText,
    status: "완료",
    moved: { 발송본: check.발송본, 제안서: check.제안서 },
  });
  record.kind = "과거번호연결";          // 업체 병합과 구분해서 남긴다
  record.movedData = false;              // 자료를 옮기지 않았다는 뜻

  try {
    await fsdb.patch(MERGES_COLLECTION, legacyId, record);
  } catch (e) {
    return send(res, 503, { ok: false, message: "대응표에 적지 못했습니다. 아무것도 바뀌지 않았습니다." });
  }
  await safe(() => deps.log({ kind: "client-alias", legacyId, clientId, by: caller.username, reason }), null);

  return send(res, 200, { ok: true, legacyId, clientId, 업체명: clientName, check, 공개변화없음: true });
});
