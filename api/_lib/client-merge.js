/* 업체 병합 — **서버에서만** 쓰는 순수 계산
 *
 *  2026-12-22 「2차 개발 — 업체 병합 기능 정상화」 지시서.
 *
 *  지금까지의 문제
 *    병합이 **업체명만** 바꾸고 고객사 ID 는 그대로 둔 채 보조 업체를 **지워 버렸다.**
 *    그래서 제안서가 없는 업체 번호를 물고 남아 파트너센터에 연결되지 않았다.
 *
 *  이제부터
 *    · 업체명과 고객사 ID 를 **둘 다** 대표 업체 기준으로 옮긴다 (§60·§62)
 *    · 보조 업체를 **지우지 않는다.** 목록에서만 감추고 원본과 이력을 남긴다 (§70·§84)
 *    · 옛 업체 ID → 대표 업체 ID 대응표(client_merges)를 남겨, 이미 발송한 확정본의
 *      소유 관계를 **발송본을 고치지 않고** 확인한다 (§106~§116)
 *    · 중복 병합 · 순환 연결 · 같은 옛 ID 의 복수 대표를 막는다 (§86)
 *
 *  절대 하지 않는 것
 *    · 발송본(확정본)·PDF 원본·SHA-256·발송일·발송 당시 업체명과 고객사 ID 수정 (§108~§114)
 *    · 금액·수량·작성일·진행 상태 변경 (§64)
 *    · 병합을 제안서 공개 승인으로 취급하는 일 (§126)
 */

"use strict";

/** 대응표가 들어가는 모음 — 쓰기는 서버만 한다 */
const MERGES_COLLECTION = "client_merges";

/** 한 번에 옮길 수 있는 문서 수 — 넘으면 남은 것은 다시 부를 때 이어서 옮긴다 */
const MOVE_LIMIT = 300;

/** 대표를 따라가다 멈추는 깊이 — 잘못된 자료로 무한히 도는 것을 막는다 */
const MAX_CHAIN = 10;

function text(v) { return String(v == null ? "" : v).trim(); }

/**
 * 옛 업체 ID → **최종 대표 업체 ID**.
 *
 *  여러 번 병합된 업체도 끝까지 따라간다 (§88).
 *  ⚠️ **완료된** 병합만 따라간다. 진행 중이거나 중단된 것은 소유 관계로 인정하지 않는다.
 *  ⚠️ 돌고 도는 자료를 만나면 그 자리에서 멈춘다 — 영영 도는 일은 없다.
 *
 * @param {string} id 찾을 업체 ID
 * @param {Map<string,{primaryId:string,status:string}>} merges 대응표
 */
function resolveClientId(id, merges) {
  let cur = text(id);
  if (!cur || !merges) return cur;
  const seen = new Set([cur]);
  for (let i = 0; i < MAX_CHAIN; i += 1) {
    const row = merges.get(cur);
    if (!row || row.status !== "완료") return cur;
    const next = text(row.primaryId);
    if (!next || seen.has(next)) return cur;      // 순환 — 더 가지 않는다
    seen.add(next);
    cur = next;
  }
  return cur;
}

/** 두 업체가 **같은 업체로 볼 만한가** — 사람이 보고 판단하도록 자료만 정리해 준다 (§37) */
function compareClients(primary, sub) {
  const biz = (c) => text(c && (c.bizNo || c.businessNumber || c.bizNumber)).replace(/[^0-9]/g, "");
  const a = biz(primary), b = biz(sub);
  return {
    사업자번호: { 대표: a || "(없음)", 보조: b || "(없음)", 같음: !!a && a === b },
    대표자: { 대표: text(primary && primary.ceoName) || "(없음)", 보조: text(sub && sub.ceoName) || "(없음)" },
    연락처: { 대표: text(primary && primary.contact) || "(없음)", 보조: text(sub && sub.contact) || "(없음)" },
    주소: { 대표: text(primary && primary.address) || "(없음)", 보조: text(sub && sub.address) || "(없음)" },
    /* ⚠️ 이름이 같다는 것은 **근거가 되지 않는다.** 보여만 주고 판단은 사람이 한다 (§39·§151) */
    업체명: { 대표: text(primary && primary.name), 보조: text(sub && sub.name) },
  };
}

/**
 * 병합해도 되는가 — 막아야 할 사유를 모두 모아 돌려준다.
 *
 * @returns {{ok:boolean, reasons:string[]}}
 */
