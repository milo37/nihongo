#!/bin/bash
# Run from infra/aws. Exercises the host scripts that read SSM values with stub
# `aws` and `docker` commands and scratch paths (no AWS, no database):
# - render-env.sh writes the migrate container's runtime/production URLs without
#   passwords, leaves api.env intact, refuses missing Google OAuth values and
#   writes the legal contact file (empty without its optional values);
# - provision-db.sh, erase-deletion-pending.sh, guest-cleanup.sh and retention-cohort.sh treat SSM values as data, so
#   $(...) and `...` are never run, and unknown keys are refused;
# - render-origin-env.sh (PRODUCTION, #40) writes the Cloudflare token literally
#   and refuses an empty value or one with whitespace.
# - question-set-publish.sh (JLP-828) fetches the sixty files (fifty-five without listening, JLP-1001) of the deployed SHA
#   and gives the command the api.env URL through the environment only.
# - explanation-ja-publish.sh (#976) does the same with the ten files plus the
#   Japanese explanation file.
# - kanji-reading-kana-publish.sh (#1403) runs the same command with the okurigana
#   group: fourteen files at the release SHA and at bf7c0445, and the group file.
# - reading-r3-bias-publish.sh (#1405) does the same with the reading round 3
#   group: five files at the release SHA and at e8fcf3c9, and the group file.
# - option-bias-p1-publish.sh (#1405) does the same with the first option bias
#   group: twenty-six files at the release SHA and at 07742b93, and the group file.
# - furigana-load.sh (#1413) fetches one of the six content/furigana lists at the
#   release SHA (a level list with its retired list, JLP-1006), mounts it
#   read-only and loads only in load mode.
# - daily-push.sh (#1046) passes the URLs and the VAPID keys through the
#   environment only, the migration URL without its password, and confirms only
#   with send=true.
set -euo pipefail
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/bin" "$work/run" "$work/etc" "$work/opt"
# - option-bias-p2-publish.sh (#1436) does the same with the second group: twenty-eight
#   files at the release SHA and at 0a0bf6dc, and the group file.
# - option-bias-p3-publish.sh (#1405) does the same with the third group: three N3
#   files at the release SHA and at 66e7a0cc, and the group file.

copy() {
  sed -e "s|/run/harumaru|$work/run|g" -e "s|/var/lib/harumaru|$work/var|g" -e "s|/etc/harumaru|$work/etc|g" \
    -e "s|/opt/harumaru/bin|$work/bin|g" -e "s|/opt/harumaru|$work/opt|g" \
    "files/$1" > "$work/bin/$1"
  chmod +x "$work/bin/$1"
}
copy render-env.sh
copy provision-db.sh
copy erase-deletion-pending.sh
copy guest-cleanup.sh
copy retention-cohort.sh
copy render-origin-env.sh
printf 'AWS_REGION=x\nPARAM_PATH=/p\n' > "$work/etc/host.env"
printf 'DEPLOYMENT_ENVIRONMENT=PRODUCTION\n' > "$work/etc/public.env"
touch "$work/opt/.env"

# Stub aws: prints the SSM parameters from $work/params.json (get-parameter: $work/token).
cat > "$work/stub-aws" <<EOF
#!/bin/bash
if [[ "\$1 \$2" == "ssm get-parameter" ]]; then cat "$work/token"; else cat "$work/params.json"; fi
EOF
# Stub docker: records the environment it would pass on.
cat > "$work/stub-docker" <<EOF
#!/bin/bash
printf '%s\n' "\$PRODUCTION_DATABASE_URL" > "$work/docker-saw"
printf '%s\n' "\$GUEST_CLEANUP_ENVIRONMENT \$GUEST_CLEANUP_DRY_RUN \$GUEST_CLEANUP_CONFIRM" > "$work/docker-env"
printf '%s\n' "\$RETENTION_ENVIRONMENT \$RETENTION_CONFIRM \${@: -1}" > "$work/docker-retention"
printf '%s\n' "\$MIGRATION_DATABASE_URL|\$WEB_PUSH_PRIVATE_KEY|\$WEB_PUSH_SUBJECT|\${DAILY_PUSH_CONFIRM:-none}|\${@: -1}" > "$work/docker-push"
printf '%s\n' "\$*" > "$work/docker-argv"
exit 0
EOF
mkdir -p "$work/path"
mv "$work/stub-aws" "$work/path/aws"
mv "$work/stub-docker" "$work/path/docker"
chmod +x "$work/path/aws" "$work/path/docker"
export PATH="$work/path:$PATH"

marker="$work/executed"
params() {
  python3 - "$work/params.json" "$@" <<'PY'
import json, sys
out, pairs = sys.argv[1], sys.argv[2:]
params = [{"Name": "/p/" + k, "Value": v} for k, v in zip(pairs[::2], pairs[1::2])]
json.dump({"Parameters": params}, open(out, "w"))
PY
}
app_pw=app_password_aaaaaaaaaaaaaaaa
mig_pw=migration_password_bbbbbbbbbbb
base=(
  POSTGRES_PASSWORD bootstrap_password_cccccccccccc
  DATABASE_URL "postgresql://nihongo_production_app_login:${app_pw}@postgres:5432/nihongo?schema=public&sslmode=require"
  MIGRATION_DATABASE_URL "postgresql://nihongo_production_migration_login:${mig_pw}@postgres:5432/nihongo?schema=public&sslmode=require&options=-c%20role%3Dnihongo_migration"
  PRODUCTION_DATABASE_URL "postgresql://nihongo_production_app_login:${app_pw}@postgres:5432/nihongo?schema=public&sslmode=require"
  BETTER_AUTH_SECRET s1 GUEST_COOKIE_SECRET s2 ORIGIN_VERIFY_SECRET s3
  PROD_MIGRATION_LOGIN_PASSWORD "$mig_pw"
  PROD_APP_LOGIN_PASSWORD "$app_pw"
  GOOGLE_CLIENT_ID google_client_id GOOGLE_CLIENT_SECRET google_client_secret
)

# 1. render-env.sh: passwords only where the container needs them.
params "${base[@]}" PROD_GUEST_CLEANUP_LOGIN_PASSWORD guest_password_dddddddddddddd
"$work/bin/render-env.sh"
grep -q ":${app_pw}@" "$work/run/api.env" || { echo "api.env lost its password" >&2; exit 1; }
grep -q ":${mig_pw}@" "$work/run/migrate.env" || { echo "migrate.env lost the migration password" >&2; exit 1; }
if grep -E '^(DATABASE_URL|PRODUCTION_DATABASE_URL)=' "$work/run/migrate.env" | grep -q ':[^/@]*@'; then
  echo "migrate.env carries a runtime or production password" >&2; exit 1
