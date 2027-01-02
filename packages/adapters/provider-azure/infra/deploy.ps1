# Keep credentials in secure Bicep parameters and scope every change to the live plan.
[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$ReviewedPlan,
  [Parameter(Mandatory)][string]$Config,
  [Parameter(Mandatory)][string]$Cli,
  [Parameter(Mandatory)][string]$Context,
  [Parameter(Mandatory)][string]$Steps
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$infra = $PSScriptRoot
$reviewed = Get-Content -Raw -LiteralPath $ReviewedPlan | ConvertFrom-Json -AsHashtable
$subscription = $reviewed.account
if (!$subscription -or $subscription -ne $env:AZURE_SUBSCRIPTION_ID) {
  throw 'Select the subscription in the reviewed live plan.'
}

function Assert-Plan {
  $json = & node $Cli deploy --plan --live --json --config $Config --env $reviewed.environment
  if ($LASTEXITCODE) { throw 'The live ownership check failed. Review a new live plan.' }
  $current = $json | ConvertFrom-Json -AsHashtable
  if (($current | ConvertTo-Json -Compress -Depth 20) -cne ($reviewed | ConvertTo-Json -Compress -Depth 20)) {
    throw 'The live plan changed. Review it before continuing.'
  }
}
function Invoke-AzureStep([string[]]$Arguments) {
  try {
    if ($Arguments[0] -eq 'deployment' -and $Stage -in @('bootstrap','webhook','auth')) {
      $env:BTAP_NEW_CREDENTIALS = $secrets | ConvertTo-Json -Compress
    }
    $result = & az @Arguments --subscription $subscription --only-show-errors --output json
  } finally {
    $env:BTAP_NEW_CREDENTIALS = $null
  }
  if ($LASTEXITCODE) { throw "Azure failed during $Stage. Inspect the deployment before retrying." }
  if ($result) { return ($result | ConvertFrom-Json -AsHashtable) }
}
function New-SecretValue {
  return 'Aa1-' + [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
}

$names = @{}
$external = @{}
$workloads = @('app','migrate','events','sweep')
foreach ($resource in $reviewed.resources) {
  if ($resource.mode -eq 'external') { $external[$resource.key] = $resource.name }
  else { $names[$resource.key] = $resource.name }
}
$group = $names.group
$owner = "$($reviewed.project)/$($reviewed.environment)"
$scope = "/subscriptions/$subscription/resourceGroups/$group"
$providers = "$scope/providers"

function Publish-Image {
  Assert-Plan
  $registry = Invoke-AzureStep @('acr','show','--resource-group',$group,'--name',$names.registry)
  $server = $registry.loginServer
  if ($server -notmatch '^[a-z0-9-]+\.azurecr\.io$') { throw 'Check the registry login server.' }
  $image = "better-apps:$([Guid]::NewGuid().ToString('N'))"
  $tag = "$server/$image"
  & docker build --platform linux/amd64 --provenance=false --tag $tag $Context | Out-Host
  if ($LASTEXITCODE) { throw 'Docker could not build the application image.' }
  $login = Invoke-AzureStep @('acr','login','--name',$names.registry,'--expose-token')
  if (!$login.accessToken -or $login.loginServer -ne $server) { throw 'Check access to the registry.' }
  $docker = Join-Path (Split-Path $Context) 'docker'
  $null = New-Item -ItemType Directory -Path $docker
  try {
    $login.accessToken | & docker --config $docker login $server --username 00000000-0000-0000-0000-000000000000 --password-stdin | Out-Host
    if ($LASTEXITCODE) { throw 'Docker could not authenticate to the registry.' }
    $result = & docker --config $docker push $tag
    if ($LASTEXITCODE) { throw 'Docker could not push the image.' }
  } finally {
    & docker --config $docker logout $server | Out-Null
  }
  $manifest = Invoke-AzureStep @('acr','repository','show','--name',$names.registry,'--image',$image)
  if ($manifest.digest -notmatch '^sha256:[a-f0-9]{64}$' -or !($result | Select-String -SimpleMatch $manifest.digest)) {
    throw 'The registry digest did not match the pushed image.'
  }
  Write-Host "Published $server/better-apps@$($manifest.digest)"
  return $manifest.digest.Substring(7)
}

function Invoke-ReviewedDeployment([string[]]$TemplateArgs,[string[]]$AllowedIds) {
  $common = $target + @('--name',$name) + $TemplateArgs
  $diff = Invoke-AzureStep (@('deployment',$kind,'what-if','--no-pretty-print') + $common)
  if (!$diff -or !$diff.ContainsKey('changes') -or $null -eq $diff.changes) { throw 'Azure did not return a complete preview.' }
  foreach ($change in $diff.changes) {
    $id = $change.resourceId
    $action = $change.changeType
    if ($action -in @('Ignore','NoChange')) { continue }
    Write-Host "$action $id"
    if ($kind -eq 'sub' -and $action -eq 'Create' -and ($id -eq $scope -or $id.StartsWith("$scope/",[StringComparison]::OrdinalIgnoreCase))) { continue }
    if ($kind -eq 'group') {
      if ($Stage -in @('serve','migrate','schedule','hub')) {
        if ($id -in $AllowedIds -and $action -in @('Create','Modify')) { continue }
      } elseif ($action -eq 'Create' -and ($AllowedIds | Where-Object { $id -eq $_ -or $id.StartsWith("$_/",[StringComparison]::OrdinalIgnoreCase) })) { continue }
    }
    throw 'Unexpected Azure changes. Stop and review the native preview.'
  }
  Assert-Plan
  Write-Host "Applying $name in $group"
  $deployment = Invoke-AzureStep (@('deployment',$kind,'create') + $common)
  if ($deployment.properties.provisioningState -ne 'Succeeded') { throw "Check Azure deployment $name before retrying." }
  Write-Host "Completed $name"
}
function Invoke-GroupTemplate([string]$File,[hashtable]$Values,[string[]]$AllowedIds) {
  $path = [IO.Path]::GetTempFileName()
  try {
    $arguments = @{}
    foreach ($key in $Values.Keys) { $arguments[$key] = @{ value = $Values[$key] } }
    $arguments | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $path -Encoding utf8NoBOM
    Invoke-ReviewedDeployment @('--template-file',(Join-Path $infra "$File.bicep"),'--parameters',"@$path") $AllowedIds
  } finally { Remove-Item -LiteralPath $path }
}

function Invoke-SecretTemplate {
  try {
    $env:BTAP_PLAN_NAMES = $names | ConvertTo-Json -Compress
    $env:BTAP_PLAN_OWNER = $owner
    $env:BTAP_PLAN_REGION = $reviewed.region
    $secrets = @{}
    if ($Stage -eq 'bootstrap' -and $names.ContainsKey('password')) {
      $secrets.password = New-SecretValue
      $secrets.adminPassword = New-SecretValue
    }
    if ($names.ContainsKey('authKey') -and $Stage -ne 'webhook') { $secrets.authKey = New-SecretValue }
    if ($names.ContainsKey('webhookKey') -and $Stage -ne 'auth') { $secrets.webhookKey = New-SecretValue }
    Invoke-ReviewedDeployment @('--parameters',(Join-Path $infra "$Stage.bicepparam")) $allowed
  } finally {
    $env:BTAP_NEW_CREDENTIALS = $null
    $env:BTAP_PLAN_NAMES = $null
    $env:BTAP_PLAN_OWNER = $null
    $env:BTAP_PLAN_REGION = $null
  }
}

function Start-Migration {
  $job = @('--resource-group',$group,'--name',$names.migrate)
  $target = Invoke-AzureStep (@('containerapp','job','show') + $job)
  if (!$target.properties.template.containers[0].image.EndsWith("@sha256:$Digest")) {
    throw 'The migration job changed. Review the release before starting it.'
  }
  $execution = Invoke-AzureStep (@('containerapp','job','start') + $job)
  Write-Host "Waiting for migration $($execution.name)"
  $until = [DateTime]::UtcNow.AddMinutes(22)
  do {
    Start-Sleep -Seconds 5
    $status = Invoke-AzureStep (@('containerapp','job','execution','show','--job-execution-name',$execution.name) + $job)
    if ($status.properties.status -eq 'Succeeded') {
      if (!$status.properties.template.containers[0].image.EndsWith("@sha256:$Digest")) {
        throw 'The migration used a different image. Check the job execution before retrying.'
      }
      break
    }
    if ($status.properties.status -in @('Failed','Stopped') -or [DateTime]::UtcNow -ge $until) {
      throw "Migration did not succeed. Inspect execution $($execution.name)."
    }
  } while ($true)
  Write-Host "Migration succeeded $($execution.name)"
}

function Test-Application {
  # ARM can finish updating the app while the previous revision still serves traffic.
  $until = [DateTime]::UtcNow.AddMinutes(8)
  do {
    $app = Invoke-AzureStep @('containerapp','show','--resource-group',$group,'--name',$names.app)
    $state = $app.properties
    $fqdn = $state.configuration.ingress.fqdn
    if ($fqdn -notmatch '^[a-z0-9.-]+\.azurecontainerapps\.io$' -or
        !$state.template.containers[0].image.EndsWith("@sha256:$Digest")) {
      throw 'The deployed hostname or image differs from the release. Check the active revision.'
    }
    if ($state['latestReadyRevisionName'] -and $state.latestReadyRevisionName -eq $state.latestRevisionName) {
      try {
        $health = Invoke-WebRequest -Uri "https://$fqdn/healthz" -TimeoutSec 20 -MaximumRedirection 0 -SkipHttpErrorCheck
        if ($health.StatusCode -eq 200) {
          Write-Host "Healthy https://$fqdn/healthz"
          return
        }
      } catch [System.Net.Http.HttpRequestException], [System.Threading.Tasks.TaskCanceledException] {
        Write-Host 'Waiting for the HTTPS health check.'
      }
    }
    Write-Host "Waiting for revision $($state.latestRevisionName)"
    Start-Sleep -Seconds 6
  } while ([DateTime]::UtcNow -lt $until)
  throw "Revision $($state.latestRevisionName) did not pass its health check within eight minutes."
}

$Digest = $null
foreach ($Stage in $Steps.Split(',')) {
  Write-Host "Azure $Stage"
  $kind = 'group'
  $target = @('--resource-group',$group)
  $name = "btap-$Stage-$([Guid]::NewGuid().ToString('N').Substring(0,10))"
  $params = @{ names = $names; owner = $owner }
  $record = @()
  $allowed = @()
  if ($Stage -eq 'publish') {
    $Digest = Publish-Image
    continue
  }
  switch ($Stage) {
    'bootstrap' {
      $kind = 'sub'
      $target = @('--location',$reviewed.region)
      $record = @($names.Keys | Where-Object { $_ -notin $workloads })
    }
    'storage' {
      $record = @('storage','container')
      $allowed = @("$providers/Microsoft.Storage/storageAccounts/$($names.storage)")
    }
    'vault' {
      $record = @('vault')
      $allowed = @("$providers/Microsoft.KeyVault/vaults/$($names.vault)")
    }
    'auth' {
      $record = @('authKey')
      $allowed = @("$providers/Microsoft.KeyVault/vaults/$($names.vault)/secrets/$($names.authKey)")
    }
    'webhook' {
      $record = @('webhookKey')
      $allowed = @("$providers/Microsoft.KeyVault/vaults/$($names.vault)/secrets/$($names.webhookKey)")
    }
    'rooms' {
      $record = @('rooms','cache')
      $allowed = @("$providers/Microsoft.SignalRService/webPubSub/$($names.rooms)", "$providers/Microsoft.Cache/redisEnterprise/$($names.cache)")
    }
    'edge' {
      $record = @('frontDoor','endpoint')
      $allowed = @("$providers/Microsoft.Cdn/profiles/$($names.frontDoor)")
    }
    'hub' {
      $allowed = @("$providers/Microsoft.SignalRService/webPubSub/$($names.rooms)/hubs/presence")
      $params = @{ names = $names }
    }
    'migrate' { $record = @('migrate') }
    'serve' { $record = @('app') }
    'schedule' { $record = @('events','sweep') | Where-Object { $names.ContainsKey($_) } }
    default { throw "Unknown Azure stage $Stage." }
  }
  if ($Stage -in @('bootstrap','webhook','auth')) {
    Invoke-SecretTemplate
  } elseif ($Stage -in @('migrate','serve','schedule')) {
    if (!$Digest) { throw 'Publish an image first.' }
    $metadata = Invoke-AzureStep @('group','show','--name',$group)
    if ($Stage -eq 'serve' -and $names.ContainsKey('migrate') -and $metadata.tags['better-apps-migrated'] -ne $Digest) { throw 'Migrate this image first.' }
    if ($Stage -eq 'schedule' -and $metadata.tags['better-apps-healthy'] -ne $Digest) { throw 'Verify this image before scheduling work.' }
    $params.environment = $reviewed.environment
    $params.digest = $Digest
    foreach ($key in $record) {
      $type = if ($key -eq 'app') { 'containerApps' } else { 'jobs' }
      $allowed += "$providers/Microsoft.App/$type/$($names[$key])"
    }
    if ($Stage -eq 'migrate') { Invoke-GroupTemplate 'migrate' $params $allowed }
    else {
      $params.external = $external
      $params.stage = $Stage
      $params.collaboration = $reviewed.features -contains 'collaboration'
      if ($params.collaboration -and $Stage -eq 'serve' -and $metadata.tags['better-apps-app']) {
        $existing = Invoke-AzureStep @('containerapp','show','--resource-group',$group,'--name',$names.app)
        $scale = $existing.properties.template.scale
        # Lift only the original single-owner limit when enabling distributed releases.
        $distributed = $existing.properties.template.containers[0].env.name -contains 'BETTER_APPS_ROOM_RELEASE'
        if (!$distributed -and $scale.maxReplicas -eq 1) { $scale.maxReplicas = 10 }
        $params.roomScale = $scale
      }
      Invoke-GroupTemplate 'release' $params $allowed
    }
  } else { Invoke-GroupTemplate $Stage $params $allowed }

  $tags = @()
  foreach ($key in $record) { $tags += "better-apps-$key=$($names[$key])" }
  if ($Stage -eq 'migrate') {
    Start-Migration
    $tags += "better-apps-migrated=$Digest"
  }
  if ($Stage -eq 'serve') {
    Test-Application
    $tags += "better-apps-healthy=$Digest"
  }
  if ($tags.Count) {
    $null = Invoke-AzureStep (@('tag','update','--resource-id',$scope,'--operation','Merge','--tags') + $tags)
    foreach ($resource in $reviewed.resources) {
      if ($resource.key -in $record) { $resource.action = 'reuse' }
    }
  }
}
Assert-Plan
