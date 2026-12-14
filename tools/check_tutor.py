"""Show the selected engines. Network traffic requires an explicit flag."""
import argparse
import asyncio
import importlib.util
import sys
from pathlib import Path
from urllib.parse import urlparse

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/"backend"))
from config import settings
from services import llm_service, tts_service


async def inspect(args):
    endpoint = urlparse(settings.llm_base_url)
    print("外教主机", endpoint.hostname or "无效")
    print("模型", settings.llm_model)
    print("非占位密钥", "已设置" if settings.llm_api_key not in ("", "ollama") else "未设置")
    print("语音合成", tts_service.get_status()["active_engine"])
    print("Kokoro 依赖", "已安装" if importlib.util.find_spec("kokoro_onnx") else "未安装")
    print("语音识别",settings.whisper_model,
          "已安装引擎" if importlib.util.find_spec("faster_whisper") else "未安装引擎")
    if not (args.models or args.probe):
        print("仅检查本地配置，没有发送网络请求。")
        return 0
    if endpoint.scheme not in ("http", "https") or not endpoint.hostname or endpoint.username or endpoint.query:
        print("请检查 LLM_BASE_URL。")
        return 2
    if args.models:
        status = await llm_service.check_llm_health()
        print("模型列表", "可访问" if status["reachable"] else "未确认。部分服务不提供 /models。")
        if not args.probe:
            return 0 if status["reachable"] else 1
    try:
        result = await llm_service.generate_speaking_reply(
            history=[], user_text="I usually walk to class.", target_words=["walk"],
            listening_topics=["A morning routine"], cefr_level="A1")
        print("回复有效", bool(result.get("reply")), "含提示", bool(result.get("hint_en")),
              "含评分", result["feedback"].get("score") is not None)
        return 0 if result.get("reply") else 1
    except Exception as exc:
        print("未完成对话。请检查模型、地址、授权及用量。错误类型",type(exc).__name__)
        return 1
    finally:
        await llm_service.close_client()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="最强英语自习室 · 外教连通性检查")
    parser.add_argument("--models",action="store_true",help="请求模型服务的 /models 列表")
    parser.add_argument("--probe",action="store_true",help="发送一条固定的英文测试句，云端可能计费")
    sys.exit(asyncio.run(inspect(parser.parse_args())))
