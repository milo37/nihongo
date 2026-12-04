# 배포 v1 (기본 = 자동)

하루마루 배포의 단일 문서입니다. 평소 배포에는 사람이 명령을 붙여 넣지 않습니다. 사람 손이 필요한 일은 맨 아래 "사람만 하는 일"에만 있습니다. 수동 명령은 부록 A(비상·학습용)에만 둡니다.

## 1. 평소 흐름

| 순서 | 무엇                                                                                                                                                         | 누가       |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------- |
| 1    | `dev`를 `main`에 통합(QA GO·CI 통과 뒤)                                                                                                                      | 팀장       |
| 2    | **Release image**(`.github/workflows/release-image.yml`, 잡 `Publish runtime and migrate images`)가 ECR에 `<SHA>`·`<SHA>-migrate`를 올림                     | 자동       |
| 3    | 같은 워크플로의 잡 **Deploy to STAGING**이 OIDC 역할로 SSM 문서 `harumaru-staging-deploy`(releaseId = 그 SHA)를 실행하고 `Success`를 기다림(최대 25분)       | 자동       |
| 4    | 같은 잡이 `<STAGING 주소>/health/ready`가 200인지(응답에 `x-release-id`가 있으면 그 SHA와 같은지) 최대 5분 확인                                              | 자동       |
| 5    | 병합 뒤 확인: STAGING `/health/ready` 200·`x-release-id` = 새 SHA, 그리고 **PRODUCTION 승인 대기 중인 이전 실행은 즉시 취소**(4절 "승인 대기 실행은 하나만") | 팀(DevOps) |
| 6    | PRODUCTION 배포: GitHub environment `production`의 **승인 버튼**을 누르면 같은 SHA를 배포(4절, 변수·environment를 넣기 전에는 건너뜀)                        | 사람(승인) |

