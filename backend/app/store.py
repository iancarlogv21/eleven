import json
import sqlite3
import time
import uuid
from contextlib import contextmanager

from . import config
from .models import Project, SavedProject

SCHEMA = """
create table if not exists projects (
  id text primary key, title text not null, body text not null,
  created_at real not null, updated_at real not null
);
create table if not exists exports (
  id text primary key, project_id text not null references projects(id) on delete cascade,
  aspect text not null, seconds real not null, bytes integer not null, created_at real not null
);
"""


@contextmanager
def db():
    con = sqlite3.connect(config.DATA / "videos.db", timeout=10)
    con.row_factory = sqlite3.Row
    con.execute("pragma foreign_keys = on")
    try:
        with con:
            yield con
    finally:
        con.close()


def setup() -> None:
    with db() as con:
        con.execute("pragma journal_mode = wal")
        con.executescript(SCHEMA)


def _project(row: sqlite3.Row) -> SavedProject:
    return SavedProject(
        **json.loads(row["body"]), id=row["id"],
        created_at=row["created_at"], updated_at=row["updated_at"],
    )


def create(project: Project) -> SavedProject:
    now, key = time.time(), uuid.uuid4().hex
    with db() as con:
        con.execute(
            "insert into projects values (?, ?, ?, ?, ?)",
            (key, project.title, project.model_dump_json(), now, now),
        )
    return SavedProject(**project.model_dump(), id=key, created_at=now, updated_at=now)


def get(key: str) -> SavedProject | None:
    with db() as con:
        row = con.execute("select * from projects where id = ?", (key,)).fetchone()
    return _project(row) if row else None


def save(key: str, project: Project) -> SavedProject | None:
    with db() as con:
        con.execute(
            "update projects set title = ?, body = ?, updated_at = ? where id = ?",
            (project.title, project.model_dump_json(), time.time(), key),
        )
    return get(key)


def remove(key: str) -> list[str]:
    """Delete a project and return the ids of its exported videos."""
    with db() as con:
        ids = [r["id"] for r in con.execute("select id from exports where project_id = ?", (key,))]
        con.execute("delete from projects where id = ?", (key,))
    return ids


def every() -> list[SavedProject]:
    with db() as con:
        return [_project(r) for r in con.execute("select * from projects order by updated_at desc")]


def add_export(key: str, project_id: str, aspect: str, seconds: float, size: int) -> dict:
    row = (key, project_id, aspect, seconds, size, time.time())
    with db() as con:
        con.execute("insert into exports values (?, ?, ?, ?, ?, ?)", row)
    return dict(zip(("id", "project_id", "aspect", "seconds", "bytes", "created_at"), row))


def exports(project_id: str) -> list[dict]:
    with db() as con:
        rows = con.execute(
            "select * from exports where project_id = ? order by created_at desc", (project_id,)
        )
        return [dict(r) for r in rows]


def remove_export(key: str) -> bool:
    with db() as con:
        return con.execute("delete from exports where id = ?", (key,)).rowcount > 0