fi
grep -q '^DATABASE_URL=postgresql://nihongo_production_app_login@postgres:5432/nihongo?' "$work/run/migrate.env" \
  || { echo "migrate.env runtime URL identity changed" >&2; exit 1; }
echo "ok render-env: migrate.env has identity-only runtime and production URLs"

# Legal contact (#705): optional. Unset (STAGING) gives {} so the page shows its
# fallback; set values are trimmed, world-readable for the container user.
legal="$work/var/web/legal-settings.json"
[[ "$(cat "$legal")" == '{}' ]] || { echo "legal file without values is not {}" >&2; exit 1; }
params "${base[@]}" PROD_GUEST_CLEANUP_LOGIN_PASSWORD guest_password_dddddddddddddd \
  LEGAL_CONTACT_EMAIL ' help@example.test ' LEGAL_PRIVACY_OFFICER '홍길동'
inode="$(stat -c %i "$legal" 2>/dev/null || stat -f %i "$legal")"
"$work/bin/render-env.sh"
python3 - "$legal" <<'PY'
import json, sys
assert json.load(open(sys.argv[1])) == {"contactEmail": "help@example.test", "privacyOfficer": "홍길동"}, open(sys.argv[1]).read()
PY
[[ "$(stat -c %a "$legal" 2>/dev/null || stat -f %Lp "$legal")" == 644 ]] || { echo "legal file is not 0644" >&2; exit 1; }
# The API mounts this file; a new inode would leave the container on the old one.
[[ "$(stat -c %i "$legal" 2>/dev/null || stat -f %i "$legal")" == "$inode" ]] || { echo "legal file was replaced, not rewritten" >&2; exit 1; }
params "${base[@]}" PROD_GUEST_CLEANUP_LOGIN_PASSWORD guest_password_dddddddddddddd LEGAL_PRIVACY_OFFICER ' '
if "$work/bin/render-env.sh" 2>"$work/err"; then
  echo "render-env accepted a blank LEGAL_PRIVACY_OFFICER" >&2; exit 1
fi
grep -q 'LEGAL_PRIVACY_OFFICER must be 1-200 characters' "$work/err" || { cat "$work/err" >&2; exit 1; }
echo "ok render-env: legal contact file written, optional and in place"

# Without the Google OAuth client the site would start with no way to sign in.
params "${base[@]/#GOOGLE_CLIENT_SECRET/GOOGLE_CLIENT_SECRET_UNUSED}" PROD_GUEST_CLEANUP_LOGIN_PASSWORD guest_password_dddddddddddddd
if "$work/bin/render-env.sh" 2>"$work/err"; then
  echo "render-env accepted a missing GOOGLE_CLIENT_SECRET" >&2; exit 1
fi
grep -q 'missing SSM parameters: GOOGLE_CLIENT_SECRET' "$work/err" || { cat "$work/err" >&2; exit 1; }
echo "ok render-env: missing Google OAuth values refused"

# 2. provision-db.sh: a command substitution in an SSM value is never run.
for payload in "\$(touch $marker)" "\`touch $marker\`"; do
  params "${base[@]}" PROD_GUEST_CLEANUP_LOGIN_PASSWORD "guest_${payload}_dddddddddddd"
  "$work/bin/render-env.sh"
  if "$work/bin/provision-db.sh" 2>"$work/err"; then
    echo "provision-db accepted an unsafe value" >&2; exit 1
  fi
  [[ ! -e "$marker" ]] || { echo "provision-db ran an SSM value as shell code" >&2; exit 1; }
  grep -q 'URL-safe' "$work/err" || { cat "$work/err" >&2; exit 1; }
done
printf 'PATH=/nowhere\n' >> "$work/run/provision.env"
if "$work/bin/provision-db.sh" 2>"$work/err"; then
  echo "provision-db accepted an unknown key" >&2; exit 1
fi
grep -q 'unexpected line' "$work/err" || { cat "$work/err" >&2; exit 1; }
echo "ok provision-db: \$(...) and backticks not run, unknown keys refused"

# 3. erase-deletion-pending.sh: the URL reaches docker literally, on a STAGING
#    host too (#670).
printf 'DEPLOYMENT_ENVIRONMENT=STAGING\n' > "$work/etc/public.env"
url="postgresql://nihongo_production_app_login:\$(touch $marker)\`touch $marker\`@postgres:5432/nihongo?schema=public"
params "${base[@]/#PRODUCTION_DATABASE_URL/PRODUCTION_DATABASE_URL_UNUSED}" \
  PROD_GUEST_CLEANUP_LOGIN_PASSWORD guest_password_dddddddddddddd PRODUCTION_DATABASE_URL "$url"
"$work/bin/erase-deletion-pending.sh"
[[ ! -e "$marker" ]] || { echo "erase script ran an SSM value as shell code" >&2; exit 1; }
[[ "$(cat "$work/docker-saw")" == "$url" ]] || { echo "erase script changed the URL" >&2; exit 1; }
printf 'DEPLOYMENT_ENVIRONMENT=PRODUCTION\n' > "$work/etc/public.env"
echo "ok erase-deletion-pending: SSM URL passed through literally on STAGING"

# 4. guest-cleanup.sh: the same URL reaches docker literally, with the run settings.
rm -f "$work/docker-saw"
"$work/bin/guest-cleanup.sh"
[[ ! -e "$marker" ]] || { echo "guest cleanup ran an SSM value as shell code" >&2; exit 1; }
[[ "$(cat "$work/docker-saw")" == "$url" ]] || { echo "guest cleanup changed the URL" >&2; exit 1; }
[[ "$(cat "$work/docker-env")" == "PRODUCTION false CLEANUP_EXPIRED_GUEST_DATA" ]] \
  || { echo "guest cleanup settings changed: $(cat "$work/docker-env")" >&2; exit 1; }
echo "ok guest-cleanup: SSM URL passed through literally, not a dry run"

