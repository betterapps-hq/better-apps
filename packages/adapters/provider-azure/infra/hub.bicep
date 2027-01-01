// Only register the callback once the Container App can answer the WebHook origin check.
param names object
resource app 'Microsoft.App/containerApps@2024-03-01' existing = { name: names.app }
resource pubsub 'Microsoft.SignalRService/webPubSub@2024-03-01' existing = { name: names.rooms }
resource hub 'Microsoft.SignalRService/webPubSub/hubs@2024-03-01' = {
  parent: pubsub
  name: 'presence'
  properties: {
    eventHandlers: [
      {
        urlTemplate: 'https://${app.properties.configuration.ingress.fqdn}/_better-apps/presence'
        systemEvents: ['connect', 'connected', 'disconnected']
        userEventPattern: '*'
      }
    ]
  }
}
