// One deployment per new secret, after checking the group registry. Never reissue a secret on a code release.
param vaultName string
param secretName string
param readers string[]
@secure()
param value string
resource vault 'Microsoft.KeyVault/vaults@2023-07-01' existing = { name: vaultName }
resource secret 'Microsoft.KeyVault/vaults/secrets@2023-07-01' = {
  parent: vault
  name: secretName
  properties: { value: value }
}
resource identities 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' existing = [
  for name in readers: { name: name }
]
resource access 'Microsoft.Authorization/roleAssignments@2022-04-01' = [
  for (name, i) in readers: {
    scope: secret
    name: guid(secret.id, name, 'read')
    properties: {
      principalId: identities[i].properties.principalId
      principalType: 'ServicePrincipal'
      roleDefinitionId: subscriptionResourceId(
        'Microsoft.Authorization/roleDefinitions',
        '4633458b-17de-408a-b874-0445c86b69e6'
      )
    }
  }
]
