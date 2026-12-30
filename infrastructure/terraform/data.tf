resource "aws_kms_key" "main" {
  description         = local.name
  enable_key_rotation = true
}

resource "aws_db_subnet_group" "main" {
  name       = local.name
  subnet_ids = aws_subnet.private[*].id
}
resource "aws_db_parameter_group" "main" {
  name   = local.name
  family = "postgres18"
  parameter {
    name  = "rds.force_ssl"
    value = "1"
  }
}
resource "aws_db_instance" "main" {
  identifier                      = local.name
  engine                          = "postgres"
  engine_version                  = "18"
  instance_class                  = var.db_instance_class
  allocated_storage               = 20
  max_allocated_storage           = 200
  storage_encrypted               = true
  kms_key_id                      = aws_kms_key.main.arn
  db_name                         = "kreatorsub"
  username                        = "kreator"
  manage_master_user_password     = true
  db_subnet_group_name            = aws_db_subnet_group.main.name
  parameter_group_name            = aws_db_parameter_group.main.name
  vpc_security_group_ids          = [aws_security_group.data.id]
  multi_az                        = var.environment == "production"
  backup_retention_period         = var.environment == "production" ? 14 : 3
  deletion_protection             = var.environment == "production"
  skip_final_snapshot             = var.environment != "production"
  final_snapshot_identifier       = "${local.name}-final"
  copy_tags_to_snapshot           = true
  auto_minor_version_upgrade      = true
  enabled_cloudwatch_logs_exports = ["postgresql"]
}

resource "aws_elasticache_subnet_group" "main" {
  name       = local.name
  subnet_ids = aws_subnet.private[*].id
}
resource "aws_elasticache_parameter_group" "main" {
  name   = local.name
  family = "redis7"
  parameter {
    name  = "maxmemory-policy"
    value = "noeviction" # queues must never lose keys
  }
}
resource "aws_elasticache_replication_group" "main" {
  replication_group_id       = local.name
  description                = "Queue delivery and rate limits"
  engine                     = "redis"
  engine_version             = "7.1"
  node_type                  = var.redis_node_type
  num_cache_clusters         = var.environment == "production" ? 2 : 1
  automatic_failover_enabled = var.environment == "production"
  parameter_group_name       = aws_elasticache_parameter_group.main.name
  subnet_group_name          = aws_elasticache_subnet_group.main.name
  security_group_ids         = [aws_security_group.data.id]
  at_rest_encryption_enabled = true
  transit_encryption_enabled = true
}

# Holds SESSION_SECRET, DATA_ENCRYPTION_KEY, MEDIA_SIGNING_KEY, DATABASE_URL, CLOUDFRONT_PRIVATE_KEY and the
# Razorpay keys as one JSON object. A person fills it in; Terraform only makes the empty container.
resource "aws_secretsmanager_secret" "app" {
  name       = "${local.name}/app"
  kms_key_id = aws_kms_key.main.arn
}
