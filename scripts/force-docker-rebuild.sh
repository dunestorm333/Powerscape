#!/usr/bin/env sh
# Rebuild and restart the Compose stack from scratch: stop the containers, then bring them back up
# with a fresh image build. Run it as `npm run docker:rebuild` from the repository root.
set -eu

docker compose down
docker compose up --build -d