# 4b. retention-cohort.sh (#1042): the same URL reaches docker literally, with the
# run settings; the SSM document embeds its lines, so none may hold "{{".
rm -f "$work/docker-saw"
"$work/bin/retention-cohort.sh"
[[ ! -e "$marker" ]] || { echo "retention count ran an SSM value as shell code" >&2; exit 1; }
[[ "$(cat "$work/docker-saw")" == "$url" ]] || { echo "retention count changed the URL" >&2; exit 1; }
[[ "$(cat "$work/docker-retention")" == "PRODUCTION COUNT_RETENTION_COHORTS api/dist/study/retentionCohortCommand.js" ]] \
  || { echo "retention count settings changed: $(cat "$work/docker-retention")" >&2; exit 1; }
! grep -q '{{' files/retention-cohort.sh || { echo "retention-cohort.sh holds {{ (SSM parameter syntax)" >&2; exit 1; }
echo "ok retention-cohort: SSM URL passed through literally, confirm set"

# 4c. daily-push.sh (#1046): the SSM document puts the send and subject lines in
# front; URLs and keys reach docker literally and only through the environment.
push() {
  { printf "send='%s'\nWEB_PUSH_SUBJECT='https://example.test'\n" "$1"
    sed -e "s|/run/harumaru|$work/run|g" -e "s|/etc/harumaru|$work/etc|g" \
      -e "s|/opt/harumaru/bin|$work/bin|g" -e "s|/opt/harumaru|$work/opt|g" files/daily-push.sh; } > "$work/daily-push.sh"
  bash "$work/daily-push.sh"
}
push_key="k_\$(touch $marker)_\`touch $marker\`_key"
printf '%s\n' "$push_key" > "$work/token"
rm -f "$work/docker-saw"
push false
[[ ! -e "$marker" ]] || { echo "daily push ran an SSM value as shell code" >&2; exit 1; }
[[ "$(cat "$work/docker-saw")" == "$url" ]] || { echo "daily push changed the production URL" >&2; exit 1; }
mig_identity="postgresql://nihongo_production_migration_login@postgres:5432/nihongo?schema=public&sslmode=require&options=-c%20role%3Dnihongo_migration"
[[ "$(cat "$work/docker-push")" == "$mig_identity|$push_key|https://example.test|none|api/dist/notification/dailyPushCommand.js" ]] \
  || { echo "daily push settings changed: $(cat "$work/docker-push")" >&2; exit 1; }
! grep -qF -e "$push_key" -e "$mig_pw" -e "$app_pw" "$work/docker-argv" || { echo "daily push argv has a key or a password" >&2; exit 1; }
push true
[[ "$(cut -d'|' -f4 "$work/docker-push")" == SEND_DAILY_PUSH ]] || { echo "send=true without the confirm" >&2; exit 1; }
if push other 2>/dev/null; then echo "daily push accepted an unknown send value" >&2; exit 1; fi
! grep -q '{{' files/daily-push.sh || { echo "daily-push.sh holds {{ (SSM parameter syntax)" >&2; exit 1; }
echo "ok daily-push: URLs and keys by environment, migration URL without password, confirm only on send=true"

# 5. render-origin-env.sh: the Cloudflare token reaches origin.env literally.
token='cf_$(id)_`id`_token'
printf '%s\n' "$token" > "$work/token"
"$work/bin/render-origin-env.sh"
[[ "$(cat "$work/run/origin.env")" == "CLOUDFLARE_API_TOKEN=$token" ]] || { echo "origin.env changed the token" >&2; exit 1; }
for bad in "" "None" "two words"; do
  printf '%s\n' "$bad" > "$work/token"
  if "$work/bin/render-origin-env.sh" 2>"$work/err"; then
    echo "render-origin-env accepted '$bad'" >&2; exit 1
  fi
done
echo "ok render-origin-env: token written literally, empty or spaced values refused"

# 6. question-set-publish.sh: the sixty files of the deployed SHA, the app URL by
# environment (never argv), confirm only in confirm mode.
mkdir -p "$work/qs/path" "$work/qs/opt" "$work/qs/run"
sed -e "s|/opt/harumaru/bin/render-env.sh|true|" -e "s|/run/harumaru|$work/qs/run|g" \
  -e "s|/opt/harumaru|$work/qs/opt|g" files/question-set-publish.sh > "$work/qs/run.sh"
sha=0123456789abcdef0123456789abcdef01234567
printf '%s\n' "$sha" > "$work/qs/opt/current-release"
app_url='postgresql://nihongo_production_app_login:p$(id)w@db:5432/nihongo'
printf 'DATABASE_URL=%s\n' "$app_url" > "$work/qs/run/api.env"
cat > "$work/qs/path/curl" <<EOF
#!/bin/bash
printf '%s\n' "\${@: -3:1}" >> "$work/qs/urls"; printf '{}' > "\${@: -1}"
EOF
cat > "$work/qs/path/docker" <<EOF
#!/bin/bash
printf '%s\n' "\$*" > "$work/qs/argv"; printf '%s\n' "\$DATABASE_URL" > "$work/qs/env"
EOF
chmod +x "$work/qs/path/curl" "$work/qs/path/docker"
qs() { PATH="$work/qs/path:$PATH" QUESTION_SET_MODE="$1" bash "$work/qs/run.sh"; }
qs dry-run
ej_previous_files='n5.v1.json n4.v1.json n3.v1.json n2.v1.json n1.v1.json n5.add.v1.json n4.add.v1.json n3.add.v1.json n2.add.v1.json n1.add.v1.json'
ej_added_files='n5.add2.v1.json n4.add2.v1.json n3.add2.v1.json n2.add2.v1.json n1.add2.v1.json n5.kanji.v1.json n4.kanji.v1.json n3.kanji.v1.json n2.kanji.v1.json n1.kanji.v1.json n1.b1.v1.json n2.b2.v1.json n3.b3.v1.json n2.b4.v1.json n3.b5.v1.json n4.b6.v1.json n5.b7.v1.json n1.b8.v1.json'
ej_files="$ej_previous_files $ej_added_files"
qs_files="$ej_files n4.b9.v1.json n5.b10.v1.json n5.b11.v1.json n4.b11.v1.json n3.b11.v1.json n2.b11.v1.json n1.b11.v1.json n1.b13.v1.json n2.b13.v1.json n3.b13.v1.json n4.b13.v1.json n5.b13.v1.json n1.r3.v1.json n2.r3.v1.json n3.r3.v1.json n4.r3.v1.json n5.r3.v1.json n1.listening.v1.json n2.listening.v1.json n3.listening.v1.json n4.listening.v1.json n5.listening.v1.json n5.g4.v1.json n4.g4.v1.json n3.g4.v1.json n2.g4.v1.json n1.g4.v1.json n5.r4.v1.json n4.r4.v1.json n3.r4.v1.json n2.r4.v1.json n1.r4.v1.json"
expected_urls="$(for f in $qs_files; do printf 'https://raw.githubusercontent.com/milo37/nihongo/%s/content/question-imports/%s\n' "$sha" "$f"; done)"
[[ "$(cat "$work/qs/urls")" == "$expected_urls" ]] \
  || { echo "question set files not the sixty names at the release SHA, in order" >&2; exit 1; }
