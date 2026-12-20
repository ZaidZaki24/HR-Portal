# Ascend — production image for OpenShift.
#
# The cluster cannot download npm packages or fonts, so the app is built on a
# workstation by deploy/build.sh and only the finished standalone server is
# uploaded. This file sits at the root of that upload.
#
# Runs as OpenShift's random UID, so everything it writes is group 0 with
# group-write. Runtime state is files on the volume mounted at /app/storage:
# data/ and public/scorm-packages are symlinks into it. The catalogue in
# data-seed/ is put on the volume the first time it starts empty.

FROM registry.access.redhat.com/ubi9/nodejs-22-minimal
USER 0
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=8080 \
    HOSTNAME=0.0.0.0
COPY standalone/ ./
COPY static ./.next/static
COPY public ./public
COPY data-seed ./data-seed
# Schema migrations, applied by the app on first start.
COPY db ./db
COPY entrypoint.sh ./entrypoint.sh
RUN rm -rf data public/scorm-packages \
 && mkdir -p storage \
 && ln -s /app/storage/data data \
 && ln -s /app/storage/scorm-packages public/scorm-packages \
 && chmod +x entrypoint.sh \
 && chgrp -R 0 /app && chmod -R g=u /app
USER 1001
EXPOSE 8080
CMD ["./entrypoint.sh"]
