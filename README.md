# The Portrait Pour

![make.fun competition](https://make.fun/badge/u-anhtan7d123-shiba-barista-latte-art-sprint-ef81c17f.svg)
![rank](https://make.fun/badge/u-anhtan7d123-shiba-barista-latte-art-sprint-ef81c17f/RizqiAlm/u-anhtan7d123-shiba-barista-latte-art-sprint-ef81c17f/rank.svg)
![reward](https://make.fun/badge/u-anhtan7d123-shiba-barista-latte-art-sprint-ef81c17f/RizqiAlm/u-anhtan7d123-shiba-barista-latte-art-sprint-ef81c17f/reward.svg)

Entry for the make.fun bounty **Shiba Barista Latte Art Sprint**:
https://make.fun/c/u-anhtan7d123-shiba-barista-latte-art-sprint-ef81c17f

A very serious Shiba barista — apron, bow tie, name tag, concentration
tongue out — pours steamed milk into a ceramic cup, and the latte art
taking shape in the foam is a portrait of himself.

The picture is drawn entirely in code. `main.ts` contains a small
rasterizer (ellipses, polygons, tapered curves, 2x supersampling) and a
hand-rolled PNG encoder using only `node:zlib`. Running it writes a
deterministic 1024x1024 `entry.png` to `$MAKEFUN_OUTPUT_DIR` (default
`/output`): same bytes on every run, no external assets or dependencies.

## Run

```sh
MAKEFUN_OUTPUT_DIR=/output node main.ts
```

## License

MIT — see `LICENSE`.
