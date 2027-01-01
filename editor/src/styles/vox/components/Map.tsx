import { createContext, useContext, useId, useMemo } from "react";
import { AbsoluteFill, Img, interpolate, staticFile } from "remotion";
import {
  COUNTRIES,
  LAKES,
  REGIONS,
  RIVERS,
  cityLonLat,
  country as findCountry,
  graticule,
  lineToPath,
  makeProjection,
  region as findRegion,
  shapeToPath,
  type LonLat,
  type Projection,
  type ProjectionKind,
  type ProjectionSpec,
  type Shape,
} from "../../../shared/maps";
import { VOX_FONTS } from "../theme";
import { Doppler } from "./Marker";
import { PaperBackground } from "./Paper";
import { EASE_IN_OUT, EASE_OUT, clamp, useTime } from "./util";

// Карта в духе VOX: суша — бумага, вырезанная и положенная на приглушённое море (с тенью), тонкие границы,
// бледная сетка координат. Поверх — RegionFill (заливка страны/региона), MapRoute (маршрут рисуется сам),
// MapPin (булавка + расходящиеся круги + подпись), MapLabel. Данные — Natural Earth (shared/maps).
// Место можно задать координатами [долгота, широта] или названием города: "Москва", "Екатеринбург".

// zoomK — текущий масштаб наезда (zoom у PaperMap): булавки и подписи делят на него свой размер, чтобы не расти
// и не мельчать вместе с картой. vertical — сцена 9:16: размеры по умолчанию крупнее.
// toScreen — где точка карты будет в кадре в конце наезда камеры (по конечному масштабу, чтобы сторона подписи
// не перепрыгивала посреди движения); нужно, чтобы подписи не уходили за край.
type MapCtx = { proj: Projection; width: number; height: number; zoomK: number; vertical: boolean; toScreen: (x: number, y: number) => [number, number] };
const MapContext = createContext<MapCtx | null>(null);
export const useMap = (): MapCtx => {
  const c = useContext(MapContext);
  if (!c) throw new Error("Компонент карты должен быть внутри <PaperMap>");
  return c;
};

export type Place = LonLat | string;
const toLonLat = (p: Place): LonLat => (typeof p === "string" ? cityLonLat(p) : p);

const safeId = (raw: string) => raw.replace(/[^a-zA-Z0-9]/g, "");

