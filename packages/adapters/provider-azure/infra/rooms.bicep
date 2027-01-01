param names object
param owner string
param location string = resourceGroup().location
var tags = { 'better-apps-owner': owner }
resource pubsub 'Microsoft.SignalRService/webPubSub@2024-03-01' = {
  name: names.rooms
  tags: tags
  location: location
  sku: { name: 'Standard_S1', capacity: 1 }
  properties: { tls: { clientCertEnabled: false } }
}
resource cache 'Microsoft.Cache/redisEnterprise@2025-04-01' = {
  name: names.cache
  location: location
  tags: tags
  sku: { name: 'Balanced_B1' }
  properties: { minimumTlsVersion: '1.2', highAvailability: 'Enabled' }
}
resource db 'Microsoft.Cache/redisEnterprise/databases@2025-04-01' = {
  parent: cache
  name: 'default'
  properties: {
    clientProtocol: 'Encrypted'
    port: 10000
    clusteringPolicy: 'EnterpriseCluster'
    evictionPolicy: 'NoEviction'
    accessKeysAuthentication: 'Enabled'
  }
}
