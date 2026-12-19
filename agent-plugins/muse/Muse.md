# 在本机操作 HanCanvas

请使用本机 Windows 终端，保持目标画布打开。只在用户允许时读取画布内容。无需安装依赖、登录 GitHub 或启动公网隧道。

在此文件所在目录运行以下命令。

- `.\HanCanvas.cmd state` 获取当前项目 projectId、节点和连线。
- `.\HanCanvas.cmd models` 获取可用模型。复制完整 id，包括 comfy:: 前缀。
- `.\HanCanvas.cmd status` 查询生成状态。
- `.\HanCanvas.cmd draft "草稿.json"` 读取 UTF-8 JSON，在指定项目创建一个草稿。每次执行都会新增节点。执行后用 state 复查，避免重复创建。

草稿示例，需先替换 projectId。

```json
{
  "projectId": "填入当前画布的 projectId",
  "model": "comfy::Qwen3 VoiceDesign 声音设计",
  "title": "旁白",
  "prompt": "夜色渐深，便利店的灯还亮着。",
  "audioInstructions": "成年男声，低沉平静，语速稍慢"
}
```

H3 视频可填 "seconds": "5"，并用 referenceNodeIds 数组按顺序列出画布中已有的素材节点 ID。首尾帧按首图、尾图排列。声音克隆需要一条有授权的音频节点，audioInstructions 填写参考音频逐字稿。

命令只创建草稿，不提交生成。若终端不可用，请在用户许可下通过电脑使用功能操作本机浏览器中的 http://127.0.0.1:17371/canvas 。
