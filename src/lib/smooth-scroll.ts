import Lenis from "lenis";
import { isLowPerf, onPerfModeChange } from "./perf-mode";
import { registerLenis } from "./scroll";

/**
 * Smooth scrolling. Torn down entirely in low-performance mode or when
 * `prefers-reduced-motion: reduce` is active so the constant
 * requestAnimationFrame loop stops rather than idling.
 */

let lenis: Lenis | null = null;
let frameId = 0;
let initialized = false;

function start() {
  if (lenis) return;

  lenis = new Lenis({ autoResize: true });
  registerLenis(lenis);

  const raf = (time: number) => {
    lenis?.raf(time);
    frameId = requestAnimationFrame(raf);
  };

  frameId = requestAnimationFrame(raf);
}

function stop() {
  if (!lenis) return;

  cancelAnimationFrame(frameId);
  registerLenis(null);
  lenis.destroy();
  lenis = null;
}

export function initSmoothScroll() {
  if (initialized) return;
  initialized = true;

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  const sync = () => {
    if (isLowPerf() || reducedMotion.matches) {
      stop();
    } else {
      start();
    }
  };

  sync();

  onPerfModeChange(sync);
  reducedMotion.addEventListener("change", sync);

  // view transitions replace the document body; Lenis needs to remeasure
  document.addEventListener("astro:after-swap", () => lenis?.resize());
}
