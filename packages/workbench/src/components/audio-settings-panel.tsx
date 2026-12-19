import { type ReactNode } from "react";

import { FadeContent } from "@workbench/components/ui/react-bits";
import { type CanvasTheme } from "@workbench/lib/canvas-theme";
import type { AiConfig } from "@workbench/stores/use-config-store";

type AudioSettingKey = "audioVoice" | "audioFormat" | "audioSpeed" | "audioInstructions";

type AudioSettingsPanelProps = {
    config: AiConfig;
    onConfigChange: (key: AudioSettingKey, value: string) => void;
    theme: CanvasTheme;
    showTitle?: boolean;
    className?: string;
};

export function AudioSettingsPanel({ config, onConfigChange, theme, showTitle = true, className = "w-[320px] space-y-4 rounded-2xl px-1 py-0.5" }: AudioSettingsPanelProps) {
    const clone = (config.model || config.audioModel).includes("Clone");
    return (
        <FadeContent y={4} duration={0.18} className={className} style={{ color: theme.node.text }} onMouseDown={(event) => event.stopPropagation()}>
            {showTitle ? <div className="text-lg font-semibold">音频设置</div> : null}
            <SettingGroup title={clone ? "参考音频原文 · 请连接一段授权音频" : "声音描述"} color={theme.node.muted}>
                <textarea
                    value={config.audioInstructions || ""}
                    placeholder={clone ? "逐字填写参考音频中的内容" : "例如：自然、温暖、适合旁白。"}
                    className="thin-scrollbar h-20 w-full resize-none rounded-xl border border-transparent bg-foreground/[0.045] px-3 py-2 text-sm leading-5 transition-colors duration-150 outline-none focus:border-foreground/25"
                    style={{ color: theme.node.text }}
                    onChange={(event) => onConfigChange("audioInstructions", event.target.value)}
                    onMouseDown={(event) => event.stopPropagation()}
                />
            </SettingGroup>
        </FadeContent>
    );
}

function SettingGroup({ title, color, children }: { title: string; color: string; children: ReactNode }) {
    return (
        <div className="space-y-2.5">
            <div className="text-xs font-medium" style={{ color }}>
                {title}
            </div>
            {children}
        </div>
    );
}
