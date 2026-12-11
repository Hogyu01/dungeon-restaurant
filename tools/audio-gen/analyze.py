"""귀 대신 눈으로 듣기: 스펙트로그램 PNG, 대역별 에너지 비율, 반복 이음매 검사.

python3 tools/audio-gen/analyze.py <파일.wav|.ogg> [out.png]
"""
import subprocess
import sys
import numpy as np
from PIL import Image, ImageDraw
from scipy import signal
from dsp import SR, integrated_lufs, true_peak, db


def decode(path, sr=SR, channels=2):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-f", "f32le", "-ac", str(channels), "-ar", str(sr), "-"],
                         check=True, capture_output=True).stdout
    x = np.frombuffer(raw, dtype=np.float32).reshape(-1, channels).T.astype(np.float64)
    return x


def band_share(x, lo, hi, sr=SR):
    m = x.mean(axis=0)
    f, pxx = signal.welch(m, sr, nperseg=8192)
    tot = np.sum(pxx[(f > 30)])
    return float(np.sum(pxx[(f >= lo) & (f < hi)]) / max(tot, 1e-20))


def seam_report(x):
    """반복 이음매: 마지막→첫 샘플 차이를, 곡 안 이웃 샘플 차이 분포와 비교."""
    d = np.abs(np.diff(x, axis=1))
    seam = np.abs(x[:, 0] - x[:, -1])
    p999 = np.percentile(d, 99.9)
    # 이음매 주변 20 ms 의 RMS가 앞뒤로 튀는지
    w = int(0.02 * SR)
    pre = np.sqrt(np.mean(x[:, -w:] ** 2))
    post = np.sqrt(np.mean(x[:, :w] ** 2))
    return {"seamStep": float(seam.max()), "p999Step": float(p999), "rmsJumpDb": float(abs(db(pre) - db(post)))}


def spectrogram_png(x, out, title="", sr=SR, width=1400, height=520):
    m = x.mean(axis=0)
    nper = 2048
    f, t, z = signal.stft(m, sr, nperseg=nper, noverlap=nper * 3 // 4)
    mag = 20 * np.log10(np.abs(z) + 1e-9)
    # 로그 주파수 축 30 Hz~16 kHz
    fl = np.geomspace(30, 16000, height - 40)
    rows = np.array([np.interp(fl, f, mag[:, i]) for i in range(mag.shape[1])]).T[::-1]
    cols = np.linspace(0, rows.shape[1] - 1, width).astype(int)
    img = rows[:, cols]
    vmax = np.percentile(img, 99.5)
    img = np.clip((img - (vmax - 80)) / 80, 0, 1)
    rgb = np.stack([img ** 0.6, img ** 1.4, (1 - img) * img * 2.5], axis=-1)
    rgb = (np.clip(rgb, 0, 1) * 255).astype(np.uint8)
    canvas = Image.new("RGB", (width, height), (10, 10, 14))
    canvas.paste(Image.fromarray(rgb), (0, 40))
    dr = ImageDraw.Draw(canvas)
    dr.text((6, 4), title, fill=(230, 230, 230))
    for hz in (100, 500, 1000, 2000, 5000, 10000):
        y = 40 + int((1 - np.log(hz / 30) / np.log(16000 / 30)) * (height - 41))
        dr.line([(0, y), (12, y)], fill=(200, 200, 90))
        dr.text((14, y - 6), f"{hz}", fill=(200, 200, 90))
    # 파형 엔벨로프
    env = np.abs(m)
    seg = len(env) // width
    if seg > 0:
        e = env[: seg * width].reshape(width, seg).max(axis=1)
        for i, v in enumerate(e):
            dr.line([(i, 38), (i, 38 - int(min(v, 1) * 20))], fill=(120, 200, 255))
    canvas.save(out)


def report(x, name="", loop=False):
    r = {
        "lufs": round(integrated_lufs(x), 2),
        "truePeakDb": round(float(db(true_peak(x))), 2),
        "share2to5k": round(band_share(x, 2000, 5000), 4),
        "shareLow": round(band_share(x, 30, 250), 4),
        "share5kUp": round(band_share(x, 5000, 20000), 4),
    }
    if loop:
        r.update({k: round(v, 5) for k, v in seam_report(x).items()})
    return r


if __name__ == "__main__":
    x = decode(sys.argv[1])
    print(report(x, sys.argv[1], loop=True))
    if len(sys.argv) > 2:
        spectrogram_png(x, sys.argv[2], sys.argv[1])
