# The web app's image, finished in the cluster from files built elsewhere
# (prebuild.sh). This cluster's builds cannot reach npm, so the app is built
# where there is internet, by web/Containerfile, and arrives here as src.tar:
# that image's /opt/app-root/src (the standalone server, its static files and
# public/). Only the base image is pulled here.
#
# Keep the settings below in step with web/Containerfile.
FROM registry.access.redhat.com/ubi9/nodejs-22-minimal

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0

USER 0
# A local tar is unpacked, keeping its owners (1001, group 0) and modes, so
# .next/cache stays writable for OpenShift's random user ID.
ADD src.tar /opt/app-root/
USER 1001
WORKDIR /opt/app-root/src

EXPOSE 3000
CMD ["node", "server.js"]
