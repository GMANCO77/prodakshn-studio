import type { Look } from "../graphics/scene.mjs";

export const fonts: Record<string, { family: string; files: { file: string; weight: string; style?: string; unicodeRange?: string }[] }>;
export function lookOf(revision: { look?: Look; styleId?: string }): Look;
export function contrast(a: string, b: string): number;
export function ownFamily(file: string): string;
export function usesOwnFont(look?: Look): boolean;
