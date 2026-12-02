#!/bin/bash
# Run from infra/aws with `aws login` and the environment's terraform state:
#   bash scripts/furigana-load.sh dry-run question-texts.n5.v1.json   # reports only
#   bash scripts/furigana-load.sh load question-texts.n5.v1.json      # writes that list
# The file is one of reading-passages.v1.json, question-texts.n5..n1.v1.json.
# Sends files/furigana-load.sh to the host (SSM AWS-RunShellScript), waits (at
# most 16 minutes), and prints the status and the command's JSON line only.
set -euo pipefail
mode="${1:-}"
file="${2:-}"
usage="usage: $0 dry-run|load reading-passages.v1.json|question-texts.n5.v1.json|…|question-texts.n1.v1.json"
case "$mode" in dry-run|load) ;; *) echo "$usage" >&2; exit 2 ;; esac
case "$file" in
  reading-passages.v1.json|question-texts.n[1-5].v1.json) ;;
  *) echo "$usage" >&2; exit 2 ;;
esac
iid="${INSTANCE_ID:-$(terraform output -raw instance_id)}"
params="$(python3 - "$mode" "$file" <<'PY2'
import json, sys
mode, name = sys.argv[1], sys.argv[2]
lines = open("files/furigana-load.sh").read().splitlines()
print(json.dumps({"commands": [f"export FURIGANA_MODE={mode}", f"export FURIGANA_FILE={name}"] + lines, "executionTimeout": ["900"]}))
PY2
)"
cid="$(aws ssm send-command --instance-ids "$iid" --document-name AWS-RunShellScript \
  --comment "furigana-load $mode $file" --parameters "$params" \
  --query Command.CommandId --output text)"
echo "command $cid"
# executionTimeout is 900 s: wait that long plus a minute, then give up.
tries=0
while :; do
  st="$(aws ssm get-command-invocation --command-id "$cid" --instance-id "$iid" \
    --query Status --output text 2>/dev/null || true)"
  case "$st" in Pending|InProgress|Delayed|"") ;; *) break ;; esac
  tries=$((tries + 1))
  if [ "$tries" -ge 96 ]; then
    echo "still ${st:-unknown} after 16 minutes; command $cid" >&2
    exit 1
  fi
  sleep 10
done
echo "status $st"
for field in StandardOutputContent StandardErrorContent; do
  aws ssm get-command-invocation --command-id "$cid" --instance-id "$iid" \
    --query "$field" --output text
done | grep -E '^(\{"event":"furigana_|FURIGANA_|current-release|curl: )' || true
[ "$st" = Success ]
