import { useEffect, useState } from "react";
import { api } from "./api";
import Logo from "./Logo";
import { SHAPE, clock } from "./timing";
import type { Aspect, Look, Project, ProjectCard, SavedProject, Status } from "./types";
import { Choice, Keys, Notice } from "./ui";

const SAMPLE = `Every cup of coffee starts as a small red cherry, growing on a mountain farm. Workers pick each cherry by hand, and only when it is ripe.

Inside each cherry are two green seeds. Those are the coffee beans. They are washed, then dried in the sun for about two weeks.

Roasting turns the green beans brown, and brings out the smell you know. The longer the roast, the darker and more bitter the coffee.

Then the beans are ground, hot water passes through, and the cup is ready. It took a whole tree about a year to grow the coffee for a few dozen cups.`;

const blank = { seconds: null, motion: "auto", focus_x: 0.5, focus_y: 0.5, media: null, voice: null } as const;

export default function Home({ status, onStatus, onMade }: {
  status: Status; onStatus: (status: Status) => void; onMade: (project: SavedProject) => void;
}) {
  const [script, setScript] = useState("");
  const [topic, setTopic] = useState("");
  const [minutes, setMinutes] = useState("1");
  const [aspect, setAspect] = useState<Aspect>("16:9");
  const [speaker, setSpeaker] = useState("af_heart");
  const [look, setLook] = useState<Look>("video");
  const [busy, setBusy] = useState<"" | "plan" | "draft">("");
  const [error, setError] = useState("");
  const [cards, setCards] = useState<ProjectCard[] | null>(null);
  const [keys, setKeys] = useState(false);
  const [sure, setSure] = useState("");

  useEffect(() => {
    api.projects().then(setCards, (e: Error) => setError(e.message));
  }, []);

  const words = script.split(/\s+/).filter(Boolean).length;

  const make = async () => {
    setBusy("plan");
    setError("");
    try {
      const plan = await api.plan(script);
      const project: Project = {
        title: plan.title, script, aspect, speaker, speed: 1, transition: "fade",
        look: status.pexels ? look : "image",
        captions: aspect === "16:9" ? "clean" : "bold", caption_place: "bottom", music: null,
        thumbnail: null, details: null,
        scenes: plan.scenes.map((s) => ({ ...blank, ...s, id: crypto.randomUUID() })),
      };
      onMade(await api.create(project));
    } catch (e) {
      setError((e as Error).message);
      setBusy("");
    }
  };

  const draft = async () => {
    setBusy("draft");
    setError("");
    try {
      setScript((await api.draft(topic, Math.max(15, Math.round(+minutes * 60)))).script);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy("");
  };

  const remove = async (id: string) => {
    try {
      await api.remove(id);
      setCards((all) => all?.filter((c) => c.id !== id) ?? null);
    } catch (e) {
      setError((e as Error).message);
    }
    setSure("");
  };

  return (
    <div className="home">
      <header className="top">
        <Logo />
        <button className="quiet" onClick={() => setKeys(true)}>Keys</button>
      </header>
      <main>
        <section className="start">
          <div className="paper">
            <h1><label htmlFor="script">Paste your script</label></h1>
            <textarea
              id="script" value={script} disabled={busy !== ""}
              placeholder="Each idea becomes a scene, with a picture, a voice and captions."
              onChange={(e) => setScript(e.target.value)}
            />
            <div className="paper-foot">
              <span>{words ? `${words} words, about ${clock(words / 2.5)}` : "Leave an empty line where a new part begins."}</span>
              {!script && <button className="quiet" onClick={() => setScript(SAMPLE)}>Use a sample script</button>}
              {script && !busy && <button className="quiet" onClick={() => setScript("")}>Clear</button>}
            </div>
          </div>
          <div className="setup">
            <Choice
              label="Shape" value={aspect} onChange={setAspect}
              options={[
                { value: "16:9", label: "Wide, for YouTube and Facebook" },
                { value: "9:16", label: "Tall, for TikTok, Reels and Shorts" },
                { value: "1:1", label: "Square, for feed posts" },
              ]}
            />
            {status.pexels ? (
              <Choice
                label="Show" value={look} onChange={setLook}
                options={[{ value: "video", label: "Moving clips" }, { value: "image", label: "Photos" }]}
              />
            ) : (
              <div className="field">
                <span className="label">Show</span>
                <p>Photos. For moving clips of people and places, <button className="link" onClick={() => setKeys(true)}>add a free Pexels key</button>.</p>
              </div>
            )}
            <label className="field">
              <span className="label">Voice</span>
              <select value={speaker} onChange={(e) => setSpeaker(e.target.value)}>
                {status.speakers.map((s) => <option key={s.id} value={s.id}>{s.name}: {s.about}</option>)}
              </select>
            </label>
            <button className="dark big" disabled={!script.trim() || busy !== ""} onClick={make}>
              {busy === "plan" ? "Planning the scenes" : "Make the video"}
            </button>
            <div className="field draft">
              <span className="label">No script yet?</span>
              {status.gemini ? (
                <form onSubmit={(e) => { e.preventDefault(); void draft(); }}>
                  <input
                    aria-label="Topic" value={topic} placeholder="A topic, like why the sky is blue"
                    maxLength={300} onChange={(e) => setTopic(e.target.value)}
                  />
                  <label className="inline">
                    <input type="number" min={0.5} step={0.5} value={minutes} onChange={(e) => setMinutes(e.target.value)} /> minutes long
                  </label>
                  <button disabled={!(+minutes > 0) || topic.trim().length < 3 || busy !== ""}>
                    {busy === "draft" ? "Writing" : "Write one for me"}
                  </button>
                </form>
              ) : (
                <p>Add a free Gemini key and it can write one from a topic. <button className="link" onClick={() => setKeys(true)}>Add a key</button></p>
              )}
            </div>
          </div>
        </section>

        {cards && cards.length > 0 && (
          <section className="shelf">
            <h2>Your videos</h2>
            <ul>
              {cards.map((c) => (
                <li key={c.id}>
                  <a href={`#/v/${c.id}`}>
                    <span className="strip" data-count={c.thumbs.length}>
                      {c.thumbs.map((t) => <img key={t} src={`/files/media/${t}`} alt="" loading="lazy" />)}
                    </span>
                    <strong>{c.title || "Untitled video"}</strong>
                    <span>{clock(c.seconds)}, {c.scenes} {c.scenes === 1 ? "scene" : "scenes"}, {SHAPE[c.aspect]}</span>
                  </a>
                  {sure === c.id ? (
                    <span className="sure">
                      Delete it and its exports? <button className="link" onClick={() => remove(c.id)}>Delete</button>
                      <button className="link" onClick={() => setSure("")}>Keep</button>
                    </span>
                  ) : (
                    <button className="link" aria-label={`Delete ${c.title}`} onClick={() => setSure(c.id)}>Delete</button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
      {keys && <Keys status={status} onStatus={onStatus} onClose={() => setKeys(false)} />}
      {error && <Notice text={error} onClose={() => setError("")} />}
    </div>
  );
}
