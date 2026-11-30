# Verifier image for Task #102 (tax-packet), Harbor 0.27.0, [verifier] environment_mode = "separate".
# Harbor builds the separate verifier from this directory when it holds a Dockerfile, and then does not upload tests/:
# the image owns /tests. tests/test.sh needs bash and Python 3 (standard library only). Run tools/stage_harbor_env.sh
# (package root) first: stage/ holds environment/workspace/files/{seed.json,catalog.json}, which tests/test_outcomes.py
# reads relative to the task directory (here /). Base image pinned by tag and by the digest of the recorded run
# (demo/tax-packet/evidence/HARBOR.md).
FROM python:3.12-slim@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016
COPY stage/ /
COPY test.sh test_outcomes.py gold.json rubrics.yaml hints.md /tests/
RUN chmod 0755 /tests/test.sh
