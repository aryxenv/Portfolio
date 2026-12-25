import { prefersReducedMotion, startScroll, stopScroll } from "./scroll";

type LightboxState = "closed" | "opening" | "open" | "closing";

const CLOSE_FALLBACK_MS = 360;

interface LightboxDom {
  dialog: HTMLDialogElement;
  closeBtn: HTMLButtonElement;
  image: HTMLImageElement;
  caption: HTMLElement;
}

let dom: LightboxDom | null = null;
let state: LightboxState = "closed";
let activeTrigger: HTMLButtonElement | null = null;
let activeSourceImg: HTMLImageElement | null = null;
let restingRect: DOMRect | null = null;
let openFrameId = 0;
let closeTimerId = 0;
let activeTransitionHandler: ((event: TransitionEvent) => void) | null = null;
let lifecycleBound = false;

function lockScroll(): void {
  const gap = window.innerWidth - document.documentElement.clientWidth;

  if (gap > 0) {
    document.documentElement.style.setProperty(
      "--lightbox-scrollbar-gap",
      `${gap}px`,
    );
  }

  document.documentElement.classList.add("lightbox-open");
  stopScroll();
}

function unlockScroll(): void {
  document.documentElement.classList.remove("lightbox-open");
  document.documentElement.style.removeProperty("--lightbox-scrollbar-gap");
  startScroll();
}

function flipTransform(origin: DOMRect, target: DOMRect): string | null {
  if (
    origin.width <= 0 ||
    origin.height <= 0 ||
    target.width <= 0 ||
    target.height <= 0
  ) {
    return null;
  }

  const dx = origin.left + origin.width / 2 - (target.left + target.width / 2);
  const dy = origin.top + origin.height / 2 - (target.top + target.height / 2);
  const scale = Math.min(
    origin.width / target.width,
    origin.height / target.height,
  );

  return `translate3d(${dx}px, ${dy}px, 0) scale(${scale})`;
}

function isRectOnScreen(rect: DOMRect): boolean {
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    rect.bottom > 0 &&
    rect.top < window.innerHeight &&
    rect.right > 0 &&
    rect.left < window.innerWidth
  );
}

function clearPendingTimers(): void {
  if (openFrameId) {
    cancelAnimationFrame(openFrameId);
    openFrameId = 0;
  }
  if (closeTimerId) {
    window.clearTimeout(closeTimerId);
    closeTimerId = 0;
  }
  if (activeTransitionHandler && dom) {
    dom.image.removeEventListener("transitionend", activeTransitionHandler);
    activeTransitionHandler = null;
  }
}

function finalizeClose(restoreFocus: boolean): void {
  clearPendingTimers();

  const triggerToFocus = restoreFocus ? activeTrigger : null;
  const sourceImg = activeSourceImg;

  if (sourceImg) {
    sourceImg.style.visibility = "";
  }

  if (dom) {
    dom.dialog.classList.remove("is-open", "is-closing-fade");
    dom.image.style.transition = "";
    dom.image.style.transform = "";
    if (dom.dialog.open) {
      dom.dialog.close();
    }
  }

  activeTrigger = null;
  activeSourceImg = null;
  restingRect = null;
  state = "closed";

  unlockScroll();

  if (triggerToFocus?.isConnected) {
    triggerToFocus.focus({ preventScroll: true });
  }
}

function closeLightbox(): void {
  if (!dom || state === "closed" || state === "closing") return;

  clearPendingTimers();

  // Interrupted before the open transition even painted: tear down cleanly.
  if (state === "opening" && !dom.dialog.classList.contains("is-open")) {
    finalizeClose(true);
    return;
  }

  if (prefersReducedMotion()) {
    finalizeClose(true);
    return;
  }

  const { dialog, image } = dom;
  const sourceImg = activeSourceImg;

  // Capture the resting centered box when fully open; if reversing mid-open,
  // reuse the resting box captured on open.
  const targetRect =
    state === "open" ? image.getBoundingClientRect() : restingRect;
  const originRect = sourceImg?.isConnected
    ? sourceImg.getBoundingClientRect()
    : null;

  state = "closing";

  const onTransitionEnd = (event: TransitionEvent) => {
    if (event.target !== image) return;
    if (
      event.propertyName !== "transform" &&
      event.propertyName !== "opacity"
    ) {
      return;
    }
    finalizeClose(true);
  };

  activeTransitionHandler = onTransitionEnd;
  image.addEventListener("transitionend", onTransitionEnd);
  closeTimerId = window.setTimeout(() => {
    finalizeClose(true);
  }, CLOSE_FALLBACK_MS);

  const transform =
    originRect && targetRect && isRectOnScreen(originRect)
      ? flipTransform(originRect, targetRect)
      : null;

  dialog.classList.remove("is-open");

  if (transform) {
    image.style.transform = transform;
  } else {
    dialog.classList.add("is-closing-fade");
  }
}

