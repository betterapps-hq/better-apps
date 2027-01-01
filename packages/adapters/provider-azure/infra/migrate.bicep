// Create or update the private manual job. Its successful execution gates the release.
param names object
param environment string
param owner string
param location string = resourceGroup().location
@minLength(64)
@maxLength(64)
param digest string
resource migrator 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' existing = { name: names.migrator }
resource registry 'Microsoft.ContainerRegistry/registries@2023-07-01' existing = { name: names.registry }
resource pool 'Microsoft.App/managedEnvironments@2024-03-01' existing = { name: names.environment }
resource vault 'Microsoft.KeyVault/vaults@2023-07-01' existing = { name: names.vault }
resource pg 'Microsoft.DBforPostgreSQL/flexibleServers@2024-08-01' existing = { name: names.postgres }
resource job 'Microsoft.App/jobs@2024-03-01' = {
  name: names.migrate
  tags: { 'better-apps-owner': owner }
  location: location
  identity: { type: 'UserAssigned', userAssignedIdentities: { '${migrator.id}': {} } }
  properties: {
    environmentId: pool.id
    configuration: {
      triggerType: 'Manual'
      replicaTimeout: 1200
      replicaRetryLimit: 0
      manualTriggerConfig: { parallelism: 1, replicaCompletionCount: 1 }
      registries: [{ server: registry.properties.loginServer, identity: migrator.id }]
      secrets: [
        for key in [names.adminPassword, names.password]: {
          name: key
          identity: migrator.id
          keyVaultUrl: '${vault.properties.vaultUri}secrets/${key}'
        }
      ]
    }
    template: {
      containers: [
        {
          name: 'migrate'
          image: '${registry.properties.loginServer}/better-apps@sha256:${digest}'
          args: ['migrate']
          resources: { cpu: json('0.5'), memory: '1Gi' }
          env: [
            { name: 'BETTER_APPS_ENV', value: environment }
            { name: 'BETTER_APPS_PG_HOST', value: pg.properties.fullyQualifiedDomainName }
            { name: 'BETTER_APPS_PG_USER', value: 'btap_migrations' }
            { name: 'BETTER_APPS_PG_PASSWORD', secretRef: names.adminPassword }
            { name: 'BETTER_APPS_RUNTIME_PASSWORD', secretRef: names.password }
          ]
        }
      ]
    }
  }
}
