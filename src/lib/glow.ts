import { isLowPerf } from "./perf-mode";

let bound = false;

/**
 * Cursor-tracking border glow for `.glow-card` surfaces.
 *
 * Batches `getBoundingClientRect()` reads inside a single animation frame,
 * skips touch pointers entirely, and idles while low-performance mode is active.
 */
export function initGlowCards() {
  if (bound) return;
  bound = true;

  let frameId = 0;
  let pendingX = 0;
  let pendingY = 0;
  let pendingCard: HTMLElement | null = null;

  const flush = () => {
    frameId = 0;
    const card = pendingCard;
    if (!card) return;

    const rect = card.getBoundingClientRect();
    card.style.setProperty("--mouse-x", `${pendingX - rect.left}px`);
    card.style.setProperty("--mouse-y", `${pendingY - rect.top}px`);
  };

  document.addEventListener(
    "pointermove",
    (event) => {
      if (event.pointerType === "touch" || isLowPerf()) return;
      if (!(event.target instanceof Element)) return;

      const target = event.target.closest<HTMLElement>(".glow-card");
      if (!target) return;

      pendingCard = target;
      pendingX = event.clientX;
      pendingY = event.clientY;

      if (!frameId) {
        frameId = requestAnimationFrame(flush);
      }
    },
    { passive: true },
  );
}
