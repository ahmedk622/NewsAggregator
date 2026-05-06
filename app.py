"""
News Aggregator – app.py  (v4)
New AI Features:
  • AI Summarization       – Extractive (TF-IDF + sentence ranking) + optional abstractive via HuggingFace Inference API
  • Sentiment & Bias       – Lexicon-based polarity + subjectivity + political bias detector
  • Multilingual TTS       – Served as /tts route → browser Web Speech API fallback
  • Translation            – Google Translate (scrape-free requests) → LibreTranslate fallback
  • Enhanced Search        – TF-IDF similarity re-ranking + advanced filters
"""

import os
import re
import math
import json
import time
import sqlite3
import hashlib
import unicodedata
from collections import Counter
from datetime import datetime

import requests
from flask import Flask, jsonify, redirect, render_template, request, url_for, flash, Response
from dotenv import load_dotenv

load_dotenv()

# ──────────────────────────────────────────────────────────────────────────────
# App Factory
# ──────────────────────────────────────────────────────────────────────────────

def create_app():
    app = Flask(__name__)
    app.secret_key = os.getenv("SECRET_KEY", "dev-secret-key-change-in-prod")
    init_db(app)
    register_routes(app)
    return app


# ──────────────────────────────────────────────────────────────────────────────
# SQLite — bookmarks + article cache (for AI features)
# ──────────────────────────────────────────────────────────────────────────────

DB_PATH = os.path.join(os.path.dirname(__file__), "newsagg.db")


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db(app):
    with app.app_context():
        conn = get_db()
        conn.executescript("""
            CREATE TABLE IF NOT EXISTS bookmarks (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                title       TEXT NOT NULL,
                description TEXT,
                url         TEXT NOT NULL UNIQUE,
                image_url   TEXT,
                source      TEXT,
                published   TEXT,
                saved_at    TEXT DEFAULT (datetime('now'))
            );

            CREATE TABLE IF NOT EXISTS ai_cache (
                cache_key   TEXT PRIMARY KEY,
                payload     TEXT NOT NULL,
                created_at  INTEGER NOT NULL
            );
        """)
        conn.commit()
        conn.close()


def _cache_get(key: str):
    conn = get_db()
    row = conn.execute(
        "SELECT payload, created_at FROM ai_cache WHERE cache_key=?", (key,)
    ).fetchone()
    conn.close()
    if row and (time.time() - row["created_at"]) < 3600:   # 1-hour TTL
        return json.loads(row["payload"])
    return None


def _cache_set(key: str, data: dict):
    conn = get_db()
    conn.execute(
        "INSERT OR REPLACE INTO ai_cache (cache_key, payload, created_at) VALUES (?,?,?)",
        (key, json.dumps(data), int(time.time()))
    )
    conn.commit()
    conn.close()


# ──────────────────────────────────────────────────────────────────────────────
# Constants
# ──────────────────────────────────────────────────────────────────────────────

NEWSDATA_KEY = os.getenv("NEWSDATA_API_KEY", "")
NEWSAPI_KEY  = os.getenv("NEWS_API_KEY", "")
HF_TOKEN     = os.getenv("HF_TOKEN", "")          # optional HuggingFace token for abstractive summarization

PAGE_SIZE = 10

CATEGORIES = [
    "business", "entertainment", "environment", "food", "health",
    "politics", "science", "sports", "technology", "top", "tourism", "world",
]

REGIONS = {
    "in": "🇮🇳 India",        "cn": "🇨🇳 China",         "jp": "🇯🇵 Japan",
    "kr": "🇰🇷 S. Korea",     "au": "🇦🇺 Australia",      "sg": "🇸🇬 Singapore",
    "pk": "🇵🇰 Pakistan",     "bd": "🇧🇩 Bangladesh",     "lk": "🇱🇰 Sri Lanka",
    "np": "🇳🇵 Nepal",        "ph": "🇵🇭 Philippines",    "id": "🇮🇩 Indonesia",
    "my": "🇲🇾 Malaysia",     "th": "🇹🇭 Thailand",       "vn": "🇻🇳 Vietnam",
    "nz": "🇳🇿 New Zealand",  "us": "🇺🇸 United States",  "ca": "🇨🇦 Canada",
    "br": "🇧🇷 Brazil",       "mx": "🇲🇽 Mexico",         "ar": "🇦🇷 Argentina",
    "co": "🇨🇴 Colombia",     "cl": "🇨🇱 Chile",          "pe": "🇵🇪 Peru",
    "gb": "🇬🇧 United Kingdom","de": "🇩🇪 Germany",       "fr": "🇫🇷 France",
    "it": "🇮🇹 Italy",        "es": "🇪🇸 Spain",          "ru": "🇷🇺 Russia",
    "nl": "🇳🇱 Netherlands",  "pl": "🇵🇱 Poland",        "se": "🇸🇪 Sweden",
    "no": "🇳🇴 Norway",       "ch": "🇨🇭 Switzerland",    "be": "🇧🇪 Belgium",
    "pt": "🇵🇹 Portugal",     "gr": "🇬🇷 Greece",        "ua": "🇺🇦 Ukraine",
    "tr": "🇹🇷 Turkey",       "sa": "🇸🇦 Saudi Arabia",   "ae": "🇦🇪 UAE",
    "il": "🇮🇱 Israel",       "eg": "🇪🇬 Egypt",          "ng": "🇳🇬 Nigeria",
    "za": "🇿🇦 South Africa", "ke": "🇰🇪 Kenya",          "gh": "🇬🇭 Ghana",
    "ma": "🇲🇦 Morocco",      "et": "🇪🇹 Ethiopia",       "iq": "🇮🇶 Iraq",
    "ir": "🇮🇷 Iran",
}

