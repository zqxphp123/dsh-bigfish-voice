"""BigFish Voice · 本机音色保真校准（CAM++ 说话人嵌入，纯 CPU ONNX）。

只做一件事：对同一句回复生成的多条候选做「像不像导入的参考音色」打分，选出最接近的一条。
不联网、不上传；无参考文本或模型缺失时返回空分，由调用方回退到普通生成。
"""
from __future__ import annotations
import math
import numpy as np


def _povey(n: int) -> np.ndarray:
    a = 2.0 * math.pi * np.arange(n, dtype=np.float64) / (n - 1)
    return np.power(0.5 - 0.5 * np.cos(a), 0.85).astype(np.float32)


def _mel(f: np.ndarray) -> np.ndarray:
    return 1127.0 * np.log(1.0 + f / 700.0)


def _mel_banks(num_bins: int, sr: int, n_fft: int, low_freq: float = 20.0, high_freq: float = 0.0) -> np.ndarray:
    nyq = 0.5 * sr
    hi = nyq + high_freq if high_freq <= 0 else high_freq
    mlo, mhi = _mel(np.array([low_freq], np.float64))[0], _mel(np.array([hi], np.float64))[0]
    delta = (mhi - mlo) / (num_bins + 1)
    freqs = np.arange(n_fft // 2 + 1, dtype=np.float64) * sr / n_fft
    fmel = _mel(freqs)
    banks = np.zeros((num_bins, n_fft // 2 + 1), np.float64)
    for j in range(num_bins):
        left, center, right = mlo + j * delta, mlo + (j + 1) * delta, mlo + (j + 2) * delta
        up = (fmel - left) / (center - left)
        down = (right - fmel) / (right - center)
        banks[j] = np.maximum(0.0, np.minimum(up, down))
    return banks.astype(np.float32)

def _read_wav(path: str) -> tuple[int, np.ndarray]:
    from scipy.io import wavfile
    from scipy.signal import resample_poly
    sr, x = wavfile.read(path)
    if x.dtype == np.int16:
        x = x.astype(np.float32) / 32768.0
    elif x.dtype == np.int32:
        x = x.astype(np.float32) / 2147483648.0
    elif x.dtype == np.uint8:
        x = (x.astype(np.float32) - 128.0) / 128.0
    else:
        x = x.astype(np.float32)
    if x.ndim > 1:
        x = x.mean(axis=1)
    if sr != 16000:
        g = math.gcd(int(sr), 16000)
        x = resample_poly(x, 16000 // g, int(sr) // g).astype(np.float32)
        sr = 16000
    return sr, np.ascontiguousarray(x, dtype=np.float32)


def kaldi_fbank(path: str, num_mel_bins: int = 80) -> np.ndarray:
    """Kaldi-style 16 kHz log-Mel filterbank (25 ms Povey window, 10 ms hop, no dithering)."""
    sr, signal = _read_wav(path)
    n_fft = 512
    frame_len = int(sr * 25 / 1000)       # 400
    hop = int(sr * 10 / 1000)             # 160
    if len(signal) < frame_len:
        signal = np.pad(signal, (0, frame_len - len(signal)))
    num_frames = 1 + (len(signal) - frame_len) // hop
    idx = np.arange(frame_len)[None, :] + hop * np.arange(num_frames)[:, None]
    frames = signal[idx].astype(np.float32)
    frames = frames - frames.mean(axis=1, keepdims=True)
    # pre-emphasis (Kaldi reverses then x[n]-alpha*x[n-1])
    frames[:, 1:] = frames[:, 1:] - 0.97 * frames[:, :-1].copy()
    frames *= _povey(frame_len)[None, :]
    pad = np.zeros((num_frames, n_fft), np.float32)
    pad[:, :frame_len] = frames
    spec = np.abs(np.fft.rfft(pad, axis=1)) ** 2
    banks = _mel_banks(num_mel_bins, sr, n_fft)
    mel = np.log(np.maximum(spec @ banks.T, np.finfo(np.float32).eps))
    mel = mel - mel.mean(axis=0, keepdims=True)
    return np.ascontiguousarray(mel, dtype=np.float32)


class SpeakerScorer:
    def __init__(self, model_path: str):
        import onnxruntime as ort
        so = ort.SessionOptions()
        so.log_severity_level = 3
        so.intra_op_num_threads = 1
        self.sess = ort.InferenceSession(model_path, sess_options=so, providers=['CPUExecutionProvider'])

    def embed(self, wav_path: str) -> np.ndarray:
        feat = kaldi_fbank(wav_path)
        out = self.sess.run(['emb'], {'x': feat[None, :, :]})[0]
        e = np.asarray(out, dtype=np.float32).reshape(-1)
        n = float(np.linalg.norm(e))
        return e / max(n, 1e-9)

    def similarity(self, ref_path: str, wav_path: str) -> float:
        return float(np.dot(self.embed(ref_path), self.embed(wav_path)))
