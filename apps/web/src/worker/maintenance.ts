import { schedule } from "node-cron";

/** Daily housekeeping hook. Empty for now; reminders are derived at read time, so a missed run loses nothing. */
export function scheduleMaintenance(log: (message: string) => void, expression = "0 3 * * *") {
  return schedule(expression, () => log("daily maintenance: nothing to do yet"));
}