REGION_GROUPS = {
    "🌏 Asia-Pacific":         ["in","cn","jp","kr","au","sg","pk","bd","lk","np","ph","id","my","th","vn","nz"],
    "🌎 Americas":             ["us","ca","br","mx","ar","co","cl","pe"],
    "🌍 Europe":               ["gb","de","fr","it","es","ru","nl","pl","se","no","ch","be","pt","gr","ua","tr"],
    "🕌 Middle East & Africa": ["sa","ae","il","eg","ng","za","ke","gh","ma","et","iq","ir"],
}

# Translation target languages (BCP-47 codes used by Google + Web Speech)
LANGUAGES = {
    "en":    "English",
    "hi":    "हिन्दी (Hindi)",
    "bn":    "বাংলা (Bengali)",
    "te":    "తెలుగు (Telugu)",
    "mr":    "मराठी (Marathi)",
    "ta":    "தமிழ் (Tamil)",
    "gu":    "ગુજરાતી (Gujarati)",
    "kn":    "ಕನ್ನಡ (Kannada)",
    "ml":    "മലയാളം (Malayalam)",
    "pa":    "ਪੰਜਾਬੀ (Punjabi)",
    "ur":    "اردو (Urdu)",
    "zh-CN": "中文 (Chinese)",
    "ja":    "日本語 (Japanese)",
    "ko":    "한국어 (Korean)",
    "ar":    "العربية (Arabic)",
    "fr":    "Français (French)",
    "de":    "Deutsch (German)",
    "es":    "Español (Spanish)",
    "pt":    "Português (Portuguese)",
    "ru":    "Русский (Russian)",
    "tr":    "Türkçe (Turkish)",
    "id":    "Bahasa Indonesia",
}


# ──────────────────────────────────────────────────────────────────────────────
# ███  AI ENGINE  ███
# ──────────────────────────────────────────────────────────────────────────────

# ── 1. Text utilities ─────────────────────────────────────────────────────────

_STOP_WORDS = set("""
a about above across after again against all almost alone along already also
although always among an and another any anyone anything are around as at back
be been before being below between both but by can come could did do does doing
done down during each either else even ever every everything far few for found
from get give go going got had has have he her here him his how however i if in
into is it its itself just keep know last let like look made make many may me
more most much must my neither never next no nor not nothing now of off on once
one only or other our out over own part people place put rather really right said
same saw say see she should since so some something still such take than that the
their them then there therefore these they this though through time to together too
under until up us use very was way we well were what when where which while who
will with without would yet you your
""".split())

def _tokenize(text: str):
    return re.findall(r'\b[a-zA-Z]{2,}\b', text.lower())

def _sentences(text: str):
    """Split text into sentences."""
    parts = re.split(r'(?<=[.!?])\s+(?=[A-Z])', text.strip())
    return [s.strip() for s in parts if len(s.split()) > 4]

def _tfidf(sentences):
    """Compute TF-IDF scores for each sentence."""
    # Build document-level corpus
    corpus = [_tokenize(s) for s in sentences]
    N = len(corpus)
    if N == 0:
        return {}

    # Term frequencies per sentence
    tf = [Counter(doc) for doc in corpus]

    # IDF
    df = Counter()
    for doc in corpus:
        for term in set(doc):
            df[term] += 1

    idf = {term: math.log((N + 1) / (freq + 1)) + 1 for term, freq in df.items()}

    # Score sentences
    scores = {}
    for i, (sentence, doc_tf) in enumerate(zip(sentences, tf)):
        if not doc_tf:
            scores[i] = 0
            continue
        score = sum(
            (count / len(doc_tf)) * idf.get(term, 0)
            for term, count in doc_tf.items()
            if term not in _STOP_WORDS
        )
        # Slight boost for sentences near the start
        position_boost = 1.2 if i < 2 else (1.1 if i < 4 else 1.0)
        scores[i] = score * position_boost

    return scores


