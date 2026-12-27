#!/usr/bin/env bash
# Copy the profiles and CVs from DynamoDB into Postgres, as a one-off ECS task, and fail unless
# every record arrived. The deploy workflow runs it twice: once before the new version starts, and
# once after the old one has stopped, for anything saved in between. It is safe to run again.
#
# It uses the migrate task's definition (same image, database and permissions) with another
# command, so nothing has to be applied in Terraform first.
#
# Temporary: see "Dropping the DynamoDB tables" in deploy/AWS_DEPLOY.md.
#
# Usage: APP_NAME=careerops deploy/copy-from-dynamodb.sh [--dry-run]
set -euo pipefail

app="${APP_NAME:-careerops}"
command='"run","db:move-from-dynamodb:prod"'
if [ "${1:-}" = "--dry-run" ]; then command="$command,\"--\",\"--dry-run\""; fi

subnet=$(aws ec2 describe-subnets --filters "Name=tag:Name,Values=${app}-public-a" \
  --query "Subnets[0].SubnetId" --output text)
group=$(aws ec2 describe-security-groups --filters "Name=group-name,Values=${app}-worker-sg" \
  --query "SecurityGroups[0].GroupId" --output text)

task=$(aws ecs run-task --cluster "$app" --task-definition "${app}-migrate" --launch-type FARGATE \
  --network-configuration "awsvpcConfiguration={subnets=[$subnet],securityGroups=[$group],assignPublicIp=ENABLED}" \
  --overrides "{\"containerOverrides\":[{\"name\":\"migrate\",\"command\":[$command]}]}" \
  --query "tasks[0].taskArn" --output text)
case "$task" in
  arn:*) echo "Copy task: $task" ;;
  *) echo "The copy task didn't start." >&2; exit 1 ;;
esac

aws ecs wait tasks-stopped --cluster "$app" --tasks "$task"
code=$(aws ecs describe-tasks --cluster "$app" --tasks "$task" \
  --query "tasks[0].containers[0].exitCode" --output text)
echo "Copy exit code: $code (what it copied is in the CloudWatch log group /ecs/$app)"
[ "$code" = "0" ]