[[ "$(ls "$work/qs/opt/content/question-set-$sha" | sort)" == "$(printf '%s\n' $qs_files | sort)" ]] \
  || { echo "question set dir is not exactly the sixty files" >&2; exit 1; }
[[ "$(cat "$work/qs/env")" == "$app_url" ]] || { echo "DATABASE_URL did not reach docker literally" >&2; exit 1; }
! grep -qE 'p\$\(id\)w|QUESTION_SET_CONFIRM' "$work/qs/argv" || { echo "dry run argv has the URL or the confirm" >&2; exit 1; }
qs confirm
grep -q -- '-e QUESTION_SET_CONFIRM=PUBLISH_QUESTION_SET' "$work/qs/argv" || { echo "confirm mode without the confirm" >&2; exit 1; }
if qs other 2>/dev/null; then echo "question-set-publish accepted an unknown mode" >&2; exit 1; fi
! grep -q QUESTION_SET_FILE_GROUP "$work/qs/argv" || { echo "whole set passed a file group" >&2; exit 1; }
# Without listening (JLP-1001): the fifty other files, in a directory of their own, and the group.
rm -f "$work/qs/urls"
PATH="$work/qs/path:$PATH" QUESTION_SET_MODE=dry-run QUESTION_SET_GROUP=without-listening bash "$work/qs/run.sh"
qs_no_listening="$(for f in $qs_files; do [[ "$f" == *.listening.v1.json ]] || printf '%s\n' "$f"; done)"
[[ "$(cat "$work/qs/urls")" == "$(for f in $qs_no_listening; do printf 'https://raw.githubusercontent.com/milo37/nihongo/%s/content/question-imports/%s\n' "$sha" "$f"; done)" ]] \
  || { echo "without-listening did not fetch the fifty-five other files in order" >&2; exit 1; }
[[ "$(ls "$work/qs/opt/content/question-set-$sha-without-listening" | sort)" == "$(printf '%s\n' $qs_no_listening | sort)" ]] \
  || { echo "without-listening dir is not exactly the fifty-five files" >&2; exit 1; }
grep -q -- '-e QUESTION_SET_FILE_GROUP=without-listening' "$work/qs/argv" || { echo "without-listening group not passed" >&2; exit 1; }
! grep -q QUESTION_SET_CONFIRM "$work/qs/argv" || { echo "without-listening dry run has the confirm" >&2; exit 1; }
if PATH="$work/qs/path:$PATH" QUESTION_SET_MODE=dry-run QUESTION_SET_GROUP=other bash "$work/qs/run.sh" 2>/dev/null; then
  echo "question-set-publish accepted an unknown group" >&2; exit 1
fi
echo "ok question-set-publish: sixty files at the release SHA, URL by environment, confirm only on confirm, fifty-five without listening"

# 7. explanation-ja-publish.sh: the twenty-eight set files and the explanation file of the
# deployed SHA, the first ten files before #936 as the previous set, the app URL by environment (never argv), confirm only in confirm mode.
mkdir -p "$work/ej/opt" "$work/ej/run"
sed -e "s|/opt/harumaru/bin/render-env.sh|true|" -e "s|/run/harumaru|$work/ej/run|g" \
  -e "s|/opt/harumaru|$work/ej/opt|g" files/explanation-ja-publish.sh > "$work/ej/run.sh"
printf '%s\n' "$sha" > "$work/ej/opt/current-release"
printf 'DATABASE_URL=%s\n' "$app_url" > "$work/ej/run/api.env"
: > "$work/qs/urls"
ej() { PATH="$work/qs/path:$PATH" EXPLANATION_JA_MODE="$1" bash "$work/ej/run.sh"; }
ej dry-run
expected_urls="$(for f in $ej_previous_files; do printf 'https://raw.githubusercontent.com/milo37/nihongo/%s/content/question-imports/%s\n' "$sha" "$f"
  printf 'https://raw.githubusercontent.com/milo37/nihongo/f2e2e17145a119f436faa52fef9ecf4929facc44/content/question-imports/%s\n' "$f"; done
for f in $ej_added_files; do printf 'https://raw.githubusercontent.com/milo37/nihongo/%s/content/question-imports/%s\n' "$sha" "$f"; done
printf 'https://raw.githubusercontent.com/milo37/nihongo/%s/content/translations/explanations-ja.v1.json\n' "$sha")"
[[ "$(cat "$work/qs/urls")" == "$expected_urls" ]] \
  || { echo "explanation files not the twenty-eight set files and the explanation file at the release SHA" >&2; exit 1; }
ej_dir="$work/ej/opt/content/explanation-ja-$sha"
[[ "$(ls "$ej_dir/set" | sort)" == "$(printf '%s\n' $ej_files | sort)" ]] \
  || { echo "explanation set dir is not exactly the twenty-eight files" >&2; exit 1; }
[[ "$(ls "$ej_dir/previous" | sort)" == "$(printf '%s\n' $ej_previous_files | sort)" ]] \
  || { echo "explanation previous dir is not exactly the ten files" >&2; exit 1; }
[[ "$(ls "$ej_dir")" == "$(printf 'explanations-ja.v1.json\nprevious\nset')" ]] \
  || { echo "explanation dir has more than the set and the explanation file" >&2; exit 1; }
