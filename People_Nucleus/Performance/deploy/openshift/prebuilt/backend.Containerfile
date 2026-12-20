# The backend image, finished in the cluster from files built elsewhere
# (prebuild.sh). This cluster's builds cannot reach PyPI, so the packages are
# installed where there is internet, by backend/Containerfile, and arrive here
# as app-root.tar: the whole /opt/app-root of that image (packages, scripts
# and the code). Only the base image is pulled here.
#
# Keep the settings below in step with backend/Containerfile.
FROM registry.access.redhat.com/ubi9/python-312

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/opt/app-root/src

USER 0
# A local tar is unpacked, keeping its owners (1001, group 0) and modes.
ADD app-root.tar /opt/
USER 1001
WORKDIR /opt/app-root/src

EXPOSE 8000 8001
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
