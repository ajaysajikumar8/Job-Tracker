"use client";

import { useFormStatus } from "react-dom";
import { Button } from "../ui/button";

export function DismissButton() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant="danger" loading={pending}>
      Dismiss
    </Button>
  );
}
