FROM python:3.13.18-slim-bookworm@sha256:e7eb637a371cde6969075753238611dfda78dc9eeea4b5790708ebf4f1addee7 AS base
WORKDIR /app
RUN mkdir /recordings && chown 1000:10001 /recordings && chmod 2750 /recordings
ENV HF_HUB_OFFLINE=1 HF_HUB_DISABLE_TELEMETRY=1 OPENBLAS_NUM_THREADS=1 PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
COPY worker/requirements.txt .
RUN pip install --only-binary=:all: --no-cache-dir --disable-pip-version-check -r requirements.txt
RUN pip check && python -m pip uninstall -y pip
COPY contracts/jobs.json contracts/jobs.json
COPY worker/*.py ./
USER 10001:10001
CMD ["python", "worker.py"]

FROM base AS development
ENV PYTHONDEVMODE=1

FROM base AS production
