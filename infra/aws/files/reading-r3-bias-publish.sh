#!/bin/bash
# Runs the Japanese explanation command (api/dist/content/explanationJaPublishCommand.js)
# with the reading round 3 file group (#1405, #1410): the 89 reading round 3
# questions whose options gave the answer away get a new version with the new
# options and explanation (answer, passage and question text unchanged).
# STAGING already has round 3, so the plain question set publish would add these
# as new questions; PROD has no round 3 yet and takes the plain publish instead.
# Not installed by cloud-init: scripts/explanation-ja-publish.sh <mode> reading-r3-bias
# sends this file through SSM AWS-RunShellScript with EXPLANATION_JA_MODE set first.
# - Fetches the five files of READING_R3_FILE_NAMES at the deployed SHA into set/
#   and at e8fcf3c9 (dev just before #1410, the options now published) into
#   previous/: the published questions are matched by it.
# - The group file content/translations/reading-r3-bias.v1.json first exists in
#   fb3630df (#1410), so a release without the group input stops at its fetch
#   (curl -f) before the command runs.
# - DATABASE_URL comes from api.env through the environment, never the command line.
# - Prints only the command's one JSON line (no email, secret or URL in it).
set -euo pipefail
case "${EXPLANATION_JA_MODE:-}" in
  dry-run) confirm=() ;;
  confirm) confirm=(-e EXPLANATION_JA_CONFIRM=PUBLISH_EXPLANATION_JA) ;;
  *) echo "EXPLANATION_JA_MODE must be dry-run or confirm" >&2; exit 2 ;;
esac
cd /opt/harumaru
release="$(cat /opt/harumaru/current-release)"
[[ "$release" =~ ^[0-9a-f]{40}$ ]] || { echo "current-release is not a full git SHA" >&2; exit 1; }
raw="https://raw.githubusercontent.com/milo37/nihongo/$release/content"
previous="https://raw.githubusercontent.com/milo37/nihongo/e8fcf3c96cb75f42416ec07edf9513576de518df/content"
dir="/opt/harumaru/content/reading-r3-bias-$release"
install -d -m 755 "$dir" "$dir/set" "$dir/previous"
curl -fsS "$raw/translations/reading-r3-bias.v1.json" -o "$dir/reading-r3-bias.v1.json"
chmod 644 "$dir/reading-r3-bias.v1.json"
for file in n1.r3.v1.json n2.r3.v1.json n3.r3.v1.json n4.r3.v1.json n5.r3.v1.json; do
  curl -fsS "$raw/question-imports/$file" -o "$dir/set/$file"
  curl -fsS "$previous/question-imports/$file" -o "$dir/previous/$file"
  chmod 644 "$dir/set/$file" "$dir/previous/$file"
done
/opt/harumaru/bin/render-env.sh
DATABASE_URL="$(sed -n 's/^DATABASE_URL=//p' /run/harumaru/api.env)"
[ -n "$DATABASE_URL" ] || { echo "api.env has no DATABASE_URL" >&2; exit 1; }
export DATABASE_URL
docker compose --profile operator run --rm --no-deps -T \
  -v "$dir:/run/reading-r3-bias:ro" -e QUESTION_SET_DIR=/run/reading-r3-bias/set \
  -e QUESTION_SET_PREVIOUS_DIR=/run/reading-r3-bias/previous \
  -e EXPLANATION_JA_FILE=/run/reading-r3-bias/reading-r3-bias.v1.json \
  -e EXPLANATION_JA_FILE_GROUP=reading-r3-bias \
  -e DATABASE_URL ${confirm[@]+"${confirm[@]}"} \
  --entrypoint node capability api/dist/content/explanationJaPublishCommand.js
