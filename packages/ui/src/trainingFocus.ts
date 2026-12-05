// LiTT training (docs/training.md): where the approach field of the composer
// takes the cursor, shared by the web composer and the Word add-in's.

/** Put the cursor at the end of the approach field. */
export function focusTrainingAttempt(id: string): void {
  if (typeof document === "undefined") return;
  const frame = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (run: () => void) => setTimeout(run, 0);
  frame(() => {
    const field = document.getElementById(id);
    if (!(field instanceof HTMLTextAreaElement)) return;
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  });
}
