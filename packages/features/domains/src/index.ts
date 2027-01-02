export { checkCooldownMs, checkScheduleMinutes, checkWindowMs, recheckMs } from "./checks"
export { dnsOverHttps, type DnsOverHttpsOptions, type DnsRecordType, type DnsResolver } from "./dns"
export { DomainsError, type DomainsErrorCode } from "./errors"
export { domainEvents, type DomainsEventData, type DomainSummary } from "./events"
export { domains, limits, type Domain, type DomainList, type DomainsFeature, type HostnameMatch } from "./feature"
export { defaultReservedSubdomains, normalizeHostname } from "./hostname"
export { domainHosts, type DomainHosts, type DomainHostsApi, type DomainHostsOptions, type HostOwner } from "./hosts"
export { localHostnames, type LocalHostnames, type LocalHostnamesOptions } from "./local"
export type {
  AddCustomDomainInput,
  AddDomainInput,
  AddSubdomainInput,
  CustomDomainOptions,
  DomainInput,
  DomainsOptions,
  ListDomainsInput,
  ManageArgs,
  SetPrimaryInput,
  SubdomainOptions
} from "./options"
export {
  HostnameProviderError,
  type CertificateStatus,
  type DnsRecord,
  type HostnameProvider,
  type HostnameProviderErrorCode,
  type ProviderHostname,
  type RecordPurpose
} from "./provider"
export {
  domainModel,
  domainsSchema,
  type CheckedRecord,
  type DomainKind,
  type DomainRow,
  type DomainStatus
} from "./schema"
