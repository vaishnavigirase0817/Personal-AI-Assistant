import json
import os
import sys
import time
import wave

import numpy as np


def emit(payload):
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def load_pcm_float32(wav_path):
    """Decode WAV natively via stdlib wave + numpy to avoid PyAV 19 metadata_errors bug."""
    with wave.open(wav_path, "rb") as wf:
        channels = wf.getnchannels()
        sampwidth = wf.getsampwidth()
        sample_rate = wf.getframerate()
        frames = wf.readframes(wf.getnframes())

    if sampwidth == 2:
        audio = np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0
    elif sampwidth == 4:
        audio = np.frombuffer(frames, dtype=np.int32).astype(np.float32) / 2147483648.0
    else:
        raise ValueError(f"Unsupported WAV sample width: {sampwidth} bytes")

    if channels > 1:
        audio = audio.reshape(-1, channels).mean(axis=1)

    if sample_rate != 16000 and len(audio) > 0:
        target_len = int(round(len(audio) * 16000.0 / float(sample_rate)))
        if target_len > 0:
            x_old = np.linspace(0.0, 1.0, num=len(audio), endpoint=False)
            x_new = np.linspace(0.0, 1.0, num=target_len, endpoint=False)
            audio = np.interp(x_new, x_old, audio).astype(np.float32)

    return np.ascontiguousarray(audio, dtype=np.float32)


def is_model_cached(cache_root, model_name):
    if not cache_root or not os.path.isdir(cache_root):
        return False
    repo_dir = os.path.join(cache_root, f"models--Systran--faster-whisper-{model_name}")
    snapshots_dir = os.path.join(repo_dir, "snapshots")
    if not os.path.isdir(snapshots_dir):
        return False
    for entry in os.listdir(snapshots_dir):
        snap_path = os.path.join(snapshots_dir, entry)
        if os.path.isfile(os.path.join(snap_path, "model.bin")):
            return True
    return False