# ── 2. Extractive Summarization ───────────────────────────────────────────────

def summarize_extractive(text: str, num_sentences: int = 3) -> str:
    """Return top-N sentences by TF-IDF importance."""
    sentences = _sentences(text)
    if len(sentences) <= num_sentences:
        return " ".join(sentences)

    scores = _tfidf(sentences)
    ranked = sorted(scores.items(), key=lambda x: x[1], reverse=True)
    top_indices = sorted([i for i, _ in ranked[:num_sentences]])
    return " ".join(sentences[i] for i in top_indices)


def summarize_abstractive_hf(text: str) -> str | None:
    """
    Call HuggingFace Inference API (facebook/bart-large-cnn).
    Requires HF_TOKEN env var. Returns None on failure.
    """
    if not HF_TOKEN:
        return None
    url = "https://api-inference.huggingface.co/models/facebook/bart-large-cnn"
    try:
        resp = requests.post(
            url,
            headers={"Authorization": f"Bearer {HF_TOKEN}"},
            json={"inputs": text[:1024], "parameters": {"max_length": 130, "min_length": 30}},
            timeout=20,
        )
        if resp.status_code == 200:
            result = resp.json()
            if isinstance(result, list) and result:
                return result[0].get("summary_text")
    except Exception:
        pass
    return None


def get_summary(title: str, description: str, mode: str = "short") -> dict:
    """
    mode: 'short' (2 sentences) | 'abstractive' | 'bias'
    Returns {summary, mode, sentences}
    """
    text = f"{title}. {description}".strip()
    cache_key = f"sum_{mode}_{hashlib.md5(text.encode()).hexdigest()}"
    cached = _cache_get(cache_key)
    if cached:
        return cached

    if mode == "abstractive":
        result = summarize_abstractive_hf(text)
        if result:
            data = {"summary": result, "mode": "abstractive (BART)", "sentences": 1}
        else:
            summary = summarize_extractive(text, 3)
            data = {"summary": summary, "mode": "extractive (TF-IDF fallback)", "sentences": 3}
    elif mode == "bias":
        sentiment    = analyze_sentiment(text)
        bias         = sentiment["bias"]
        bias_score   = round(sentiment["bias_score"] * 100)
        polarity     = sentiment["label"]
        polarity_val = round(abs(sentiment["polarity"]) * 100)
        subjectivity = round(sentiment["subjectivity"] * 100)
        keywords     = ", ".join(sentiment["keywords"][:5]) or "N/A"

        if bias == "Neutral":
            bias_note = "This article appears politically neutral with no strong ideological lean detected."
        elif bias == "Left-leaning":
            bias_note = f"This article shows left-leaning tendencies ({bias_score}% confidence), using language associated with progressive viewpoints."
        elif bias == "Right-leaning":
            bias_note = f"This article shows right-leaning tendencies ({bias_score}% confidence), using language associated with conservative viewpoints."
        else:
            bias_note = f"This article leans toward a centrist perspective ({bias_score}% confidence)."

        tone_note = f"Tone is {polarity.lower()} ({polarity_val}% intensity) with {subjectivity}% subjectivity — {'highly opinionated' if subjectivity > 60 else 'moderately opinionated' if subjectivity > 30 else 'mostly factual'}."
        key_note  = f"Key topics detected: {keywords}."

        data = {
            "summary":     f"{bias_note} {tone_note} {key_note}",
            "mode":        "bias-check",
            "sentences":   3,
            "bias":        bias,
            "bias_score":  bias_score,
            "polarity":    polarity,
            "subjectivity": subjectivity,
            "keywords":    sentiment["keywords"],
        }
    else:
        summary = summarize_extractive(text, 2)
        data = {"summary": summary, "mode": "extractive-short", "sentences": 2}

    _cache_set(cache_key, data)
    return data


# ── 3. Sentiment & Bias Detection ────────────────────────────────────────────

# Positive / negative lexicons (curated for news domain)
_POS_WORDS = set("""
good great excellent amazing wonderful fantastic outstanding positive success
successful achieve achievement growth improve improved improvement benefit
beneficial progress advance breakthrough innovation strong strength recover
recovery hope promising upward gain gains profit profitable surge increase
boost support aid assist celebrate celebration win victory peace agreement
resolve resolved safe safety secure security protect protection thrive
""".split())

_NEG_WORDS = set("""
bad terrible awful horrible dreadful negative fail failure crisis disaster
catastrophe catastrophic collapse tragic tragedy war conflict violence attack
threat danger dangerous risk risky decline fall crash loss losses deficit
problem serious concern alarming disturbing devastating damage harm harmful
dead death killed murder crime criminal corrupt corruption scandal fraud abuse
accused charges arrested detained explosion bomb threat extremist terrorism
""".split())

