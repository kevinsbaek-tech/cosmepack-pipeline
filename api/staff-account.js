/* 계정 등록·수정·비밀번호 재설정. 부르는 사람의 권한은 토큰으로만 가린다. */
"use strict";

const { makeDeps, callerOf, send, bodyOf, guard } = require("./_lib/runtime.js");
const { saveStaffAccount } = require("./_lib/staff-auth.js");

module.exports = guard(async (req, res) => {
  if (req.method !== "POST") return send(res, 405, { ok: false, message: "허용되지 않은 방식" });
  const caller = await callerOf(req);
  const r = await saveStaffAccount(bodyOf(req), caller, makeDeps());
  return send(res, r.status, r);
});
