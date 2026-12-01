import { AsyncLocalStorage } from "node:async_hooks";

// Diagnostic events count only work reaching JavaScript. They are deliberately
// separate from the provider meter input that can authorize intake.
export function makeNeonUsageObserver(report, clock = performance.now.bind(performance)) {
  const invocation = new AsyncLocalStorage();
  function emit(event) {
    try { report(event); } catch { /* A telemetry failure must not interrupt cleanup or replies. */ }
  }
  const elapsed = started => Math.max(0, Math.ceil(clock() - started));

  return {
    invoke(route, operation) {
      const totals = { queryStarts: 0, queryFailures: 0, queryWallMs: 0 };
      const started = clock();
      emit({ route, event: "started" });
      return invocation.run(totals, async () => {
        let status = null;
        try {
          const response = await operation();
          status = response.status;
          return response;
        } finally {
          emit({ route, event: "finished", status, wallMs: elapsed(started), ...totals });
        }
      });
    },
    async query(operation) {
      const totals = invocation.getStore();
      if (!totals) return operation();
      totals.queryStarts++;
      const started = clock();
      try {
        return await operation();
      } catch (error) {
        totals.queryFailures++;
        throw error;
      } finally {
        totals.queryWallMs += elapsed(started);
      }
    }
  };
}
