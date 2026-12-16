/* 고객 링크가 보는 문서. 서버가 보낼 것만 골라 보낸다(원가·연락처 등은 제외).
   Admin SDK 는 보안 규칙을 지나치므로, 걸러내기는 반드시 여기서 한다. */
"use strict";

const { makeDeps, send, bodyOf, guard } = require("./_lib/runtime.js");
const { getCustomerDoc, patchCustomerDoc } = require("./_lib/customer-api.js");

module.exports = guard(async (req, res) => {
  const deps = makeDeps();

  if (req.method === "GET") {
    const url = new URL(req.url, "https://localhost");
    const r = await getCustomerDoc(
      { kind: url.searchParams.get("kind"), id: url.searchParams.get("id") },
      deps
    );
    return send(res, r.status, r);
  }

  if (req.method === "POST") {
    const body = bodyOf(req);
    const r = await patchCustomerDoc({ kind: body.kind, id: body.id }, body.patch || {}, deps);
    return send(res, r.status, r);
  }

  return send(res, 405, { ok: false, message: "허용되지 않은 방식" });
});
