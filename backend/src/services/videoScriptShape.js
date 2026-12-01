export function validVideoScript(draft, duration, sourceIds) {
  const only = (value, keys) => value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).every((key) => keys.includes(key));
  const text = (value, max) => typeof value === "string" && !!value.trim() && value.length <= max;
  if (!only(draft, ["title", "prompt", "scenes"]) || !text(draft.title, 200) ||
      !text(draft.prompt, 2000) || !Array.isArray(draft.scenes) ||
      !draft.scenes.length || draft.scenes.length > 8) return false;
  let seconds = 0;
  for (const scene of draft.scenes) {
    if (!only(scene, ["seconds", "visual", "narration", "sourceIds"]) ||
        !Number.isInteger(scene.seconds) || scene.seconds < 1 ||
        !text(scene.visual, 800) || typeof scene.narration !== "string" || scene.narration.length > 500 ||
        !Array.isArray(scene.sourceIds) || !scene.sourceIds.length ||
        new Set(scene.sourceIds).size !== scene.sourceIds.length ||
        !scene.sourceIds.every((id) => sourceIds.includes(id))) return false;
    seconds += scene.seconds;
  }
  return seconds === duration;
}
