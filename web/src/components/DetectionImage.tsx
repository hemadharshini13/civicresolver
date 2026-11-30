import { useState } from "react";
import type { Detection } from "../lib/api";
import { CATEGORY } from "../lib/format";

const LABEL: Record<string, string> = { pothole: "Pothole", road_crack: "Road crack", waste: "Waste" };

export function DetectionImage({ src, detections, compact = false }: { src: string; detections: Detection[]; compact?: boolean }) {
  const [hover, setHover] = useState<number | null>(null);
  const shown = detections.slice(0, compact ? 6 : 14);
  return (
    <div className="detimg" onPointerLeave={() => setHover(null)}>
      <img src={src} alt="Citizen photo" loading="lazy" />
      {shown.map((d, i) => {
        const [x0, y0, x1, y1] = d.box;
        const c = d.category ? CATEGORY[d.category].color : "var(--text-2)";
        return (
          <div
            key={i}
            className={`detbox ${hover !== null && hover !== i ? "dim" : ""} ${hover === i ? "on" : ""} ${d.source} ${y0 < 0.07 ? "inside" : ""}`}
            style={{ left: `${x0 * 100}%`, top: `${y0 * 100}%`, width: `${(x1 - x0) * 100}%`, height: `${(y1 - y0) * 100}%`, ["--c" as string]: c }}
            onPointerEnter={() => setHover(i)}
          >
            {(!compact || hover === i) && (
              <span className="detbox-label">
                {LABEL[d.label] ?? d.label} {(d.conf * 100).toFixed(0)}%
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
