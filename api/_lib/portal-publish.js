/* 파트너센터 공개 여부 판정 — **서버에서만** 쓰는 순수 함수
 *
 *  2026-12-21 「파이프라인 중심 제안서 공개 구조 개편」 지시서 §2.
 *
 *  ⚠️ 브라우저가 보낸 값은 **발송본 번호와 공개/미공개 둘뿐**이다.
 *     처리자·처리일시·발송완료·PDF 소유 정보는 전부 서버가 직접 읽어서 판단한다.
 *     그래서 직원이 화면에서 무엇을 고쳐 보내도 이 검사를 통과할 수 없다 (§51).
 *
 *  ⚠️ "모르면 공개하지 않는다." 저장소를 못 읽었거나 연결 정보가 낡았으면
 *     정상이라고 단정하지 않는다 (§122).
 *
 *  ⚠️ 미공개로 바꾸는 것은 **언제나 안전한 방향**이므로 직원 권한만 본다.
 *     반대로 공개는 아래 검사를 모두 통과해야 한다.
 */

"use strict";

/** 연결 정보가 이보다 오래되었으면 "낡았다"고 본다 — 48시간 (제작관리 대조 주기와 같다) */
const LINK_STALE_MS = 48 * 60 * 60 * 1000;

/** 화면에 그대로 쓰는 네 가지 상태 (지시서 §109) */
const STATE = {
  공개: "공개",
  미공개: "미공개",
  연결확인필요: "연결 확인 필요",
  확인불가: "확인 불가",
};

function text(v) { return String(v == null ? "" : v).trim(); }

/** 실제로 발송한 PDF 원본이 묶여 있는가 — 중계 API 의 hasSentPdf 와 같은 기준 */
function hasSentPdf(v) {
  const d = v || {};
  return text(d.sentAt) !== "" && text(d.sentPdfPath) !== "" && text(d.sentPdfSha256) !== "";
}

/** 발송본에 얼려 둔 고객사 ID (발송 당시 기준 — 지금 업체명으로 고쳐 읽지 않는다) */
function sentClientIdOf(v) {
  const snap = (v && v.snapshot) || {};
  return text(snap.clientId);
}

/**
 * 공개·미공개를 적어도 되는가.
 *
 * @param {object} p
 *   caller       {{role:"admin"|"staff", username:string}} 서버가 토큰에서 꺼낸 신분
 *   version      발송본 문서 (서버가 Firestore 에서 직접 읽은 것)
 *   publish      true = 공개, false = 미공개
 *   existing     portalPublishes 에 이미 있는 기록 (없으면 null)
 *   clientExists true/false/null — 발송 당시 고객사가 지금도 등록되어 있는가. null = 확인 못 함
 *   link         {active:boolean, linkId:string, updatedAt:number} | null | undefined
 *                null = 연결 없음, undefined = 읽지 못함
 *   pdfObject    {exists:boolean, size:number} | null — 저장소에서 확인한 PDF 원본. null = 확인 못 함
 *   now          현재 시각(ms)
 * @returns {{allow:boolean, reason:string, state:string}}
 */
