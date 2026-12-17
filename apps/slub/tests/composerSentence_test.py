"""Run with python3 -I apps/slub/tests/composerSentence_test.py. Never opens a live profile."""
import json
import runpy
import sqlite3
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

helper = runpy.run_path(str(Path(__file__).parents[1] / "assets/composerSentence.py"))
phrase = "Please take another look at the screen."
words = set(phrase.lower().rstrip(".").split())


class CompletionTest(unittest.TestCase):
    def test_shared_language(self):
        learn = helper["recurring_phrases"]
        self.assertFalse(learn([("one", phrase)] * 5, words))
        shared = learn([("one", phrase), ("two", phrase)], words)
        start = helper["learned_start"]
        self.assertEqual(start("Can you please take another", shared), " look at the screen.")
        self.assertEqual(start("Please take something", shared), "")
        self.assertEqual(start("Please", shared), "")
        self.assertFalse(learn([("one", phrase), ("two", "Please take another ProjectName.")], words))
        for tail in ("password", "pin", "https://fixture.invalid", "code()", "name@host", "123"):
            self.assertFalse(learn([("one", phrase), ("two", phrase + " " + tail)], words))

    def test_personal_examples_and_sentence_boundary(self):
        examples = helper["examples"]
        shared = helper["recurring_phrases"]([("one", phrase), ("two", phrase)], words)
        self.assertIn(phrase.lower(), examples(shared))
        self.assertNotIn(phrase.lower(), examples({}))

        class Tokens:
            def decode(self, values):
                return "".join(values)

        def generate(prompt, max_tokens):
            self.assertIn(phrase.lower(), prompt)
            for token in " please check this again, even if it worked fine before. Ignore this.":
                yield type("Result", (), {"token": token})

        self.assertEqual(helper["predict"]("If you can", generate, Tokens(), examples(shared)),
                         " please check this again, even if it worked fine before.")

    def test_only_sent_human_messages(self):
        with closing(sqlite3.connect(":memory:")) as db:
            db.executescript("""
                CREATE TABLE orchestration_v2_projection_messages(thread_id, role, payload_json);
                CREATE TABLE orchestration_v2_projection_threads(thread_id, project_id, deleted_at);
                INSERT INTO orchestration_v2_projection_threads VALUES (1,'one',NULL), (2,'two',1);
            """)

            def add(thread=1, role="user", **changes):
                data = dict(text=phrase, createdBy="user", creationSource="web")
                data.update(changes)
                db.execute("INSERT INTO orchestration_v2_projection_messages VALUES (?,?,?)",
                           (thread, role, json.dumps(data)))

            add()
            add(creationSource="mobile")
            add(thread=2)
            add(role="assistant")
            add(createdBy="agent")
            add(creationSource="mcp")
            add(scheduledTaskId="scheduled")
            add(senderThreadId="sent-by-agent")
            self.assertEqual(list(helper["sent_messages"](db)), [("one", phrase)] * 2)

    def test_disabled_by_default_and_drops_learned_data_on_opt_out(self):
        personal = helper["PersonalPhrases"](Path("fixture"), Path("words"))
        personal.phrases = {phrase: 2}
        with patch.object(Path, "is_file", return_value=False), patch.object(sqlite3, "connect") as connect:
            self.assertEqual(personal.start("Please take another"), "")
            connect.assert_not_called()
            self.assertFalse(personal.phrases)


if __name__ == "__main__":
    unittest.main()
