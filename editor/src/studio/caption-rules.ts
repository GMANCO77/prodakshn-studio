// Правила субтитров стиля VOX в студии (Стили/vox/STYLE.md, «Субтитры»). Без React — проверяется тестами studio.

export type CaptionInsert = { presetId?: string; text?: string; parameters?: Record<string, unknown>; startMs: number; endMs: number };

// Приёмы на светлой бумаге или карте: белые субтитры на них не читаются, нужны тёмные.
// V01 в 16:9 — фото человека заходит в полосу субтитров, поэтому тёмные только в 9:16.
export const PAPER_TECHNIQUES = new Set(["vox-v01", "vox-v03", "vox-v04", "vox-v05", "vox-v06", "vox-v08", "vox-v09",
  "vox-v10", "vox-v13", "vox-v16", "vox-v17"]);

// 9:16 — центр строки на ~71,5% высоты (полоса, которую оставляют свободной шаблоны), ~60 px при ширине 1080;
// 16:9 — центр на ~85% высоты, ~54 px при ширине 1920.
export function voxCaptionLayout(width: number, height: number) {
  const vertical = height > width;
  return { centerY: height * (vertical ? 0.715 : 0.85), fontSize: width * (vertical ? 60 / 1080 : 54 / 1920) };
}

const words = (text: string) => text.toLowerCase().replace(/ё/g, "е").match(/[\p{L}\p{N}]+/gu) ?? [];

// Как показать субтитр в момент atMs: скрыть (та же фраза крупной надписью), тёмным (бумага) или обычным.
export function captionMode(caption: string, atMs: number, inserts: CaptionInsert[], vertical = false): "hidden" | "dark" | "light" {
  const active = inserts.filter(item => item.startMs <= atMs && atMs < item.endMs);
  if (active.some(item => item.presetId === "vox-v07")) return "hidden";
  const spoken = words(caption);
  for (const item of active) {
    if (item.presetId !== "vox-v10" || !spoken.length) continue;
    const title = new Set(words(String(item.parameters?.text ?? item.text ?? "")));
    if (spoken.filter(word => title.has(word)).length * 2 >= spoken.length) return "hidden";
  }
  const paper = (id?: string) => !!id && PAPER_TECHNIQUES.has(id) && (vertical || id !== "vox-v01");
  return active.some(item => paper(item.presetId)) ? "dark" : "light";
}

// Титр повторяет то, что уже крупно написано на экране: показывать дважды не нужно.
export function repeatsOnScreen(caption: string, shown: string[]) {
  const spoken = words(caption);
  const title = new Set(shown.flatMap(words));
  return spoken.length > 0 && spoken.filter(word => title.has(word)).length * 2 >= spoken.length;
}

// Значения столбиков в долях от наибольшего; пустой список, нули и отрицательные числа не ломают график.
export function barShares(values: unknown[]) {
  const numbers = values.map(value => typeof value === "number" && Number.isFinite(value) ? Math.max(0, value) : 0);
  const max = Math.max(0, ...numbers);
  return { shares: numbers.map(value => max > 0 ? value / max : 0), accentIndex: max > 0 ? numbers.indexOf(max) : -1 };
}
