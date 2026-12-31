CREATE TABLE `brand` (
	`org_id` text PRIMARY KEY NOT NULL,
	`color` text NOT NULL,
	`logo_file_id` text,
	`logo_colors` text NOT NULL,
	`contact_email` text,
	`privacy_url` text
);
--> statement-breakpoint
CREATE TABLE `demo_seed` (
	`id` text PRIMARY KEY NOT NULL,
	`started_at` integer NOT NULL,
	`alive_at` integer,
	`finished_at` integer
);
--> statement-breakpoint
CREATE TABLE `form` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`created_by` text,
	`slug` text,
	`status` text NOT NULL,
	`draft` text NOT NULL,
	`version_id` text,
	`closed_at` integer,
	`closed_words` text NOT NULL,
	`last_number` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `form_org_idx` ON `form` (`org_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `form_address` (
	`org_id` text NOT NULL,
	`slug` text NOT NULL,
	`form_id` text NOT NULL,
	PRIMARY KEY(`org_id`, `slug`),
	FOREIGN KEY (`form_id`) REFERENCES `form`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `form_address_form_idx` ON `form_address` (`form_id`);--> statement-breakpoint
CREATE TABLE `form_answer` (
	`response_id` text NOT NULL,
	`question_id` text NOT NULL,
	`position` integer NOT NULL,
	`form_id` text NOT NULL,
	`value` text NOT NULL,
	`words` text NOT NULL,
	PRIMARY KEY(`response_id`, `question_id`, `position`),
	FOREIGN KEY (`response_id`) REFERENCES `form_response`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `form_answer_question_value_idx` ON `form_answer` (`form_id`,`question_id`,`value`);--> statement-breakpoint
CREATE TABLE `form_answer_change` (
	`id` text PRIMARY KEY NOT NULL,
	`response_id` text NOT NULL,
	`question_id` text NOT NULL,
	`before` text NOT NULL,
	`changed_at` integer NOT NULL,
	FOREIGN KEY (`response_id`) REFERENCES `form_response`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `form_answer_change_response_idx` ON `form_answer_change` (`response_id`,`changed_at`);--> statement-breakpoint
CREATE TABLE `form_response` (
	`id` text PRIMARY KEY NOT NULL,
	`form_id` text NOT NULL,
	`version_id` text NOT NULL,
	`number` integer NOT NULL,
	`via` text,
	`created_at` integer NOT NULL,
	`changed_at` integer,
	FOREIGN KEY (`form_id`) REFERENCES `form`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `form_response_form_number_idx` ON `form_response` (`form_id`,`number`);--> statement-breakpoint
CREATE INDEX `form_response_form_created_idx` ON `form_response` (`form_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `form_version` (
	`id` text PRIMARY KEY NOT NULL,
	`form_id` text NOT NULL,
	`number` integer NOT NULL,
	`content` text NOT NULL,
	`published_at` integer NOT NULL,
	`published_by` text,
	FOREIGN KEY (`form_id`) REFERENCES `form`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `form_version_form_number_idx` ON `form_version` (`form_id`,`number`);--> statement-breakpoint
CREATE TABLE `sending_limit` (
	`key` text PRIMARY KEY NOT NULL,
	`started_at` integer NOT NULL,
	`count` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `account` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`user_id` text NOT NULL,
	`access_token` text,
	`refresh_token` text,
	`id_token` text,
	`access_token_expires_at` integer,
	`refresh_token_expires_at` integer,
	`scope` text,
	`password` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `account_user_id_idx` ON `account` (`user_id`);--> statement-breakpoint
CREATE TABLE `invitation` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`email` text NOT NULL,
	`role` text,
	`status` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`inviter_id` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`inviter_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `invitation_organization_idx` ON `invitation` (`organization_id`);--> statement-breakpoint
CREATE TABLE `member` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `member_organization_user_idx` ON `member` (`organization_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `member_user_id_idx` ON `member` (`user_id`);--> statement-breakpoint
CREATE TABLE `organization` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	`logo` text,
	`metadata` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `organization_slug_unique` ON `organization` (`slug`);--> statement-breakpoint
CREATE TABLE `session` (
	`id` text PRIMARY KEY NOT NULL,
	`expires_at` integer NOT NULL,
	`token` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`ip_address` text,
	`user_agent` text,
	`user_id` text NOT NULL,
	`active_organization_id` text,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `session_token_unique` ON `session` (`token`);--> statement-breakpoint
CREATE INDEX `session_user_id_idx` ON `session` (`user_id`);--> statement-breakpoint
CREATE TABLE `user` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`email_verified` integer DEFAULT false NOT NULL,
	`image` text,
	`is_anonymous` integer DEFAULT false,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_email_unique` ON `user` (`email`);--> statement-breakpoint
CREATE TABLE `verification` (
	`id` text PRIMARY KEY NOT NULL,
	`identifier` text NOT NULL,
	`value` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `verification_identifier_idx` ON `verification` (`identifier`);--> statement-breakpoint
CREATE TABLE `btap_attachments_attachment` (
	`id` text PRIMARY KEY NOT NULL,
	`file_id` text NOT NULL,
	`org_id` text DEFAULT '' NOT NULL,
	`subject_type` text NOT NULL,
	`subject_id` text NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`slot` integer DEFAULT 0 NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`file_id`) REFERENCES `btap_attachments_file`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `btapAttachmentsAttachment_subjectType_subjectId_o_ac0db685_uidx` ON `btap_attachments_attachment` (`subject_type`,`subject_id`,`org_id`,`file_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `btapAttachmentsAttachment_subjectType_subjectId_orgId_slot_uidx` ON `btap_attachments_attachment` (`subject_type`,`subject_id`,`org_id`,`slot`);--> statement-breakpoint
CREATE INDEX `btapAttachmentsAttachment_fileId_idx` ON `btap_attachments_attachment` (`file_id`);--> statement-breakpoint
CREATE INDEX `btapAttachmentsAttachment_createdBy_idx` ON `btap_attachments_attachment` (`created_by`);--> statement-breakpoint
CREATE TABLE `btap_attachments_file` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text DEFAULT '' NOT NULL,
	`owner` text,
	`created_by` text NOT NULL,
	`name` text NOT NULL,
	`content_type` text NOT NULL,
	`size` integer NOT NULL,
	`storage_key` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`subject_type` text,
	`target` text,
	`upload_token_hash` text,
	`expires_at` integer,
	`upload_closes_at` integer NOT NULL,
	`etag` text,
	`created_at` integer NOT NULL,
	`uploaded_at` integer
);
--> statement-breakpoint
CREATE INDEX `btapAttachmentsFile_owner_createdAt_idx` ON `btap_attachments_file` (`owner`,`created_at`);--> statement-breakpoint
CREATE INDEX `btapAttachmentsFile_createdBy_status_idx` ON `btap_attachments_file` (`created_by`,`status`);--> statement-breakpoint
CREATE INDEX `btapAttachmentsFile_status_expiresAt_idx` ON `btap_attachments_file` (`status`,`expires_at`);--> statement-breakpoint
CREATE INDEX `btapAttachmentsFile_status_uploadClosesAt_idx` ON `btap_attachments_file` (`status`,`upload_closes_at`);--> statement-breakpoint
CREATE TABLE `btap_attachments_move` (
	`id` text PRIMARY KEY NOT NULL,
	`to_org_id` text DEFAULT '' NOT NULL,
	`deleted` integer DEFAULT false NOT NULL,
	`claim` text NOT NULL,
	`held_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `btapAttachmentsMove_heldAt_idx` ON `btap_attachments_move` (`held_at`);--> statement-breakpoint
CREATE TABLE `btap_attachments_removal` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `btapAttachmentsRemoval_createdAt_idx` ON `btap_attachments_removal` (`created_at`);--> statement-breakpoint
CREATE TABLE `btap_domains_domain` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text DEFAULT '' NOT NULL,
	`hostname` text NOT NULL,
	`slot` integer NOT NULL,
	`kind_slot` integer NOT NULL,
	`claimed_hostname` text,
	`ownership_token` text,
	`kind` text NOT NULL,
	`status` text NOT NULL,
	`certificate` text NOT NULL,
	`records` text,
	`provider_id` text,
	`releasing_at` integer,
	`primary_of` text,
	`error` text,
	`attempts` integer DEFAULT 0 NOT NULL,
	`check_token` text,
	`checking_since` integer,
	`next_check_at` integer,
	`last_checked_at` integer,
	`verified_at` integer,
	`created_at` integer NOT NULL,
	`created_by` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `btap_domains_domain_claimed_hostname_unique` ON `btap_domains_domain` (`claimed_hostname`);--> statement-breakpoint
CREATE UNIQUE INDEX `btap_domains_domain_primary_of_unique` ON `btap_domains_domain` (`primary_of`);--> statement-breakpoint
CREATE INDEX `btapDomainsDomain_orgId_createdAt_idx` ON `btap_domains_domain` (`org_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `btapDomainsDomain_orgId_hostname_uidx` ON `btap_domains_domain` (`org_id`,`hostname`);--> statement-breakpoint
CREATE UNIQUE INDEX `btapDomainsDomain_orgId_slot_uidx` ON `btap_domains_domain` (`org_id`,`slot`);--> statement-breakpoint
CREATE UNIQUE INDEX `btapDomainsDomain_orgId_kind_kindSlot_uidx` ON `btap_domains_domain` (`org_id`,`kind`,`kind_slot`);--> statement-breakpoint
CREATE TABLE `btap_event` (
	`id` text PRIMARY KEY NOT NULL,
	`feature` text NOT NULL,
	`type` text NOT NULL,
	`data` text,
	`actor` text,
	`author` text,
	`silent` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`available_at` integer NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`last_error` text
);
--> statement-breakpoint
CREATE INDEX `btapEvent_availableAt_idx` ON `btap_event` (`available_at`);--> statement-breakpoint
CREATE TABLE `btap_short_links_click` (
	`id` text PRIMARY KEY NOT NULL,
	`link_id` text NOT NULL,
	`clicked_at` integer NOT NULL,
	`host` text,
	`country` text,
	`referrer` text,
	`outcome` text DEFAULT 'opened' NOT NULL,
	`slot` integer NOT NULL,
	FOREIGN KEY (`link_id`) REFERENCES `btap_short_links_link`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `btapShortLinksClick_linkId_slot_idx` ON `btap_short_links_click` (`link_id`,`slot`);--> statement-breakpoint
CREATE TABLE `btap_short_links_link` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`scope` text DEFAULT '' NOT NULL,
	`owner` text NOT NULL,
	`org_id` text DEFAULT '' NOT NULL,
	`created_by` text NOT NULL,
	`url` text,
	`subject_type` text,
	`subject_id` text,
	`grants_view` integer DEFAULT false NOT NULL,
	`metadata` text,
	`for_email` text,
	`for_name` text,
	`sign_in` integer DEFAULT false NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`expires_at` integer,
	`expiry_token` text,
	`clicks` integer DEFAULT 0 NOT NULL,
	`last_clicked_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `btapShortLinksLink_code_scope_uidx` ON `btap_short_links_link` (`code`,`scope`);--> statement-breakpoint
CREATE INDEX `btapShortLinksLink_owner_orgId_createdAt_idx` ON `btap_short_links_link` (`owner`,`org_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `btapShortLinksLink_createdBy_orgId_createdAt_idx` ON `btap_short_links_link` (`created_by`,`org_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `btapShortLinksLink_orgId_createdAt_idx` ON `btap_short_links_link` (`org_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `btapShortLinksLink_subjectType_subjectId_createdAt_idx` ON `btap_short_links_link` (`subject_type`,`subject_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `btapShortLinksLink_forEmail_orgId_idx` ON `btap_short_links_link` (`for_email`,`org_id`);--> statement-breakpoint
CREATE TABLE `btap_webhooks_attempt` (
	`id` text PRIMARY KEY NOT NULL,
	`delivery_id` text NOT NULL,
	`is_manual` integer DEFAULT false NOT NULL,
	`start_time` integer NOT NULL,
	`duration_ms` integer NOT NULL,
	`status_code` integer,
	`error` text,
	`response_body` text,
	FOREIGN KEY (`delivery_id`) REFERENCES `btap_webhooks_delivery`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `btapWebhooksAttempt_deliveryId_startTime_idx` ON `btap_webhooks_attempt` (`delivery_id`,`start_time`);--> statement-breakpoint
CREATE TABLE `btap_webhooks_connection` (
	`id` text PRIMARY KEY NOT NULL,
	`source` text NOT NULL,
	`org_id` text,
	`description` text,
	`last_received_at` integer,
	`last_refused_at` integer,
	`last_refusal` text,
	`limited_until` integer,
	`created_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`removed_at` integer
);
--> statement-breakpoint
CREATE INDEX `btapWebhooksConnection_orgId_createdAt_idx` ON `btap_webhooks_connection` (`org_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `btapWebhooksConnection_removedAt_idx` ON `btap_webhooks_connection` (`removed_at`);--> statement-breakpoint
CREATE TABLE `btap_webhooks_delivery` (
	`id` text PRIMARY KEY NOT NULL,
	`event_id` text NOT NULL,
	`destination_id` text NOT NULL,
	`status` text NOT NULL,
	`attempt_count` integer DEFAULT 0 NOT NULL,
	`next_attempt_time` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`event_id`) REFERENCES `btap_webhooks_event`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`destination_id`) REFERENCES `btap_webhooks_destination`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `btapWebhooksDelivery_eventId_destinationId_uidx` ON `btap_webhooks_delivery` (`event_id`,`destination_id`);--> statement-breakpoint
CREATE INDEX `btapWebhooksDelivery_destinationId_nextAttemptTime_idx` ON `btap_webhooks_delivery` (`destination_id`,`next_attempt_time`);--> statement-breakpoint
CREATE INDEX `btapWebhooksDelivery_destinationId_createdAt_idx` ON `btap_webhooks_delivery` (`destination_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `btapWebhooksDelivery_destinationId_status_createdAt_idx` ON `btap_webhooks_delivery` (`destination_id`,`status`,`created_at`);--> statement-breakpoint
CREATE TABLE `btap_webhooks_destination` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text,
	`all_orgs` integer DEFAULT false NOT NULL,
	`url` text,
	`queue` text,
	`encrypted_credentials` text,
	`description` text,
	`metadata` text,
	`status` text NOT NULL,
	`status_reason` text,
	`failing_since` integer,
	`warned_at` integer,
	`next_send_time` integer,
	`created_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`removed_at` integer
);
--> statement-breakpoint
CREATE INDEX `btapWebhooksDestination_orgId_createdAt_idx` ON `btap_webhooks_destination` (`org_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `btapWebhooksDestination_nextSendTime_idx` ON `btap_webhooks_destination` (`next_send_time`);--> statement-breakpoint
CREATE TABLE `btap_webhooks_event` (
	`id` text PRIMARY KEY NOT NULL,
	`type` text NOT NULL,
	`org_id` text,
	`author` text,
	`data` text,
	`is_test` integer DEFAULT false NOT NULL,
	`timestamp` integer NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `btapWebhooksEvent_createdAt_idx` ON `btap_webhooks_event` (`created_at`);--> statement-breakpoint
CREATE INDEX `btapWebhooksEvent_orgId_idx` ON `btap_webhooks_event` (`org_id`);--> statement-breakpoint
CREATE TABLE `btap_webhooks_event_subject` (
	`id` text PRIMARY KEY NOT NULL,
	`event_id` text NOT NULL,
	`subject_type` text NOT NULL,
	`subject_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`event_id`) REFERENCES `btap_webhooks_event`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `btapWebhooksEventSubject_subjectId_subjectType_createdAt_idx` ON `btap_webhooks_event_subject` (`subject_id`,`subject_type`,`created_at`);--> statement-breakpoint
CREATE INDEX `btapWebhooksEventSubject_eventId_idx` ON `btap_webhooks_event_subject` (`event_id`);--> statement-breakpoint
CREATE TABLE `btap_webhooks_received_event` (
	`id` text PRIMARY KEY NOT NULL,
	`source` text NOT NULL,
	`connection_id` text,
	`external_id` text NOT NULL,
	`type` text NOT NULL,
	`org_id` text,
	`payload` text,
	`headers` text NOT NULL,
	`status` text NOT NULL,
	`attempt_count` integer DEFAULT 0 NOT NULL,
	`next_attempt_time` integer,
	`error` text,
	`created_at` integer NOT NULL,
	`handled_at` integer,
	FOREIGN KEY (`connection_id`) REFERENCES `btap_webhooks_connection`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `btapWebhooksReceivedEvent_source_nextAttemptTime_orgId_idx` ON `btap_webhooks_received_event` (`source`,`next_attempt_time`,`org_id`);--> statement-breakpoint
CREATE INDEX `btapWebhooksReceivedEvent_source_createdAt_idx` ON `btap_webhooks_received_event` (`source`,`created_at`);--> statement-breakpoint
CREATE INDEX `btapWebhooksReceivedEvent_source_status_createdAt_idx` ON `btap_webhooks_received_event` (`source`,`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `btapWebhooksReceivedEvent_connectionId_createdAt_idx` ON `btap_webhooks_received_event` (`connection_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `btapWebhooksReceivedEvent_connectionId_status_createdAt_idx` ON `btap_webhooks_received_event` (`connection_id`,`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `btapWebhooksReceivedEvent_createdAt_idx` ON `btap_webhooks_received_event` (`created_at`);--> statement-breakpoint
CREATE INDEX `btapWebhooksReceivedEvent_orgId_idx` ON `btap_webhooks_received_event` (`org_id`);--> statement-breakpoint
CREATE TABLE `btap_webhooks_secret` (
	`id` text PRIMARY KEY NOT NULL,
	`destination_id` text,
	`connection_id` text,
	`encrypted_secret` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer,
	FOREIGN KEY (`destination_id`) REFERENCES `btap_webhooks_destination`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`connection_id`) REFERENCES `btap_webhooks_connection`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `btapWebhooksSecret_destinationId_idx` ON `btap_webhooks_secret` (`destination_id`);--> statement-breakpoint
CREATE INDEX `btapWebhooksSecret_connectionId_idx` ON `btap_webhooks_secret` (`connection_id`);--> statement-breakpoint
CREATE TABLE `btap_webhooks_subscription` (
	`id` text PRIMARY KEY NOT NULL,
	`destination_id` text NOT NULL,
	`event_type` text NOT NULL,
	FOREIGN KEY (`destination_id`) REFERENCES `btap_webhooks_destination`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `btapWebhooksSubscription_destinationId_eventType_uidx` ON `btap_webhooks_subscription` (`destination_id`,`event_type`);