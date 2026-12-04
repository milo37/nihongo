#!/bin/bash
# Run from infra/aws with `aws login` and the environment's terraform state:
#   bash scripts/explanation-ja-publish.sh dry-run   # reports only
#   bash scripts/explanation-ja-publish.sh confirm   # publishes a new version per explained question
#   bash scripts/explanation-ja-publish.sh dry-run kanji-reading-kana   # okurigana fix, 33 questions (#1403)
#   bash scripts/explanation-ja-publish.sh dry-run reading-r3-bias      # reading round 3 options, 137 questions (#1405)
#   bash scripts/explanation-ja-publish.sh dry-run option-bias-p1       # option bias first fix, 329 questions (#1405)
#   bash scripts/explanation-ja-publish.sh dry-run option-bias-p2       # option bias second fix, 115 questions (#1436)
#   bash scripts/explanation-ja-publish.sh dry-run option-bias-p3       # option bias third fix, 8 N3 questions (#1405)
# Sends files/explanation-ja-publish.sh (or files/<group>-publish.sh) to the host (SSM AWS-RunShellScript),
# waits (at most 31 minutes), and prints the status and the command's JSON line only.
set -euo pipefail
mode="${1:-}"
case "$mode" in dry-run|confirm) ;; *) echo "usage: $0 dry-run|confirm [kanji-reading-kana|reading-r3-bias|option-bias-p1|option-bias-p2|option-bias-p3]" >&2; exit 2 ;; esac
case "${2:-}" in
  "") host=files/explanation-ja-publish.sh; label=explanation-ja-publish ;;
  kanji-reading-kana) host=files/kanji-reading-kana-publish.sh; label=kanji-reading-kana-publish ;;
  reading-r3-bias) host=files/reading-r3-bias-publish.sh; label=reading-r3-bias-publish ;;
  option-bias-p1) host=files/option-bias-p1-publish.sh; label=option-bias-p1-publish ;;
  option-bias-p2) host=files/option-bias-p2-publish.sh; label=option-bias-p2-publish ;;
  option-bias-p3) host=files/option-bias-p3-publish.sh; label=option-bias-p3-publish ;;
  *) echo "usage: $0 dry-run|confirm [kanji-reading-kana|reading-r3-bias|option-bias-p1|option-bias-p2|option-bias-p3]" >&2; exit 2 ;;
esac
iid="${INSTANCE_ID:-$(terraform output -raw instance_id)}"
params="$(python3 - "$mode" "$host" <<'PY'
import json, sys
mode, path = sys.argv[1], sys.argv[2]
lines = open(path).read().splitlines()
print(json.dumps({"commands": [f"export EXPLANATION_JA_MODE={mode}"] + lines, "executionTimeout": ["1800"]}))
PY
)"
cid="$(aws ssm send-command --instance-ids "$iid" --document-name AWS-RunShellScript \
  --comment "$label $mode" --parameters "$params" \
  --query Command.CommandId --output text)"
echo "command $cid"
# executionTimeout is 1800 s: wait that long plus a minute, then give up.
tries=0
while :; do
  st="$(aws ssm get-command-invocation --command-id "$cid" --instance-id "$iid" \
    --query Status --output text 2>/dev/null || true)"
  case "$st" in Pending|InProgress|Delayed|"") ;; *) break ;; esac
  tries=$((tries + 1))
  if [ "$tries" -ge 186 ]; then
    echo "still ${st:-unknown} after 31 minutes; command $cid" >&2
    exit 1
  fi
  sleep 10
done
echo "status $st"
for field in StandardOutputContent StandardErrorContent; do
  aws ssm get-command-invocation --command-id "$cid" --instance-id "$iid" \
    --query "$field" --output text
done | grep -E '^(\{"event":"explanation_ja_|EXPLANATION_JA_MODE|current-release|api.env|curl: )' || true
[ "$st" = Success ]
