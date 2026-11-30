/**
 * Upsert Employee Guard RBAC + convert seeded Gate Pass accounts.
 *
 * Usage:
 *   npx tsx scripts/ensure-employee-guard.ts
 */
import { ensureEmployeeGuardSeeded } from "../src/modules/work-plans/work-plan-gate-pass-access";

async function main() {
  await ensureEmployeeGuardSeeded();
  console.log("[ensure-employee-guard] done");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