[[ "$(cat "$work/qs/env")" == "$app_url" ]] || { echo "DATABASE_URL did not reach docker literally" >&2; exit 1; }
grep -q -- "-v $ej_dir:/run/explanation-ja:ro" "$work/qs/argv" || { echo "explanation dir not mounted read-only" >&2; exit 1; }
grep -q -- '-e QUESTION_SET_PREVIOUS_DIR=/run/explanation-ja/previous' "$work/qs/argv" || { echo "previous set not passed" >&2; exit 1; }
grep -q 'api/dist/content/explanationJaPublishCommand.js' "$work/qs/argv" || { echo "not the explanation command" >&2; exit 1; }
! grep -qE 'p\$\(id\)w|EXPLANATION_JA_CONFIRM' "$work/qs/argv" || { echo "dry run argv has the URL or the confirm" >&2; exit 1; }
ej confirm
grep -q -- '-e EXPLANATION_JA_CONFIRM=PUBLISH_EXPLANATION_JA' "$work/qs/argv" || { echo "confirm mode without the confirm" >&2; exit 1; }
if ej other 2>/dev/null; then echo "explanation-ja-publish accepted an unknown mode" >&2; exit 1; fi
echo "ok explanation-ja-publish: set and explanation files at the release SHA, previous set before #936, URL by environment, confirm only on confirm"

# 8. kanji-reading-kana-publish.sh (#1403): the group file and the fourteen files at the
# deployed SHA, the same fourteen at bf7c0445 as the previous set, the group input,
# the app URL by environment (never argv), confirm only in confirm mode.
mkdir -p "$work/kk/opt" "$work/kk/run"
sed -e "s|/opt/harumaru/bin/render-env.sh|true|" -e "s|/run/harumaru|$work/kk/run|g" \
  -e "s|/opt/harumaru|$work/kk/opt|g" files/kanji-reading-kana-publish.sh > "$work/kk/run.sh"
printf '%s\n' "$sha" > "$work/kk/opt/current-release"
printf 'DATABASE_URL=%s\n' "$app_url" > "$work/kk/run/api.env"
: > "$work/qs/urls"
kk() { PATH="$work/qs/path:$PATH" EXPLANATION_JA_MODE="$1" bash "$work/kk/run.sh"; }
kk_files='n3.v1.json n1.add.v1.json n1.add2.v1.json n3.add2.v1.json n5.kanji.v1.json n4.kanji.v1.json n3.kanji.v1.json n2.kanji.v1.json n1.kanji.v1.json n5.b11.v1.json n4.b11.v1.json n3.b11.v1.json n2.b11.v1.json n1.b11.v1.json'
kk dry-run
expected_urls="$(printf 'https://raw.githubusercontent.com/milo37/nihongo/%s/content/translations/kanji-reading-kana.v1.json\n' "$sha"
for f in $kk_files; do printf 'https://raw.githubusercontent.com/milo37/nihongo/%s/content/question-imports/%s\n' "$sha" "$f"
  printf 'https://raw.githubusercontent.com/milo37/nihongo/bf7c0445a19879b2a7a861dbbf44607d5d0a72a0/content/question-imports/%s\n' "$f"; done)"
[[ "$(cat "$work/qs/urls")" == "$expected_urls" ]] \
  || { echo "kana fix files not the group file and the fourteen files at the release SHA and bf7c0445" >&2; exit 1; }
kk_dir="$work/kk/opt/content/kanji-reading-kana-$sha"
[[ "$(ls "$kk_dir/set" | sort)" == "$(printf '%s\n' $kk_files | sort)" ]] \
  && [[ "$(ls "$kk_dir/previous" | sort)" == "$(printf '%s\n' $kk_files | sort)" ]] \
  || { echo "kana fix set or previous dir is not exactly the fourteen files" >&2; exit 1; }
[[ "$(ls "$kk_dir")" == "$(printf 'kanji-reading-kana.v1.json\nprevious\nset')" ]] \
  || { echo "kana fix dir has more than the set, the previous set and the group file" >&2; exit 1; }
[[ "$(cat "$work/qs/env")" == "$app_url" ]] || { echo "DATABASE_URL did not reach docker literally" >&2; exit 1; }
grep -q -- "-v $kk_dir:/run/kanji-reading-kana:ro" "$work/qs/argv" || { echo "kana fix dir not mounted read-only" >&2; exit 1; }
grep -q -- '-e EXPLANATION_JA_FILE_GROUP=kanji-reading-kana' "$work/qs/argv" || { echo "kana fix group not passed" >&2; exit 1; }
grep -q -- '-e EXPLANATION_JA_FILE=/run/kanji-reading-kana/kanji-reading-kana.v1.json' "$work/qs/argv" || { echo "kana fix file not passed" >&2; exit 1; }
grep -q 'api/dist/content/explanationJaPublishCommand.js' "$work/qs/argv" || { echo "not the explanation command" >&2; exit 1; }
! grep -qE 'p\$\(id\)w|EXPLANATION_JA_CONFIRM' "$work/qs/argv" || { echo "dry run argv has the URL or the confirm" >&2; exit 1; }
kk confirm
grep -q -- '-e EXPLANATION_JA_CONFIRM=PUBLISH_EXPLANATION_JA' "$work/qs/argv" || { echo "confirm mode without the confirm" >&2; exit 1; }
if kk other 2>/dev/null; then echo "kanji-reading-kana-publish accepted an unknown mode" >&2; exit 1; fi
echo "ok kanji-reading-kana-publish: group file and fourteen files at the release SHA, previous set at bf7c0445, group input, URL by environment, confirm only on confirm"

# 9. reading-r3-bias-publish.sh (#1405): the group file and the five files at the
# deployed SHA, the same five at e8fcf3c9 as the previous set, the group input,
# the app URL by environment (never argv), confirm only in confirm mode.
mkdir -p "$work/rb/opt" "$work/rb/run"
sed -e "s|/opt/harumaru/bin/render-env.sh|true|" -e "s|/run/harumaru|$work/rb/run|g" \
  -e "s|/opt/harumaru|$work/rb/opt|g" files/reading-r3-bias-publish.sh > "$work/rb/run.sh"
printf '%s\n' "$sha" > "$work/rb/opt/current-release"
printf 'DATABASE_URL=%s\n' "$app_url" > "$work/rb/run/api.env"
: > "$work/qs/urls"
rb() { PATH="$work/qs/path:$PATH" EXPLANATION_JA_MODE="$1" bash "$work/rb/run.sh"; }
rb_files='n1.r3.v1.json n2.r3.v1.json n3.r3.v1.json n4.r3.v1.json n5.r3.v1.json'
rb dry-run
expected_urls="$(printf 'https://raw.githubusercontent.com/milo37/nihongo/%s/content/translations/reading-r3-bias.v1.json\n' "$sha"
for f in $rb_files; do printf 'https://raw.githubusercontent.com/milo37/nihongo/%s/content/question-imports/%s\n' "$sha" "$f"
  printf 'https://raw.githubusercontent.com/milo37/nihongo/e8fcf3c96cb75f42416ec07edf9513576de518df/content/question-imports/%s\n' "$f"; done)"
