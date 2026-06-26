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
# Hypercorn dual-stack bind — Railway needs BOTH families for a private service:
# the deploy healthcheck (and any public edge) connects over IPv4 (0.0.0.0), while
# private networking (`*.railway.internal`, how the frontend reaches us) is IPv6
# (::). uvicorn's --host takes only one address and `::` doesn't accept IPv4, so it
# can't satisfy both; Hypercorn binds multiple addresses. See docker-compose.yml.
CMD ["sh", "-c", "uv run hypercorn app.main:app --bind 0.0.0.0:${PORT} --bind [::]:${PORT}"]
