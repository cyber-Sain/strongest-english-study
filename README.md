# 最强英语自习室

把自己的英语教材、录音和词表放进同一个学习计划。选一课，先听原声，再练拼写、听写和复述。下次打开时，可以接着学，也可以先复习到期的课。

[快速启动](#快速启动) · [教材接入](docs/COURSE.md) · [AI 外教](docs/AI_TUTOR.md) · [桌面与本地运行版](docs/CLIENTS.md) · [运维与备份](docs/OPERATIONS.md) · [MIT](LICENSE)

**本仓库只发布程序源码、文档和测试工具。** 请使用自己有权使用的教材。仓库不提供成套教材、原书解析、录音、PDF、预训练模型、账号库或任何模型密钥。可以不接教材启动，也可以在自己电脑上生成一课测试样例。

## 一天怎么学

| 环节 | 建议时间 | 操作 |
| --- | ---: | --- |
| 背词打字 | 6 分钟 | 从本课核心词开始，按需切换到全课词表，用 FSRS 安排复习 |
| 原声听读 | 8 分钟 | 隐藏字幕盲听，按句定位、变速、循环 |
| 英语听写 | 6 分钟 | 练单词、原声句子和错题，核对漏词、错词、多写的词 |
| 跟读与外教 | 7 分钟 | 本地语音识别，按课文情景练对话、看改写与提示 |
| 输出练习 | 5 分钟 | 自己组织答案，同设备保留草稿 |
| 核对复盘 | 3 分钟 | 完成六项任务，确认本课或当前学习段，再去打卡 |

以上为建议节奏。页面还提供跳过、恢复、阶段测试、月计划和复习日历。课次完成、学习时长和手动打卡各自记录。

### 组队学习

在「打卡组队 → 组队学习」创建小队。队友登录后输入完整的 9 位编号即会自动加入。只把编号分享给希望加入的人，队长可以暂停编号入队。也支持站内邀请和 24 小时单次邀请码。

- **进度**　队员可以查看彼此的任务完成情况、学习时长和打卡天数。个人笔记、录音和外教对话不会展示给队友。
- **奖励**　队长设置累计或连续打卡目标，至少两人且全员达标才解锁。兑现由队长记录。
- **补做**　可按星期设置未打卡、未完成课次或学习时长不足的处理方式。次日显示，队员提交后由队长确认或豁免。

## 快速启动

推荐 Python 3.12、Node.js 22 或 24 和 npm。浏览器使用电脑本机的服务即可。前端编译后，由 FastAPI 同时提供学习界面和接口。

### Windows PowerShell

```powershell
git clone https://github.com/cyber-Sain/strongest-english-study.git
Set-Location strongest-english-study
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend run build
Copy-Item .env.example .env
.\.venv\Scripts\python.exe backend\accounts.py
.\.venv\Scripts\python.exe -m uvicorn hosted:app --app-dir backend --host 127.0.0.1 --port 8008 --no-access-log
```

### macOS / Linux

```bash
git clone https://github.com/cyber-Sain/strongest-english-study.git
cd strongest-english-study
python3.12 -m venv .venv
. .venv/bin/activate
python -m pip install -r backend/requirements.txt
npm --prefix frontend ci
npm --prefix frontend run build
cp .env.example .env
python backend/accounts.py
python -m uvicorn hosted:app --app-dir backend --host 127.0.0.1 --port 8008 --no-access-log
```

初始化时为 `admin` 设置一个只在本机输入的密码，至少 6 个字符。没有默认密码。启动后打开 [http://127.0.0.1:8008/course](http://127.0.0.1:8008/course)。请保持地址和 `.env` 中的 `STUDY_ORIGIN` 一致。以后的启动只需执行最后一条服务命令。已有安装请保留自己的 `.env`。

### 先验证，再接入

下文使用虚拟环境内的 `python`。Windows 未激活环境时，改用 `.\.venv\Scripts\python.exe`。

- **只看界面**　空教材状态会显示接入提示，仍可使用个人账号、打卡和组队。
- **体验一课**　在空课程目录运行 `python tools/course.py demo`。它会调用电脑的英语语音在本机生成一段测试录音。Windows 需要系统英语语音，macOS 使用 Samantha，Linux 需要 espeak-ng。生成后重新启动服务。打算接入正式教材时，请先读[如何分开演示与正式数据](docs/COURSE.md#从演示切换到自己的课程)。
- **直接用自己的教材**　执行 `python tools/course.py init`，按照[教材接入指南](docs/COURSE.md)填好清单。`check` 只验证，`build` 生成运行索引。
- **开启外教**　执行 `python tools/check_tutor.py` 先做本地检查，再参照 [AI 外教指南](docs/AI_TUTOR.md) 接入模型。语音识别、Kokoro 和云端对话是独立可选项。

## 项目结构

| 目录 | 内容 |
| --- | --- |
| `backend/` | FastAPI、独立学习库、组队、打卡、语音、外教、复习算法 |
| `frontend/` | Next.js、React、TypeScript，含手机布局和桌面模式 |
| `clients/` | Windows WebView2、macOS WKWebView、可独立启动的本地学习服务 |
| `tools/` | 教材校验与编译、外教诊断 |
| `docs/` | 教材格式、模型配置、客户端构建、运维与数据边界 |
| `course/`、`data/` | 用户本地生成的内容和数据，默认不纳入 Git |

测试使用临时账号、自建测试清单、合成音频和模拟外教响应。无需真实密钥。请在仓库根目录运行。

```bash
python -m unittest discover -s backend/tests -v
```

## 许可证

项目代码按 [MIT License](LICENSE) 发布，版权归 cyber-Sain。第三方依赖、模型、用户自行接入的教材和音视频遵循各自的许可。提交问题或贡献代码时，请勿附带真实的 `.env`、个人学习库、原书、录音或模型文件。
