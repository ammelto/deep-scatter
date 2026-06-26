# Deep Scatter Service

Python middleware that fetches NASA's [Meteorite Landings](https://data.nasa.gov/dataset/meteorite-landings)
dataset and serves globe-ready landing locations to the frontend.

It exists as a separate service (rather than fetching NASA directly from the
browser) so that later passes can **join richer data** onto each location
server-side before it reaches the globe. For now it does one thing: turn the raw
dataset into a list of `{ id, name, lat, lng, ... }` points.

## Endpoints

| Method | Path            | Description                                                   |
| ------ | --------------- | ------------------------------------------------------------- |
| GET    | `/api/landings` | Landing locations for the globe. `?limit=N`, `?refresh=true`. |
| GET    | `/healthz`      | Liveness check.                                               |
| GET    | `/docs`         | Auto-generated OpenAPI UI.                                    |

`/api/landings` returns:

```json
{
  "count": 38401,
  "landings": [
    {
      "id": "1",
      "name": "Aachen",
      "lat": 50.775,
      "lng": 6.08333,
      "mass": 21.0,
      "recclass": "L5",
      "fall": "Fell",
      "year": 1880
    }
  ]
}
```

Records without usable coordinates (missing, out of range, or the `(0,0)`
null-island placeholder) are dropped — they can't be placed on the globe.

## Running

Requires [uv](https://docs.astral.sh/uv/).

```bash
cd service
uv run uvicorn app.main:app --reload --port 8000
```

The cache is warmed at startup, so the first request is fast. The parsed
snapshot is held in memory for `DEEP_SCATTER_CACHE_TTL_SECONDS` (default 6h);
the dataset is effectively static.

### Tests

```bash
uv run pytest
```

### Docker

```bash
docker build -t deep-scatter-service .
docker run -p 8000:8000 deep-scatter-service
```

## Configuration

Environment variables (prefix `DEEP_SCATTER_`):

| Variable                             | Default                 | Notes                                    |
| ------------------------------------ | ----------------------- | ---------------------------------------- |
| `DEEP_SCATTER_NASA_DATASET_URL`      | NASA legacy JSON export | Source dataset (Socrata-shaped JSON).    |
| `DEEP_SCATTER_CACHE_TTL_SECONDS`     | `21600`                 | How long a fetched snapshot stays fresh. |
| `DEEP_SCATTER_FETCH_TIMEOUT_SECONDS` | `60`                    | Upstream fetch budget (~12 MB payload).  |
| `DEEP_SCATTER_CORS_ORIGINS`          | localhost 5173/3000     | Allowed browser origins (JSON list).     |

## How it parses

The upstream payload is the classic Socrata export: a `meta` block describing
the columns and a `data` array whose rows are **positional** lists. The parser
resolves the columns it needs by `fieldName → index` from the metadata rather
than hard-coding offsets, so it survives column reordering. See `app/nasa.py`.
