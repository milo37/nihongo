#!/bin/bash
# Runs the Japanese explanation command (api/dist/content/explanationJaPublishCommand.js)
# with the okurigana file group (#1403, #1402): the 33 kanji reading questions
# whose options changed a kana the question word shows get a new version with
# the new options and explanation (answer and question text unchanged).
# Not installed by cloud-init: scripts/explanation-ja-publish.sh <mode> kanji-reading-kana
# sends this file through SSM AWS-RunShellScript with EXPLANATION_JA_MODE set first.
# - Fetches the fourteen files of KANJI_READING_KANA_FILE_NAMES at the deployed
#   SHA into set/ and at bf7c0445 (dev just before #1402, the option text now
#   published) into previous/: the published questions are matched by it.
# - The group file content/translations/kanji-reading-kana.v1.json first exists
#   in 6790eebb (#1402), so a release without the group input stops at its
#   fetch (curl -f) before the command runs.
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
previous="https://raw.githubusercontent.com/milo37/nihongo/bf7c0445a19879b2a7a861dbbf44607d5d0a72a0/content"
dir="/opt/harumaru/content/kanji-reading-kana-$release"
install -d -m 755 "$dir" "$dir/set" "$dir/previous"
curl -fsS "$raw/translations/kanji-reading-kana.v1.json" -o "$dir/kanji-reading-kana.v1.json"
chmod 644 "$dir/kanji-reading-kana.v1.json"
for file in n3.v1.json n1.add.v1.json n1.add2.v1.json n3.add2.v1.json \
  n5.kanji.v1.json n4.kanji.v1.json n3.kanji.v1.json n2.kanji.v1.json n1.kanji.v1.json \
  n5.b11.v1.json n4.b11.v1.json n3.b11.v1.json n2.b11.v1.json n1.b11.v1.json; do
  curl -fsS "$raw/question-imports/$file" -o "$dir/set/$file"
  curl -fsS "$previous/question-imports/$file" -o "$dir/previous/$file"
  chmod 644 "$dir/set/$file" "$dir/previous/$file"
done
/opt/harumaru/bin/render-env.sh
DATABASE_URL="$(sed -n 's/^DATABASE_URL=//p' /run/harumaru/api.env)"
[ -n "$DATABASE_URL" ] || { echo "api.env has no DATABASE_URL" >&2; exit 1; }
export DATABASE_URL
docker compose --profile operator run --rm --no-deps -T \
  -v "$dir:/run/kanji-reading-kana:ro" -e QUESTION_SET_DIR=/run/kanji-reading-kana/set \
  -e QUESTION_SET_PREVIOUS_DIR=/run/kanji-reading-kana/previous \
  -e EXPLANATION_JA_FILE=/run/kanji-reading-kana/kanji-reading-kana.v1.json \
  -e EXPLANATION_JA_FILE_GROUP=kanji-reading-kana \
  -e DATABASE_URL ${confirm[@]+"${confirm[@]}"} \
  --entrypoint node capability api/dist/content/explanationJaPublishCommand.js
