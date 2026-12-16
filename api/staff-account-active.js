/* 계정 사용중지·해제. 사용중지하면 이미 로그인한 세션도 끊는다. */
"use strict";

const { makeDeps, callerOf, send, bodyOf, guard } = require("./_lib/runtime.js");
const { setStaffActive } = require("./_lib/staff-auth.js");

module.exports = guard(async (req, res) => {
  if (req.method !== "POST") return send(res, 405, { ok: false, message: "허용되지 않은 방식" });
  const caller = await callerOf(req);
  const body = bodyOf(req);
  const r = await setStaffActive(body.username, body.active === true, caller, makeDeps());
  return send(res, r.status, r);
});
