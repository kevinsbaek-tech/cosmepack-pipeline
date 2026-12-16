/* 공급계약서 서명. 업체명이 아니라 업체 고유 ID 로 찾는다. */
"use strict";

const { makeDeps, send, bodyOf, guard } = require("./_lib/runtime.js");
const { signContract } = require("./_lib/customer-api.js");

module.exports = guard(async (req, res) => {
  if (req.method !== "POST") return send(res, 405, { ok: false, message: "허용되지 않은 방식" });
  const r = await signContract(bodyOf(req), makeDeps());
  return send(res, r.status, r);
});
