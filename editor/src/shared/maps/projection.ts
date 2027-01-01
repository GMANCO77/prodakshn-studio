// Картографические проекции без внешних библиотек. Координаты — [долгота, широта] в градусах,
// результат — пиксели на сцене (y вниз). Данные — editor/src/shared/maps/data/ (tools/make_map_data.py).
export type LonLat = [number, number];
export type Point = [number, number];

export type ProjectionKind =
  | "equalEarth" // весь мир, красивые пропорции
  | "mercator" // привычная «школьная» карта, хорошо для городов и небольших стран
  | "conic"; // Россия и большие страны средних широт (Альберс)

export type ProjectionSpec = {
  kind: ProjectionKind;
  /** Что должно поместиться в кадр: [[запад, юг], [восток, север]]. */
  bounds: [LonLat, LonLat];
  /** Центральный меридиан; по умолчанию — середина bounds. */
  center?: number;
  /** Для conic — стандартные параллели. По умолчанию — 1/6 и 5/6 высоты bounds. */
  parallels?: [number, number];
  width: number;
  height: number;
  padding?: number; // px от краёв
};

export type Projection = {
  project: (p: LonLat) => Point;
  /** Масштаб: сколько пикселей в одном радиане у центра. */
  scale: number;
  center: number;
};

const RAD = Math.PI / 180;
const wrap = (lon: number, center: number) => ((((lon - center + 540) % 360) + 360) % 360) - 180;

type Raw = (lambda: number, phi: number) => Point; // радианы → «сырые» единицы, y вверх

const equalEarthRaw: Raw = (lambda, phi) => {
  const A1 = 1.340264;
  const A2 = -0.081106;
  const A3 = 0.000893;
  const A4 = 0.003796;
  const M = Math.sqrt(3) / 2;
  const th = Math.asin(M * Math.sin(phi));
  const t2 = th * th;
  const t6 = t2 * t2 * t2;
  const x = (lambda * Math.cos(th)) / (M * (A1 + 3 * A2 * t2 + t6 * (7 * A3 + 9 * A4 * t2)));
  const y = th * (A1 + A2 * t2 + t6 * (A3 + A4 * t2));
  return [x, y];
};

const mercatorRaw: Raw = (lambda, phi) => {
  const p = Math.max(-85 * RAD, Math.min(85 * RAD, phi));
  return [lambda, Math.log(Math.tan(Math.PI / 4 + p / 2))];
};

const albersRaw = (p1: number, p2: number, p0: number): Raw => {
  const n = (Math.sin(p1) + Math.sin(p2)) / 2;
  const C = Math.cos(p1) ** 2 + 2 * n * Math.sin(p1);
  const r0 = Math.sqrt(C - 2 * n * Math.sin(p0)) / n;
  return (lambda, phi) => {
    const r = Math.sqrt(Math.max(0, C - 2 * n * Math.sin(phi))) / n;
    const th = n * lambda;
    return [r * Math.sin(th), r0 - r * Math.cos(th)];
  };
};

export const makeProjection = (spec: ProjectionSpec): Projection => {
  const [[w, s], [e, n]] = spec.bounds;
  const span = ((e - w + 360) % 360) || 360;
  const center = spec.center ?? wrap(w + span / 2, 0);
  const latMid = (s + n) / 2;
  let raw: Raw;
  if (spec.kind === "conic") {
    const [a, b] = spec.parallels ?? [s + (n - s) / 6, s + ((n - s) * 5) / 6];
    raw = albersRaw(a * RAD, b * RAD, latMid * RAD);
  } else if (spec.kind === "mercator") {
    raw = mercatorRaw;
  } else {
    raw = equalEarthRaw;
  }
  const rawAt = (lon: number, lat: number) => raw(wrap(lon, center) * RAD, lat * RAD);

  // Габариты bounds в «сырых» единицах: обходим рамку с шагом.
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  const steps = 48;
  for (let i = 0; i <= steps; i++) {
    for (const [lon, lat] of [
      [w + (span * i) / steps, s],
      [w + (span * i) / steps, n],
      [w, s + ((n - s) * i) / steps],
      [w + span, s + ((n - s) * i) / steps],
    ] as LonLat[]) {
      const [x, y] = rawAt(lon, lat);
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  }
  const pad = spec.padding ?? 0;
  const k = Math.min((spec.width - 2 * pad) / (x1 - x0), (spec.height - 2 * pad) / (y1 - y0));
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  return {
    scale: k,
    center,
    project: ([lon, lat]) => {
      const [x, y] = rawAt(lon, lat);
      return [spec.width / 2 + (x - cx) * k, spec.height / 2 - (y - cy) * k];
    },
  };
};

/** Контур (кольца [долгота, широта]) → SVG path. Кольца, которые «рвутся» через край проекции, пропускаются. */
export const shapeToPath = (shape: LonLat[][][], proj: Projection): string => {
  let d = "";
  for (const polygon of shape) {
    for (const ring of polygon) {
      let lonMin = Infinity;
      let lonMax = -Infinity;
      for (const [lon] of ring) {
        const l = wrap(lon, proj.center);
        lonMin = Math.min(lonMin, l);
        lonMax = Math.max(lonMax, l);
      }
      if (lonMax - lonMin > 270) {
        continue;
      }
      ring.forEach((p, i) => {
        const [x, y] = proj.project(p);
        d += `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
      });
      d += "Z";
    }
  }
  return d;
};

export const lineToPath = (points: LonLat[], proj: Projection): string =>
  points
    .map((p, i) => {
      const [x, y] = proj.project(p);
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join("");

/** Сетка параллелей и меридианов с шагом step градусов внутри bounds. */
export const graticule = (spec: ProjectionSpec, proj: Projection, step = 10): string => {
  const [[w, s], [e, n]] = spec.bounds;
  const span = ((e - w + 360) % 360) || 360;
  const lines: LonLat[][] = [];
  const lonStart = Math.ceil(w / step) * step;
  for (let lon = lonStart; lon <= w + span; lon += step) {
    const pts: LonLat[] = [];
    for (let lat = Math.max(-85, s - step); lat <= Math.min(85, n + step); lat += 1) pts.push([lon, lat]);
    lines.push(pts);
  }
  for (let lat = Math.ceil((s - step) / step) * step; lat <= n + step; lat += step) {
    if (Math.abs(lat) > 85) continue;
    const pts: LonLat[] = [];
    for (let lon = w - step; lon <= w + span + step; lon += 1) pts.push([lon, lat]);
    lines.push(pts);
  }
  return lines.map((l) => lineToPath(l, proj)).join("");
};
