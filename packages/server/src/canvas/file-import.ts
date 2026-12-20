import { createHash } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import { basename, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { imageSize } from "image-size";
import { z } from "zod";
import type { FsStorage } from "../storage/fs-storage.js";

const fileSchema = z.object({
    path: z.string().min(1), title: z.string().trim().min(1).optional(),
    x: z.number().optional(), y: z.number().optional(),
}).strict();
export const importRequest = z.object({
    action: z.literal("import"), projectId: z.string().min(1), files: z.array(fileSchema).min(1),
}).strict();

const imageTypes = new Map([[".jpg", "jpg"], [".jpeg", "jpg"], [".png", "png"], [".webp", "webp"]]);
const audioTypes = new Map([
    [".mp3", ["MPEG", "audio/mpeg"]], [".wav", ["WAVE", "audio/wav"]], [".flac", ["FLAC", "audio/flac"]],
]);

function within(dir: string, path: string) {
    const rel = relative(dir, path);
    return !!rel && !isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep);
}

async function resolveSource(input: string, roots: string[]) {
    const denied = new Error("请选择 Agent/media 或 import-root.txt 指定目录内的本机素材");
    if (/^[\\/]{2}/.test(input) || input.replace(/^[A-Za-z]:[\\/]/, "").includes(":")) throw denied;
    const path = resolve(roots[0], input);
    const root = roots.find(dir => within(dir, path));
    if (!root) throw denied;
    const file = await realpath(path);
    if (!within(await realpath(root), file) || !(await stat(file)).isFile()) throw denied;
    return file;
}

async function inspect(file: string, data: Buffer) {
    const ext = extname(file).toLowerCase();
    const image = imageTypes.get(ext);
    if (image) {
        const { width, height, type } = imageSize(data);
        if (!width || !height || type !== image) throw new Error("图片类型或尺寸无效：" + basename(file));
        const scale = Math.min(340 / width, 240 / height);
        return {
            nodeType: "image", collection: "images", width: Math.round(width * scale), height: Math.round(height * scale),
            metadata: { naturalWidth: width, naturalHeight: height, mimeType: "image/" + (image === "jpg" ? "jpeg" : image) },
        };
    }
    const audio = audioTypes.get(ext);
    if (audio) {
        const { parseBuffer } = await import("music-metadata");
        const { format } = await parseBuffer(data, undefined, { duration: true, skipCovers: true });
        if (format.container !== audio[0] || !format.duration) throw new Error("音频类型或时长无效：" + basename(file));
        return {
            nodeType: "audio", collection: "media", width: 340, height: 120,
            metadata: { durationMs: Math.round(format.duration * 1000), mimeType: audio[1] },
        };
    }
    throw new Error("仅支持 JPEG、PNG、WebP、MP3、WAV 和 FLAC");
}

type Call = <T>(name: string, input?: object) => Promise<T>;
type StoredNode = { id: string; title: string; type: string; metadata: { storageKey?: string } };

export async function importMedia(job: z.infer<typeof importRequest>, root: string, storage: FsStorage, call: Call, signal: AbortSignal) {
    const roots = [resolve(root, "media")];
    const extra = await readFile(join(root, "..", "import-root.txt"), "utf8").catch(err => {
        if (err.code !== "ENOENT") throw err;
        return "";
    });
    if (extra.trim() && isAbsolute(extra.trim()) && !/^[\\/]{2}/.test(extra.trim())) roots.push(resolve(extra.trim()));

    const unique = new Map<string, { id: string; title: string; nodeType: string; width: number; height: number;
        position: { x: number; y: number }; metadata: { storageKey: string; status: string; bytes: number; mimeType: string } }>();
    const ordered: string[] = [];
    const sources = await Promise.all(job.files.map(item => resolveSource(item.path, roots)));
    let right = 0;
    let offset: number | undefined = 0;
    do {
        const page: { nodes: { position: { x: number }; width: number }[]; nextOffset?: number } =
            await call("canvas_get_state", { offset, includeConnections: false });
        for (const node of page.nodes) right = Math.max(right, node.position.x + node.width + 80);
        offset = page.nextOffset;
    } while (offset !== undefined);

    for (const [index, file] of sources.entries()) {
        signal.throwIfAborted();
        const item = job.files[index];
        const data = await readFile(file, { signal });
        const hash = createHash("sha256").update(data).digest("hex");
        const id = "import-" + hash;
        ordered.push(id);
        if (unique.has(id)) continue;
        const { collection, nodeType, width, height, metadata } = await inspect(file, data);
        const key = nodeType + ":" + id;
        const asset = await storage.openAsset(collection, key);
        if (asset) await asset.handle.close();
        else await storage.saveAsset(collection, key, Readable.from(data), metadata.mimeType, "file-agent");
        unique.set(id, {
            id, title: item.title ?? basename(file, extname(file)), nodeType, width, height,
            position: { x: item.x ?? right + Math.floor(unique.size / 4) * 420, y: item.y ?? (unique.size % 4) * 320 },
            metadata: { ...metadata, status: "success", storageKey: key, bytes: data.length },
        });
    }

    const lookup = async () => {
        const existing = new Map<string, StoredNode>();
        const ids = [...unique.keys()];
        // canvas_get_nodes accepts up to 50 IDs per call.
        for (let i = 0; i < ids.length; i += 50) {
            const { nodes } = await call<{ nodes: StoredNode[] }>("canvas_get_nodes", { ids: ids.slice(i, i + 50) });
            for (const node of nodes) {
                if (node.metadata.storageKey !== unique.get(node.id)?.metadata.storageKey) throw new Error("同名节点的素材已改变：" + node.title);
                existing.set(node.id, node);
            }
        }
        return existing;
    };
    const before = await lookup();
    const ops = [...unique.values()].filter(node => !before.has(node.id)).map(node => ({ type: "add_node", ...node }));
    if (ops.length) await call("canvas_apply_ops", { ops });
    const after = ops.length ? await lookup() : before;
    const seen = new Set(before.keys());
    return ordered.map(nodeId => {
        const node = after.get(nodeId);
        if (!node) throw new Error("未能核实素材节点 " + nodeId);
        const status = seen.has(nodeId) ? "reused" : "imported";
        seen.add(nodeId);
        return { nodeId, title: node.title, type: node.type, status };
    });
}
