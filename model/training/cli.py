"""Command-line entry point: ``python -m training train|predict`` (also ``field-train``)."""

from __future__ import annotations

import argparse
from dataclasses import replace

import numpy as np

from synthetic.params import make_rng

from .cone import sample_cone
from .config import TrainConfig


def _train(args: argparse.Namespace) -> None:
    from .train import train

    cfg = TrainConfig()
    overrides = {
        k: v
        for k, v in vars(args).items()
        if k in TrainConfig.__slots__ and v is not None
    }
    cfg = replace(cfg, **overrides)
    path = train(cfg)
    print(f"checkpoint written to {path}")


def _predict(args: argparse.Namespace) -> None:
    from .infer import predict_at_site, predict_field
    from .train import load_checkpoint

    net, cfg = load_checkpoint(args.checkpoint, device=args.device)
    cone = sample_cone(make_rng(args.cone_seed))
    field = predict_field(net, cone, device=args.device)

    peak = np.unravel_index(int(field.argmax()), field.shape)
    print(f"cone (seed={args.cone_seed}): {cone}")
    print(f"field {field.shape}  sum={field.sum():.4f}  peak cell={peak}  peak p={field.max():.4f}")

    if args.site is not None:
        lat, lng = (float(x) for x in args.site.split(","))
        placed = predict_at_site(net, cone, cfg, args.alpha0, lat, lng, device=args.device)
        top = placed["cells"][int(field.ravel().argmax())]
        print(
            f"placed at ({lat}, {lng}) alpha0={args.alpha0} deg  "
            f"peak -> lat {top[0]:.4f} lng {top[1]:.4f}"
        )


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="training", description=__doc__)
    sub = parser.add_subparsers(dest="cmd", required=True)

    t = sub.add_parser("train", help="train the field predictor")
    t.add_argument("--steps", type=int)
    t.add_argument("--batch", type=int)
    t.add_argument("--n-per-cone", dest="n_per_cone", type=int)
    t.add_argument("--lr", type=float)
    t.add_argument("--lam", type=float)
    t.add_argument("--seed", type=int)
    t.add_argument("--device", type=str, help="cpu | cuda | mps")
    t.add_argument("--physics", type=str, choices=("numpy", "torch"), help="target backend")
    t.add_argument("--workers", type=int, help="parallel target-building processes (numpy only)")
    t.add_argument("--out", dest="out_dir", type=str)
    t.set_defaults(func=_train)

    p = sub.add_parser("predict", help="predict a field from a checkpoint")
    p.add_argument("--checkpoint", required=True)
    p.add_argument("--cone-seed", dest="cone_seed", type=int, default=0)
    p.add_argument("--site", type=str, default=None, help="'lat,lng' to geolocate the field")
    p.add_argument("--alpha0", type=float, default=0.0, help="centre azimuth, degrees")
    p.add_argument("--device", type=str, default="cpu")
    p.set_defaults(func=_predict)

    args = parser.parse_args(argv)
    args.func(args)


if __name__ == "__main__":
    main()
