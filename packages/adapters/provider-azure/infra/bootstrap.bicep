// First deployment to a verified vacant resource group only. Use migrate and release for subsequent images.
targetScope = 'subscription'
param names object
param owner string
param location string
@secure()
param credentials object

resource group 'Microsoft.Resources/resourceGroups@2024-03-01' = {
  name: names.group
  location: location
  tags: {
    'better-apps-owner': owner
    'better-apps-database-mode': hasDb ? 'managed' : 'external'
  }
}

module foundation 'foundation.bicep' = {
  name: 'foundation'
  scope: group
  params: { names: names, owner: owner, location: location }
}
var hasDb = contains(names, 'postgres')
var hasKey = contains(names, 'webhookKey')
module db 'database.bicep' = if (hasDb) {
  scope: group
  name: 'database'
  params: { names: names, owner: owner, location: location, administratorPassword: credentials.adminPassword }
  dependsOn: [foundation]
}

module admin 'secret.bicep' = if (hasDb) {
  scope: group
  name: 'migration-secret'
  params: {
    vaultName: names.vault
    secretName: names.adminPassword
    readers: [names.migrator]
    value: credentials.adminPassword
  }
  dependsOn: [foundation]
}
module runtime 'secret.bicep' = if (hasDb) {
  scope: group
  name: 'runtime-secret'
  params: {
    vaultName: names.vault
    secretName: names.password
    readers: [names.migrator, names.identity]
    value: credentials.password
  }
  dependsOn: [foundation]
}
module authentication 'secret.bicep' = if (contains(names, 'authKey')) {
  scope: group
  name: 'authentication-secret'
  params: {
    vaultName: names.vault
    secretName: names.authKey
    readers: [names.identity]
    value: credentials.authKey
  }
  dependsOn: [foundation]
}
module webhooks 'secret.bicep' = if (hasKey) {
  scope: group
  name: 'webhook-secret'
  params: {
    vaultName: names.vault
    secretName: names.webhookKey
    readers: [names.identity]
    value: credentials.webhookKey
  }
  dependsOn: [foundation]
}
module storage 'storage.bicep' = if (contains(names, 'storage')) {
  scope: group
  name: 'storage'
  params: { names: names, owner: owner, location: location }
  dependsOn: [foundation]
}
module rooms 'rooms.bicep' = if (contains(names, 'rooms')) {
  scope: group
  name: 'rooms'
  params: { names: names, owner: owner, location: location }
}
module edge 'edge.bicep' = if (contains(names, 'frontDoor')) {
  scope: group
  name: 'edge'
  params: { names: names, owner: owner }
  dependsOn: [foundation]
}
output loginServer string = foundation.outputs.loginServer
output appHost string = '${names.app}.${foundation.outputs.domain}'
