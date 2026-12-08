"use client";

import { type FormEvent, useState } from "react";
import { addNodeAction, moveNodeAction, saveNodeAction } from "../../app/(app)/learn/actions";
import { Button } from "../ui/button";
import { Combobox } from "../ui/combobox";
import { Dialog, DialogClose, DialogContent } from "../ui/dialog";
import { Field, Input, Textarea } from "../ui/field";
import type { Option } from "../ui/select";

export type NodeTarget =
  | { mode: "add"; parentId: string | null; parentTitle: string | null }
  | {
      mode: "edit";
      id: string;
      title: string;
      notes: string | null;
      parentId: string | null;
      /** Where it may be moved: every node outside its own subtree. */
      parents: Option[];
    };

const TOP = "";
const TITLE_MAX = 200;
const NOTES_MAX = 10_000;

type Props = {
  target: NodeTarget | null;
  onClose: () => void;
  /** Called after a save, with the parent that should now be open. */
  onSaved: (parentId: string | null) => void;
  onReturnFocus: (event: Event) => void;
};

export function NodeDialog({ target, onClose, onSaved, onReturnFocus }: Props) {
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      {target && (
        <NodeForm
          key={target.mode === "edit" ? target.id : `add-${target.parentId}`}
          {...{ target, onClose, onSaved, onReturnFocus }}
        />
      )}
    </Dialog>
  );
}

function NodeForm({ target, onClose, onSaved, onReturnFocus }: Props & { target: NodeTarget }) {
  const editing = target.mode === "edit";
  const [title, setTitle] = useState(editing ? target.title : "");
  const [notes, setNotes] = useState(editing ? (target.notes ?? "") : "");
  const [parent, setParent] = useState(editing ? (target.parentId ?? TOP) : TOP);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    const input = { title, notes };
    if (!editing) {
      const result = await addNodeAction(target.parentId, input);
      setBusy(false);
      if (!result.ok) return setError(result.error);
      onSaved(target.parentId);
      return onClose();
    }
    const saved = await saveNodeAction(target.id, input);
    if (!saved.ok) {
      setBusy(false);
      return setError(saved.error);
    }
    const newParent = parent === TOP ? null : parent;
    if (newParent !== target.parentId) {
      const moved = await moveNodeAction(target.id, newParent);
      if (!moved.ok) {
        setBusy(false);
        return setError(`Saved, but it was not moved. ${moved.error}`);
      }
    }
    setBusy(false);
    onSaved(newParent);
    onClose();
  }

  const heading = editing
    ? "Edit topic"
    : target.parentTitle
      ? `Add a topic under ${target.parentTitle}`
      : "Add a subject";

  return (
    <DialogContent title={heading} onCloseAutoFocus={onReturnFocus}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label="Name">
          <Input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={TITLE_MAX}
            required
            autoFocus
          />
        </Field>
        <Field label="Notes" hint="Optional. Plain text: where to study it, a link, a reminder.">
          <Textarea
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            maxLength={NOTES_MAX}
          />
        </Field>
        {editing && (
          <Field label="Move under">
            <Combobox
              value={parent}
              onValueChange={setParent}
              options={[{ value: TOP, label: "Top level (a subject)" }, ...target.parents]}
              searchPlaceholder="Search topics"
            />
          </Field>
        )}
        {error && (
          <p role="alert" className="text-body font-semibold text-bad">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-3">
          <DialogClose asChild>
            <Button disabled={busy}>Cancel</Button>
          </DialogClose>
          <Button type="submit" variant="accent" loading={busy} disabled={title.trim() === ""}>
            {editing ? "Save" : "Add"}
          </Button>
        </div>
      </form>
    </DialogContent>
  );
}