export const PaperMap: React.FC<{
  bounds: [LonLat, LonLat]; // [[запад, юг], [восток, север]]; можно shapeBounds(country("RUS").shape)
  projection?: ProjectionKind; // по умолчанию: весь мир — equalEarth, большая страна — conic, иначе mercator
  width?: number;
  height?: number;
  padding?: number;
  sea?: string;
  land?: string;
  border?: string;
  regionsOf?: string[]; // коды стран, у которых рисовать границы регионов пунктиром: ["RUS"]
  rivers?: boolean;
  lakes?: boolean;
  grid?: number | false; // шаг сетки в градусах
  dim?: string[]; // коды стран, которые сделать бледнее (фон вокруг главной)
  // Наезд/отъезд камеры по карте: масштаб from → scale, точка to — в центре кадра на крупном плане.
  // Отъезд: from 1.8, scale 1. Двигать карту только так, не CameraMove снаружи: иначе подписи растут и мельчают.
  zoom?: { to: Place; scale: number; from?: number; start: number; end: number };
  children?: React.ReactNode;
}> = ({
  bounds,
  projection,
  width = 1920,
  height = 1080,
  padding = 40,
  sea = "#BCCBC6",
  land = "#EFE6D2",
  border = "#6B6152",
  regionsOf = [],
  rivers = false,
  lakes = true,
  grid = 10,
  dim = [],
  zoom,
  children,
}) => {
  const t = useTime();
  const uid = safeId(useId());
  const lonSpan = ((bounds[1][0] - bounds[0][0] + 360) % 360) || 360;
  const midLat = (bounds[0][1] + bounds[1][1]) / 2;
  // Коническая — только для больших стран в высоких широтах (Россия, Канада); через океан и для Европы — меркатор.
  const kind: ProjectionKind =
    projection ?? (lonSpan > 200 ? "equalEarth" : lonSpan > 40 && midLat > 50 ? "conic" : "mercator");
  const spec: ProjectionSpec = useMemo(
    () => ({ kind, bounds, width, height, padding }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [kind, JSON.stringify(bounds), width, height, padding],
  );
  const proj = useMemo(() => makeProjection(spec), [spec]);
  const paths = useMemo(() => {
    const countries = COUNTRIES.map((c) => ({ id: c.id, d: shapeToPath(c.shape, proj) })).filter((c) => c.d);
    const regionLines = REGIONS.filter((r) => regionsOf.includes(r.country)).map((r) => shapeToPath(r.shape, proj)).join("");
    const lakePath = lakes ? LAKES.map((l) => shapeToPath(l.shape, proj)).join("") : "";
    const riverPath = rivers ? RIVERS.flatMap((r) => r.lines.map((ln) => lineToPath(ln, proj))).join("") : "";
    const gridPath = grid ? graticule(spec, proj, grid) : "";
    return { countries, regionLines, lakePath, riverPath, gridPath };
  }, [proj, spec, regionsOf.join(","), lakes, rivers, grid]); // eslint-disable-line react-hooks/exhaustive-deps

  let transform: string | undefined;
  let zoomK = 1;
  let toScreen = (x: number, y: number): [number, number] => [x, y];
  if (zoom) {
    const [zx, zy] = proj.project(toLonLat(zoom.to));
    const from = zoom.from ?? 1;
    const k = interpolate(t, [zoom.start, zoom.end], [from, zoom.scale], { ...clamp, easing: EASE_IN_OUT });
    const top = Math.max(from, zoom.scale);
    // Чем крупнее, тем ближе точка zoom.to к центру кадра; на масштабе 1 карта стоит как есть.
    const u = top > 1 ? (k - 1) / (top - 1) : 0;
    const tx = (width / 2 - zx) * u;
    const ty = (height / 2 - zy) * u;
    transform = `translate(${tx}px, ${ty}px) translate(${zx}px, ${zy}px) scale(${k}) translate(${-zx}px, ${-zy}px)`;
    zoomK = k;
    const kEnd = zoom.scale;
    const uEnd = top > 1 ? (kEnd - 1) / (top - 1) : 0;
    toScreen = (x, y) => [(width / 2 - zx) * uEnd + zx + kEnd * (x - zx), (height / 2 - zy) * uEnd + zy + kEnd * (y - zy)];
  }
  const vertical = height > width;

  return (
    <MapContext.Provider value={{ proj, width, height, zoomK, vertical, toScreen }}>
      <AbsoluteFill style={{ overflow: "hidden", backgroundColor: sea }}>
        <AbsoluteFill style={{ transform, transformOrigin: "0 0" }}>
          <PaperBackground color={sea} vignette={false} textureOpacity={0.55} />
          <svg width={width} height={height} style={{ position: "absolute", left: 0, top: 0, overflow: "visible" }}>
            <defs>
              <filter id={`land-${uid}`} x="-5%" y="-5%" width="110%" height="110%">
                <feTurbulence type="fractalNoise" baseFrequency="0.06" numOctaves="2" seed={3} result="n" />
                <feDisplacementMap in="SourceGraphic" in2="n" scale="2.2" xChannelSelector="R" yChannelSelector="G" result="cut" />
                <feDropShadow in="cut" dx="2" dy="4" stdDeviation="3.5" floodColor="#000" floodOpacity="0.32" />
              </filter>
            </defs>
            {paths.gridPath ? <path d={paths.gridPath} fill="none" stroke="#3E5450" strokeWidth={1} opacity={0.22} /> : null}
            <g filter={`url(#land-${uid})`}>
              {paths.countries.map((c) => (
                <path key={c.id} d={c.d} fill={land} opacity={dim.includes(c.id) ? 0.55 : 1} fillRule="evenodd" />
              ))}
            </g>
            {paths.lakePath ? <path d={paths.lakePath} fill={sea} stroke={border} strokeWidth={0.8} opacity={0.9} /> : null}
            {paths.riverPath ? <path d={paths.riverPath} fill="none" stroke="#7F9C97" strokeWidth={1.4} opacity={0.8} /> : null}
            {paths.regionLines ? (
              <path d={paths.regionLines} fill="none" stroke={border} strokeWidth={0.9} strokeDasharray="5 4" opacity={0.6} />
            ) : null}
            {paths.countries.map((c) => (
              <path key={c.id} d={c.d} fill="none" stroke={border} strokeWidth={1.3} strokeLinejoin="round" opacity={0.85} />
            ))}
          </svg>
          {children}
        </AbsoluteFill>
      </AbsoluteFill>
    </MapContext.Provider>
  );
};

const shapeOf = (target: string): Shape => {
  try {
    return findCountry(target).shape;
  } catch {
    return findRegion(target).shape;
  }
};

// Заливка страны или региона акцентом: сначала обводка рисуется маркером, затем проступает заливка с растром.
export const RegionFill: React.FC<{
  target: string | string[]; // код или название: "KAZ", "Казахстан", "Свердловская область", "RU-SVE"
  at?: number;
  duration?: number;
  color: string;
  halftone?: boolean;
  outline?: string; // цвет обводки; по умолчанию — темнее заливки (чернила)
}> = ({ target, at = 0, duration = 0.6, color, halftone = true, outline = "#111111" }) => {
  const { proj, width, height, zoomK } = useMap();
  const t = useTime();
  const uid = safeId(useId());
  const d = useMemo(() => (Array.isArray(target) ? target : [target]).map((x) => shapeToPath(shapeOf(x), proj)).join(""), [proj, String(target)]); // eslint-disable-line react-hooks/exhaustive-deps
  if (t < at) return null;
  const draw = interpolate(t, [at, at + duration * 0.6], [0, 1], { ...clamp, easing: EASE_IN_OUT });
  const fill = interpolate(t, [at + duration * 0.35, at + duration], [0, 1], { ...clamp, easing: EASE_OUT });
  return (
    <svg width={width} height={height} style={{ position: "absolute", left: 0, top: 0, overflow: "visible" }}>
      <defs>
        <pattern id={`dots-${uid}`} width="7" height="7" patternUnits="userSpaceOnUse">
          <circle cx="3.5" cy="3.5" r="1.5" fill="#000" opacity="0.28" />
        </pattern>
      </defs>
      <path d={d} fill={color} opacity={fill * 0.92} fillRule="evenodd" />
      {halftone ? <path d={d} fill={`url(#dots-${uid})`} opacity={fill} fillRule="evenodd" /> : null}
      <path d={d} fill="none" stroke={outline} strokeWidth={3 / zoomK} strokeLinejoin="round" pathLength={1} strokeDasharray="1 1" strokeDashoffset={1 - draw} />
    </svg>
  );
};

// Сглаженная линия через точки (Catmull-Rom); для двух точек — дуга с изгибом bend.
const routePoints = (pts: [number, number][], bend: number): [number, number][] => {
  const out: [number, number][] = [];
  if (pts.length === 2) {
    const [a, b] = pts;
    const mx = (a[0] + b[0]) / 2;
    const my = (a[1] + b[1]) / 2;
    const nx = -(b[1] - a[1]);
    const ny = b[0] - a[0];
    const c: [number, number] = [mx + nx * bend, my + ny * bend];
    for (let i = 0; i <= 48; i++) {
      const u = i / 48;
      out.push([
        (1 - u) ** 2 * a[0] + 2 * (1 - u) * u * c[0] + u * u * b[0],
        (1 - u) ** 2 * a[1] + 2 * (1 - u) * u * c[1] + u * u * b[1],
      ]);
    }
    return out;
  }
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] ?? p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    for (let j = i === 0 ? 0 : 1; j <= 24; j++) {
      const u = j / 24;
      const v = 1 - u;
      out.push([
        v ** 3 * p1[0] + 3 * v * v * u * c1[0] + 3 * v * u * u * c2[0] + u ** 3 * p2[0],
        v ** 3 * p1[1] + 3 * v * v * u * c1[1] + 3 * v * u * u * c2[1] + u ** 3 * p2[1],
      ]);
    }
  }
  return out;
};

