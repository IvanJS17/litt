"use client";

import { isAbortError } from "@mike/client";
import { clientTranslator } from "@mike/client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useMfaStepUp } from "@/app/components/popups/useMfaStepUp";
import {
  updatePlaybook,
  type Playbook,
  type PlaybookContent,
} from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";

type Change = {
  id: string;
  content: PlaybookContent;
  access: Pick<Playbook, "visibility">;
};

/**
 * Serialize writes so a slow response cannot overwrite more recent typing.
 * A save the server wants the second factor for opens the verification popup
 * and is repeated once; render `popup` once beside the workspace.
 */
export function usePlaybookAutosave(onSaved: (playbook: Playbook) => void) {
  const { run: runWithSecondFactor, popup } = useMfaStepUp();
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">(
    "idle",
  );
  // The workspace survives navigation between playbooks. Coalesce typing
  // within one playbook without discarding another playbook's trailing edit.
  const pending = useRef(new Map<string, Change>());
  const running = useRef<Promise<boolean> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedCallback = useRef(onSaved);
  useEffect(() => {
    savedCallback.current = onSaved;
  }, [onSaved]);

  // Match the workflow editor: acknowledge a completed save briefly. Cleanup
  // prevents that acknowledgement from hiding a later save or failure.
  useEffect(() => {
    if (status !== "saved") return;
    const timeout = setTimeout(() => setStatus("idle"), 2000);
    return () => clearTimeout(timeout);
  }, [status]);

  const flush = useCallback(function flush(): Promise<boolean> {
    if (timer.current) clearTimeout(timer.current);
    if (running.current) return running.current;
    if (!pending.current.size) return Promise.resolve(true);
    setStatus("saving");
    running.current = (async () => {
      try {
        while (pending.current.size) {
          const change = pending.current.values().next().value!;
          const saved = await runWithSecondFactor(() =>
            updatePlaybook(change.id, change.content, change.access),
          );
          if (pending.current.get(change.id) === change) {
            pending.current.delete(change.id);
            savedCallback.current(saved);
          }
        }
        setStatus("saved");
        return true;
      } catch (error) {
        // Declining the code prompt is the person's choice, not a failure: the change stays pending and nothing is reported.
        if (isAbortError(error)) {
          setStatus("idle");
          return false;
        }
        setStatus("error");
        notifyError(error, {
          action: clientTranslator()("errors.action.saveYourPlaybook"),
          dedupeKey: `playbook-autosave:${pending.current.keys().next().value}`,
          onRetry: () => {
            void flush();
          },
        });
        return false;
      } finally {
        running.current = null;
      }
    })();
    return running.current;
  }, [runWithSecondFactor]);

  const schedule = useCallback(
    (change: Change) => {
      pending.current.set(change.id, change);
      setStatus("saving");
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        void flush();
      }, 800);
    },
    [flush],
  );

  /**
   * Drop a playbook's unsaved change, for when its content is replaced from
   * elsewhere (a finished import). A save already in flight still lands, but
   * its response no longer reports back as the playbook's latest state.
   */
  const cancel = useCallback((id: string) => {
    if (!pending.current.delete(id) || pending.current.size) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (!running.current) setStatus("idle");
  }, []);

  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!pending.current.size) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      // Internal navigation must not discard the trailing debounce.
      void flush();
    };
  }, [flush]);

  return {
    status,
    schedule,
    flush,
    cancel,
    resetStatus: () => setStatus("idle"),
    popup,
  };
}
