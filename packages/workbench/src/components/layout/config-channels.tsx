import { useConfigStore } from "@workbench/stores/use-config-store";

export function ConfigChannels(_props: { signal: AbortSignal }) {
    const channels = useConfigStore(state => state.config.channels);
    return <div className="overflow-auto p-6 space-y-5">
        <h2 className="text-lg font-semibold">本地工作流</h2>
        <p className="text-sm">请先启动 <a className="underline" href="http://127.0.0.1:8188" target="_blank" rel="noreferrer">ComfyUI · 127.0.0.1:8188</a>。无需 API 密钥。</p>
        {channels.flatMap(channel => channel.groups.flatMap(group => group.models.map(model =>
            <section key={model.name} className="rounded-xl border p-4">
                <h3 className="font-medium">{model.name}</h3>
                <p className="mt-2 text-sm opacity-75">{model.name.includes("REF2VA") ? "连接参考图、视频或音频。按顺序在提示词中引用 <Picture 1> 等素材。"
                    : model.name.includes("FL2VA") ? "先连接首帧，再连接尾帧。尺寸取首图，宽高对齐到 32 的倍数。"
                    : model.name.includes("Clone") ? "连接一段获授权的参考音频，在音频设置中填原文，提示词中填要合成的台词。"
                    : "在音频设置中描述声音，提示词中填要合成的台词。"}</p>
            </section>)))}
    </div>;
}