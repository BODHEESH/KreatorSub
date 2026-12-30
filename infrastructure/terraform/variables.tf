variable "environment" {
  type = string
  validation {
    condition     = contains(["staging", "production"], var.environment)
    error_message = "Use staging or production."
  }
}
variable "region" {
  type    = string
  default = "ap-south-1"
}
variable "domain" {
  type        = string
  description = "Web address, for example app.example.com. Media is served from a sibling host."
}
variable "media_domain" {
  type        = string
  description = "For example media.example.com. Must share its parent domain with var.domain so playback cookies work."
}
variable "app_certificate_arn" {
  type        = string
  description = "ACM certificate for var.domain in var.region. Create and validate it first."
}
variable "media_certificate_arn" {
  type        = string
  description = "ACM certificate for var.media_domain in us-east-1."
}
variable "cloudfront_public_key" {
  type        = string
  description = "PEM public key. The private half goes into Secrets Manager by hand and never into Terraform."
}
variable "image_tag" {
  type        = string
  description = "Immutable image tag to run, normally the git commit."
}
variable "alarm_email" {
  type = string
}
variable "db_instance_class" {
  type    = string
  default = "db.t4g.small"
}
variable "redis_node_type" {
  type    = string
  default = "cache.t4g.micro"
}
variable "desired_count" {
  type    = object({ api = number, web = number, worker = number })
  default = { api = 2, web = 2, worker = 1 }
}