[[ "$(cat "$work/qs/urls")" == "$expected_urls" ]] \
  || { echo "r3 fix files not the group file and the five files at the release SHA and e8fcf3c9" >&2; exit 1; }
rb_dir="$work/rb/opt/content/reading-r3-bias-$sha"
[[ "$(ls "$rb_dir/set" | sort)" == "$(printf '%s\n' $rb_files | sort)" ]] \
  && [[ "$(ls "$rb_dir/previous" | sort)" == "$(printf '%s\n' $rb_files | sort)" ]] \
  || { echo "r3 fix set or previous dir is not exactly the five files" >&2; exit 1; }
[[ "$(ls "$rb_dir")" == "$(printf 'previous\nreading-r3-bias.v1.json\nset')" ]] \
  || { echo "r3 fix dir has more than the set, the previous set and the group file" >&2; exit 1; }
[[ "$(cat "$work/qs/env")" == "$app_url" ]] || { echo "DATABASE_URL did not reach docker literally" >&2; exit 1; }
grep -q -- "-v $rb_dir:/run/reading-r3-bias:ro" "$work/qs/argv" || { echo "r3 fix dir not mounted read-only" >&2; exit 1; }
grep -q -- '-e EXPLANATION_JA_FILE_GROUP=reading-r3-bias' "$work/qs/argv" || { echo "r3 fix group not passed" >&2; exit 1; }
grep -q -- '-e EXPLANATION_JA_FILE=/run/reading-r3-bias/reading-r3-bias.v1.json' "$work/qs/argv" || { echo "r3 fix file not passed" >&2; exit 1; }
grep -q 'api/dist/content/explanationJaPublishCommand.js' "$work/qs/argv" || { echo "not the explanation command" >&2; exit 1; }
! grep -qE 'p\$\(id\)w|EXPLANATION_JA_CONFIRM' "$work/qs/argv" || { echo "dry run argv has the URL or the confirm" >&2; exit 1; }
rb confirm
grep -q -- '-e EXPLANATION_JA_CONFIRM=PUBLISH_EXPLANATION_JA' "$work/qs/argv" || { echo "confirm mode without the confirm" >&2; exit 1; }
if rb other 2>/dev/null; then echo "reading-r3-bias-publish accepted an unknown mode" >&2; exit 1; fi
echo "ok reading-r3-bias-publish: group file and five files at the release SHA, previous set at e8fcf3c9, group input, URL by environment, confirm only on confirm"

# 10. option-bias-p1-publish.sh (#1405, #1417): the group file and the twenty-six files at the
# deployed SHA, the same twenty-six at 07742b93 as the previous set, the group input,
# the app URL by environment (never argv), confirm only in confirm mode.
mkdir -p "$work/ob/opt" "$work/ob/run"
sed -e "s|/opt/harumaru/bin/render-env.sh|true|" -e "s|/run/harumaru|$work/ob/run|g" \
  -e "s|/opt/harumaru|$work/ob/opt|g" files/option-bias-p1-publish.sh > "$work/ob/run.sh"
printf '%s\n' "$sha" > "$work/ob/opt/current-release"
printf 'DATABASE_URL=%s\n' "$app_url" > "$work/ob/run/api.env"
: > "$work/qs/urls"
ob() { PATH="$work/qs/path:$PATH" EXPLANATION_JA_MODE="$1" bash "$work/ob/run.sh"; }
ob_files='n1.v1.json n1.add.v1.json n1.add2.v1.json n1.b1.v1.json n1.b11.v1.json n1.b13.v1.json n2.v1.json n2.add.v1.json n2.add2.v1.json n2.b2.v1.json n2.b11.v1.json n2.b13.v1.json n3.v1.json n3.add.v1.json n3.add2.v1.json n3.b3.v1.json n3.b11.v1.json n3.b13.v1.json n4.v1.json n4.add.v1.json n4.add2.v1.json n4.b11.v1.json n5.v1.json n5.add.v1.json n5.add2.v1.json n5.b11.v1.json'
ob dry-run
expected_urls="$(printf 'https://raw.githubusercontent.com/milo37/nihongo/%s/content/translations/option-bias-p1.v1.json\n' "$sha"
for f in $ob_files; do printf 'https://raw.githubusercontent.com/milo37/nihongo/%s/content/question-imports/%s\n' "$sha" "$f"
  printf 'https://raw.githubusercontent.com/milo37/nihongo/07742b93948b14c74bfd7976d04466a22edd7059/content/question-imports/%s\n' "$f"; done)"
[[ "$(cat "$work/qs/urls")" == "$expected_urls" ]] \
  || { echo "p1 fix files not the group file and the twenty-six files at the release SHA and 07742b93" >&2; exit 1; }
ob_dir="$work/ob/opt/content/option-bias-p1-$sha"
[[ "$(ls "$ob_dir/set" | sort)" == "$(printf '%s\n' $ob_files | sort)" ]] \
  && [[ "$(ls "$ob_dir/previous" | sort)" == "$(printf '%s\n' $ob_files | sort)" ]] \
  || { echo "p1 fix set or previous dir is not exactly the twenty-six files" >&2; exit 1; }
[[ "$(ls "$ob_dir")" == "$(printf 'option-bias-p1.v1.json\nprevious\nset')" ]] \
  || { echo "p1 fix dir has more than the set, the previous set and the group file" >&2; exit 1; }
[[ "$(cat "$work/qs/env")" == "$app_url" ]] || { echo "DATABASE_URL did not reach docker literally" >&2; exit 1; }
grep -q -- "-v $ob_dir:/run/option-bias-p1:ro" "$work/qs/argv" || { echo "p1 fix dir not mounted read-only" >&2; exit 1; }
grep -q -- '-e EXPLANATION_JA_FILE_GROUP=option-bias-p1' "$work/qs/argv" || { echo "p1 fix group not passed" >&2; exit 1; }
grep -q -- '-e EXPLANATION_JA_FILE=/run/option-bias-p1/option-bias-p1.v1.json' "$work/qs/argv" || { echo "p1 fix file not passed" >&2; exit 1; }
grep -q 'api/dist/content/explanationJaPublishCommand.js' "$work/qs/argv" || { echo "not the explanation command" >&2; exit 1; }
! grep -qE 'p\$\(id\)w|EXPLANATION_JA_CONFIRM' "$work/qs/argv" || { echo "dry run argv has the URL or the confirm" >&2; exit 1; }
ob confirm
grep -q -- '-e EXPLANATION_JA_CONFIRM=PUBLISH_EXPLANATION_JA' "$work/qs/argv" || { echo "confirm mode without the confirm" >&2; exit 1; }
if ob other 2>/dev/null; then echo "option-bias-p1-publish accepted an unknown mode" >&2; exit 1; fi
echo "ok option-bias-p1-publish: group file and twenty-six files at the release SHA, previous set at 07742b93, group input, URL by environment, confirm only on confirm"

