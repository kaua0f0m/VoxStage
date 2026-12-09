from __future__ import annotations

import logging
import os
import re
import sys
import threading
import unicodedata
from pathlib import Path
from typing import Callable, Dict, Any, Optional, List

# Ensure Windows finds local MSVC C++ runtime and ctranslate2 DLLs
if sys.platform == "win32" and hasattr(os, "add_dll_directory"):
    py_dir = Path(sys.executable).parent
    app_dir = Path(__file__).resolve().parent
    for p in [py_dir, py_dir / "Lib" / "site-packages" / "ctranslate2", app_dir, app_dir.parent]:
        if p.is_dir():
            try:
                os.add_dll_directory(str(p))
            except OSError:
                pass

logger = logging.getLogger("whisper_aligner")

_model = None
_model_name = None
_model_lock = threading.Lock()

PT_STOPWORDS = {
    'que', 'de', 'não', 'nao', 'uma', 'para', 'com', 'voce', 'você', 'ele', 'ela',
    'esta', 'está', 'isso', 'esse', 'essa', 'mais', 'por', 'mas', 'como', 'meu',
    'minha', 'seu', 'sua', 'tudo', 'tem', 'sempre', 'quando', 'onde', 'aqui', 'agora',
    'fazer', 'dizer', 'te', 'me', 'se', 'eu', 'nós', 'sou', 'somos', 'são', 'era',
    'tinha', 'tô', 'tá', 'pra', 'pro', 'olhar', 'amor', 'coração', 'coracao', 'vida',
    'dia', 'noite', 'só', 'so'
}

ES_STOPWORDS = {
    'que', 'de', 'no', 'una', 'para', 'con', 'usted', 'él', 'ella', 'está', 'esto',
    'este', 'esta', 'más', 'por', 'pero', 'como', 'mi', 'tu', 'todo', 'tiene',
    'siempre', 'cuando', 'donde', 'aquí', 'ahora', 'hacer', 'decir', 'los', 'las',
    'del', 'al', 'yo', 'nosotros', 'ellos', 'ellas', 'somos', 'son', 'era', 'tenía',
    'corazón', 'amor', 'vida'
}

EN_STOPWORDS = {
    'the', 'and', 'to', 'of', 'a', 'in', 'that', 'have', 'i', 'it', 'for', 'not',
    'on', 'with', 'he', 'as', 'you', 'do', 'at', 'this', 'but', 'his', 'by',
    'from', 'they', 'we', 'say', 'her', 'she', 'or', 'an', 'will', 'my', 'one',
    'all', 'would', 'there', 'their', 'what', 'so', 'up', 'out', 'if', 'about',
    'who', 'get', 'which', 'go', 'me', 'when', 'make', 'can', 'like', 'time',
    'no', 'just', 'him', 'know', 'take', 'your', 'come', 'dont', 'cant'
}

CONTRACTIONS = {
    'pra': 'para', 'pro': 'para', 'pras': 'para', 'pros': 'para',
    'ta': 'esta', 'to': 'estou', 'ce': 'voce', 'ces': 'voces',
    'num': 'emum', 'numa': 'emuma', 'dum': 'deum', 'duma': 'deuma',
    'gonna': 'goingto', 'wanna': 'wantto', 'cause': 'because', 'cuz': 'because',
    'dont': 'dont', 'cant': 'cant', 'wont': 'wont', 'aint': 'aint'
}


def detect_lyrics_language(text: str) -> Optional[str]:
    tokens = [w.lower() for w in re.findall(r'\b[a-záàâãéèêíïóôõöúçñ]+\b', text.lower())]
    if not tokens:
        return None
    pt_score = sum(1 for w in tokens if w in PT_STOPWORDS)
    es_score = sum(1 for w in tokens if w in ES_STOPWORDS)
    en_score = sum(1 for w in tokens if w in EN_STOPWORDS)

    if any(c in text for c in 'ãõç'):
        pt_score += 6
    if any(c in text for c in 'ñ¿¡'):
        es_score += 6

    scores = [('pt', pt_score), ('es', es_score), ('en', en_score)]
    scores.sort(key=lambda x: x[1], reverse=True)
    best_lang, best_score = scores[0]
    return best_lang if best_score >= 2 else None


def strip_accents(text: str) -> str:
    text = unicodedata.normalize('NFD', text)
    return ''.join(c for c in text if unicodedata.category(c) != 'Mn')


