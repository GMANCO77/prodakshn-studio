// Данные карт (Natural Earth, общественное достояние) и поиск по ним. Сборка данных — tools/make_map_data.py.
// Границы — как в Natural Earth по умолчанию; как показывать спорные территории, согласовать с клиентом.
import cities from "./data/cities.json";
import lakes from "./data/lakes.json";
import regions from "./data/regions.json";
import rivers from "./data/rivers.json";
import world from "./data/world.json";
import type { LonLat } from "./projection";

export * from "./projection";

export type Shape = LonLat[][][];
export type Country = { id: string; name: string; ru: string; continent: string; shape: Shape };
export type Region = { id: string; country: string; name: string; ru: string; shape: Shape };
export type City = { name: string; ru: string; country: string; lon: number; lat: number; pop: number; capital: boolean; rank: number };
export type Lake = { name: string; ru: string; shape: Shape };
export type River = { name: string; ru: string; rank: number; lines: LonLat[][] };

export const COUNTRIES = world as unknown as Country[];
export const REGIONS = regions as unknown as Region[];
export const CITIES = cities as unknown as City[];
export const LAKES = lakes as unknown as Lake[];
export const RIVERS = rivers as unknown as River[];

const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/ё/g, "е").trim();

/** Страна по коду (RUS, KAZ…) или названию (рус./англ.). */
export const country = (q: string): Country => {
  const n = norm(q);
  const c = COUNTRIES.find((x) => x.id === q.toUpperCase() || norm(x.ru) === n || norm(x.name) === n);
  if (!c) throw new Error(`Нет страны «${q}» в данных карт`);
  return c;
};

/** Регион (России и стран бывшего СССР) по коду ISO (RU-MOW) или названию: «Свердловская область», «Sverdlovsk». */
export const region = (q: string): Region => {
  const n = norm(q);
  const r = REGIONS.find((x) => x.id === q.toUpperCase() || norm(x.ru) === n || norm(x.name) === n)
    ?? REGIONS.find((x) => norm(x.ru).startsWith(n) || norm(x.name).startsWith(n));
  if (!r) throw new Error(`Нет региона «${q}» в данных карт`);
  return r;
};

/** Город по названию (рус./англ.); при совпадении берётся самый крупный. */
export const city = (q: string, countryId?: string): City => {
  const n = norm(q);
  const c = CITIES.find((x) => (norm(x.ru) === n || norm(x.name) === n) && (!countryId || x.country === countryId));
  if (!c) throw new Error(`Нет города «${q}» в данных карт (есть только крупные; можно задать координаты вручную)`);
  return c;
};

export const cityLonLat = (q: string, countryId?: string): LonLat => {
  const c = city(q, countryId);
  return [c.lon, c.lat];
};

/** Рамка [[запад, юг], [восток, север]] вокруг формы, с запасом margin градусов.
 *  Долготы считаются вокруг «середины» формы, поэтому Россия (через 180°) даёт [[19, 41], [191, 82]], а не весь мир. */
export const shapeBounds = (shape: Shape, margin = 1): [LonLat, LonLat] => {
  let sx = 0;
  let sy = 0;
  for (const poly of shape) for (const [lon] of poly[0]) {
    sx += Math.cos((lon * Math.PI) / 180);
    sy += Math.sin((lon * Math.PI) / 180);
  }
  const mid = (Math.atan2(sy, sx) * 180) / Math.PI;
  let w = Infinity;
  let e = -Infinity;
  let s = Infinity;
  let n = -Infinity;
  for (const poly of shape) for (const [lon, lat] of poly[0]) {
    const l = mid + ((((lon - mid + 540) % 360) + 360) % 360) - 180;
    w = Math.min(w, l);
    e = Math.max(e, l);
    s = Math.min(s, lat);
    n = Math.max(n, lat);
  }
  return [[w - margin, Math.max(-89, s - margin)], [e + margin, Math.min(89, n + margin)]];
};
