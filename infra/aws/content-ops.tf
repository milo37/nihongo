# PROD content work from GitHub Actions (.github/workflows/prod-content.yml):
# furigana load, explanation/fix publishes, question set publish. Two documents
# carry the same host scripts (files/*.sh) with the mode fixed: content-preview
# only ever runs dry-run, content-apply only ever loads/publishes. IAM tells
# them apart, so the preview role (main branch, no approval) can never write,
# and only the deploy role (environment production, approved) can send apply.

locals {
  content_scripts = [
    "furigana-load.sh",
    "question-set-publish.sh",
    "explanation-ja-publish.sh",
    "kanji-reading-kana-publish.sh",
    "reading-r3-bias-publish.sh",
    "option-bias-p1-publish.sh",
    "option-bias-p2-publish.sh",
    "option-bias-p3-publish.sh",
  ]
  content_tasks = [
    "furigana-reading-passages",
    "furigana-n5", "furigana-n4", "furigana-n3", "furigana-n2", "furigana-n1",
    "question-set", "question-set-without-listening",
    "explanation-ja", "kanji-reading-kana", "reading-r3-bias",
    "option-bias-p1", "option-bias-p2", "option-bias-p3",
  ]
  # furiganaMode / publishMode: what the host scripts take for each document.
  content_documents = {
    preview = { furigana = "dry-run", publish = "dry-run", text = "Dry run only: prints the numbers, writes nothing." }
    apply   = { furigana = "load", publish = "confirm", text = "Loads or publishes. Send only after an approved dry run." }
  }
}

resource "aws_ssm_document" "content" {
  for_each        = local.content_documents
  name            = "${local.name}-content-${each.key}"
  document_type   = "Command"
  document_format = "JSON"
  content = jsonencode({
    schemaVersion = "2.2"
    description   = "PROD content task (${each.key}). ${each.value.text}"
    parameters = {
      task = {
        type          = "String"
        allowedValues = local.content_tasks
      }
    }
    mainSteps = [{
      action = "aws:runShellScript"
      name   = "content"
      inputs = {
        timeoutSeconds = "1800"
        runCommand = concat(
          [
            "set -euo pipefail",
            "d=\"$(mktemp -d)\"",
            "trap 'rm -rf \"$d\"' EXIT",
          ],
          [for script in local.content_scripts :
            "echo '${base64encode(file("${path.module}/files/${script}"))}' | base64 -d > \"$d/${script}\""
          ],
          [
            "task='{{ task }}'",
            "case \"$task\" in",
            "  furigana-reading-passages) export FURIGANA_MODE=${each.value.furigana} FURIGANA_FILE=reading-passages.v1.json; script=furigana-load.sh ;;",
            "  furigana-n[1-5]) export FURIGANA_MODE=${each.value.furigana} FURIGANA_FILE=question-texts.$${task#furigana-}.v1.json; script=furigana-load.sh ;;",
            "  question-set) export QUESTION_SET_MODE=${each.value.publish} QUESTION_SET_GROUP=; script=question-set-publish.sh ;;",
            "  question-set-without-listening) export QUESTION_SET_MODE=${each.value.publish} QUESTION_SET_GROUP=without-listening; script=question-set-publish.sh ;;",
            "  explanation-ja|kanji-reading-kana|reading-r3-bias|option-bias-p[1-3]) export EXPLANATION_JA_MODE=${each.value.publish}; script=\"$task-publish.sh\" ;;",
            "  *) echo \"unknown task $task\" >&2; exit 2 ;;",
            "esac",
            "bash \"$d/$script\"",
          ],
        )
      }
    }]
  })
}

# Dry runs and the PROD audio listing from a main-branch job without approval.
# It may send only the preview document, and read the audio key list.
data "aws_iam_policy_document" "github_content_preview_assume" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = [local.github_oidc_provider_arn]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = ["repo:${var.github_repository}:ref:${var.github_deploy_ref}"]
    }
  }
}

resource "aws_iam_role" "github_content_preview" {
  name                 = "${local.name}-github-content-preview"
  assume_role_policy   = data.aws_iam_policy_document.github_content_preview_assume.json
  max_session_duration = 3600
}

data "aws_iam_policy_document" "github_content_preview" {
  statement {
    sid     = "RunPreviewOnHost"
    actions = ["ssm:SendCommand"]
    resources = [
      aws_instance.host.arn,
      aws_ssm_document.content["preview"].arn,
    ]
  }
  # GetCommandInvocation has no resource-level permissions (IAM service
  # authorization reference: no resource types, no condition keys), so "*" is
  # the only form. The job reads the result of the command it just sent.
  statement {
    sid       = "ReadCommandResult"
    actions   = ["ssm:GetCommandInvocation"]
    resources = ["*"]
  }
  statement {
    sid       = "ListAudioToCopy"
    actions   = ["s3:ListBucket"]
    resources = [aws_s3_bucket.audio.arn]
    condition {
      test     = "StringLike"
      variable = "s3:prefix"
      values   = ["audio/passages/*", "audio/listening/*"]
    }
  }
}

resource "aws_iam_role_policy" "github_content_preview" {
  name   = "content-preview"
  role   = aws_iam_role.github_content_preview.id
  policy = data.aws_iam_policy_document.github_content_preview.json
}

# The approved job (deploy role, environment production) repeats the dry run
# and then sends the apply document.
data "aws_iam_policy_document" "github_content_apply" {
  statement {
    sid     = "RunContentOnHost"
    actions = ["ssm:SendCommand"]
    resources = [
      aws_instance.host.arn,
      aws_ssm_document.content["preview"].arn,
      aws_ssm_document.content["apply"].arn,
    ]
  }
}

resource "aws_iam_role_policy" "github_content_apply" {
  name   = "content-apply"
  role   = aws_iam_role.github_deploy.id
  policy = data.aws_iam_policy_document.github_content_apply.json
}

# Passage and listening audio STAGING -> PROD copy (approved job, environment production):
# its own role, so the IAM policy itself allows new keys only. A PutObject
# without If-None-Match: * is refused; with it, S3 refuses an existing key.
# The audio generator role (audio.tf) stays as it is.
resource "aws_iam_role" "github_content_audio_copy" {
  name                 = "${local.name}-github-content-audio-copy"
  assume_role_policy   = data.aws_iam_policy_document.github_assume.json
  max_session_duration = 3600
}

data "aws_iam_policy_document" "github_content_audio_copy" {
  statement {
    sid     = "PutNewAudioOnly"
    actions = ["s3:PutObject"]
    resources = [
      "${aws_s3_bucket.audio.arn}/audio/passages/*",
      "${aws_s3_bucket.audio.arn}/audio/listening/*",
    ]
    condition {
      test     = "StringEquals"
      variable = "s3:if-none-match"
      values   = ["*"]
    }
  }
}

resource "aws_iam_role_policy" "github_content_audio_copy" {
  name   = "content-audio-copy"
  role   = aws_iam_role.github_content_audio_copy.id
  policy = data.aws_iam_policy_document.github_content_audio_copy.json
}
