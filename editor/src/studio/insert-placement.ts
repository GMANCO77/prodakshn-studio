// Где встаёт быстрая вставка студии («Крупная цифра», «Рваная плашка»), чтобы не закрывать лицо.
// Стандарт, п. 8: «графика не закрывает лицо»; VOX: «полоской в нижней трети, не закрывая лицо».
// Решение пользователя 2026-12-08: по умолчанию «Авто» (по лицу), вручную — верх / низ / слева / справа.
// Лицо ищет сборщик (Мак — tools/faces.swift, Windows — tools/faces.ps1) в трёх кадрах вставки и отдаёт рамки в долях кадра нарезки.

export type Zone = "center" | "top" | "bottom" | "left" | "right";
export type Placement = "auto" | Exclude<Zone, "center">;
export type Box = [number, number, number, number]; // x, y, ширина, высота — доли кадра, от левого верхнего угла
export type FaceInfo = { boxes: Box[]; frame: [number, number] }; // рамки в кадре нарезки и его размер в px
export type Spot = {
  zone: Zone;
  x: number; // центр по ширине, доля кадра
  y: number; // доля кадра: верхний край (anchor top), нижний (bottom) или центр
  anchor: "center" | "top" | "bottom";
  maxWidth: number; // доля ширины кадра
  rect: Box; // примерное место вставки — для выбора «Авто»
};

const ZONES: Record<"vertical" | "wide", Record<Exclude<Zone, "center">, Omit<Spot, "zone" | "rect">>> = {
  // 9:16: сверху ≈11,5% — кнопки платформы; субтитр стоит центром на 71,5% и начинается около 68%.
  vertical: {
    top: { x: 0.5, y: 0.13, anchor: "top", maxWidth: 0.84 },
    bottom: { x: 0.5, y: 0.66, anchor: "bottom", maxWidth: 0.84 },
    // Справа ниже 40% высоты — столбик кнопок платформы (стандарт: правые 14% ширины): правый край не дальше 0,84.
    left: { x: 0.28, y: 0.45, anchor: "center", maxWidth: 0.42 },
    right: { x: 0.62, y: 0.45, anchor: "center", maxWidth: 0.42 },
  },
  // 16:9: субтитр стоит центром на 85% и начинается около 80%.
  wide: {
    top: { x: 0.5, y: 0.08, anchor: "top", maxWidth: 0.75 },
    bottom: { x: 0.5, y: 0.77, anchor: "bottom", maxWidth: 0.75 },
    left: { x: 0.25, y: 0.45, anchor: "center", maxWidth: 0.42 },
    right: { x: 0.75, y: 0.45, anchor: "center", maxWidth: 0.42 },
  },
};

// Средняя ширина знака Playfair жирным курсивом в долях кегля; с запасом на широкие «%» и «₽».
const GLYPH = 0.64;

/** Кегль «Крупной цифры»: одна строка не шире доступного места (знак Playfair жирным курсивом ≈0,6 кегля + поля). */
export function bigNumberSize(text: string, width: number, height: number, maxWidth = 0.86): number {
  return Math.min(width * 0.19, height * 0.23, width * maxWidth / (Math.max(text.length, 1) * GLYPH + 0.65));
}

/** Кегль «Рваной плашки»: в 9:16 кадр узкий — от ширины крупнее, иначе на телефоне мелко. */
export function tornLabelSize(text: string, width: number, height: number): number {
  const vertical = height > width;
  return Math.round(Math.min(width * (vertical ? 0.085 : 0.064), height * 0.11, width * (vertical ? 8 : 6) / Math.max(text.length, 1)));
}

// Примерный размер вставки в долях кадра — только чтобы сравнить места между собой.
function insertSize(preset: string, text: string, maxWidth: number, width: number, height: number): [number, number] {
  if (preset === "vox-big-number") {
    const size = bigNumberSize(text, width, height, maxWidth);
    return [Math.min(size * (text.length * GLYPH + 0.65), maxWidth * width) / width, size * 1.5 / height];
  }
  const size = tornLabelSize(text, width, height);
  const line = text.length * size * 0.55 + size * 0.84;
  const lines = Math.max(1, Math.ceil(line / (maxWidth * width)));
  return [Math.min(line, maxWidth * width) / width, (lines * size + size * 0.48) / height];
}

function placeAt(zone: Exclude<Zone, "center">, preset: string, text: string, width: number, height: number): Spot {
  const base = ZONES[height > width ? "vertical" : "wide"][zone];
  const [w, h] = insertSize(preset, text, base.maxWidth, width, height);
  const top = base.anchor === "top" ? base.y : base.anchor === "bottom" ? base.y - h : base.y - h / 2;
  return { zone, ...base, rect: [base.x - w / 2, top, w, h] };
}

export type Zoom = { scale: number; originX: number; originY: number; spread: number }; // spread — сдвиг кадра в стороны, доля ширины
type FootageEdit = { presetId?: string; startMs: number; endMs: number; parameters?: Record<string, unknown> };

/** Увеличение кадра приёмами наезда в момент atMs — как в StudioFootage (vox-techniques.tsx): F01 и T04. */
export function footageZoom(edits: FootageEdit[], atMs: number): Zoom | null {
  let zoom: Zoom | null = null;
  for (const edit of edits) {
    if (atMs < edit.startMs || atMs >= edit.endMs) continue;
    const next = edit.presetId === "vox-f01" ? { scale: 1 + Number(edit.parameters?.zoom ?? 22) / 100, originX: 0.5, originY: 0.42, spread: 0 } :
      edit.presetId === "vox-t04" ? { scale: 1.18, originX: 0.5, originY: 0.5, spread: 0.025 } : null;
    if (next) zoom = zoom ? { ...next, scale: zoom.scale * next.scale, spread: zoom.spread + next.spread } : next;
  }
  return zoom;
}