def clean_word(w: str) -> str:
    return re.sub(r'[^a-z0-9]', '', strip_accents(w).lower())


def normalize_token(w: str) -> str:
    cleaned = clean_word(w)
    return CONTRACTIONS.get(cleaned, cleaned)


def lev_dist(s1: str, s2: str) -> int:
    if len(s1) < len(s2):
        return lev_dist(s2, s1)
    if len(s2) == 0:
        return len(s1)
    prev = range(len(s2) + 1)
    for i, c1 in enumerate(s1):
        curr = [i + 1]
        for j, c2 in enumerate(s2):
            insertions = prev[j + 1] + 1
            deletions = curr[j] + 1
            substitutions = prev[j] + (c1 != c2)
            curr.append(min(insertions, deletions, substitutions))
        prev = curr
    return prev[-1]


def word_similarity(u: str, w: str) -> float:
    nu, nw = normalize_token(u), normalize_token(w)
    if not nu or not nw:
        return 0.0
    if nu == nw:
        return 1.0

    # Singing verb apocope check (e.g. chorar <-> chora, cantar <-> canta)
    if (nu.endswith('r') and nu[:-1] == nw) or (nw.endswith('r') and nw[:-1] == nu):
        return 0.95
    # Plural check (e.g. olhos <-> olho)
    if (nu.endswith('s') and nu[:-1] == nw) or (nw.endswith('s') and nw[:-1] == nu):
        return 0.95

    # Prefix / stem match for lengthened singing words
    min_len = min(len(nu), len(nw))
    if min_len >= 3 and (nu.startswith(nw) or nw.startswith(nu)):
        return 0.88

    dist = lev_dist(nu, nw)
    max_len = max(len(nu), len(nw))
    ratio = 1.0 - (dist / max_len)
    return ratio if ratio >= 0.60 else 0.0


def align_tokens_dp(user_tokens: List[Dict[str, Any]], whisper_words: List[Dict[str, Any]]) -> Dict[int, Dict[str, Any]]:
    n = len(user_tokens)
    m = len(whisper_words)
    if n == 0 or m == 0:
        return {}

    dp = [[0.0] * (m + 1) for _ in range(n + 1)]
    back = [[0] * (m + 1) for _ in range(n + 1)]

    for i in range(1, n + 1):
        dp[i][0] = dp[i - 1][0] - 0.75
        back[i][0] = 2
    for j in range(1, m + 1):
        dp[0][j] = dp[0][j - 1] - 0.35
        back[0][j] = 3

    for i in range(1, n + 1):
        u_w = user_tokens[i - 1]['clean']
        for j in range(1, m + 1):
            w_w = whisper_words[j - 1]['clean']
            sim = word_similarity(u_w, w_w)
            # Content words are strong anchors; very common words ("que", "eu", "de")
            # match everywhere, so they count less and cannot drag a line around.
            weight = 3.5 if (len(u_w) >= 4 and u_w not in PT_STOPWORDS and u_w not in EN_STOPWORDS and u_w not in ES_STOPWORDS) else 2.0
            match_score = (weight * sim) if sim >= 0.60 else -2.2

            score_diag = dp[i - 1][j - 1] + match_score
            score_up = dp[i - 1][j] - 0.75
            score_left = dp[i][j - 1] - 0.35

            best = score_diag
            b_dir = 1
            if score_up > best:
                best = score_up
                b_dir = 2
            if score_left > best:
                best = score_left
                b_dir = 3

            dp[i][j] = best
            back[i][j] = b_dir

    matches: Dict[int, Dict[str, Any]] = {}
    i, j = n, m
    while i > 0 and j > 0:
        b_dir = back[i][j]
        if b_dir == 1:
            u_idx = i - 1
            w_idx = j - 1
            sim = word_similarity(user_tokens[u_idx]['clean'], whisper_words[w_idx]['clean'])
            if sim >= 0.60:
                matches[u_idx] = whisper_words[w_idx]
            i -= 1
            j -= 1
        elif b_dir == 2:
            i -= 1
        else:
            j -= 1

    return matches



SR = 16000
FRAME_S = 0.02
# Transcription windows: Whisper skips lines it thinks are repeats inside its 30 s
# window ("Quando eu digo…" twice in a row) and hallucinates text in silences. Short
# windows cut at real pauses of the isolated vocal stem avoid both.
WINDOW_SECONDS = 14.0


