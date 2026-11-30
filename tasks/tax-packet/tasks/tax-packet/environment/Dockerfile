# Environment image for Task #102 (tax-packet), Harbor 0.27.0, docker environment (build context: this directory).
# Run tools/stage_harbor_env.sh (package root) first: it fills stage/ with the Core runtime, the Mail and Files Apps, the
# task-owned Apps, the workspace and the stand-in runner, in the repository layout. Base image pinned by tag and by the
# digest of the recorded run (demo/tax-packet/evidence/HARBOR.md); `harbor lint --select ALL` asks for the digest.
# Node.js only: the reference (tools/mcp_run.cjs) needs no Python. The grader runs in its own image (tests/Dockerfile).
FROM node:20-bookworm-slim@sha256:2cf067cfed83d5ea958367df9f966191a942351a2df77d6f0193e162b5febfc0

# task.toml [agent] user = "agent": the non-root user the agent (and the oracle) runs as.
RUN useradd --create-home --shell /bin/bash agent

# Repository layout under /opt/pale, owned by root and read-only for the agent.
COPY stage/ /opt/pale/
ENV PALE_ROOT=/opt/pale
WORKDIR /home/agent