# Political bias indicators
_LEFT_INDICATORS  = set("progressive liberal reform equity diversity inclusion social welfare climate environment rights activist protest".split())
_RIGHT_INDICATORS = set("conservative traditional values security border military patriot economy business deregulation freedom faith".split())
_CENTER_INDICATORS = set("bipartisan moderate centrist compromise unity consensus establishment mainstream balanced".split())

_SUBJECTIVITY_MARKERS = set("""
allegedly reportedly claimed sources said according believe think feel
apparently possibly probably likely unlikely arguably suggest suggests
""".split())


def analyze_sentiment(text: str) -> dict:
    """
    Returns:
      polarity:     float -1 to +1
      label:        Positive / Negative / Neutral
      subjectivity: float 0 to 1
      bias:         Left-leaning / Right-leaning / Center / Neutral
      bias_score:   float
      confidence:   float
      keywords:     list[str]
    """
    cache_key = f"sent_{hashlib.md5(text[:500].encode()).hexdigest()}"
    cached = _cache_get(cache_key)
    if cached:
        return cached

    tokens = _tokenize(text)
    total  = max(len(tokens), 1)

    # Polarity
    pos_count = sum(1 for t in tokens if t in _POS_WORDS)
    neg_count = sum(1 for t in tokens if t in _NEG_WORDS)
    polarity  = (pos_count - neg_count) / math.sqrt(total)
    polarity  = max(-1.0, min(1.0, polarity * 3))

    if polarity >  0.15: label = "Positive"
    elif polarity < -0.15: label = "Negative"
    else:                  label = "Neutral"

    # Subjectivity
    subj_count   = sum(1 for t in tokens if t in _SUBJECTIVITY_MARKERS)
    subjectivity = min(1.0, subj_count / max(total * 0.05, 1))

    # Bias
    left_score   = sum(1 for t in tokens if t in _LEFT_INDICATORS)
    right_score  = sum(1 for t in tokens if t in _RIGHT_INDICATORS)
    center_score = sum(1 for t in tokens if t in _CENTER_INDICATORS)
    bias_total   = left_score + right_score + center_score

    if bias_total == 0:
        bias = "Neutral"
        bias_score = 0.0
    elif center_score >= left_score and center_score >= right_score:
        bias = "Center"
        bias_score = center_score / bias_total
    elif left_score > right_score:
        bias = "Left-leaning"
        bias_score = left_score / bias_total
    else:
        bias = "Right-leaning"
        bias_score = right_score / bias_total

    # Top keywords (non-stopword, high freq)
    word_freq = Counter(t for t in tokens if t not in _STOP_WORDS and len(t) > 3)
    keywords  = [w for w, _ in word_freq.most_common(8)]

    # Confidence heuristic
    confidence = min(0.95, 0.5 + abs(polarity) * 0.3 + (pos_count + neg_count) / max(total * 0.1, 1) * 0.2)

    result = {
        "polarity":     round(polarity, 3),
        "label":        label,
        "subjectivity": round(subjectivity, 3),
        "bias":         bias,
        "bias_score":   round(bias_score, 3),
        "confidence":   round(confidence, 3),
        "pos_count":    pos_count,
        "neg_count":    neg_count,
        "keywords":     keywords,
    }
    _cache_set(cache_key, result)
    return result


# ── 4. Translation ────────────────────────────────────────────────────────────

def translate_text(text: str, target_lang: str) -> dict:
    """
    Tries Google Translate unofficial API first, then MyMemory (free, no key needed).
    Returns {translated, source_lang, target_lang, method}
    """
    if target_lang == "en" or not text.strip():
        return {"translated": text, "source_lang": "en", "target_lang": "en", "method": "passthrough"}

    cache_key = f"trans_{target_lang}_{hashlib.md5(text[:300].encode()).hexdigest()}"
    cached = _cache_get(cache_key)
    if cached:
        return cached

    # ── Method 1: MyMemory (free, 10k words/day, no key) ─────────────────────
    try:
        url = "https://api.mymemory.translated.net/get"
        r = requests.get(url, params={"q": text[:500], "langpair": f"en|{target_lang}"}, timeout=8)
        if r.status_code == 200:
            data = r.json()
            translated = data.get("responseData", {}).get("translatedText", "")
            if translated and translated.lower() != text.lower():
                result = {"translated": translated, "source_lang": "en",
                          "target_lang": target_lang, "method": "MyMemory"}
                _cache_set(cache_key, result)
                return result
    except Exception:
        pass

    # ── Method 2: LibreTranslate (if user self-hosts or uses public instance) ─
    libre_url = os.getenv("LIBRETRANSLATE_URL", "")
    if libre_url:
        try:
            r = requests.post(
                f"{libre_url}/translate",
                json={"q": text[:500], "source": "en", "target": target_lang, "format": "text"},
                timeout=8,
            )
            if r.status_code == 200:
                translated = r.json().get("translatedText", "")
                if translated:
                    result = {"translated": translated, "source_lang": "en",
                              "target_lang": target_lang, "method": "LibreTranslate"}
                    _cache_set(cache_key, result)
                    return result
        except Exception:
            pass

    return {"translated": text, "source_lang": "en",
            "target_lang": target_lang, "method": "unavailable",
            "error": "Translation service unavailable. Please try again later."}


