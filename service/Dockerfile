# syntax=docker/dockerfile:1
FROM python:3.11-slim AS base
WORKDIR /service

# uv for fast, reproducible installs.
COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /bin/

# Install from the lockfile so the image is reproducible. Copy only the manifest
# + lock first so this layer caches until dependencies actually change.
COPY pyproject.toml uv.lock ./
RUN uv sync --no-dev --frozen

COPY app ./app

ENV PORT=8000
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD python -c "import urllib.request,os,sys; sys.exit(0 if urllib.request.urlopen('http://localhost:'+os.environ.get('PORT','8000')+'/healthz').status==200 else 1)"
# Single dual-stack bind on `[::]`. On Linux (Railway + the compose containers) an
# IPv6 wildcard socket is dual-stack (IPV6_V6ONLY=0), so one `[::]` listener serves
# BOTH the IPv4 deploy healthcheck and IPv6 private networking (`*.railway.internal`,
# how the frontend reaches us). Do NOT also bind 0.0.0.0 — the dual-stack `[::]`
# socket already owns the IPv4 space, so a second bind dies with EADDRINUSE. (uvicorn
# couldn't do this: it forces v6-only, hence the switch to Hypercorn.)
CMD ["sh", "-c", "uv run --no-sync hypercorn app.main:app --bind [::]:${PORT}"]
