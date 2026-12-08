# bfm-pipeline

Extracts War Thunder flight-model and missile data from the community
[War-Thunder-Datamine](https://github.com/gszabi99/War-Thunder-Datamine) for BFM Analysis. How it
works and where each field comes from: [docs/PIPELINE.md](../../docs/PIPELINE.md).

Run it through mise from the repo root:

```bash
mise run data:update                                 # move to the newest datamine tag, print what changed
mise run data:extract                                # rebuild data/ from the pinned tag
mise run data:inspect -- f_16c_block_50 --path Mass  # look at raw datamine fields
```

The pinned datamine version and the roster rules live in [`pipeline.toml`](pipeline.toml). The
first run downloads a sparse, shallow copy of the datamine into `.cache/datamine/<ref>` (about
250 MB, a few seconds); later runs reuse it.
