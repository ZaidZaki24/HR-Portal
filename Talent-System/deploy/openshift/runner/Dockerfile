# GitHub Actions self-hosted runner, built and run inside the cluster.
#
# The cluster API (api.ocpv2.jazz.com.pk) is on a private address, so a
# GitHub-hosted runner cannot reach it. This pod dials OUT to github.com
# instead — no inbound hole in the firewall — picks up queued jobs and runs
# `oc` against the API from inside the network.
#
# Carries the toolchain the deploy job needs: node (frontend build), python
# 3.12 (matches the backend image), git, and the oc client.
FROM registry.access.redhat.com/ubi9/nodejs-20:1

USER 0

ARG RUNNER_VERSION=2.328.0

RUN dnf -y install --nodocs python3.12 python3.12-pip git tar gzip jq findutils \
    && dnf clean all \
    && rm -rf /var/cache/dnf

# oc + kubectl for the deploy steps.
RUN curl -fsSL https://mirror.openshift.com/pub/openshift-v4/clients/ocp/stable/openshift-client-linux.tar.gz \
    | tar xz -C /usr/local/bin oc kubectl \
    && chmod +x /usr/local/bin/oc /usr/local/bin/kubectl

# The runner lives in the image read-only; entrypoint copies it onto the
# volume on first boot so registration survives a restart.
RUN mkdir -p /opt/actions-runner \
    && curl -fsSL "https://github.com/actions/runner/releases/download/v${RUNNER_VERSION}/actions-runner-linux-x64-${RUNNER_VERSION}.tar.gz" \
    | tar xz -C /opt/actions-runner \
    && /opt/actions-runner/bin/installdependencies.sh

COPY entrypoint.sh /usr/local/bin/entrypoint.sh

# OpenShift runs the pod as an arbitrary UID in group 0, so everything the
# runner touches must be group-writable rather than owned by a fixed user.
RUN chmod +x /usr/local/bin/entrypoint.sh \
    && mkdir -p /runner \
    && chgrp -R 0 /opt/actions-runner /runner \
    && chmod -R g=u /opt/actions-runner /runner /etc/passwd

USER 1001
ENV HOME=/runner RUNNER_HOME=/runner
WORKDIR /runner
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
