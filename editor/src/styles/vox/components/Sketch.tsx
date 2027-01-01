import { useId } from "react";
import { Img, interpolate, staticFile } from "remotion";
import { EASE_IN_OUT, clamp, useTime } from "./util";

// Фото → линейный эскиз (KtEgj5hMEUk_02): фото растворяется в рисунок линиями (контуры через SVG-свёртку).
// reverse — наоборот, эскиз «проявляется» в фото.
export const SketchPhoto: React.FC<{
  src: string; // путь внутри editor/public/
  x: number; // центр
  y: number;
  width: number;
  height: number;
  at?: number;
  duration?: number;
  reverse?: boolean;
  paper?: string;
}> = ({ src, x, y, width, height, at = 0, duration = 0.6, reverse = false, paper = "#FBF8F1" }) => {
  const t = useTime();
  const id = `vox-sketch-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const p = interpolate(t, [at, at + duration], [0, 1], { ...clamp, easing: EASE_IN_OUT });
  const sketch = reverse ? 1 - p : p;
  return (
    <div style={{ position: "absolute", left: x - width / 2, top: y - height / 2, width, height, backgroundColor: paper }}>
      <svg width="0" height="0" style={{ position: "absolute" }}>
        <filter id={id} colorInterpolationFilters="sRGB">
          <feColorMatrix type="saturate" values="0" result="gray" />
          <feConvolveMatrix in="gray" order="3" kernelMatrix="-1 -1 -1 -1 8 -1 -1 -1 -1" divisor="0.2" preserveAlpha="true" result="edges" />
          {/* Контуры светлые на тёмном — переворачиваем: тёмные линии на бумаге */}
          <feComponentTransfer in="edges">
            <feFuncR type="table" tableValues="1 0" />
            <feFuncG type="table" tableValues="1 0" />
            <feFuncB type="table" tableValues="1 0" />
          </feComponentTransfer>
        </filter>
      </svg>
      <Img src={staticFile(src)} style={{ position: "absolute", width: "100%", height: "100%", objectFit: "cover", opacity: 1 - sketch }} />
      <Img
        src={staticFile(src)}
        style={{
          position: "absolute",
          width: "100%",
          height: "100%",
          objectFit: "cover",
          filter: `url(#${id}) contrast(2)`,
          mixBlendMode: "multiply",
          opacity: sketch,
        }}
      />
    </div>
  );
};