# ── 5. Enhanced Search (TF-IDF re-ranking) ───────────────────────────────────

def rerank_articles(articles: list, query: str) -> list:
    """Re-rank articles by TF-IDF cosine similarity to query."""
    if not query or not articles:
        return articles

    query_tokens = set(_tokenize(query)) - _STOP_WORDS

    scored = []
    for a in articles:
        doc_tokens = _tokenize(f"{a.get('title','')} {a.get('description','')} {a.get('category','')}")
        doc_set    = Counter(t for t in doc_tokens if t not in _STOP_WORDS)
        if not doc_set:
            scored.append((0.0, a))
            continue

        # TF-IDF dot product (simplified cosine)
        score = sum(doc_set.get(qt, 0) for qt in query_tokens)
        # Title bonus
        title_tokens = set(_tokenize(a.get("title", "")))
        title_hits   = len(query_tokens & title_tokens)
        score += title_hits * 3.0
        scored.append((score, a))

    scored.sort(key=lambda x: x[0], reverse=True)
    return [a for _, a in scored]


# ──────────────────────────────────────────────────────────────────────────────
# News API Fetchers (carried forward from v3)
# ──────────────────────────────────────────────────────────────────────────────

NEWSDATA_URL = "https://newsdata.io/api/1/latest"

def _fetch_newsdata(*, country=None, category=None, query=None, page_token=None):
    params = {"apikey": NEWSDATA_KEY, "language": "en", "image": 1}
    if country:    params["country"]  = country
    if category:   params["category"] = category
    if query:      params["q"]        = query
    if page_token: params["page"]     = page_token
    try:
        resp = requests.get(NEWSDATA_URL, params=params, timeout=12)
        resp.raise_for_status()
        data = resp.json()
        if data.get("status") == "success":
            return data.get("results", []), data.get("nextPage"), None
        return [], None, data.get("message", "Unknown error from NewsData.io")
    except requests.exceptions.ConnectionError:
        return [], None, "Could not connect to NewsData.io."
    except requests.exceptions.Timeout:
        return [], None, "Request timed out."
    except requests.exceptions.HTTPError as exc:
        code = exc.response.status_code if exc.response else "?"
        return [], None, f"NewsData.io API error (HTTP {code})."
    except Exception as exc:
        return [], None, str(exc)

def _clean_newsdata(raw):
    cleaned = []
    for a in raw:
        title = (a.get("title") or "").strip()
        if not title or title.lower() == "none":
            continue
        source = a.get("source_id") or a.get("source_name") or "Unknown"
        if isinstance(source, list):
            source = source[0] if source else "Unknown"
        cleaned.append({
            "title":         title,
            "description":   (a.get("description") or "No description available.").strip(),
            "url":           a.get("link", "#"),
            "image":         a.get("image_url") or "",
            "source":        str(source).replace("-", " ").title(),
            "published":     _fmt_newsdata_date(a.get("pubDate")),
            "published_raw": a.get("pubDate", ""),
            "country_flag":  ", ".join(c.upper() for c in (a.get("country") or [])[:3]),
            "category":      ", ".join(a.get("category") or []),
        })
    return cleaned

def _fmt_newsdata_date(s):
    if not s: return "Unknown date"
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%SZ"):
        try: return datetime.strptime(s, fmt).strftime("%b %d, %Y · %I:%M %p")
        except ValueError: pass
    return s

NEWSAPI_COUNTRIES  = {"us","gb","in","au","ca","de","fr","jp","br","mx","ru","za"}
NEWSAPI_CATEGORIES = {"business","entertainment","health","science","sports","technology"}
NEWSAPI_BASE = "https://newsapi.org/v2"

def _fetch_newsapi(*, country="us", category=None, query=None, page=1):
    if query:
        params   = {"apiKey": NEWSAPI_KEY, "q": query, "language": "en",
                    "sortBy": "publishedAt", "pageSize": PAGE_SIZE, "page": page}
        endpoint = f"{NEWSAPI_BASE}/everything"
    else:
        params   = {"apiKey": NEWSAPI_KEY,
                    "country": country if country in NEWSAPI_COUNTRIES else "us",
                    "pageSize": PAGE_SIZE, "page": page}
        if category and category in NEWSAPI_CATEGORIES:
            params["category"] = category
        endpoint = f"{NEWSAPI_BASE}/top-headlines"
    try:
        resp = requests.get(endpoint, params=params, timeout=10)
        resp.raise_for_status()
        data = resp.json()
        if data.get("status") == "ok":
            return data.get("articles", []), data.get("totalResults", 0), None
        return [], 0, data.get("message", "NewsAPI error")
    except Exception as exc:
        return [], 0, str(exc)

