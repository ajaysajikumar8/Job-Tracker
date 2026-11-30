"use client";

import { useState, useTransition } from "react";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { confirmKeySaved } from "./actions";

export function ConfirmForm() {
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        startTransition(() => confirmKeySaved());
      }}
      className="flex flex-col items-start gap-4"
    >
      <Checkbox checked={saved} onChange={(event) => setSaved(event.target.checked)}>
        I have saved the recovery key outside this computer.
      </Checkbox>
      <Button type="submit" variant="accent" disabled={!saved} loading={pending}>
        Continue
      </Button>
    </form>
  );
}
