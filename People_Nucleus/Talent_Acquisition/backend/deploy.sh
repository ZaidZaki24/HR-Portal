#!/usr/bin/env bash
# Reuses your v1 flow: docker build -> ECR push -> update-service.
# Set ACCOUNT_ID + REGION before running.
set -euo pipefail

ACCOUNT_ID="${ACCOUNT_ID:?set ACCOUNT_ID}"
REGION="${REGION:-ap-southeast-2}"
ECR="${ACCOUNT_ID}.dkr.ecr.${REGION}.amazonaws.com"

aws ecr get-login-password --region "$REGION" | docker login --username AWS --password-stdin "$ECR"

# App
docker build -t moxiv-app -f Dockerfile .
docker tag moxiv-app "$ECR/moxiv-app:latest"
docker push "$ECR/moxiv-app:latest"

# Worker
docker build -t moxiv-worker -f Dockerfile.worker .
docker tag moxiv-worker "$ECR/moxiv-worker-repo:latest"
docker push "$ECR/moxiv-worker-repo:latest"

# Roll out
aws ecs update-service --cluster moxiv-cluster --service moxiv-service        --force-new-deployment --region "$REGION"
aws ecs update-service --cluster moxiv-cluster --service moxiv-worker-service --force-new-deployment --region "$REGION"

echo "Deployed."
