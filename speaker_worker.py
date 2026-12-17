#!/usr/bin/env python3
"""Local CAM++ speaker embedding worker for 大肥鱼语音助手.
Reads one JSON request from stdin, writes one JSON response to stdout.
Audio is processed in memory only; this worker never stores raw recordings.
"""
import base64
import io
import json
import sys
import wave

import numpy as np


def fail(message, code="speaker_error"):
    print(json.dumps({"ok": False, "error": str(message), "code": code}, ensure_ascii=False))
    sys.exit(0)


def main():
    raw = sys.stdin.buffer.read(12 * 1024 * 1024)
    try:
        req = json.loads(raw.decode("utf-8"))
        model = str(req.get("model") or "")
        data = str(req.get("audio") or "")
        if not model:
            fail("缺少声纹模型路径", "model_missing")
        if "," in data and data.lstrip().startswith("data:"):
            data = data.split(",", 1)[1]
        try:
            wav_bytes = base64.b64decode(data, validate=False)
        except Exception:
            fail("音频编码无效", "bad_audio")
        if len(wav_bytes) < 1000:
            fail("录音太短，请重录", "audio_too_short")
        with wave.open(io.BytesIO(wav_bytes), "rb") as w:
            channels, width, rate = w.getnchannels(), w.getsampwidth(), w.getframerate()
            frames = w.readframes(w.getnframes())
        if width != 2:
            fail("声纹录入需要 16-bit PCM 音频", "bad_audio_format")
        pcm = np.frombuffer(frames, dtype="<i2").astype(np.float32) / 32768.0
        if channels > 1:
            pcm = pcm.reshape(-1, channels).mean(axis=1)
        if rate != 16000:
            # Enrollment normally arrives at 16 kHz already; linear interpolation is a safe fallback.
            n = max(1, int(round(len(pcm) * 16000.0 / rate)))
            pcm = np.interp(np.linspace(0, len(pcm) - 1, n), np.arange(len(pcm)), pcm).astype(np.float32)
            rate = 16000
        if len(pcm) < rate * 0.8:
            fail("录音太短，请持续说 2–3 秒", "audio_too_short")
        if len(pcm) > rate * 20:
            pcm = pcm[: rate * 20]
        pcm = pcm - float(np.mean(pcm))
        rms = float(np.sqrt(np.mean(pcm * pcm) + 1e-12))
        if rms < 0.0025:
            fail("没有听清说话声，请靠近麦克风再录一次", "too_quiet")
        import sherpa_onnx  # imported lazily: missing wheel is reported as a clean JSON error

        cfg = sherpa_onnx.SpeakerEmbeddingExtractorConfig(
            model=model, num_threads=2, debug=False, provider="cpu"
        )
        extractor = sherpa_onnx.SpeakerEmbeddingExtractor(cfg)
        stream = extractor.create_stream()
        stream.accept_waveform(rate, pcm.astype(np.float32))
        stream.input_finished()
        emb = np.asarray(extractor.compute(stream), dtype=np.float32)
        norm = float(np.linalg.norm(emb))
        if emb.size == 0 or not np.isfinite(norm) or norm < 1e-6:
            fail("这段录音没有形成有效声纹，请重新录入", "embedding_failed")
        emb = emb / norm
        print(json.dumps({
            "ok": True, "dim": int(emb.size), "seconds": round(len(pcm) / rate, 2),
            "embedding": [round(float(v), 7) for v in emb.tolist()],
        }))
    except SystemExit:
        raise
    except Exception as exc:  # never dump audio or traceback to user; keep one-line diagnostic
        fail(f"{type(exc).__name__}: {exc}", "speaker_engine_error")


if __name__ == "__main__":
    main()