def main():
    if hasattr(sys.stdin, "reconfigure"):
        sys.stdin.reconfigure(encoding="utf-8-sig")
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
    default_model_name = os.environ.get("ASTRIX_WHISPER_MODEL", "base.en").strip() or "base.en"
    cache_root = os.environ.get("ASTRIX_WHISPER_CACHE", "").strip() or None

    try:
        from faster_whisper import WhisperModel
        from faster_whisper.vad import VadOptions, get_speech_timestamps
    except Exception as exc:
        emit({"type": "startup_error", "ok": False, "error": f"faster_whisper import failed: {exc}"})
        return 1

    loaded_models = {}

    def ensure_model(model_name, allow_download=False):
        name = (model_name or default_model_name).strip() or "base.en"
        if name in loaded_models:
            return loaded_models[name]

        local_only = not allow_download
        if not local_only and cache_root and is_model_cached(cache_root, name):
            local_only = True

        mdl = WhisperModel(
            name,
            device="cpu",
            compute_type="int8",
            cpu_threads=4,
            download_root=cache_root,
            local_files_only=local_only,
        )
        loaded_models[name] = mdl
        return mdl

    emit({"type": "boot", "ok": True, "model": default_model_name, "python": sys.version.split()[0]})

    default_prompt = (
        "ASTRIX Windows desktop automation command. Apps and folders: Open Camera, Chrome, "
        "Google Chrome, Instagram, WhatsApp, ChatGPT, VS Code, Visual Studio Code, Antigravity, "
        "File Explorer, Notepad, Calculator, Microsoft Edge, PhonePe, Google Pay, Paytm, Downloads, "
        "Desktop, Documents, Recycle Bin. Programming terms: JavaScript, async await, TypeScript, "
        "Python, Java, C++, HTML, CSS, React, Node.js, JSON, API. Common instructions: create a "
        "Projects on my Desktop, delete folder, move to Recycle Bin, search Google, write a Java "
        "program to check prime numbers."
    )

    for raw_line in sys.stdin:
        line = raw_line.lstrip("\ufeff").strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except Exception as exc:
            emit({"id": "", "ok": False, "error": f"Invalid JSON request: {exc}"})
            continue

        req_id = str(req.get("id", ""))
        action = str(req.get("action", "")).strip().lower()
        req_model = str(req.get("model", default_model_name)).strip() or default_model_name

        if action == "shutdown":
            emit({"id": req_id, "ok": True, "status": "bye"})
            break

        if action == "status":
            cached = is_model_cached(cache_root, req_model)
            emit(
                {
                    "id": req_id,
                    "ok": True,
                    "cached": cached,
                    "loaded": req_model in loaded_models,
                    "model": req_model,
                    "python": sys.version.split()[0],
                }
            )
            continue

        if action in ("warmup", "setup"):
            allow_dl = bool(req.get("allowDownload", action == "setup"))
            try:
                t0 = time.perf_counter()
                ensure_model(req_model, allow_download=allow_dl)
                emit(
                    {
                        "id": req_id,
                        "ok": True,
                        "status": "ready",
                        "model": req_model,
                        "offline": True,
                        "loadSeconds": round(time.perf_counter() - t0, 2),
                    }
                )
            except Exception as exc:
                emit(
                    {
                        "id": req_id,
                        "ok": False,
                        "errorCode": "model_missing" if not allow_dl else "setup_failed",
                        "error": f"Whisper model '{req_model}' is not ready offline: {exc}",
                    }
                )
            continue

        if action in ("transcribe", "partial"):
            wav_path = str(req.get("wavPath", "")).strip()
            if not wav_path or not os.path.isfile(wav_path):
                emit({"id": req_id, "ok": False, "error": "Audio recording file missing."})
                continue

            is_partial = action == "partial"
            prompt = str(req.get("prompt", "")).strip() or default_prompt
            allow_dl = bool(req.get("allowDownload", False))

            try:
                t0 = time.perf_counter()
                mdl = ensure_model(req_model, allow_download=allow_dl)
                audio_np = load_pcm_float32(wav_path)
                if len(audio_np) < 800:
                    emit({"id": req_id, "ok": True, "transcript": "", "model": req_model, "latencyMs": 0})
                    continue

                # Quick Silero gate confirms human speech exists without slicing soft word endings
                speech_chunks = get_speech_timestamps(
                    audio_np,
                    vad_options=VadOptions(
                        threshold=0.22,
                        min_speech_duration_ms=140,
                        min_silence_duration_ms=350,
                        speech_pad_ms=200,
                    ),
                    sampling_rate=16000,
                )
                if not speech_chunks:
                    emit(
                        {
                            "id": req_id,
                            "ok": True,
                            "transcript": "",
                            "model": req_model,
                            "partial": is_partial,
                            "latencyMs": int(round((time.perf_counter() - t0) * 1000)),
                        }
                    )
                    continue

                audio_duration_s = float(len(audio_np)) / 16000.0
                transcribe_kwargs = {
                    "language": "en",
                    "temperature": 0.0,
                    "condition_on_previous_text": False,
                    "repetition_penalty": 1.15,
                    "initial_prompt": prompt,
                }
                if is_partial:
                    transcribe_kwargs.update(
                        {
                            "beam_size": 1,
                            "best_of": 1,
                            "vad_filter": True,
                            "vad_parameters": {
                                "threshold": 0.40,
                                "min_speech_duration_ms": 180,
                                "min_silence_duration_ms": 500,
                                "speech_pad_ms": 200,
                            },
                        }
                    )
                else:
                    # WASAPI capture already trims dead leading/trailing silence via adaptive VAD.
                    # Only apply gentle Silero VAD on long (>20s) recordings so short commands stay intact.
                    use_silero_vad = audio_duration_s > 20.0
                    transcribe_kwargs.update(
                        {
                            "beam_size": 3,
                            "best_of": 3,
                            "vad_filter": use_silero_vad,
                        }
                    )
                    if use_silero_vad:
                        transcribe_kwargs["vad_parameters"] = {
                            "threshold": 0.25,
                            "min_speech_duration_ms": 150,
                            "min_silence_duration_ms": 950,
                            "speech_pad_ms": 300,
                        }

                segments, _info = mdl.transcribe(audio_np, **transcribe_kwargs)
                parts = []
                for seg in segments:
                    no_speech = getattr(seg, "no_speech_prob", 0.0) or 0.0
                    avg_logprob = getattr(seg, "avg_logprob", 0.0) or 0.0
                    comp_ratio = getattr(seg, "compression_ratio", 1.0) or 1.0
                    txt = (getattr(seg, "text", "") or "").strip()
                    if not txt:
                        continue
                    # Reject silence/noise hallucinations and decoder repetition loops
                    if is_partial and (no_speech > 0.65 or avg_logprob < -1.0):
                        continue
                    if no_speech > 0.85 and avg_logprob < -1.15:
                        continue
                    if no_speech > 0.35 and txt.lower().strip(" .!") in (
                        "thank you",
                        "thanks for watching",
                        "thank you for watching",
                        "i'll see you in the next video. bye",
                        "see you in the next video",
                        "bye",
                        "you",
                    ):
                        continue
                    if comp_ratio > 2.5:
                        continue
                    parts.append(txt)

                transcript = " ".join(parts).strip()
                emit(
                    {
                        "id": req_id,
                        "ok": True,
                        "transcript": transcript,
                        "model": req_model,
                        "partial": is_partial,
                        "latencyMs": int(round((time.perf_counter() - t0) * 1000)),
                    }
                )
            except Exception as exc:
                emit(
                    {
                        "id": req_id,
                        "ok": False,
                        "errorCode": "transcribe_failed",
                        "error": f"Whisper transcription failed: {exc}",
                    }
                )
            continue

        emit({"id": req_id, "ok": False, "error": f"Unknown action: {action}"})

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
