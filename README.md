# HanCanvas 本地画布

在一张画布上安排参考图、分镜、对白和成片。HanCanvas 通过本机 ComfyUI 运行 MiniMax H3 和 Qwen3-TTS，项目、素材与生成记录保存在本地。四个工作流无需第三方生成 API 或密钥。

- **分镜制作**　按顺序连接图片、视频、音色，批量建草稿，单独生成指定镜头。失败镜头可原位重建，保留参数和连线。
- **生成进度**　音视频节点显示 ComfyUI 当前阶段。有步数时显示当前阶段进度，成片以保存完成为准。
- **两种 Agent 接入方式**　支持 MCP 的助手可连接画布。Muse 等能读写本机目录的助手也能用 JSON 文件导入素材、增删节点、核对接线、提交任务和查询结果，无需模拟点击。

## 开始使用

1. 启动本机 ComfyUI，确认 [8188](http://127.0.0.1:8188) 可打开，所需模型和自定义节点已经安装。语音工作流需要把环境变量 `COMFY_HOME` 指向含 `models\TTS` 的 ComfyUI 根目录。
2. 已有运行目录时，双击 `Start-HanCanvas.cmd`，打开[本地画布](http://127.0.0.1:17371/canvas)。保留服务窗口。只有源码时，按下方步骤启动。
3. 拖入素材，添加视频或音频节点，选模型、按顺序连线，填写提示词。结果会回到对应节点。界面中显式引用素材时，需把要提交的素材都引用进去。

| 工作流 | 使用方法 |
| --- | --- |
| H3 REF2VA 参考生成 | 按 Picture、Video、Audio 各自的编号顺序接线。生产用 1280×720，抽卡可指定 608×352。宽高对齐 32 后，生产成片通常为 1280×736。 |
| H3 FL2VA 首尾帧 | 先连首图再连尾图，首图决定尺寸。 |
| Qwen3 VoiceDesign 声音设计 | 声音描述填音色和语气，提示词填台词。 |
| Qwen3 Clone 声音克隆 | 连接一段授权音频，填参考音频原文和新台词。 |

视频按 24 fps、17k+5 帧对齐，8 秒为 192 帧。画布持续查询本地视频任务。断线后先查原任务，停止等待不会清空 ComfyUI 队列。内置工作流见 [模型目录](packages/server/src/models)，编辑 ComfyUI 保存的工作流不会自动改变画布。

## 让 Agent 操作画布

打开目标项目，确认「设置 → Agent配置」已连接。可直接让助手读运行目录的 `Muse.md`，也可将 [han-canvas](agent-plugins/han-canvas) 整个目录复制到客户端支持的 Skills 目录。

- **文件接口**　助手向 `Agent/inbox` 写入全新文件名的 JSON，再读取 `Agent/outbox` 同名回执。支持同一台电脑上有实际目录权限的助手。仅能处理上传附件的客户端无法直接使用。[完整指令和示例](agent-plugins/muse/Muse.md)
- **MCP**　支持 Streamable HTTP 的客户端连接 `http://127.0.0.1:17371/mcp`。仅支持 stdio 时复制本机启动窗口的配置，移动目录后重新配置。

可以对助手说「用文件接口导入这组素材，按清单建六镜 REF 草稿，生产尺寸 1280×720。逐镜检查接线，只生成镜 3。如果明确失败就原位重建为草稿，等我确认再重试。」

只授权可信程序写入指令目录。外部助手可能把读取的内容发送给其模型服务。不要公开本机端口。迁移前停服并单独备份 `CanvasData`，不要把旧指令放进新工作区。ComfyUI 的 input 和 output 另行保留文件。

## 从源码运行与更新

Windows x64，Node.js 24，pnpm 12.6.0。以下命令在仓库根目录的 PowerShell 执行。按实际路径修改第一行。

```powershell
$env:COMFY_HOME = 'E:\comfyui-rocm-comfyui-rocm-112226'
pnpm install --frozen-lockfile
pnpm run build:cli
$env:HAN_AGENT_DIR = "$PWD\HanCanvas\Agent"
node apps/cli/dist/index.js serve --data-dir "$PWD\HanCanvas\CanvasData" --open
```

已有完整的 `HanCanvas` 运行目录和源码依赖时，先等任务结束并关闭旧服务，双击 `Update-HanCanvas.cmd` 更新程序和手册，再双击 `Start-HanCanvas.cmd`，刷新画布。更新不打包，不改作品和指令目录。运行依赖变化时请重新准备运行目录。

## 按需制作 Windows 便携包

完成上面的源码构建后，在仓库根目录执行下列命令。使用全新临时目录安装运行依赖，只复制程序和说明。压缩包以时间命名，不包含作品、指令、导入路径、模型或 ComfyUI。目标电脑需要另行部署相同的 ComfyUI 工作流依赖。

```powershell
$ErrorActionPreference = 'Stop'
$stage = Join-Path $env:TEMP ([guid]::NewGuid().ToString())
$app = New-Item -ItemType Directory -Path "$stage\HanCanvas" -Force
Copy-Item (Get-Command node.exe).Source $app
Copy-Item apps/cli/dist $app -Recurse
Copy-Item Start-HanCanvas.cmd,README.md,LICENSE,apps/cli/agent-instructions.md,agent-plugins/muse/Muse.md $app
New-Item -ItemType Directory -Path "$app\skills" | Out-Null
Copy-Item agent-plugins/han-canvas "$app\skills" -Recurse
$cli = Get-Content apps/cli/package.json -Raw | ConvertFrom-Json
$manifest = $cli | Select-Object name,version,type,dependencies
[IO.File]::WriteAllText("$app\package.json", ($manifest | ConvertTo-Json -Depth 8))
pnpm --dir "$app" install --prod --config.node-linker=hoisted --ignore-scripts --lockfile=false
if ($LASTEXITCODE) { throw '运行依赖安装失败' }
tar.exe -a -cf "HanCanvas-Win64-$(Get-Date -Format yyyyMMdd-HHmmss).zip" -C $stage HanCanvas
if ($LASTEXITCODE) { throw '压缩失败' }
```

解压后双击目录里的启动器。便携版的说明和技能分别在 `Muse.md`、`skills/han-canvas`。打包时需联网安装依赖，建议先在新目录验证启动再分发。

基于 infinite-canvas 开发，保留 [MIT 许可证](LICENSE)。