function checkMerge(p) {
  const primary = p.primary;
  const sub = p.sub;
  const merges = p.merges || new Map();
  const links = p.links || new Map();     // 업체ID → {active, mfgClientId} | null | undefined(못 읽음)
  const reasons = [];

  if (!primary) reasons.push("대표 업체를 찾지 못했습니다.");
  if (!sub) reasons.push("병합할 업체를 찾지 못했습니다.");
  if (primary && sub && text(primary.id) === text(sub.id)) reasons.push("대표 업체와 같은 업체입니다.");

  if (primary && text(primary.mergedInto)) {
    reasons.push("대표 업체가 이미 다른 업체로 병합된 업체입니다.");
  }
  if (sub && text(sub.mergedInto)) {
    reasons.push("이미 병합된 업체입니다.");            // 중복 병합 차단 (§86)
  }

  /* 같은 옛 ID 가 **서로 다른 대표**에 붙는 것을 막는다 (§86) */
  if (sub) {
    const had = merges.get(text(sub.id));
    if (had && text(had.primaryId) && text(had.primaryId) !== text(primary && primary.id) && had.status === "완료") {
      reasons.push("이 업체는 이미 다른 대표 업체로 병합되어 있습니다.");
    }
  }

  /* 순환 — 대표를 따라갔더니 보조 업체가 나오면 안 된다 (§86) */
  if (primary && sub) {
    const 끝 = resolveClientId(text(primary.id), merges);
    if (끝 === text(sub.id)) reasons.push("서로 맞물려 돌아가는 병합입니다.");
  }

  /* 파트너센터 연결 충돌 — 서로 다른 고객사에 연결돼 있으면 **자동 병합하지 않는다** (§134) */
  if (primary && sub) {
    const ls = links.get(text(sub.id));
    const lp = links.get(text(primary.id));
    if (ls === undefined || lp === undefined) {
      reasons.push("파트너센터 연결 상태를 읽지 못했습니다. 확인 전에는 병합하지 않습니다.");
    } else if (ls && ls.active && lp && lp.active && text(ls.mfgClientId) !== text(lp.mfgClientId)) {
      reasons.push("두 업체가 서로 다른 파트너센터 고객사에 연결되어 있습니다.");
    }
  }

  return { ok: reasons.length === 0, reasons };
}

/**
 * 대표 업체에 보조 업체의 정보를 합칠 때 **덮어쓰지 않고 채워 넣을** 내용을 만든다.
 *
 *  ⚠️ 대표에 값이 있으면 건드리지 않는다. 보조의 값으로 덮어쓰지 않는다 (§47·§66).
 *  ⚠️ 첨부문서·태그·메모는 어느 쪽도 버리지 않는다.
 */
function buildPrimaryPatch(primary, subs) {
  const list = Array.isArray(subs) ? subs : [];
  const 빈값 = (v) => v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);

  /* 태그 — 합집합 */
  const tagsOf = (c) => (Array.isArray(c && c.tags) ? c.tags : []);
  const tags = [...new Set([...tagsOf(primary), ...list.flatMap(tagsOf)])];

  /* 메모 — 어디서 온 메모인지 남긴다 */
  const notes = [text(primary && primary.note), ...list.map((c) => {
    const t = text(c.note);
    return t ? `[병합: ${text(c.name)}] ${t}` : "";
  })].filter(Boolean);

  /* 첨부문서 — 전부 모으고 같은 것만 걸러낸다 */
  const seen = new Set();
  const attachments = [primary, ...list]
    .flatMap((c) => (Array.isArray(c && c.attachments) ? c.attachments : []))
    .filter((a) => {
      if (!a) return false;
      const k = text(a.id) || text(a.name) || text(a.url);
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    });

  /* 연락처·주소 등 — 대표가 **비어 있을 때만** 채운다 */
  const FILL = ["ceoName", "address", "contact", "managerPhone", "channel", "difficulty", "bizNo", "shippingAddress"];
  const filled = {};
  for (const c of list) {
    for (const k of FILL) {
      if (빈값(primary && primary[k]) && 빈값(filled[k]) && !빈값(c[k])) filled[k] = c[k];
    }
  }

  const patch = Object.assign({}, filled, { tags });
  if (notes.length) patch.note = [...new Set(notes)].join("\n");
  if (attachments.length) patch.attachments = attachments;
  return patch;
}

/** 대응표에 남길 내용 — 지시서 §74~§82 의 항목을 모두 담는다 */
function mergeRecord(p) {
  return {
    subId: text(p.sub && p.sub.id),
    subName: text(p.sub && p.sub.name),
    /* 업체 문서 안에 남아 있던 **옛 내부 번호** — 과거 발송본이 이 값을 얼려 둔 경우가 있어
       나중에 근거로 쓰려고 적어만 둔다. 소유 관계를 넓히는 데에는 쓰지 않는다. */
    subLegacyId: text(p.sub && p.sub.legacyId),
    subBizNo: text(p.sub && (p.sub.bizNo || p.sub.businessNumber)),
    primaryId: text(p.primary && p.primary.id),
    primaryName: text(p.primary && p.primary.name),
    reason: text(p.reason),
    by: text(p.caller && p.caller.username),
    at: text(p.atText) || new Date().toISOString(),
    status: text(p.status) || "진행중",
    moved: p.moved || {},
    /* 바꾸기 **전** 값 — 되돌릴 때 한 건씩 제자리로 돌려놓는 근거 (건수만으로는 못 되돌린다) */
    before: Array.isArray(p.before) ? p.before : [],
    /* 바꾸기 **전** 파트너센터 연결 — 나중에 무엇이 달라졌는지 대조한다 (§82) */
    linkBefore: p.linkBefore || null,
    error: text(p.error),
  };
}

module.exports = {
  MERGES_COLLECTION, MOVE_LIMIT, MAX_CHAIN,
  resolveClientId, compareClients, checkMerge, buildPrimaryPatch, mergeRecord,
};
