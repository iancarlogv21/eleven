import json
import unittest

from app.captions import to_ass, to_srt
from app.models import Project, Word
from app.scenes import in_parts, plan_locally, split_script
from app.timeline import caption_lines
from app.voice import match_words
from tests.make_cases import FILE, answer


class Timing(unittest.TestCase):
    def test_shared_cases(self):
        for case in json.loads(FILE.read_text("utf-8")):
            got, want = answer(Project(**case["project"])), case["expect"]
            self.assertEqual((got["spans"], got["total"]), (want["spans"], want["total"]))
            self.assertEqual(len(got["lines"]), len(want["lines"]))
            for a, b in zip(got["lines"], want["lines"]):
                self.assertEqual([w["text"] for w in a["words"]], [w["text"] for w in b["words"]])
                self.assertAlmostEqual(a["start"], b["start"], 6)
                self.assertAlmostEqual(a["end"], b["end"], 6)


class Scenes(unittest.TestCase):
    def test_no_word_is_lost(self):
        long = "one two three, " * 40 + "end."
        script = f"First line here. Second one!\n\nAnother part begins? Yes.\n\n{long}"
        parts = split_script(script)
        self.assertEqual(" ".join(parts).split(), script.split())
        self.assertLessEqual(max(len(p.split()) for p in parts), 36)

    def test_long_script_goes_in_parts(self):
        script = "This sentence has six words here. " * 1000
        parts = in_parts(script)
        self.assertEqual(" ".join(parts).split(), script.split())
        self.assertLessEqual(max(len(p.split()) for p in parts), 900)

    def test_paragraphs_stay_apart(self):
        self.assertEqual(split_script("One.\n\nTwo."), ["One.", "Two."])

    def test_filipino_script(self):
        plan = plan_locally("Ang Bulkang Mayon ay nasa Albay. Kilala ang Mayon sa hugis nito.")
        self.assertEqual(plan.title, "Ang Bulkang Mayon ay nasa Albay")
        self.assertIn("mayon", plan.scenes[0].keyword)

    def test_symbols_only(self):
        self.assertEqual(plan_locally("1234 !!!").scenes[0].keyword, "sky")


class Words(unittest.TestCase):
    def test_number_said_as_several(self):
        words = match_words("in 1932 -", [(0, 1), (1, 2), (2, 3)], [1, 2, 0])
        self.assertEqual(words, [
            Word(text="in", start=0, end=1), Word(text="1932", start=1, end=3), Word(text="-", start=3, end=3),
        ])

    def test_gives_up_when_counts_differ(self):
        self.assertIsNone(match_words("a b", [(0, 1)], [1, 1]))


class Captions(unittest.TestCase):
    def setUp(self):
        self.scenes = [{"id": "a", "narration": r"Hello {\b1} there. Bye now.", "seconds": 5}]

    def test_text_cannot_add_styling(self):
        project = Project(scenes=self.scenes)
        ass = to_ass(project, caption_lines(project))
        self.assertIn("(/b1)", ass)
        self.assertNotIn(r"{\b1}", ass)

    def test_srt(self):
        srt = to_srt(Project(scenes=self.scenes, captions="none"))
        self.assertTrue(srt.startswith("1\n00:00:00,400 --> "))
        self.assertIn("Bye now.", srt)
