# Red Hat's Python rather than Docker Hub's: corporate clusters routinely block
# docker.io, and registry.access.redhat.com needs no credentials to pull.
FROM registry.access.redhat.com/ubi9/python-312:latest

# The base image runs as user 1001; the steps below write outside its home.
USER 0
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app ./app

# Everything the app writes (database, CVs, recordings) lives in /data —
# mount a volume there so it survives container rebuilds.
#
# Group 0, group-writable: OpenShift (and any restricted-SCC platform) runs the
# container as an arbitrary user id whose group IS 0, so ownership by a named
# user would leave /data unwritable and the app dead on arrival.
RUN mkdir -p /data && chgrp -R 0 /data /app && chmod -R g=u /data /app
ENV DATA_DIR=/data HOME=/tmp
VOLUME /data
USER 1001

EXPOSE 8000
# ONE process: the rate limiter, per-interview locks and the evaluation pool
# live in memory. Do not add --workers.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--no-server-header"]
