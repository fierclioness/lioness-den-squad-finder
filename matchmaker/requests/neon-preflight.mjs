// Synthetic Phase 3 hosted adapters. Deployment wiring and credentials are separate.
import { makeMatchmakerServer } from "../server-composition.mjs";
import { SANDBOX_GUILD, requireSandboxGuild } from "./sandbox.mjs";

const hourMs = 60 * 60 * 1000;
const pilotWindowMs = 7 * 24 * hourMs;
const computeUnits = 0.25;
const intakeComputeHours = 70;

function time(value) {
  return Number.isSafeInteger(value) && value > 0;
}

export function makeNeonPreflightIngress({
  query, publicKeyHex, guildId, accountIds, roomLinks, onTiming,
  allocatedAt, opensAt, closesAt, enabled = false, clock = Date.now
}) {
  requireSandboxGuild([{ id: guildId, name: SANDBOX_GUILD }]);
  if (!Array.isArray(accountIds) || new Set(accountIds).size !== 2 || accountIds.length !== 2)
    throw Error("Exactly two approved synthetic account IDs are required");
  if (typeof enabled !== "boolean") throw Error("Invalid preflight command gate");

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
