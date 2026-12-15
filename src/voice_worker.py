#!/usr/bin/env python3
"""BigFish Voice · 本机零样本音色克隆推理进程（Apple Silicon / MLX）。

由插件 Host 按次启动，从 stdin 读取 JSON 任务：
  {"model": "...", "ref": "voice.wav", "text": "要播报的文字", "out": "out.wav", "maxTokens": 1024}
参考音频只在本机读取，不联网、不上传。模型：MOSS-TTS-Nano-100M（Apache-2.0，0.1B）。
"""
import json
import os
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
    import mlx.core as mx

    t0 = time.perf_counter()
    model = load(model_dir)
    t1 = time.perf_counter()
    max_tokens = int(job.get("maxTokens") or 1024)
    kwargs = {"ref_audio": ref}
    if max_tokens > 0:
        kwargs["max_tokens"] = max(64, min(2048, max_tokens))
    # 音色保真校准：对同一句话生成多条随机候选，用说话人嵌入挑出最接近导入原声的一条。
    try:
        requested = int(job.get("candidates") or 6)
    except (TypeError, ValueError):
        requested = 6
    requested = max(1, min(8, requested))
    scorer = None
    ref_vec = None
    if requested > 1:
        try:
            from voice_calibrate import SpeakerScorer
            model_path = str(job.get("calibrator") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "models", "campplus.onnx"))
            if os.path.isfile(model_path):
                scorer = SpeakerScorer(model_path)
                ref_vec = scorer.embed(ref)
        except Exception as exc:  # 校准器缺失/异常时自动退回单条直出，保证仍可出声
            print(json.dumps({"calibration": "unavailable", "reason": f"{type(exc).__name__}: {exc}"}), file=sys.stderr, flush=True)
            scorer = None
    count = requested if scorer is not None else 1
    base_seed = int(job.get("seed") or 17)
    candidates = []
    tempo = [out + f".candidate{i}.wav" for i in range(count)]
    try:
        for i in range(count):
            mx.random.seed(base_seed + i)
            result = next(model.generate(text=text, **kwargs))
            audio_write(tempo[i], result.audio, result.sample_rate)
            score = float(scorer.similarity(ref, tempo[i])) if scorer is not None else None
            candidates.append({"index": i, "path": tempo[i], "score": score, "samples": int(result.samples), "sampleRate": int(result.sample_rate), "rtf": round(float(getattr(result, "real_time_factor", 0) or 0), 2)})
            if i + 1 < count:
                print(json.dumps({"candidate": i, "similarity": round(score, 4) if score is not None else None}), flush=True)
        best = max(range(len(candidates)), key=lambda k: (-1.0 if candidates[k]["score"] is None else candidates[k]["score"]))
        chosen = candidates[best]
        os.replace(chosen["path"], out)
        t2 = time.perf_counter()
        print(json.dumps({
            "ok": True, "loadSeconds": round(t1 - t0, 2), "genSeconds": round(t2 - t1, 2),
            "samples": chosen["samples"], "sampleRate": chosen["sampleRate"],
            "rtf": chosen["rtf"], "candidates": count, "chosen": chosen["index"] + 1,
            "similarity": round(chosen["score"], 4) if chosen["score"] is not None else None,
            "candidateScores": [round(c["score"], 4) if c["score"] is not None else None for c in candidates],
        }), flush=True)
    finally:
        for path in tempo:
            try:
                if os.path.exists(path):
                    os.remove(path)
            except OSError:
                pass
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
