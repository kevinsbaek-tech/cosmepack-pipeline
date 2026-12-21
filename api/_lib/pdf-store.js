/* 발송 PDF 원본 보관소 (Firebase Storage)
 *
 *  대표님이 승인한 원칙을 코드로 못 박아 둔 곳이다.
 *    · 보관한 PDF 는 **덮어쓸 수 없다** — 같은 이름으로 다시 올리면 서버가 거절한다
 *    · 올린 파일의 **SHA-256** 을 함께 기록한다. 직원이 내려받은 파일과 대조할 수 있다
 *    · 지우는 길은 **아예 만들지 않는다** — 이 파일에 삭제 함수가 없다
 *    · 저장소는 외부에 열려 있지 않다. 서버만 읽고 쓴다
 *
 *  저장 경로
 *    sent-pdf/<고객사번호>/<제안서번호>/<발송본번호>.pdf
 *    고객사번호가 경로에 들어 있어, 열람 권한을 확인할 때 경로만으로도 주인을 알 수 있다.
 *
 *  ⚠️ 과거에 발송한 PDF 를 다시 만들어 넣지 않는다. 이 모듈은 **새로 만든 파일만** 받는다.
 */
"use strict";

const crypto = require("crypto");

const DEFAULT_BUCKET = "cosmepack-quotatio.firebasestorage.app";
const UPLOAD_BASE = "https://storage.googleapis.com/upload/storage/v1/b/";
const OBJECT_BASE = "https://storage.googleapis.com/storage/v1/b/";

/** 경로에 쓸 수 없는 글자를 막는다 (../ 같은 장난도 함께 막힌다) */
function safePart(v, what) {
  const s = String(v == null ? "" : v).trim();
  if (!s) throw new Error(what + " 가 비어 있습니다.");
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(s)) throw new Error(what + " 에 쓸 수 없는 글자가 있습니다.");
  return s;
}

function pdfPath({ clientId, proposalId, versionId }) {
  return "sent-pdf/" + safePart(clientId, "고객사번호") +
    "/" + safePart(proposalId, "제안서번호") +
    "/" + safePart(versionId, "발송본번호") + ".pdf";
}

function sha256Hex(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

/** 경로의 주인이 이 고객사인가 — 다른 고객사의 PDF 를 건드리지 못하게 한다 */
function pathBelongsToClient(path, clientId) {
  const want = "sent-pdf/" + String(clientId || "").trim() + "/";
  return typeof path === "string" && path.indexOf(want) === 0 && path.slice(-4) === ".pdf";
}

function makePdfStore(opts) {
  const o = opts || {};
  const bucket = o.bucket || process.env.PDF_BUCKET || DEFAULT_BUCKET;
  const getToken = o.getAccessToken;
  const doFetch = o.fetch || fetch;
  if (typeof getToken !== "function") throw new Error("서버 자격이 없습니다.");

  const auth = async () => ({ authorization: "Bearer " + (await getToken()) });

  return {
    bucket,
    pdfPath,
    sha256Hex,
    pathBelongsToClient,

    /** 새 PDF 를 보관한다. 같은 이름이 이미 있으면 **실패**한다 (덮어쓰기 금지) */
    async save({ clientId, proposalId, versionId, bytes }) {
      if (!bytes || !bytes.length) throw new Error("빈 파일은 보관하지 않습니다.");
      const path = pdfPath({ clientId, proposalId, versionId });
      const sha256 = sha256Hex(bytes);
      const url = UPLOAD_BASE + encodeURIComponent(bucket) + "/o" +
        "?uploadType=media&name=" + encodeURIComponent(path) +
        "&ifGenerationMatch=0";          // ← 이미 있으면 서버가 거절한다
      const res = await doFetch(url, {
        method: "POST",
        headers: Object.assign(await auth(), { "content-type": "application/pdf" }),
        body: bytes,
      });
      if (res.status === 412 || res.status === 409) {
        throw new Error("이미 보관된 발송본입니다. 기존 PDF 는 덮어쓰지 않습니다.");
      }
      if (!res.ok) throw new Error("PDF 보관 실패 HTTP " + res.status);
      const meta = await res.json().catch(() => ({}));
      return {
        path,
        sha256,
        size: bytes.length,
        bucket,
        generation: meta && meta.generation ? String(meta.generation) : "",
      };
    },

    /** 보관된 파일이 **있는지와 크기만** 본다 (내려받지 않는다).
     *
     *  일괄 공개처럼 여러 건을 한꺼번에 확인할 때 쓴다 — 100건을 모두 내려받지 않기 위해서다.
     *  ⚠️ 읽지 못하면 null 을 돌려준다. **있다고 단정하지 않는다.**
     *  ⚠️ 지문(SHA-256) 대조는 여기서 하지 않는다. 고객에게 내보내는 read() 가 매번 다시 잰다. */
    async stat(path) {
      const url = OBJECT_BASE + encodeURIComponent(bucket) + "/o/" + encodeURIComponent(path);
      let res;
      try { res = await doFetch(url, { headers: await auth() }); } catch (e) { return null; }
      if (res.status === 404) return { exists: false, size: 0 };
      if (!res.ok) return null;                       // 권한·장애 — 모르는 것이다
      const meta = await res.json().catch(() => null);
      if (!meta) return null;
      return { exists: true, size: Number(meta.size) || 0, generation: String(meta.generation || "") };
    },

    /** 보관된 PDF 를 읽어 온다. 읽을 때마다 지문을 다시 재어 바뀌지 않았는지 확인한다 */
    async read(path, expectSha256) {
      const url = OBJECT_BASE + encodeURIComponent(bucket) + "/o/" + encodeURIComponent(path) + "?alt=media";
      const res = await doFetch(url, { headers: await auth() });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error("PDF 읽기 실패 HTTP " + res.status);
      const buf = Buffer.from(await res.arrayBuffer());
      const got = sha256Hex(buf);
      if (expectSha256 && got !== expectSha256) {
        /* 보관 당시와 내용이 다르다 — 내보내지 않는다 */
        throw new Error("보관된 PDF 의 무결성 확인에 실패했습니다.");
      }
      return { bytes: buf, sha256: got, size: buf.length };
    },
  };
}

module.exports = { makePdfStore, pdfPath, sha256Hex, pathBelongsToClient, safePart, DEFAULT_BUCKET };
