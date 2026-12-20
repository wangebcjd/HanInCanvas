import { create } from "zustand";
import type { ModelTask } from "@infinite-canvas/shared/model-http";

export const useTaskProgress = create<Record<string, ModelTask["progress"]>>(() => ({}));

export function showTaskProgress({ taskId, progress }: ModelTask) {
    useTaskProgress.setState(current => {
        if (current[taskId] === progress) return current;
        const next = { ...current };
        if (progress) next[taskId] = progress;
        else delete next[taskId];
        return next;
    }, true);
}
