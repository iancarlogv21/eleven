import { useEffect, useState } from "react";
import { api } from "./api";
import Editor from "./Editor";
import Home from "./Home";
import type { SavedProject, Status } from "./types";
import { Notice } from "./ui";

const openId = () => /^#\/v\/([a-f0-9]{32})$/.exec(location.hash)?.[1] ?? null;

export default function App() {
  const [id, setId] = useState(openId);
  const [status, setStatus] = useState<Status | null>(null);
  const [project, setProject] = useState<SavedProject | null>(null);
  const [fresh, setFresh] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const go = () => setId(openId());
    addEventListener("hashchange", go);
    api.status().then(setStatus, (e: Error) => setError(e.message));
    return () => removeEventListener("hashchange", go);
  }, []);

  useEffect(() => {
    if (!id || project?.id === id) return;
    let live = true;
    api.project(id).then(
      (p) => live && setProject(p),
      (e: Error) => {
        if (!live) return;
        setError(e.message);
        location.hash = "";
      },
    );
    return () => {
      live = false;
    };
  }, [id, project]);

  if (!status) return error ? <Notice text={error} onClose={() => location.reload()} close="Try again" /> : null;
  return (
    <>
      {id ? (
        project?.id === id && (
          <Editor
            key={id}
            saved={project}
            fresh={fresh}
            status={status}
            onStatus={setStatus}
            onLeave={() => {
              setProject(null);
              setFresh(false);
              location.hash = "";
            }}
          />
        )
      ) : (
        <Home
          status={status}
          onStatus={setStatus}
          onMade={(made) => {
            setFresh(true);
            setProject(made);
            location.hash = `/v/${made.id}`;
          }}
        />
      )}
      {error && <Notice text={error} onClose={() => setError("")} />}
    </>
  );
}
