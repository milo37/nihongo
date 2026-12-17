# Question import v1 (STAGING and PRODUCTION)

How to put the reviewed question set (2614 questions, 23 tags) on a new
environment after its first deploy: load the tag list, import the sixty files,
then request review, approve and publish in bulk from the admin question list.
The same path ran end to end on an empty local database (see "Local
rehearsal").

Default for steps 2 and 3: the operator command in `deploy.v1.md` appendix B
(`scripts/question-set-publish.sh`, no admin sign-in, minutes). The browser path
below stays as the fallback.

Order after the first deploy: first admin (`first-admin.v1.md`), then this
runbook. The API starts without tags; the import refuses unknown tags.

## Inputs (in the repository)

| What             | File                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Tag list (23)    | `content/taxonomy/tags.v2.json`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Questions (2614) | `content/question-imports/n5.v1.json`, `n4.v1.json`, `n3.v1.json`, `n2.v1.json`, `n1.v1.json` (50 each, #785), `n5.add.v1.json` … `n1.add.v1.json` (50 each, JLP-816), `n5.add2.v1.json` … `n1.add2.v1.json` (50 each, #1081) and `n5.kanji.v1.json` … `n1.kanji.v1.json` (27/28/28/27/28 kanji reading, #1043) and `n1.b1.v1.json` (45 N1 reading on 30 passages, #1239) and `n2.b2.v1.json` (45 N2 reading on 30 passages, #1239), `n3.b3.v1.json` (45 N3 reading on 30 passages, #1239) `n2.b4.v1.json` (60 N2 grammar, #1239) `n3.b5.v1.json` (60 N3 grammar, #1239) `n4.b6.v1.json` (45 N4 reading on 30 passages, #1239) `n5.b7.v1.json` (45 N5 reading on 30 passages, #1239) `n1.b8.v1.json` (60 N1 grammar, #1239) `n4.b9.v1.json` (60 N4 grammar, 9 on passages, #1239) `n5.b10.v1.json` (60 N5 grammar, #1239) and `n5.b11.v1.json` … `n1.b11.v1.json` (62 vocabulary each, #1239) and `n1.b13.v1.json` (45 N1 reading on 30 passages, #1364) and `n2.b13.v1.json` (45 N2 reading on 30 passages, #1364) and `n3.b13.v1.json` (45 N3 reading on 30 passages, #1364) and `n4.b13.v1.json` (45 N4 reading on 30 passages, #1364) and `n5.b13.v1.json` (45 N5 reading on 30 passages, #1364) and `n1.r3.v1.json` … `n5.r3.v1.json` (45 reading on 30 passages each, round three) and `n1.listening.v1.json` … `n5.listening.v1.json` (50/50/38/20/20 listening, #1368) and `n5.g4.v1.json` … `n1.g4.v1.json` (38/25/25/31/20 grammar and vocabulary, round four), `n5.r4.v1.json`, `n4.r4.v1.json`, `n3.r4.v1.json`, `n2.r4.v1.json`, `n1.r4.v1.json` (20/24/24/28/28 reading, round four); 100 per file at most | ,   |

Use the files of the release that is deployed (`/opt/harumaru/current-release`).

## 1. Load the tag list (operator, SSM Run Command)

On the host, fetch the file of the deployed release and run the tag command
from `production-database.v1.md` ("Tag list load"):

```bash
cd /opt/harumaru
release="$(cat current-release)"
install -d -m 755 content
curl -fsS "https://raw.githubusercontent.com/milo37/nihongo/${release}/content/taxonomy/tags.v2.json" \
  -o content/tags.v2.json
chmod 644 content/tags.v2.json        # read by uid 1000 in the container
/opt/harumaru/bin/render-env.sh
docker compose --profile operator run --rm --no-deps -T \
  -v /opt/harumaru/content/tags.v2.json:/run/tags.v2.json:ro \
  -e TAG_LIST_FILE=/run/tags.v2.json \
  --entrypoint node capability api/dist/content/tagLoadCommand.js
```

- Dry run first: expect `"tagCount":23` and `"conflicts":[]`. On an empty
  database expect `"created":23`. On a database loaded before the five
  listening tags were added (#1385, 18 tags) expect `"created":5` and
  `"unchanged":18`; without them every listening question fails with
  `UNKNOWN_TAG`.
- Then the same command with `-e TAG_LOAD_CONFIRM=LOAD_TAG_LIST`: expect
  `tag_list_loaded` with the same `created` count. A second run gives
  `"created":0`, `"updated":0` and `"unchanged":23`.
- Run it through `aws ssm send-command --document-name AWS-RunShellScript`
  as in `first-admin.v1.md`, and read the line with
  `aws ssm get-command-invocation`.

## 2. Import the sixty files (admin, browser)

As the first admin, open `/admin/questions/import`. For each file, in the
order of the table above:

1. Choose the file under **JSON 파일** and press **쓰기 없이 검증**. Expect
   **검증 통과** and the item count. Nothing is written yet.
2. Press **동일 검증 결과 원자 적용**. If it asks for a fresh Google sign-in,
   do it, come back, choose the same file and validate again (the page resets).
3. Expect "N개 초안을 원자적으로 만들었습니다." The file's questions now exist
   as drafts.

An `UNKNOWN_TAG` issue means the tag list is missing or older than the file;
fix step 1 and validate again. A file is applied whole or not at all.

## 3. Request review, approve, publish (admin, browser)

Open `/admin/questions` and set **한 페이지에** to **100개씩** (thirteen pages: twelve of
100 and one of 93). On each page:

| Step           | Select                                                        | Press                                         | Calls per page                  |
| -------------- | ------------------------------------------------------------- | --------------------------------------------- | ------------------------------- |
| Review request | header checkbox **이 페이지에서 고를 수 있는 문제 모두 선택** | **내 초안 N개 검수 요청** → **N개 검수 요청** | 5 (sent in batches of 20, #718) |
| Approve        | same                                                          | **검수 중 N개 승인** → **N개 승인**           | 1                               |
| Publish        | same                                                          | **승인된 N개 공개** → **N개 공개**            | 1                               |

Do all thirteen pages of one step before the next step. Each dialog lists the
result per question; expect no failures.

### Rate limit

Import apply, review request batches, approval batches and publication
batches share one limit: **30 calls per 15 minutes**, per admin and per IP
(`ADMIN_SENSITIVE`, `apps/api/src/admin/adminCommandRateLimiter.ts`).

| Work                                    | Calls   |
| --------------------------------------- | ------- |
| Import apply (60 files)                 | 60      |
| Review request (2614 drafts, 20 a call) | 131     |
| Approve (27 pages)                      | 27      |
| Publish (27 pages)                      | 27      |
| **Total**                               | **245** |

That is nine 15-minute windows, about 120 minutes or more:

1. Import apply files 1–30 (30).
2. Wait 15 minutes. Import apply files 31–60 (30).
3. Wait 15 minutes. Review request pages 1–6 (5 each, 30).
4. Wait 15 minutes. Review request pages 7–12 (5 each, 30).
5. Wait 15 minutes. Review request pages 13–18 (5 each, 30).
6. Wait 15 minutes. Review request pages 19–24 (5 each, 30).
7. Wait 15 minutes. Review request pages 25–26 (5 each, 10) + page 27 (1) + approve pages 1–19 (19).
8. Wait 15 minutes. Approve pages 20–27 (8) + publish pages 1–22 (22).
9. Wait 15 minutes. Publish pages 23–27 (5).

At the limit the dialog shows **요청이 너무 많습니다** (HTTP 429), and the
review request marks the batches it did not send as not sent. Wait 15
minutes, select the page again and press the same button: questions already
done no longer count in the button. After a wait the admin may have to sign in
with Google again (fresh sign-in).

## Check

- `/admin/questions` with the filter **공개본 있음** shows 2614.
- A learner account starts an N5 vocabulary session and gets questions.
- On the host (optional):
  `docker compose exec -T postgres psql -U postgres -d nihongo -c 'SELECT count(*) FROM "Question" WHERE "currentPublishedVersionId" IS NOT NULL'`
  returns 2614, and `SELECT count(*) FROM "Tag"` returns 23.

## If something fails

- **Validation errors other than `UNKNOWN_TAG`:** stop and hand the file name
  and the issue list to the content owner. Do not edit the file on the host.
- **변경 충돌 or 검수 중 아님 in a result list:** reload the list, select the
  page again and press the button again.
- **A wrong question was published:** use **공개 중단·보관** on that question
  (one call each, same limit). Imports cannot be undone as a whole.

## Local rehearsal (JLP-735, 2026-11-07)

Empty TEST-shaped database at dev `25f56132`, the operator commands and the
HTTP API the apps use: tag load created 18, the Tag table had 18 rows and none
of the old v1 names; the five files validated with 0 issues (`UNKNOWN_TAG` 0) and applied 373 drafts; all 373 were reviewed, approved and published; a
learner studied, submitted, saw wrong-answer notes and tag weaknesses. That run
used single-question calls and cleared the rate limit table between them; the
bulk screens above (#711, #718) replace that.
