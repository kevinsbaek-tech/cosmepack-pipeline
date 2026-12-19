/* Vercel 에서 Chrome 라이브러리를 풀게 만드는 장치 시험
 *
 *  운영에서 확인한 사실:
 *    @sparticuz/chromium 131 은 AWS_EXECUTION_ENV 또는 AWS_LAMBDA_JS_RUNTIME 을 보고
 *    자기가 Amazon Linux 위에 있다고 판단할 때만 libnss3 등을 /tmp 에 푼다.
 *    Vercel 은 그 값을 주지 않아서 Chrome 이 127 로 죽었다.
 */
"use strict";
const path = require("path");
const __테스트용 = require(path.join(__dirname, "..", "..", "api", "_lib", "chromium-env.js"));
const 푼다 = __테스트용.Vercel에서_라이브러리를_풀게_한다;
const 풀렸나 = __테스트용.라이브러리가_풀렸는가;

let 통과 = 0, 실패 = 0;
const 본다 = (이름, 실제, 기대) => {
  const 같다 = JSON.stringify(실제) === JSON.stringify(기대);
  if (같다) { 통과++; } else { 실패++; console.error("  ✗ " + 이름 + " — 받은 값: " + JSON.stringify(실제) + " / 기대: " + JSON.stringify(기대)); }
};

/* ① Vercel 위에서는 값을 채워 준다 — 이게 없으면 라이브러리가 풀리지 않는다 */
{
  const env = { VERCEL: "1" };
  본다("Vercel 이면 채운다", 푼다(env), "nodejs20.x");
  본다("채운 값이 환경에 들어간다", env.AWS_LAMBDA_JS_RUNTIME, "nodejs20.x");
}

/* ② Vercel 이 아니면 아무것도 건드리지 않는다 (직원 컴퓨터·CI 등) */
{
  const env = {};
  본다("Vercel 아니면 안 건드린다", 푼다(env), null);
  본다("환경이 그대로다", env.AWS_LAMBDA_JS_RUNTIME, undefined);
}

/* ③ 이미 누가 값을 준 환경은 덮어쓰지 않는다 — 진짜 Lambda 를 망가뜨리지 않는다 */
{
  const env = { VERCEL: "1", AWS_EXECUTION_ENV: "AWS_Lambda_nodejs22.x" };
  본다("AWS_EXECUTION_ENV 있으면 그대로 둔다", 푼다(env), null);
  본다("덮어쓰지 않는다", env.AWS_LAMBDA_JS_RUNTIME, undefined);
}
{
  const env = { VERCEL: "1", AWS_LAMBDA_JS_RUNTIME: "nodejs22.x" };
  본다("AWS_LAMBDA_JS_RUNTIME 있으면 그대로 둔다", 푼다(env), null);
  본다("원래 값이 유지된다", env.AWS_LAMBDA_JS_RUNTIME, "nodejs22.x");
}

/* ④ 두 번 불러도 같은 결과 (요청마다 불린다) */
{
  const env = { VERCEL: "1" };
  푼다(env);
  본다("두 번째는 그대로 둔다", 푼다(env), null);
  본다("값이 한 번만 들어간다", env.AWS_LAMBDA_JS_RUNTIME, "nodejs20.x");
}

/* ⑤ 띄우기 전 관문 — 라이브러리가 없으면 Chrome 을 띄우지 않는다 */
{
  const 없다 = () => false;
  본다("LD_LIBRARY_PATH 가 비면 막는다", 풀렸나({}, 없다), false);
  본다("경로는 있는데 파일이 없으면 막는다", 풀렸나({ LD_LIBRARY_PATH: "/tmp/al2023/lib:/lib64" }, 없다), false);
  본다("libnss3 가 있으면 통과한다",
    풀렸나({ LD_LIBRARY_PATH: "/lib64:/tmp/al2023/lib" }, (f) => f === "/tmp/al2023/lib/libnss3.so"), true);
  본다("엉뚱한 파일이 있어도 통과시키지 않는다",
    풀렸나({ LD_LIBRARY_PATH: "/tmp/al2023/lib" }, (f) => f === "/tmp/al2023/lib/libGLESv2.so"), false);
}

/* ⑥ 운영에서 실제로 관찰된 상태 그대로 — 이 값이면 반드시 막혀야 한다 */
{
  const 운영에서본값 = "/var/lang/lib:/lib64:/usr/lib64:/var/runtime:/var/runtime/lib:/var/task:/var/task/lib:/opt/lib";
  본다("고치기 전 운영 상태는 막힌다", 풀렸나({ LD_LIBRARY_PATH: 운영에서본값 }, () => false), false);
}

console.log("\nChrome 라이브러리 환경 — 통과 " + 통과 + "건 / 실패 " + 실패 + "건");
if (실패 > 0) { console.error("이상 있음"); process.exit(1); }
console.log("이상 없음");
