"""던전 식당 배경음악·효과음 빌드.

    python3 tools/audio-gen/build.py            # 전부 다시 만들기
    python3 tools/audio-gen/build.py --only bgm.title,sfx.coin
    python3 tools/audio-gen/build.py --png reports/audio   # 스펙트로그램도 그리기

numpy·scipy로 합성 → 마스터링 → ffmpeg(libvorbis)로 OGG 인코딩 → 인코딩된 파일을 다시
디코딩해 라우드니스·트루피크·이음매·2–5 kHz 비율을 재서 assets/generated/audio/index.json에 적는다.
ffmpeg는 bitexact로 돌려 같은 입력이면 같은 바이트가 나온다.
"""
import argparse
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import wave

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from dsp import SR, master, db, true_peak, integrated_lufs  # noqa: E402
from analyze import decode, band_share, seam_report, spectrogram_png  # noqa: E402
import tracks  # noqa: E402
import sfx  # noqa: E402

ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
OUT = os.path.join(ROOT, "assets", "generated", "audio")
MUSIC_QUALITY = "3"   # libvorbis VBR q3 ≈ 112 kbps 스테레오
SFX_QUALITY = "4"
MUSIC_LUFS = -16.0
STINGER_LUFS = -16.0
CEILING_DB = -1.5


def write_wav(path, x):
    x = np.atleast_2d(x)
    pcm = np.clip(np.round(x.T * 32767), -32768, 32767).astype("<i2")
    with wave.open(path, "wb") as w:
        w.setnchannels(x.shape[0])
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())
    return hashlib.sha256(pcm.tobytes()).hexdigest()


def encode(wav, ogg, quality):
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-fflags", "+bitexact", "-i", wav, "-map_metadata", "-1",
                    "-c:a", "libvorbis", "-q:a", quality, "-flags:a", "+bitexact", "-fflags", "+bitexact", ogg],
                   check=True)


def sha(path):
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


def measure(path, channels, loop):
    y = decode(path, channels=channels)
    frames = y.shape[1]
    stereo = np.vstack([y[0], y[-1]])
    m = {
        "decodedFrames": int(frames),
        "integratedLufs": round(float(integrated_lufs(stereo)), 2),
        "truePeakDbfs": round(float(db(true_peak(y))), 2),
        "share2to5kHz": round(band_share(stereo, 2000, 5000), 4),
        "dcOffset": round(float(abs(np.mean(y))), 5),
    }
    if loop:
        s = seam_report(y)
        m["seamStepRatio"] = round(s["seamStep"] / max(s["p999Step"], 1e-9), 4)
        m["seamRmsJumpDb"] = round(s["rmsJumpDb"], 2)
    else:
        m["edgeStart"] = round(float(np.max(np.abs(y[:, :8]))), 4)
        m["edgeEnd"] = round(float(np.max(np.abs(y[:, -8:]))), 4)
    return m, y


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", default="")
    ap.add_argument("--png", default="")
    args = ap.parse_args()
    only = set(filter(None, args.only.split(",")))
    os.makedirs(OUT, exist_ok=True)
    index_path = os.path.join(OUT, "index.json")
    old = {}
    if os.path.exists(index_path):
        with open(index_path) as f:
            old = {a["assetId"]: a for a in json.load(f).get("assets", [])}
    if args.png:
        os.makedirs(args.png, exist_ok=True)
    entries = []
    jobs = [("BGM_LOOP", aid, name, fn, None) for aid, name, fn in tracks.TRACKS]
    jobs += [("STINGER", aid, name, fn, None) for aid, name, fn in tracks.STINGERS]
    jobs += [("SFX", aid, name, fn, desc) for aid, name, fn, desc in sfx.SFX]
    with tempfile.TemporaryDirectory() as tmp:
        for role, aid, name, fn, desc in jobs:
            rel = f"assets/generated/audio/{name}.ogg"
            if only and aid not in only:
                if aid in old:
                    entries.append(old[aid])
                    continue
            print(f"render {aid} ...", flush=True)
            loop = role == "BGM_LOOP"
            if role == "SFX":
                x = fn()
                channels = 1
                meta = {}
            else:
                song, desc = fn()
                raw = song.render()
                x = master(raw, MUSIC_LUFS if loop else STINGER_LUFS, CEILING_DB, loop=loop)
                channels = 2
                meta = {"bpm": song.bpm, "bars": song.bars, "beatsPerBar": song.bpb}
            wav = os.path.join(tmp, name + ".wav")
            pcm_hash = write_wav(wav, x)
            ogg = os.path.join(OUT, name + ".ogg")
            encode(wav, ogg, SFX_QUALITY if role == "SFX" else MUSIC_QUALITY)
            frames = np.atleast_2d(x).shape[1]
            measured, decoded = measure(ogg, channels, loop)
            if measured["decodedFrames"] != frames:
                print(f"  ! decoded {measured['decodedFrames']} frames, rendered {frames}")
            entry = {
                "assetId": aid,
                "role": role,
                "publicPath": rel,
                "codec": "vorbis",
                "channels": channels,
                "sampleRate": SR,
                "frames": frames,
                "durationMs": round(frames / SR * 1000),
                "bytes": os.path.getsize(ogg),
                "description": desc,
                "license": "PROJECT_OWNED",
                "source": f"tools/audio-gen/{'sfx' if role == 'SFX' else 'tracks'}.py",
                "pcmHash": pcm_hash,
                "outputHash": sha(ogg),
                "measured": measured,
                **meta,
            }
            if loop:
                entry["loopStartSec"] = 0
                entry["loopEndSec"] = round(frames / SR, 6)
            entries.append(entry)
            print(f"  {entry['durationMs']} ms, {entry['bytes'] // 1024} KB, {measured}")
            if args.png:
                spectrogram_png(decoded if channels == 2 else np.vstack([decoded[0], decoded[0]]),
                                os.path.join(args.png, name + ".png"), f"{aid}  {measured}")
    order = {aid: i for i, (_, aid, *_rest) in enumerate(jobs)}
    entries.sort(key=lambda e: order.get(e["assetId"], 999))
    index = {"schemaVersion": 2, "generator": "tools/audio-gen/build.py", "assets": entries}
    with open(index_path, "w") as f:
        f.write(json.dumps(index, ensure_ascii=False, indent=2, sort_keys=True) + "\n")
    review_path = os.path.join(ROOT, "reports", "evidence", "audio-review.json")
    prior = {}
    if os.path.exists(review_path):
        with open(review_path) as f:
            prior = json.load(f)
    review = {
        **{k: prior[k] for k in ("buildId", "criteria", "schemaVersion") if k in prior},
        "assets": [{"assetId": e["assetId"], "outcome": "NOT_RUN", "outputHash": e["outputHash"]} for e in entries],
        "reason": "Audio is composed and synthesized by code (tools/audio-gen) and checked automatically "
                  "(loudness, true peak, loop seam, 2-5 kHz share, edges). Nobody has listened to it yet.",
        "reviewer": None,
        "status": "PENDING_HUMAN_LISTENING",
    }
    with open(review_path, "w") as f:
        f.write(json.dumps(review, ensure_ascii=False, indent=2, sort_keys=True) + "\n")
    total = sum(e["bytes"] for e in entries)
    print(f"{len(entries)} assets, {total / 1024 / 1024:.2f} MB")


if __name__ == "__main__":
    main()
