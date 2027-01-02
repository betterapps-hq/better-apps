import type { DeploymentPlan } from "better-apps"
import { names } from "./inspect.js"
import { defaultRetentionDays } from "./plan.js"

export const ref = (Ref: string) => ({ Ref })
export const attr = (name: string, key: string) => ({ "Fn::GetAtt": [name, key] })
export const sub = (value: string) => ({ "Fn::Sub": value })
export function template() {
  const Resources: Record<string, { Type: string; Properties: Record<string, unknown>; [key: string]: unknown }> = {}
  const Outputs: Record<string, { Value: unknown }> = {}
  function add(id: string, kind: string, Properties: Record<string, unknown>, options: Record<string, unknown> = {}) {
    Resources[id] = { Type: "AWS::" + kind, Properties, ...options }
    return ref(id)
  }
  function out(id: string, Value: unknown) {
    Outputs[id] = { Value }
  }
  return { add, out, body: { AWSTemplateFormatVersion: "2010-09-09", Resources, Outputs } }
}

export function role(name: string, service: string, policies: object[], execution = false) {
  return {
    RoleName: name,
    AssumeRolePolicyDocument: {
      Version: "2012-10-17",
      Statement: [{ Effect: "Allow", Principal: { Service: service }, Action: "sts:AssumeRole" }]
    },
    ...(execution
      ? { ManagedPolicyArns: ["arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"] }
      : {}),
    ...(policies.length
      ? { Policies: [{ PolicyName: "BoundResources", PolicyDocument: { Version: "2012-10-17", Statement: policies } }] }
      : {})
  }
}
export const allow = (Action: string[], Resource: unknown) => ({ Effect: "Allow", Action, Resource })
const retain = { DeletionPolicy: "RetainExceptOnCreate", UpdateReplacePolicy: "Retain" }
const password = (id: string) => sub("{{resolve:secretsmanager:${" + id + "}:SecretString}}")

