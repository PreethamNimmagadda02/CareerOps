# CareerOps — AWS Deployment Guide

## Architecture

```
Internet → API Gateway (HTTPS) → VPC link → ECS Fargate (Next.js app)
                                                 ↓
                                          RDS PostgreSQL 16
                                          S3 bucket (reports)

ECS Fargate Spot (worker) ← background jobs; started when a job is queued,
                            stops itself after 10 idle minutes
EventBridge (every 6h)   → ECS Fargate (scan-portals, one-shot)
```

There is no load balancer. API Gateway's HTTP API has no hourly charge and
provides HTTPS; it caps requests at 30 seconds and 10 MB. Rate limits live in
the web process's memory, so run a single web task.

**Estimated monthly cost (minimal, Sydney):** ~$45/month
| Service | Size | ~Cost |
|---|---|---|
| RDS PostgreSQL | db.t3.micro, 20 GB | ~$23 |
| ECS Fargate (app) | 0.25 vCPU, 0.5 GB | ~$11 |
| Public IPv4 address (app task) | 1 | ~$4 |
| ECS Fargate Spot (worker, scans) | 1 vCPU, 2 GB, on demand | ~$3 |
| API Gateway, S3, Secrets, ECR | on-demand | ~$2 |
| CloudWatch Logs | 14-day retention | ~$1 |

---

## Prerequisites

Install the following on your machine:

```bash
brew install awscli terraform
```

Configure AWS CLI with your credentials:

```bash
aws configure
# AWS Access Key ID: <your key>
# AWS Secret Access Key: <your secret>
# Default region: ap-southeast-2
# Default output format: json
```

Verify:

```bash
aws sts get-caller-identity
```

---

## Phase 1 — First-time Terraform Setup

### 1. Create your `terraform.tfvars`

```bash
cd deploy/terraform
cp terraform.tfvars.example terraform.tfvars
```

Edit `terraform.tfvars` — the region (`ap-southeast-2`) and account details are already pre-filled. You only need to set your secrets:

### 2. Initialize Terraform

```bash
cd deploy/terraform
terraform init
```

### 3. Preview what will be created

```bash
terraform plan
```

Review the output. You should see ~30 resources being created.

### 4. Apply (creates all AWS infrastructure)

```bash
terraform apply
```

Type `yes` when prompted. This takes ~10–15 minutes (RDS takes the longest).

When complete, note the outputs — especially `app_url` and `ecr_repository_url`.

---

## Phase 2 — Build & Push Docker Image

### 1. Log in to ECR

```bash
# Log in to ECR (region pre-filled from your account)
aws ecr get-login-password --region ap-southeast-2 | \
  docker login --username AWS --password-stdin \
  $(terraform output -raw ecr_repository_url | cut -d/ -f1)
```

### 2. Build the image

```bash
cd ../..   # back to project root
docker build --target runtime -t careerops:latest .
```

### 3. Tag and push

```bash
ECR_URL=$(cd deploy/terraform && terraform output -raw ecr_repository_url)
docker tag careerops:latest $ECR_URL:latest
docker push $ECR_URL:latest
```

---

## Phase 3 — First-time Database Initialization

Run the Prisma migration task (one-shot):

```bash
# Get values from terraform output
CLUSTER=$(cd deploy/terraform && terraform output -raw ecs_cluster_name)
SUBNET=$(cd deploy/terraform && terraform output -json | jq -r '.migrate_task_definition.value' | head -1)

# Easier: read from AWS directly
SUBNETS=$(aws ec2 describe-subnets \
  --filters "Name=tag:Name,Values=careerops-public-a" \
  --query "Subnets[0].SubnetId" --output text)

WORKER_SG=$(aws ec2 describe-security-groups \
  --filters "Name=group-name,Values=careerops-worker-sg" \
  --query "SecurityGroups[0].GroupId" --output text)

# Run migration
aws ecs run-task \
  --cluster careerops \
  --task-definition careerops-migrate \
  --launch-type FARGATE \
  --network-configuration "awsvpcConfiguration={subnets=[$SUBNETS],securityGroups=[$WORKER_SG],assignPublicIp=ENABLED}"
```

Wait for it to complete.

---

## Phase 4 — Force Deploy ECS Services

```bash
aws ecs update-service --cluster careerops --service careerops-app    --force-new-deployment
aws ecs update-service --cluster careerops --service careerops-worker --force-new-deployment
```