- 결과는 GitHub Actions의 Release image 실행 화면에서 봅니다. 초록이면 STAGING에 그 SHA가 떠 있습니다.
- 저장소가 공개라 로그에는 상태와 `deploy.sh` 결과 줄(`deployed <SHA>`, `refusing: …`, `health check failed …`, `rolled back …`)만 남습니다.
- 한 번에 하나만 배포합니다(concurrency `staging-deploy`). 진행 중인 배포는 끊지 않습니다. 기다리는 배포는 하나만 남아서, 연달아 병합하면 중간 SHA의 배포는 취소되고 STAGING은 가장 새 SHA로 갑니다(의도된 동작).
- 배포 전에 그 SHA가 지금 `main` 끝인지 확인하고, 아니면 배포를 건너뜁니다(옛 실행을 다시 돌려 STAGING이 옛 SHA로 돌아가는 것을 막음).
- `/health/ready`는 DB 확인 결과를 앱 프로세스 안에서 성공 5초·실패 2초 캐시합니다(#1008). 새로 뜬 프로세스는 첫 호출에서 DB를 직접 보므로 배포 확인(200 + 이 release ID)은 그대로입니다. DB 장애가 503으로 보이기까지 최대 5초(DB가 응답 없이 멈추면 확인 timeout 3초를 더해 약 8초) 늦고, 회복 뒤에도 503이 최대 2초 남습니다.
- 서버 안에서 `deploy.sh`가 하는 일(DB 역할 확인 → 배포 전 백업 → migration → capability → API 교체 → health → 실패 시 직전 release로 롤백)은 [production-database.v1.md](production-database.v1.md) "Deploy order"에 있습니다.

### 실패했을 때

- `Publish` 실패: 이미지가 없으니 서버는 그대로입니다. 팀이 고쳐 다시 main에 올립니다.
- `Deploy to STAGING` 실패: `deploy.sh`가 직전 release로 되돌리거나(롤백), 새 API를 띄우기 전에 멈춥니다. 로그의 결과 줄을 팀(DevOps)이 보고 고칩니다. 다시 배포하려면 Actions에서 **가장 최신 Release image 실행만** **Re-run failed jobs**를 누릅니다(사람 붙여넣기 없음). 옛 실행을 다시 돌리면 배포 단계는 건너뜁니다.
- 같은 SHA를 다시 돌려도(Re-run, 수동 실행) ECR에 이미 있는 태그는 다시 만들거나 올리지 않고 배포로 넘어갑니다(태그는 덮어쓸 수 없음, immutable).
- 데이터를 되살려야 할 때만 [recovery.v1.md](recovery.v1.md)를 씁니다.

## 2. 켜는 조건 (한 번)

`Deploy to STAGING`은 저장소 변수 두 개가 있어야 돕니다. 없으면 건너뛰고 이미지만 만듭니다.

| 변수                  | 값(비밀값 아님)                                   |
| --------------------- | ------------------------------------------------- |
| `STAGING_INSTANCE_ID` | STAGING terraform `output instance_id` (`i-…`)    |
| `STAGING_SITE_URL`    | STAGING terraform `output site_url` (`https://…`) |

이미 있는 변수 `AWS_DEPLOY_ROLE_ARN`·`ECR_REPOSITORY_URL`·`AWS_REGION`(이미지용)은 그대로 씁니다. 배포 역할은 `infra/aws/github.tf`의 `RunDeployOnHost`대로 **그 인스턴스·그 문서에만** `ssm:SendCommand`를 보낼 수 있고, `main`에서만 쓸 수 있습니다. terraform 변경은 없습니다.

## 3. 환경을 처음 채울 때 (한 번, 반복 아님)

빈 DB에 첫 배포가 끝난 뒤 한 번만 합니다. 평소 배포에는 필요 없습니다.

1. 첫 관리자: [first-admin.v1.md](first-admin.v1.md)
2. 태그 23: [question-import.v1.md](question-import.v1.md) 1단계
3. 문제 2490 가져오기·검수 요청·승인·공개: 팀이 부록 B 명령 두 번(dry run → confirm). 관리자 화면 클릭·재로그인 없음

## 4. PRODUCTION (승인 버튼, 켜기 전)

- 잡 **Deploy to PRODUCTION**(`release-image.yml`)은 STAGING이 그 SHA로 떠 있을 때만(`deploy-staging` 결과 `deployed=true`) 대기 상태가 되고, GitHub environment `production`의 승인을 기다립니다. 운영자는 Actions 실행 화면(또는 알림)에서 **Review deployments → production → Approve**만 누릅니다. 거절하거나 두면 PRODUCTION은 그대로입니다.
- 승인 뒤 STAGING과 같은 단계(`.github/actions/ssm-deploy`): main 끝 SHA 확인 → PRODUCTION 역할 → 문서 `harumaru-production-deploy`(releaseId = 그 SHA) → `/health/ready` 200. 이미지는 STAGING이 쓴 `<SHA>`·`<SHA>-migrate` 그대로입니다(재빌드 없음, ECR 공유).
- 옛 실행을 승인해도 main 끝이 아니면 배포하지 않습니다(로그 `skipped: <SHA> is not the tip of main`). 하지만 승인을 기다리는 이전 실행은 concurrency `production-deploy`를 계속 잡고 있어서, 새 실행의 PRODUCTION 잡은 승인 대기(`waiting`)가 아니라 `pending`으로 막힙니다. 이전 실행이 승인되거나 취소돼야 새 실행이 승인 대기로 넘어갑니다(2026-11-13 확인: 이전 실행이 먼저 승인됐고 배포는 건너뜀, 그 뒤 새 실행이 풀림).

### 승인 대기 실행은 하나만

- main 병합으로 새 Release image 실행이 생기면, PRODUCTION 승인을 기다리는 **이전 실행은 팀(DevOps)이 즉시 취소**합니다. 그래야 새 실행이 막히지 않고, 운영자가 옛 실행을 누를 일도 없습니다. 운영자에게 승인을 요청하기 전에 `waiting`·`pending` 실행을 모두 보고, 대기 실행이 하나뿐인지, 그 SHA가 `main` 끝인지 확인하고 그 실행 주소만 전달합니다.

```bash
# 승인 대기·막힌 실행 목록: 둘을 합쳐 새 SHA 하나만 남아야 함
gh run list -R milo37/nihongo -w release-image.yml --status waiting --json databaseId,headSha,createdAt
gh run list -R milo37/nihongo -w release-image.yml --status pending --json databaseId,headSha,createdAt
git ls-remote origin refs/heads/main          # 남은 실행의 headSha와 같아야 함
gh run cancel <이전 실행 ID> -R milo37/nihongo  # main 끝이 아닌 대기 실행마다
```

- PRODUCTION 역할은 environment `production`의 잡만 믿습니다(`infra/aws` `github_deploy_environment`). 그래서 승인 없이 PRODUCTION에 배포하는 길이 없습니다. Caddy 이미지 빌드(`caddy-image.yml`)도 같은 역할이라 그 잡도 승인을 거칩니다.
- 켜는 순서(바꾸면 안 됨): **① environment `production` 보호 먼저** — 저장소 Settings → Environments에서 만들고 Required reviewers = 운영자 계정, Deployment branches = `main`, "Prevent self-review" 끔(병합 실행자가 운영자 계정이라 켜면 승인할 사람이 없음). **② 그 다음에 저장소 변수** `PRODUCTION_AWS_DEPLOY_ROLE_ARN`·`PRODUCTION_INSTANCE_ID`·`PRODUCTION_SITE_URL`(PRODUCTION terraform output, 비밀 아님). 변수가 없으면 잡은 건너뜁니다.
- 이유: GitHub는 없는 environment를 처음 쓸 때 **보호 규칙 없이** 자동으로 만들고, PRODUCTION 역할은 environment 이름만 봅니다. 변수를 먼저 넣으면 승인 없이 배포될 수 있습니다. 그래서 잡은 시작하자마자 `production`에 필수 검토자가 있는지 API로 확인하고, 없으면 AWS 역할을 받기 전에 실패합니다.
- STAGING을 평소 정지해 두는 경우(`infra/aws` README "STAGING 평소 정지"): 저장소 변수 `STAGING_START_IF_STOPPED = true`면 STAGING 배포 잡이 먼저 서버를 켜고 SSM 에이전트가 붙을 때까지(최대 5분) 기다린 뒤 배포하고, 배포 3시간 뒤 서버가 스스로 정지합니다(결과 줄 `host stops in 180 minutes`). 더 쓰려면 같은 SHA의 Release image를 다시 실행하면 3시간이 다시 시작됩니다. 꺼져 있는 동안 사이트는 CloudFront 504입니다.

## 사람만 하는 일

반복 작업은 여기 없습니다. 모두 로그인·결제·승인처럼 사람만 할 수 있는 일입니다.

| 언제                     | 일                                                                                                                                   |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| 자동 배포 켤 때(1회)     | AWS에 로그인해 STAGING `instance_id`·`site_url` 두 값을 확인해 팀장에게 전달(값은 비밀 아님). 저장소 변수 등록은 팀장이 해도 됩니다. |
| 인프라가 바뀔 때만       | `terraform plan` 확인 후 `apply`(AWS 로그인·MFA)                                                                                     |
| 비밀값이 새로 생길 때만  | SSM SecureString 등록(값은 채팅·파일에 남기지 않음)                                                                                  |
| 환경을 처음 채울 때(1회) | 관리자 Google 계정 로그인 1번(첫 관리자 만들 때). DB 비우기·문제 2490 공개(부록 B)는 팀이 실행하고 운영자는 승인만 합니다.           |
| PRODUCTION 전(1회)       | 도메인 구입, AWS 유료 전환, CloudFront 요금제 가입, Google OAuth 주소 등록, 경보 메일 구독 확인                                      |
| PRODUCTION 배포마다      | 팀이 전달한 실행(대기 실행은 그것 하나)의 **Approve** 버튼 1번                                                                       |

---

## 부록 A. 수동 배포 (비상·학습용)

자동 배포가 고장 났거나, 흐름을 손으로 따라가 보고 싶을 때만 씁니다. 평소에는 쓰지 않습니다.

`aws login`된 터미널, `infra/aws`(해당 환경 state)에서:

```sh
IID=$(terraform output -raw instance_id)
DOC=$(terraform output -raw deploy_document)
REL=<배포할 main 40자 SHA, ECR에 이미지가 있어야 함>
cid=$(aws ssm send-command --instance-ids "$IID" --document-name "$DOC" \
  --parameters "releaseId=$REL" --query Command.CommandId --output text)
aws ssm wait command-executed --command-id "$cid" --instance-id "$IID" || true
aws ssm get-command-invocation --command-id "$cid" --instance-id "$IID" --query Status --output text
curl -s -o /dev/null -w '%{http_code}\n' "$(terraform output -raw site_url)/health/ready"
```

- 기대: `Success`, 그리고 `200`. `aws ssm wait`는 약 100초에서 끝나므로 `InProgress`가 나오면 마지막 두 줄만 다시 실행합니다.
- 서버 안에서 직접(Session Manager, `sudo -i`): `cd /opt/harumaru && /opt/harumaru/bin/deploy.sh <SHA>` → 마지막 줄 `deployed <SHA>`.

## 부록 B. 문제 2490 한 번에 공개 (환경을 처음 채울 때, 팀 실행)

관리자 화면으로 하면 호출 230번(15분에 30번 제한, 15분 대기 7번)과 30분마다 재로그인이 필요해 약 105분 이상 걸립니다. 대신 서버 운영 명령 `api/dist/content/questionSetPublishCommand.js`(#837)를 SSM으로 돌립니다. 운영자 로그인은 필요 없습니다.

전제: 그 명령이 들어간 release가 배포됨, 태그 23 적재([question-import.v1.md](question-import.v1.md) 1단계), ACTIVE 관리자가 정확히 1명([first-admin.v1.md](first-admin.v1.md)). 명령은 그 관리자 이름으로 감사 기록을 남깁니다.

누가·어디서(제한):

- 이 명령은 관리자 화면과 달리 SSO 재인증 없이 승인·공개까지 합니다. 그래서 **서버에서 SSM Run Command로만** 돌립니다. HTTP 경로는 없고, 서버 밖(로컬·CI)에서 DB에 붙여 돌리지 않습니다.
- 실행하는 사람은 그 환경에 SSM 명령을 보낼 AWS 권한이 있는 팀(DevOps)뿐이고, 운영자 승인을 받은 뒤 한 번 돌립니다(dry run → confirm). GitHub Actions 배포 역할은 `AWS-RunShellScript`를 보낼 수 없습니다(`RunDeployOnHost`는 배포 문서만).
- 실행 기록: SSM 명령 기록(comment `question-set-publish <mode>`)과 출력 JSON의 `runId`로 묶인 감사 행.

`aws login`된 터미널, `infra/aws`(해당 환경 state)에서:

```sh
bash scripts/question-set-publish.sh dry-run   # 쓰기 없음, 계획만
bash scripts/question-set-publish.sh confirm   # 가져오기 → 검수 요청 → 승인 → 공개
```

- 스크립트는 SSM 상태를 최대 31분(서버 쪽 제한 30분 + 1분) 기다리고, 넘으면 command id를 찍고 실패로 끝납니다. 그때는 같은 id로 `aws ssm get-command-invocation`을 확인합니다.
- 스크립트는 `files/question-set-publish.sh`를 `AWS-RunShellScript`로 보냅니다(cloud-init이 설치하지 않으므로 terraform 변경 없음). 서버에서 배포된 SHA(`/opt/harumaru/current-release`)의 `content/question-imports/` 55개 파일(`n5~n1.v1`·`.add.v1`·`.add2.v1`, #1081·`.kanji.v1`, #1043·`b1`~`b11`, #1239·`b13`, #1364·`r3`, #1368·`listening`·`g4`(4차))을 내려받아(이미지에는 `content/`가 없음) 읽기 전용으로 붙이고, 관리자 화면과 같은 앱 로그인(`api.env`의 `DATABASE_URL`, 명령줄이 아닌 환경으로 전달)으로 실행합니다.
- 출력은 `status …`와 JSON 한 줄뿐입니다(이메일·비밀값·URL 없음). dry run 기대: `"event":"question_set_dry_run"`, 빈 `conflicts`·`issues`. confirm 기대: `"event":"question_set_published"`, 처음이면 `published` 2490. 이미 공개된 문제는 `skippedPublished`로 세고 새 문제만 공개합니다(예: 1948이 공개된 환경이면 N1~N5 R3 225와 청해 178만).
- 청해 없이(JLP-1001): `bash scripts/question-set-publish.sh dry-run without-listening`(confirm도 같음)은 청해 5개 파일을 뺀 50개 파일(2312문제)만 별도 폴더로 받아 `QUESTION_SET_FILE_GROUP=without-listening`으로 돌립니다. 청해 화면·음성이 없는 환경용입니다. 그 release에 보기 치우침 2차(#1436)·3차가 들어 있으면 **`option-bias-p2` 115·`option-bias-p3` 8 공개 뒤에** 돌립니다(먼저 돌리면 바뀐 115가 새 문제로 중복 IMPORT). 1948이 공개되고 p1·p2가 끝난 PROD 기대: IMPORT 364(R3 225 + G4 139), `conflicts` 0. 크게 다르면(479 근처면 p2 미공개) confirm하지 않습니다.
- 다시 돌려도 안전합니다: 이미 공개된 문제는 `skippedPublished`로 세고, 중간에 끊겼으면 남은 단계부터 이어 갑니다. 내용이 다른 같은 문제가 있으면 `conflicts`로 멈춥니다.
- `question_set_publish_failed`면 `code`를 보고 고친 뒤 dry run부터 다시 합니다. 확인은 [question-import.v1.md](question-import.v1.md) "Check"와 같습니다(공개본 2490, Tag 23).

## 부록 C. 일본어 해설 한 번에 공개 (#976, 팀 실행)

서버 운영 명령 `api/dist/content/explanationJaPublishCommand.js`가 `content/translations/explanations-ja.v1.json`의 문제마다 일본어 해설만 바꾼 새 버전을 만들고 검수 요청 → 승인 → 공개합니다. 실행 조건·권한·기록은 부록 B와 같습니다(SSM Run Command로만, ACTIVE 관리자 1명 이름으로 감사 기록, SSM comment `explanation-ja-publish <mode>`). STAGING에서 먼저 돌립니다.

전제: 그 명령이 들어간 release가 배포됨, 해설 파일이 가리키는 문제(n5~n1 v1·add·add2·kanji 20개 파일의 888 + B1~B8 해설 정정 53)가 이미 공개됨(부록 B).

`aws login`된 터미널, `infra/aws`(해당 환경 state)에서:

```sh
bash scripts/explanation-ja-publish.sh dry-run   # 쓰기 없음, 계획만
bash scripts/explanation-ja-publish.sh confirm   # 새 버전 → 검수 요청 → 승인 → 공개
```

- 서버에서 배포된 SHA의 `content/question-imports/` 28개 파일(문제 찾기용, B1~B8 포함)과 `content/translations/explanations-ja.v1.json`, 그리고 #936 직전 커밋(f2e2e171)의 v1·add 10개 파일(그 문장으로 공개된 문제 찾기용, `QUESTION_SET_PREVIOUS_DIR`)을 내려받아 읽기 전용으로 붙이고, 앱 로그인(`api.env`의 `DATABASE_URL`, 환경으로 전달)으로 실행합니다. terraform 변경은 없습니다.
- 출력은 `status …`와 JSON 한 줄뿐입니다. dry run 기대: `"event":"explanation_ja_dry_run"`, 빈 `conflicts`·`failures`. confirm 기대: `"event":"explanation_ja_published"`, 빈 `conflicts`·`failures`, 처음이면 `published`와 `items`가 같음.
- 다시 돌려도 안전합니다: 이미 공개된 문제는 `skippedPublished`로 셉니다. 처음 500(2026-11 공개) 뒤 #1243 388개를 더한 파일(888)이면 dry run 기대는 `skippedPublished` 500, `pending.CREATE` 388입니다. 888이 공개된 뒤 B12 해설 정정 53(B1~B8 51 + n5 2, 일본어·한국어 해설을 함께 바꿈)을 더한 파일(939)이면 `skippedPublished` 886, `pending.CREATE` 53입니다. 해설은 문제 찾기용 지문(fingerprint)에 들어가지 않으므로 문제 세트 공개(부록 B)는 이 53개를 '이미 공개'로 건너뜁니다. 이 53개 해설의 기준 값은 문제 파일이 아니라 `explanations-ja.v1.json`입니다.
- `explanation_ja_publish_failed`면 `code`(또는 `conflicts`·`failures`)를 보고 고친 뒤 dry run부터 다시 합니다.

### C-1. 한자 읽기 보기 가나 정정 33문항 (#1403)

같은 명령을 `EXPLANATION_JA_FILE_GROUP=kanji-reading-kana`로 돌려, 보기가 문제 단어의 가나를 바꾸던 한자 읽기 33문항에 새 버전(보기·해설만 새 글, 정답 번호·정답 글·문제 문장 그대로)을 만듭니다. 전제: 6790eebb(#1402) 이후 release 배포. 그 전 release면 묶음 파일(`content/translations/kanji-reading-kana.v1.json`)이 없어 내려받기에서 멈춥니다.

```sh
bash scripts/explanation-ja-publish.sh dry-run kanji-reading-kana   # 쓰기 없음
bash scripts/explanation-ja-publish.sh confirm kanji-reading-kana   # 33개 새 버전 → 검수 요청 → 승인 → 공개
```

- 서버에서 배포된 SHA의 14개 파일(n3 v1, n1 add·add2, n3 add2, n5~n1 kanji, n5~n1 b11)과 묶음 파일, 그리고 #1402 직전 dev(bf7c0445)의 같은 14개(지금 공개된 보기 글로 문제 찾기용)를 받습니다. SSM comment `kanji-reading-kana-publish <mode>`. terraform 변경 없음.
- 기대: dry run에서 33문항이 새 버전 대상. 33이 아니면 confirm하지 말고 JSON 한 줄을 BE에 보냅니다. confirm 뒤 다시 돌리면 0건입니다.

### C-2. 독해 3차 보기 치우침 정정 89문항 (#1405)

독해 3차가 이미 공개된 환경(STAGING)에서만 씁니다. 같은 명령을 `EXPLANATION_JA_FILE_GROUP=reading-r3-bias`로 돌려, 보기가 정답을 드러내던 독해 3차 89문항에 새 버전(보기·해설만 새 글, 정답 번호·지문·문제 문장 그대로)을 만듭니다. 전제: fb3630df(#1410) 이후 release 배포. 그 전 release면 묶음 파일(`content/translations/reading-r3-bias.v1.json`)이 없어 내려받기에서 멈춥니다. 보통의 문항 세트 공개(부록 B)를 먼저 돌리면 고친 89문항이 새 문항으로 더해지므로, 이 환경에서는 이 단계를 먼저 합니다. 독해 3차가 아직 없는 PROD는 부록 B로 들어갑니다.

```sh
bash scripts/explanation-ja-publish.sh dry-run reading-r3-bias   # 쓰기 없음
bash scripts/explanation-ja-publish.sh confirm reading-r3-bias   # 89개 새 버전 → 검수 요청 → 승인 → 공개
```

- 서버에서 배포된 SHA의 r3 5개 파일(n1~n5 r3)과 묶음 파일, 그리고 #1410 직전 dev(e8fcf3c9)의 같은 5개(지금 공개된 보기 글로 문제 찾기용)를 받습니다. SSM comment `reading-r3-bias-publish <mode>`. terraform 변경 없음.
- 기대: dry run의 새 버전 대상 = 묶음 파일 항목 중 아직 안 돌린 수(#1410만이면 89, 남은 49문항 PR 뒤에는 e8fcf3c9 대비 누적이라 BE가 알려 준 수). 이미 돌린 문항은 건너뜀으로 나오므로 옛 세트는 늘 e8fcf3c9입니다. 기대 수가 아니면 confirm하지 말고 JSON 한 줄을 BE에 보냅니다. confirm 뒤 다시 돌리면 0건입니다.

### C-3. 보기 치우침 1순위 정정 329문항 (#1405, #1417)

같은 명령을 `EXPLANATION_JA_FILE_GROUP=option-bias-p1`로 돌려, 보기가 정답을 드러내던 장문·중문 독해와 용법 329문항에 새 버전(보기·해설만 새 글, 정답 번호·문제 문장 그대로)을 만듭니다. 이 중 37문항의 일본어 해설 정정도 이 실행으로 함께 게시되므로 부록 C를 다시 돌리지 않습니다. 전제: 661a223c(#1417) 이후 release 배포. 그 전 release면 묶음 파일(`content/translations/option-bias-p1.v1.json`)이 없어 내려받기에서 멈춥니다. 보통의 문항 세트 공개(부록 B)보다 먼저 합니다.

```sh
bash scripts/explanation-ja-publish.sh dry-run option-bias-p1   # 쓰기 없음
bash scripts/explanation-ja-publish.sh confirm option-bias-p1   # 329개 새 버전 → 검수 요청 → 승인 → 공개
```

- 서버에서 배포된 SHA의 26개 파일(`OPTION_BIAS_P1_FILE_NAMES`)과 묶음 파일, 그리고 #1417 직전 dev(07742b93)의 같은 26개(지금 공개된 보기 글로 문제 찾기용)를 받습니다. 329문항은 07742b93과 main c17f1087(STAGING 공개분)에서 내용이 같습니다. SSM comment `option-bias-p1-publish <mode>`. terraform 변경 없음.
- 기대: dry run에서 329문항이 새 버전 대상. 329가 아니면 confirm하지 말고 JSON 한 줄을 BE에 보냅니다. confirm 뒤 다시 돌리면 0건입니다.

### C-3b. 보기 치우침 2차 정정 115문항 (#1405, #1436)

C-3 다음, 문제 세트(부록 B) 적재 전에 `EXPLANATION_JA_FILE_GROUP=option-bias-p2`로 돌려 115문항에 새 버전(보기·해설만 새 글, 정답 번호·문제 문장 그대로)을 만듭니다. 세트를 먼저 돌리면 바뀐 보기 문항이 새 문제로 중복 IMPORT됩니다. 전제: #1436 이후 release 배포.

```sh
bash scripts/explanation-ja-publish.sh dry-run option-bias-p2   # 쓰기 없음
bash scripts/explanation-ja-publish.sh confirm option-bias-p2   # 115개 새 버전 → 검수 요청 → 승인 → 공개
```

- 서버에서 배포된 SHA의 28개 파일(`OPTION_BIAS_P2_FILE_NAMES`)과 묶음 파일, 그리고 #1436 직전 dev(0a0bf6dc, p1·#1429 포함)의 같은 28개(지금 공개된 보기 글로 문제 찾기용)를 받습니다. SSM comment `option-bias-p2-publish <mode>`.
- 기대: dry run에서 items 115, CREATE 115, conflicts 0. 다르면 confirm하지 말고 JSON 한 줄을 BE에 보냅니다. confirm 뒤 다시 돌리면 0건입니다.

### C-3c. 보기 치우침 3차 정정 N3 8문항 (#1405)

C-3b 다음, 문제 세트(부록 B) 적재 전에 `EXPLANATION_JA_FILE_GROUP=option-bias-p3`로 돌려 N3 문법·문장 만들기 8문항에 새 버전(보기·해설만 새 글, 정답 번호·문제 문장 그대로)을 만듭니다. 세트를 먼저 돌리면 바뀐 보기 문항이 새 문제로 중복 IMPORT됩니다. 전제: 3차 정정 이후 release 배포.

```sh
bash scripts/explanation-ja-publish.sh dry-run option-bias-p3   # 쓰기 없음
bash scripts/explanation-ja-publish.sh confirm option-bias-p3   # 8개 새 버전 → 검수 요청 → 승인 → 공개
```

- 서버에서 배포된 SHA의 3개 파일(`OPTION_BIAS_P3_FILE_NAMES`)과 묶음 파일, 그리고 3차 정정 직전 dev(66e7a0cc, p1·p2 포함)의 같은 3개(지금 공개된 보기 글로 문제 찾기용)를 받습니다. SSM comment `option-bias-p3-publish <mode>`.
- 기대: dry run에서 items 8, CREATE 8, conflicts 0. 다르면 confirm하지 말고 JSON 한 줄을 BE에 보냅니다. confirm 뒤 다시 돌리면 0건입니다.

### C-4. 후리가나 목록 적재 (#1182, #1413, 팀 실행)

검수된 후리가나 목록 하나를 적재합니다. 전제: 8f6d404b(#1415) 이후 release 배포(그 전 release는 문항 글 목록을 읽지 못해 `furigana_list_load_failed`로 끝나고 쓰기는 없음). 지문 목록은 배포 때 `loadFurigana` 단계가 미리보기만 하므로, 문항 글 목록(급수별)과 함께 이 스크립트로 넣습니다. 순서: 해설·보기 정정(부록 C) → 문항 세트 공개(부록 B) → 후리가나(문항 글 후리가나는 공개 version 글에 붙음).

```sh
bash scripts/furigana-load.sh dry-run reading-passages.v1.json      # 쓰기 없음
bash scripts/furigana-load.sh load reading-passages.v1.json
bash scripts/furigana-load.sh dry-run question-texts.n5.v1.json     # n5 → n4 → n3 → n2 → n1, 급수마다 dry-run 뒤 load
```

- 서버에서 배포된 SHA의 `content/furigana/<파일>` 하나를 받아 읽기 전용으로 붙이고, 배포 단계와 같은 migration 로그인(migrate.env)으로 실행합니다. 허용 파일 6개 밖은 받기 전에 거부합니다. SSM comment `furigana-load <mode> <file>`, 서버 제한 15분. terraform 변경 없음.
- 출력은 `status …`와 JSON 한 줄(`furigana_list_dry_run`/`furigana_list_loaded`). 문항 글 목록은 그 급수의 지문 아닌 행만 지우고 다시 넣습니다. 기대 수(`reviewed` 등)는 BE가 실행 전에 알려 준 값과 맞춰 보고, 다르면 load하지 않고 JSON 한 줄을 BE에 보냅니다.
