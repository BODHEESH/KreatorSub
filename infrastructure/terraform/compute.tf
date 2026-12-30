locals {
  images = toset(["api", "worker", "web", "migrate"])
  services = {
    api    = { port = 4000, cpu = 512, memory = 1024, health = "/api/v1/health/ready" }
    web    = { port = 3000, cpu = 512, memory = 1024, health = "/login" }
    worker = { port = null, cpu = 2048, memory = 4096, health = null } # FFmpeg needs the CPU
  }
  tasks = merge(local.services, { migrate = { port = null, cpu = 512, memory = 1024, health = null } })
  environment = {
    APP_ENV                = var.environment
    NODE_ENV               = "production"
    WEB_ORIGIN             = "https://${var.domain}"
    QUEUE_DRIVER           = "bullmq"
    REDIS_URL              = "rediss://${aws_elasticache_replication_group.main.primary_endpoint_address}:6379"
    STORAGE_DRIVER         = "s3"
    AWS_REGION             = var.region
    S3_UPLOAD_BUCKET       = aws_s3_bucket.this["uploads"].id
    S3_MEDIA_BUCKET        = aws_s3_bucket.this["media"].id
    CLOUDFRONT_DOMAIN      = var.media_domain
    CLOUDFRONT_KEY_PAIR_ID = aws_cloudfront_public_key.playback.id
    PAYMENT_PROVIDER       = var.environment == "production" ? "razorpay" : "mock"
    WORKER_CONCURRENCY     = "1"
  }
  # The web app needs no secrets, so it is given none.
  secret_names = concat(
    ["DATABASE_URL", "SESSION_SECRET", "DATA_ENCRYPTION_KEY", "MEDIA_SIGNING_KEY", "CLOUDFRONT_PRIVATE_KEY"],
    var.environment == "production" ? ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET"] : ["MOCK_WEBHOOK_SECRET"],
  )
}

resource "aws_ecr_repository" "this" {
  for_each             = local.images
  name                 = "${local.name}/${each.key}"
  image_tag_mutability = "IMMUTABLE"
  image_scanning_configuration { scan_on_push = true }
}
resource "aws_ecs_cluster" "main" {
  name = local.name
  setting {
    name  = "containerInsights"
    value = "enabled"
  }
}
resource "aws_cloudwatch_log_group" "this" {
  for_each          = local.tasks
  name              = "/${local.name}/${each.key}"
  retention_in_days = 30
}

data "aws_iam_policy_document" "assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
  }
}
resource "aws_iam_role" "execution" {
  name               = "${local.name}-execution"
  assume_role_policy = data.aws_iam_policy_document.assume.json
}
resource "aws_iam_role_policy_attachment" "execution" {
  role       = aws_iam_role.execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}
resource "aws_iam_role_policy" "secrets" {
  role = aws_iam_role.execution.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = "secretsmanager:GetSecretValue", Resource = aws_secretsmanager_secret.app.arn },
      { Effect = "Allow", Action = "kms:Decrypt", Resource = aws_kms_key.main.arn },
    ]
  })
}
resource "aws_iam_role" "task" {
  for_each           = local.tasks
  name               = "${local.name}-${each.key}"
  assume_role_policy = data.aws_iam_policy_document.assume.json
}
resource "aws_iam_role_policy" "media" {
  for_each = toset(["api", "worker"])
  role     = aws_iam_role.task[each.key].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject", "s3:AbortMultipartUpload", "s3:ListMultipartUploadParts"], Resource = [for b in aws_s3_bucket.this : "${b.arn}/*"] },
      { Effect = "Allow", Action = "s3:ListBucket", Resource = [for b in aws_s3_bucket.this : b.arn] },
    ]
  })
}

resource "aws_ecs_task_definition" "this" {
  for_each                 = local.tasks
  family                   = "${local.name}-${each.key}"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = each.value.cpu
  memory                   = each.value.memory
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.task[each.key].arn
  ephemeral_storage { size_in_gib = each.key == "worker" ? 40 : 21 }
  container_definitions = jsonencode([{
    name         = each.key
    image        = "${aws_ecr_repository.this[each.key].repository_url}:${var.image_tag}"
    essential    = true
    stopTimeout  = 120
    portMappings = each.value.port == null ? [] : [{ containerPort = each.value.port }]
    environment  = each.key == "web" ? [] : [for k, v in local.environment : { name = k, value = v }]
    secrets      = each.key == "web" ? [] : [for k in local.secret_names : { name = k, valueFrom = "${aws_secretsmanager_secret.app.arn}:${k}::" }]
    logConfiguration = {
      logDriver = "awslogs"
      options   = { awslogs-group = aws_cloudwatch_log_group.this[each.key].name, awslogs-region = var.region, awslogs-stream-prefix = each.key }
    }
  }])
}
resource "aws_ecs_service" "this" {
  for_each                          = local.services
  name                              = each.key
  cluster                           = aws_ecs_cluster.main.id
  task_definition                   = aws_ecs_task_definition.this[each.key].arn
  desired_count                     = var.desired_count[each.key]
  launch_type                       = "FARGATE"
  health_check_grace_period_seconds = each.value.port == null ? null : 60
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }
  network_configuration {
    subnets          = aws_subnet.public[*].id
    security_groups  = [aws_security_group.app.id]
    assign_public_ip = true
  }
  dynamic "load_balancer" {
    for_each = each.value.port == null ? [] : [1]
    content {
      target_group_arn = aws_lb_target_group.this[each.key].arn
      container_name   = each.key
      container_port   = each.value.port
    }
  }
  depends_on = [aws_lb_listener.https]
}
