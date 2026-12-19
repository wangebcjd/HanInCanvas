import type { ModelChannel } from "@infinite-canvas/shared/channels";
import type { FsStorage } from "../storage/fs-storage.js";

const channel: ModelChannel = {
    id: "local", name: "ComfyUI 本机", baseUrl: "http://127.0.0.1:8188",
    groups: [{
        id: "comfy", name: "本地工作流", apiKey: "local",
        models: [
            { name: "H3 REF2VA 参考生成", capability: "video", scriptId: "comfy-video" },
            { name: "H3 FL2VA 首尾帧", capability: "video", scriptId: "comfy-video" },
            { name: "Qwen3 VoiceDesign 声音设计", capability: "audio", scriptId: "comfy-audio" },
            { name: "Qwen3 Clone 声音克隆", capability: "audio", scriptId: "comfy-audio" },
        ],
    }],
};
const group = channel.groups[0];
export const localChannels = [{ ...channel, groups: [{ ...group, apiKey: "", hasApiKey: true }] }];
export async function findChannelGroup(_storage: FsStorage, groupId: string) {
    if (groupId === group.id) return { channel, group };
    throw new Error("MODEL_CONFIG_MISSING");
}