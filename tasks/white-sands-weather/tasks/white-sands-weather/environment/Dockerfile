# Environment image for Task #95 (white-sands-weather) under Harbor 0.27.0. Build context: this directory.
# Run tools/stage_harbor_env.sh (package root) first: it fills stage/ (gitignored) with the PALE Core (runtime/), Gustline
# (apps/gustline, #126, not merged; from $GUSTLINE_DIR), the package tools solution/solve.sh runs, and environment/workspace/,
# in the repository layout. tests/ is never in this image; Harbor uploads it only to the verifier container.
# The task has no tests/Dockerfile, so Harbor's separate verifier is built from this same image: python3 for tests/test.sh
# (standard library only), Node 20 for the Core and Gustline (no npm packages). The build needs no network: Python comes from
# the base image and the Node 20 binary from the official Node image (no apt or npm step).
# Base images pinned by tag and digest (harbor lint --select ALL, unpinned-image); the digests are also listed in
# demo/white-sands-weather/evidence/HARBOR.md.
FROM node:20-bookworm-slim@sha256:2cf067cfed83d5ea958367df9f966191a942351a2df77d6f0193e162b5febfc0 AS node
FROM python:3.12-slim@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016
COPY --from=node /usr/local/bin/node /usr/local/bin/node
RUN useradd --create-home --shell /bin/bash agent
COPY stage/ /opt/pale/
RUN chmod -R a+rX,go-w /opt/pale && node --version && python3 --version
ENV PALE_ROOT=/opt/pale
WORKDIR /home/agent
