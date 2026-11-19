export { awsClients, whoAmI, type AwsClients, type AwsCredentials } from "./credentials";
export { DKIM_SELECTOR, generateDkimKeyPair, dkimTxtRecord, pemToBase64, type DkimKeyPair } from "./dkim";
export {
  createDomainIdentity, deleteIdentity, ensureMailFrom, getIdentityStatus, listIdentities,
  type IdentityStatus, type SesIdentity, type Verification, type MailFromVerification,
} from "./identities";
export {
  provisionRegion, deprovisionRegion, getAccountHealth, requestProductionAccess, SES_EVENT_TYPES,
  type AccountHealth, type ProvisionedRegion, type ProductionAccessRequest,
} from "./regions";
export { sendEmail, type SendInput, type SendAttachment } from "./send";
export { normaliseSesEvent, type NormalisedEvent, type EventType } from "./events";
export { verifySnsMessage, confirmSubscription, type SnsMessage } from "./sns";
export { suppressAddress, unsuppressAddress, listSuppressed, type SuppressedAddress } from "./suppressions";
export {
  RECEIPT_RULE_SET, inboundBucketName, ensureInboundBucket, ensureReceiptRuleSet, putDomainReceiptRule, deleteDomainReceiptRule,
  getObjectBytes, putObject, presignObject, type DomainReceiptRule,
} from "./receiving";
export { parseInboundMessage, isReceivedNotification, type ParsedMail, type ParsedAddress, type ParsedAttachment, type ReceivedNotification } from "./inbound";