# 10b. option-bias-p2-publish.sh (#1405, #1436): the group file and the twenty-eight files at the
# deployed SHA, the same twenty-eight at 0a0bf6dc as the previous set, the group input,
# the app URL by environment (never argv), confirm only in confirm mode.
mkdir -p "$work/ob2/opt" "$work/ob2/run"
sed -e "s|/opt/harumaru/bin/render-env.sh|true|" -e "s|/run/harumaru|$work/ob2/run|g" \
  -e "s|/opt/harumaru|$work/ob2/opt|g" files/option-bias-p2-publish.sh > "$work/ob2/run.sh"
printf '%s\n' "$sha" > "$work/ob2/opt/current-release"
printf 'DATABASE_URL=%s\n' "$app_url" > "$work/ob2/run/api.env"
: > "$work/qs/urls"
ob2() { PATH="$work/qs/path:$PATH" EXPLANATION_JA_MODE="$1" bash "$work/ob2/run.sh"; }
ob2_files='n1.add.v1.json n1.b1.v1.json n1.b11.v1.json n1.b13.v1.json n2.v1.json n2.add.v1.json n2.add2.v1.json n2.b2.v1.json n2.b11.v1.json n2.b13.v1.json n3.v1.json n3.add.v1.json n3.add2.v1.json n3.b3.v1.json n3.b11.v1.json n3.b13.v1.json n4.v1.json n4.add.v1.json n4.add2.v1.json n4.b6.v1.json n4.b11.v1.json n4.b13.v1.json n5.v1.json n5.add.v1.json n5.add2.v1.json n5.b7.v1.json n5.b11.v1.json n5.b13.v1.json'
ob2 dry-run
expected_urls="$(printf 'https://raw.githubusercontent.com/milo37/nihongo/%s/content/translations/option-bias-p2.v1.json\n' "$sha"
for f in $ob2_files; do printf 'https://raw.githubusercontent.com/milo37/nihongo/%s/content/question-imports/%s\n' "$sha" "$f"
  printf 'https://raw.githubusercontent.com/milo37/nihongo/0a0bf6dca47105a1c7ada4cfd402afe107373fa0/content/question-imports/%s\n' "$f"; done)"
[[ "$(cat "$work/qs/urls")" == "$expected_urls" ]] \
  || { echo "p2 fix files not the group file and the twenty-eight files at the release SHA and 0a0bf6dc" >&2; exit 1; }
ob2_dir="$work/ob2/opt/content/option-bias-p2-$sha"
[[ "$(ls "$ob2_dir/set" | sort)" == "$(printf '%s\n' $ob2_files | sort)" ]] \
  && [[ "$(ls "$ob2_dir/previous" | sort)" == "$(printf '%s\n' $ob2_files | sort)" ]] \
  || { echo "p2 fix set or previous dir is not exactly the twenty-eight files" >&2; exit 1; }
[[ "$(ls "$ob2_dir")" == "$(printf 'option-bias-p2.v1.json\nprevious\nset')" ]] \
  || { echo "p2 fix dir has more than the set, the previous set and the group file" >&2; exit 1; }
[[ "$(cat "$work/qs/env")" == "$app_url" ]] || { echo "DATABASE_URL did not reach docker literally" >&2; exit 1; }
grep -q -- "-v $ob2_dir:/run/option-bias-p2:ro" "$work/qs/argv" || { echo "p2 fix dir not mounted read-only" >&2; exit 1; }
grep -q -- '-e EXPLANATION_JA_FILE_GROUP=option-bias-p2' "$work/qs/argv" || { echo "p2 fix group not passed" >&2; exit 1; }
grep -q -- '-e EXPLANATION_JA_FILE=/run/option-bias-p2/option-bias-p2.v1.json' "$work/qs/argv" || { echo "p2 fix file not passed" >&2; exit 1; }
grep -q 'api/dist/content/explanationJaPublishCommand.js' "$work/qs/argv" || { echo "not the explanation command" >&2; exit 1; }
! grep -qE 'p\$\(id\)w|EXPLANATION_JA_CONFIRM' "$work/qs/argv" || { echo "dry run argv has the URL or the confirm" >&2; exit 1; }
ob2 confirm
grep -q -- '-e EXPLANATION_JA_CONFIRM=PUBLISH_EXPLANATION_JA' "$work/qs/argv" || { echo "confirm mode without the confirm" >&2; exit 1; }
if ob2 other 2>/dev/null; then echo "option-bias-p2-publish accepted an unknown mode" >&2; exit 1; fi
echo "ok option-bias-p2-publish: group file and twenty-eight files at the release SHA, previous set at 0a0bf6dc, group input, URL by environment, confirm only on confirm"

# 10c. option-bias-p3-publish.sh (#1405): the group file and the three N3 files at the
# deployed SHA, the same three at 66e7a0cc as the previous set, the group input,
# the app URL by environment (never argv), confirm only in confirm mode.
mkdir -p "$work/ob3/opt" "$work/ob3/run"
sed -e "s|/opt/harumaru/bin/render-env.sh|true|" -e "s|/run/harumaru|$work/ob3/run|g" \
  -e "s|/opt/harumaru|$work/ob3/opt|g" files/option-bias-p3-publish.sh > "$work/ob3/run.sh"
printf '%s\n' "$sha" > "$work/ob3/opt/current-release"
printf 'DATABASE_URL=%s\n' "$app_url" > "$work/ob3/run/api.env"
: > "$work/qs/urls"
ob3() { PATH="$work/qs/path:$PATH" EXPLANATION_JA_MODE="$1" bash "$work/ob3/run.sh"; }
ob3_files='n3.add.v1.json n3.add2.v1.json n3.b5.v1.json'
ob3 dry-run
expected_urls="$(printf 'https://raw.githubusercontent.com/milo37/nihongo/%s/content/translations/option-bias-p3.v1.json\n' "$sha"
for f in $ob3_files; do printf 'https://raw.githubusercontent.com/milo37/nihongo/%s/content/question-imports/%s\n' "$sha" "$f"
  printf 'https://raw.githubusercontent.com/milo37/nihongo/66e7a0cce96e07d23ad7c2616c019664902d1a99/content/question-imports/%s\n' "$f"; done)"
