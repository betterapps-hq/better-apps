param names object
param owner string
var tags = { 'better-apps-owner': owner }
resource identity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' existing = { name: names.identity }
resource environment 'Microsoft.App/managedEnvironments@2024-03-01' existing = { name: names.environment }
var host = '${names.app}.${environment.properties.defaultDomain}'
resource profile 'Microsoft.Cdn/profiles@2024-09-01' = {
  name: names.frontDoor
  location: 'global'
  sku: { name: 'Standard_AzureFrontDoor' }
  tags: tags
  properties: { originResponseTimeoutSeconds: 60 }
}
resource endpoint 'Microsoft.Cdn/profiles/afdEndpoints@2024-09-01' = {
  parent: profile
  name: names.endpoint
  location: 'global'
  tags: tags
  properties: { enabledState: 'Enabled' }
}
resource group 'Microsoft.Cdn/profiles/originGroups@2024-09-01' = {
  parent: profile
  name: 'app'
  properties: {
    loadBalancingSettings: {
      sampleSize: 4
      successfulSamplesRequired: 3
      additionalLatencyInMilliseconds: 50
    }
    healthProbeSettings: {
      probePath: '/healthz'
      probeProtocol: 'Https'
      probeRequestType: 'HEAD'
      probeIntervalInSeconds: 60
    }
  }
}
resource origin 'Microsoft.Cdn/profiles/originGroups/origins@2024-09-01' = {
  parent: group
  name: 'app'
  properties: {
    hostName: host
    originHostHeader: host
    httpsPort: 443
    enabledState: 'Enabled'
    enforceCertificateNameCheck: true
    weight: 1000
    priority: 1
  }
}
resource route 'Microsoft.Cdn/profiles/afdEndpoints/routes@2024-09-01' = {
  parent: endpoint
  name: 'app'
  properties: {
    originGroup: { id: group.id }
    supportedProtocols: ['Http', 'Https']
    patternsToMatch: ['/*']
    forwardingProtocol: 'HttpsOnly'
    httpsRedirect: 'Enabled'
    linkToDefaultDomain: 'Enabled'
    enabledState: 'Enabled'
  }
  dependsOn: [origin]
}
resource manage 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: profile
  name: guid(profile.id, identity.id, 'manage-hostnames')
  properties: {
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId(
      'Microsoft.Authorization/roleDefinitions',
      'ec156ff8-a8d1-4d15-830c-5b80698ca432'
    )
  }
}
output target string = endpoint.properties.hostName
output originGroupId string = group.id
