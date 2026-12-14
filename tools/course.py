"""Authoring helper for a private course directory. Never reads learner databases."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

import av

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/"backend"))
from config import settings
from course_import import Manifest, build, compile_course


def example():
    # Original minimal test fixture. No textbook, real learner or external API involved.
    return {
        "collection":"quickstart",
        "books":[{"name":"接入演示", "level":"A1", "stage_size":10, "lessons":[{
            "title":"An empty shelf", "zh":"空书架", "focus":"用 on 表示位置",
            "task":"换两个物品描述书架上有什么。", "tip":"说某物放在架子上时，可以用 on the shelf。",
            "question":"What is on the shelf?", "answer":"A blue cup.",
            "audio":{"file":"check.mp3", "lines":[[0, "There is a blue cup on the shelf."]]},
            "words":[{"word":"cup","meaning":"杯子","pos":"n."},
                     {"word":"blue","meaning":"蓝色的","pos":"adj."},
                     {"word":"shelf","meaning":"架子","pos":"n."},
                     {"word":"on","meaning":"在……上面","pos":"prep."}]
        }]}]
    }


def synthesize_local(text, dest):
    """Use a system voice for the smoke test, never contact a cloud service."""
    with tempfile.TemporaryDirectory() as temp:
        wave = Path(temp)/"test.wav"
        if sys.platform == "win32":
            script = """
Add-Type -AssemblyName System.Speech
$voice = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
    $voice.SelectVoiceByHints([System.Speech.Synthesis.VoiceGender]::NotSet,
      [System.Speech.Synthesis.VoiceAge]::NotSet,0,[cultureinfo]'en-US')
    $voice.SetOutputToWaveFile($env:STUDY_TEST_OUT)
    $voice.Speak($env:STUDY_TEST_TEXT)
} finally { $voice.Dispose() }
"""
            subprocess.run(["powershell.exe","-NoProfile","-NonInteractive","-Command",script],
                           env={**os.environ,"STUDY_TEST_TEXT":text,"STUDY_TEST_OUT":str(wave)},
                           creationflags=subprocess.CREATE_NO_WINDOW, check=True)
        elif sys.platform == "darwin":
            wave = wave.with_suffix(".aiff")
            subprocess.run(["say", "-v", "Samantha", "-o", str(wave), text], check=True)
        else:
            engine = shutil.which("espeak-ng") or shutil.which("espeak")
            if not engine:
                raise ValueError("演示需安装 espeak-ng，或使用 init 后接入自己的 MP3。")
            subprocess.run([engine, "-v", "en", "-w", str(wave), text], check=True)
        if not wave.exists():
            raise ValueError("系统英语语音不可用，请使用 init 接入自己的 MP3。")
        with av.open(str(wave)) as source, av.open(str(dest), mode="w", format="mp3") as target:
            stream=target.add_stream("mp3",rate=24000)
            stream.codec_context.layout="mono"
            for frame in source.decode(audio=0):
                for packet in stream.encode(frame):
                    target.mux(packet)
            for packet in stream.encode(None):
                target.mux(packet)


def main():
    parser=argparse.ArgumentParser(description="最强英语自习室 · 教材接入")
    parser.add_argument("command",choices=["init","demo","check","build","schema"])
    args=parser.parse_args()
    root=settings.course_dir
    path=root/"manifest.json"
    if args.command=="schema":
        print(json.dumps(Manifest.model_json_schema(),ensure_ascii=False,indent=2))
        return
    if args.command in ("demo","init"):
        if path.exists() or (root/"catalog.json").exists():
            raise ValueError("此目录已经有课程，请编辑现有清单或选择空目录。")
        (root/"assets").mkdir(parents=True,exist_ok=True)
        doc=example()
        lesson=doc["books"][0]["lessons"][0]
        if args.command=="demo":
            dest=root/"assets"/"check.mp3"
            if dest.exists():
                raise ValueError("已有同名音频，请选择空目录。")
            with tempfile.TemporaryDirectory(dir=root) as temp:
                out=Path(temp)/"check.mp3"
                synthesize_local(lesson["audio"]["lines"][0][1],out)
                if not out.stat().st_size:
                    raise ValueError("系统合成失败，请改用 init。")
                out.rename(dest)
        else:
            doc["collection"]="my-course"
            doc["books"][0]["name"]=""
            for k in ("title","zh","focus","task","tip","question","answer"):
                lesson[k]=""
            lesson["audio"]={"file":"lesson-01.mp3","lines":[[0,""]]}
            lesson["words"]=[{"word":"","meaning":""},{"word":"","meaning":""}]
        path.write_text(json.dumps(doc, ensure_ascii=False,indent=2)+"\n",encoding="utf8")
        if args.command=="init":
            print("模板已创建，请填写",path)
            return
    book=compile_course(root) if args.command=="check" else build(root)
    print("校验通过" if args.command=="check" else "目录已生成，重启服务后生效",
          len(book["books"]),"册",sum(len(b["lessons"]) for b in book["books"]),"课",
          len(book["cards"]),"词条",len(book["files"]),"份资源")


if __name__=="__main__":
    try:
        main()
    except (OSError,ValueError,subprocess.CalledProcessError) as exc:
        raise SystemExit(f"教材接入失败：{exc}") from exc
