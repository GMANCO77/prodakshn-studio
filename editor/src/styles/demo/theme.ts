import type { StyleTheme } from "../../shared/theme";

// Стиль demo (временный, из пробного монтажа 1.4): Стили/demo/STYLE.md
export const theme: StyleTheme = {
  style: "demo",
  fonts: [{ family: "Montserrat", file: "fonts/Montserrat.ttf", weight: "100 900" }],
  colors: {
    accent: "#FFC93C",
    text: "#FFFFFF",
    panel: "rgba(14, 15, 20, 0.74)",
    positive: "#3DDC84",
    record: "#FF3B30",
  },
  captions: {
    fontFamily: "Montserrat",
    fontWeight: 800,
    fontSize: 76,
    letterSpacing: "0.01em",
    color: "#FFFFFF",
    activeColor: "#FFC93C",
    accentColor: "#FFC93C",
    shadow: "0 4px 18px rgba(0,0,0,0.6), 0 2px 4px rgba(0,0,0,0.7)",
    gap: "0.42em",
    pop: [1, 1.1, 1.04],
    brightShadow: "0 0 18px rgba(255,255,255,0.95), 0 0 42px rgba(255,233,168,0.9)",
    darkColor: "#7A7F8A",
    holdAfterLast: 0.45,
  },
  layouts: {
    horizontal: { width: 1920, height: 1080, captionBottom: 118 },
  },
};
