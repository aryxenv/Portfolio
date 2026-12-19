import {
  useEffect,
  useState,
  useSyncExternalStore,
  type ComponentType,
} from "react";
import { getPerfMode, onPerfModeChange } from "../lib/perf-mode";
import type { ShaderCanvasProps } from "./ShaderCanvas";
import "./ShaderBackground.css";

function subscribeReducedMotion(callback: () => void) {
  const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
  mq.addEventListener("change", callback);
  return () => mq.removeEventListener("change", callback);
}

function getReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Lightweight controller shell for the WebGL reactor.
 *
 * Defers downloading the ~1 MB Three.js / R3F / ShaderGradient bundle until
 * the browser is idle after first paint, and skips downloading it altogether
 * when the visitor has selected low-performance mode.
 */
export default function ShaderBackground() {
  const mode = useSyncExternalStore(
    onPerfModeChange,
    getPerfMode,
    () => "high" as const,
  );
  const reducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotion,
    () => false,
  );

  const [Canvas, setCanvas] = useState<ComponentType<ShaderCanvasProps> | null>(
    null,
  );
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (mode === "low") {
      setVisible(false);
      return;
    }

    if (Canvas) {
      const frame = requestAnimationFrame(() => setVisible(true));
      return () => cancelAnimationFrame(frame);
    }

    let cancelled = false;
    let idleId: number | undefined;
    let timerId: ReturnType<typeof setTimeout> | undefined;

    const load = () => {
      void import("./ShaderCanvas").then((mod) => {
        if (cancelled) return;
        setCanvas(() => mod.default);
        requestAnimationFrame(() => {
          if (!cancelled) setVisible(true);
        });
      });
    };

    if ("requestIdleCallback" in window) {
      idleId = window.requestIdleCallback(load, { timeout: 900 });
    } else {
      timerId = globalThis.setTimeout(load, 80);
    }

    return () => {
      cancelled = true;
      if (idleId !== undefined && "cancelIdleCallback" in window) {
        window.cancelIdleCallback(idleId);
      }
      if (timerId !== undefined) {
        globalThis.clearTimeout(timerId);
      }
    };
  }, [mode, Canvas]);

  if (mode === "low" || !Canvas) return null;

  return (
    <div className={`shaderBackgroundFade ${visible ? "is-visible" : ""}`}>
      <Canvas animate={reducedMotion ? "off" : "on"} />
    </div>
  );
}
