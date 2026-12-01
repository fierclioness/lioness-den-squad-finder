// Runs only on the explicitly authorized, private Phase 3 workflow.
import { spawnSync } from "node:child_process";
import { generateKeyPairSync, randomBytes, randomInt, sign } from "node:crypto";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import {assertSandboxApplication, verifySandboxGuild} from "../requests/sandbox.mjs";
import {neonSyntheticAccountIds, neonSyntheticGuildId} from "../requests/neon-preflight.mjs";

const { Client } = pg;
const projectId = "broad-frost-01018980";
const branchId = "br-restless-waterfall-bc771w6d";
const endpointId = "ep-raspy-cherry-bc1x5cay";
const database = "den_matchmaker_phase3";
const awsRegion = "aws-us-east-1";
const api = "https://console.neon.tech/api/v2/projects/" + projectId;
const ref = "refs/heads/feature/request-to-squad-up-phase-3";
const ingress = "phase3ingress";
const worker = "phase3maintenance";
const scheduleName = "phase3preflight";
const coldOnly = process.env.PHASE3_COLD_ONLY === "true";
const auditOnly = process.env.PHASE3_AUDIT_ONLY === "true";
const ingressOnly = process.env.PHASE3_INGRESS_ONLY === "true";
const immutableOnly = process.env.PHASE3_IMMUTABLE_ONLY === "true";
const syntheticReplayIds = [];
const source = "matchmaker/requests/neon-hosted-runtime.mjs";
const revisionHeader = "x-phase3-synthetic-revision";
const rolloutSettleMs = 65000;
const [a,b] = neonSyntheticAccountIds;
const guild = neonSyntheticGuildId;
let step = "workflow isolation";
let triggerId;
let credential;
let control;
let rollbackIngress;
let ingressClosed = false;
let failed = false;
class PreflightFailure extends Error {}
const fail = (reason) => { throw new PreflightFailure(reason); };

async function read(path, method = "GET") {
  const response = await fetch(api + path, {method, headers: {Authorization: "Bearer " + credential},
    signal: AbortSignal.timeout(10000), redirect: "error"});
  if (!response.ok) fail("Neon API refused a read with HTTP " + response.status);
  return response.json();
}

function neon(args, { raw = false, ignoreOutput = false } = {}) {
  const result = spawnSync("neon", [...args, "--project-id", projectId, "--branch", branchId,
    ...(raw ? [] : ["--output", "json"])], {encoding: "utf8", timeout: 50000, maxBuffer: 1024 * 1024});
  const operation = args[0] === "connection-string" ? args[0] : args.slice(0, 2).join(" ");
  if (result.status !== 0 || result.error) {
    const output = result.stderr + "\n" + result.stdout;
    const reason = /\b403\b|forbidden|permission denied|not authorized to/i.test(output)
      ? "permission denied by Neon"
      : /\b401\b|unauthorized|authentication failed/i.test(output)
        ? "authentication refused by Neon"
        : /unknown argument|invalid option|unknown command/i.test(output)
          ? "unsupported CLI command option"
          : /esbuild|could not resolve|build failed|bundle/i.test(output)
            ? "source bundling or build failed"
            : /\b402\b|requires a paid|upgrade.*plan|billing/i.test(output)
              ? "billing or plan gate"
              : /\b400\b|invalid/i.test(output)
                ? "provider rejected a deployment input"
                : "unclassified CLI error";
    fail("Pinned Neon CLI " + operation + " failed (" + reason + ")");
  }
  if (ignoreOutput) return;
  if (raw) return result.stdout.trim();
  try { return JSON.parse(result.stdout); }
  catch { fail("Neon returned non-JSON output during " + operation); }
}

function functionUrl(slug) {
  const receipt = neon(["functions", "get", slug]);
  const fn = receipt.function ?? receipt;
  const url = new URL(fn.invocation_url);
  if (url.protocol !== "https:" || !url.hostname.startsWith(branchId + "-" + slug + ".") ||
      !url.hostname.endsWith(".us-east-1.aws.neon.tech") || url.username || url.password)
    fail("Unexpected function invocation endpoint");
  return url;
}

function deploy(slug, options) {
  const flags = Object.entries(options).flatMap(([name, value]) => ["--env", name + "=" + value]);
  neon(["functions", "deploy", slug, "--src", source, "--wait", ...flags]);
  return functionUrl(slug);
}