function decidePublish(p) {
  const caller = (p && p.caller) || null;
  const v = (p && p.version) || null;
  const want = p && p.publish === true;
  const existing = (p && p.existing) || null;
  const now = Number(p && p.now) || Date.now();

  /* ── 0. 직원인가 ── 토큰이 없으면 창구에서 이미 막히지만, 판정에서도 한 번 더 본다 */
  if (!caller || caller.staff !== true) return deny("권한없음", STATE.확인불가);

  /* ── 1. 그 발송본이 실제로 있는가 ── */
  if (!v) return deny("발송본없음", STATE.확인불가);
  if (text(v.docKind) !== "proposal") return deny("제안서아님", STATE.확인불가);

  /* ── 2. 미공개로 바꾸기 ──
     고객에게서 거두는 방향이라 추가 검사를 하지 않는다. 언제나 통과한다.
     ⚠️ 이미 미공개면 그대로 둔다 (같은 값을 다시 적어 이력을 더럽히지 않는다). */
  if (!want) {
    if (existing && existing.publish === false) return { allow: true, reason: "이미미공개", state: STATE.미공개 };
    return { allow: true, reason: "미공개전환", state: STATE.미공개 };
  }

  /* ── 3. 공개 취소된 건의 재공개는 **관리자만** (지시서 §136) ── */
  if (existing && existing.revoked === true && caller.role !== "admin") {
    return deny("공개취소건_관리자만", STATE.미공개);
  }

  /* ── 4. 실제 발송완료 기록이 있는가 (발송 전에는 절대 공개하지 않는다 §58) ── */
  if (text(v.sentAt) === "") return deny("발송완료전", STATE.미공개);

  /* ── 5. 실제 보낸 PDF 원본이 묶여 있는가 ── */
  if (!hasSentPdf(v)) return deny("PDF원본없음", STATE.미공개);

  /* ── 6. 저장소에 그 파일이 정말 있는가 ──
     ⚠️ 못 읽었으면(null) 있다고 단정하지 않는다. */
  const pdf = p ? p.pdfObject : null;
  if (pdf == null) return deny("PDF확인불가", STATE.확인불가);
  if (pdf.exists !== true) return deny("PDF원본없음", STATE.미공개);
  if (Number(pdf.size) <= 0) return deny("PDF원본없음", STATE.미공개);

  /* ── 7. 발송 당시 고객사 ID ── */
  const sentClientId = sentClientIdOf(v);
  if (sentClientId === "") return deny("고객사ID없음", STATE.연결확인필요);
  if (p.clientExists == null) return deny("고객사확인불가", STATE.확인불가);
  if (p.clientExists !== true) return deny("고객사없음", STATE.연결확인필요);

  /* ── 8. 파트너센터 업체 연결 ──
     undefined = 읽지 못함 → 정상이라고 단정하지 않는다 (§122) */
  const link = p.link;
  if (link === undefined) return deny("연결확인불가", STATE.확인불가);
  if (link === null) return deny("연결없음", STATE.연결확인필요);
  if (link.active !== true) return deny("연결해제됨", STATE.연결확인필요);
  const stamp = Number(link.updatedAt) || 0;
  if (stamp <= 0 || now - stamp > LINK_STALE_MS) return deny("연결정보낡음", STATE.확인불가);

  return { allow: true, reason: "공개", state: STATE.공개 };
}

function deny(reason, state) { return { allow: false, reason, state }; }

/** 공개를 시도했다가 막혔을 때 **진단만** 남긴다.
 *
 *  ⚠️ publish 값은 손대지 않는다. 공개 여부의 단일 기준은 publish 하나뿐이고,
 *     이 기록은 화면에 「연결 확인 필요 · 확인 불가」를 정확히 보여 주기 위한 메모다 (§113·§118).
 *  ⚠️ 그래서 두 번째 공개 상태 저장소가 되지 않는다.
 */
function checkRecord(p) {
  const v = p.version || {};
  return {
    versionId: text(p.versionId || v.id),
    docId: text(v.docId),
    clientId: sentClientIdOf(v),
    lastCheck: {
      at: p.atText || new Date().toISOString(),
      by: text(p.caller && p.caller.username),
      reason: text(p.reason),
      state: text(p.state),
    },
  };
}

/** 적을 내용을 만든다 — 처리자·처리일시·이력은 **서버가 적는다** (§35) */
function publishRecord(p) {
  const v = p.version || {};
  const existing = p.existing || null;
  const want = p.publish === true;
  const at = p.atText || new Date().toISOString();
  const by = text(p.caller && p.caller.username);
  const prevLog = Array.isArray(existing && existing.log) ? existing.log : [];

  return {
    versionId: text(p.versionId || v.id),
    docId: text(v.docId),
    /* 발송 당시 고객사 ID — 이 값으로만 소유권을 가린다. 지금 업체명으로 고쳐 읽지 않는다. */
    clientId: sentClientIdOf(v),
    publish: want,
    /* 한 번 공개 취소된 발송본은 그 사실을 계속 달고 다닌다 (관리자만 되돌릴 수 있다) */
    revoked: want ? false : (existing ? existing.revoked === true || existing.publish === true : false),
    by,
    at,
    /* 적을 당시 서버가 확인한 값 — 나중에 발송본이 바뀌면 대조해서 걸러낼 수 있다 */
    checkedSentAt: text(v.sentAt),
    checkedSha256: text(v.sentPdfSha256),
    checkedSnapshotHash: text(v.snapshotHash),
    linkId: text(p.link && p.link.linkId),
    source: text(p.source) || "pipeline",
    /* 마지막 검사 결과 — 공개로 바뀌는 순간에도 같이 남겨 둔다 */
    lastCheck: { at, by, reason: want ? "공개" : "미공개전환", state: want ? STATE.공개 : STATE.미공개 },
    /* 이력은 **덧붙이기만** 한다. 지난 기록을 지우지 않는다. 최근 20건만 남긴다. */
    log: prevLog.concat([{ at, by, action: want ? "공개" : "미공개", role: text(p.caller && p.caller.role) }]).slice(-20),
  };
}

module.exports = { decidePublish, publishRecord, checkRecord, hasSentPdf, sentClientIdOf, STATE, LINK_STALE_MS };
