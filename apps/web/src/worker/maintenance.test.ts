import { expect, it, vi } from "vitest";
import { scheduleMaintenance } from "./maintenance";

it("logs on schedule", async () => {
  const log = vi.fn();
  const task = scheduleMaintenance(log, "* * * * * *"); // every second
  await vi.waitFor(() => expect(log).toHaveBeenCalledWith(expect.stringContaining("maintenance")), {
    timeout: 3000,
  });
  await task.destroy();
});
