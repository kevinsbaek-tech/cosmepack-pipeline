/* Firestore 를 REST 로 직접 쓴다.
 *
 *  왜 라이브러리를 안 쓰는가
 *    운영에서 확인한 사실: 같은 접근 토큰으로 **REST 는 정상 동작**하는데
 *    (@google-cloud/firestore)의 gRPC 경로만 인증 없이 요청을 보내
 *    PERMISSION_DENIED 가 났다. 자격증명을 넘기는 자리를 바꿔 봐도 같았다.
 *    그래서 통하는 길 하나만 쓴다. 중간에 끼는 것이 없어 동작이 분명하다.
 *
 *  ⚠️ 보안 규칙은 이 길에도 적용되지 않는다(서버 자격증명). 누가 무엇을 볼지는
 *     반드시 customer-api / staff-auth 쪽에서 가린다.
 */

"use strict";

const BASE = "https://firestore.googleapis.com/v1";

/* ── 값 변환 ────────────────────────────────────────────────────────── */

/** JS 값 → Firestore 표현 */
function encode(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  switch (typeof v) {
    case "string": return { stringValue: v };
    case "boolean": return { booleanValue: v };
    case "number":
      return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    case "object":
      if (Array.isArray(v)) return { arrayValue: { values: v.map(encode) } };
      return { mapValue: { fields: encodeFields(v) } };
    default:
      return { stringValue: String(v) };
  }
}

/** 이 값을 주면 그 칸을 **지운다** (Firestore 는 mask 에만 넣고 값에서 빼면 지워진다) */
const DELETE_FIELD = Object.freeze({ __deleteField: true });
function isDelete(v) { return v === DELETE_FIELD || (v && v.__deleteField === true); }

function encodeFields(obj) {
  const out = {};
  for (const k of Object.keys(obj || {})) { if (!isDelete(obj[k])) out[k] = encode(obj[k]); }
  return out;
}

/** Firestore 표현 → JS 값 */
function decode(v) {
  if (!v || typeof v !== "object") return null;
  if ("nullValue" in v) return null;
  if ("stringValue" in v) return v.stringValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return Number(v.doubleValue);
  if ("timestampValue" in v) return new Date(v.timestampValue);
  if ("bytesValue" in v) return v.bytesValue;
  if ("referenceValue" in v) return v.referenceValue;
  if ("geoPointValue" in v) return v.geoPointValue;
  if ("arrayValue" in v) return ((v.arrayValue && v.arrayValue.values) || []).map(decode);
  if ("mapValue" in v) return decodeFields((v.mapValue && v.mapValue.fields) || {});
  return null;
}

function decodeFields(fields) {
  const out = {};
  for (const k of Object.keys(fields || {})) out[k] = decode(fields[k]);
  return out;
}

/* ── 호출 ───────────────────────────────────────────────────────────── */

class FirestoreRestError extends Error {
  constructor(status, body, where) {
    let detail = "";
    try {
      const j = typeof body === "string" ? JSON.parse(body) : body;
      detail = (j && j.error && j.error.message) || "";
    } catch (e) { detail = String(body || "").slice(0, 200); }
    super("Firestore " + where + " 실패 (" + status + "): " + detail);
    this.status = status;
  }
}

/**
 * @param projectId  프로젝트 ID
 * @param getToken   async () => 접근 토큰 (요청마다 새로 받는다)
 * @param fetchImpl  시험에서 바꿔 끼우기 위한 자리 (기본: 전역 fetch)
 * @param databaseId 데이터베이스 이름. 적지 않으면 기본 데이터베이스다.
 *                   ⚠️ 제작관리와 주고받는 기록은 **mfg-links** 라는 다른 데이터베이스에 있다.
 *                      그 쪽은 보안 규칙이 브라우저를 통째로 막아 둔 곳이라, 서버만 읽는다.
 */
