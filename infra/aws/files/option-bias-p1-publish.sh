#!/bin/bash
# Runs the Japanese explanation command (api/dist/content/explanationJaPublishCommand.js)
# with the first option bias file group (#1405, #1417): the 329 long and middle
# reading and usage questions whose options gave the answer away get a new
# version with the new options and explanation (answer and question text unchanged).
# The plain question set publish would add these as new questions.
# Not installed by cloud-init: scripts/explanation-ja-publish.sh <mode> option-bias-p1
# sends this file through SSM AWS-RunShellScript with EXPLANATION_JA_MODE set first.
# - Fetches the twenty-six files of OPTION_BIAS_P1_FILE_NAMES at the deployed SHA
#   into set/ and at 07742b93 (dev just before #1417, with the reading round 3 and
#   okurigana fixes run first) into previous/: the published questions are matched by it.
# - The group file content/translations/option-bias-p1.v1.json first exists in
#   661a223c (#1417), so a release without the group input stops at its fetch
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
previous="https://raw.githubusercontent.com/milo37/nihongo/07742b93948b14c74bfd7976d04466a22edd7059/content"
dir="/opt/harumaru/content/option-bias-p1-$release"
install -d -m 755 "$dir" "$dir/set" "$dir/previous"
curl -fsS "$raw/translations/option-bias-p1.v1.json" -o "$dir/option-bias-p1.v1.json"
chmod 644 "$dir/option-bias-p1.v1.json"
for file in n1.v1.json n1.add.v1.json n1.add2.v1.json n1.b1.v1.json n1.b11.v1.json \
  n1.b13.v1.json n2.v1.json n2.add.v1.json n2.add2.v1.json n2.b2.v1.json \
  n2.b11.v1.json n2.b13.v1.json n3.v1.json n3.add.v1.json n3.add2.v1.json \
  n3.b3.v1.json n3.b11.v1.json n3.b13.v1.json n4.v1.json n4.add.v1.json \
  n4.add2.v1.json n4.b11.v1.json n5.v1.json n5.add.v1.json n5.add2.v1.json \
  n5.b11.v1.json; do
  curl -fsS "$raw/question-imports/$file" -o "$dir/set/$file"
  curl -fsS "$previous/question-imports/$file" -o "$dir/previous/$file"
  chmod 644 "$dir/set/$file" "$dir/previous/$file"
done
/opt/harumaru/bin/render-env.sh
DATABASE_URL="$(sed -n 's/^DATABASE_URL=//p' /run/harumaru/api.env)"
[ -n "$DATABASE_URL" ] || { echo "api.env has no DATABASE_URL" >&2; exit 1; }
export DATABASE_URL
docker compose --profile operator run --rm --no-deps -T \
  -v "$dir:/run/option-bias-p1:ro" -e QUESTION_SET_DIR=/run/option-bias-p1/set \
  -e QUESTION_SET_PREVIOUS_DIR=/run/option-bias-p1/previous \
  -e EXPLANATION_JA_FILE=/run/option-bias-p1/option-bias-p1.v1.json \
  -e EXPLANATION_JA_FILE_GROUP=option-bias-p1 \
  -e DATABASE_URL ${confirm[@]+"${confirm[@]}"} \
  --entrypoint node capability api/dist/content/explanationJaPublishCommand.js
