"use client";

import { useEffect, useRef } from "react";
import { buildSphere, rotatePoint } from "./landing-motion";
import { prefersReducedMotion, useInView } from "./use-in-view";

// Built once: the points of the sphere and which of them are joined.
const SPHERE = buildSphere(190, 0.38);

const BLUE = "37, 99, 235";

/**
 * A slowly turning wireframe globe with a scan line sweeping across it.
 * It only animates while it is on screen, and stays still for people who
 * prefer reduced motion.
 */
export default function Globe() {
  const [wrapRef, inView] = useInView<HTMLDivElement>(0.1);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;

    let width = 0;
    let height = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      width = rect.width;
      height = rect.height;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
    };

    const draw = (now: number) => {
      const radius = Math.min(width, height) * 0.42;
      const cx = width / 2;
      const cy = height / 2;

      context.clearRect(0, 0, width, height);

      const turned = SPHERE.points.map((point) => rotatePoint(point, now * 0.00022, 0.38));

      context.lineWidth = 1;
      context.strokeStyle = "rgba(0, 0, 0, 0.1)";
      context.beginPath();
      context.arc(cx, cy, radius, 0, Math.PI * 2);
      context.stroke();

      // Lines on the near side are darker than lines on the far side.
      for (const [a, b] of SPHERE.edges) {
        const from = turned[a];
        const to = turned[b];
        const depth = (from.z + to.z) / 2;
        context.strokeStyle = `rgba(30, 30, 30, ${(0.05 + 0.22 * ((depth + 1) / 2)).toFixed(3)})`;
        context.beginPath();
        context.moveTo(cx + from.x * radius, cy - from.y * radius);
        context.lineTo(cx + to.x * radius, cy - to.y * radius);
        context.stroke();
      }

      // The scan line, with a soft band trailing behind it.
      const sweep = ((now * 0.00011) % 1.4) - 0.2;
      const bandX = cx - radius + sweep * 2 * radius;
      if (bandX > cx - radius && bandX < cx + radius) {
        context.save();
        context.beginPath();
        context.arc(cx, cy, radius, 0, Math.PI * 2);
        context.clip();

        const gradient = context.createLinearGradient(bandX - radius * 0.35, 0, bandX, 0);
        gradient.addColorStop(0, `rgba(${BLUE}, 0)`);
        gradient.addColorStop(1, `rgba(${BLUE}, 0.16)`);
        context.fillStyle = gradient;
        context.fillRect(bandX - radius * 0.35, cy - radius, radius * 0.35, radius * 2);

        context.strokeStyle = `rgba(${BLUE}, 0.95)`;
        context.lineWidth = 1.4;
        context.beginPath();
        context.moveTo(bandX, cy - radius);
        context.lineTo(bandX, cy + radius);
        context.stroke();
        context.restore();

        // Points the scan line is passing over light up.
        context.fillStyle = `rgba(${BLUE}, 0.9)`;
        for (const point of turned) {
          if (point.z > -0.1 && Math.abs(cx + point.x * radius - bandX) < radius * 0.05) {
            context.beginPath();
            context.arc(cx + point.x * radius, cy - point.y * radius, 2.2, 0, Math.PI * 2);
            context.fill();
          }
        }
      }
    };

    resize();
    const onResize = () => {
      resize();
      draw(performance.now());
    };
    window.addEventListener("resize", onResize);

    let frame = 0;
    if (inView && !prefersReducedMotion()) {
      const loop = (now: number) => {
        draw(now);
        frame = requestAnimationFrame(loop);
      };
      frame = requestAnimationFrame(loop);
    } else {
      draw(performance.now());
    }

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", onResize);
    };
  }, [inView]);

  return (
    <div className="gl-wrap" ref={wrapRef} aria-hidden="true">
      <canvas ref={canvasRef} className="gl-canvas" />
    </div>
  );
}
