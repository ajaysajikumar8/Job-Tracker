"use client";

import { useEffect, useState } from "react";
import { isJob, salvage } from "../../local/schema";
import { rawState } from "../../local/store";
import { Button } from "../ui/button";
import { Dialog, DialogClose, DialogContent, useReturnFocus } from "../ui/dialog";
import { useToast } from "../ui/toast";
import { download } from "./download";

/** The way out of saved data that fails its checks. */
export function Damaged({ onRepair }: { onRepair: (keep: boolean) => Promise<void> }) {
  const [readable, setReadable] = useState(0);
  const [lost, setLost] = useState(0);
  const [keeping, setKeeping] = useState(false);
  useEffect(() => {
    rawState().then(
      (held) => {
        const kept = salvage(held)?.records ?? [];
        const all = (held as { records?: unknown[] } | null)?.records;
        setReadable(kept.filter(isJob).length);
        setLost(Array.isArray(all) ? all.length - kept.length : 0);
      },
      () => {},
    );
  }, []);
  const [asking, setAsking] = useState(false);
  const focus = useReturnFocus();
  const toast = useToast();
  const failed = () => toast({ title: "That did not work. Reload and try again." });

  return (
    <div role="alert" className="flex flex-col items-start gap-3 border border-ink p-4">
      <p className="text-body">
        <strong>Your saved data is damaged and cannot be read.</strong> Download a copy before you
        delete it.
      </p>
      <p className="text-small text-ink-2">
        The copy is not encrypted and may hold your recovery key. Keep it private.
      </p>
      <div className="flex flex-wrap gap-3">
        <Button
          variant="accent"
          onClick={() =>
            rawState()
              .then((held) => download("job-tracker-damaged.json", JSON.stringify(held)))
              .catch(failed)
          }
        >
          Download a copy
        </Button>
        {readable > 0 && (
          <Button
            onClick={(event) => {
              focus.remember(event.currentTarget);
              setKeeping(true);
            }}
          >
            Keep the {readable} that can be read
          </Button>
        )}
        <Button
          variant="danger"
          onClick={(event) => {
            focus.remember(event.currentTarget);
            setAsking(true);
          }}
        >
          Delete it and start again
        </Button>
      </div>
      <Dialog open={keeping} onOpenChange={setKeeping}>
        <DialogContent
          onCloseAutoFocus={focus.onCloseAutoFocus}
          title="Keep what can be read?"
          description={`Records that cannot be read are removed for good: ${lost}. Download a copy first if you have not.`}
          footer={
            <>
              <DialogClose asChild>
                <Button>Cancel</Button>
              </DialogClose>
              <Button variant="accent" onClick={() => onRepair(true).catch(failed)}>
                Keep the rest
              </Button>
            </>
          }
        />
      </Dialog>
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent
          onCloseAutoFocus={focus.onCloseAutoFocus}
          title="Delete the damaged data?"
          description="It is removed from this device and cannot be brought back."
          footer={
            <>
              <DialogClose asChild>
                <Button>Cancel</Button>
              </DialogClose>
              <Button variant="danger" onClick={() => onRepair(false).catch(failed)}>
                Delete everything
              </Button>
            </>
          }
        />
      </Dialog>
    </div>
  );
}
