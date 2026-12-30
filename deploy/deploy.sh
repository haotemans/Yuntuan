#!/usr/bin/env bash
# Usage: ~/yuantuan/deploy.sh [--workspace | --plan | --cleanup] <full-commit-sha>
set -euo pipefail
umask 077
root="$HOME/yuantuan"
# Serialize snapshot creation, the Compose switch and post-deployment retention.
exec flock -n "$root" python3 -EBs "$root/src/deploy/release.py" "$@"