const internal = "matchmaker_internal";
const requests = "matchmaker_requests";
const roles = {
  phase3_ingress: {
    internal: ["prepare_preview", "confirm_preview", "cancel_preview", "claim_interaction", "close_with_post_guard"],
    requests: ["lock_writes", "is_blocked", "listing_ended", "prepare_request", "request_gate",
      "send_request", "decide_request", "set_block", "block_from_request", "set_preferences"],
    tables: {
      squad_listings: "select,insert,update", discord_interaction_replays: "select,insert",
      pending_previews: "select,insert,update,delete", post_outbox: "select,update",
      post_receipts: "select", cleanup_outbox: "select,insert"
    },
    sequence: ["squad_listings"]
  },
  phase3_maintenance: {
    internal: ["close_my_listing", "expire_due_listings", "purge_expired_transient_rows", "purge_resolved_listings"],
    requests: ["lock_writes", "listing_ended", "member_left", "cleanup"],
    tables: {
      squad_listings: "select,update,delete", discord_interaction_replays: "select,update,delete",
      pending_previews: "select,update,delete", post_outbox: "select,update,delete",
      post_receipts: "select,delete", cleanup_outbox: "select,insert,delete",
      reconciliation_audit: "select,delete", phase3_preflight_runs: "select,insert,update"
    },
    sequence: []
  }
};

async function installRuntimeRoles(passwords) {
  const scripts = [
    "supabase-schema", "storage-operations", "post-outbox", "cleanup-outbox",
    "post-close-race", "manual-reconciliation", "expiry-outbox", "retention-maintenance", "requests/schema"
  ];
  await control.query("begin");
  try {
    await control.query("select pg_advisory_xact_lock(326292682)");
    const initialized = (await control.query("select to_regclass('matchmaker_internal.phase3_preflight_runs') as marker")).rows[0].marker;
    if (!initialized) {
      for (const name of ["anon", "authenticated", "service_role", ...Object.keys(roles)]) {
        const existing = await control.query("select 1 from pg_roles where rolname=$1", [name]);
        if (existing.rowCount) fail("Unexpected role in new Phase 3 database");
        await control.query("create role " + name + " nologin");
      }
      for (const name of scripts) {
        let sql = await readFile("matchmaker/" + name + ".review.sql", "utf8");
        sql = sql.replace(/^\\set ON_ERROR_STOP on\r?\n/m, "")
          .replace(/^begin;\s*$/m, "").replace(/^commit;\s*$/m, "");
        if (name === "requests/schema") {
          const guard = "current_database() <> 'matchmaker_test'";
          if (sql.split(guard).length !== 2) fail("Unexpected disposable SQL guard");
          sql = sql.replace(guard, "current_database() <> 'den_matchmaker_phase3'");
        }
        await control.query(sql);
      }
      await control.query(`create table matchmaker_internal.phase3_preflight_runs(
        singleton boolean primary key check(singleton), last_ok timestamptz not null,
        cycles integer not null, removed integer not null);
        alter table matchmaker_internal.phase3_preflight_runs enable row level security`);
      for (const [role, perms] of Object.entries(roles)) {
        await control.query("grant usage on schema " + internal + ", " + requests + " to " + role);
        for (const [table, grants] of Object.entries(perms.tables)) {
          await control.query("grant " + grants + " on " + internal + "." + table + " to " + role);
          await control.query("create policy " + role + " on " + internal + "." + table +
            " to " + role + " using (true) with check (true)");
        }
        for (const table of perms.sequence) {
          const { rows } = await control.query("select pg_get_serial_sequence($1, 'id') as sequence", [internal + "." + table]);
          const qualified = rows[0]?.sequence;
          if (!/^matchmaker_internal\.[a-z_]+$/.test(qualified ?? "")) fail("Unexpected private sequence");
          await control.query("grant usage, select on sequence " + qualified + " to " + role);
        }
        for (const table of ["preferences", "blocks", "drafts", "requests", "send_events", "notices"]) {
          const grants = role === "phase3_ingress" ? "select,insert,update,delete" : "select,update,delete";
          await control.query("grant " + grants + " on " + requests + "." + table + " to " + role);
          await control.query("create policy " + role + " on " + requests + "." + table +
            " to " + role + " using (true) with check (true)");
        }
        for (const [schema, names] of [[internal, perms.internal], [requests, perms.requests]]) {
          const { rows } = await control.query(`select p.oid::regprocedure::text as signature
            from pg_proc p join pg_namespace n on p.pronamespace=n.oid
            where n.nspname=$1 and p.proname=any($2)`, [schema, names]);
          if (rows.length !== names.length || rows.some(row => !row.signature.startsWith(schema + ".")))
            fail("Unexpected function scope");
          for (const { signature } of rows) {
            await control.query("grant execute on function " + signature + " to " + role);
          }
        }
      }
    }
    for (const [role, password] of Object.entries(passwords))
      await control.query("alter role " + role + " login password '" + password + "'");
    const { rows: [checks] } = await control.query(`select
      has_function_privilege('phase3_ingress','matchmaker_internal.enqueue_post(bigint)','execute') as can_publish,
      has_function_privilege('phase3_ingress','matchmaker_requests.cleanup()','execute') as ingress_can_purge,
      has_function_privilege('phase3_maintenance','matchmaker_requests.cleanup()','execute') as worker_can_purge,
      has_table_privilege('anon','matchmaker_requests.requests','select') as anon_can_read,
      has_table_privilege('phase3_ingress','matchmaker_internal.phase3_preflight_runs','update') as ingress_can_edit_health`);
    if (checks.can_publish || checks.ingress_can_purge || !checks.worker_can_purge ||
        checks.anon_can_read || checks.ingress_can_edit_health)
      fail("Role isolation check failed");
    await control.query("commit");
  } catch (error) {
    await control.query("rollback");
    throw error;
  }
}