// Маршрут: пунктир рисуется от первой точки к последней, на конце — точка-«голова».
export const MapRoute: React.FC<{
  points: Place[];
  at?: number;
  duration?: number;
  color?: string;
  stroke?: number;
  dash?: string; // "16 11"; "none" — сплошная
  bend?: number; // изгиб для маршрута из двух точек (0 — прямая)
  head?: boolean;
}> = ({ points, at = 0, duration = 1.2, color = "#111111", stroke: strokeProp, dash: dashProp, bend = 0.18, head = true }) => {
  const { proj, width, height, zoomK, vertical } = useMap();
  const stroke = (strokeProp ?? (vertical ? 7 : 5)) / zoomK;
  const dash = dashProp ?? `${(vertical ? 20 : 16) / zoomK} ${(vertical ? 14 : 11) / zoomK}`;
  const t = useTime();
  const uid = safeId(useId());
  const line = useMemo(() => routePoints(points.map((p) => proj.project(toLonLat(p))), bend), [proj, JSON.stringify(points), bend]); // eslint-disable-line react-hooks/exhaustive-deps
  if (t < at) return null;
  const p = interpolate(t, [at, at + duration], [0, 1], { ...clamp, easing: EASE_IN_OUT });
  const d = line.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join("");
  const tip = line[Math.min(line.length - 1, Math.round(p * (line.length - 1)))];
  return (
    <svg width={width} height={height} style={{ position: "absolute", left: 0, top: 0, overflow: "visible" }}>
      <defs>
        <mask id={`route-${uid}`} maskUnits="userSpaceOnUse" x={-width} y={-height} width={width * 3} height={height * 3}>
          <path d={d} fill="none" stroke="#fff" strokeWidth={stroke * 4} strokeLinecap="round" pathLength={1} strokeDasharray="1 1" strokeDashoffset={1 - p} />
        </mask>
      </defs>
      <g mask={`url(#route-${uid})`} style={{ filter: "drop-shadow(0 2px 2px rgba(0,0,0,0.25))" }}>
        <path d={d} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={dash === "none" ? undefined : dash} />
      </g>
      {head && p < 1 ? <circle cx={tip[0]} cy={tip[1]} r={stroke * 1.5} fill={color} /> : null}
    </svg>
  );
};

