import assert from "node:assert/strict";
import test from "node:test";
import { makeNeonUsageObserver } from "./requests/neon-observed-usage.mjs";

test("counts handler-visible retries, denied requests and failures without logging contents", async () => {
  const events = [];
  let now = 0;
  const usage = makeNeonUsageObserver(record => events.push(record), () => now);
  const denial = new Response("synthetic secret text", {status:401});
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.equal(await usage.invoke("ingress", () => { now++; return denial; }), denial);
  }
  await assert.rejects(usage.invoke("ingress", () => usage.query(() => {
    now += 9;
    throw Error("synthetic query content");
  })), /synthetic query content/);
  assert.equal((await usage.invoke("maintenance", () => usage.query(() => {
    now += 3;
    return new Response(null, {status:204});
  }))).status, 204);
  assert.deepEqual(events.filter(event => event.event === "finished"), [
    {route:"ingress", event:"finished", status:401, wallMs:1, queryStarts:0, queryFailures:0, queryWallMs:0},
    {route:"ingress", event:"finished", status:401, wallMs:1, queryStarts:0, queryFailures:0, queryWallMs:0},
    {route:"ingress", event:"finished", status:null, wallMs:9, queryStarts:1, queryFailures:1, queryWallMs:9},
    {route:"maintenance", event:"finished", status:204, wallMs:3, queryStarts:1, queryFailures:0, queryWallMs:3}
  ]);
  assert.equal(events.filter(event => event.event === "started").length, 4);
  assert.doesNotMatch(JSON.stringify(events), /secret|synthetic/);
});

test("concurrent invocations retain independent query totals and telemetry cannot interrupt maintenance", async () => {
  const events = [];
  const usage = makeNeonUsageObserver(event => events.push(event));
  let release;
  const blocked = new Promise(resolve => { release = resolve; });
  const slow = usage.invoke("ingress", async () => {
    await usage.query(() => blocked);
    return new Response(null, {status:200});
  });
  await usage.invoke("maintenance", () => new Response(null, {status:204}));
  release();
  await slow;
  assert.deepEqual(events.filter(event => event.event === "finished").map(event => [event.route,event.queryStarts]), [
    ["maintenance", 0], ["ingress", 1]
  ]);
  const failingReporter = makeNeonUsageObserver(() => { throw Error("log sink unavailable"); });
  assert.equal((await failingReporter.invoke("maintenance", () => new Response(null, {status:204}))).status, 204);
});
