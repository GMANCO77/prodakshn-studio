import { loadFont } from "@remotion/fonts";
import { staticFile } from "remotion";
import type { ThemeFont } from "./theme";

const loaded = new Set<string>();

// Подключает шрифты итоговой темы ролика (шрифты стиля + фирменные шрифты клиента).
// Вызывать один раз на уровне модуля ролика.
export const loadThemeFonts = (theme: { fonts: ThemeFont[] }) => {
  for (const font of theme.fonts) {
    const key = `${font.family}|${font.file}|${font.weight ?? ""}|${font.style ?? ""}`;
    if (loaded.has(key)) {
      continue;
    }
    loaded.add(key);
    loadFont({ family: font.family, url: staticFile(font.file), weight: font.weight, style: font.style });
  }
};
