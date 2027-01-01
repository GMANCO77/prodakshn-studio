import type { StyleTheme } from "../../shared/theme";

// Стиль vox: журнальный коллаж. Описание — Стили/vox/STYLE.md, приёмы — Стили/vox/приёмы.md.
// Субтитры спокойные: Oswald 500, регистр как в речи, без подсветки слова, мягкое проявление.
export const theme: StyleTheme = {
  style: "vox",
  fonts: [
    { family: "Oswald", file: "styles/vox/fonts/Oswald.ttf", weight: "200 700" },
    { family: "Playfair Display", file: "styles/vox/fonts/PlayfairDisplay.ttf", weight: "400 900" },
    {
      family: "Playfair Display",
      file: "styles/vox/fonts/PlayfairDisplay-Italic.ttf",
      weight: "400 900",
      style: "italic",
    },
    // «Газетная» антиква, машинопись, рукописный — для надписей, архива, заголовка из обрывков.
    { family: "Old Standard TT", file: "styles/vox/fonts/OldStandard-Regular.ttf", weight: "400" },
    { family: "Old Standard TT", file: "styles/vox/fonts/OldStandard-Bold.ttf", weight: "700" },
    { family: "Old Standard TT", file: "styles/vox/fonts/OldStandard-Italic.ttf", weight: "400", style: "italic" },
    { family: "PT Serif", file: "styles/vox/fonts/PTSerif-Bold.ttf", weight: "700" },
    { family: "PT Mono", file: "styles/vox/fonts/PTMono.ttf", weight: "400" },
    { family: "Caveat", file: "styles/vox/fonts/Caveat.ttf", weight: "400 700" },
  ],
  colors: {
    accent: "#F5C518", // один акцент на ролик; клиент может заменить
    text: "#F5F2EA",
    panel: "rgba(17, 17, 17, 0.6)",
    positive: "#3DDC84",
    paper: "#EFE6D2",
    ink: "#111111",
    darkGray: "#2B2B2B",
    lightGray: "#E4E4E4",
    // Бирки, полоски и круги берут accent: в ролике один акцентный цвет.
    // Красно-оранжевый #E8461E — вариант акцента для клиента (как бирки в образцах).
  },
  captions: {
    fontFamily: "Oswald",
    fontWeight: 500,
    fontSize: 60,
    letterSpacing: "0.01em",
    color: "#F5F2EA",
    activeColor: "#F5F2EA",
    accentColor: "#F5F2EA",
    shadow: "0 2px 10px rgba(0,0,0,0.55), 0 1px 2px rgba(0,0,0,0.6)",
    gap: "0.28em",
    pop: [1, 1, 1],
    brightShadow: "0 2px 10px rgba(0,0,0,0.55)",
    darkColor: "#F5F2EA",
    holdAfterLast: 0.4,
    enterShift: 0,
    onLight: { color: "#111111", shadow: "0 1px 0 rgba(255,255,255,0.35)" }, // на бумажных вставках — тёмные
    // на пёстрых фото (толпа, улица, страница) — плотная тень по контуру букв, без плашки
    onBusy: { shadow: "0 0 3px rgba(0,0,0,0.95), 0 0 8px rgba(0,0,0,0.85), 0 2px 18px rgba(0,0,0,0.7)" },
  },
  layouts: {
    vertical: { width: 1080, height: 1920, captionBottom: 546, captionFontSize: 60 }, // центр строки ≈70% высоты
    horizontal: { width: 1920, height: 1080, captionBottom: 130, captionFontSize: 54 }, // нижняя треть
  },
};

// Шрифты для графики (не субтитров).
export const VOX_FONTS = {
  serif: "Playfair Display", // заголовки, цифры жирным курсивом
  condensed: "Oswald", // бирки, полоски, узкий гротеск
  newspaper: "Old Standard TT", // газетная антиква, архивные подписи
  slab: "PT Serif", // жирная газетная антиква для заголовка из обрывков
  typewriter: "PT Mono", // даты, документы, машинопись
  hand: "Caveat", // подписи маркером от руки
} as const;
export type VoxFont = keyof typeof VOX_FONTS;
