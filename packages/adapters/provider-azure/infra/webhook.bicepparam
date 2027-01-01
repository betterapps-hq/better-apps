using './secret.bicep'

var names = json(readEnvironmentVariable('BTAP_PLAN_NAMES'))
param vaultName = names.vault
param secretName = names.webhookKey
param readers = [names.identity]
param value = json(readEnvironmentVariable('BTAP_NEW_CREDENTIALS')).webhookKey
