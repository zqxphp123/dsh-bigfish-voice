#!/usr/bin/env python3
"""BigFish Voice · 本机零样本音色克隆推理进程（Apple Silicon / MLX）。

由插件 Host 按次启动，从 stdin 读取 JSON 任务：
  {"model": "...", "ref": "voice.wav", "text": "要播报的文字", "out": "out.wav", "maxTokens": 1024}
参考音频只在本机读取，不联网、不上传。模型：MOSS-TTS-Nano-100M（Apache-2.0，0.1B）。
"""
import json
import sys
import time
import traceback


def main() -> int:
    job = json.load(sys.stdin)
    model_dir = str(job["model"])
    ref = str(job["ref"])
    text = str(job["text"]).strip()
    out = str(job["out"])
    if not text:
        raise ValueError("empty text")
    from mlx_audio.tts import load
    from mlx_audio.audio_io import write as audio_write

    t0 = time.perf_counter()
    model = load(model_dir)
    t1 = time.perf_counter()
    kwargs = {"ref_audio": ref}
    max_tokens = int(job.get("maxTokens") or 1024)
    if max_tokens > 0:
        kwargs["max_tokens"] = max(64, min(2048, max_tokens))
    result = next(model.generate(text=text, **kwargs))
    audio_write(out, result.audio, result.sample_rate)
    t2 = time.perf_counter()
    print(json.dumps({
        "ok": True, "loadSeconds": round(t1 - t0, 2), "genSeconds": round(t2 - t1, 2),
        "samples": int(result.samples), "sampleRate": int(result.sample_rate),
        "rtf": round(float(getattr(result, "real_time_factor", 0) or 0), 2),
    }), flush=True)
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except SystemExit:
        raise
    except Exception as exc:  # noqa: BLE001
        traceback.print_exc()
        print(json.dumps({"ok": False, "error": f"{type(exc).__name__}: {exc}"}), file=sys.stderr, flush=True)
        raise SystemExit(1)
