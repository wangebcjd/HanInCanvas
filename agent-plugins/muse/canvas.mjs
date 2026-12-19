import { readFile } from "node:fs/promises";

async function call(name, input = {}, projectId) {
    const response = await fetch("http://127.0.0.1:17371/api/tools", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        redirect: "error",
        body: JSON.stringify({ name, input, projectId }),
    });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error(JSON.stringify(data.error ?? data));
    return data.result;
}

async function main([command = "state", file]) {
    if (command === "state") return call("canvas_get_state");
    if (command === "models") return call("canvas_list_models");
    if (command === "status") return call("generation_get_status", { scope: "canvas" });
    if (command !== "draft" || !file) throw new Error("用法：state | models | status | draft 文件.json");
    const { projectId, model, prompt, title, seconds, audioInstructions, referenceNodeIds = [] } =
        JSON.parse((await readFile(file, "utf8")).replace(/^\uFEFF/, ""));
    if (!projectId || typeof prompt !== "string" || !prompt.trim()) throw new Error("需要 projectId 和 prompt");
    const state = await call("canvas_get_state", {}, projectId);
    if (state.projectId !== projectId) throw new Error("当前项目已改变");
    const { models } = await call("canvas_list_models", {}, projectId);
    const mode = models.find(item => item.id === model)?.capability;
    if (!["audio", "video"].includes(mode)) throw new Error("请从 models 结果中选择音频或视频模型 id");
    return call("canvas_create_generation_flow", {
        title, mode, model, prompt, seconds, audioInstructions, referenceNodeIds, autoRun: false,
    }, projectId);
}

try {
    console.log(JSON.stringify(await main(process.argv.slice(2)), null, 2));
} catch (error) {
    console.error(error.cause?.code === "ECONNREFUSED" ? "请启动 HanCanvas 并打开目标画布" : error.message);
    process.exitCode = 1;
}
