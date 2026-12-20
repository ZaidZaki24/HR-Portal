# Nucleus backend (API + agent worker share this image; the command differs).
# Based on OpenShift's internal UBI9 Python builder image (no external registry
# pulls, runs cleanly under the restricted SCC).
FROM image-registry.openshift-image-registry.svc:5000/openshift/python:3.12-ubi9
WORKDIR /opt/app-root/src
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY . ./
# Group-0 access for the arbitrary runtime UID (OpenShift restricted SCC).
RUN chmod -R g=u /opt/app-root/src
EXPOSE 8000
CMD ["uvicorn","app.main:app","--host","0.0.0.0","--port","8000","--no-server-header"]
