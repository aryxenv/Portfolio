import type Lenis from "lenis";

/** Matches `scroll-padding-top: 6rem` in `styles/reset.css`. */
const HEADER_OFFSET = 96;

let lenisInstance: Lenis | null = null;
let anchorBound = false;

export function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Lenis owns the scroll position while it is running, so programmatic scrolls
 * have to go through it — a native `scrollTo` gets undone on the next frame.
 */
export function registerLenis(instance: Lenis | null) {
  lenisInstance = instance;
}

/** Recomputes Lenis scroll bounds after dynamic DOM height changes. */
export function resizeScroll() {
  lenisInstance?.resize();
}

/** Pauses Lenis smooth scrolling while a modal surface owns the viewport. */
export function stopScroll() {
  lenisInstance?.stop();
}

/** Resumes Lenis smooth scrolling after a modal surface closes. */
export function startScroll() {
  lenisInstance?.start();
}

export function scrollToTop(immediate = false) {
  const instant = immediate || prefersReducedMotion();

  if (lenisInstance) {
    lenisInstance.resize();
    lenisInstance.scrollTo(0, { immediate: instant });
    return;
  }

  window.scrollTo({
    top: 0,
    left: 0,
    behavior: instant ? "auto" : "smooth",
  });
}

export function scrollToElement(target: HTMLElement, immediate = false) {
  const instant = immediate || prefersReducedMotion();

  if (lenisInstance) {
    lenisInstance.resize();
    lenisInstance.scrollTo(target, {
      offset: -HEADER_OFFSET,
      immediate: instant,
    });
    return;
  }

  const top =
    target.getBoundingClientRect().top + window.scrollY - HEADER_OFFSET;
  window.scrollTo({
    top: Math.max(0, top),
    left: 0,
    behavior: instant ? "auto" : "smooth",
  });
}

function findHashTarget(hash: string): HTMLElement | null {
  if (!hash || hash === "#") return null;
  const raw = hash.slice(1);
  if (!raw) return null;
  try {
    return document.getElementById(decodeURIComponent(raw));
  } catch {
    return document.getElementById(raw);
  }
}

/**
 * Routes all same-page `#hash` anchor clicks (navbar links, vertical rails,
 * project CTAs, and blog heading permalinks) plus cross-route `/#hash` arrivals
 * through `scrollToElement` so Lenis and native scroll land at the exact same
 * 96px header offset without fighting each other.
 */
export function initAnchorScroll() {
  if (anchorBound) return;
  anchorBound = true;

  document.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }

    const targetNode = event.target;
    if (!(targetNode instanceof Element)) return;

    const anchor = targetNode.closest<HTMLAnchorElement>("a[href]");
    if (
      !anchor ||
      anchor.target === "_blank" ||
      anchor.hasAttribute("download")
    ) {
      return;
    }

    const rawHref = anchor.getAttribute("href");
    if (!rawHref || !rawHref.includes("#")) return;

    let url: URL;
    try {
      url = new URL(anchor.href, window.location.href);
    } catch {
      return;
    }

    const samePage =
      url.origin === window.location.origin &&
      url.pathname.replace(/\/+$/, "") ===
        window.location.pathname.replace(/\/+$/, "") &&
      url.search === window.location.search;

    if (!samePage || !url.hash) return;

    const section = findHashTarget(url.hash);
    if (!section) return;

    event.preventDefault();
    if (window.location.hash !== url.hash) {
      history.pushState(null, "", url.hash);
    }
    scrollToElement(section);
  });

  document.addEventListener("astro:page-load", () => {
    const { hash } = window.location;
    if (!hash) return;

    requestAnimationFrame(() => {
      const section = findHashTarget(hash);
      if (section) scrollToElement(section);
    });
  });
}
