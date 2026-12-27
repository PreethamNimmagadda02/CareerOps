# ── DynamoDB, retired ────────────────────────────────────────────────────────────
# Profiles and CVs live in Postgres now. The tables stay until their records have
# been copied and checked: a deploy copies them (deploy/copy-from-dynamodb.sh), and
# the version before this release still reads and writes them if you roll back.
#
# DON'T DELETE THIS FILE EARLY. The next `terraform apply` would then delete the
# tables with everything in them. "Dropping the DynamoDB tables" in
# deploy/AWS_DEPLOY.md says when it is safe, and what goes with it.
resource "aws_dynamodb_table" "cvs" {
  name         = "CVs"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "PK"
  range_key    = "SK"

  attribute {
    name = "PK"
    type = "S"
  }

  attribute {
    name = "SK"
    type = "S"
  }

  tags = { Name = "${var.app_name}-cvs" }
}

resource "aws_dynamodb_table" "profiles" {
  name         = "Profiles"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "PK"
  range_key    = "SK"

  attribute {
    name = "PK"
    type = "S"
  }

  attribute {
    name = "SK"
    type = "S"
  }

  tags = { Name = "${var.app_name}-profiles" }
}

resource "aws_iam_role_policy" "ecs_task_dynamodb" {
  name = "dynamodb-tables"
  role = aws_iam_role.ecs_task.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:Query", "dynamodb:Scan", "dynamodb:DescribeTable", "dynamodb:CreateTable"]
      Resource = [aws_dynamodb_table.cvs.arn, aws_dynamodb_table.profiles.arn]
    }]
  })
}
