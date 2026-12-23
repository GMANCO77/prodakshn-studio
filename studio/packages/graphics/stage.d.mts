import type { SketchData } from "./scene.mjs";
type Faces = { boxes?: number[][] } | undefined;
export function besideOf(sketch: SketchData | null | undefined): boolean;
export function panelBox(vertical: boolean): { x: number; y: number; w: number; h: number };
export function panelShare(t: number, duration: number, motion: string, joined?: { before?: boolean; after?: boolean }): number;
export function footageShift(faces: Faces, vertical: boolean): { x: number; y: number };
export function cameraScale(joints: number[], now: number): number;
export function clearOfFace(sketch: SketchData, faces: Faces, vertical: boolean, bandTop: number): SketchData;
