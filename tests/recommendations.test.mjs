import test from "node:test";
import assert from "node:assert/strict";

let handle;
globalThis.Deno = { serve: fn => { handle = fn }, env: { get: () => "test" } };
await import("../supabase/functions/generate-recommendations/index.ts");

const assessment = JSON.stringify({score: 15, gaps: [{ title: "Evacuation Routes" }]});
const request = (body = assessment, method = "POST") =>
  handle(new Request("https://example.test", {method, body: method === "POST" ? body : null}));

test("preflight, unsupported methods and invalid assessments", async () => {
  assert.equal((await request("", "OPTIONS")).status, 200);
  assert.equal((await request("", "GET")).status, 405);
  for (const body of ["", "{", "null", "{}"]) assert.equal((await request(body)).status, 400);
});

test("recovers from overload and joins text parts", async t => {
  let calls = 0;
  const mock = t.mock.method(globalThis, "fetch", async () => ++calls === 1
    ? new Response(null, {status: 503})
    : Response.json({candidates: [{content: {parts: [{text: "Review "}, {text: "routes"}]}}]}));
  assert.deepEqual(await (await request()).json(), {recommendations: "Review routes"});
  assert.equal(calls, 2);
  assert.match(mock.mock.calls[1].arguments[0], /gemini-3.1-flash-lite/);
});

for (const status of [503, 403, 200]) {
  test("handles unavailable or empty response " + status, async t => {
    const mock = t.mock.method(globalThis, "fetch", async () => Response.json({}, {status}));
    assert.equal((await request()).status, 503);
    assert.equal(mock.mock.callCount(), status === 503 ? 2 : 1);
  });
}