function invokeUrl(root, path) {
  return new URL(path, root);
}
function syntheticInteractionId() {
  const id = "1000000000" + String(randomInt(100000000, 1000000000));
  syntheticReplayIds.push(id);
  return id;
}

function signedPacket(keys, actor, interactionId, type = 2) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const body = JSON.stringify({
    id: interactionId, guild_id: guild, type,
    member: { user: { id: actor, username: "synthetic.tester" } },
    data: { name: "squad", options: [{type: 1, name: "mine"}] }
  });
  return {method: "POST", body, headers: {"x-signature-timestamp": timestamp,
    "x-signature-ed25519": sign(null, Buffer.from(timestamp + body), keys.privateKey).toString("hex")}};
}

async function waitForCycle(prior, minimumRemoved = 0) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const { rows: [status] } = await control.query("select cycles,removed from matchmaker_internal.phase3_preflight_runs");
    if (status?.cycles > prior && status.removed >= minimumRemoved) return status;
    await delay(3000);
  }
  fail("Native schedule did not complete within the bounded observation window");
}

function postIngress(root, options = {}) {
  return fetch(invokeUrl(root, "/interactions"), {
    method:"POST", body:"{}", ...options, redirect:"error", signal:AbortSignal.timeout(4000),
    headers:{...options.headers, connection:"close"}
  });
}

function checkIngressRevision(response, revision, status, label) {
  const marker = response.headers.get(revisionHeader);
  if (marker !== revision || response.status !== status) {
    fail(label + " returned HTTP " + response.status + " from " +
      (marker === revision ? "the intended revision" : marker ? "a different tagged revision" : "an untagged response"));
  }
}

async function observeIngressRollout(root, revision, status, previousRevision) {
  const start = performance.now();
  const during = new Map();

  // Neon can still route requests to the previous version for around a minute
  // after deploy --wait completes. Early probes are unsigned and diagnostic only.
  for (const offset of [0, 5000, 15000, 30000, 45000]) {
    await delay(Math.max(0, offset - (performance.now() - start)));
    let result;
    try {
      const response = await postIngress(root);
      const marker = response.headers.get(revisionHeader);
      const origin = marker === revision ? "target" :
        marker && marker === previousRevision ? "previous" : marker ? "other-tagged" : "untagged";
      result = origin + "/" + response.status;
      await response.body?.cancel();
    } catch {
      result = "transport error";
    }
    during.set(result, (during.get(result) ?? 0) + 1);
  }
  console.log("Ingress during rollout: " + [...during].map(([result, count]) => result + "=" + count).join(", ") + ".");
  await delay(Math.max(0, rolloutSettleMs - (performance.now() - start)));
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await postIngress(root);
    checkIngressRevision(response, revision, status, "Post-rollout probe " + (attempt + 1));
    await response.body?.cancel();
  }
  console.log("PASS: three consecutive fresh connections reached the intended ingress revision with HTTP " + status +
    " after " + Math.round(performance.now() - start) + " ms.");
}

async function verifyConsecutiveIngress(root, revision, keys) {
  const timings = [];
  for (const actor of [a, b, a]) {
    const began = performance.now();
    const response = await postIngress(root, signedPacket(keys, actor, syntheticInteractionId()));
    const elapsed = Math.round(performance.now() - began);
    checkIngressRevision(response, revision, 200, "Authorized interaction");
    const reply = await response.json();
    if (reply?.data?.flags !== 64 || !/active gaming listing/i.test(reply.data.content ?? ""))
      fail("Synthetic ingress did not return the private listing response");
    if (elapsed >= 3000) fail("Synthetic ingress exceeded the three-second deadline at " + elapsed + " ms");
    timings.push(elapsed);

    const denied = await postIngress(root, signedPacket(keys, "100000000000000003", syntheticInteractionId()));
    checkIngressRevision(denied, revision, 200, "Signed outsider denial");
    const blocked = await denied.json();
    if (blocked?.data?.flags !== 64 || !/authorized testers/i.test(blocked.data.content ?? ""))
      fail("Hosted outsider response did not match the private allowlist denial");

    const unsigned = await postIngress(root);
    checkIngressRevision(unsigned, revision, 401, "Unsigned interaction");
    await unsigned.body?.cancel();
  }
  console.log("PASS: nine consecutive requests matched the intended revision, including both authorized testers," +
    " signed outsider refusals and unsigned refusals. Private reply times: " + timings.join(", ") + " ms.");
}

