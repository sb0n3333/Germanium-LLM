import type { Model, ModelTarget } from "./api";
import { matchesModelType } from "./modelNames";

export type ModelRoleKey =
  | "main"
  | "fast"
  | "vision"
  | "image"
  | "video"
  | "embedding"
  | "tts"
  | "stt"
  | "decision";

export type ModelRoleDef = {
  key: ModelRoleKey;
  types: string[];
  visionOnly?: boolean;
};

/// Roles are defaults, not hard locks: they only seed new chats and studios.
export const MODEL_ROLES: ModelRoleDef[] = [
  { key: "main", types: ["chat"] },
  { key: "fast", types: ["chat"] },
  { key: "vision", types: ["chat"], visionOnly: true },
  { key: "image", types: ["image"] },
  { key: "video", types: ["video"] },
  { key: "embedding", types: ["embedding"] },
  { key: "tts", types: ["tts"] },
  { key: "stt", types: ["stt"] },
  { key: "decision", types: ["decision", "chat"] },
];

export function roleModels(models: Model[], role: ModelRoleDef): Model[] {
  return models.filter(
    (m) =>
      m.enabled &&
      role.types.some((type) => matchesModelType(m, type)) &&
      (!role.visionOnly || m.vision),
  );
}

export function findRoleTarget(
  models: Model[],
  roles: Record<string, ModelTarget>,
  key: ModelRoleKey,
): ModelTarget | null {
  const saved = roles[key];
  if (saved?.providerId && saved.model) {
    const exists = models.some(
      (m) =>
        m.providerId === saved.providerId &&
        m.modelId === saved.model &&
        m.enabled,
    );
    if (exists) return saved;
  }
  const role = MODEL_ROLES.find((r) => r.key === key);
  const first = role ? roleModels(models, role)[0] : undefined;
  return first ? { providerId: first.providerId, model: first.modelId } : null;
}
