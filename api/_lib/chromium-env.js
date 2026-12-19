/* Vercel 에서 Chrome 이 쓸 라이브러리를 풀게 만드는 장치
 *
 *  운영에서 확인한 실제 원인 (추측이 아니라 서버가 보내온 상태):
 *    @sparticuz/chromium 131 은 AWS_EXECUTION_ENV 또는 AWS_LAMBDA_JS_RUNTIME 을 보고
 *    자기가 Amazon Linux 위에 있다고 판단할 때만 bin/al2023.tar.br (libnss3 등) 을
 *    /tmp 에 풀고 LD_LIBRARY_PATH 를 세운다.
 *    Vercel 은 Lambda 와 같은 Amazon Linux 2023 위에서 돌지만 그 두 값을 주지 않는다.
 *    → 라이브러리가 풀리지 않아 Chrome 이 127 로 죽었다:
 *        /tmp/chromium: error while loading shared libraries: libnss3.so
 *
 *  그래서 Vercel 위일 때만 그 값을 채워 준다.
 *  ⚠️ 꾸러미 판은 올리지 않는다 — 판을 올리면 Chrome 자체가 바뀌어
 *     기존 제안서 출력 모양이 달라질 수 있다.
 *  ⚠️ 이미 누가 값을 준 환경(진짜 Lambda 등)은 건드리지 않는다.
 */
"use strict";

function Vercel에서_라이브러리를_풀게_한다(env) {
  if (!env.VERCEL) return null;                                        // Vercel 아니면 아무것도 하지 않는다
  if (env.AWS_EXECUTION_ENV || env.AWS_LAMBDA_JS_RUNTIME) return null; // 이미 있으면 그대로 둔다
  env.AWS_LAMBDA_JS_RUNTIME = "nodejs20.x";                            // → AL2023 묶음을 푼다
  return "nodejs20.x";
}

/** LD_LIBRARY_PATH 안 어딘가에 libnss3.so 가 실제로 있는가 */
function 라이브러리가_풀렸는가(env, 있는가) {
  const 길 = String(env.LD_LIBRARY_PATH || "").split(":");
  return 길.some((d) => !!d && 있는가(d + "/libnss3.so"));
}

module.exports = { Vercel에서_라이브러리를_풀게_한다, 라이브러리가_풀렸는가 };