function listFunctions() {
  const result = neon(["functions", "list"]);
  const functions = result.functions ?? result;
  if (!Array.isArray(functions) || functions.some(entry => typeof entry?.slug !== "string"))
    fail("Unexpected Neon Functions list");
  return functions;
}

async function retireImmutableIngress(slug, root, keys) {
  const installed = listFunctions().some(entry => entry.slug === slug);
  if (!installed && !root) return;
  const endpoint = root ?? functionUrl(slug);
  if (installed) neon(["functions", "delete", slug], {ignoreOutput:true});
  await delay(rolloutSettleMs);
  if (listFunctions().some(entry => entry.slug === slug))
    fail("Retired synthetic endpoint remained registered");
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await postIngress(endpoint, signedPacket(keys, a, syntheticInteractionId()));
    if (![404, 410, 503].includes(response.status) || response.headers.has(revisionHeader))
      fail("Retired synthetic endpoint returned HTTP " + response.status +
        (response.headers.has(revisionHeader) ? " from a tagged release" : "") + " to a signed interaction");
    await response.body?.cancel();
  }
  console.log("PASS: the retired release was absent from Neon and refused three signed interactions.");
}

async function testImmutableIngress(ingressEnv, keys) {
  for (let release = 1; release <= 2; release++) {
    const slug = "phase3probe" + randomBytes(4).toString("hex");
    if (listFunctions().some(entry => entry.slug === slug))
      fail("Expected an unused version-specific function name");
    const revision = randomBytes(12).toString("hex");
    const opensAt = Date.now();
    const closesAt = Math.min(Number(ingressEnv.PHASE3_CLOSES_AT), opensAt + 4 * 60 * 1000);
    if (closesAt - opensAt < 3 * 60 * 1000) fail("Insufficient time before the synthetic cutoff");

    let root;
    try {
      step = "deploying isolated version-specific release " + release;
      root = deploy(slug, {...ingressEnv, PHASE3_OPENS_AT: opensAt, PHASE3_CLOSES_AT: closesAt,
        PHASE3_SYNTHETIC_REVISION: revision});
      await observeIngressRollout(root, revision, 401);
      const receipt = neon(["functions", "get", slug]);
      const { current_deployment: current, active_deployment: active } = receipt.function ?? receipt;
      if (current?.id == null || active?.id !== current.id || active.status !== "completed")
        fail("The Neon control plane did not report the completed release as active");
      console.log("PASS: Neon reported the intended new release as its completed active deployment.");
      await verifyConsecutiveIngress(root, revision, keys);
    } finally {
      await retireImmutableIngress(slug, root, keys);
    }
    console.log("PASS: completed isolated release " + release + " of 2 and verified its retirement.");
  }
}

async function deployClosedIngress(revision) {
  const directory = await mkdtemp(join(tmpdir(), "phase3-neon-closed-"));
  const entry = join(directory, "index.mjs");
  const header = JSON.stringify(revision);
  await writeFile(entry, 'export default () => new Response(null, { status: 503, headers: { "x-phase3-synthetic-revision": ' + header + ' } });\n');
  neon(["functions", "deploy", ingress, "--src", entry, "--no-bundle", "--wait"]);
  return functionUrl(ingress);
}

