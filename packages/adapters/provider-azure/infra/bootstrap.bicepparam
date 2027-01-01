using './bootstrap.bicep'

param names = json(readEnvironmentVariable('BTAP_PLAN_NAMES'))
param owner = readEnvironmentVariable('BTAP_PLAN_OWNER')
param location = readEnvironmentVariable('BTAP_PLAN_REGION')
param credentials = json(readEnvironmentVariable('BTAP_NEW_CREDENTIALS'))
