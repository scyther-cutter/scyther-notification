DOCS ?= ../scyther-docs
CHART ?= ../scyther-chart

.PHONY: test test-all cover lint run sync-contracts check-contracts sync-fixtures

test:
	bun test

test-all:
	INTEGRATION=1 bun test

cover:
	bun test --config=./bunfig.ci.toml
	bun run scripts/coverage-gate.ts

lint:
	bunx oxlint
	bunx oxfmt --check
	bunx tsc --noEmit

run:
	docker compose up --build

sync-contracts:
	cp $(DOCS)/docs/contracts/*.json contracts/
	cp $(DOCS)/docs/contracts/examples/*.json contracts/examples/

check-contracts:
	diff -r --exclude=README.md $(DOCS)/docs/contracts contracts

sync-fixtures:
	mkdir -p test/fixtures
	cp $(CHART)/local/rabbitmq/definitions.json $(CHART)/local/rabbitmq/rabbitmq.conf test/fixtures/
