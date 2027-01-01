variable "aws_region" {
  description = "AWS region to deploy to"
  type        = string
  default     = "ap-south-1"
}

variable "app_name" {
  description = "Application name used to prefix all resources"
  type        = string
  default     = "careerops"
}

variable "environment" {
  description = "Deployment environment"
  type        = string
  default     = "prod"
}

variable "global_name_suffix" {
  description = "Added to the names that are shared by every region of the account (IAM roles, the instance profile, the S3 bucket). Empty for the first stack; a second stack in the same account needs its own, e.g. \"-ap-south-1\"."
  type        = string
  default     = ""
}

variable "aws_application_arn" {
  description = "ARN of the myApplications application the resources are tagged with (awsApplication). An application belongs to one region; leave empty for a stack anywhere else."
  type        = string
  default     = "arn:aws:resource-groups:ap-southeast-2:302388404732:group/CareerOps/07l7h5h56a17el3u2zn4rybbz2"
}

# ── Database ────────────────────────────────────────────────────────────────────
variable "db_name" {
  description = "PostgreSQL database name"
  type        = string
  default     = "careerops"
}

variable "db_username" {
  description = "PostgreSQL master username"
  type        = string
  default     = "careerops"
}

variable "db_password" {
  description = "PostgreSQL master password (stored in Secrets Manager)"
  type        = string
  sensitive   = true
}

# ── Auth ────────────────────────────────────────────────────────────────────────
variable "auth_secret" {
  description = "NextAuth secret (run: openssl rand -base64 33)"
  type        = string
  sensitive   = true
}

variable "auth_google_id" {
  description = "Google OAuth Client ID (optional)"
  type        = string
  default     = ""
  sensitive   = true
}

variable "auth_google_secret" {
  description = "Google OAuth Client Secret (optional)"
  type        = string
  default     = ""
  sensitive   = true
}

variable "auth_github_id" {
  description = "GitHub OAuth Client ID (optional)"
  type        = string
  default     = ""
  sensitive   = true
}

variable "auth_github_secret" {
  description = "GitHub OAuth Client Secret (optional)"
  type        = string
  default     = ""
  sensitive   = true
}

# ── LLM providers ───────────────────────────────────────────────────────────────
variable "nvidia_api_key" {
  description = "NVIDIA build.nvidia.com API key"
  type        = string
  default     = ""
  sensitive   = true
}

variable "opencode_api_key" {
  description = "OpenCode Zen API key"
  type        = string
  default     = ""
  sensitive   = true
}

# ── App user ────────────────────────────────────────────────────────────────────
variable "career_ops_user_email" {
  description = "Default pipeline owner email"
  type        = string
  default     = "you@example.com"
}

# ── Compute sizing (keep small for minimal cost) ─────────────────────────────────
variable "app_cpu" {
  description = "CPU units for web app task (512 = 0.5 vCPU)"
  type        = number
  default     = 512
}

variable "app_memory" {
  description = "Memory (MB) for web app task (Fargate allows no less than 1024 with 512 CPU units)"
  type        = number
  default     = 1024
}

variable "worker_cpu" {
  description = "CPU units for worker task (Playwright needs more headroom)"
  type        = number
  default     = 1024
}

variable "worker_memory" {
  description = "Memory (MB) for worker task"
  type        = number
  default     = 2048
}

variable "scan_cpu" {
  description = "CPU units for scan task"
  type        = number
  default     = 1024
}

variable "scan_memory" {
  description = "Memory (MB) for scan task"
  type        = number
  default     = 2048
}

variable "scan_enabled" {
  description = "Whether the scheduled portal scan runs. Only one stack may scan: two would ask every job board twice."
  type        = bool
  default     = true
}
