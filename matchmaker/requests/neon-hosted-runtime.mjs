// Neon entry point for the synthetic preflight only. All account IDs below are synthetic.
import pg from "pg";
import { makeNeonPreflightIngress, makeNeonScheduledHandler, neonSyntheticAccountIds, neonSyntheticGuildId } from "./neon-preflight.mjs";
import { makeRequestStore } from "./store.mjs";
import { makeNeonUsageObserver } from "./neon-observed-usage.mjs";
import { makeRequestMaintenance, makeRequestMembership } from "./maintenance.mjs";

const { Pool } = pg;
const guildId = neonSyntheticGuildId;
const accountIds = neonSyntheticAccountIds;
const phase = process.env.PHASE3_FUNCTION;
const role = phase === "ingress" ? "phase3_ingress" : "phase3_maintenance";
const revision = process.env.PHASE3_SYNTHETIC_REVISION;
const boundHost = process.env.PHASE3_ENDPOINT_HOST;
const closesAt = Number(process.env.PHASE3_CLOSES_AT);
const url = new URL(process.env.DATABASE_URL ?? "about:blank");
if (!["ingress", "maintenance"].includes(phase) || !Number.isSafeInteger(closesAt) || closesAt <= 0 ||
    typeof boundHost !== "string" || !/^ep-raspy-cherry-bc1x5cay\.[a-z0-9.-]+\.neon\.tech$/.test(boundHost) ||
    url.protocol !== "postgresql:" || url.hostname !== boundHost ||
    url.pathname !== "/den_matchmaker_phase3" || url.username !== role)
  throw Error("Isolated Phase 3 database target required");

const pool = new Pool({connectionString: url.toString(), max: 1, allowExitOnIdle: true,
  idleTimeoutMillis: 1000, connectionTimeoutMillis: 1800, statement_timeout: 1200});
pool.on("error", () => console.log("phase3 synthetic idle connection reset"));
const usage = makeNeonUsageObserver(event => console.log("phase3 observed usage " + JSON.stringify(event)));
async function query(sql, params) {
  try { return await usage.query(() => pool.query(sql, params)); }
  catch (error) {
    const status = /^[0-9A-Z]{5}$/.test(error.code ?? "") ? error.code : "unavailable";
    console.log("phase3 synthetic database status " + status);
    throw Error("Private PostgreSQL query failed");
  }
}
const ingress = phase === "ingress" ? makeNeonPreflightIngress({
  guildId, accountIds, query,
  publicKeyHex: process.env.PHASE3_TEST_PUBLIC_KEY,
  allocatedAt: Number(process.env.PHASE3_ALLOCATED_AT),
  opensAt: Number(process.env.PHASE3_OPENS_AT),
  closesAt,
  enabled: process.env.PHASE3_INGRESS_ENABLED === "true"
}) : null;

let maintenance = null;
if (phase === "maintenance") {
  const store = makeRequestStore({query, allowedTesterIds: new Set(accountIds)});
  const membership = makeRequestMembership({
    store, guildId,
    lookupMember: async id => process.env.PHASE3_SIMULATE_DEPARTURE === "true" && id === accountIds[1]
      ? "departed" : "present"
  });
  const runRequests = makeRequestMaintenance({store, membership, deliverOne: async () => "idle"});
  maintenance = makeNeonScheduledHandler({
    triggerId: process.env.PHASE3_TRIGGER_ID,
    async runCycle() {
      if (Date.now() >= closesAt) return;
      const result = await runRequests();
      await query("select matchmaker_internal.expire_due_listings(50)");
      await query("select * from matchmaker_internal.purge_expired_transient_rows(50)");
      await query("select matchmaker_internal.purge_resolved_listings(50)");
      await query(`insert into matchmaker_internal.phase3_preflight_runs(singleton, last_ok, cycles, removed)
        values(true, clock_timestamp(), 1, $1)
        on conflict(singleton) do update set last_ok=excluded.last_ok,
          cycles=phase3_preflight_runs.cycles+1, removed=phase3_preflight_runs.removed+excluded.removed`, [result.members.removed]);
      console.log("phase3 synthetic maintenance completed");
    }
  });
}

export default function handler(request) {
  const path = new URL(request.url).pathname;
  const route = path === "/interactions" && ingress ? "ingress" :
    path === "/schedule" && maintenance ? "maintenance" : "unmatched";
  return usage.invoke(route, () => dispatch(request, route));
}

async function dispatch(request, route) {
  if (route === "ingress") {
    let response;
    try { response = await ingress(request); }
    catch {
      console.log("phase3 synthetic interaction handler error");
      response = new Response(null, {status: 503});
    }
    response.headers.set("x-phase3-synthetic-revision", revision ?? "");
    return response;
  }
  if (route === "maintenance") return maintenance(request);
  return new Response(null, {status: 404});
}
