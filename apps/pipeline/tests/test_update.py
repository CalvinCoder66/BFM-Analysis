from pathlib import Path

import pytest

from bfm_pipeline.fetch import DatamineError
from bfm_pipeline.update import change_summary, newest_tag, pin_ref


def test_newest_tag_compares_versions_number_by_number() -> None:
    # As text, 2.62.0.3 sorts after 2.62.0.27 and 2.9 after 2.62.
    tags = ['2.59.0.65', '2.62.0.3', '2.62.0.27', '2.9.0.1', 'latest', 'v2.70']
    assert newest_tag(tags) == '2.62.0.27'
    with pytest.raises(DatamineError):
        newest_tag(['master', 'latest'])


def test_pin_ref_changes_only_the_source_ref(tmp_path: Path) -> None:
    config = tmp_path / 'pipeline.toml'
    config.write_text(
        '[source]\n# A game-version tag.\nref = "2.59.0.65"\n\n[roster]\nbr_min = 12.0\n',
        encoding='utf-8',
    )
    pin_ref(config, '2.62.0.27')
    assert config.read_text(encoding='utf-8') == (
        '[source]\n# A game-version tag.\nref = "2.62.0.27"\n\n[roster]\nbr_min = 12.0\n'
    )


def test_change_summary_names_added_removed_and_changed_fields() -> None:
    def jet(name: str, mass: float, patch: str) -> dict[str, object]:
        return {'name': name, 'emptyMass_kg': mass, 'br': 13.0, 'gamePatch': patch}

    before = {
        'aircraft': {
            'a': jet('Alpha', 9000, '2.59'),
            'b': jet('Bravo', 9000, '2.59'),
            'c': jet('Charlie', 9000, '2.59'),
        },
    }
    after = {
        'aircraft': {
            'a': jet('Alpha', 9000, '2.62'),  # only the patch moved: unchanged
            'b': jet('Bravo', 9100, '2.62'),
            'd': jet('Delta', 9000, '2.62'),
        },
    }
    text = change_summary('2.59', '2.62', before, after)
    assert '## Datamine 2.59 → 2.62' in text
    assert '3 now (1 added, 1 removed, 1 changed, 1 unchanged).' in text
    assert '**Added:** Delta (`d`)' in text
    assert '**Removed:** Charlie (`c`)' in text
    assert '- Bravo (`b`): emptyMass_kg' in text
    assert 'Alpha' not in text
