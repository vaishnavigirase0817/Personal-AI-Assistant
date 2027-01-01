import json
import os
import sys
import tempfile
import time
import numpy as np
import sherpa_onnx


def emit(payload):
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def resolve_kws_model_dir():
    local_app = os.environ.get("LOCALAPPDATA") or os.path.join(os.path.expanduser("~"), "AppData", "Local")
    return os.path.join(
        local_app,
        "Personal-AI-Assistant",
        "wake-models",
        "sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01",
    )


def main():
    model_dir = os.environ.get("ASTRIX_WAKE_MODEL_DIR", "").strip() or resolve_kws_model_dir()
    if not os.path.isdir(model_dir):
        emit({"type": "wake_error", "errorCode": "model_missing", "error": f"Wake-word model directory missing: {model_dir}"})
        return 1

    sensitivity = float(os.environ.get("ASTRIX_WAKE_SENSITIVITY", "0.55") or "0.55")
    threshold = max(0.05, min(0.25, 0.18 - (sensitivity - 0.25) * 0.20))

    kw_fd, kw_path = tempfile.mkstemp(prefix="astrix-kw-", suffix=".txt")
    try:
        with os.fdopen(kw_fd, "w", encoding="utf-8") as f:
            f.write(
                "\u2581AS T R I X @ASTRIX\n"
                "\u2581A S T R I X @ASTRIX\n"
                "\u2581A S T R I C K S @ASTRIX\n"
                "\u2581AS T R I C K S @ASTRIX\n"
            )

        kws = sherpa_onnx.KeywordSpotter(
            tokens=os.path.join(model_dir, "tokens.txt"),
            encoder=os.path.join(model_dir, "encoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx"),
            decoder=os.path.join(model_dir, "decoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx"),
            joiner=os.path.join(model_dir, "joiner-epoch-12-avg-2-chunk-16-left-64.int8.onnx"),
            num_threads=2,
            keywords_score=2.2,
            keywords_threshold=threshold,
            keywords_file=kw_path,
            provider="cpu",
        )

        emit({"type": "boot", "ok": True, "threshold": round(threshold, 3)})
        stream = kws.create_stream()
        last_wake_ts = 0.0
        trailing_silence_chunks = 0
        frame_count = 0
        max_rms_window = 0.0
        chunk_bytes = 3200  # 100ms @ 16kHz 16-bit mono

        while True:
            raw = sys.stdin.buffer.read(chunk_bytes)
            if not raw:
                break
            samples = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
            if len(samples) == 0:
                continue
            frame_count += 1
            rms = float(np.sqrt(np.mean(samples * samples)))
            if rms > max_rms_window:
                max_rms_window = rms
            if frame_count % 15 == 0:
                emit({
                    "type": "diag",
                    "frames": frame_count,
                    "rms": round(max_rms_window, 5),
                    "audioReceiving": max_rms_window >= 0.0025,
                })
                max_rms_window = 0.0
            if rms < 0.0025:
                # Feed up to 800ms of trailing silence after speech so Zipformer flushes the final chunk
                if trailing_silence_chunks >= 8:
                    continue
                trailing_silence_chunks += 1
            else:
                trailing_silence_chunks = 0

            stream.accept_waveform(16000, samples)
            while kws.is_ready(stream):
                kws.decode_stream(stream)
                result = kws.get_result(stream)
                if result:
                    now = time.monotonic()
                    if now - last_wake_ts >= 2.5:
                        last_wake_ts = now
                        emit({"type": "wake", "keyword": "ASTRIX", "raw": str(result)})
                    kws.reset_stream(stream)
    finally:
        try:
            os.unlink(kw_path)
        except OSError:
            pass
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
