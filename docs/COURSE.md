# 教材接入指南

[返回首页](../README.md) · [AI 外教](AI_TUTOR.md) · [数据目录与备份](OPERATIONS.md)

从一课开始。先让原声、字幕、单词听写和外教开场在同一课中对应起来，再批量录入其余课次。无需修改 Python 或 React 源码。

## 1. 选择接入方式

在仓库根目录运行以下命令，使用虚拟环境内的 Python。Windows 下可将 `python` 换成 `.\.venv\Scripts\python.exe`。

| 命令 | 用途 |
| --- | --- |
| `python tools/course.py init` | 在空课程目录生成待填写的 UTF-8 清单和素材目录 |
| `python tools/course.py demo` | 在空目录中用系统语音生成一课测试数据，直接编译索引 |
| `python tools/course.py schema` | 输出完整 JSON Schema，用于批量转换程序或编辑器校验 |
| `python tools/course.py check` | 解析清单、解码 MP3、检查字幕时刻、词表和 PDF，不覆盖已有索引 |
| `python tools/course.py build` | 完成同样的校验后，生成或更新运行索引 |

`init` 和 `demo` 二选一。它们不会覆盖已有清单。已经有自己的录音时，用 `init`。

## 2. 整理本机目录

```text
course/
├── manifest.json             自己维护的清单
├── assets/
│   ├── unit-01.mp3           必需的本课录音
│   ├── unit-01-alt.mp3       可选的第二个口音
│   ├── words-01.mp3          可选的单词录音
│   └── student.pdf           可选的学生用书
└── catalog.json              build 自动生成，不手工维护
```

所有文件名相对于 `assets/`。路径可用中文，建议用正斜杠。不要写 URL、绝对路径或上层目录。原书可以在同一册的多课中复用，页码按阅读器显示的 PDF 页序填写。

程序接收已整理的清单。扫描 PDF、课文 OCR、音频切分和自动翻译需要使用者在接入前完成。请核对自己是否有权使用和分享材料。

## 3. 填写第一课

下例展示清单格式，文本是临时演示句。使用它时需要自行提供与字幕匹配的 `unit-01.mp3`，并按真实录音修改时间。只想先体验程序时直接运行 `demo`。

```json
{
  "collection": "my-english",
  "books": [
    {
      "name": "日常表达",
      "level": "A1",
      "stage_size": 10,
      "phases": ["听读与表达"],
      "lessons": [
        {
          "title": "An empty shelf",
          "zh": "空书架",
          "focus": "描述物品的位置",
          "tip": "说物品放在架子上时，可以用 on the shelf。",
          "task": "换两个物品，用自己的话回答问题。",
          "question": "What is on the shelf?",
          "answer": "A blue cup.",
          "audio": {
            "file": "unit-01.mp3",
            "lines": [[0.0, "There is a blue cup on the shelf."]]
          },
          "dictation": [0],
          "words": [
            {"word": "cup", "meaning": "杯子", "pos": "n.", "uk": "/kʌp/", "us": "/kʌp/"},
            {"word": "blue", "meaning": "蓝色的", "pos": "adj."},
            {"word": "shelf", "meaning": "架子", "pos": "n.", "example": "The shelf is empty."},
            {"word": "on", "meaning": "在……上面", "core": false}
          ]
        }
      ]
    }
  ]
}
```

### 字段与约束

