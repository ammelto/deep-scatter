"""Command-line entry point: ``python -m training train|predict`` (also ``field-train``)."""

from __future__ import annotations

import argparse
from dataclasses import replace

import numpy as np

from synthetic.sampling.params import make_rng
from training.config import TrainConfig
from training.geometry.cone import sample_cone


def _train(args: argparse.Namespace) -> None:
    from training.net.train import train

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
    from training.net.infer import predict_at_site, predict_field
    from training.net.train import load_checkpoint

    net, cfg = load_checkpoint(args.checkpoint, device=args.device)

    # A real site (cone + pose from the parquet) takes precedence over a sampled cone.
    if args.site_name is not None:
        from training.geometry.sites import get_site_cone

        sc = get_site_cone(args.site_name)
        cone, alpha0, lat, lng = sc.cone, sc.alpha0_deg, sc.lat, sc.lng
        print(f"site {sc.name!r}: mass_total={sc.mass_total_kg:.3f} kg  cone={cone}")
        if not sc.recoverable:
            print("  ! WARNING: total mass below the recovery threshold — unlikely to be findable")
    else:
        cone = sample_cone(make_rng(args.cone_seed))
        alpha0, lat, lng = args.alpha0, None, None
        print(f"cone (seed={args.cone_seed}): {cone}")
        if args.site is not None:
            lat, lng = (float(x) for x in args.site.split(","))

    field = predict_field(net, cone, device=args.device)
    peak = np.unravel_index(int(field.argmax()), field.shape)
    print(f"field {field.shape}  sum={field.sum():.4f}  peak cell={peak}  peak p={field.max():.4f}")

    if lat is not None:
        placed = predict_at_site(net, cone, cfg, alpha0, lat, lng, device=args.device)
        top = placed["cells"][int(field.ravel().argmax())]
        print(
            f"placed at ({lat:.4f}, {lng:.4f}) alpha0={alpha0:.1f} deg  "
            f"peak -> lat {top[0]:.4f} lng {top[1]:.4f}"
        )


def _evaluate(args: argparse.Namespace) -> None:
    from training.net.train import load_checkpoint

    net, cfg = load_checkpoint(args.checkpoint, device=args.device)

    if args.strewnfields:
        from training.net.eval import evaluate_strewnfields

        r = evaluate_strewnfields(net, cfg, device=args.device)
        print(f"held-out strewn-field overlap over {r.n_sites} sites (nats):")
        print(f"  mean log p̂ at stones = {r.mean_logp:.4f}")
        print(f"  uniform baseline      = {r.uniform_logp:.4f}   (higher than this = useful)")
        print(f"  mean stone coverage   = {r.mean_coverage:.1%} inside predicted extent")
        worst = sorted((s.mean_logp, n) for n, s in r.per_site if s.in_grid)[:3]
        best = sorted(((s.mean_logp, n) for n, s in r.per_site if s.in_grid), reverse=True)[:3]
        print(f"  best:  {[n for _, n in best]}")
        print(f"  worst: {[n for _, n in worst]}")
        return

    from training.net.eval import held_out_kl

    m = held_out_kl(
        net, cfg, n_cones=args.n_cones, target_n_per_cone=args.target_n, device=args.device
    )
    print(f"held-out over {m.n_cones} cones (nats):")
    print(f"  cross-entropy H(p*,p̂) = {m.mean_ce:.4f}")
    print(f"  target entropy H(p*)  = {m.mean_entropy:.4f}")
    print(f"  KL(p* || p̂)          = {m.mean_kl:.4f}   (lower is better; 0 = perfect)")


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
    p.add_argument("--site-name", dest="site_name", type=str, default=None,
                   help="real site name (cone + pose from nasa_site_cones.parquet)")
    p.add_argument("--cone-seed", dest="cone_seed", type=int, default=0)
    p.add_argument("--site", type=str, default=None, help="'lat,lng' to geolocate a sampled cone")
    p.add_argument("--alpha0", type=float, default=0.0, help="centre azimuth, degrees")
    p.add_argument("--device", type=str, default="cpu")
    p.set_defaults(func=_predict)

    ev = sub.add_parser("evaluate", help="held-out KL, or strewn-field overlap with --strewnfields")
    ev.add_argument("--checkpoint", required=True)
    ev.add_argument("--strewnfields", action="store_true",
                    help="score against the held-out strewn-field ground truth instead of KL")
    ev.add_argument("--n-cones", dest="n_cones", type=int, default=64)
    ev.add_argument("--target-n", dest="target_n", type=int, default=64,
                    help="trajectories per held-out target (higher = lower-variance reference)")
    ev.add_argument("--device", type=str, default="cpu")
    ev.set_defaults(func=_evaluate)

    args = parser.parse_args(argv)
    args.func(args)


if __name__ == "__main__":
    main()
