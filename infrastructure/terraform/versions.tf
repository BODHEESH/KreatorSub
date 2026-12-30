terraform {
  required_version = ">= 1.9"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
  # State holds sensitive values. Create an encrypted, versioned bucket first, then pass it with
  #   terraform init -backend-config=environments/<name>.backend.hcl
  backend "s3" {}
}

provider "aws" {
  region = var.region
  default_tags { tags = { Project = "kreatorsub", Environment = var.environment, ManagedBy = "terraform" } }
}

# CloudFront certificates must live in us-east-1.
provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"
  default_tags { tags = { Project = "kreatorsub", Environment = var.environment, ManagedBy = "terraform" } }
}

locals { name = "kreatorsub-${var.environment}" }
