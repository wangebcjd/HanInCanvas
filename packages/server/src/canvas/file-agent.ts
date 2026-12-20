import { watch } from "node:fs";
import { mkdir, readFile, readdir, rename, writeFile, lstat } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import type { CanvasSession } from "./session.js";
import { localChannels } from "../models/channels.js";
import type { FsStorage } from "../storage/fs-storage.js";
import { importMedia, importRequest } from "./file-import.js";

const id = z.string().trim().min(1);
const shot = z.object({
    title: id.optional(), prompt: id, model: id, audioInstructions: id.optional(),
    referenceNodeIds: z.array(id).default([]), seconds: z.string().regex(/^[1-9]\d*(?:\.\d+)?$/).optional(),
    size: id.optional(), vquality: id.optional(), generateAudio: z.enum(["true", "false"]).optional(),
    videoMode: z.enum(["reference", "frames"]).optional(),
    x: z.number().optional(), y: z.number().optional(),
}).strict();
const request = z.discriminatedUnion("action", [
    importRequest,
    z.object({ action: z.literal("add"), projectId: id, nodeType: z.enum(["text", "image", "audio", "video"]),
        title: id.optional(), text: z.string().optional(), x: z.number().optional(), y: z.number().optional() }).strict(),
    z.object({ action: z.literal("delete"), projectId: id, confirm: z.literal(true), nodeIds: z.array(id).min(1) }).strict(),
    z.object({ action: z.literal("rebuild"), projectId: id, confirm: z.literal(true), nodeId: id }).strict(),
    z.object({ action: z.literal("state"), offset: z.number().int().nonnegative().optional(), projectId: id.optional() }).strict(),
    z.object({ action: z.literal("models"), projectId: id.optional() }).strict(),
    z.object({ action: z.literal("status"), projectId: id, nodeIds: z.array(id).optional() }).strict(),
    z.object({ action: z.literal("nodes"), projectId: id, ids: z.array(id).min(1) }).strict(),
    z.object({ action: z.literal("draft"), projectId: id, items: z.array(shot).min(1) }).strict(),
    z.object({ action: z.literal("generate"), projectId: id, confirm: z.literal(true), items: z.array(shot).min(1) }).strict(),
    z.object({ action: z.literal("run"), projectId: id, confirm: z.literal(true), nodeIds: z.array(id).min(1) }).strict(),
]);

type NodeInfo = { id: string; type: string; metadata: { status?: string; storageKey?: string; model?: string; errorDetails?: string; hasPendingTask?: boolean } };
type Progress = { nodeId: string; status: string; result?: NodeInfo; mediaUrl?: string };
type Target = ReturnType<CanvasSession["fileTarget"]>;

type ExecutionContext = {
    root: string;
    storage: FsStorage;
    target: Target;
    session: CanvasSession;
    url: string;
    signal: AbortSignal;
    steps: Progress[];
    report: () => Promise<void>;
};

