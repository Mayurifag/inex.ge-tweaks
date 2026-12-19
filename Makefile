.PHONY: install dev build lint test stylelint smoke format formatting ci clean

install:
	npm ci

dev build lint test stylelint formatting:
	npm run $@

format: formatting

smoke:
	npm run smoke:build

ci: lint test stylelint formatting smoke

clean:
	rm -rf node_modules dist
