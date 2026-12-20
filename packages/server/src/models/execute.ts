import { submit, resultFor, waitAudio } from "./comfy.js";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { modelConnectionFingerprint } from "@infinite-canvas/shared/channels";
import { ModelExecutionError, type LocalModelRequest, type ModelAsset } from "@infinite-canvas/shared/model-http";
import type { ModelCallUpstream } from "@infinite-canvas/shared/model-calls";
import type { FsStorage } from "../storage/fs-storage.js";
import { findChannelGroup } from "./channels.js";

export type RemoteVideo = { upstreamId: string; channelFingerprint: string; call: LocalModelRequest["call"] };
type TaskOptions = { taskId?: string; clientId?: string; remote?: RemoteVideo; onUpstream?: (entry: ModelCallUpstream) => void };

export async function executeModel(storage: FsStorage, request: LocalModelRequest, signal: AbortSignal, onText: (text: string) => void, { taskId, clientId, remote, onUpstream }: TaskOptions = {}): Promise<ModelAsset | ModelAsset[] | string | RemoteVideo | { pending: true }> {
    if (remote && (!taskId || !remote.channelFingerprint)) throw new ModelExecutionError("MODEL_LOCAL_VIDEO_CONNECTION_UNVERIFIED");
    const { channel, group } = await findChannelGroup(storage, request.call.groupId);
    if (remote && remote.channelFingerprint !== await modelConnectionFingerprint(taskId!, channel, group)) throw new ModelExecutionError("MODEL_VIDEO_CONNECTION_CHANGED");
    const model = group.models.find((item) => item.name === request.call.model);
    if (!model || !group.apiKey || !channel.baseUrl) throw new ModelExecutionError("MODEL_CONFIG_MISSING");
    const capability = request.action === "video-query" ? "video" : request.action;
    if (model.capability !== capability || request.action !== "video-query" && model.scriptId !== request.call.scriptId) throw new ModelExecutionError("MODEL_CONFIG_MISSING");
    const saveMedia = async (sources: Blob[], collection: ModelAsset["collection"], prefix: string): Promise<ModelAsset[]> => {
        signal.throwIfAborted();
        const files = sources.map(() => ({ collection, key: `${prefix}:${randomUUID()}` }));
        const results = await Promise.allSettled(sources.map(async (source, index) => {
            const blob = source;
            if (!blob.size || blob.type.includes("json") || blob.type.startsWith("text/")) throw new ModelExecutionError("MODEL_RESULT_MISSING");
            const bytes = Buffer.from(await blob.arrayBuffer());
            signal.throwIfAborted();
            const file = files[index];
            await storage.saveAsset(collection, file.key, Readable.from(bytes), blob.type, "models");
            return { ...file, mimeType: blob.type };
        }));
        signal.throwIfAborted();
        return results.map((item) => {
            if (item.status === "rejected") throw item.reason;
            return item.value;
        });
    };
    if (request.action === "video-query") {
        if (!remote) throw new ModelExecutionError("MODEL_TASK_MISSING");
        const blob = await resultFor(remote.upstreamId, signal);
        if (!blob) return { pending: true };
        return (await saveMedia([blob], "media", "video"))[0];
    }
    if (request.action === "video" && !taskId) throw new ModelExecutionError("MODEL_TASK_CONFLICT");
    const upstreamId = await submit(request, async source => {
        if (!("collection" in source)) throw new ModelExecutionError("MODEL_REFERENCE_MISSING", "请先导入本地素材。");
        const asset = await storage.openAsset(source.collection, source.key);
        if (!asset) throw new ModelExecutionError("MODEL_REFERENCE_MISSING");
        try { return new Blob([await asset.handle.readFile({ signal })], { type: asset.mime }); }
        finally { await asset.handle.close(); }
    }, signal, clientId);
    if (request.action === "video") {
        return { upstreamId, channelFingerprint: await modelConnectionFingerprint(taskId!, channel, group), call: request.call };
    }
    return (await saveMedia([await waitAudio(upstreamId, signal)], "media", "audio"))[0];
}