function createLightbox(): LightboxDom {
  const dialog = document.createElement("dialog");
  dialog.className = "blog-lightbox";
  dialog.tabIndex = -1;
  dialog.setAttribute("aria-label", "Enlarged image");

  const backdrop = document.createElement("div");
  backdrop.className = "blog-lightbox-backdrop";
  backdrop.setAttribute("aria-hidden", "true");

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "blog-lightbox-close";
  closeBtn.setAttribute("aria-label", "Close enlarged image");

  const closeIcon = document.createElement("i");
  closeIcon.className = "bx bx-x";
  closeIcon.setAttribute("aria-hidden", "true");
  closeBtn.appendChild(closeIcon);

  const stage = document.createElement("div");
  stage.className = "blog-lightbox-stage";

  const figure = document.createElement("figure");
  figure.className = "blog-lightbox-figure";

  const image = document.createElement("img");
  image.className = "blog-lightbox-image";
  image.alt = "";

  const caption = document.createElement("figcaption");
  caption.className = "blog-lightbox-caption";
  caption.hidden = true;

  figure.append(image, caption);
  stage.appendChild(figure);
  dialog.append(backdrop, closeBtn, stage);

  closeBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    closeLightbox();
  });

  dialog.addEventListener("click", (event) => {
    const target = event.target;
    if (
      target instanceof Node &&
      (target === caption || caption.contains(target))
    ) {
      return;
    }
    closeLightbox();
  });

  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    closeLightbox();
  });

  document.body.appendChild(dialog);

  return { dialog, closeBtn, image, caption };
}

function ensureLightbox(): LightboxDom {
  if (dom && dom.dialog.isConnected) return dom;

  dom = createLightbox();
  return dom;
}

function openLightbox(
  trigger: HTMLButtonElement,
  openedByKeyboard: boolean,
): void {
  if (state !== "closed") return;

  const sourceImg = trigger.querySelector<HTMLImageElement>("img");
  if (!sourceImg) return;

  const { dialog, closeBtn, image, caption } = ensureLightbox();
  const originRect = sourceImg.getBoundingClientRect();

  activeTrigger = trigger;
  activeSourceImg = sourceImg;

  image.src = sourceImg.currentSrc || sourceImg.src;
  image.alt = sourceImg.alt;

  const attrWidth = sourceImg.getAttribute("width");
  const attrHeight = sourceImg.getAttribute("height");
  if (attrWidth && attrHeight) {
    image.setAttribute("width", attrWidth);
    image.setAttribute("height", attrHeight);
  } else if (sourceImg.naturalWidth > 0 && sourceImg.naturalHeight > 0) {
    image.setAttribute("width", String(sourceImg.naturalWidth));
    image.setAttribute("height", String(sourceImg.naturalHeight));
  } else {
    image.removeAttribute("width");
    image.removeAttribute("height");
  }

  const altText = sourceImg.alt.trim();
  caption.textContent = altText;
  caption.hidden = !altText;
  dialog.setAttribute(
    "aria-label",
    altText ? `Enlarged image: ${altText}` : "Enlarged image",
  );

  lockScroll();
  dialog.showModal();

  // Keyboard activation lands straight on the close control with its focus
  // ring; pointer activation keeps the close control in resting half-light
  // while keeping focus trapped inside the modal dialog.
  if (openedByKeyboard) {
    closeBtn.focus({ preventScroll: true });
  } else {
    dialog.focus({ preventScroll: true });
  }

  if (prefersReducedMotion()) {
    sourceImg.style.visibility = "hidden";
    dialog.classList.add("is-open");
    state = "open";
    return;
  }

  const targetRect = image.getBoundingClientRect();
  restingRect = targetRect;

  const initialTransform = flipTransform(originRect, targetRect);
  state = "opening";

  sourceImg.style.visibility = "hidden";
  image.style.transition = "none";
  image.style.transform = initialTransform ?? "scale(0.94)";

  // Force the browser to commit the inverted start frame before enabling the
  // ease-out transition to the centered target frame.
  void image.offsetWidth;

  openFrameId = requestAnimationFrame(() => {
    openFrameId = 0;
    if (state !== "opening") return;

    image.style.transition = "";
    image.style.transform = "";
    dialog.classList.add("is-open");

    const onOpenEnd = (event: TransitionEvent) => {
      if (event.target !== image || event.propertyName !== "transform") return;
      clearPendingTimers();
      if (state === "opening") {
        state = "open";
      }
    };

    activeTransitionHandler = onOpenEnd;
    image.addEventListener("transitionend", onOpenEnd);
    closeTimerId = window.setTimeout(() => {
      clearPendingTimers();
      if (state === "opening") {
        state = "open";
      }
    }, CLOSE_FALLBACK_MS);
  });
}

function bindLifecycle(): void {
  if (lifecycleBound) return;
  lifecycleBound = true;

  document.addEventListener("astro:before-swap", () => {
    if (state !== "closed") {
      finalizeClose(false);
    }
    dom = null;
  });

  window.addEventListener("resize", () => {
    if (state === "open" && dom) {
      restingRect = dom.image.getBoundingClientRect();
    }
  });
}

/**
 * Lightbox for blog prose images. The trigger buttons are server-rendered by
 * `rehypeBlogElements`; this attaches the native `<dialog>` viewer and smooth
 * FLIP open/close motion.
 */
export function initImageLightbox(): void {
  bindLifecycle();

  const triggers = document.querySelectorAll<HTMLButtonElement>(
    ".blog-image-trigger",
  );

  triggers.forEach((trigger) => {
    if (trigger.dataset.lightboxBound) return;

    trigger.dataset.lightboxBound = "true";
    trigger.addEventListener("click", (event) =>
      openLightbox(trigger, event.detail === 0),
    );
  });
}