def vocal_activity(audio, sr: int = SR):
    """RMS envelope (20 ms frames) and a voiced/unvoiced threshold for the vocal stem."""
    import numpy as np
    hop = int(sr * FRAME_S)
    usable = (len(audio) // hop) * hop
    frames = audio[:usable].reshape(-1, hop)
    rms = np.sqrt(np.mean(frames ** 2, axis=1))
    floor = float(np.percentile(rms, 20))
    loud = float(np.percentile(rms, 95))
    threshold = max(0.004, floor * 3.0, loud * 0.06)
    return rms, threshold


def voiced_regions(rms, threshold, min_gap_s: float = 0.35, min_len_s: float = 0.15):
    voiced = rms > threshold
    regions, start = [], None
    for i, v in enumerate(voiced):
        if v and start is None:
            start = i
        elif not v and start is not None:
            regions.append([start * FRAME_S, i * FRAME_S]); start = None
    if start is not None:
        regions.append([start * FRAME_S, len(voiced) * FRAME_S])
    merged = []
    for r in regions:
        if merged and r[0] - merged[-1][1] < min_gap_s:
            merged[-1][1] = r[1]
        else:
            merged.append(r)
    return [(a, b) for a, b in merged if b - a >= min_len_s]


def voiced_fraction(rms, threshold, start: float, end: float) -> float:
    a, b = int(start / FRAME_S), max(int(start / FRAME_S) + 1, int(end / FRAME_S))
    window = rms[a:b]
    return float((window > threshold).mean()) if len(window) else 0.0


def transcription_windows(regions, max_len: float = WINDOW_SECONDS, split_silence: float = 1.2):
    """Group voiced regions into windows of at most max_len seconds, cut at pauses.

    A long silence always starts a new window: Whisper tends to stop writing at a
    pause inside a window and drop the phrase sung after it."""
    windows = []
    for a, b in regions:
        if windows and b - windows[-1][0] <= max_len and a - windows[-1][1] < split_silence:
            windows[-1][1] = b
        else:
            # A single long region (no pause) is split at max_len.
            while b - a > max_len:
                windows.append([a, a + max_len]); a += max_len
            windows.append([a, b])
    return [(a, b) for a, b in windows]


def drop_repetition_loops(words: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Remove Whisper loops on held vowels: 3+ identical words in a row, packed in time."""
    ordered = sorted(words, key=lambda w: w["start"])
    out: List[Dict[str, Any]] = []
    i = 0
    while i < len(ordered):
        j = i
        while j + 1 < len(ordered) and ordered[j + 1]["clean"] == ordered[i]["clean"] and ordered[j + 1]["start"] - ordered[j]["start"] < 1.0:
            j += 1
        out.append(ordered[i])  # keep the first occurrence, drop the loop
        if j - i + 1 < 3:
            out.extend(ordered[i + 1:j + 1])
        i = j + 1
    return out


def consistent_chain(matched: Dict[int, Dict[str, Any]]) -> Dict[int, Dict[str, Any]]:
    """Keep the longest run of matched words that moves forward in time without big jumps.

    Common words ("que", "eu", "te") can match the wrong occurrence seconds away;
    a line then stretches over a silence. Such outliers are dropped here."""
    items = sorted(matched.items())
    if len(items) <= 1:
        return dict(items)
    n = len(items)
    best = [1] * n
    prev = [-1] * n
    for i in range(n):
        pi, wi = items[i]
        for j in range(i):
            pj, wj = items[j]
            gap = wi["start"] - wj["end"]
            allowed = 2.2 + 0.9 * max(0, pi - pj - 1)
            if wi["start"] >= wj["start"] and gap <= allowed and best[j] + 1 > best[i]:
                best[i] = best[j] + 1
                prev[i] = j
    k = max(range(n), key=lambda i: best[i])
    keep = []
    while k >= 0:
        keep.append(items[k]); k = prev[k]
    return dict(reversed(keep))



def run_transcription(model, audio, windows, kwargs: Dict[str, Any], notify=lambda *_: None) -> List[tuple]:
    """Transcribe each window separately; returns (start, end, word, probability) in song time.

    Uses faster-whisper's batched pipeline (several windows decoded together: ~3x faster
    on a CPU than one call per window). chunk_length keeps windows from being merged
    back into 30 s blocks, which is what made Whisper skip repeated lines."""
    pad = 0.2
    clips = []
    for a, b in windows:
        start = max(0, int((a - pad) * SR))
        if clips:
            # Padded neighbours must not overlap (faster-whisper sums clip lengths and
            # asserts that the total does not exceed the song).
            start = max(start, clips[-1]["end"])
        end = min(len(audio), int((b + pad) * SR))
        if end - start >= int(0.1 * SR):
            clips.append({"start": start, "end": end})
    words: List[tuple] = []
    try:
        from faster_whisper import BatchedInferencePipeline
        batched = BatchedInferencePipeline(model=model)
        notify(45, f"Reconhecendo a voz com Whisper AI ({len(clips)} trechos)…")
        # The batched pipeline takes clip boundaries in seconds and keeps each clip as
        # its own chunk (never merged), so repeated lines cannot be skipped.
        clip_seconds = [{"start": c["start"] / SR, "end": c["end"] / SR} for c in clips]
        with _model_lock:
            segs, _info = batched.transcribe(audio, clip_timestamps=clip_seconds, chunk_length=int(WINDOW_SECONDS) + 1,
                                             batch_size=8, **{k: v for k, v in kwargs.items() if k not in ("condition_on_previous_text", "vad_filter")})
            for seg in segs:
                for w in (seg.words or []):
                    words.append((float(w.start), float(w.end), w.word.strip(), float(getattr(w, "probability", 1.0))))
        return words
    except Exception as error:  # older faster-whisper or a batching edge case
        logger.warning("Transcrição em lote indisponível (%s); usando um trecho por vez.", error)
        words = []
    for k, clip in enumerate(clips):
        notify(40 + int(38 * k / len(clips)), f"Reconhecendo a voz com Whisper AI… trecho {k + 1} de {len(clips)}")
        with _model_lock:
            segs, _info = model.transcribe(audio[clip["start"]:clip["end"]], **kwargs)
            segs = list(segs)
        offset = clip["start"] / SR
        for seg in segs:
            for w in (seg.words or []):
                words.append((float(w.start) + offset, float(w.end) + offset, w.word.strip(), float(getattr(w, "probability", 1.0))))
    return words

def refine_onset(audio, rough_start_s: float, sr: int = 16000, search_before_s: float = 0.6, search_after_s: float = 0.15) -> float:
    if audio is None or len(audio) == 0 or rough_start_s <= 0.2:
        return max(0.0, rough_start_s)

    import numpy as np

    start_sample = max(0, int((rough_start_s - search_before_s) * sr))
    end_sample = min(len(audio), int((rough_start_s + search_after_s) * sr))

    if end_sample <= start_sample + 320:
        return rough_start_s

    chunk = audio[start_sample:end_sample]
    frame_len = int(sr * 0.02)  # 20ms
    hop = int(sr * 0.01)        # 10ms

    num_frames = (len(chunk) - frame_len) // hop
    if num_frames < 5:
        return rough_start_s

    rms = np.zeros(num_frames)
    for i in range(num_frames):
        f = chunk[i * hop: i * hop + frame_len]
        rms[i] = np.sqrt(np.mean(f**2))

    pre_frames = max(1, int((search_before_s * 0.45) / 0.01))
    baseline = np.median(rms[:pre_frames])
    peak = np.max(rms)

    if peak <= baseline * 1.6 or peak < 0.008:
        return rough_start_s

    thresh = baseline + (peak - baseline) * 0.22
    rough_frame = min(num_frames - 1, int(search_before_s / 0.01))

    onset_frame = rough_frame
    for i in range(rough_frame, -1, -1):
        if rms[i] < thresh:
            onset_frame = i + 1
            break

    detected_time = (start_sample + onset_frame * hop) / sr
    return round(float(np.clip(detected_time, rough_start_s - search_before_s, rough_start_s + 0.05)), 3)


def estimate_syllables(word: str) -> int:
    clean = re.sub(r'[^a-záàâãéèêíïóôõöúçñ]', '', word.lower())
    if not clean:
        return 1
    matches = re.findall(r'[aeiouyáéíóúãõâêîôûàèìòùäëïöü]+', clean)
    return max(1, len(matches))


def get_whisper_availability_error() -> Optional[str]:
    error = _whisper_library_error()
    if error and "No module named" in error:
        error += " — instale as dependências do VoxStage: py -3.13 -m pip install -r requirements-build.txt"
    return error


def _whisper_library_error() -> Optional[str]:
    try:
        import av
    except Exception as e:
        return f"Falha ao carregar biblioteca de áudio 'av': {e}"
    try:
        import numpy
    except Exception as e:
        return f"Falha ao carregar 'numpy': {e}"
    try:
        import ctranslate2
    except Exception as e:
        return f"Falha ao carregar motor de IA 'ctranslate2': {e}"
    try:
        import faster_whisper
    except Exception as e:
        return f"Falha ao carregar 'faster_whisper': {e}"
    return None


def is_whisper_available() -> bool:
    return get_whisper_availability_error() is None


# The model is not shipped with the app any more: it is downloaded once, on demand,
# into the user's data folder (survives app updates). server.py sets this path.
DOWNLOAD_DIR: Optional[Path] = None
MODEL_REPO = "Systran/faster-whisper-base"   # official CTranslate2 conversion used by faster-whisper
MODEL_SIZE_MB = 145


def _model_dirs() -> List[tuple]:
    bundled = Path(__file__).resolve().parent / "models"
    dirs = [(bundled / "whisper-base", "base (embutido)"), (bundled / "whisper-tiny", "tiny (embutido)")]
    if DOWNLOAD_DIR is not None:
        dirs.insert(0, (DOWNLOAD_DIR / "whisper-base", "base (baixado)"))
    return dirs


def local_model_path() -> Optional[Path]:
    for path, _label in _model_dirs():
        if path.is_dir() and (path / "model.bin").is_file():
            return path
    return None


def model_status() -> Dict[str, Any]:
    """For the interface: is the model ready, or does it need a one-time download?"""
    return {"ready": local_model_path() is not None, "sizeMB": MODEL_SIZE_MB, "libraries": get_whisper_availability_error()}


def download_model(progress: Optional[Callable[[int, str], None]] = None) -> Path:
    """One-time download of the Whisper base model from Hugging Face into DOWNLOAD_DIR."""
    if DOWNLOAD_DIR is None:
        raise RuntimeError("Pasta de dados do VoxStage indefinida para baixar o modelo.")
    target = DOWNLOAD_DIR / "whisper-base"
    if (target / "model.bin").is_file():
        return target
    if progress:
        progress(15, f"Baixando o modelo de IA (~{MODEL_SIZE_MB} MB, só na primeira vez)…")
    partial = DOWNLOAD_DIR / "whisper-base.partial"
    try:
        from faster_whisper.utils import download_model as fw_download
        partial.mkdir(parents=True, exist_ok=True)
        fw_download("base", output_dir=str(partial))
    except Exception as error:
        raise RuntimeError(f"Não consegui baixar o modelo de IA. Confira a internet e tente de novo. ({error})") from error
    if not (partial / "model.bin").is_file():
        raise RuntimeError("O download do modelo de IA veio incompleto. Tente de novo.")
    if target.exists():
        import shutil
        shutil.rmtree(target, ignore_errors=True)
    partial.rename(target)
    return target


def get_whisper_model():
    global _model, _model_name
    with _model_lock:
        if _model is not None:
            return _model

        avail_err = get_whisper_availability_error()
        if avail_err:
            raise RuntimeError(avail_err)

        from faster_whisper import WhisperModel
        candidates = [(str(path), label) for path, label in _model_dirs() if path.is_dir() and (path / "model.bin").is_file()]
        if not candidates:
            raise RuntimeError("O modelo de IA ainda não foi baixado.")

        # On CPU, try compute_type: int8 (fastest & lowest RAM), float32, default
        compute_types = ["int8", "float32", "default"]
        last_error = None

        for path, label in candidates:
            for c_type in compute_types:
                try:
                    logger.info("Tentando carregar Whisper %s [compute_type=%s]...", label, c_type)
                    _model = WhisperModel(
                        path,
                        device="cpu",
                        compute_type=c_type,
                        local_files_only=True
                    )
                    _model_name = f"{label} [{c_type}]"
                    logger.info("Whisper inicializado com sucesso: %s", _model_name)
                    return _model
                except Exception as e:
                    logger.warning("Falha ao inicializar %s (%s): %s", label, c_type, e)
                    last_error = e

        raise RuntimeError(f"Não foi possível inicializar o modelo Whisper: {last_error or 'modelo não encontrado'}")


def decode_audio_16k(audio_path: str | Path):
    import av
    import numpy as np

    container = av.open(str(audio_path))
    try:
        resampler = av.AudioResampler(format="fltp", layout="mono", rate=16000)
        samples = []
        for frame in container.decode(audio=0):
            for r_frame in resampler.resample(frame):
                samples.append(r_frame.to_ndarray()[0])
        if not samples:
            raise ValueError("O arquivo de áudio não contém trilha de áudio decodificável.")
        return np.concatenate(samples).astype(np.float32)
    finally:
        container.close()


def fmt_lrc(sec: float) -> str:
    m = int(sec // 60)
    s = int(sec % 60)
    c = int((sec - int(sec)) * 100)
    return f"[{m:02d}:{s:02d}.{c:02d}]"


def align_song_lyrics(
    audio_path: str | Path,
    plain_lyrics_text: str,
    progress_callback: Optional[Callable[[int, str], None]] = None,
    allow_download: bool = False,
) -> Dict[str, Any]:
    avail_err = get_whisper_availability_error()
    if avail_err:
        raise RuntimeError(f"Whisper AI indisponível: {avail_err}")

    if not Path(audio_path).is_file():
        raise FileNotFoundError(f"Arquivo de áudio não encontrado: {audio_path}")

    raw_lines = [l.strip() for l in plain_lyrics_text.splitlines() if l.strip()]
    lines = []
    # Filter structural markers like [Verse 1], [Chorus], etc.
    for l in raw_lines:
        if re.match(r"^\[(verse|chorus|bridge|outro|intro|hook|solo|pre-chorus|instrumental)[^\]]*\]$", l, re.I):
            continue
        lines.append(l)

    if not lines:
        raise ValueError("Nenhum verso de letra válido foi fornecido para sincronização.")

    def notify(pct: int, msg: str):
        if progress_callback:
            try:
                progress_callback(pct, msg)
            except Exception:
                pass

    if local_model_path() is None:
        if not allow_download:
            raise RuntimeError("O modelo de IA precisa ser baixado antes da primeira sincronização.")
        download_model(notify)

    notify(10, "Decodificando áudio da faixa vocal...")
    audio = decode_audio_16k(audio_path)

    notify(25, "Carregando modelo Whisper AI...")
    model = get_whisper_model()

    # Detect language from user lyrics to prevent wrong language hallucination on instrumental intros
    detected_lang = detect_lyrics_language(plain_lyrics_text)
    logger.info("Idioma detectado para a letra: %s", detected_lang or "automático")

    # Vocabulary from the user's lyrics (Whisper hotwords).
    all_words = plain_lyrics_text.split()
    seen_hotwords = set()
    hotwords_list = []
    for w in all_words:
        cw = clean_word(w)
        if cw and len(cw) >= 3 and cw not in seen_hotwords and cw not in PT_STOPWORDS and cw not in EN_STOPWORDS:
            seen_hotwords.add(cw)
            hotwords_list.append(cw)
            if len(hotwords_list) >= 80:
                break
    hotwords_str = " ".join(hotwords_list) if hotwords_list else None

    # 1. Where does the singer actually sing? (vocal stem: energy == voice)
    rms, threshold = vocal_activity(audio)
    regions = voiced_regions(rms, threshold)
    windows = transcription_windows(regions)
    if not windows:
        raise ValueError("Não encontrei voz cantada nesta faixa.")

    # 2. Transcribe each window on its own (no 30 s context to skip repeated lines).
    transcribe_kwargs: Dict[str, Any] = {
        "beam_size": 1,
        "word_timestamps": True,
        "condition_on_previous_text": False,
        "vad_filter": False,
        # One greedy pass per window: Whisper's temperature fallback re-decodes "bad"
        # windows up to 6 times (27–52 s each on a CPU) for little gain here, because
        # the lyrics alignment below already tolerates misheard words.
        "temperature": 0.0,
        "no_speech_threshold": 0.6,
        # Short windows hold at most ~1–2 lines: cap decoding so a looping window
        # cannot spin for a long time.
        "max_new_tokens": 96,
        # Sustained notes make Whisper loop ("e e e e…" 100+ times, "oi oi oi…"), which
        # swallows the real words after the note and costs most of the decoding time.
        "repetition_penalty": 1.1,
        "no_repeat_ngram_size": 3,
    }
    if detected_lang:
        transcribe_kwargs["language"] = detected_lang
    # Tell Whisper which words to expect: the song's distinct lines (sung words are hard
    # to recognise from scratch). Short windows + the silence filter + the loop guard
    # keep the prompt from being "repeated" into silences, which long windows suffered.
    distinct_lines = list(dict.fromkeys(lines))
    prompt_words: List[str] = []
    for line in distinct_lines:
        if len(prompt_words) + len(line.split()) > 110:
            break
        prompt_words.extend(line.split())
    if prompt_words:
        transcribe_kwargs["initial_prompt"] = " ".join(prompt_words)
    if hotwords_str:
        transcribe_kwargs["hotwords"] = hotwords_str

    whisper_words = []
    for start, end, word_str, probability in run_transcription(model, audio, windows, transcribe_kwargs, notify):
        clean = clean_word(word_str)
        if not clean or end <= start:
            continue
        # Drop hallucinations: words in silence of the vocal stem, or near-zero confidence.
        if voiced_fraction(rms, threshold, start, end) < 0.2 or probability < 0.05:
            continue
        whisper_words.append({"word": word_str, "clean": clean, "start": round(start, 3), "end": round(end, 3)})
    whisper_words = drop_repetition_loops(whisper_words)
    whisper_words.sort(key=lambda w: w["start"])

    notify(80, "Alinhando versos e palavras com a melodia...")
    user_tokens = []
    for line_idx, line in enumerate(lines):
        for w_pos, w in enumerate(line.split()):
            clean = clean_word(w)
            if clean:
                user_tokens.append({"line_idx": line_idx, "word_pos": w_pos, "raw": w, "clean": clean})

    # 3. Global monotonic DP alignment (soft phonetic match), then per-line sanity.
    token_matches = align_tokens_dp(user_tokens, whisper_words)
    line_matches: Dict[int, Dict[int, Dict[str, Any]]] = {i: {} for i in range(len(lines))}
    for u_idx, w_word in token_matches.items():
        line_matches[user_tokens[u_idx]["line_idx"]][user_tokens[u_idx]["word_pos"]] = w_word

    aligned_lines = []
    prev_start = -1.0
    for line_idx, line in enumerate(lines):
        words_in_line = line.split()
        matched_dict = consistent_chain(line_matches[line_idx])
        # One isolated common word is not enough evidence for a whole line.
        # One isolated common word is not enough evidence for a whole line.
        strong = [w for p, w in matched_dict.items() if len(clean_word(words_in_line[p])) >= 4]
        if not matched_dict or (len(matched_dict) == 1 and not strong and len(words_in_line) > 2):
            matched_dict = {}
        if matched_dict:
            first_pos = min(matched_dict)
            last_pos = max(matched_dict)
            first_w_start = matched_dict[first_pos]["start"]
            # Lines must move forward in time.
            if first_w_start <= prev_start + 0.2:
                matched_dict = {}
        if matched_dict:
            est_start = first_w_start - first_pos * 0.32
            start_t = refine_onset(audio, max(est_start, prev_start + 0.2), search_before_s=0.4, search_after_s=0.12)
            end_t = matched_dict[last_pos]["end"] + (len(words_in_line) - 1 - last_pos) * 0.32
            if end_t <= start_t:
                end_t = start_t + max(0.8, len(words_in_line) * 0.3)
            prev_start = start_t
            aligned_lines.append({"line": line, "start": start_t, "end": end_t, "words": words_in_line, "matched_dict": matched_dict})
        else:
            aligned_lines.append({"line": line, "start": None, "end": None, "words": words_in_line, "matched_dict": {}})

    # 4. Lines Whisper did not hear go onto the voiced audio between their neighbours,
    #    proportionally to their syllables (not evenly over silences).
    total = len(audio) / SR
    i = 0
    while i < len(aligned_lines):
        if aligned_lines[i]["start"] is not None:
            i += 1
            continue
        j = i
        while j < len(aligned_lines) and aligned_lines[j]["start"] is None:
            j += 1
        gap_start = aligned_lines[i - 1]["end"] if i > 0 else 0.0
        gap_end = aligned_lines[j]["start"] if j < len(aligned_lines) else total
        voiced = [(max(a, gap_start), min(b, gap_end)) for a, b in regions if b > gap_start and a < gap_end]
        voiced = [(a, b) for a, b in voiced if b - a > 0.05] or [(gap_start, max(gap_start + 0.5, gap_end))]
        voiced_total = sum(b - a for a, b in voiced)
        weights = [max(1, sum(estimate_syllables(w) for w in aligned_lines[k]["words"])) for k in range(i, j)]

        def at(position: float) -> float:
            for a, b in voiced:
                if position <= b - a:
                    return a + position
                position -= b - a
            return voiced[-1][1]

        cursor = 0.0
        for k, weight in zip(range(i, j), weights):
            share = voiced_total * weight / sum(weights)
            aligned_lines[k]["start"] = at(cursor)
            aligned_lines[k]["end"] = at(cursor + share * 0.95)
            cursor += share
        i = j

    # 5. Lines stay in lyric order (never start before the previous one).
    for k in range(1, len(aligned_lines)):
        prev_item, item = aligned_lines[k - 1], aligned_lines[k]
        if item["start"] < prev_item["start"] + 0.25:
            shift = prev_item["start"] + 0.25 - item["start"]
            item["start"] += shift
            item["end"] = max(item["end"] + shift, item["start"] + 0.5)

    # 6. A line ends before the next starts, and never runs on through a silence.
    for k, item in enumerate(aligned_lines):
        if k + 1 < len(aligned_lines):
            item["end"] = min(item["end"], aligned_lines[k + 1]["start"] - 0.05)
        last_voiced = item["start"]
        for a, b in regions:
            if a < item["end"] and b > item["start"]:
                last_voiced = max(last_voiced, min(b, item["end"]))
        if last_voiced > item["start"] + 0.3:
            item["end"] = min(item["end"], last_voiced + 0.15)
        if item["end"] <= item["start"]:
            item["end"] = item["start"] + 0.5

    word_timings_array: List[Dict[str, Any]] = []
    lyric_line_ends: List[int] = []
    lrc_lines: List[str] = []
    lead_voice_rows: List[Dict[str, Any]] = []

    for line_idx, item in enumerate(aligned_lines):
        start_s = item["start"]
        end_s = item["end"]
        start_ms = int(start_s * 1000)
        end_ms = int(end_s * 1000)
        lyric_line_ends.append(end_ms)
        lrc_lines.append(f"{fmt_lrc(start_s)}{item['line']}")

        words = item["words"]
        matched_dict = item["matched_dict"]
        line_word_cues = []

        # Smooth syllable-weighted interpolation for all words in line
        word_syllables = [estimate_syllables(w) for w in words]
        total_syllables = sum(word_syllables)

        prev_w_end = start_s
        for w_pos, w_text in enumerate(words):
            if w_pos in matched_dict:
                w_start = matched_dict[w_pos]["start"]
                w_end = matched_dict[w_pos]["end"]
                # For first word, ensure start snaps to line start onset
                if w_pos == 0:
                    w_start = start_s
                if w_start < prev_w_end:
                    w_start = prev_w_end
                if w_end <= w_start:
                    w_end = w_start + max(0.2, word_syllables[w_pos] * 0.18)
            else:
                next_w_start = end_s
                for n_pos in range(w_pos + 1, len(words)):
                    if n_pos in matched_dict:
                        next_w_start = matched_dict[n_pos]["start"]
                        break

                rem_syllables = sum(word_syllables[k] for k in range(w_pos, len(words)) if k not in matched_dict)
                rem_syllables = max(1, rem_syllables)
                available_time = max(0.2, next_w_start - prev_w_end)
                duration_slice = available_time * (word_syllables[w_pos] / rem_syllables)

                w_start = prev_w_end
                w_end = min(end_s, w_start + duration_slice)
                if w_end <= w_start:
                    w_end = w_start + 0.2

            prev_w_end = w_end
            line_word_cues.append({
                "word": w_text,
                "start": round(w_start, 3),
                "end": round(w_end, 3),
                "index": w_pos
            })

        word_timings_array.append({
            "lineIndex": line_idx,
            "words": line_word_cues
        })

        lead_voice_rows.append({
            "id": f"lead-{line_idx}",
            "text": item["line"],
            "time": start_ms,
            "end": end_ms,
            "words": line_word_cues
        })

    notify(100, "Sincronização concluída com sucesso!")

    return {
        "syncedLyrics": "\n".join(lrc_lines),
        "plainLyrics": "\n".join(lines),
        "wordTimings": word_timings_array,
        "lyricLineEnds": lyric_line_ends,
        "lyricVoices": {
            "version": 1,
            "lead": lead_voice_rows,
            "parallel": [],
            "backing": []
        },
        "phrasesCount": len(aligned_lines),
        "provider": "VoxStage · Whisper AI Local"
    }
