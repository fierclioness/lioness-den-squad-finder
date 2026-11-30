import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import test from "node:test";
import { makeNeonPreflightIngress, makeNeonScheduledHandler } from "./requests/neon-preflight.mjs";

const key = generateKeyPairSync("ed25519");
const publicKeyHex = key.publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex");
const accountIds = ["100000000000000001", "100000000000000002"];
const guildId = "100000000000000003";
const hour = 60 * 60 * 1000;
const allocatedAt = Date.UTC(2026, 10, 30);
const opensAt = allocatedAt + 24 * hour;
const closesAt = opensAt + 7 * 24 * hour;

function interaction({now, actor = accountIds[0], guild = guildId, type = 2}){
  const body = JSON.stringify({ id: "100000000000000090", type, guild_id: guild,
    member: { user: { id: actor, username: "synthetic.tester" } },
    data: { name: "squad", options: [{ type: 1, name: "mine" }] } });
  const timestamp = String(Math.floor(now / 1000));
  return new Request("https://example.invalid/discord", { method: "POST", body,
    headers: { "x-signature-timestamp": timestamp,
      "x-signature-ed25519": sign(null, Buffer.from(timestamp + body), key.privateKey).toString("hex") } });
}

test("Neon intake closes before the automatic deletion reserve can be spent", async () => {
  let now = opensAt - 1000;
  let queries = 0;
  const config = { publicKeyHex, guildId, accountIds, allocatedAt, opensAt, closesAt, clock: () => now,
    async query(sql){ queries++; return { rows: sql.includes("claim_interaction") ? [{accepted: true}] : [] }; } };
  assert.throws(() => makeNeonPreflightIngress({...config, opensAt: allocatedAt + 113 * hour,
    closesAt: allocatedAt + 281 * hour}), /deletion budget/);
  assert.throws(() => makeNeonPreflightIngress({...config, guildId: "1546529497925296199"}));
  assert.throws(() => makeNeonPreflightIngress({...config, accountIds: [accountIds[0], accountIds[0]]}));
  const handler = makeNeonPreflightIngress({...config, enabled: true});
  const paused = makeNeonPreflightIngress(config);
  assert.equal((await handler(interaction({now}))).status, 503);
  assert.equal(queries, 0);
  now = opensAt;
  const unauthorized = await (await handler(interaction({now, actor: "100000000000000004"}))).json();
  assert.equal(unauthorized.data.flags, 64);
  assert.match(unauthorized.data.content, /authorized testers/);
  assert.match((await (await handler(interaction({now, guild: "100000000000000007"}))).json()).data.content, /Lioness Den members only/);
  assert.equal(queries, 2); // The existing signed boundary claims replay IDs before Discord authorization.
  assert.equal((await paused(interaction({now}))).status, 503);
  assert.doesNotMatch((await (await handler(interaction({now}))).json()).data.content, /in development/);
  assert.ok(queries > 0);
  const previous = queries;
  now = closesAt;
  assert.equal((await handler(interaction({now}))).status, 503);
  assert.equal((await handler(interaction({now, type: 1}))).status, 503);
  assert.equal(queries, previous);
});

test("Neon scheduled route accepts only the configured schedule and keeps failures redacted", async () => {
  let cycles = 0;
  const handler = makeNeonScheduledHandler({triggerId: "trigger-synthetic", async runCycle(){
    cycles++;
    if(cycles === 1) throw Error("private diagnostic");
  }});
  const request = ({header, id = "trigger-synthetic", invocation = "local-1", type = "schedule"} = {}) =>
    new Request("https://example.invalid/schedule", { method: "POST",
      headers: header === undefined ? {} : {"x-neon-trigger-invocation-id": header},
      body: JSON.stringify({version: 1, invocation_id: invocation, trigger: { id, type },
        data: { scheduled_at: "2026-11-30T20:00:00Z" }}) });
  assert.equal((await handler(request())).status, 401);
  assert.equal((await handler(request({header: "local-1", id: "trigger-other"}))).status, 403);
  assert.equal((await handler(request({header: "local-1", invocation: "local-2"}))).status, 403);
  assert.equal((await handler(request({header: "local-1", type: "storage_object_created"}))).status, 403);
  assert.equal(cycles, 0);
  const failed = await handler(request({header: "local-1"}));
  assert.equal(failed.status, 503);
  assert.equal(await failed.text(), "");
  assert.equal((await handler(request({header: "local-1"}))).status, 204);
  assert.equal(cycles, 2);
});
