import { randomUUID } from "node:crypto";
import { WebSocket } from "ws";
import type { ModelTask } from "@infinite-canvas/shared/model-http";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { ModelExecutionError, type LocalModelRequest, type ModelSource } from "@infinite-canvas/shared/model-http";
import template from "./h3.json" with { type: "json" };

type Graph = Record<string, { class_type: string; inputs: Record<string, unknown> }>;
const base = "http://127.0.0.1:8188";
const extensions: Record<string, string> = {
    "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/bmp": "bmp",
    "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/wav": "wav", "audio/x-wav": "wav",
    "audio/flac": "flac", "audio/x-flac": "flac", "audio/ogg": "ogg", "audio/aac": "aac",
    "audio/mp4": "m4a", "audio/x-m4a": "m4a", "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov",
};

function fail(message: string): never {
    throw new ModelExecutionError("MODEL_TASK_FAILED", message);
}

async function api(path: string, signal: AbortSignal, body?: FormData | string) {
    const response = await fetch(base + path, {
        method: body ? "POST" : "GET", signal, body, redirect: "error",
        headers: typeof body === "string" ? { "Content-Type": "application/json" } : {},
    }).catch(() => {
        signal.throwIfAborted();
        throw new ModelExecutionError("MODEL_NETWORK", "无法连接本机 ComfyUI，请检查 8188 端口。");
    });
    if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        const errors = Object.values(data.node_errors ?? {}).flatMap((node: any) =>
            node.errors.map((e: any) => e.details || e.message));
        fail(errors.join("\n") || data.error?.message || "ComfyUI HTTP " + response.status);
    }
    return response;
}

export async function graphFor(request: LocalModelRequest, upload: (source: ModelSource) => Promise<string>): Promise<Graph> {
    const { images = [], videos = [], audios = [], options = {}, call, prompt = "" } = request;
    const seed = Math.floor(Math.random() * Number.MAX_SAFE_INTEGER);
    if (request.action === "audio") {
        const clone = call.model.includes("Clone");
        const instructions = String(options.instructions ?? "").trim();
        if (clone && !instructions) fail("请在音频设置中填写参考音频原文。");
        if (clone && audios.length !== 1) fail("声音克隆需要连接一段参考音频。");
        if (!clone && !instructions) fail("请在音频设置里填写声音描述。");
        const model = "Qwen3-TTS-12Hz-1.7B-" + (clone ? "Base" : "VoiceDesign");
        const root = process.env.COMFY_HOME;
        if (!root) fail("请通过启动脚本设置 COMFY_HOME。");
        if (!existsSync(join(root, "models", "TTS", model, "speech_tokenizer"))) fail("请检查本机 TTS 模型目录和 COMFY_HOME 设置。");
        const g: Graph = {
            1: { class_type: "Qwen3Loader", inputs: {
                repo_id: "Qwen/" + model, source: "HuggingFace", precision: "bf16", attention: "auto",
                local_model_path: join(root, "models", "TTS", model),
            } },
            2: { class_type: clone ? "Qwen3VoiceClone" : "Qwen3VoiceDesign", inputs: {
                model: ["1", 0], text: prompt, language: "Chinese", seed,
                ...clone ? { ref_audio: ["4", 0], ref_text: instructions, max_new_tokens: 2048, ref_audio_max_seconds: 10 }
                    : { instruct: instructions },
            } },
            3: { class_type: "SaveAudio", inputs: { audio: ["2", 0], filename_prefix: "audio/HanInCanvas" } },
        };
        if (clone) g[4] = { class_type: "LoadAudio", inputs: { audio: await upload(audios[0]) } };
        return g;
    }
    const fl = call.model.includes("FL2VA");
    if (fl && (images.length !== 2 || videos.length || audios.length)) fail("首尾帧需要依次连接两张图片。");
    if (!fl && (!images.length && !videos.length && !audios.length)) fail("请连接参考图片、视频或音频。");
    if (images.length > 9 || videos.length > 3 || audios.length > 3) fail("H3 最多接收 9 张图、3 段视频和 3 段音频。");
    const g: Graph = structuredClone(template);
    const input = g[136].inputs;
    g[129].inputs.noise_seed = seed;
    const frames = Math.max(5, Math.round(Number(options.seconds || (fl ? 5 : 7)) * 24));
    input.length = 5 + Math.ceil((frames - 5) / 17) * 17;
    input.prompt = prompt;
    if (options.generateAudio === false) delete g[152].inputs.audio;
    if (fl) {
        g[127].inputs.unet_name = "minimax_h3_fl2va_pruned_fp8_scaled.safetensors";
        g[145].inputs.lora_name = "pika_h3_flex_fl2va_v1_bf16.safetensors";
        g[136].class_type = "MiniMaxH3ImageToVideo";
        delete input.audio_vae;
        delete input.ref_image_size;
        g[149] = { class_type: "GetImageSize", inputs: { image: ["image0", 0] } };
        for (const [index, key] of ["width", "height"].entries()) {
            g[key] = { class_type: "ComfyMathExpression", inputs: { expression: "round(a/32)*32", "values.a": ["149", index] } };
            input[key] = [key, 1];
        }
    } else {
        const [w, h] = String(options.size || "1280x720").split("x").map(Number);
        input.width = Math.round(w / 32) * 32;
        input.height = Math.round(h / 32) * 32;
    }
    for (const [kind, list] of Object.entries({ image: images, audio: audios, video: videos })) {
        for (const [index, source] of list.entries()) {
            const id = kind + index;
            const file = await upload(source);
            g[id] = kind === "video" ? { class_type: "VHS_LoadVideo", inputs: {
                video: file, force_rate: 24, custom_width: 0, custom_height: 0, frame_load_cap: 0, skip_first_frames: 0, select_every_nth: 1,
            } } : { class_type: kind === "image" ? "LoadImage" : "LoadAudio", inputs: { [kind]: file } };
            const key = fl ? ["first_frame", "last_frame"][index] : "ref_" + kind + "s.ref_" + kind + "_" + index;
            input[key] = [id, 0];
        }
    }
    return g;
}