/** Рамки лиц из кадра нарезки — в доли итогового кадра (видео растянуто «cover», плюс наезд). Лица за краем выпадают. */
export function coverBoxes(faces: FaceInfo, width: number, height: number, zoom: Zoom | null = null): Box[] {
  const [fw, fh] = faces.frame;
  const scale = Math.max(width / fw, height / fh);
  const offsetX = (fw * scale - width) / 2;
  const offsetY = (fh * scale - height) / 2;
  const result: Box[] = [];
  const z = zoom ?? { scale: 1, originX: 0.5, originY: 0.5, spread: 0 };
  for (const [x, y, w, h] of faces.boxes) {
    const x0 = z.originX + ((x * fw * scale - offsetX) / width - z.originX) * z.scale - z.spread;
    const x1 = z.originX + (((x + w) * fw * scale - offsetX) / width - z.originX) * z.scale + z.spread;
    const y0 = z.originY + ((y * fh * scale - offsetY) / height - z.originY) * z.scale;
    const y1 = z.originY + (((y + h) * fh * scale - offsetY) / height - z.originY) * z.scale;
    const left = Math.max(0, x0);
    const right = Math.min(1, x1);
    const topEdge = Math.max(0, y0);
    const bottom = Math.min(1, y1);
    const whole = (x1 - x0) * (y1 - y0);
    // Меньше трети лица в кадре — зрителю его не видно, закрывать нечего.
    if (right <= left || bottom <= topEdge || (right - left) * (bottom - topEdge) < whole / 3) continue;
    result.push([left, topEdge, right - left, bottom - topEdge]);
  }
  return result;
}

// Рамка лица у Vision — от лба до подбородка; берём с запасом на волосы, уши и шею.
function padded([x, y, w, h]: Box): Box {
  return [x - w * 0.2, y - h * 0.25, w * 1.4, h * 1.55];
}

function intersection(a: Box, b: Box): number {
  const w = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]);
  const h = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]);
  return w > 0 && h > 0 ? w * h : 0;
}

/** Какую долю вставки занимают лица с запасом (волосы, шея): 0 — лицо свободно. */
export function faceOverlap(spot: Spot, faces: FaceInfo, width: number, height: number, zoom: Zoom | null = null): number {
  const area = spot.rect[2] * spot.rect[3];
  return coverBoxes(faces, width, height, zoom).reduce((sum, box) => sum + intersection(spot.rect, padded(box)), 0) / area;
}

/** Какую долю полосы «глаза — рот» закрывает вставка (рамка Vision — от бровей до подбородка; глаза и рот — её
 *  середина, примерно от 25% до 85% высоты). Лоб и подбородок закрыть не так страшно, как глаза и рот. */
export function faceCoverage(spot: Spot, faces: FaceInfo, width: number, height: number, zoom: Zoom | null = null): number {
  const boxes = coverBoxes(faces, width, height, zoom).map(([x, y, w, h]): Box => [x, y + h * 0.25, w, h * 0.6]);
  const area = boxes.reduce((sum, box) => sum + box[2] * box[3], 0);
  return area ? boxes.reduce((sum, box) => sum + intersection(spot.rect, box), 0) / area : 0;
}

/** Место быстрой вставки: ручной выбор, «Авто» по лицу или прежнее место («center»), если лица нет. */
export function quickInsertSpot(preset: string, text: string, placement: Placement | undefined,
  faces: FaceInfo | undefined, width: number, height: number, zoom: Zoom | null = null): Spot | { zone: "center" } {
  if (placement && placement !== "auto") return placeAt(placement, preset, text, width, height);
  const boxes = faces ? coverBoxes(faces, width, height, zoom) : [];
  if (!faces || !boxes.length) return { zone: "center" };
  const centerX = boxes.reduce((sum, [x, , w]) => sum + x + w / 2, 0) / boxes.length;
  const vertical = height > width;
  const away: Exclude<Zone, "center">[] = centerX < 0.5 ? ["right", "left"] : ["left", "right"];
  const order: Exclude<Zone, "center">[] = vertical ? ["bottom", "top", ...away] :
    Math.abs(centerX - 0.5) > 0.05 ? [away[0], "bottom", "top", away[1]] : ["bottom", "top", ...away];
  // Свободное от лица (с запасом) место — первое по порядку. Если такого нет — то, что меньше закрывает глаза и рот,
  // а при равенстве — меньше лба, волос и шеи (замечание приёмщика 2026-12-08).
  let best: Spot | null = null;
  let bestScore: [number, number] = [Infinity, Infinity];
  for (const zone of order) {
    const spot = placeAt(zone, preset, text, width, height);
    const overlap = faceOverlap(spot, faces, width, height, zoom);
    if (overlap === 0) return spot;
    const covered = faceCoverage(spot, faces, width, height, zoom);
    if (covered < bestScore[0] - 1e-9 || (Math.abs(covered - bestScore[0]) <= 1e-9 && overlap < bestScore[1])) {
      best = spot;
      bestScore = [covered, overlap];
    }
  }
  return best!;
}