function makeFirestoreRest(projectId, getToken, fetchImpl, databaseId) {
  const doFetch = fetchImpl || ((...a) => fetch(...a));
  const dbName = String(databaseId || "(default)");
  const root = BASE + "/projects/" + encodeURIComponent(projectId) + "/databases/" + encodeURIComponent(dbName) + "/documents";

  const docUrl = (collection, id) =>
    root + "/" + encodeURIComponent(collection) + "/" + encodeURIComponent(id);

  async function headers() {
    const token = await getToken();
    return { authorization: "Bearer " + token, "content-type": "application/json" };
  }

  return {
    /** 문서 하나. 없으면 null. */
    async get(collection, id) {
      const res = await doFetch(docUrl(collection, id), { headers: await headers() });
      if (res.status === 404) return null;
      const text = await res.text();
      if (!res.ok) throw new FirestoreRestError(res.status, text, "조회");
      const doc = JSON.parse(text);
      return Object.assign({ id }, decodeFields(doc.fields || {}));
    },

    /** 문서 하나를 지운다. **삭제 창구에서만** 쓴다 (2026-12-22 삭제 보안 강화).
     *  ⚠️ 없는 문서를 지우라고 해도 Firestore 는 성공으로 답한다 — 부르는 쪽에서 먼저 확인한다. */
    async remove(collection, id) {
      const res = await doFetch(docUrl(collection, id), { method: "DELETE", headers: await headers() });
      if (!res.ok && res.status !== 404) throw new FirestoreRestError(res.status, await res.text(), "삭제");
    },

    /** 보낸 칸만 덮어쓴다(merge). 나머지 칸은 그대로 둔다. */
    async patch(collection, id, patch) {
      const keys = Object.keys(patch || {});
      if (keys.length === 0) return;
      /* 직원 화면이 "바뀐 것만" 받아올 때 쓰는 표시를 서버에서도 남긴다.
         이게 없으면 고객이 누른 동의·서명 같은 변경이 직원 화면에
         15분 뒤(전체 재동기화) 에야 보인다. 서버 시각으로 찍는다. */
      const name = docUrl(collection, id).replace(/^https:\/\/firestore\.googleapis\.com\/v1\//, "");
      const write = {
        update: { name: name, fields: encodeFields(patch) },
        updateMask: { fieldPaths: keys },
        updateTransforms: [{ fieldPath: "_syncAt", setToServerValue: "REQUEST_TIME" }],
      };
      const res = await doFetch(root + ":commit", {
        method: "POST",
        headers: await headers(),
        /* 지울 칸은 mask 에만 들어가고 fields 에서는 빠진다 → Firestore 가 그 칸을 지운다 */
        body: JSON.stringify({ writes: [write] }),
      });
      if (!res.ok) throw new FirestoreRestError(res.status, await res.text(), "저장");
    },

    /**
     * 한 칸의 값이 같은 문서 하나를 찾는다. 없으면 null.
     * ⚠️ 운영의 accounts 는 문서 번호가 아이디가 아니라 acc-… 꼴이라,
     *    아이디로 찾으려면 이 길이 필요하다.
     */
    async findOneBy(collection, field, value) {
      const res = await doFetch(root + ":runQuery", {
        method: "POST",
        headers: await headers(),
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: collection }],
            where: { fieldFilter: { field: { fieldPath: field }, op: "EQUAL", value: encode(value) } },
            limit: 1,
          },
        }),
      });
      const text = await res.text();
      if (!res.ok) throw new FirestoreRestError(res.status, text, "검색");
      let rows = [];
      try { rows = JSON.parse(text); } catch (e) { rows = []; }
      for (const r of rows || []) {
        if (r && r.document && r.document.name) {
          const id = String(r.document.name).split("/").pop();
          return Object.assign({ id }, decodeFields(r.document.fields || {}));
        }
      }
      return null;
    },

    /**
     * 한 칸의 값이 같은 문서를 **모두** 찾는다 (업체 병합에서 옮길 자료를 모을 때 쓴다).
     * ⚠️ limit 로 한 번에 가져올 양을 제한한다. 남은 것은 부른 쪽이 다시 부른다.
     */
    async findAllBy(collection, field, value, limit) {
      const res = await doFetch(root + ":runQuery", {
        method: "POST",
        headers: await headers(),
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: collection }],
            where: { fieldFilter: { field: { fieldPath: field }, op: "EQUAL", value: encode(value) } },
            limit: Math.max(1, Math.min(500, Number(limit) || 200)),
          },
        }),
      });
      const text = await res.text();
      if (!res.ok) throw new FirestoreRestError(res.status, text, "검색");
      let rows = [];
      try { rows = JSON.parse(text); } catch (e) { rows = []; }
      const out = [];
      for (const r of rows || []) {
        if (r && r.document && r.document.name) {
          const id = String(r.document.name).split("/").pop();
          out.push(Object.assign({ id }, decodeFields(r.document.fields || {})));
        }
      }
      return out;
    },

    /** 새 문서를 만든다(ID 는 Firestore 가 정한다). */
    async create(collection, data) {
      const res = await doFetch(root + "/" + encodeURIComponent(collection), {
        method: "POST",
        headers: await headers(),
        body: JSON.stringify({ fields: encodeFields(data) }),
      });
      if (!res.ok) throw new FirestoreRestError(res.status, await res.text(), "추가");
    },
  };
}

module.exports = { makeFirestoreRest, encode, encodeFields, decode, decodeFields, FirestoreRestError, DELETE_FIELD};
