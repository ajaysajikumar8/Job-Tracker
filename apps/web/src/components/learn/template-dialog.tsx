"use client";

import { useState } from "react";
import { forkTemplateAction } from "../../app/(app)/learn/actions";
import type { TemplateNode, TemplateSummary } from "../../syllabus/templates";
import { Button } from "../ui/button";
import { Dialog, DialogContent } from "../ui/dialog";
import { useToast } from "../ui/toast";

type Props = {
  open: boolean;
  templates: TemplateSummary[];
  onClose: () => void;
  onReturnFocus: (event: Event) => void;
};

/** The template's topics, read-only. */
function Topics({ nodes }: { nodes: TemplateNode[] }) {
  return (
    <ul className="flex flex-col gap-1 pl-4">
      {nodes.map((node) => (
        // Sibling titles in a shipped template are distinct.
        <li key={node.title} className="list-disc text-small">
          {node.title}
          {node.children && <Topics nodes={node.children} />}
        </li>
      ))}
    </ul>
  );
}

export function TemplateDialog({ open, templates, onClose, onReturnFocus }: Props) {
  const toast = useToast();
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const [viewing, setViewing] = useState<string>();

  async function use(key: string) {
    setBusy(key);
    setError(undefined);
    const result = await forkTemplateAction(key);
    setBusy(undefined);
    if (!result.ok) return setError(result.error);
    toast({ title: "Template added", description: "It is your own copy now: change anything." });
    onClose();
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      {open && (
        <DialogContent
          title="Start from a template"
          description="You get your own copy to edit, tick off and extend. The template itself never changes, and using one twice gives two separate copies."
          onCloseAutoFocus={onReturnFocus}
        >
          <ul className="flex flex-col gap-3">
            {templates.map((template) => (
              <li
                key={template.key}
                className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-line p-3"
              >
                <div className="flex min-w-0 flex-col gap-1">
                  <p className="font-semibold">{template.title}</p>
                  <p className="font-mono text-label tracking-widest text-ink-3 uppercase">
                    {template.topics} topics · v{template.version}
                  </p>
                  <a
                    href={template.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-small font-semibold underline"
                  >
                    Official syllabus
                  </a>
                </div>
                <div className="flex gap-2">
                  <Button
                    aria-label={`${viewing === template.key ? "Hide" : "View"} ${template.title}`}
                    aria-expanded={viewing === template.key}
                    onClick={() => setViewing(viewing === template.key ? undefined : template.key)}
                  >
                    {viewing === template.key ? "Hide" : "View"}
                  </Button>
                  <Button
                    aria-label={`Use ${template.title}`}
                    loading={busy === template.key}
                    disabled={busy !== undefined}
                    onClick={() => use(template.key)}
                  >
                    Use template
                  </Button>
                </div>
                {viewing === template.key && (
                  <div className="w-full border-t border-line pt-3">
                    <Topics nodes={template.nodes} />
                  </div>
                )}
              </li>
            ))}
          </ul>
          {error && (
            <p role="alert" className="text-body font-semibold text-bad">
              {error}
            </p>
          )}
        </DialogContent>
      )}
    </Dialog>
  );
}
