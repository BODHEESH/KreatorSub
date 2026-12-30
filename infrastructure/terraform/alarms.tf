resource "aws_sns_topic" "alarms" { name = "${local.name}-alarms" }
resource "aws_sns_topic_subscription" "email" {
  topic_arn = aws_sns_topic.alarms.arn
  protocol  = "email"
  endpoint  = var.alarm_email
}
# The apps log one JSON object per line, so failures can be counted from the logs.
resource "aws_cloudwatch_log_metric_filter" "errors" {
  for_each       = { api = "webhook not applied", worker = "job failed" }
  name           = "${local.name}-${each.key}-errors"
  log_group_name = aws_cloudwatch_log_group.this[each.key].name
  pattern        = "{ $.msg = \"${each.value}\" }"
  metric_transformation {
    name          = "${each.key}-errors"
    namespace     = local.name
    value         = "1"
    default_value = "0"
  }
}
locals {
  alarms = {
    webhooks   = { ns = local.name, metric = "api-errors", stat = "Sum", over = 0, dims = {} }
    jobs       = { ns = local.name, metric = "worker-errors", stat = "Sum", over = 5, dims = {} }
    server_5xx = { ns = "AWS/ApplicationELB", metric = "HTTPCode_Target_5XX_Count", stat = "Sum", over = 10, dims = { LoadBalancer = aws_lb.main.arn_suffix } }
    slow       = { ns = "AWS/ApplicationELB", metric = "TargetResponseTime", stat = "p95", over = 1, dims = { LoadBalancer = aws_lb.main.arn_suffix } }
    db_cpu     = { ns = "AWS/RDS", metric = "CPUUtilization", stat = "Average", over = 80, dims = { DBInstanceIdentifier = aws_db_instance.main.identifier } }
  }
}
resource "aws_cloudwatch_metric_alarm" "this" {
  for_each            = local.alarms
  alarm_name          = "${local.name}-${each.key}"
  namespace           = each.value.ns
  metric_name         = each.value.metric
  dimensions          = each.value.dims
  statistic           = startswith(each.value.stat, "p") ? null : each.value.stat
  extended_statistic  = startswith(each.value.stat, "p") ? each.value.stat : null
  comparison_operator = "GreaterThanThreshold"
  threshold           = each.value.over
  period              = 300
  evaluation_periods  = 2
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alarms.arn]
}
