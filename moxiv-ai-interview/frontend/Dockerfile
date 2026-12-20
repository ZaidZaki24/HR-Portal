# Red Hat's Node rather than Docker Hub's: corporate clusters routinely block
# docker.io, and registry.access.redhat.com needs no credentials to pull.
FROM registry.access.redhat.com/ubi9/nodejs-22:1 AS build
USER 0
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# Baked into the bundle at build time: the address browsers use to reach the API.
ARG NEXT_PUBLIC_API_BASE=http://localhost:8000
ENV NEXT_PUBLIC_API_BASE=$NEXT_PUBLIC_API_BASE
RUN npm run build

FROM registry.access.redhat.com/ubi9/nodejs-22:1
USER 0
WORKDIR /app
ENV NODE_ENV=production HOME=/tmp PORT=3000 HOSTNAME=0.0.0.0
# The standalone bundle: server.js plus only the modules it imports.
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
# Group 0 and group-writable so the image also runs under an arbitrary user id
# (OpenShift restricted SCC); Next writes its cache under .next at runtime.
RUN chgrp -R 0 /app && chmod -R g=u /app
USER 1001
EXPOSE 3000
CMD ["node", "server.js"]