async function auditClosedEnvironment() {
  step = "confirming both isolated functions and the native schedule are paused";
  const scheduleReceipt = neon(["triggers", "list"]);
  const triggers = scheduleReceipt.triggers ?? scheduleReceipt;
  if (!Array.isArray(triggers) || triggers.length !== 1 || triggers[0].name !== scheduleName ||
      triggers[0].enabled !== false)
    fail("The native schedule did not read back as disabled");
  if (listFunctions().some(entry => /^phase3probe[0-9a-f]{8}$/.test(entry.slug)))
    fail("Temporary version-specific functions remain registered");
  const ingressUrl = functionUrl(ingress);
  const workerUrl = functionUrl(worker);
  const rejected = await fetch(invokeUrl(ingressUrl, "/interactions"), {method:"POST",
    body:"{}", redirect:"error", signal:AbortSignal.timeout(4500)});
  if (rejected.status !== 503) fail("Paused ingress returned HTTP " + rejected.status);
  const workerReply = await fetch(invokeUrl(workerUrl, "/schedule"), {method:"POST",
    body:"{}", headers:{"x-neon-trigger-invocation-id":"unsigned-synthetic-check"},
    redirect:"error", signal:AbortSignal.timeout(4500)});
  if (workerReply.status !== 401) fail("Unsigned scheduled route returned HTTP " + workerReply.status);
  console.log("PASS: synthetic ingress is closed, unsigned maintenance is denied and the test trigger is disabled.");

  step = "checking logical database size against the cleanup reserve";
  const {rows: [size]} = await control.query("select pg_database_size(current_database()) as bytes");
  const bytes = Number(size?.bytes);
  if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > 750_000_000)
    fail("Logical database size did not leave the expected storage margin");
  console.log("PASS: logical Postgres database size is " + bytes + " bytes, below the 750 MB intake ceiling.");

  step = "checking that hosted synthetic records were cleaned up";
  const {rows: [counts]} = await control.query(`select
    (select count(*)::int from matchmaker_requests.requests) as requests,
    (select count(*)::int from matchmaker_requests.preferences) as preferences,
    (select count(*)::int from matchmaker_requests.blocks) as blocks,
    (select count(*)::int from matchmaker_requests.drafts) as drafts,
    (select count(*)::int from matchmaker_requests.notices) as notices,
    (select count(*)::int from matchmaker_requests.send_events) as send_events,
    (select count(*)::int from matchmaker_internal.squad_listings) as listings,
    (select count(*)::int from matchmaker_internal.pending_previews) as previews,
    (select count(*)::int from matchmaker_internal.discord_interaction_replays) as replays`);
  if (Object.values(counts).some(count => count !== 0)) {
    failed = true;
    console.error("Nonzero synthetic record categories: " + Object.keys(counts).filter(name => counts[name] !== 0).join(", ") + ".");
  } else {
    console.log("PASS: Neon returned zero synthetic listings, previews, requests, preferences, blocks, drafts, notices, send events and replay records.");
  }

  step = "read-only verification of the dedicated Discord sandbox";
  const token = process.env.PHASE3_BOT_TOKEN;
  const approvedIds = process.env.PHASE3_TEST_ACCOUNT_IDS?.split(",");
  if (!token || approvedIds?.length !== 2) fail("Missing isolated sandbox credentials");
  async function discord(path) {
    const response = await fetch("https://discord.com/api/v10" + path, {
      method:"GET", headers:{Authorization:"Bot " + token}, redirect:"error",
      signal:AbortSignal.timeout(7500)
    });
    if (!response.ok) fail("Discord refused a read-only sandbox lookup with HTTP " + response.status);
    return response.json();
  }
  const [app,guilds] = await Promise.all([discord("/applications/@me"),discord("/users/@me/guilds?limit=2")]);
  assertSandboxApplication(app);
  if (!Array.isArray(guilds) || guilds.length !== 1 || !/^[0-9]{15,22}$/.test(guilds[0]?.id ?? ""))
    fail("The sandbox app did not have one exact guild");
  const [guild,members] = await Promise.all([discord("/guilds/" + guilds[0].id),
    discord("/guilds/" + guilds[0].id + "/members?limit=4")]);
  verifySandboxGuild({guilds:[{...guild,ownerId:guild.owner_id}], appId:app.id,
    appOwnerId:app.owner.id, approvedIds, members:members.map(member => ({...member.user,bot:member.user?.bot === true}))});
  console.log("PASS: the dedicated Discord app and exact two approved human accounts were verified with read-only calls.");
}

