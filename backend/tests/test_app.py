"""The whole API with a throwaway data folder, made-up pictures and no internet."""
import io
import json
import os
import shutil
import subprocess
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

FOLDER = tempfile.mkdtemp(prefix="video-test-")
os.environ["VIDEO_DATA_DIR"] = FOLDER

from fastapi.testclient import TestClient  # noqa: E402
from PIL import Image  # noqa: E402

from app import captions, config, library, main, scenes  # noqa: E402
from app.models import Project  # noqa: E402
from app.timeline import layout  # noqa: E402


def picture(color=(200, 40, 40), size=(1600, 900)) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", size, color).save(out, "PNG")
    return out.getvalue()


def tone(seconds: float, pitch: int = 300) -> bytes:
    return subprocess.run(
        ["ffmpeg", "-v", "error", "-f", "lavfi", "-i", f"sine=f={pitch}:d={seconds}", "-f", "wav", "-"],
        capture_output=True, check=True,
    ).stdout


def probe(path: Path) -> dict:
    run = subprocess.run(
        ["ffprobe", "-v", "error", "-show_streams", "-of", "json", str(path)], capture_output=True, check=True,
    )
    return {s["codec_type"]: s for s in json.loads(run.stdout)["streams"]}


def pixel(path: Path, second: float) -> tuple[int, ...]:
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-ss", str(second), "-i", str(path), "-frames:v", "1",
         "-vf", "scale=1:1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True, check=True,
    ).stdout
    return tuple(raw)