// Булавка: падает на 40 px и встаёт (без отскока), вокруг расходятся круги, рядом подпись на бумажке.
export const MapPin: React.FC<{
  place: Place;
  at?: number;
  label?: string;
  labelSide?: "right" | "left" | "top";
  color: string; // головка булавки — акцент
  doppler?: boolean;
  size?: number;
}> = ({ place, at = 0, label, labelSide = "right", color, doppler = true, size: sizeProp }) => {
  const { proj, zoomK, vertical, width: mapW, toScreen } = useMap();
  const t = useTime();
  if (t < at) return null;
  const size = sizeProp ?? (vertical ? 66 : 46);
  const [x, y] = proj.project(toLonLat(place));
  const drop = interpolate(t, [at, at + 0.35], [1, 0], { ...clamp, easing: EASE_OUT });
  const opacity = interpolate(t, [at, at + 0.1], [0, 1], clamp);
  const labelIn = interpolate(t, [at + 0.3, at + 0.55], [0, 1], { ...clamp, easing: EASE_OUT });
  const w = size * 0.62;
  // Подпись не уходит за край карты: сбоку — переходит на другую сторону булавки, сверху — сдвигается внутрь.
  const fontSize = size * 0.92; // при 0,5 и 0,68 подпись места на карте была мелкой даже в 16:9
  const labelW = label ? label.length * fontSize * 0.62 + size * 0.44 : 0;
  const [sx] = toScreen(x, y);
  const edge = size * 0.3;
  let side = labelSide;
  if (side === "left" && sx - size * 0.55 - labelW < edge) side = "right";
  else if (side === "right" && sx + size * 0.55 + labelW > mapW - edge) side = "left";
  const shiftTop =
    side === "top" ? Math.max(edge - (sx - labelW / 2), 0) - Math.max(sx + labelW / 2 - (mapW - edge), 0) : 0;
  const labelPos: React.CSSProperties =
    side === "left"
      ? { right: size * 0.55, top: -size * 1.05 }
      : side === "top"
        ? { left: shiftTop, bottom: size * 1.25, translate: "-50% 0" }
        : { left: size * 0.55, top: -size * 1.05 };
  return (
    <>
      <div style={{ position: "absolute", left: x, top: y, width: 0, height: 0, scale: String(1 / zoomK) }}>
        {doppler ? <Doppler x={0} y={0} at={at + 0.3} color={color} radius={size * 1.7} stroke={3} /> : null}
        <div style={{ position: "absolute", left: -size * 0.12, top: -size * 0.06, width: size * 0.24, height: size * 0.12, borderRadius: "50%", background: "rgba(0,0,0,0.35)", filter: "blur(2px)", opacity }} />
        <svg
          width={w}
          height={size}
          viewBox="0 0 62 100"
          style={{ position: "absolute", left: -w / 2, top: -size - drop * 40, opacity, filter: "drop-shadow(0 3px 3px rgba(0,0,0,0.35))", overflow: "visible" }}
        >
          <path d="M31 100 L27 46 L35 46 Z" fill="#2B2B2B" />
          <circle cx="31" cy="27" r="25" fill={color} stroke="#111" strokeWidth="3" />
          <circle cx="23" cy="19" r="7" fill="#fff" opacity="0.55" />
        </svg>
        {label ? (
          <div
            style={{
              position: "absolute",
              ...labelPos,
              whiteSpace: "nowrap",
              backgroundColor: "#FBF8F1",
              color: "#111",
              fontFamily: VOX_FONTS.typewriter,
              fontSize,
              padding: `${size * 0.1}px ${size * 0.22}px`,
              boxShadow: "0 3px 6px rgba(0,0,0,0.3)",
              rotate: "-2deg",
              opacity: labelIn,
              clipPath: `inset(0 ${(1 - labelIn) * 100}% 0 0)`,
            }}
          >
            {label}
          </div>
        ) : null}
      </div>
    </>
  );
};