Wait for the app service to stabilize (~2–3 minutes):

```bash
aws ecs wait services-stable --cluster careerops --services careerops-app
```

---

## Phase 5 — Access Your App

```bash
cd deploy/terraform && terraform output app_url
```

Open the URL in your browser. You should see the CareerOps login page.

---

## Phase 6 — Update OAuth Apps

Go to your OAuth provider dashboards and add the callback URLs:

```
# From terraform output update_oauth_redirect_uris
Google:  <APP_URL>/api/auth/callback/google
GitHub:  <APP_URL>/api/auth/callback/github
```

---

## Setting Up CI/CD (GitHub Actions)

### 1. Add GitHub repository secrets

Go to **GitHub → Settings → Secrets and variables → Actions** and add:

| Secret | Value |
|---|---|
| `AWS_ACCESS_KEY_ID` | Your AWS access key |
| `AWS_SECRET_ACCESS_KEY` | Your AWS secret key |
| `ECS_SUBNET_ID` | Output of: `aws ec2 describe-subnets --region ap-southeast-2 --filters "Name=tag:Name,Values=careerops-public-a" --query "Subnets[0].SubnetId" --output text` |
| `ECS_WORKER_SG_ID` | Output of: `aws ec2 describe-security-groups --region ap-southeast-2 --filters "Name=group-name,Values=careerops-worker-sg" --query "SecurityGroups[0].GroupId" --output text` |

### 2. Push to main

```bash
git add .
git commit -m "Add AWS deployment configuration"
git push origin main
```

