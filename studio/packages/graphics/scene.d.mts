import type { ComponentType, ReactElement } from "react";

export type Look = {
  name: string;
  colors: Record<"accent" | "accent2" | "ink" | "paper" | "text", string>;
  captions: { words: number } & Record<string, string | number>;
} & Record<string, unknown>;
export type SketchData = { background: string; place?: string; half?: number; open?: string; elements: Array<Record<string, unknown> & { kind: string; at?: number; sound?: string }> };
type Size = { width: number; height: number };

export function createScene(h: unknown): {
  Sketch: (props: Size & { sketch: SketchData; look: Look; t: number; duration?: number; joined?: { before?: boolean; after?: boolean }; image?: (id: string) => string | null; sticker?: (name: string) => string | null; Image?: ComponentType<never> | string }) => ReactElement | null;
  Caption: (props: Size & { text: string; words?: Array<{ text: string; startMs: number; endMs: number }>; look: Look; t: number; ground?: string | null; half?: number; share?: number }) => ReactElement | null;
  Frame: (props: Size & { look: Look }) => ReactElement | null;
};
