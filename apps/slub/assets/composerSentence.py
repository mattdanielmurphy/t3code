"""Line-oriented offline completion helper. The Electron parent owns its lifetime."""
import json
import re
import sqlite3
import sys
import time
from contextlib import closing
from pathlib import Path

prefix = """A list of short messages I wrote to the developer of the Mac and iPhone app. One natural sentence per line.
- I was wondering why it takes so long to load.
- Could you show me how that would look?
- That's exactly what I meant, thanks.
- I just tried it and it worked perfectly.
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


def predict(prompt, generate, tokenizer):
    tokens = []
    for result in generate(prompt=prefix + prompt, max_tokens=19):
        tokens.append(result.token)
        suffix = tokenizer.decode(tokens)
        end = re.search(r"[.!?](?=\s|$)|[\r\n]", suffix)
        if suffix.endswith(",") and len(suffix.split()) >= 4:
            return suffix[:-1]
        if end:
            return suffix[:end.end()].rstrip()
    return ""


def main(model_path, profile):
    from functools import partial
    from mlx_lm import load, stream_generate

    personal = PersonalPhrases(profile / "sentence-completion", Path(__file__).with_name("composerVocabulary.txt"))
    model, tokenizer = load(model_path)
    generate = partial(stream_generate, model, tokenizer)
    for line in sys.stdin:
        try:
            prompt = json.loads(line)
            completion = personal.start(prompt)
            if prompt and not completion.endswith((".", "!", "?")):
                completion += predict(prompt + completion, generate, tokenizer)
        except Exception:
            completion = ""
        print(json.dumps(completion), flush=True)


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
