// Model cho từng Agent chạy song song (mục 9 tài liệu Agent song song). Dùng cả server lẫn giao diện.

export type ModelId = 'opus' | 'sonnet' | 'haiku' | 'fable';
/** 'auto' = tự chọn theo cỡ task, chỉ có lúc giao task */
export type ModelChoice = ModelId | 'auto';

export interface ModelInfo {
  id: ModelId;
  label: string;
  /** Giá trị truyền cho `claude --model` */
  cli: string;
  note: string;
}

export const MODELS: ModelInfo[] = [
  { id: 'opus', label: 'Opus 5.5', cli: 'opus', note: 'Mạnh nhất, cho task khó, nhiều file' },
  { id: 'sonnet', label: 'Sonnet 5.5', cli: 'sonnet', note: 'Cân bằng tốc độ và chất lượng' },
  { id: 'haiku', label: 'Haiku 5.5', cli: 'haiku', note: 'Nhanh, rẻ, cho task nhỏ' },
  { id: 'fable', label: 'Fable 5.2', cli: 'claude-fable-5-2', note: 'Model Fable 5.2' },
];

export const isModelId = (v: unknown): v is ModelId => MODELS.some((m) => m.id === v);

export const modelInfo = (id: ModelId): ModelInfo => MODELS.find((m) => m.id === id) ?? MODELS[1];

/** Tự chọn theo độ khó: S → Haiku, M → Sonnet, L → Opus; không rõ cỡ thì Sonnet */
export function resolveModel(choice: ModelChoice, size: 'S' | 'M' | 'L' | null | undefined): ModelId {
  if (choice !== 'auto') return choice;
  return size === 'S' ? 'haiku' : size === 'L' ? 'opus' : 'sonnet';
}
