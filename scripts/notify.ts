/** Generate alerts from detected changes and deliver due emails. Usage: npm run notify */
import "dotenv/config";
import { runNotificationCycle } from "../src/lib/notify";
import { closeDb } from "../src/lib/db";

const t = Date.now();
runNotificationCycle()
  .then((r) => console.log(`[notify] ${JSON.stringify(r)} in ${Date.now() - t}ms`))
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => closeDb());
