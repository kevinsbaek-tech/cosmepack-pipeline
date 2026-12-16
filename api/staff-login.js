/* 직원 로그인 → 커스텀 토큰. 기존 로그인 화면이 그대로 쓰는 주소다. */
"use strict";

const { makeDeps, send, bodyOf, guard } = require("./_lib/runtime.js");
const { staffLogin } = require("./_lib/staff-auth.js");

module.exports = guard(async (req, res) => {
  if (req.method !== "POST") return send(res, 405, { ok: false, message: "허용되지 않은 방식" });
  const r = await staffLogin(bodyOf(req), makeDeps());
  return send(res, r.status, r);
});
