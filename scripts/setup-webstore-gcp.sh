#!/usr/bin/env bash
# One-time Google Cloud setup for .github/workflows/webstore.yml, run in Cloud
# Shell: enables the APIs, creates the service account and lets GitHub
# Actions in hibira-io/browser-extension act as it (Workload Identity
# Federation, no key). Safe to run again. Prints the repository variables.
set -euo pipefail
P="${1:-pusher-512406}"
REPO="hibira-io/browser-extension"
N="$(gcloud projects describe "$P" --format='value(projectNumber)')"
SA="hibi-webstore@$P.iam.gserviceaccount.com"
gcloud services enable chromewebstore.googleapis.com iamcredentials.googleapis.com sts.googleapis.com iam.googleapis.com --project="$P"
gcloud iam service-accounts describe "$SA" --project="$P" >/dev/null 2>&1 ||
  gcloud iam service-accounts create hibi-webstore --display-name="Hibi for Chrome Web Store uploads" --project="$P"
gcloud iam workload-identity-pools describe github --location=global --project="$P" >/dev/null 2>&1 ||
  gcloud iam workload-identity-pools create github --location=global --display-name=GitHub --project="$P"
gcloud iam workload-identity-pools providers describe browser-extension --location=global --workload-identity-pool=github --project="$P" >/dev/null 2>&1 ||
  gcloud iam workload-identity-pools providers create-oidc browser-extension --location=global --workload-identity-pool=github --project="$P" \
    --issuer-uri=https://token.actions.githubusercontent.com \
    --attribute-mapping=google.subject=assertion.sub,attribute.repository=assertion.repository \
    --attribute-condition="assertion.repository=='$REPO'"
gcloud iam service-accounts add-iam-policy-binding "$SA" --project="$P" --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/projects/$N/locations/global/workloadIdentityPools/github/attribute.repository/$REPO" --format=none
echo
echo "GCP_SERVICE_ACCOUNT=$SA"
echo "GCP_WIF_PROVIDER=projects/$N/locations/global/workloadIdentityPools/github/providers/browser-extension"