try {
  if (process.env.GITHUB_ACTIONS !== "true" ||
      process.env.GITHUB_REPOSITORY !== "fierclioness/lioness-den-squad-finder" ||
      process.env.GITHUB_REF !== ref || !process.env.NEON_API_KEY) fail("Unexpected execution context");
  if (![ingress, worker].every(slug => /^[a-z0-9]{1,20}$/.test(slug))) fail("Invalid Neon function slug");
  credential = process.env.NEON_API_KEY;
  step = "exact Neon configuration and quota bounds";
  const [{project}, {endpoints}, {databases}] = await Promise.all([
    read(""), read("/endpoints"), read("/branches/" + branchId + "/databases")
  ]);
  const endpoint = endpoints?.[0];
  const host = endpoint?.host;
  const allocated = Date.parse(project?.created_at);
  const start = Date.now();
  const stop = start + 20 * 60 * 1000;
  if (project?.id !== projectId || project.name !== "Den Matchmaker Phase 3" || project.region_id !== awsRegion ||
      project.pg_version !== 18 || project.history_retention_seconds !== 0 ||
      endpoints.length !== 1 || endpoint.id !== endpointId || endpoint.branch_id !== branchId ||
      endpoint.autoscaling_limit_min_cu !== 0.25 || endpoint.autoscaling_limit_max_cu !== 0.25 ||
      !/^ep-raspy-cherry-bc1x5cay\.[a-z0-9.-]+\.neon\.tech$/.test(host ?? "") ||
      !Number.isFinite(allocated) || allocated > start || stop - allocated > 280 * 60 * 60 * 1000)
    fail("Exact hosted preflight settings required");

  step = "locating the dedicated database owner";
  const owner = databases.find(item => item.name === database)?.owner_name;
  if (!/^[a-z_][a-z_0-9]*$/.test(owner ?? "")) fail("Expected a private database owner");
  step = "retrieving the protected connection URI";
  const connection = neon(["connection-string", "--database-name", database, "--role-name", owner], {raw: true});
  const uriLines = connection.split(/\r?\n/).filter(line => line.startsWith("postgresql://"));
  if (uriLines.length !== 1) fail("The Neon CLI did not return one private connection URI");
  const [connectionUri] = uriLines;
  let uri;
  try { uri = new URL(connectionUri); }
  catch { fail("The Neon CLI returned an invalid connection URI"); }
  if (uri.protocol !== "postgresql:" || uri.hostname !== host || uri.username !== owner || uri.pathname !== "/" + database)
    fail("Refusing an unexpected database URI");
  uri.searchParams.set("sslmode", "verify-full");
  step = "connecting to the isolated PostgreSQL 18 server";
  control = new Client({connectionString: uri.toString(), statement_timeout: 7000, connectionTimeoutMillis: 5000});
  await control.connect();
  const {rows: [server]} = await control.query("select current_database() as db, current_setting('server_version_num')::int as version");
  if (server.db !== database || server.version < 180000 || server.version >= 190000) fail("Wrong database server");
  if (auditOnly) {
    await auditClosedEnvironment();
  } else {
    const runtimeRoles = coldOnly || ingressOnly ? ["phase3_ingress"] : Object.keys(roles);
    const passwords = Object.fromEntries(runtimeRoles.map(role => [role, randomBytes(32).toString("hex")]));
    step = "guarded migration and least-privilege runtime roles";
    await installRuntimeRoles(passwords);
    console.log("PASS: isolated PostgreSQL 18 migration and separate runtime privileges.");
    const dbEnv = role => {
      const scoped = new URL(uri);
      scoped.username = role;
      scoped.password = passwords[role];
      return { DATABASE_URL: scoped.toString(), DATABASE_URL_UNPOOLED: scoped.toString(),
        PHASE3_ENDPOINT_HOST: host, PHASE3_CLOSES_AT: stop };
    };
  
    step = "checking the ingress role can claim synthetic Discord interactions";
    const ingressCheck = new Client({connectionString: dbEnv("phase3_ingress").DATABASE_URL,
      statement_timeout: 2500, connectionTimeoutMillis: 3500});
    try {
      await ingressCheck.connect();
      const {rows: [claim]} = await ingressCheck.query("select matchmaker_internal.claim_interaction($1) as accepted", [syntheticInteractionId()]);
      if (claim.accepted !== true) fail("The scoped role could not claim a new replay");
    } finally { await ingressCheck.end().catch(() => {}); }
    console.log("PASS: ingress PostgreSQL role accepted an isolated new replay claim.");
  
    step = "synthetic HTTPS deployment, timing and private access";
    const keys = generateKeyPairSync("ed25519");
    const publicKey = keys.publicKey.export({format:"der",type:"spki"}).subarray(-32).toString("hex");
    const revision = randomBytes(12).toString("hex");
    const ingressEnv = {...dbEnv("phase3_ingress"), PHASE3_FUNCTION: "ingress", PHASE3_TEST_PUBLIC_KEY: publicKey,
      PHASE3_SYNTHETIC_REVISION: revision,
      PHASE3_ALLOCATED_AT: allocated, PHASE3_OPENS_AT: start, PHASE3_INGRESS_ENABLED: "true"};
    step = "verifying the existing closed sandbox baseline";
    const baseline = await postIngress(functionUrl(ingress));
    const baselineRevision = baseline.headers.get(revisionHeader);
    if (baseline.status !== 503 || !/^[0-9a-f]{24}$/.test(baselineRevision ?? ""))
      fail("The established sandbox baseline did not return a tagged shutdown response");
    console.log("PASS: confirmed the existing closed ingress revision before deployment.");

    if (immutableOnly) {
      await testImmutableIngress(ingressEnv, keys);
      step = "checking the unchanged baseline after both releases were retired";
      const response = await postIngress(functionUrl(ingress), signedPacket(keys, a, syntheticInteractionId()));
      checkIngressRevision(response, baselineRevision, 503, "Established closed baseline");
      ingressClosed = true;
      console.log("PASS: the original sandbox endpoint stayed on its closed revision.");
    } else {
      const closedRevision = randomBytes(12).toString("hex");
      let closedRoot;
      rollbackIngress = async () => {
        closedRoot ??= await deployClosedIngress(closedRevision);
        await observeIngressRollout(closedRoot, closedRevision, 503, revision);
        const response = await postIngress(closedRoot, signedPacket(keys, a, syntheticInteractionId()));
        checkIngressRevision(response, closedRevision, 503, "Previously valid signed interaction after rollback");
        ingressClosed = true;
        console.log("PASS: rollback rejected a previously valid signature on the intended closed revision.");
      };
      try {
        step = "stabilizing the synthetic HTTPS deployment";
        const root = deploy(ingress, ingressEnv);
        console.log("PASS: signed synthetic Function deployment receipt matched the isolated branch.");
        await observeIngressRollout(root, revision, 401, baselineRevision);
        if (coldOnly) {
          step = "verifying that the isolated Neon compute is suspended before the first request";
          const listed = neon(["triggers", "list"]);
          if ((listed.triggers ?? listed).some(trigger => trigger.enabled !== false))
            fail("A scheduled job could wake the compute during the cold test");
          await control.end();
          control = null;
          await read("/endpoints/" + endpointId + "/suspend", "POST");
          let idle = false;
          for (let attempt = 0; attempt < 15; attempt++) {
            const result = await read("/endpoints/" + endpointId);
            if (result.endpoint?.current_state === "idle") { idle = true; break; }
            await delay(1800);
          }
          if (!idle) fail("Did not observe the exact compute reach idle");
          console.log("PASS: the Phase 3 database was suspended before the first signed request to the new revision.");
        }
        step = "consecutive hosted signature, private reply, and authorization checks";
        await verifyConsecutiveIngress(root, revision, keys);
        if (coldOnly) console.log("PASS: the confirmed cold-database signed response met the three-second deadline.");
        if (coldOnly || ingressOnly) {
          step = "focused ingress rollback and revision verification";
          const close = rollbackIngress;
          rollbackIngress = null;
          await close();
        }
      } catch (error) {
        failed = true;
        console.error("Phase 3 problem during " + step + ".");
        if (error instanceof PreflightFailure) console.error(error.message + ".");
        if (rollbackIngress) {
          const close = rollbackIngress;
          rollbackIngress = null;
          try { await close(); }
          catch (shutdownError) {
            failed = true;
            console.error(shutdownError instanceof PreflightFailure ? shutdownError.message : "Ingress shutdown verification failed.");
          }
        }
      }
    }

    if (!coldOnly && !ingressOnly) {
      step = "native scheduled cleanup and safe rollback";
      const workerEnv = {...dbEnv("phase3_maintenance"), PHASE3_FUNCTION: "maintenance",
        PHASE3_SIMULATE_DEPARTURE: "false"};
      const listed = neon(["triggers", "list"]);
      const owned = (listed.triggers ?? listed).filter(trigger => trigger.name === scheduleName);
      if (owned.length > 1) fail("Duplicate synthetic schedules");
      if (owned.length === 1) {
        triggerId = owned[0].trigger_id ?? owned[0].id;
      } else {
        const made = neon(["triggers","create","--function-slug",worker,"--name",scheduleName,"--cron","* * * * *",
          "--function-path","/schedule","--enabled","false"]);
        triggerId = (made.trigger ?? made).trigger_id ?? (made.trigger ?? made).id;
      }
      if (!/^trigger-[a-z0-9-]+$/.test(triggerId ?? "")) fail("Malformed schedule ID");
      neon(["triggers","update",triggerId,"--enabled","false"]);
      const maintenance = deploy(worker, {...workerEnv, PHASE3_TRIGGER_ID: triggerId});
      const unauthenticated = await fetch(invokeUrl(maintenance, "/schedule"), {method: "POST", body:"{}",
        signal: AbortSignal.timeout(4000)});
      if (unauthenticated.status !== 401) fail("The hosted schedule route did not reject unsigned traffic");
    
      await control.query("delete from matchmaker_requests.requests where sender=$1 and recipient=$2", [a,b]);
      const { rows: initial } = await control.query(`insert into matchmaker_requests.requests
         (sender,recipient,sender_username,recipient_username,listing_reference,game,platform,preset,status,created_at,expires_at,resolved_at)
         values ($1,$2,'sample_sender','sample_recipient',gen_random_uuid(),'COD TEST','Xbox',0,
           'accepted',clock_timestamp()-interval '80 hours',clock_timestamp()-interval '78 hours',clock_timestamp()-interval '73 hours'),
         ($1,$2,'sample_sender','sample_recipient',gen_random_uuid(),'COD TEST','Xbox',0,
           'accepted',clock_timestamp()-interval '3 hours',clock_timestamp()-interval '1 hour',clock_timestamp()-interval '1 hour')
         returning id`, [a,b]);
      const before = (await control.query("select cycles from matchmaker_internal.phase3_preflight_runs")).rows[0]?.cycles ?? 0;
      neon(["triggers","update",triggerId,"--enabled","true"]);
      const first = await waitForCycle(before);
      const retained = (await control.query("select id from matchmaker_requests.requests where sender=$1 and recipient=$2", [a,b])).rows;
      if (retained.length !== 1 || retained[0].id !== initial[1].id)
        fail("Expected only the in-window connection after scheduled retention");
  
      console.log("PASS: native schedule purged the expired connection and preserved the in-window connection.");
    
      step = "verifying the isolated ingress pause";
      neon(["triggers","update",triggerId,"--enabled","false"]);
      if (rollbackIngress) {
        const close = rollbackIngress;
        rollbackIngress = null;
        await close();
      }
      if (!ingressClosed) fail("Intake shutdown was not verified before the worker restart");
      console.log("PASS: synthetic ingress was disabled before restarting the scheduled worker.");
      step = "scheduled restart and departure recovery";
      await control.query(`insert into matchmaker_requests.preferences(member_id,dm_opt_in)
        values($1,false) on conflict(member_id) do update set dm_opt_in=false`, [b]);
      deploy(worker, {...workerEnv, PHASE3_TRIGGER_ID: triggerId, PHASE3_SIMULATE_DEPARTURE: "true"});
      neon(["triggers","update",triggerId,"--enabled","true"]);
      const recovered = await waitForCycle(first.cycles, first.removed + 1);
      const remaining = await control.query("select 1 from matchmaker_requests.requests where sender=$1 and recipient=$2", [a,b]);
      const preferences = await control.query("select 1 from matchmaker_requests.preferences where member_id=$1", [b]);
      if (remaining.rowCount !== 0 || preferences.rowCount !== 0) fail("Simulated departure records remained visible");
      console.log("PASS: signed ingress was paused while the redeployed worker recovered and cleaned up a simulated departure.");
  
      step = "scheduled disposal of synthetic replay claims";
      const syntheticIdPattern = "^1000000000[0-9]{8,9}$";
      await control.query(`update matchmaker_internal.discord_interaction_replays
        set received_at=clock_timestamp()- interval '20 minutes', expires_at=clock_timestamp()- interval '6 minutes'
        where interaction_id ~ $1`, [syntheticIdPattern]);
      await waitForCycle(recovered.cycles);
      const remainingClaims = await control.query("select 1 from matchmaker_internal.discord_interaction_replays where interaction_id ~ $1", [syntheticIdPattern]);
      if (remainingClaims.rowCount !== 0) fail("Synthetic replay claims were not removed by the scheduler");
      console.log("PASS: native retention disposed of the expired synthetic replay claims.");
    }
  }
} catch (error) {
  failed = true;
  console.error("Phase 3 stopped during " + step + ".");
  if (error instanceof PreflightFailure) console.error(error.message + ".");
  if (error && /^[0-9A-Z]{5}$/.test(error.code ?? "")) console.error("PostgreSQL status " + error.code + ".");
} finally {
  if (triggerId) {
    try {
      neon(["triggers","update",triggerId,"--enabled","false"]);
      console.log("PASS: temporary synthetic schedule disabled after the run.");
    } catch { failed = true; console.error("Synthetic schedule disable was not confirmed. The hard runtime cutoff still applies."); }
  }
  if (rollbackIngress) {
    try { await rollbackIngress(); }
    catch (error) {
      failed = true;
      console.error(error instanceof PreflightFailure ? error.message : "Ingress disable was not confirmed. The hard runtime cutoff still applies.");
    }
  }
  if (control) {
    if (ingressOnly || immutableOnly || failed) {
      try {
        await control.query("delete from matchmaker_internal.discord_interaction_replays where interaction_id=any($1::text[])", [syntheticReplayIds]);
        const left = await control.query("select 1 from matchmaker_internal.discord_interaction_replays");
        if (left.rowCount !== 0) fail("Other replay rows are still present");
        console.log("PASS: the test left no synthetic replay rows.");
      } catch { failed = true; console.error("Focused synthetic replay disposal was not confirmed."); }
    }
    await control.end().catch(() => {});
  }
  if (failed) process.exitCode = 1;
}