class App(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        os.environ["GOOGLE_API_KEY"] = os.environ["PEXELS_API_KEY"] = ""
        cls.context = TestClient(main.app)
        cls.web = cls.context.__enter__()

    @classmethod
    def tearDownClass(cls):
        cls.context.__exit__(None, None, None)
        shutil.rmtree(FOLDER, ignore_errors=True)

    def project(self, **more) -> dict:
        reply = self.web.post("/api/projects", json={"title": "Test", "captions": "none", **more})
        self.assertEqual(reply.status_code, 201, reply.text)
        return reply.json()

    def upload(self, *args) -> dict:
        reply = self.web.post("/api/media/upload", files={"file": ("a.png", picture(*args), "image/png")})
        self.assertEqual(reply.status_code, 200, reply.text)
        return reply.json()

    def export(self, key: str) -> dict:
        job = self.web.post(f"/api/projects/{key}/exports")
        self.assertEqual(job.status_code, 202, job.text)
        job = job.json()
        end = time.time() + 90
        while job["status"] == "rendering" and time.time() < end:
            time.sleep(0.1)
            job = self.web.get(f"/api/jobs/{job['id']}").json()
        return job

    def test_projects(self):
        made = self.project()
        self.assertEqual(made["look"], "image")
        made["title"] = "Renamed"
        self.assertEqual(self.web.put(f"/api/projects/{made['id']}", json=made).json()["title"], "Renamed")
        self.assertIn("Renamed", [p["title"] for p in self.web.get("/api/projects").json()])
        self.assertEqual(self.web.delete(f"/api/projects/{made['id']}").status_code, 204)
        self.assertEqual(self.web.get(f"/api/projects/{made['id']}").status_code, 404)
        self.assertEqual(self.web.put(f"/api/projects/{made['id']}", json=made).status_code, 404)

    def test_wide_video_with_voice_and_music(self):
        red, blue = self.upload((200, 40, 40)), self.upload((40, 40, 200), (900, 1600))
        voice = self.web.post(
            "/api/voice/recording", files={"file": ("v", tone(2), "audio/wav")}, data={"text": "One two three."}
        )
        self.assertEqual(voice.status_code, 200, voice.text)
        music = self.web.post("/api/music", files={"file": ("My song.wav", tone(1, 120), "audio/wav")}).json()
        self.assertEqual(music["name"], "My song")
        made = self.project(captions="bold", music=music, scenes=[
            {"id": "a", "media": red, "voice": voice.json(), "narration": "One two three."},
            {"id": "b", "media": blue, "seconds": 2},
        ])
        job = self.export(made["id"])
        self.assertEqual(job["status"], "completed", job)
        path = config.EXPORTS / f"{job['id']}.mp4"
        found = probe(path)
        self.assertEqual((found["video"]["width"], found["video"]["height"]), (1920, 1080))
        self.assertAlmostEqual(float(found["video"]["duration"]), job["export"]["seconds"], 1)
        self.assertAlmostEqual(float(found["audio"]["duration"]), job["export"]["seconds"], 1)
        early, late = pixel(path, 1), pixel(path, job["export"]["seconds"] - 1)
        self.assertGreater(early[0], early[2] + 60)
        self.assertGreater(late[2], late[0] + 60)
        self.assertEqual(self.web.get(f"/api/exports/{job['id']}/download?title=a/b").status_code, 200)
        self.assertEqual(self.web.delete(f"/api/exports/{job['id']}").status_code, 204)
        self.assertFalse(path.exists())

    def test_tall_video_without_sound(self):
        made = self.project(aspect="9:16", transition="cut", captions="box", scenes=[
            {"id": "a", "seconds": 1.5, "narration": "No picture"},
            {"id": "b", "media": self.upload(), "seconds": 1, "motion": "pan_left"},
        ])
        job = self.export(made["id"])
        self.assertEqual(job["status"], "completed", job)
        found = probe(config.EXPORTS / f"{job['id']}.mp4")
        self.assertEqual((found["video"]["width"], found["video"]["height"]), (1080, 1920))
        self.assertEqual(int(found["video"]["nb_frames"]), 75)
        self.assertNotIn("audio", found)
        self.assertEqual(list(config.TEMP.iterdir()), [])

    def test_looping_clip(self):
        made = subprocess.run(
            ["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=c=0x2020d0:s=640x360:d=1", "-c:v", "libx264",
             "-pix_fmt", "yuv420p", "-movflags", "frag_keyframe+empty_moov", "-f", "mp4", "-"],
            capture_output=True, check=True).stdout
        clip = self.web.post("/api/media/upload", files={"file": ("a.mp4", made, "video/mp4")}).json()
        self.assertEqual((clip["kind"], clip["width"]), ("video", 640))
        job = self.export(self.project(scenes=[
            {"id": "a", "media": clip, "seconds": 2.5}, {"id": "b", "media": self.upload(), "seconds": 1.5},
        ])["id"])
        self.assertEqual(job["status"], "completed", job)
        red, _, blue = pixel(config.EXPORTS / f"{job['id']}.mp4", 1.8)
        self.assertGreater(blue, red + 100)

    def test_many_scenes(self):
        """40 joins, each with a crossfade, keep every frame and stay in step with the sound."""
        media = [self.upload((200, 40, 40), (400, 225)), self.upload((40, 40, 200), (400, 225))]
        voice = self.web.post(
            "/api/voice/recording", files={"file": ("v", tone(0.5), "audio/wav")}, data={"text": "Hey."}
        ).json()
        many = [
            {"id": str(i), "media": media[i % 2], "seconds": 1, "voice": voice if i % 13 == 0 else None}
            for i in range(40)
        ]
        with patch.dict(captions.SIZES, {"16:9": (320, 180)}):
            job = self.export(self.project(scenes=many)["id"])
        self.assertEqual(job["status"], "completed", job)
        path = config.EXPORTS / f"{job['id']}.mp4"
        found = probe(path)
        self.assertEqual(int(found["video"]["nb_frames"]), round(job["export"]["seconds"] * 30))
        self.assertAlmostEqual(float(found["video"]["duration"]), float(found["audio"]["duration"]), 1)
        spans, _ = layout(Project(scenes=many))
        for i in (1, 20, 38):
            red, _, blue = pixel(path, (spans[i]["start"] + spans[i]["overlap"] + 1) / 30)
            self.assertEqual(red > blue, i % 2 == 0)

    def test_square_video(self):
        job = self.export(self.project(aspect="1:1", captions="bold", scenes=[
            {"id": "a", "media": self.upload(), "narration": "One two", "seconds": 1.5},
        ])["id"])
        self.assertEqual(job["status"], "completed", job)
        found = probe(config.EXPORTS / f"{job['id']}.mp4")["video"]
        self.assertEqual((found["width"], found["height"]), (1080, 1080))

    def test_stop_an_export(self):
        made = self.project(scenes=[{"id": str(i), "media": self.upload(), "seconds": 60} for i in range(2)])
        job = self.web.post(f"/api/projects/{made['id']}/exports").json()
        self.assertEqual(self.web.post(f"/api/projects/{made['id']}/exports").status_code, 409)
        self.assertEqual(self.web.delete(f"/api/projects/{made['id']}").status_code, 409)
        self.web.delete(f"/api/jobs/{job['id']}")
        for _ in range(100):
            job = self.web.get(f"/api/jobs/{job['id']}").json()
            if job["status"] != "rendering":
                break
            time.sleep(0.1)
        self.assertEqual(job["status"], "cancelled")
        self.assertFalse((config.EXPORTS / f"{job['id']}.mp4").exists())

    def test_bad_input(self):
        self.assertEqual(self.web.post("/api/projects", json={"aspect": "4:3"}).status_code, 422)
        bad = {"id": "a", "media": {**self.upload(), "file": "../../.env"}}
        self.assertEqual(self.web.post("/api/projects", json={"scenes": [bad]}).status_code, 422)
        self.assertEqual(self.web.post("/api/media", json={"id": "http://127.0.0.1"}).status_code, 400)
        text = self.web.post("/api/media/upload", files={"file": ("a.png", b"not a picture", "image/png")})
        self.assertEqual(text.status_code, 400)
        self.assertEqual(self.web.get("/api/status", headers={"host": "evil.example"}).status_code, 400)
        empty = self.project()
        self.assertEqual(self.web.post(f"/api/projects/{empty['id']}/exports").status_code, 400)
        gone = self.project(scenes=[{"id": "a", "media": {**self.upload(), "file": "0" * 32 + ".jpg"}}])
        self.assertIn("missing", self.web.post(f"/api/projects/{gone['id']}/exports").json()["detail"])
        self.assertEqual(list(config.TEMP.iterdir()), [])

    def test_scenes_with_and_without_gemini(self):
        got = self.web.post("/api/scenes", json={"script": "The sea is wide. The sea is deep."}).json()
        self.assertEqual((got["by"], len(got["scenes"])), ("local", 1))
        self.assertEqual(self.web.post("/api/scenes", json={"script": "  "}).status_code, 400)
        self.assertIn("Gemini key", self.web.post("/api/script", json={"topic": "the sea"}).json()["detail"])

        class Reply:
            text = json.dumps({"title": "Sea", "scenes": [{"narration": "The sea.", "keyword": "ocean"}]})

        with patch.dict(os.environ, GOOGLE_API_KEY="x"), patch.object(scenes.genai, "Client") as client:
            client.return_value.models.generate_content.return_value = Reply
            got = self.web.post("/api/scenes", json={"script": "The sea."}).json()
            self.assertEqual((got["by"], got["title"]), ("gemini", "Sea"))
            Reply.text = "{"
            self.assertEqual(self.web.post("/api/scenes", json={"script": "The sea."}).status_code, 400)

    def test_keys_are_saved_but_never_shown(self):
        file = Path(FOLDER) / "keys.env"
        with patch.dict(os.environ), patch.object(config, "ENV_FILE", file):
            reply = self.web.put("/api/keys", json={"pexels": "secret-123"})
            self.assertTrue(reply.json()["pexels"])
            self.assertNotIn("secret-123", reply.text)
            self.assertIn("secret-123", file.read_text())
            self.assertFalse(self.web.put("/api/keys", json={"pexels": ""}).json()["pexels"])
            self.assertNotIn("secret-123", file.read_text())
            self.assertEqual(self.web.put("/api/keys", json={"google": "a\nB=c"}).status_code, 422)

    def test_details(self):
        said = ["Coffee grows on farms. It is red.", "Farmers pick the coffee.", "Then coffee is roasted.", "Last, it is brewed."]
        body = {"title": "Coffee <3", "scenes": [{"id": str(i), "narration": t, "seconds": 12} for i, t in enumerate(said)]}
        got = self.web.post("/api/details", json=body).json()
        self.assertEqual((got["title"], got["description"]), ("Coffee 3", "Coffee grows on farms. It is red."))
        self.assertEqual(got["tags"][0], "coffee")
        self.assertEqual([c["scene"] for c in got["chapters"]], ["0", "1", "2", "3"])
        body["scenes"] = body["scenes"][:2]
        self.assertEqual(self.web.post("/api/details", json=body).json()["chapters"], [])
        self.assertEqual(self.web.post("/api/details", json={"scenes": []}).status_code, 400)
        many = [{"id": str(i), "narration": "Some words.", "seconds": 7} for i in range(600)]
        found = self.web.post("/api/details", json={"scenes": many}).json()["chapters"]
        self.assertTrue(10 <= len(found) <= 15, len(found))

        class Reply:
            text = json.dumps({"title": "T" * 150, "description": "D", "tags": ["#a", "a", "b,c"], "chapters": ["Only one"]})

        with patch.dict(os.environ, GOOGLE_API_KEY="x"), patch.object(scenes.genai, "Client") as client:
            client.return_value.models.generate_content.return_value = Reply
            got = self.web.post("/api/details", json={"scenes": many[:20]}).json()
        self.assertLessEqual(len(got["title"]), 100)
        self.assertEqual(got["tags"], ["a", "b c"])
        self.assertEqual(got["chapters"][0]["title"], "Some words. Some words. Some words…")

    def test_searches(self):
        photo = {
            "src": {"large2x": "https://images.pexels.com/1.jpg", "medium": "https://images.pexels.com/1s.jpg"},
            "alt": "Sea", "photographer": "Someone", "url": "https://www.pexels.com/photo/1",
        }
        with patch.dict(os.environ, PEXELS_API_KEY="x"), patch.object(library, "_get", return_value={"photos": [photo]}):
            found = self.web.get("/api/media?q=sea").json()
        self.assertEqual(found[0]["credit"]["author"], "Someone")
        self.assertNotIn("url", found[0])
        self.assertEqual(found[0]["seconds"], 0)
        clip = {
            "video_files": [
                {"file_type": "video/mp4", "width": w, "height": h, "link": f"https://videos.pexels.com/{w}.mp4"}
                for w, h in ((640, 360), (1920, 1080), (3840, 2160))
            ],
            "image": "https://images.pexels.com/v.jpg", "duration": 14, "user": {"name": "Someone"},
            "url": "https://www.pexels.com/video/1",
        }
        with patch.dict(os.environ, PEXELS_API_KEY="x"), patch.object(library, "_get", return_value={"videos": [clip]}):
            found = self.web.get("/api/media?q=runner&kind=video").json()
        self.assertEqual((found[0]["kind"], found[0]["seconds"]), ("video", 14))
        self.assertEqual(library._found[found[0]["id"]]["url"], "https://videos.pexels.com/1920.mp4")
        open_photo = {
            "url": "https://example.org/a.jpg", "thumbnail": "https://example.org/t.jpg", "title": "Sea",
            "creator": "Someone", "source": "flickr", "foreign_landing_url": "https://example.org/a",
            "license": "by", "license_version": "2.0",
        }
        with patch.object(library, "_get", return_value={"results": [open_photo]}) as ask:
            for _ in range(2):
                found = self.web.get("/api/media?q=sea").json()
            self.assertEqual(ask.call_count, 1)
        self.assertEqual(found[0]["credit"]["license"], "CC BY 2.0")
        with patch.object(library, "_get", side_effect=library.UsedUp("Used up.")):
            self.assertEqual(len(self.web.get("/api/media?q=sea waves").json()), 1)
            self.assertEqual(self.web.get("/api/media?q=forest").status_code, 400)
        self.assertEqual(self.web.get("/api/media?q=sea&kind=video").status_code, 400)


if __name__ == "__main__":
    unittest.main()
