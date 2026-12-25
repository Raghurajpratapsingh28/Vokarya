FROM python:3.13.9-slim-bookworm@sha256:b685a4fa58bb19d1814d78a1ec0f0208f351452724f78b20212c984d6e124a34
WORKDIR /app
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
COPY worker/ai/requirements.txt .
RUN pip install --no-cache-dir --only-binary=:all: --disable-pip-version-check -r requirements.txt && pip check
COPY contracts/jobs.json contracts/extraction.json contracts/
COPY worker/jobs.py ./
COPY worker/ai/*.py ai/
USER 10002:10002
CMD ["python","-m","ai.worker"]