async function execute(job: Exclude<z.infer<typeof request>, { action: "models" }>, context: ExecutionContext) {
    const { target, session, url, signal, steps, report } = context;
    const { clientId, projectId } = target;
    async function call<T>(name: string, input: object = {}) {
        signal.throwIfAborted();
        const current = session.fileTarget();
        if (current.clientId !== clientId || current.projectId !== projectId) throw new Error("目标画布已切换");
        return await session.callTool(name, input, clientId, projectId, signal) as T;
    }
    const nodes = async (ids: string[]) => {
        const data = await call<{ nodes: NodeInfo[]; missingIds: string[] }>("canvas_get_nodes", { ids });
        if (data.missingIds.length) throw new Error("找不到节点 " + data.missingIds.join(", "));
        return data.nodes;
    };
    if (job.action === "add") {
        const { nodeType, title, text, x, y } = job;
        if (text !== undefined && nodeType !== "text") throw new Error("只有文本节点可填写 text");
        const result = await call<{ createdNodeIds: string[] }>("canvas_apply_ops", {
            ops: [{ type: "add_node", nodeType, title, x, y, metadata: nodeType === "text" ? { content: text ?? "", status: "success" } : { status: "idle" } }],
        });
        return { nodeId: result.createdNodeIds[0] };
    }
    if (job.action === "delete") {
        if (new Set(job.nodeIds).size !== job.nodeIds.length) throw new Error("节点 ID 重复");
        await nodes(job.nodeIds);
        return call("canvas_apply_ops", { ops: [{ type: "delete_node", ids: job.nodeIds, requireInactive: true }] });
    }
    if (job.action === "rebuild") {
        const [old] = await nodes([job.nodeId]);
        const nodeId = old.type + "-" + randomUUID();
        const result = await call<{ createdNodeIds?: string[] }>("canvas_apply_ops", {
            ops: [{ type: "rebuild_failed", id: old.id, newId: nodeId }],
        });
        if (!result.createdNodeIds?.includes(nodeId)) throw new Error("未确认重建，请核对画布");
        return { oldNodeId: old.id, nodeId, status: "draft", previousError: old.metadata.errorDetails };
    }
    if (job.action === "import") {
        const files = await importMedia(job, context.root, context.storage, call, signal);
        steps.push(...files);
        return { files, nodeIds: files.map(file => file.nodeId) };
    }
    if (job.action === "state") return call("canvas_get_state", { offset: job.offset });
    if (job.action === "nodes") return nodes(job.ids);
    if (job.action === "status") return call("generation_get_status", { scope: "canvas", nodeIds: job.nodeIds });
    const catalog = await call<{ models: { id: string; capability: string }[] }>("canvas_list_models");
    function modeOf(model?: string) {
        const mode = catalog.models.find(m => m.id === model)?.capability;
        if (mode !== "audio" && mode !== "video") throw new Error("请使用 models 返回的完整音视频模型 ID");
        return mode;
    }
    async function run(nodeId: string) {
        const [node] = await nodes([nodeId]);
        if (node.metadata.status !== "idle" || node.metadata.storageKey || node.type !== modeOf(node.metadata.model)) {
            throw new Error(node.metadata.status === "error" && !node.metadata.hasPendingTask
                ? "失败节点请先用 rebuild 原位重建草稿 " + nodeId
                : "只能启动尚未生成的本地音视频草稿 " + nodeId);
        }
        const step: Progress = { nodeId, status: "submitting" };
        steps.push(step);
        await report();
        const res = await call<{ submittedNodeIds?: string[] }>("canvas_apply_ops", {
            ops: [{ type: "run_generation", nodeId, mode: node.type }],
        });
        if (!res.submittedNodeIds?.includes(nodeId)) throw new Error("未确认任务提交，请检查画布");
        step.status = "submitted";
        await report();
        for (;;) {
            await delay(2500, undefined, { signal });
            const [result] = await nodes([nodeId]);
            if (result.metadata.status === "loading") continue;
            step.result = result;
            step.status = result.metadata.status ?? "unknown";
            if (step.status !== "success") throw new Error((result.metadata.errorDetails || "生成未完成") + "，已停止后续分镜，节点 " + nodeId);
            if (result.metadata.storageKey) {
                step.mediaUrl = url + "/api/assets/media/" + encodeURIComponent(result.metadata.storageKey);
            }
            await report();
            return;
        }
    }

    if (job.action === "run") {
        if (new Set(job.nodeIds).size !== job.nodeIds.length) throw new Error("节点 ID 重复");
        for (const nodeId of job.nodeIds) await run(nodeId);
        return;
    }
    for (const item of job.items) {
        const mode = modeOf(item.model);
        if (item.videoMode && (mode !== "video" || item.videoMode !== (item.model.includes("FL2VA") ? "frames" : "reference"))) {
            throw new Error("REF2VA 使用 reference，FL2VA 使用 frames，音频请省略 videoMode");
        }
        if (new Set(item.referenceNodeIds).size !== item.referenceNodeIds.length) throw new Error("请勿重复连接同一节点");
        if (item.referenceNodeIds.length) await nodes(item.referenceNodeIds);
    }
    for (const item of job.items) {
        const result = await call<{ createdNodeIds: string[] }>("canvas_create_generation_flow", {
            ...item, mode: modeOf(item.model), autoRun: false,
            ...(item.model.includes("H3 ") && { videoMode: item.model.includes("FL2VA") ? "frames" : "reference" }),
        });
        const nodeId = result.createdNodeIds[0];
        if (!nodeId) throw new Error("未收到创建回执，请检查画布");
        if (job.action === "generate") {
            await run(nodeId);
        } else {
            steps.push({ nodeId, status: "draft" });
            await report();
        }
    }
}

