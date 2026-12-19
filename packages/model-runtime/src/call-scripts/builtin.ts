import type { CallScript } from "@infinite-canvas/shared/models";

export const builtinCallScripts: CallScript[] = (["video", "audio"] as const).map(capability => ({
    id: "comfy-" + capability,
    name: capability === "video" ? "本机 H3" : "本机 Qwen3 TTS",
    capability,
    description: "由本地画布服务调用 ComfyUI，执行逻辑位于 packages/server/src/models/comfy.ts",
    source: 'async function main() { throw new Error("请使用本地画布服务"); }',
}));