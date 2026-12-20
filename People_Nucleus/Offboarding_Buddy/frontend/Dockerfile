# Jazzmin web image: the React app served by nginx, which also forwards /api/ to
# the jazzmin-api Service. Built two ways:
#   - by GitHub Actions, which has internet: builds the site here;
#   - by OpenShift from an upload (openshift/deploy-from-laptop.sh): the cluster
#     can't reach npm, so dist/ arrives already built and this stage just passes it on.

# ---- build the static site ----
FROM registry.access.redhat.com/ubi9/nodejs-22:1@sha256:623c4bda86a58190bb410ff85b7b3f8eaf16d8ead17d57388b9db1b6672c1742 AS build
WORKDIR /opt/app-root/src
COPY --chown=1001:0 . .
# VITE_API_BASE_URL is deliberately unset: the app calls /api on its own address,
# and nginx below passes that on to the backend.
RUN if [ -f dist/index.html ]; then \
      echo "Using site built outside the cluster"; \
    else \
      npm ci --no-audit --no-fund && npm run build; \
    fi

# ---- serve it ----
FROM registry.access.redhat.com/ubi9/nginx-124:1@sha256:728394512286300a97db9519960fc98459e5cf8dd576eea0c31b8bdd9369a487
COPY nginx/nginx.conf /etc/nginx/nginx.conf
COPY --from=build /opt/app-root/src/dist /opt/app-root/src
EXPOSE 8080
CMD ["nginx", "-g", "daemon off;"]
