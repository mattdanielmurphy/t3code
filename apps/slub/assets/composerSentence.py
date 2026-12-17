"""Line-oriented offline completion helper. The Electron parent owns its lifetime."""
import json
import re
import sqlite3
import sys
import time
from contextlib import closing
from pathlib import Path

prefix = """My messages to a developer, one complete sentence per line:
- I want to be able to see what you're doing without having to open a second window.
- Is there a way to make this work the same way on my phone as it does on my Mac?
- I just tried it again and I still have to click twice before anything happens.
- """


def sent_messages(db):
    return db.execute("""
        SELECT t.project_id, json_extract(m.payload_json, '$.text')
        FROM (SELECT thread_id, payload_json FROM orchestration_v2_projection_messages
              WHERE role = 'user' ORDER BY rowid DESC LIMIT 5000) m
        JOIN orchestration_v2_projection_threads t USING(thread_id)
        WHERE t.deleted_at IS NULL AND t.project_id IS NOT NULL
          AND json_extract(m.payload_json, '$.createdBy') = 'user'
          AND json_extract(m.payload_json, '$.creationSource') IN ('web', 'mobile')
          AND json_extract(m.payload_json, '$.scheduledTaskId') IS NULL
          AND json_extract(m.payload_json, '$.senderThreadId') IS NULL
          AND length(m.payload_json) < 8192
    """)


def recurring_phrases(rows, vocabulary):
    # Only verbatim sequences used in separate projects can leave their thread.
    projects = {}
    for project, text in rows:
        if not isinstance(text, str) or len(text) > 800 or not project:
            continue
        if re.search(r"[^a-zA-Z .,?!'’\-]|\b(?:password|secret|token|key|recovery|passphrase|seed|pin)\b", text, re.I):
            continue
        for sentence in re.split(r"(?<=[.!?]) +", text.replace("’", "'")):
            words = sentence.split()
            if len(words) < 4:
                continue
            run = []
            for index, word in enumerate(words):
                clean = word.rstrip(".,?!")
                if (clean.lower() not in vocabulary or
                        (clean != clean.lower() and not re.fullmatch("I('[a-z]+)?", clean)
                         and (index != 0 or not clean.istitle()))):
                    run = []
                    continue
                word = word.lower()
                run.append(word.capitalize() if re.fullmatch("i('[a-z]+)?", clean.lower()) else word)
                for size in range(4, min(13, len(run)) + 1):
                    phrase = " ".join(run[-size:])
                    projects.setdefault(phrase, set()).add(project)
    return {phrase: len(ids) for phrase, ids in projects.items() if len(ids) >= 2}


def learned_start(prompt, phrases):
    words = prompt.replace("’", "'").lower().split()
    for size in range(min(8, len(words)), 1, -1):
        stem = " ".join(words[-size:])
        best = max((p for p in phrases if p.lower().startswith(stem + " ")),
                   key=lambda p: (phrases[p], len(p)), default="")
        if best:
            return best[len(stem):].rstrip(",")
    return ""


class PersonalPhrases:
    def __init__(self, root, vocabulary):
        self.marker = root / "learn-from-sent"
        self.database = root.parent / "userdata/statev2.sqlite"
        self.vocabulary = vocabulary
        self.phrases = {}
        self.refresh_at = 0

    def start(self, prompt):
        if not self.marker.is_file():
            self.phrases.clear()
            self.refresh_at = 0
            return ""
        if time.monotonic() >= self.refresh_at:
            self.refresh_at = time.monotonic() + 600
            try:
                words = set(self.vocabulary.read_text().split())
                with closing(sqlite3.connect(self.database.as_uri() + "?mode=ro", uri=True, timeout=0.05)) as db:
                    self.phrases = recurring_phrases(sent_messages(db), words)
            except (OSError, sqlite3.Error):
                self.phrases.clear()
        return learned_start(prompt, self.phrases) if prompt else ""


def examples(phrases):
    # These are often fragments. Separate them from the longer sentence
    # examples so the model doesn't learn to stop after a few words.
    lines = []
    for phrase in sorted(phrases, key=lambda p: -len(p.split())):
        if any(phrase in line for line in lines):
            continue
        lines.append(phrase)
        if len(lines) == 6:
            break
    personal = "Phrases I often use in my messages:\n- " + "\n- ".join(lines) + "\n\n" if lines else ""
    return personal + prefix


def predict(prompt, generate, tokenizer, context):
    tokens = []
    for result in generate(prompt=context + prompt, max_tokens=48):
        tokens.append(result.token)
        suffix = tokenizer.decode(tokens)
        end = re.search(r"[.!?](?=\s|$)|[\r\n]", suffix)
        if end:
            return suffix[:end.end()].rstrip()
    return ""


def main(model_path, profile):
    from functools import partial
    from mlx_lm import load, stream_generate

    personal = PersonalPhrases(profile / "sentence-completion", Path(__file__).with_name("composerVocabulary.txt"))
    model, tokenizer = load(model_path)
    generate = partial(stream_generate, model, tokenizer)
    context = prefix
    refreshed = None
    for line in sys.stdin:
        try:
            prompt = json.loads(line)
            completion = personal.start(prompt)
            if refreshed != personal.refresh_at:
                context = examples(personal.phrases)
                refreshed = personal.refresh_at
            if prompt and not completion.endswith((".", "!", "?")):
                completion += predict(prompt + completion, generate, tokenizer, context)
        except Exception:
            completion = ""
        print(json.dumps(completion), flush=True)


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
