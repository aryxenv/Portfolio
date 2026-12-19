let controller: AbortController | null = null;
let swapBound = false;

/**
 * Technologies category switcher.
 *
 * Every category's chips are server-rendered; this only moves the `.slide`
 * class around and drives the dropdown. Uses an AbortController so global
 * listeners are torn down cleanly across Astro view transitions.
 */
export function initTechSwitcher(): void {
  controller?.abort();
  controller = null;

  const container = document.querySelector<HTMLElement>(
    ".technologies-list-container",
  );
  if (!container) return;

  const title = container.querySelector<HTMLElement>(
    ".technologies-list-title",
  );
  const toggle = container.querySelector<HTMLButtonElement>(
    ".technologies-list-toggle",
  );
  const label = container.querySelector<HTMLElement>(
    ".technologies-list-label",
  );
  const options = [
    ...container.querySelectorAll<HTMLButtonElement>(
      ".technologies-category-option",
    ),
  ];
  const slides = [
    ...container.querySelectorAll<HTMLElement>("[data-category]"),
  ];
  if (!title || !toggle || !label || !slides.length) return;

  controller = new AbortController();
  const { signal } = controller;

  if (!swapBound) {
    swapBound = true;
    document.addEventListener("astro:before-swap", () => {
      controller?.abort();
      controller = null;
    });
  }

  let current = 0;

  const closeMenu = () => {
    title.removeAttribute("data-open");
    toggle.setAttribute("aria-expanded", "false");
  };

  const select = (next: number) => {
    current = (next + slides.length) % slides.length;

    slides.forEach((slide, i) =>
      slide.classList.toggle("slide", i !== current),
    );
    options.forEach((option, i) => {
      const isActive = i === current;
      option.classList.toggle("active", isActive);
      option.setAttribute("aria-pressed", String(isActive));
    });
    label.textContent = options[current]?.textContent?.trim() ?? "";

    closeMenu();
  };

  toggle.addEventListener(
    "click",
    () => {
      const open = title.toggleAttribute("data-open");
      toggle.setAttribute("aria-expanded", String(open));
    },
    { signal },
  );

  options.forEach((option, index) =>
    option.addEventListener("click", () => select(index), { signal }),
  );

  container
    .querySelector(".prev")
    ?.addEventListener("click", () => select(current - 1), { signal });
  container
    .querySelector(".next")
    ?.addEventListener("click", () => select(current + 1), { signal });

  document.addEventListener(
    "pointerdown",
    (event) => {
      const target = event.target;
      if (target instanceof Node && title.contains(target)) return;
      closeMenu();
    },
    { signal },
  );

  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape" && title.hasAttribute("data-open")) {
        closeMenu();
        toggle.focus();
      }
    },
    { signal },
  );

  window.addEventListener("scroll", closeMenu, { capture: true, signal });
}
