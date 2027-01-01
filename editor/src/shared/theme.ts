// Оформление роликов в три слоя:
//   StyleTheme — тема стиля из библиотеки (editor/src/styles/<стиль>/theme.ts), общая для всех его клиентов;
//   Brand      — отличия клиента (editor/src/clients/<клиент>/brand.ts): только то, что стиль разрешает менять;
//   Theme      — итог для ролика: resolveTheme(стиль, отличия клиента). Его и используют ролики и общие блоки.

export type ThemeFont = {
  family: string;
  file: string; // путь внутри editor/public/, например "fonts/Montserrat.ttf"
  weight?: string; // "400" или диапазон для вариативного шрифта: "100 900"
  style?: string; // "italic" для курсивного файла
};

export type CaptionStyle = {
  fontFamily: string;
  fontWeight: number;
  fontSize: number; // px в координатах сцены
  letterSpacing: string;
  color: string; // обычные слова
  activeColor: string; // произносимое слово
  accentColor: string; // слова с kind: "accent"
  shadow: string;
  bottom: number; // px от низа сцены до низа строки (берётся из раскладки формата)
  gap: string; // расстояние между словами
  pop: [number, number, number]; // масштаб произносимого слова: старт, пик, итог
  brightShadow: string; // слова с kind: "bright"
  darkColor: string; // слова с kind: "dark"
  holdAfterLast: number; // сколько секунд держать группу после последнего слова
  enterShift?: number; // на сколько px группа поднимается при появлении (0 — только проявление); по умолчанию 14
  onLight?: { color: string; shadow: string }; onBusy?: { shadow: string }; // цвет и тень на светлом фоне (например, на бумажной вставке)
};

export type ThemeColors = {
  accent: string;
  text: string;
  panel: string;
  positive: string;
  [name: string]: string;
};

export type Orientation = "horizontal" | "vertical";

export type Layout = {
  width: number; // координаты, в которых свёрстана графика
  height: number;
  captionBottom: number;
  captionFontSize?: number; // свой размер субтитров для этого формата
};

export type StyleTheme = {
  style: string; // папка стиля латиницей
  fonts: ThemeFont[];
  colors: ThemeColors;
  captions: Omit<CaptionStyle, "bottom">;
  layouts: Partial<Record<Orientation, Layout>>; // под какие форматы стиль свёрстан
};

export type Brand = {
  client: string; // папка клиента латиницей
  orientation: Orientation;
  colors?: Record<string, string>; // например { accent: "#2D6BFF" }
  fonts?: ThemeFont[]; // фирменные шрифты клиента (editor/public/<клиент>/fonts/)
  captions?: Partial<Omit<CaptionStyle, "bottom">>;
  logo?: string; // путь внутри editor/public/
};

export type Theme = {
  style: string;
  client: string;
  orientation: Orientation;
  stage: { width: number; height: number };
  fonts: ThemeFont[];
  colors: ThemeColors;
  captions: CaptionStyle;
  logo?: string;
};

export const resolveTheme = (style: StyleTheme, brand: Brand): Theme => {
  const layout = style.layouts[brand.orientation];
  if (!layout) {
    throw new Error(
      `Стиль «${style.style}» не свёрстан под формат ${brand.orientation}: добавьте раскладку в его theme.ts`,
    );
  }
  const colors: ThemeColors = { ...style.colors, ...(brand.colors ?? {}) };
  const captions: CaptionStyle = {
    ...style.captions,
    ...(layout.captionFontSize ? { fontSize: layout.captionFontSize } : {}),
    ...(brand.captions ?? {}),
    bottom: layout.captionBottom,
  };

  // Если клиент поменял акцент, а в стиле подсветка слов была акцентным цветом, подсветка тоже меняется.
  const newAccent = brand.colors?.accent;
  if (newAccent) {
    if (style.captions.activeColor === style.colors.accent && !brand.captions?.activeColor) {
      captions.activeColor = newAccent;
    }
    if (style.captions.accentColor === style.colors.accent && !brand.captions?.accentColor) {
      captions.accentColor = newAccent;
    }
  }

  return {
    style: style.style,
    client: brand.client,
    orientation: brand.orientation,
    stage: { width: layout.width, height: layout.height },
    fonts: [...style.fonts, ...(brand.fonts ?? [])],
    colors,
    captions,
    logo: brand.logo,
  };
};