| 字段 | 说明 |
| --- | --- |
| `collection` | 本套教材的稳定标识，1 至 64 位小写英文字母、数字、短横线、下划线，以字母或数字开头 |
| `books` | 1 至 4 册，每册 1 至 999 课，按数组顺序编号 |
| `name`、`level` | 册名和教学参考等级，允许 A1、A2、B1、B2、C1、C2。等级由编写者指定，界面里的分册目标仅为学习建议 |
| `stage_size` | 每阶段课数，默认 10。可选 `stages` 字符串数组，数量应为课数除以阶段大小后向上取整 |
| `phases` | 每课 1 至 3 个学习段。如 `["精听与拆句","复述与写作"]`，计划中每段安排一个学习日 |
| `title`、`zh` | 英文标题必填，中文标题可选 |
| `focus`、`tip`、`task` | 本课知识点、中文解析和自主输出任务 |
| `question`、`answer` | 听前问题和参考答案。外教可用它们进行课文对话 |
| `audio` | 主音轨，含 `file` 和 `lines`。主音轨用于精听、跟读和句子听写 |
| `alternate` | 可选，格式与 `audio` 完全相同。现有听读界面按主音轨美音、备选英音展示 |
| `words_audio` | 可选的整课单词 MP3 路径。单个词的即时朗读仍需语音合成服务 |
| `dictation` | 指定要听写的字幕下标，从 0 开始，不能重复。省略时取前 3 条或所有可用字幕 |
| `words` | 每课至少两个不同词条、两种不同中文释义、一个核心词。建议备齐 4 个以上核心词和 3 条听写句，可减少阶段试卷中的重复 |

每一条 `lines` 使用 `[起始秒数, 英文原句]`。例如 `[3.25,"Where is it?"]` 表示从 3 秒 250 毫秒开始。起点必须递增，不能超过或等于音轨时长。下一句的起点就是这一句的结束位置。最后一句播到录音结束。

每个词条至少填写 `word` 和 `meaning`。`core` 默认为 `true`。`pos`、`uk`、`us`、`example`、`memory_tip` 都可以省略。音标未知时留空。词条会统一为小写，并合并多余空格。同册遇到一词多义时，请合并到同一份释义中，避免词义选择题相互冲突。每册保留自己的词义，全局卡片使用首次出现的详情。

### 加入 PDF 和第二套录音

在册级对象添加 `"docs": {"student":"student.pdf","workbook":"workbook.pdf"}`。在课级对象添加 `"pages":{"student":4,"workbook":7}`。未填页码时从第一页打开。仅提供实际拥有的文件，未提供的入口会隐藏。可用的资料键包括 `student`、`teacher`、`notes`、`workbook`、`exercise`、`answers` 和 `color`。

不同口音要分别校准字幕。例如在课级对象添加 `"alternate":{"file":"unit-01-alt.mp3","lines":[[0.12,"There is a blue cup on the shelf."]]}`。建议试听每课开头、中间和结尾各一句。

## 4. 校验并启用

```bash
python tools/course.py check
python tools/course.py build
```

工具会校验文件、时间轴、听写题下标、词条和阶段设置，再将索引写入 `catalog.json`。校验失败时保留原索引。修改素材前仍需备份原文件，索引保护不能恢复被覆盖的音频。

重启服务后，登录的学习者会在自己的学习库中加载教材。检查这四项即可确认接入完整。

1. 在英语跟学中任选一课，点击字幕能听到对应句子。
2. 背词打字中打开本课核心词，检查词义及例句。
3. 英语听写中做一道原声题，核对答案与清单一致。
4. 打开本课 AI 外教，确认开场问题；再进入阶段测试查看题目是否来自当前阶段。

## 从演示切换到自己的课程

保留演示目录，给正式教材另配一对空目录。在根目录 `.env` 中设置以下两项，然后重新运行 `init`、填写清单、执行 `build` 和 `python backend/accounts.py`。新数据目录有独立账号，需要重新初始化。

```dotenv
STUDY_COURSE_DIR=course/personal
STUDY_DATA_DIR=data/personal
```

同一套教材可以在原册末尾追加新课、修订释义和重新校准音频。已有进度按册号和课号关联，如 `1-001`。不要在中间插课、重排旧课、更换既有阶段大小或学习段，避免进度对应到不同内容。已导入的同一课若重排字幕，旧跟读记录也可能与新下标不再对应。整套换书请使用新目录。
