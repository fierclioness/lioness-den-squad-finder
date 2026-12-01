// Synthetic Phase 3 hosted adapters. Deployment wiring and credentials are separate.
import { makeMatchmakerServer } from "../server-composition.mjs";
import { SANDBOX_GUILD, requireSandboxGuild } from "./sandbox.mjs";

const hourMs = 60 * 60 * 1000;
const pilotWindowMs = 7 * 24 * hourMs;
const computeUnits = 0.25;
const intakeComputeHours = 70;
const maximumMeterAgeMs = 2 * hourMs;

// Limits are decimal bytes. Reserve time and capacity for automatic deletion
// independently of incoming requests, including when the intake lease expires.
const freeMeterLimits = Object.freeze({
  databaseCuHours: [100, 30],
  databaseStorageBytes: [1_000_000_000, 250_000_000],
  publicTransferBytes: [5_000_000_000, 1_000_000_000],
  functionInvocations: [1_000_000, 100_000],
  functionActiveHours: [10, 2],
  functionWaitingHours: [400, 80]
});

export const neonSyntheticGuildId = "100000000000000800";
export const neonSyntheticAccountIds = Object.freeze(["100000000000000001", "100000000000000002"]);

function quotaAllowsIntake(snapshot, now) {
  const { source, observedAt, periodEndsAt, used, remainingIntake, remainingCleanup } = snapshot ?? {};
  if (source !== "provider-meter" || !time(observedAt) || !time(periodEndsAt) || !time(now) || now < observedAt ||
      now - observedAt >= maximumMeterAgeMs || now >= periodEndsAt) return false;
  return Object.entries(freeMeterLimits).every(([meter, [limit, reserve]]) => {
    const observed = used?.[meter];
    const intake = remainingIntake?.[meter];
    const cleanup = remainingCleanup?.[meter];
    if ([observed, intake, cleanup].some(value => !Number.isFinite(value) || value < 0)) return false;
    return observed + intake + Math.max(cleanup, reserve) <= limit;
  });
}

function time(value) {
  return Number.isSafeInteger(value) && value > 0;
}

export function makeNeonPreflightIngress({
  query, publicKeyHex, guildId, accountIds, roomLinks, onTiming,
  allocatedAt, opensAt, closesAt, enabled = false, clock = Date.now, readQuotaSnapshot = () => null
}) {
  requireSandboxGuild([{ id: guildId, name: SANDBOX_GUILD }]);
  if (!Array.isArray(accountIds) || new Set(accountIds).size !== 2 || accountIds.length !== 2)
    throw Error("Exactly two approved synthetic account IDs are required");
  if (typeof enabled !== "boolean" || typeof readQuotaSnapshot !== "function")
    throw Error("Invalid preflight command gate");
  const fixedSyntheticAccounts = guildId === neonSyntheticGuildId &&
    accountIds.every(id => neonSyntheticAccountIds.includes(id));

  // Assume the only compute was running at its required fixed 0.25 CU cap
  // continuously from initial project allocation, including all preflight use.
  const intakeDeadline = allocatedAt + intakeComputeHours / computeUnits * hourMs;
  if (![allocatedAt, opensAt, closesAt].every(time) || opensAt < allocatedAt ||
      closesAt <= opensAt || closesAt - opensAt > pilotWindowMs || closesAt > intakeDeadline)
    throw Error("Preflight intake exceeds the reserved deletion budget");

  const config = { query, publicKeyHex, guildId, allowedTesterIds: new Set(accountIds),
    requestRoomLinks: roomLinks, onTiming, clock };
  const available = makeMatchmakerServer({ ...config, enabled: true, requestsEnabled: true,
    requestProfileShortcutEnabled: true });
  return request => {
    const now = clock();
    if (!enabled || now < opensAt || now >= closesAt) return new Response(null, { status: 503 });
    if (!fixedSyntheticAccounts) {
      let permitted = false;
      try { permitted = quotaAllowsIntake(readQuotaSnapshot(), now); } catch { /* fail closed */ }
      if (!permitted) return new Response(null, { status: 503 });
    }
    return available(request);
  };
}

export function makeNeonScheduledHandler({ triggerId, runCycle }) {
  if (typeof triggerId !== "string" || !/^trigger-[a-z0-9-]+$/i.test(triggerId) ||
      typeof runCycle !== "function")
    throw Error("An exact Neon schedule trigger is required");

  return async request => {
    if (request.method !== "POST") return new Response(null, { status: 405 });
    // Neon strips client-supplied X-Neon-* headers. Verify that behavior on
    // the actual deployment before allowing calls to this handler.
    const invocation = request.headers.get("x-neon-trigger-invocation-id");
    if (!invocation) return new Response(null, { status: 401 });
    const event = await request.json().catch(() => null);
    if (event?.version !== 1 || event.invocation_id !== invocation ||
        event.trigger?.id !== triggerId || event.trigger.type !== "schedule" ||
        !Number.isFinite(Date.parse(event.data?.scheduled_at)))
      return new Response(null, { status: 403 });

    try {
      // A repeated run safely catches up on aged data. The existing notice
      // worker claims each notice once, even across deliveries and restarts.
      await runCycle();
      return new Response(null, { status: 204 });
    } catch {
      return new Response(null, { status: 503 });
    }
  };
}