[[ "$(cat "$work/qs/urls")" == "$expected_urls" ]] \
  || { echo "p3 fix files not the group file and the three files at the release SHA and 66e7a0cc" >&2; exit 1; }
ob3_dir="$work/ob3/opt/content/option-bias-p3-$sha"
[[ "$(ls "$ob3_dir/set" | sort)" == "$(printf '%s\n' $ob3_files | sort)" ]] \
  && [[ "$(ls "$ob3_dir/previous" | sort)" == "$(printf '%s\n' $ob3_files | sort)" ]] \
  || { echo "p3 fix set or previous dir is not exactly the three files" >&2; exit 1; }
[[ "$(ls "$ob3_dir")" == "$(printf 'option-bias-p3.v1.json\nprevious\nset')" ]] \
  || { echo "p3 fix dir has more than the set, the previous set and the group file" >&2; exit 1; }
[[ "$(cat "$work/qs/env")" == "$app_url" ]] || { echo "DATABASE_URL did not reach docker literally" >&2; exit 1; }
grep -q -- "-v $ob3_dir:/run/option-bias-p3:ro" "$work/qs/argv" || { echo "p3 fix dir not mounted read-only" >&2; exit 1; }
grep -q -- '-e EXPLANATION_JA_FILE_GROUP=option-bias-p3' "$work/qs/argv" || { echo "p3 fix group not passed" >&2; exit 1; }
grep -q -- '-e EXPLANATION_JA_FILE=/run/option-bias-p3/option-bias-p3.v1.json' "$work/qs/argv" || { echo "p3 fix file not passed" >&2; exit 1; }
grep -q 'api/dist/content/explanationJaPublishCommand.js' "$work/qs/argv" || { echo "not the explanation command" >&2; exit 1; }
! grep -qE 'p\$\(id\)w|EXPLANATION_JA_CONFIRM' "$work/qs/argv" || { echo "dry run argv has the URL or the confirm" >&2; exit 1; }
ob3 confirm
grep -q -- '-e EXPLANATION_JA_CONFIRM=PUBLISH_EXPLANATION_JA' "$work/qs/argv" || { echo "confirm mode without the confirm" >&2; exit 1; }
if ob3 other 2>/dev/null; then echo "option-bias-p3-publish accepted an unknown mode" >&2; exit 1; fi
echo "ok option-bias-p3-publish: group file and three files at the release SHA, previous set at 66e7a0cc, group input, URL by environment, confirm only on confirm"

# 11. furigana-load.sh (#1413): one allowed list at the deployed SHA, mounted
# read-only, no URL on argv, the confirm only in load mode, anything else refused.
mkdir -p "$work/fl/opt" "$work/fl/run"
sed -e "s|/opt/harumaru/bin/render-env.sh|true|" -e "s|/run/harumaru|$work/fl/run|g" \
  -e "s|/opt/harumaru|$work/fl/opt|g" files/furigana-load.sh > "$work/fl/run.sh"
printf '%s\n' "$sha" > "$work/fl/opt/current-release"
fl() { PATH="$work/qs/path:$PATH" FURIGANA_MODE="$1" FURIGANA_FILE="$2" bash "$work/fl/run.sh"; }
fl_dir="$work/fl/opt/content/furigana-$sha"
fl_base="https://raw.githubusercontent.com/milo37/nihongo/$sha/content/furigana"
for f in reading-passages.v1.json question-texts.n5.v1.json question-texts.n1.v1.json; do
  : > "$work/qs/urls"
  fl dry-run "$f"
  want="$fl_base/$f"
  [[ "$f" == reading-passages.v1.json ]] || want="$want"$'\n'"$fl_base/${f%.v1.json}.retired.v1.json"
  [[ "$(cat "$work/qs/urls")" == "$want" ]] \
    || { echo "furigana list (and its retired list) not fetched at the release SHA" >&2; exit 1; }
  grep -q -- "-v $fl_dir:/run/furigana:ro" "$work/qs/argv" || { echo "furigana dir not mounted read-only" >&2; exit 1; }
  grep -q -- "-e FURIGANA_LIST_FILE=/run/furigana/$f" "$work/qs/argv" || { echo "furigana list not passed" >&2; exit 1; }
  grep -q 'capability api/dist/content/furiganaLoadCommand.js' "$work/qs/argv" || { echo "not the furigana load command" >&2; exit 1; }
  ! grep -qE 'FURIGANA_LOAD_CONFIRM|DATABASE_URL|postgresql://' "$work/qs/argv" || { echo "dry run argv has the confirm or a URL" >&2; exit 1; }
done
fl load question-texts.n4.v1.json
grep -q -- '-e FURIGANA_LOAD_CONFIRM=LOAD_FURIGANA' "$work/qs/argv" || { echo "load mode without the confirm" >&2; exit 1; }
: > "$work/qs/urls"
if fl load question-texts.n6.v1.json 2>/dev/null; then echo "furigana-load accepted an unknown list" >&2; exit 1; fi
if fl load ../question-imports/n5.v1.json 2>/dev/null; then echo "furigana-load accepted a path" >&2; exit 1; fi
if fl load question-texts.n5.retired.v1.json 2>/dev/null; then echo "furigana-load accepted a retired list alone" >&2; exit 1; fi
if fl confirm reading-passages.v1.json 2>/dev/null; then echo "furigana-load accepted an unknown mode" >&2; exit 1; fi
[[ ! -s "$work/qs/urls" ]] || { echo "furigana-load fetched before refusing" >&2; exit 1; }
[[ "$(ls "$fl_dir" | sort)" == "$(printf '%s\n' question-texts.n1.retired.v1.json question-texts.n1.v1.json question-texts.n4.retired.v1.json question-texts.n4.v1.json question-texts.n5.retired.v1.json question-texts.n5.v1.json reading-passages.v1.json | sort)" ]] \
  || { echo "furigana dir has more than the fetched lists" >&2; exit 1; }
echo "ok furigana-load: one allowed list (a level with its retired list) at the release SHA, read-only mount, no URL on argv, confirm only on load"
