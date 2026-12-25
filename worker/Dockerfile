FROM python:3.13.9-slim-bookworm@sha256:b685a4fa58bb19d1814d78a1ec0f0208f351452724f78b20212c984d6e124a34 AS base
WORKDIR /app
RUN mkdir /recordings && chown 1000:10001 /recordings && chmod 2750 /recordings
ENV HF_HUB_OFFLINE=1 HF_HUB_DISABLE_TELEMETRY=1 OPENBLAS_NUM_THREADS=1 PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
COPY worker/requirements.txt .
RUN pip install --only-binary=:all: --no-cache-dir --disable-pip-version-check -r requirements.txt
COPY contracts/jobs.json contracts/jobs.json
COPY worker/*.py ./
USER 10001:10001
CMD ["python", "worker.py"]

FROM base AS development
ENV PYTHONDEVMODE=1

FROM base AS production