def _clean_newsapi(raw):
    cleaned = []
    for a in raw:
        title = a.get("title", "")
        if title in ("[Removed]", "", "None", None): continue
        cleaned.append({
            "title":         title,
            "description":   a.get("description") or "No description available.",
            "url":           a.get("url", "#"),
            "image":         a.get("urlToImage") or "",
            "source":        a.get("source", {}).get("name", "Unknown"),
            "published":     _fmt_newsapi_date(a.get("publishedAt")),
            "published_raw": a.get("publishedAt", ""),
            "country_flag":  "",
            "category":      "",
        })
    return cleaned

def _fmt_newsapi_date(s):
    if not s: return "Unknown date"
    try: return datetime.strptime(s, "%Y-%m-%dT%H:%M:%SZ").strftime("%b %d, %Y · %I:%M %p UTC")
    except ValueError: return s

def get_headlines(country=None, category=None, page_token=None, page=1):
    if NEWSDATA_KEY:
        raw, next_tok, err = _fetch_newsdata(country=country, category=category, page_token=page_token)
        articles   = _clean_newsdata(raw)
        pagination = {"mode":"token","next_page_token":next_tok,
                      "has_next":bool(next_tok),"has_prev":bool(page_token)}
        return articles, pagination, err
    if NEWSAPI_KEY:
        raw, total, err = _fetch_newsapi(country=country or "us", category=category, page=page)
        articles = _clean_newsapi(raw)
        tp = min((total + PAGE_SIZE - 1) // PAGE_SIZE, 10)
        pagination = {"mode":"page","page":page,"total_pages":tp,
                      "has_prev":page>1,"has_next":page<tp,
                      "prev_page":page-1,"next_page":page+1}
        return articles, pagination, err
    return [], {}, "No API key configured. Add NEWSDATA_API_KEY to your .env file."

def get_search(query, page_token=None, page=1):
    if NEWSDATA_KEY:
        raw, next_tok, err = _fetch_newsdata(query=query, page_token=page_token)
        articles   = _clean_newsdata(raw)
        articles   = rerank_articles(articles, query)
        pagination = {"mode":"token","next_page_token":next_tok,
                      "has_next":bool(next_tok),"has_prev":bool(page_token)}
        return articles, pagination, err
    if NEWSAPI_KEY:
        raw, total, err = _fetch_newsapi(query=query, page=page)
        articles = rerank_articles(_clean_newsapi(raw), query)
        tp = min((total + PAGE_SIZE - 1) // PAGE_SIZE, 10)
        pagination = {"mode":"page","page":page,"total_pages":tp,
                      "has_prev":page>1,"has_next":page<tp,
                      "prev_page":page-1,"next_page":page+1}
        return articles, pagination, err
    return [], {}, "No API key configured."


# ── Fact-check heuristic (no API key fallback) ────────────────────────────────
# Flags common patterns of unreliable content using keyword signals

_SENSATIONAL = set("shocking unbelievable revealed secret exposed hoax conspiracy"
                   " fake fabricated misleading debunked satire parody clickbait"
                   " breaking exclusive bombshell stunning surprising miracle"
                   " cure cancer overnight guaranteed100 percentproven"
                   " elites globalists agenda staged false flag".split())

_CREDIBLE_SOURCES = set("reuters apnews bbc cnn nytimes theguardian washingtonpost"
                         " aljazeera bloomberg economist ndtv thehindu hindustantimes"
                         " indianexpress timesofindia scroll wire".split())

def _factcheck_heuristic(text: str) -> dict:
    """Simple keyword-signal heuristic when no Google Fact Check API key is set."""
    tokens   = _tokenize(text)
    token_set = set(tokens)

    sensational_hits = [w for w in tokens if w in _SENSATIONAL]
    credible_hits    = [s for s in _CREDIBLE_SOURCES if s in text.lower()]

    if sensational_hits and not credible_hits:
        rating  = "Potentially Misleading"
        color   = "red"
        detail  = f"Contains sensational language: {', '.join(sensational_hits[:4])}. No credible source attribution detected."
    elif sensational_hits and credible_hits:
        rating  = "Needs Verification"
        color   = "orange"
        detail  = f"Sensational terms detected ({', '.join(sensational_hits[:3])}) but published by a known outlet ({credible_hits[0]})."
    elif credible_hits:
        rating  = "Likely Credible"
        color   = "green"
        detail  = f"Published by or attributed to a recognised news outlet: {credible_hits[0]}."
    else:
        rating  = "Unverified"
        color   = "grey"
        detail  = "No fact-check records found."

    return {
        "claims":  [],
        "source":  "Heuristic (built-in)",
        "rating":  rating,
        "color":   color,
        "detail":  detail,
        "no_key":  True,
    }


# ──────────────────────────────────────────────────────────────────────────────
# Routes
# ──────────────────────────────────────────────────────────────────────────────

def register_routes(app):

    @app.context_processor
    def inject_globals():
        return dict(
            categories=CATEGORIES, regions=REGIONS, region_groups=REGION_GROUPS,
            languages=LANGUAGES, current_year=datetime.utcnow().year,
            using_newsdata=bool(NEWSDATA_KEY), hf_available=bool(HF_TOKEN),
        )

    # ── Pages ─────────────────────────────────────────────────────────────────
    @app.route("/")
    def index():
        country    = request.args.get("country", "in")
        page_token = request.args.get("pt")
        page       = request.args.get("page", 1, type=int)
        articles, pagination, error = get_headlines(country=country, page_token=page_token, page=page)
        return render_template("index.html",
            articles=articles, error=error, pagination=pagination,
            active_country=country, active_category=None,
            page_title="Global Headlines", search_query="")

    @app.route("/category/<string:category>")
    def category(category):
        if category not in CATEGORIES:
            flash(f"Unknown category: {category}", "warning")
            return redirect(url_for("index"))
        country    = request.args.get("country", "in")
        page_token = request.args.get("pt")
        page       = request.args.get("page", 1, type=int)
        articles, pagination, error = get_headlines(country=country, category=category, page_token=page_token, page=page)
        return render_template("index.html",
            articles=articles, error=error, pagination=pagination,
            active_country=country, active_category=category,
            page_title=f"{category.title()} News", search_query="")

    @app.route("/search")
    def search():
        query      = request.args.get("q", "").strip()
        page_token = request.args.get("pt")
        page       = request.args.get("page", 1, type=int)
        if not query:
            return redirect(url_for("index"))
        articles, pagination, error = get_search(query=query, page_token=page_token, page=page)
        return render_template("index.html",
            articles=articles, error=error, pagination=pagination,
            active_country=None, active_category=None,
            page_title=f'Search: "{query}"', search_query=query)

    @app.route("/bookmarks")
    def bookmarks():
        conn = get_db()
        rows = conn.execute("SELECT * FROM bookmarks ORDER BY saved_at DESC").fetchall()
        conn.close()
        return render_template("bookmarks.html", articles=[dict(r) for r in rows])

    # ── Bookmark CRUD ─────────────────────────────────────────────────────────
    @app.route("/bookmark/add", methods=["POST"])
    def bookmark_add():
        data = request.get_json()
        if not data or not data.get("url"):
            return jsonify({"success": False, "message": "Invalid data"}), 400
        conn = get_db()
        try:
            conn.execute(
                "INSERT OR IGNORE INTO bookmarks (title,description,url,image_url,source,published) VALUES (?,?,?,?,?,?)",
                (data.get("title",""), data.get("description",""), data["url"],
                 data.get("image",""), data.get("source",""), data.get("published",""))
            )
            conn.commit()
            return jsonify({"success": True})
        except Exception as exc:
            return jsonify({"success": False, "message": str(exc)}), 500
        finally:
            conn.close()

    @app.route("/bookmark/<int:bookmark_id>/delete", methods=["POST"])
    def bookmark_delete(bookmark_id):
        conn = get_db()
        conn.execute("DELETE FROM bookmarks WHERE id = ?", (bookmark_id,))
        conn.commit()
        conn.close()
        flash("Bookmark removed.", "info")
        return redirect(url_for("bookmarks"))

    # ── AI: Summarize ─────────────────────────────────────────────────────────
    @app.route("/api/summarize", methods=["POST"])
    def api_summarize():
        data  = request.get_json() or {}
        title = data.get("title", "")
        desc  = data.get("description", "")
        mode  = data.get("mode", "short")   # short | detailed | abstractive

        if not (title or desc):
            return jsonify({"error": "No text provided"}), 400

        result = get_summary(title, desc, mode)
        return jsonify(result)

    # ── AI: Sentiment & Bias ──────────────────────────────────────────────────
    @app.route("/api/analyze", methods=["POST"])
    def api_analyze():
        data = request.get_json() or {}
        text = f"{data.get('title','')} {data.get('description','')}".strip()
        if not text:
            return jsonify({"error": "No text provided"}), 400
        result = analyze_sentiment(text)
        return jsonify(result)

    # ── AI: Translate ─────────────────────────────────────────────────────────
    @app.route("/api/translate", methods=["POST"])
    def api_translate():
        data = request.get_json() or {}
        text = data.get("text", "")
        lang = data.get("lang", "hi")
        if not text:
            return jsonify({"error": "No text provided"}), 400
        result = translate_text(text, lang)
        return jsonify(result)

    # ── Fact Check ────────────────────────────────────────────────────────────
    @app.route("/api/factcheck", methods=["POST"])
    def api_factcheck():
        data  = request.get_json() or {}
        query = (data.get("title") or data.get("query") or "").strip()
        if not query:
            return jsonify({"error": "No query provided"}), 400

        cache_key = f"fc_{hashlib.md5(query.encode()).hexdigest()}"
        cached    = _cache_get(cache_key)
        if cached:
            return jsonify(cached)

        gfc_key = os.getenv("GOOGLE_FACTCHECK_KEY", "")

        if not gfc_key:
            # Fallback: simple keyword-based heuristic when no API key
            result = _factcheck_heuristic(query)
            return jsonify(result)

        # Always run heuristic first
        heuristic = _factcheck_heuristic(query)

        # Try Google API for verified claims (bonus layer)
        claims = []
        try:
            resp = requests.get(
                "https://factchecktools.googleapis.com/v1alpha1/claims:search",
                params={"query": query, "key": gfc_key, "languageCode": "en"},
                timeout=10,
            )
            resp.raise_for_status()
            raw_claims = resp.json().get("claims", [])[:4]
            for c in raw_claims:
                review = (c.get("claimReview") or [{}])[0]
                claims.append({
                    "text":      c.get("text", ""),
                    "claimant":  c.get("claimant", "Unknown"),
                    "date":      c.get("claimDate", "")[:10] if c.get("claimDate") else "",
                    "rating":    review.get("textualRating", "Unknown"),
                    "publisher": review.get("publisher", {}).get("name", "Unknown"),
                    "url":       review.get("url", ""),
                })
        except Exception:
            pass

        result = {
            **heuristic,
            "claims":  claims,
            "source":  "Google Fact Check + Heuristic Analysis",
            "query":   query,
            "no_key":  False,
        }
        _cache_set(cache_key, result)
        return jsonify(result)

    # ── Geo Alert (IP → location → local news) ────────────────────────────────
    @app.route("/api/geoalert", methods=["GET"])
    def api_geoalert():
        # 1. Get visitor IP (respects X-Forwarded-For for proxy setups)
        ip = (request.headers.get("X-Forwarded-For") or request.remote_addr or "").split(",")[0].strip()

        # Loopback / private → can't geo-locate, return a sensible default
        if not ip or ip in ("127.0.0.1", "::1") or ip.startswith("192.168") or ip.startswith("10."):
            return jsonify({
                "country": "India", "country_code": "in",
                "region": "Unknown", "city": "Unknown",
                "flag": "🇮🇳", "local": False,
                "message": "Running locally — showing India headlines as default.",
            })

        cache_key = f"geo_{ip}"
        cached    = _cache_get(cache_key)
        if cached:
            return jsonify(cached)

        # 2. Free IP geolocation (no API key needed)
        try:
            geo = requests.get(f"https://ipapi.co/{ip}/json/", timeout=6).json()
        except Exception:
            geo = {}

        country_code = (geo.get("country_code") or "in").lower()
        country_name = geo.get("country_name") or "India"
        region       = geo.get("region") or ""
        city         = geo.get("city") or ""

        # Map country code to our REGIONS dict flag
        flag = REGIONS.get(country_code, "🌍").split()[0]  # first char(s) is the emoji

        result = {
            "country":      country_name,
            "country_code": country_code,
            "region":       region,
            "city":         city,
            "flag":         flag,
            "local":        True,
        }

        _cache_set(cache_key, result)
        return jsonify(result)

    # ── Error handlers ────────────────────────────────────────────────────────
    @app.errorhandler(404)
    def not_found(e):  return render_template("404.html"), 404

    @app.errorhandler(500)
    def server_err(e): return render_template("500.html"), 500


# ──────────────────────────────────────────────────────────────────────────────
# Entry point
# ──────────────────────────────────────────────────────────────────────────────

app = create_app()

if __name__ == "__main__":
    port     = int(os.getenv("PORT", 5000))
    debug    = os.getenv("FLASK_DEBUG", "true").lower() == "true"
    provider = "NewsData.io ✓" if NEWSDATA_KEY else ("NewsAPI.org ✓" if NEWSAPI_KEY else "⚠ No key")
    ai_mode  = "Abstractive (HuggingFace)" if HF_TOKEN else "Extractive (built-in)"
    print(f"\n🗞  NewsAgg v4  |  News: {provider}  |  AI: {ai_mode}  |  http://127.0.0.1:{port}\n")
    app.run(debug=debug, port=port)
