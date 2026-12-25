import type { Element, Nodes, Root } from "hast";
import { replaceElements } from "./hast";

function imageTriggerLabel(img: Element): string {
  const alt = img.properties?.alt;
  const text = typeof alt === "string" ? alt.trim() : "";

  return text ? `Enlarge image: ${text}` : "Enlarge image";
}

function decorate(
  node: Nodes,
  insidePre: boolean,
  insideInteractive: boolean,
  zoomableImages: Set<Element>,
): void {
  if (node.type === "element") {
    const element = node as Element;

    if (element.tagName === "img") {
      element.properties = {
        ...element.properties,
        className: ["blog-image"],
        loading: "lazy",
        decoding: "async",
      };

      if (!insideInteractive) {
        zoomableImages.add(element);
      }
    }

    // fenced blocks keep their highlighting markup; only a `code` outside a
    // `pre` is an inline span
    if (element.tagName === "code" && !insidePre) {
      element.properties = {
        ...element.properties,
        className: ["inline-code"],
      };
    }

    if (element.tagName === "a") {
      const href = element.properties?.href;

      if (typeof href === "string" && !/^(\/|#)/.test(href)) {
        element.properties = {
          ...element.properties,
          target: "_blank",
          rel: ["noreferrer", "noopener"],
        };
      }
    }

    if (element.tagName === "pre") insidePre = true;
    if (element.tagName === "a" || element.tagName === "button") {
      insideInteractive = true;
    }
  }

  if ("children" in node) {
    node.children.forEach((child) =>
      decorate(child, insidePre, insideInteractive, zoomableImages),
    );
  }
}

/**
 * The small presentational adjustments the prose needs: images and inline code
 * get their class, standalone images are wrapped in native button triggers for
 * the lightbox, external links open in a new tab, and tables get a scroll
 * container so a wide one cannot widen the page.
 */
export function rehypeBlogElements() {
  return (tree: Root) => {
    const zoomableImages = new Set<Element>();
    decorate(tree, false, false, zoomableImages);

    replaceElements(
      tree,
      (element) => zoomableImages.has(element),
      (img) => ({
        type: "element",
        tagName: "button",
        properties: {
          type: "button",
          className: ["blog-image-trigger"],
          "aria-label": imageTriggerLabel(img),
          "aria-haspopup": "dialog",
        },
        children: [img],
      }),
    );

    replaceElements(
      tree,
      (element) => element.tagName === "table",
      (table) => ({
        type: "element",
        tagName: "div",
        properties: { className: ["blog-table"] },
        children: [table],
      }),
    );
  };
}