GitHub Actions will automatically:
1. Build the Docker image
2. Push to ECR
3. Run Prisma migrations
4. Copy profiles and CVs from DynamoDB into Postgres (temporary: see
   [Dropping the DynamoDB tables](#dropping-the-dynamodb-tables))
5. Force-deploy both ECS services, then run the copy once more

---

## This Release

Do these in order. Steps 1–3 come before the merge to `main` and use this
release's branch. Steps 5 to 7 come after it and use the merged `main`.

**Profiles and CVs move from DynamoDB to Postgres in this release.** The deploy
copies them, before the new version starts and again once the old one has
stopped. It only reads DynamoDB, and if a record can't be copied it stops with
the old version still running. The tables stay until you drop them.

1. **Plan and apply Terraform.** CI doesn't run it. Deleting an account needs
   two S3 permissions this release adds, `s3:ListBucketVersions` and
   `s3:DeleteObjectVersion`. Without them every account deletion fails. Run
   this from the release's branch: `main` doesn't have the change yet. Use the
   checkout that holds your `deploy/terraform/terraform.tfstate`, which git
   ignores.

   ```bash
   terraform -chdir=deploy/terraform plan
   terraform -chdir=deploy/terraform apply
   ```

   The plan should add those two permissions to
   `aws_iam_role_policy.ecs_task_s3`, make the scanner changes listed under
   "Background refreshes" if they were never applied, and remove
   `aws_ecs_task_definition.dynamo_init` with its output, which nothing uses. If
   it changes anything else, stop and find out why first. **Above all, it must
   not destroy `aws_dynamodb_table.profiles` or `aws_dynamodb_table.cvs`**: they
   hold everyone's profile and CV until step 4 has copied them.
2. **Check `PRIVACY_CONTACT`** in `web/lib/privacy.ts`, on the release's branch:
   the address people write to about their data, shown on `/privacy`. If you run
   your own copy of the app, put yours there.
3. **Read `/privacy`** on the same branch (run `npm run dev` in `web/`, then open
   http://localhost:3000/privacy) and check that it is true for your setup, such
   as the AI provider and where the data is stored.
4. **Merge to `main`.** GitHub Actions builds the image, runs the database
   migrations, copies the profiles and CVs, and deploys. Wait for "Deploy to
   AWS" to finish, then check the copy. In the logs of the two copy tasks, no
   line may say "could not be copied", and "left out" should name only accounts
   that were deleted:

   ```bash
   aws logs filter-log-events --log-group-name /ecs/careerops \
     --start-time $(( ($(date +%s) - 3600) * 1000 )) \
     --filter-pattern '?DynamoDB ?"left out" ?"could not be copied"' \
     --query 'events[].message' --output text
   ```

   Sign in and look at your own Profile page too.
5. **Add the new companies.** Set up the tunnel and `PROD_DB_URL` with steps 3
   and 4 of "Load USCIS H-1B data", then check out the merged `main` and run
   this from the project root. The dry run lists the companies it would add and
   writes nothing. Companies already there are never changed. The next scheduled
   scan reads the new ones.

   ```bash
   AWS_REGION=ap-southeast-2 DATABASE_URL="$PROD_DB_URL" \
     npm run portals -- import scripts/portals.json --dry-run
   AWS_REGION=ap-southeast-2 DATABASE_URL="$PROD_DB_URL" \
     npm run portals -- import scripts/portals.json
   ```

6. **Import the visa sponsor lists**, also from the merged `main` and each with
   `--dry-run` first: see "Load USCIS H-1B data" and "Load other countries'
   sponsor registers".
7. **Drop the DynamoDB tables** a few days later, once you're sure you won't
   roll back: see the next section. Don't leave it for long. An account deleted
   after this release still has its old profile and CV in those tables, and
   `/privacy` says they are deleted.

### Rolling back

The version before this release reads and writes DynamoDB, which still holds
every profile and CV as it was at the switch. Changes made after the switch are
only in Postgres, so an older version won't show them. They aren't lost: going
forward again brings them back, and the copy keeps whichever save of a profile
or CV is the later one. Rolling back stops being possible once the tables are
dropped.

### Dropping the DynamoDB tables

This deletes the old copies for good. Before you start, check that every deploy
since the release has passed its two copy steps.

1. **Keep a backup** somewhere private. It holds people's details, so delete it
   when you no longer need it.

   ```bash
   for table in Profiles CVs; do
     aws dynamodb scan --region ap-southeast-2 --table-name "$table" > "dynamodb-$table.json"
   done
   ```

2. **Remove the code that reads them**, in one pull request:
   - in `.github/workflows/deploy.yml`, both steps that run
     `deploy/copy-from-dynamodb.sh`, and that script;
   - `src/cli/move-from-dynamodb.ts`, `src/lib/dynamodb-move.ts` and
     `tests/dynamodb-move.test.ts`, the copy's test in
     `tests/e2e/profile-cv-store.e2e.ts`, and the three
     `db:move-from-dynamodb` scripts in `package.json`;
   - the packages: `npm uninstall @aws-sdk/client-dynamodb @aws-sdk/lib-dynamodb`;
   - `deploy/terraform/dynamodb-retired.tf`, and the three `DYNAMODB_` lines in
     `deploy/terraform/ecs.tf`.
3. **Merge it and wait for the deploy**, so that nothing reads the tables.
4. **Apply Terraform.** The plan should destroy the two tables and the
   `dynamodb-tables` policy, and give the task definitions new revisions
   without those variables. If it changes anything else, stop and find out why.

   ```bash
   terraform -chdir=deploy/terraform plan
   terraform -chdir=deploy/terraform apply
   ```

---

## Day-to-Day Operations

### View logs

```bash
# App logs (last 5 minutes)
aws logs tail /ecs/careerops --since 5m --follow

# Filter for errors
aws logs filter-log-events \
  --log-group-name /ecs/careerops \
  --filter-pattern "ERROR"
```

### Update environment variables / secrets

```bash
# Edit the secret value in Secrets Manager
aws secretsmanager update-secret \
  --secret-id careerops/prod/env \
  --secret-string '{"NVIDIA_API_KEY":"new-key",...}'

# Then force a new deployment so containers pick up the new value
aws ecs update-service --cluster careerops --service careerops-app --force-new-deployment
```

### Scale the worker

```bash
aws ecs update-service --cluster careerops --service careerops-worker --desired-count 2
```

### Load USCIS H-1B data

The dashboard's "This company got {n} new H-1B approvals…" line reads the
`EmployerSponsorship` table, which starts empty. Load it from your machine
through the SSM bastion (`deploy/terraform/bastion.tf`). Don't run it as an
ECS one-off task: the production image has no `data/` folder, and one-off
tasks get 512 MB.

1. **Export the data** from the
   [H-1B Employer Data Hub](https://www.uscis.gov/tools/reports-and-studies/h-1b-employer-data-hub):
   pick "Crosstab View", filter to one fiscal year, then "Download to Excel"
   and choose CSV. Export one file per fiscal year: an all-years export peaks
   at about 1.5 GB of memory during the import. FY2009–FY2023 are also on the
   [archive page](https://www.uscis.gov/archive/h-1b-employer-data-hub-files),
   one file per year.
2. **Keep the files in `data/uscis/`**, e.g. `data/uscis/fy2025.csv`. The
   folder is git-ignored. Never commit the files.
3. **Open the tunnel** in one terminal and leave it running. Start the bastion
   first if it is stopped. Local port 15432 keeps clear of a local Postgres on
   5432.

   ```bash
   cd deploy/terraform
   BASTION=$(terraform output -raw bastion_instance_id)
   RDS_HOST=$(terraform output -raw rds_endpoint)
   aws ec2 start-instances --instance-ids "$BASTION"   # only if it is stopped
   aws ec2 wait instance-status-ok --instance-ids "$BASTION"
   aws ssm start-session --region ap-southeast-2 --target "$BASTION" \
     --document-name AWS-StartPortForwardingSessionToRemoteHost \
     --parameters "{\"host\":[\"$RDS_HOST\"],\"portNumber\":[\"5432\"],\"localPortNumber\":[\"15432\"]}"
   ```

4. **Import** from the project root in a second terminal. Take the production
   `DATABASE_URL` from Secrets Manager and point it at the tunnel. A
   `DATABASE_URL` given on the command line wins over `.env`. `AWS_REGION`
   makes the database client use SSL, which RDS requires.

   ```bash
   PROD_DB_URL=$(aws secretsmanager get-secret-value --secret-id careerops/prod/env \
     --query SecretString --output text | jq -r .DATABASE_URL \
     | sed -E 's#@[^/@]+/#@localhost:15432/#')

   # Reads every file and prints what it holds; writes nothing.
   AWS_REGION=ap-southeast-2 DATABASE_URL="$PROD_DB_URL" \
     npm run sponsors:import -- data/uscis/fy2024.csv data/uscis/fy2025.csv --dry-run

   # Imports the files one at a time, with a line per file.
   AWS_REGION=ap-southeast-2 DATABASE_URL="$PROD_DB_URL" \
     npm run sponsors:import -- data/uscis/fy2024.csv data/uscis/fy2025.csv
   ```

   Importing a year again replaces that year's figures, so a re-run is safe.
5. **Close the tunnel** with Ctrl-C in the first terminal. If you started the
   bastion, stop it again: `aws ec2 stop-instances --instance-ids "$BASTION"`.

### Load other countries' sponsor registers

The same import loads a country's register of licensed visa sponsors. On a job
in that country the dashboard then says "On the {country} register of licensed
visa sponsors ({year})". A register has no approval counts: being on it is
what is stored, dated the year you import it for.

Once the `20261223000001_sponsor_countries` migration has run, code from before
it can't run `sponsors:import` (its ON CONFLICT target no longer exists). So
imports wait until the new code is live.

Code from before it also reads every row as USCIS H-1B data, whatever its
country. After a UK import, a US job at an employer on the UK register would
say "This company got no new H-1B approvals in FY2026". So before rolling the
code back to a release from before the migration, delete every row that isn't
USCIS H-1B data through the same tunnel (steps 3 and 4 of "Load USCIS H-1B
data" set up the tunnel and `PROD_DB_URL`). Import those lists again after
rolling forward. psql refuses the URL's `?schema=public`, so the command
drops everything from the `?` on.

```bash
psql "${PROD_DB_URL%%\?*}" -c "DELETE FROM \"EmployerSponsorship\" WHERE country <> 'US' OR source <> 'uscis-h1b'"
```

An older release that already checks eligibility also shows "Needs English" on
jobs the new code scored, until they are scored again.

1. **Download the file by hand.**
   - The UK: gov.uk's
     ["Register of licensed sponsors: workers"](https://www.gov.uk/government/publications/register-of-licensed-sponsors-workers).
     Download the CSV from that page. Only organisations licensed for Skilled
     Worker, Senior or Specialist Worker or Scale-up are kept.
   - Another country: the list of licensed or recognised sponsors its
     immigration service publishes, saved as CSV or TSV with a header row.
     Note the header of the column that holds the employer names.
2. **Keep the files in `data/sponsors/`**, e.g.
   `data/sponsors/uk-register-2026-12.csv`. The folder is git-ignored. Never
   commit the files.
3. **Open the tunnel** as in step 3 of "Load USCIS H-1B data".
4. **Dry-run first, then import**, from the project root with `PROD_DB_URL`
   set as in step 4 of "Load USCIS H-1B data". `--dry-run` reads the file and
   prints how many employers it holds, and writes nothing.

   ```bash
   # The UK register (GB), dated this year; add --year 2025 to date it otherwise.
   AWS_REGION=ap-southeast-2 DATABASE_URL="$PROD_DB_URL" \
     npm run sponsors:import -- --source uk-register data/sponsors/uk-register-2026-12.csv --dry-run
   AWS_REGION=ap-southeast-2 DATABASE_URL="$PROD_DB_URL" \
     npm run sponsors:import -- --source uk-register data/sponsors/uk-register-2026-12.csv

   # Any other country's list: its two-letter country code, and the header of
   # the column with the employer names (case and spaces don't matter).
   AWS_REGION=ap-southeast-2 DATABASE_URL="$PROD_DB_URL" \
     npm run sponsors:import -- --source generic --country NL --name-column "Organisation" \
     data/sponsors/nl-sponsors.csv --dry-run
   AWS_REGION=ap-southeast-2 DATABASE_URL="$PROD_DB_URL" \
     npm run sponsors:import -- --source generic --country NL --name-column "Organisation" \
     data/sponsors/nl-sponsors.csv
   ```

   Each file gets a line such as `📥 3 employers from … (GB, uk-register, 2026)`.
   A wrong or missing flag stops the import before any file is read, and a
   missing name column lists the columns the file has.

   Importing a year again replaces that year's rows for the organisations in
   the file, so a re-run is safe. An organisation that has left the register
   since keeps its row for that year.

   Employer keys now keep accented and non-Latin letters, so re-importing a
   name such as "Société Générale" (from any source, USCIS too) adds a row
   beside the one stored under its old key. The dashboard reads both and shows
   the newest year; when both hold the same year, it shows the re-imported row.
5. **Close the tunnel** as in step 5 of "Load USCIS H-1B data".

### Background refreshes (in-app alerts)

The scheduled scan does more than fill the shared `Posting` table now. When it
finishes, it queues a background `refresh` job for each onboarded user who has
automatic matching on and opened the dashboard in the last 14 days, then
starts the worker to run them. Together, a user's refreshes score at most 20
jobs in any 24 hours. `scan-portals --no-refresh` skips the queueing.

To start the worker, the scanner's ECS task needs `ECS_CLUSTER_NAME` and
`WORKER_SERVICE_NAME`, as the app and worker tasks already have.
`deploy/terraform/eventbridge.tf` sets them, but CI deploys images and doesn't
run Terraform. Until someone applies it, refreshes are queued but wait until
the worker starts for some other reason. Do this once. Step 1 of "This Release"
is the same plan and apply, so it covers this too:

1. **Preview the change** from the project root.

   ```bash
   terraform -chdir=deploy/terraform plan
   ```

   The scanner task definition (`aws_ecs_task_definition.scanner`) should be
   replaced by a new revision whose only change is the two variables above.
   The schedule (`aws_scheduler_schedule.scan`) follows it to the new
   revision. The plan can also add the two S3 permissions from "This Release".
   If it changes anything else, stop and find out why first.
2. **Apply it.**

   ```bash
   terraform -chdir=deploy/terraform apply
   ```

3. **Check the first scheduled scan after the deploy.** Applying Terraform
   isn't enough: the line comes from the new code. The scan's log shows
   `🔔 Queued a background refresh for N user(s).`, and the worker service
   starts if any were queued.

### Tear everything down

```bash
cd deploy/terraform
terraform destroy
```

---

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Task keeps restarting | Out of memory | Increase `app_memory` in `terraform.tfvars` + `terraform apply` |
| `DATABASE_URL` connection refused | DB not in same VPC | Check security group rules — ECS must be in same VPC |
| OAuth redirect mismatch | Callback URL wrong | Update provider OAuth app with the exact `app_url` |
| S3 `AccessDenied` | IAM task role missing policy | Re-run `terraform apply` |
| Deploy stops at "Copy profiles and CVs" | A table it can't find or read, or a record it couldn't copy | Read the task's log in `/ecs/careerops`. The old version is still running, and nothing in DynamoDB has changed. The copy is safe to run again: `APP_NAME=careerops deploy/copy-from-dynamodb.sh` |