// Подпись на карте (море, страна, река) — без булавки, проявляется.
export const MapLabel: React.FC<{
  place: Place;
  text: string;
  at?: number;
  size?: number;
  font?: "newspaper" | "typewriter" | "condensed";
  color?: string;
  italic?: boolean;
  spacing?: string;
}> = ({ place, text, at = 0, size: sizeProp, font = "newspaper", color = "#3B342B", italic = false, spacing = "0.12em" }) => {
  const { proj, zoomK, vertical } = useMap();
  const size = (sizeProp ?? (vertical ? 46 : 34)) / zoomK;
  const t = useTime();
  if (t < at) return null;
  const [x, y] = proj.project(toLonLat(place));
  return (
    <div
      style={{
        position: "absolute",
        left: x,
        top: y,
        translate: "-50% -50%",
        fontFamily: VOX_FONTS[font],
        fontWeight: font === "newspaper" ? 700 : 400,
        fontStyle: italic ? "italic" : "normal",
        fontSize: size,
        letterSpacing: spacing,
        textTransform: "uppercase",
        color,
        whiteSpace: "nowrap",
        opacity: interpolate(t, [at, at + 0.3], [0, 1], clamp),
      }}
    >
      {text}
    </div>
  );
};

// Путешественник: вырезка (человек, самолёт, пароход) едет по маршруту — та же линия и тайминг, что у MapRoute
// с теми же points / at / duration / bend. Не растёт вместе с картой при наезде.
export const MapTraveler: React.FC<{
  points: Place[];
  at?: number;
  duration?: number;
  bend?: number;
  size?: number; // ширина по умолчанию для src
  src?: string; // PNG с прозрачностью внутри editor/public/
  children?: React.ReactNode; // или своё содержимое вместо src
  stayAfter?: boolean; // остаться в конце маршрута
}> = ({ points, at = 0, duration = 1.2, bend = 0.18, size, src, children, stayAfter = true }) => {
  const { proj, zoomK, vertical } = useMap();
  const t = useTime();
  const line = useMemo(() => routePoints(points.map((p) => proj.project(toLonLat(p))), bend), [proj, JSON.stringify(points), bend]); // eslint-disable-line react-hooks/exhaustive-deps
  if (t < at || (!stayAfter && t > at + duration)) return null;
  const p = interpolate(t, [at, at + duration], [0, 1], { ...clamp, easing: EASE_IN_OUT });
  const idx = Math.min(line.length - 1, Math.round(p * (line.length - 1)));
  const [x, y] = line[idx];
  const w = size ?? (vertical ? 170 : 130);
  const bob = Math.sin(t * 9) * 4 * (p < 1 ? 1 : 0);
  return (
    <div style={{ position: "absolute", left: x, top: y, width: 0, height: 0, scale: String(1 / zoomK) }}>
      {/* над линией, чтобы не закрывать булавку и подпись в конце маршрута */}
      <div style={{ position: "absolute", left: -w / 2, bottom: w * 0.35 + bob, width: w, filter: "drop-shadow(0 8px 8px rgba(0,0,0,0.35))", opacity: interpolate(t, [at, at + 0.1], [0, 1], clamp) }}>
        {src ? <Img src={staticFile(src)} style={{ width: "100%", filter: "grayscale(1) contrast(1.15) drop-shadow(0 0 0 #fff)" }} /> : children}
      </div>
    </div>
  );
};
