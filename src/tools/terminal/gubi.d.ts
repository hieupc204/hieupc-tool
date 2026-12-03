// Kiểu cho gubi.js (linh vật mèo GUBI)
export type GubiAction = 'nghi' | 'doc' | 'tim' | 'sua' | 'build' | 'test' | 'push' | 'chay' | 'xong' | 'cho' | 'loi' | 'ngu';

export const GUBI: {
  svg(action: GubiAction, opts?: { size?: number; anim?: boolean; standalone?: boolean }): string;
  /** icon key của bước → hành động GUBI */
  map: Record<string, GubiAction>;
  LABEL: Record<GubiAction, string>;
  DESC: Record<GubiAction, string>;
  css: string;
  list: GubiAction[];
  forStep(kind: string): string;
};
