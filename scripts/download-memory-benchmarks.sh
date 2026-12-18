#!/usr/bin/env bash
set -euo pipefail

mkdir -p benchmarks/data

if [[ ! -f benchmarks/data/locomo10.json ]]; then
  curl -L --fail --retry 3 \
    https://raw.githubusercontent.com/snap-research/locomo/main/data/locomo10.json \
    -o benchmarks/data/locomo10.json
fi

if [[ ! -f benchmarks/data/longmemeval_s_cleaned.json ]]; then
  curl -L --fail --retry 3 \
    https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned/resolve/main/longmemeval_s_cleaned.json \
    -o benchmarks/data/longmemeval_s_cleaned.json
fi

echo "Downloaded LoCoMo and LongMemEval. Review their upstream licences and citation requirements before redistribution."
