// First creation only. Updates to application images never reset the PostgreSQL administrator.
param names object
param owner string
@secure()
param administratorPassword string
param location string = resourceGroup().location
var tags = { 'better-apps-owner': owner }
resource network 'Microsoft.Network/virtualNetworks@2024-05-01' existing = { name: names.network }
resource zone 'Microsoft.Network/privateDnsZones@2020-06-01' = {
  name: names.dns
  location: 'global'
  tags: tags
}
resource link 'Microsoft.Network/privateDnsZones/virtualNetworkLinks@2020-06-01' = {
  parent: zone
  name: 'database'
  location: 'global'
  properties: {
    registrationEnabled: false
    virtualNetwork: { id: network.id }
  }
}
resource pg 'Microsoft.DBforPostgreSQL/flexibleServers@2024-08-01' = {
  name: names.postgres
  location: location
  tags: tags
  sku: { name: 'Standard_B1ms', tier: 'Burstable' }
  properties: {
    version: '17'
    administratorLogin: 'btap_migrations'
    administratorLoginPassword: administratorPassword
    storage: { storageSizeGB: 32 }
    backup: { backupRetentionDays: 14 }
    network: {
      publicNetworkAccess: 'Disabled'
      delegatedSubnetResourceId: '${network.id}/subnets/postgres'
      privateDnsZoneArmResourceId: zone.id
    }
  }
  dependsOn: [link]
}
resource db 'Microsoft.DBforPostgreSQL/flexibleServers/databases@2024-08-01' = {
  parent: pg
  name: names.database
  properties: { charset: 'UTF8', collation: 'en_US.utf8' }
}
