# 客户端与本地学习

[返回首页](../README.md) · [接入教材](COURSE.md) · [配置外教](AI_TUTOR.md)

开源仓库提供源码和构建脚本。未附带编译好的安装包、WebView 运行库、课程资源或模型。

| 使用方式 | 学习界面及主要计算 | 账号与进度 |
| --- | --- | --- |
| 网页、iPhone 主屏幕 | 网页连接自建 FastAPI 服务 | 服务器上的个人学习库 |
| Windows、Mac 桌面窗口 | 连接自己指定的服务，可以在同机 | 跟随指定服务 |
| 本地学习服务 | 从学习者电脑读取自备的课程、本地模型和学习库 | 登录及同步连接账号服务器，AI 对话由服务器代转 |

先按 [README](../README.md) 完成服务器初始化和前端构建。Windows 或 Mac 桌面窗口需要一个正在运行的学习服务。iPhone 可在 Safari 中打开自己的 HTTPS 站点，通过分享菜单添加到主屏幕。手机访问时，电脑的回环地址不可直接使用。

## Windows x64

在 Windows 上准备 .NET Framework 的 C# 编译器、PowerShell 与 WebView2 Runtime。在项目根目录运行以下命令。

```powershell
.\clients\win\build.ps1
$env:STUDY_ORIGIN="http://127.0.0.1:8008"
& ".\dist\最强英语自习室.exe"
```

构建脚本从 NuGet 获取指定版本的 WebView2 SDK 并核对文件哈希。可用 `-Cache` 自行指定构建缓存目录，`-Output` 设置输出目录。客户端程序从进程环境读取 `STUDY_ORIGIN`，默认访问本机 8008 端口。连接其他机器时填自己部署的完整 HTTPS 站点根地址。不要将服务器的 `.env` 复制给客户端。

## Apple 芯片 Mac

使用带 Xcode 命令行工具的 Mac。脚本面向 arm64、macOS 13 或更高版本。默认站点为 `http://127.0.0.1:8008/`。若需更改，构建前修改 `clients/mac/main.m` 顶部的 `Home` 常量，保留末尾斜杠。远端请使用 HTTPS。

```bash
sh clients/mac/build.sh
open "dist/最强英语自习室.app"
```

这是开发者自建流程。仓库没有提供签名身份、公证、安装器或自动发布服务。macOS 构建、麦克风权限及窗口交互需要在目标机器上验证。

## 在学习者自己的电脑上运行引擎

在另一份源码目录中安装 Python 依赖，编译前端，并由教材持有人自行准备与服务器相同的课程包。请确保 `collection`、册号、课号、词条和字幕顺序一致。服务端和本地学习端依赖一致的课程编号来同步进度。

1. 安装 `backend/requirements-speech.txt` 中的依赖。把编译好的 `catalog.json` 和 `assets/` 放在本机的 `course/` 下。
2. 本地识别模型目录为 `data/models/whisper/`，应包含完整的 Faster-Whisper 模型。Kokoro 模型和音色库分别放在 `data/models/kokoro-v1.0.onnx` 和 `data/models/voices-v1.0.bin`。
3. 将账号服务地址设置在启动进程的环境变量中。本地模式使用 `clients/local/config.py`，不会加载服务器的 `.env`。
4. 启动本机服务，使用已在账号服务器注册的账号登录。浏览器访问 [本地学习服务](http://127.0.0.1:18135/)。

```powershell
$env:STUDY_ORIGIN="http://127.0.0.1:8008"
.\.venv\Scripts\python.exe clients\local\run.py --check
.\.venv\Scripts\python.exe clients\local\run.py --browser
```

```bash
export STUDY_ORIGIN=http://127.0.0.1:8008
python clients/local/run.py --check
python clients/local/run.py --browser
```

`--check` 只报告可读取的课程和文件数量。首次登录需要网络。暂时断网时，请保留本机服务进程和当前登录状态，恢复网络后检查同步状态。切换设备前先确认“进度已同步”。本地状态默认位于 `data/local-client/`，可用 `STUDY_LOCAL_DIR` 单独设置。若切换到另一台账号服务器，给新服务器使用独立的本地目录。

桌面端也可连接这个 18135 端口。启动本地学习服务时仍需指定账号服务器地址，另开终端单独给 Windows 桌面程序设置 `STUDY_ORIGIN=http://127.0.0.1:18135`。Mac 端相应修改 `Home`。不要把本地学习服务的同步目标指回自身。

同步涵盖学习进度、复习卡状态、打卡和学习日志，也包括听写答案、跟读识别文本及分析等记录。不会通过进度同步接口分发原书文件或模型。组队需要联网，外教请求会传送对话文字和学习上下文。建议只连接自己信任的账号服务器。