const stages: Record<string, string> = {
    "1": "加载声音模型", "2": "合成语音", "3": "保存音频", "4": "读取参考音频",
    "127": "加载视频模型", "136": "准备参考素材", "125": "采样", "121": "解码音频",
    "122": "解码画面", "152": "合成视频", "92": "保存视频",
};

// 每次提交使用独立的 ComfyUI 客户端，进度断开不影响历史查询和结果保存。
export function watchComfy(clientId: string, onChange: (progress: NonNullable<ModelTask["progress"]>) => void) {
    const socket = new WebSocket(base.replace("http:", "ws:") + "/ws?clientId=" + clientId);
    socket.on("error", () => {});
    socket.on("close", () => onChange({ stage: "等待任务结果" }));
    socket.on("message", (raw, binary) => {
        if (binary) return;
        try {
            const { type, data } = JSON.parse(raw.toString());
            if (data?.prompt_id !== clientId) return;
            if (type === "execution_start") onChange({ stage: "开始执行" });
            if (type === "execution_success") onChange({ stage: "读取成品" });
            if (type === "executing" && data.node != null) onChange({ stage: stages[data.node] ?? "执行工作流" });
            if (type === "progress" && Number.isFinite(data.value) && Number.isFinite(data.max) && data.max > 0) {
                onChange({ stage: stages[data.node] ?? "当前步骤", value: data.value, max: data.max });
            }
        } catch { /* 忽略不支持的扩展消息 */ }
    });
    return () => {
        socket.removeAllListeners("close");
        socket.removeAllListeners("message");
        socket.terminate();
    };
}

export async function submit(request: LocalModelRequest, read: (source: ModelSource) => Promise<Blob>, signal: AbortSignal, clientId?: string) {
    const prompt = await graphFor(request, async source => {
        const blob = await read(source);
        const ext = extensions[blob.type.split(";")[0]];
        if (!ext) fail("不支持的参考素材格式 " + blob.type);
        const form = new FormData();
        form.append("image", blob, "han-" + randomUUID() + "." + ext);
        const file = await (await api("/upload/image", signal, form)).json();
        return file.name;
    });
    const result = await (await api("/prompt", signal, JSON.stringify({ prompt, client_id: clientId, prompt_id: clientId }))).json();
    if (!result.prompt_id) fail("ComfyUI 未返回任务编号");
    return String(result.prompt_id);
}

export async function resultFor(id: string, signal: AbortSignal): Promise<Blob | undefined> {
    const history = await (await api("/history/" + encodeURIComponent(id), signal)).json();
    let entry = history[id];
    if (!entry) {
        const queue = await (await api("/queue", signal)).json();
        if ([...queue.queue_pending, ...queue.queue_running].some(row => row[1] === id)) return;
        const check = await (await api("/history/" + encodeURIComponent(id), signal)).json();
        entry = check[id];
        if (!entry) fail("ComfyUI 队列和历史中未找到任务 " + id);
    }
    if (entry.status.status_str === "error") {
        const error = entry.status.messages.find(([type]: string[]) => type === "execution_error");
        fail(error?.[1]?.exception_message || "ComfyUI 已中断任务");
    }
    const file = entry.outputs["92"]?.images?.[0] ?? entry.outputs["3"]?.audio?.[0];
    if (!file) fail("ComfyUI 未返回视频或音频");
    const { filename, subfolder, type } = file;
    return (await api("/view?" + new URLSearchParams({ filename, subfolder, type }), signal)).blob();
}

export async function waitAudio(id: string, signal: AbortSignal) {
    for (;;) {
        const blob = await resultFor(id, signal);
        if (blob) return blob;
        await delay(2500, undefined, { signal });
    }
}
