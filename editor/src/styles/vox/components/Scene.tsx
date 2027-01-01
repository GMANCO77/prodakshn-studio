import { AbsoluteFill, interpolate } from "remotion";
import { EASE_OUT, clamp, useTime } from "./util";

export type SceneLayer = {
  node: React.ReactNode; // слой на весь кадр (внутри — абсолютно спозиционированные куски)
  at: number; // когда въезжает, с от начала вставки
  from?: "top" | "bottom" | "left" | "right";
  distance?: number; // px, по гайду 40–80
  duration?: number; // по гайду 0,5–0,8 с
  drift?: { x: number; y: number }; // постоянное движение после появления, px/с (облака, транспорт)
  shadow?: boolean; // мягкая тень «бумага на бумаге»
};

// Сцена, которая собирается сама (гайд justdodani): слои въезжают сзади наперёд — небо, облака, горы,
// главный объект, земля, герой — быстро в начале и мягко в конце, без отскока. После появления слой может
// продолжать двигаться (что-то всегда движется). Поверх всего — медленный наезд на push (3–5%) за duration.
export const SceneStack: React.FC<{
  layers: SceneLayer[];
  push?: number;
  duration?: number; // длина вставки для наезда
  origin?: string;
}> = ({ layers, push = 0.04, duration = 4, origin = "50% 55%" }) => {
  const t = useTime();
  const k = 1 + push * interpolate(t, [0, duration], [0, 1], clamp);
  return (
    <AbsoluteFill style={{ scale: String(k), transformOrigin: origin }}>
      {layers.map((layer, i) => {
        if (t < layer.at) return null;
        const d = layer.distance ?? 60;
        const p = interpolate(t, [layer.at, layer.at + (layer.duration ?? 0.65)], [0, 1], { ...clamp, easing: EASE_OUT });
        const dir = layer.from ?? "bottom";
        const off = { top: [0, -d], bottom: [0, d], left: [-d, 0], right: [d, 0] }[dir];
        const since = t - layer.at;
        const dx = off[0] * (1 - p) + (layer.drift?.x ?? 0) * since;
        const dy = off[1] * (1 - p) + (layer.drift?.y ?? 0) * since;
        return (
          <AbsoluteFill
            key={i}
            style={{
              translate: `${dx.toFixed(1)}px ${dy.toFixed(1)}px`,
              opacity: interpolate(t, [layer.at, layer.at + 0.15], [0, 1], clamp),
              filter: layer.shadow === false ? undefined : "drop-shadow(0 8px 10px rgba(0,0,0,0.28))",
            }}
          >
            {layer.node}
          </AbsoluteFill>
        );
      })}
    </AbsoluteFill>
  );
};