/** Only the service stack depends on the application image. Keep durable resources in the foundation. */
export function foundation(plan: DeploymentPlan, originPrefix: string, backupRetentionDays = defaultRetentionDays) {
  const { add, out, body } = template()
  const n = names(plan)
  const needs = plan.requirements
  const tag = (Value: string) => [{ Key: "Name", Value }]
  const vpc = add("Vpc", "EC2::VPC", {
    CidrBlock: "10.40.0.0/16",
    EnableDnsSupport: true,
    EnableDnsHostnames: true,
    Tags: tag(n.network!)
  })
  const gateway = add("Gateway", "EC2::InternetGateway", {})
  add("Attachment", "EC2::VPCGatewayAttachment", { VpcId: vpc, InternetGatewayId: gateway })
  const routes = add("Routes", "EC2::RouteTable", { VpcId: vpc })
  add(
    "Internet",
    "EC2::Route",
    { RouteTableId: routes, DestinationCidrBlock: "0.0.0.0/0", GatewayId: gateway },
    { DependsOn: "Attachment" }
  )
  // Tasks need outbound HTTPS for ECR, secrets and webhook delivery. Only the internal ALB can reach their app port.
  for (const i of [0, 1]) {
    const zone = { "Fn::Select": [i, { "Fn::GetAZs": "" }] }
    const subnet = add("TaskSubnet" + i, "EC2::Subnet", {
      VpcId: vpc,
      AvailabilityZone: zone,
      CidrBlock: `10.40.${i}.0/24`
    })
    add("Private" + i, "EC2::Subnet", { VpcId: vpc, AvailabilityZone: zone, CidrBlock: `10.40.${i + 10}.0/24` })
    add("Associate" + i, "EC2::SubnetRouteTableAssociation", { SubnetId: subnet, RouteTableId: routes })
    out("TaskSubnet" + i, subnet)
  }
  const isolated = [ref("Private0"), ref("Private1")]
  function security(id: string, port: number, source?: string) {
    return add(id, "EC2::SecurityGroup", {
      GroupDescription: id,
      VpcId: vpc,
      SecurityGroupIngress: [
        {
          IpProtocol: "tcp",
          FromPort: port,
          ToPort: port,
          ...(source ? { SourceSecurityGroupId: ref(source) } : { SourcePrefixListId: originPrefix })
        }
      ]
    })
  }
  const ingress = security("LoadBalancerGroup", 80)
  out("TaskGroup", security("TaskGroup", 8080, "LoadBalancerGroup"))
  if (plan.features.includes("collaboration")) {
    add("CollaborationPeers", "EC2::SecurityGroupIngress", {
      GroupId: ref("TaskGroup"),
      SourceSecurityGroupId: ref("TaskGroup"),
      IpProtocol: "tcp",
      FromPort: 8092,
      ToPort: 8092
    })
  }
  const alb = add("LoadBalancer", "ElasticLoadBalancingV2::LoadBalancer", {
    Name: n.origin,
    Scheme: "internal",
    Type: "application",
    SecurityGroups: [ingress],
    Subnets: isolated
  })
  const target = add("Target", "ElasticLoadBalancingV2::TargetGroup", {
    VpcId: vpc,
    Protocol: "HTTP",
    Port: 8080,
    TargetType: "ip",
    HealthCheckPath: "/healthz",
    HealthCheckIntervalSeconds: 15,
    TargetGroupAttributes: [{ Key: "deregistration_delay.timeout_seconds", Value: "30" }]
  })
  out("Target", target)
  add("Listener", "ElasticLoadBalancingV2::Listener", {
    LoadBalancerArn: alb,
    Protocol: "HTTP",
    Port: 80,
    DefaultActions: [{ Type: "forward", TargetGroupArn: target }]
  })
  add(
    "Origin",
    "CloudFront::VpcOrigin",
    {
      VpcOriginEndpointConfig: {
        Name: n.origin,
        Arn: alb,
        HTTPPort: 80,
        HTTPSPort: 443,
        OriginProtocolPolicy: "http-only",
        OriginSSLProtocols: ["TLSv1.2"]
      }
    },
    { DependsOn: ["Listener", "Attachment"] }
  )
  const distribution = {
    Enabled: true,
    Origins: [
      { Id: "app", DomainName: attr("LoadBalancer", "DNSName"), VpcOriginConfig: { VpcOriginId: attr("Origin", "Id") } }
    ],
    DefaultCacheBehavior: {
      TargetOriginId: "app",
      ViewerProtocolPolicy: "redirect-to-https",
      AllowedMethods: ["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"],
      CachedMethods: ["GET", "HEAD"],
      Compress: true,
      CachePolicyId: "4135ea2d-6df8-44a3-9df3-4b5a84be39ad",
      OriginRequestPolicyId: "216adef6-5c7f-47e4-b989-5492eafa07d3"
    }
  }
  add("Edge", "CloudFront::Distribution", {
    DistributionConfig: {
      ...distribution,
      Comment: n.edge,
      ...(n.wildcardCertificate
        ? {
            Aliases: [n.wildcard],
            ViewerCertificate: {
              AcmCertificateArn: n.wildcardCertificate,
              SslSupportMethod: "sni-only",
              MinimumProtocolVersion: "TLSv1.2_2021"
            }
          }
        : {})
    }
  })
  out("Host", attr("Edge", "DomainName"))
  const policies: object[] = []
  if (needs.hostnames) {
    add("Tenants", "CloudFront::Distribution", {
      DistributionConfig: {
        ...distribution,
        Comment: n.hostnames,
        ConnectionMode: "tenant-only",
        TenantConfig: {},
        // Use the default certificate until tenants validate their own hostnames.
        ViewerCertificate: {
          CloudFrontDefaultCertificate: true,
          SslSupportMethod: "sni-only",
          MinimumProtocolVersion: "TLSv1.2_2021"
        }
      }
    })
    add("RoutesGroup", "CloudFront::ConnectionGroup", { Name: n.hostnames, Enabled: true })
    out("Tenants", ref("Tenants"))
    out("RoutesGroup", attr("RoutesGroup", "Id"))
    out("RoutingEndpoint", attr("RoutesGroup", "RoutingEndpoint"))
    const tenants = sub("arn:aws:cloudfront::${AWS::AccountId}:distribution-tenant/*")
    const ownerTag = { "aws:RequestTag/BetterAppsDistribution": ref("Tenants") }
    policies.push(
      { ...allow(["cloudfront:CreateDistributionTenant"], "*"), Condition: { StringEquals: ownerTag } },
      { ...allow(["cloudfront:TagResource"], tenants), Condition: { StringEquals: ownerTag } },
      allow(
        [
          "cloudfront:GetDistributionTenant",
          "cloudfront:GetDistributionTenantByDomain",
          "cloudfront:GetManagedCertificateDetails"
        ],
        tenants
      ),
      {
        ...allow(["cloudfront:UpdateDistributionTenant", "cloudfront:DeleteDistributionTenant"], tenants),
        Condition: { StringEquals: { "aws:ResourceTag/BetterAppsDistribution": ref("Tenants") } }
      },
      allow(["cloudfront:GetVpcOrigin"], attr("Origin", "Arn"))
    )
    policies.push(allow(["acm:DescribeCertificate"], sub("arn:aws:acm:us-east-1:${AWS::AccountId}:certificate/*")))
  }
  add(
    "Repository",
    "ECR::Repository",
    { RepositoryName: n.registry, ImageTagMutability: "IMMUTABLE", ImageScanningConfiguration: { ScanOnPush: true } },
    retain
  )
  out("Repository", attr("Repository", "RepositoryUri"))
  out("Logs", add("Logs", "Logs::LogGroup", { LogGroupName: n.logs, RetentionInDays: 30 }))
  add("Cluster", "ECS::Cluster", { ClusterName: n.cluster })
  out("Cluster", attr("Cluster", "Arn"))
  const secrets: object[] = []
  function secret(id: string, name: string, runtime = true) {
    const value = add(
      id,
      "SecretsManager::Secret",
      { Name: name, GenerateSecretString: { PasswordLength: 48, ExcludePunctuation: true } },
      retain
    )
    out(id, value)
    if (runtime) {
      secrets.push(value)
    }
    return value
  }
  function execution(id: string, name: string, credentials: object[]) {
    add(
      id,
      "IAM::Role",
      role(
        name,
        "ecs-tasks.amazonaws.com",
        credentials.length ? [allow(["secretsmanager:GetSecretValue"], credentials)] : [],
        true
      )
    )
    out(id, attr(id, "Arn"))
  }
  if (plan.database.mode === "managed") {
    const admin = secret("AdminPassword", n.adminPassword!, false)
    const user = secret("Password", n.password!)
    execution("Migrator", n.migrator!, [admin, user])
    const group = add("DatabaseSubnets", "RDS::DBSubnetGroup", {
      DBSubnetGroupDescription: "App data",
      SubnetIds: isolated
    })
    const sg = security("DatabaseGroup", 5432, "TaskGroup")
    add(
      "Postgres",
      "RDS::DBInstance",
      {
        DBInstanceIdentifier: n.postgres,
        DBName: n.database,
        Engine: "postgres",
        DBInstanceClass: "db.t4g.micro",
        AllocatedStorage: "20",
        StorageType: "gp3",
        DBSubnetGroupName: group,
        VPCSecurityGroups: [sg],
        PubliclyAccessible: false,
        BackupRetentionPeriod: backupRetentionDays,
        StorageEncrypted: true,
        MasterUsername: "btap_admin",
        MasterUserPassword: password("AdminPassword"),
        CopyTagsToSnapshot: true
      },
      { DeletionPolicy: "Snapshot", UpdateReplacePolicy: "Snapshot" }
    )
    out("DatabaseHost", attr("Postgres", "Endpoint.Address"))
    out("DatabaseId", attr("Postgres", "DbiResourceId"))
  }
  if (n.authKey) {
    secret("AuthKey", n.authKey)
  }
  if (n.webhookKey) {
    secret("WebhookKey", n.webhookKey)
  }
  if (needs.storage) {
    if (plan.resources.find((r) => r.key === "storage")?.mode === "managed") {
      add(
        "Files",
        "S3::Bucket",
        {
          BucketName: n.storage,
          PublicAccessBlockConfiguration: {
            BlockPublicAcls: true,
            BlockPublicPolicy: true,
            IgnorePublicAcls: true,
            RestrictPublicBuckets: true
          },
          OwnershipControls: { Rules: [{ ObjectOwnership: "BucketOwnerEnforced" }] }
        },
        retain
      )
    }
    const bucket = "arn:aws:s3:::" + n.storage
    policies.push(
      allow(["s3:GetObject", "s3:PutObject", "s3:DeleteObject"], bucket + "/*"),
      allow(["s3:ListBucket"], bucket)
    )
  }
  if (needs.rooms) {
    const auth = [{ AuthType: "AWS_IAM" }]
    add("EventsApi", "AppSync::Api", {
      Name: n.rooms,
      EventConfig: {
        AuthProviders: auth,
        ConnectionAuthModes: auth,
        DefaultPublishAuthModes: auth,
        DefaultSubscribeAuthModes: auth
      }
    })
    add("PresenceChannels", "AppSync::ChannelNamespace", { ApiId: attr("EventsApi", "ApiId"), Name: "presence" })
    out("EventsHost", attr("EventsApi", "Dns.Http"))
    out("RealtimeHost", attr("EventsApi", "Dns.Realtime"))
    policies.push(
      allow(["appsync:EventConnect"], attr("EventsApi", "ApiArn")),
      allow(["appsync:EventPublish", "appsync:EventSubscribe"], sub("${EventsApi.ApiArn}/channelNamespace/presence"))
    )
    const sg = security("CacheGroup", 6379, "TaskGroup")
    secret("CacheKey", n.cacheKey!)
    const user = add("CacheUser", "ElastiCache::User", {
      UserId: n.cache,
      UserName: n.cache,
      Engine: "valkey",
      AccessString: "on ~presence:* +@connection +get +set +del +eval +cluster",
      AuthenticationMode: { Type: "password", Passwords: [password("CacheKey")] }
    })
    const group = add("CacheUsers", "ElastiCache::UserGroup", {
      Engine: "valkey",
      UserGroupId: n.cache,
      UserIds: [user]
    })
    add("Cache", "ElastiCache::ServerlessCache", {
      ServerlessCacheName: n.cache,
      Engine: "valkey",
      SecurityGroupIds: [sg],
      SubnetIds: isolated,
      UserGroupId: group
    })
    out("CacheHost", attr("Cache", "Endpoint.Address"))
  }
  execution("Execution", n.execution!, secrets)
  add("Identity", "IAM::Role", role(n.identity!, "ecs-tasks.amazonaws.com", policies))
  out("Identity", attr("Identity", "Arn"))
  return body
}
