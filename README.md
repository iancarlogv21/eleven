# AI YouTube Video Generator

Paste a script and get a narrated video: scenes, pictures, voice, captions and music, exported as a 1080p MP4 for YouTube or Shorts.

![The editor, with the script on the left, the preview in the middle and the timeline below](docs/editor.png)

## What it does

- **Plans the scenes.** Gemini splits the script and picks what each scene should show. Without a Gemini key, a local splitter does it.
- **Finds the pictures.** Photos and clips from Pexels, or openly licensed photos from Openverse when there is no key. Your own files work too.
- **Speaks the narration.** Eight English voices run on your computer with Kokoro, so there is no cost per minute. You can also record your own voice, in any language.
- **Times the captions to the words.** Three styles, including one that lights up each word as it is said, and an SRT file.
- **Shows it before exporting.** The preview plays the same camera moves, crossfades, captions and sound as the export.
- **Edits like a video editor.** Drag scenes on the timeline, stretch them, choose the part of a photo that stays in view, undo and redo. Work is saved as you go.
- **Has no length limit.** Long videos are rendered in pieces, so they need more time and disk space but not more memory.

## Run it on Windows

You need [Python 3.13](https://www.python.org/downloads/), [Node.js 24](https://nodejs.org/) and FFmpeg (`winget install Gyan.FFmpeg`).

Double-click `Video Generator.cmd`. The first run installs everything and downloads the voices, about 340 MB. After that it opens at http://127.0.0.1:5197.

<details>
<summary>Run it by hand</summary>

```sh
cd frontend
npm ci
npm run build

cd ../backend
python -m venv .venv
.venv/Scripts/python -m pip install -r requirements.txt   # .venv/bin/python on Mac and Linux
.venv/Scripts/python setup.py
.venv/Scripts/python -m uvicorn app.main:app --port 5197
```

For work on the frontend, run `npm run dev` beside the backend and open http://localhost:5198.

</details>

### Keys

Both are optional and free to get. Add them in the app under **Keys**; they are stored in `backend/.env`, which Git ignores.

| Key | What it adds |
| --- | --- |
| [Gemini](https://aistudio.google.com/apikey) | Writes a script from a topic, plans better scenes and searches |
| [Pexels](https://www.pexels.com/api/) | Better photos, and video clips. Without it, new photo searches stop at 10 a day |

## How it works

```
script -> scenes -> pictures + voices -> timeline -> preview (browser)
                                                  -> export  (OpenCV + FFmpeg)
```

- **One set of timing rules, written twice.** `backend/app/timeline.py` times the export and `frontend/src/timing.ts` times the preview. Both are tested against the same answers in `shared/timeline.json`, so they cannot drift apart.
- **Exports are made of pieces.** Each piece runs from the start of one scene to the start of the next, with its crossfade and captions already drawn. A few are drawn at once and then joined without encoding again. See `draw` in `backend/app/render.py`.
- **Captions follow the voice.** The voice model reports when each sound is spoken. Those times are matched to the written words, including numbers, which are one written word but several spoken ones.
- **Only found pictures are downloaded.** The browser sends the id of a search result, never an address, so the server cannot be told to fetch something else.

| Part | Made with |
| --- | --- |
| Frontend | React 19, TypeScript, Vite, Web Audio |
| Backend | FastAPI, Pydantic, SQLite |
| Video | OpenCV, FFmpeg, libass |
| Voice | Kokoro-82M on ONNX Runtime |

## Tests

```sh
cd backend && .venv/Scripts/python -m unittest
cd frontend && npm test && npm run lint
```

The backend tests export real videos and check their size, length, colors and sound. They need FFmpeg but not the internet or any key.

## Limits

- It is made to run on your own computer, one export at a time. It has no accounts and should not be put on a public server as it is.
- The built-in voices speak English only.
- Captions on your own recordings are spread evenly over the words, so they are less exact.

## Credits

Caption fonts: Poppins and Anton, under the SIL Open Font License. Voices: Kokoro-82M, under Apache 2.0.
