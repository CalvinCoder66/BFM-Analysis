"""Move the data to another datamine tag: find the newest tag, re-pin `pipeline.toml`, and
summarise what changed in the generated files for the update's pull request."""

import json
import re
import subprocess
from collections.abc import Iterable
from pathlib import Path
from typing import Any

from .fetch import DatamineError

#: Game-version tags look like `2.62.0.27`; the datamine repository has no other kind we want.
_VERSION_TAG = re.compile(r'^\d+(\.\d+)+$')
#: Fields that change with every update and say nothing about the aircraft or missile.
_BOOKKEEPING = {'gamePatch', 'provenance', 'notes'}


def newest_tag(tags: Iterable[str]) -> str:
    """The highest game-version tag, compared number by number (2.62.0.3 < 2.62.0.27)."""
    versions = [t for t in tags if _VERSION_TAG.match(t)]
    if not versions:
        raise DatamineError('the datamine repository has no game-version tags')
    return max(versions, key=lambda t: tuple(int(p) for p in t.split('.')))


def remote_tags(repo: str) -> list[str]:
    result = subprocess.run(
        ['git', 'ls-remote', '--tags', '--refs', repo],
        check=False,
        capture_output=True,
        text=True,
    )
    if result.returncode != 0:
        raise DatamineError(f'git ls-remote {repo} failed: {result.stderr.strip()}')
    return [line.rsplit('refs/tags/', 1)[-1] for line in result.stdout.splitlines()]


def pin_ref(config_path: Path, ref: str) -> None:
    """Set `source.ref` in pipeline.toml, keeping its comments and layout."""
    text = config_path.read_text(encoding='utf-8')
    pinned, count = re.subn(r'(?m)^ref = ".*"$', f'ref = "{ref}"', text)
    if count != 1:
        raise ValueError(f'expected one `ref = "..."` line in {config_path}, found {count}')
    config_path.write_text(pinned, encoding='utf-8', newline='\n')


def snapshot(folder: Path) -> dict[str, dict[str, Any]]:
    """The generated files in `folder` and its nation folders, by id."""
    return {
        p.stem: data
        for p in sorted(folder.rglob('*.json'))
        if (data := json.loads(p.read_text(encoding='utf-8'))).get('source') == 'datamine'
    }


def _section(title: str, before: dict[str, dict[str, Any]], after: dict[str, dict[str, Any]]):
    added = sorted(after.keys() - before.keys())
    removed = sorted(before.keys() - after.keys())
    changed = {
        i: [
            k
            for k in sorted(before[i].keys() | after[i].keys())
            if k not in _BOOKKEEPING and before[i].get(k) != after[i].get(k)
        ]
        for i in sorted(before.keys() & after.keys())
    }
    changed = {i: fields for i, fields in changed.items() if fields}
    name = lambda files, i: f'{files[i].get("name", i)} (`{i}`)'  # noqa: E731
    lines = [
        f'### {title}',
        '',
        f'{len(after)} now ({len(added)} added, {len(removed)} removed, {len(changed)} changed, '
        f'{len(after) - len(added) - len(changed)} unchanged).',
    ]
    if added:
        lines += ['', '**Added:** ' + ', '.join(name(after, i) for i in added)]
    if removed:
        lines += ['', '**Removed:** ' + ', '.join(name(before, i) for i in removed)]
    if changed:
        lines += ['', '**Changed:**', '']
        lines += [f'- {name(after, i)}: {", ".join(fields)}' for i, fields in changed.items()]
    return lines


def change_summary(
    old_ref: str,
    new_ref: str,
    before: dict[str, dict[str, dict[str, Any]]],
    after: dict[str, dict[str, dict[str, Any]]],
) -> str:
    """Markdown for the update's pull request: per kind of file, what was added, removed and
    changed, naming the changed fields."""
    lines = [f'## Datamine {old_ref} → {new_ref}', '']
    for kind in after:
        lines += [*_section(kind.capitalize(), before.get(kind, {}), after[kind]), '']
    return '\n'.join(lines)
