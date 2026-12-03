#!/bin/bash
# Runs the furigana load command (#1182, #1413, api/dist/content/furiganaLoadCommand.js)
# with one reviewed list of the deployed release. Not installed by cloud-init:
# scripts/furigana-load.sh <mode> <file> sends this file through SSM
# AWS-RunShellScript with FURIGANA_MODE and FURIGANA_FILE set first.
# - FURIGANA_FILE is one of the six lists under content/furigana: the passages
#   or the question texts of one level (the load replaces that level's
#   non-passage rows only). Anything else is refused before any fetch.
# - Fetches that file at the deployed SHA (the image carries only the passage
#   list), readable by the container user, and mounts it read-only.
# - The operator container connects as the migration login from migrate.env,
#   like the deploy's loadFurigana step; no URL is passed or printed.
# - A level list also fetches that level's retired list
#   (question-texts.<level>.retired.v1.json, JLP-1006) into the same folder:
#   the load command adds it to the level list, because a list deletes every
#   row it leaves out. The retired list alone is refused here and in the command.
# - load adds FURIGANA_LOAD_CONFIRM; dry-run writes nothing.
# - Prints only the command's one JSON line.
set -euo pipefail
case "${FURIGANA_MODE:-}" in
  dry-run) confirm=() ;;
  load) confirm=(-e FURIGANA_LOAD_CONFIRM=LOAD_FURIGANA) ;;
  *) echo "FURIGANA_MODE must be dry-run or load" >&2; exit 2 ;;
esac
case "${FURIGANA_FILE:-}" in
  reading-passages.v1.json | question-texts.n5.v1.json | question-texts.n4.v1.json | \
    question-texts.n3.v1.json | question-texts.n2.v1.json | question-texts.n1.v1.json) ;;
  *) echo "FURIGANA_FILE must be one of the six content/furigana lists" >&2; exit 2 ;;
esac
cd /opt/harumaru
release="$(cat /opt/harumaru/current-release)"
[[ "$release" =~ ^[0-9a-f]{40}$ ]] || { echo "current-release is not a full git SHA" >&2; exit 1; }
dir="/opt/harumaru/content/furigana-$release"
install -d -m 755 "$dir"
curl -fsS "https://raw.githubusercontent.com/milo37/nihongo/$release/content/furigana/$FURIGANA_FILE" \
  -o "$dir/$FURIGANA_FILE"
chmod 644 "$dir/$FURIGANA_FILE"
if [[ "$FURIGANA_FILE" == question-texts.n[1-5].v1.json ]]; then
  retired="${FURIGANA_FILE%.v1.json}.retired.v1.json"
  curl -fsS "https://raw.githubusercontent.com/milo37/nihongo/$release/content/furigana/$retired" \
    -o "$dir/$retired"
  chmod 644 "$dir/$retired"
fi
/opt/harumaru/bin/render-env.sh
docker compose --profile operator run --rm --no-deps -T \
  -v "$dir:/run/furigana:ro" -e "FURIGANA_LIST_FILE=/run/furigana/$FURIGANA_FILE" \
  ${confirm[@]+"${confirm[@]}"} \
  --entrypoint node capability api/dist/content/furiganaLoadCommand.js
