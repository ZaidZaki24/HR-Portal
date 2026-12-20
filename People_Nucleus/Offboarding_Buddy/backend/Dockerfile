# Jazzmin API image (Red Hat UBI 9, Node 22; runs as a non-root user, as
# OpenShift requires). Built two ways:
#   - by GitHub Actions, which has internet: installs packages here with npm ci;
#   - by OpenShift from an upload (openshift/deploy-from-laptop.sh): the cluster
#     can't reach npm, so node_modules arrives prepared and the install is skipped.
FROM registry.access.redhat.com/ubi9/nodejs-22:1@sha256:623c4bda86a58190bb410ff85b7b3f8eaf16d8ead17d57388b9db1b6672c1742

WORKDIR /opt/app-root/src

COPY --chown=1001:0 . .

# Dev tools (ESLint) stay out of the image. The optional sentiment model is
# skipped too: it's off in production and its native
# downloads are blocked by the firewall. postinstall runs `prisma generate`.
# Prisma's engines arrive without the exec bit when prepared on Windows.
RUN if [ -d node_modules ]; then \
      echo "Using node_modules prepared outside the cluster"; \
    else \
      npm ci --omit=optional --omit=dev --no-audit --no-fund && npm cache clean --force; \
    fi \
 && (chmod +x node_modules/@prisma/engines/schema-engine-* 2>/dev/null || true) \
 && chmod -R g=u /opt/app-root/src

ENV NODE_ENV=production \
    PORT=8080 \
    SKIP_SENTIMENT_MODEL=true \
    CHECKPOINT_DISABLE=1 \
    PRISMA_HIDE_UPDATE_MESSAGE=1

EXPOSE 8080
CMD ["node", "src/index.js"]