// Each accepted filename is claimed before any canvas mutation. Never replay a crash.
export async function startFileAgent(root: string, storage: FsStorage, session: CanvasSession, url: string) {
    const inbox = join(root, "inbox");
    const outbox = join(root, "outbox");
    const receipts = join(storage.directory, "private", "file-agent");
    for (const dir of [inbox, outbox, receipts, join(root, "media")]) await mkdir(dir, { recursive: true });
    const controller = new AbortController();
    const { signal } = controller;
    let writes = Promise.resolve();
    let events = Promise.resolve();
    const pending = new Set<Promise<void>>();
    async function publish(file: string, content: object) {
        const tmp = join(outbox, randomUUID() + ".tmp");
        await writeFile(tmp, JSON.stringify(content, null, 2), { flag: "wx" });
        await rename(tmp, join(outbox, file));
    }
    const accepted = new Set((await readdir(receipts)).map(name => name.toLowerCase()));
    for (const name of accepted) {
        const prev = await readFile(join(outbox, name), "utf8").then(JSON.parse).catch(() => null);
        if (["queued", "running"].includes(prev?.status)) {
            await publish(name, { ...prev, status: "interrupted", error: "服务曾退出，请检查画布，不会自动重提" });
        }
    }

    async function accept(file: string) {
        const key = file.toLowerCase();
        if (signal.aborted || !/^[\p{L}\p{N}_-]+\.json$/iu.test(file) || accepted.has(key)) return;
        const path = join(inbox, file);
        if (!(await lstat(path)).isFile()) return;
        const text = (await readFile(path, "utf8")).replace(/^\uFEFF/, "");
        let raw: unknown;
        try { raw = JSON.parse(text); }
        catch {
            await publish(file, { status: "invalid", error: "JSON 不完整或格式错误，请完成写入" });
            return;
        }
        await writeFile(join(receipts, key), file, { flag: "wx" });
        accepted.add(key);
        const parsed = request.safeParse(raw);
        if (!parsed.success) {
            await publish(file, { status: "failed", error: parsed.error.message });
            return;
        }
        const job = parsed.data;
        if (job.action === "models") {
            const models = localChannels.flatMap(channel => channel.groups.flatMap(group =>
                group.models.map(({ name, capability }) => ({ id: group.id + "::" + name, capability, label: name }))));
            await publish(file, { action: job.action, status: "completed", result: { models } });
            return;
        }
        let target: Target;
        try {
            target = session.fileTarget();
            if (job.projectId && job.projectId !== target.projectId) throw new Error("projectId 与当前项目不符");
        } catch (err) {
            await publish(file, { status: "failed", error: String(err) });
            return;
        }
        const steps: Progress[] = [];
        const save = (status: string, extra = {}) => publish(file, {
            action: job.action, projectId: target.projectId, status, steps, ...extra,
        });
        const report = () => save("running");
        const processJob = async () => {
            try {
                await report();
                const result = await execute(job, { target, session, url, signal, steps, report, root, storage });
                await save("completed", { result });
            } catch (err) {
                await save(signal.aborted ? "interrupted" : "failed", { error: String(err) });
            }
        };
        if (["add", "delete", "rebuild", "import", "draft", "generate", "run"].includes(job.action)) {
            await save("queued");
            writes = writes.then(processJob).catch(console.error);
        } else {
            const read = processJob().catch(console.error);
            pending.add(read);
            void read.finally(() => pending.delete(read));
        }
    }
    const enqueue = (file: string) => {
        events = events.then(() => accept(file)).catch(err => {
            if (err.code !== "ENOENT") console.error("[file-agent]", err);
        });
    };
    const watcher = watch(inbox, (_, file) => { if (file) enqueue(file); });
    watcher.on("error", err => console.error("[file-agent]", err));
    for (const file of (await readdir(inbox)).sort()) enqueue(file);
    return async () => {
        watcher.close();
        controller.abort();
        await events;
        await Promise.all([writes, ...pending]);
    };
}
