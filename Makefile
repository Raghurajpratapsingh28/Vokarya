.PHONY: help setup format format-check lint typecheck test build check compose-check start stop status migrate seed backup restore smoke smoke-recording deploy
RUFF ?= $(if $(wildcard .venv/bin/ruff),$(CURDIR)/.venv/bin/ruff,ruff)
PYTHON ?= $(if $(wildcard .venv/bin/python),$(CURDIR)/.venv/bin/python,python3)

help:
	@echo 'setup | format | check | start | seed | integration | models | contracts | migrate | smoke | smoke-recording | weights MODEL=tiny | smoke-transcription SAMPLE=... | benchmark SAMPLE=... | eval-ai | status | stop | backup-encrypted | restore-encrypted FILE=... | backup | restore FILE=... | logs | soak | preflight | deploy | rollback | resume | observe | prod-backup | prod-restore'
setup:
	node scripts/setup.mjs
	npm ci --ignore-scripts --no-fund --no-audit
	npm run generate
format:
	npm run format
	$(RUFF) format worker scripts
format-check:
	npm run format:check
	$(RUFF) format --check worker scripts
lint:
	npm run lint
	$(RUFF) check worker scripts
	@for script in db/*.sh scripts/*.sh; do sh -n "$$script" || exit 1; done
typecheck:
	npm run typecheck
	node_modules/.bin/tsc --noEmit --target ES2023 --module NodeNext --strict --skipLibCheck --allowImportingTsExtensions contracts/client.d.ts prisma.config.ts scripts/migrate.ts
test:
	npm test
	cd worker && $(PYTHON) -m unittest discover -s tests -v
build:
	npm run build
	$(PYTHON) -m compileall -q worker
compose-check:
	sh scripts/compose-check.sh
check: format-check lint typecheck test build compose-check release-test
	npm run validate
	node --experimental-strip-types scripts/contracts.mjs --check
.PHONY: models integration contracts
models:
	$(PYTHON) scripts/integration.py --write
	npm run generate
integration:
	$(PYTHON) scripts/integration.py
contracts:
	node --experimental-strip-types scripts/contracts.mjs
migrate:
	npm run migrate
start stop status logs seed backup restore:
	sh scripts/dev.sh $@
smoke-recording:
	$(PYTHON) scripts/integration.py --smoke-recording
smoke:
	node --env-file-if-exists=.env scripts/smoke.mjs
deploy:
	sh scripts/deploy.sh deploy

.PHONY: weights smoke-transcription benchmark
MODEL ?= tiny
weights:
	$(PYTHON) worker/weights.py "$(MODEL)"
smoke-transcription:
	$(PYTHON) scripts/integration.py --smoke-transcription
benchmark:
	WHISPER_MODEL=tiny $(PYTHON) scripts/integration.py --benchmark
	WHISPER_MODEL=base $(PYTHON) scripts/integration.py --benchmark

.PHONY: eval-ai eval-ai-live
eval-ai:
	cd worker && AI_LIVE_EVAL=off $(PYTHON) -m tests.evaluate
eval-ai-live:
	@test "$$AI_LIVE_EVAL" = authorize-synthetic-60 && test "$$EXTERNAL_AI_ENABLED" = true && test -n "$$OPENAI_API_KEY" && test -n "$$AI_MONTHLY_BUDGET_INR" || { echo "Explicit synthetic evaluation opt-in, cap and credentials required"; exit 1; }
	cd worker && $(PYTHON) -m tests.evaluate

.PHONY: backup-encrypted restore-encrypted
backup-encrypted:
	@bash scripts/secure-backup.sh backup
restore-encrypted:
	@bash scripts/secure-backup.sh restore

.PHONY: soak logs
soak:
	WHISPER_MODEL=$(MODEL) $(PYTHON) scripts/integration.py --soak

.PHONY: preflight rollback resume observe prod-backup prod-restore scan scan-deps drill release-test
preflight rollback resume observe:
	sh scripts/deploy.sh $@
prod-backup:
	sh scripts/deploy.sh backup
prod-restore:
	sh scripts/deploy.sh restore
scan-deps:
	python3 scripts/security.py deps
scan: scan-deps
	python3 scripts/security.py source
drill:
	python3 scripts/drill.py
release-test:
	python3 -m unittest discover -s scripts -p 'test_*.py'
