param names object
param collaboration bool = false
param roomScale object = { minReplicas: 1, maxReplicas: 10 }
param external object = {}
param owner string
param environment string
param location string = resourceGroup().location
@minLength(64)
@maxLength(64)
param digest string
@allowed(['serve', 'schedule'])
param stage string
var tags = { 'better-apps-owner': owner }
var hasDb = contains(names, 'postgres')
var hasRooms = contains(names, 'rooms')
var hasEdge = contains(names, 'frontDoor')
var bindings = union(names, external)
resource identity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' existing = { name: names.identity }
resource registry 'Microsoft.ContainerRegistry/registries@2023-07-01' existing = { name: names.registry }
resource pool 'Microsoft.App/managedEnvironments@2024-03-01' existing = { name: names.environment }
resource vault 'Microsoft.KeyVault/vaults@2023-07-01' existing = if (contains(names, 'vault')) { name: names.vault }
resource pg 'Microsoft.DBforPostgreSQL/flexibleServers@2024-08-01' existing = if (hasDb) { name: names.postgres }
resource endpoint 'Microsoft.Cdn/profiles/afdEndpoints@2024-09-01' existing = if (hasEdge) {
  name: '${names.frontDoor}/${names.endpoint}'
}
resource pubsub 'Microsoft.SignalRService/webPubSub@2024-03-01' existing = if (hasRooms) { name: names.rooms }
resource redis 'Microsoft.Cache/redisEnterprise@2025-04-01' existing = if (hasRooms) { name: names.cache }
resource data 'Microsoft.Cache/redisEnterprise/databases@2025-04-01' existing = if (hasRooms) {
  parent: redis
  name: 'default'
}

var workloadIdentity = { type: 'UserAssigned', userAssignedIdentities: { '${identity.id}': {} } }
var image = '${registry.properties.loginServer}/better-apps@sha256:${digest}'
var registries = [{ server: registry.properties.loginServer, identity: identity.id }]
var origin = 'https://${names.app}.${pool.properties.defaultDomain}'
// A single page load can exceed the platform's default HTTP threshold.
var collaborationScale = union(roomScale, {
  rules: roomScale.?rules ?? [
    { name: 'requests', http: { metadata: { concurrentRequests: '100' } } }
  ]
})
var env = concat(
  [
    { name: 'BETTER_APPS_ENV', value: environment }
    { name: 'BETTER_APPS_ORIGIN', value: origin }
    { name: 'AZURE_CLIENT_ID', value: identity.properties.clientId }
  ],
  collaboration ? [{ name: 'BETTER_APPS_ROOM_RELEASE', value: digest }] : [],
  hasDb
    ? [
        { name: 'BETTER_APPS_PG_HOST', value: pg!.properties.fullyQualifiedDomainName }
        { name: 'BETTER_APPS_PG_USER', value: 'btap_runtime' }
        { name: 'BETTER_APPS_PG_PASSWORD', secretRef: names.password }
      ]
    : [],
  contains(names, 'authKey')
    ? [
        { name: 'BETTER_AUTH_URL', value: origin }
        { name: 'BETTER_AUTH_SECRET', secretRef: names.authKey }
      ]
    : [],
  contains(bindings, 'storage')
    ? [
        { name: 'BETTER_APPS_STORAGE_ACCOUNT', value: bindings.storage }
        { name: 'BETTER_APPS_STORAGE_CONTAINER', value: bindings.container }
      ]
    : [],
  contains(names, 'webhookKey')
    ? [
        { name: 'BETTER_APPS_WEBHOOK_KEY', secretRef: names.webhookKey }
      ]
    : [],
  hasRooms
    ? [
        { name: 'BETTER_APPS_PUBSUB_HOST', value: pubsub!.properties.hostName }
        { name: 'BETTER_APPS_REDIS_HOST', value: redis!.properties.hostName }
        { name: 'BETTER_APPS_PUBSUB_KEY', secretRef: 'pubsub-key' }
        { name: 'BETTER_APPS_REDIS_KEY', secretRef: 'redis-key' }
      ]
    : [],
  hasEdge
    ? [
        { name: 'AZURE_SUBSCRIPTION_ID', value: subscription().subscriptionId }
        { name: 'BETTER_APPS_RESOURCE_GROUP', value: resourceGroup().name }
        { name: 'BETTER_APPS_FRONT_DOOR', value: names.frontDoor }
        { name: 'BETTER_APPS_ENDPOINT', value: names.endpoint }
        { name: 'BETTER_APPS_TARGET', value: endpoint!.properties.hostName }
        {
          name: 'BETTER_APPS_ORIGIN_GROUP'
          value: resourceId('Microsoft.Cdn/profiles/originGroups', names.frontDoor, 'app')
        }
      ]
    : []
)
var secrets = concat(
  contains(names, 'authKey')
    ? [
        {
          name: names.authKey
          identity: identity.id
          keyVaultUrl: '${vault!.properties.vaultUri}secrets/${names.authKey}'
        }
      ]
    : [],
  hasDb
    ? [
        {
          name: names.password
          identity: identity.id
          keyVaultUrl: '${vault!.properties.vaultUri}secrets/${names.password}'
        }
      ]
    : [],
  contains(names, 'webhookKey')
    ? [
        {
          name: names.webhookKey
          identity: identity.id
          keyVaultUrl: '${vault!.properties.vaultUri}secrets/${names.webhookKey}'
        }
      ]
    : [],
  hasRooms
    ? [
        { name: 'pubsub-key', value: pubsub!.listKeys().primaryKey }
        { name: 'redis-key', value: data!.listKeys().primaryKey }
      ]
    : []
)
var resources = { cpu: json('0.5'), memory: '1Gi' }
resource app 'Microsoft.App/containerApps@2025-07-01' = if (stage == 'serve') {
  name: names.app
  tags: tags
  location: location
  identity: workloadIdentity
  properties: {
    managedEnvironmentId: pool.id
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: { external: true, targetPort: 8080, allowInsecure: false, transport: 'auto' }
      registries: registries
      secrets: secrets
    }
    template: {
      scale: collaboration ? collaborationScale : { minReplicas: 1, maxReplicas: 3 }
      containers: [
        {
          name: 'app'
          image: image
          args: ['serve']
          resources: resources
          env: env
          probes: [
            { type: 'Startup', httpGet: { path: '/healthz', port: 8080 }, failureThreshold: 30, periodSeconds: 5 }
            { type: 'Readiness', httpGet: { path: '/healthz', port: 8080 }, failureThreshold: 3, periodSeconds: 10 }
            { type: 'Liveness', httpGet: { path: '/healthz', port: 8080 }, failureThreshold: 3, periodSeconds: 30 }
          ]
        }
      ]
    }
  }
}
var jobs = contains(names, 'sweep') ? ['events', 'sweep'] : ['events']
resource scheduled 'Microsoft.App/jobs@2024-03-01' = [
  for job in jobs: if (stage == 'schedule') {
    name: names[job]
    tags: tags
    location: location
    identity: workloadIdentity
    properties: {
      environmentId: pool.id
      configuration: {
        triggerType: 'Schedule'
        replicaTimeout: 300
        replicaRetryLimit: 1
        scheduleTriggerConfig: {
          parallelism: 1
          replicaCompletionCount: 1
          cronExpression: job == 'events' ? '* * * * *' : '*/15 * * * *'
        }
        registries: registries
        secrets: secrets
      }
      template: {
        containers: [{ name: job, image: image, args: [job], env: env, resources: resources }]
      }
    }
  }
]
