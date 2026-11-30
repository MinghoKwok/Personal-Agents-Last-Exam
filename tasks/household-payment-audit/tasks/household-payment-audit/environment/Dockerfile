# Harbor image for Task #129 (household-payment-audit). Build context: this environment/ directory (Harbor's docker
# environment). Run tools/stage_harbor_env.sh first: it copies the Core runtime, the Files and Mail Apps and the workspace
# documents into stage/ in the repository layout; no reference file (solution/, tools/, tests/) enters the image. The same image serves the separate verifier
# (task.toml [verifier] environment_mode = "separate"), which needs python3 for tests/test.sh.
# Python 3.12 from its official slim image and the Node.js 20 binary from the official Node image: the build needs no
# package download. Both bases are pinned by tag and digest (harbor lint unpinned-image); recorded in
# demo/household-payment-audit/evidence/HARBOR.md.
FROM node:20-bookworm-slim@sha256:2cf067cfed83d5ea958367df9f966191a942351a2df77d6f0193e162b5febfc0 AS node
FROM python:3.12-slim@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016
COPY --from=node /usr/local/bin/node /usr/local/bin/node
RUN node --version && python3 --version && useradd --create-home --shell /bin/bash agent
COPY stage/ /opt/pale/
ENV PALE_ROOT=/opt/pale
WORKDIR /home/agent
