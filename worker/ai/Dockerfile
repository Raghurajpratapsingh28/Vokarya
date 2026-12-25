FROM python:3.13.18-slim-bookworm@sha256:e7eb637a371cde6969075753238611dfda78dc9eeea4b5790708ebf4f1addee7
WORKDIR /app
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
COPY worker/ai/requirements.txt .
RUN pip install --no-cache-dir --only-binary=:all: --disable-pip-version-check -r requirements.txt && pip check
RUN python -m pip uninstall -y pip
COPY contracts/jobs.json contracts/extraction.json contracts/
COPY worker/jobs.py ./
COPY worker/ai/*.py ai/
USER 10002:10002
CMD ["python","-m","ai.worker"]
