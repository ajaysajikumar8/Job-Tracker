/** When the control that had focus is gone, focus goes to the nearest heading still there. */
export const focusFallback = (...ids: string[]) =>
  requestAnimationFrame(() => {
    for (const id of [...ids, "main"]) {
      const target = document.getElementById(id);
      if (target) return target.focus();
    }
  });
