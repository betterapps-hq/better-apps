CREATE TABLE `invoice` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`number` text NOT NULL,
	`customer` text NOT NULL,
	`customer_email` text DEFAULT '' NOT NULL,
	`customer_address` text DEFAULT '' NOT NULL,
	`amount` integer NOT NULL,
	`currency` text NOT NULL,
	`tax_rate` integer DEFAULT 0 NOT NULL,
	`status` text NOT NULL,
	`issued_on` text NOT NULL,
	`due_on` text NOT NULL,
	`paid_on` text,
	`notes` text DEFAULT '' NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `invoice_org_number_idx` ON `invoice` (`org_id`,`number`);--> statement-breakpoint
CREATE INDEX `invoice_org_issued_idx` ON `invoice` (`org_id`,`issued_on`);--> statement-breakpoint
CREATE TABLE `invoice_event` (
	`id` text PRIMARY KEY NOT NULL,
	`invoice_id` text NOT NULL,
	`type` text NOT NULL,
	`user_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`invoice_id`) REFERENCES `invoice`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `invoice_event_invoice_idx` ON `invoice_event` (`invoice_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `invoice_line` (
	`id` text PRIMARY KEY NOT NULL,
	`invoice_id` text NOT NULL,
	`position` integer NOT NULL,
	`description` text NOT NULL,
	`quantity` integer NOT NULL,
	`unit_amount` integer NOT NULL,
	FOREIGN KEY (`invoice_id`) REFERENCES `invoice`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `invoice_line_invoice_idx` ON `invoice_line` (`invoice_id`,`position`);--> statement-breakpoint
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
	`created_at` integer NOT NULL,
	`address` text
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
CREATE TABLE `btap_comments_comment` (
	`id` text PRIMARY KEY NOT NULL,
	`thread_id` text NOT NULL,
	`org_id` text DEFAULT '' NOT NULL,
	`author_type` text NOT NULL,
	`author_id` text NOT NULL,
	`author_name` text,
	`text` text DEFAULT '' NOT NULL,
	`body` text,
	`created_at` integer NOT NULL,
	`edited_at` integer,
	`deleted_at` integer,
	`metadata` text,
	FOREIGN KEY (`thread_id`) REFERENCES `btap_comments_thread`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `btapCommentsComment_threadId_createdAt_idx` ON `btap_comments_comment` (`thread_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `btapCommentsComment_authorType_authorId_idx` ON `btap_comments_comment` (`author_type`,`author_id`);--> statement-breakpoint
CREATE TABLE `btap_comments_thread` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text DEFAULT '' NOT NULL,
	`subject_type` text NOT NULL,
	`subject_id` text NOT NULL,
	`visibility` text DEFAULT 'default' NOT NULL,
	`anchor_kind` text,
	`anchor` text,
	`anchor_version` text,
	`status` text DEFAULT 'open' NOT NULL,
	`resolved_at` integer,
	`resolved_by` text,
	`resolved_by_type` text,
	`created_by` text NOT NULL,
	`created_by_type` text DEFAULT 'user' NOT NULL,
	`created_at` integer NOT NULL,
	`last_activity_at` integer NOT NULL,
	`comment_count` integer DEFAULT 0 NOT NULL,
	`metadata` text
);
--> statement-breakpoint
CREATE INDEX `btapCommentsThread_subjectType_subjectId_orgId_las_35ea03de_idx` ON `btap_comments_thread` (`subject_type`,`subject_id`,`org_id`,`last_activity_at`);--> statement-breakpoint
CREATE INDEX `btapCommentsThread_subjectType_subjectId_orgId_createdAt_idx` ON `btap_comments_thread` (`subject_type`,`subject_id`,`org_id`,`created_at`);--> statement-breakpoint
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
CREATE TABLE `btap_notes_note` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`text` text NOT NULL,
	`author_id` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `btapNotesNote_orgId_createdAt_idx` ON `btap_notes_note` (`org_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `btap_reactions_move` (
	`id` text PRIMARY KEY NOT NULL,
	`to_org_id` text DEFAULT '' NOT NULL,
	`deleted` integer DEFAULT false NOT NULL,
	`claim` text NOT NULL,
	`held_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `btapReactionsMove_heldAt_idx` ON `btap_reactions_move` (`held_at`);--> statement-breakpoint
CREATE TABLE `btap_reactions_reaction` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text DEFAULT '' NOT NULL,
	`subject_type` text NOT NULL,
	`subject_id` text NOT NULL,
	`user_id` text NOT NULL,
	`emoji` text NOT NULL,
	`slot` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `btapReactionsReaction_subjectType_subjectId_orgId_1b3b2db9_uidx` ON `btap_reactions_reaction` (`subject_type`,`subject_id`,`org_id`,`user_id`,`emoji`);--> statement-breakpoint
CREATE UNIQUE INDEX `btapReactionsReaction_subjectType_subjectId_orgId_a35e873f_uidx` ON `btap_reactions_reaction` (`subject_type`,`subject_id`,`org_id`,`user_id`,`slot`);--> statement-breakpoint
CREATE INDEX `btapReactionsReaction_subjectType_subjectId_orgId__f31a0553_idx` ON `btap_reactions_reaction` (`subject_type`,`subject_id`,`org_id`,`emoji`,`created_at`);--> statement-breakpoint
CREATE INDEX `btapReactionsReaction_userId_idx` ON `btap_reactions_reaction` (`user_id`);--> statement-breakpoint
CREATE TABLE `btap_reactions_removal` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `btapReactionsRemoval_createdAt_idx` ON `btap_reactions_removal` (`created_at`);--> statement-breakpoint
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
CREATE UNIQUE INDEX `btapWebhooksSubscription_destinationId_eventType_uidx` ON `btap_webhooks_subscription` (`destination_id`,`event_type`);--> statement-breakpoint
CREATE TABLE `btap_workflows_assignment` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`step_id` text NOT NULL,
	`org_id` text DEFAULT '' NOT NULL,
	`requirement` text NOT NULL,
	`user_id` text,
	`role` text,
	`person_id` text,
	`person_name` text,
	`person_email` text,
	`check` text,
	`code` text,
	`open` integer DEFAULT true NOT NULL,
	`due_by` integer NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `btap_workflows_run`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`step_id`) REFERENCES `btap_workflows_step`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `btap_workflows_assignment_code_unique` ON `btap_workflows_assignment` (`code`);--> statement-breakpoint
CREATE INDEX `btapWorkflowsAssignment_stepId_idx` ON `btap_workflows_assignment` (`step_id`);--> statement-breakpoint
CREATE INDEX `btapWorkflowsAssignment_runId_idx` ON `btap_workflows_assignment` (`run_id`);--> statement-breakpoint
CREATE INDEX `btapWorkflowsAssignment_userId_open_dueBy_idx` ON `btap_workflows_assignment` (`user_id`,`open`,`due_by`);--> statement-breakpoint
CREATE INDEX `btapWorkflowsAssignment_personId_open_dueBy_idx` ON `btap_workflows_assignment` (`person_id`,`open`,`due_by`);--> statement-breakpoint
CREATE INDEX `btapWorkflowsAssignment_orgId_role_open_dueBy_idx` ON `btap_workflows_assignment` (`org_id`,`role`,`open`,`due_by`);--> statement-breakpoint
CREATE INDEX `btapWorkflowsAssignment_check_open_dueBy_idx` ON `btap_workflows_assignment` (`check`,`open`,`due_by`);--> statement-breakpoint
CREATE TABLE `btap_workflows_flow` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text DEFAULT '' NOT NULL,
	`key` text NOT NULL,
	`name` text NOT NULL,
	`subject_types` text NOT NULL,
	`definition` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`version` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `btapWorkflowsFlow_orgId_key_uidx` ON `btap_workflows_flow` (`org_id`,`key`);--> statement-breakpoint
CREATE TABLE `btap_workflows_log` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`org_id` text DEFAULT '' NOT NULL,
	`number` integer NOT NULL,
	`type` text NOT NULL,
	`step_id` text,
	`response_id` text,
	`user_id` text,
	`person_id` text,
	`person_name` text,
	`about_user_id` text,
	`about_person_id` text,
	`about_name` text,
	`details` text NOT NULL,
	`private` integer DEFAULT false NOT NULL,
	`event_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `btap_workflows_run`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `btapWorkflowsLog_runId_number_uidx` ON `btap_workflows_log` (`run_id`,`number`);--> statement-breakpoint
CREATE INDEX `btapWorkflowsLog_orgId_createdAt_idx` ON `btap_workflows_log` (`org_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `btap_workflows_response` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`step_id` text NOT NULL,
	`org_id` text DEFAULT '' NOT NULL,
	`user_id` text,
	`person_id` text,
	`person_name` text,
	`person_email` text,
	`check` text,
	`decision` text NOT NULL,
	`note` text,
	`data` text,
	`private` integer DEFAULT false NOT NULL,
	`sent_hash` text,
	`created_at` integer NOT NULL,
	`retracted_at` integer,
	FOREIGN KEY (`run_id`) REFERENCES `btap_workflows_run`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`step_id`) REFERENCES `btap_workflows_step`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `btapWorkflowsResponse_runId_idx` ON `btap_workflows_response` (`run_id`);--> statement-breakpoint
CREATE INDEX `btapWorkflowsResponse_userId_idx` ON `btap_workflows_response` (`user_id`);--> statement-breakpoint
CREATE INDEX `btapWorkflowsResponse_personId_idx` ON `btap_workflows_response` (`person_id`);--> statement-breakpoint
CREATE TABLE `btap_workflows_run` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text DEFAULT '' NOT NULL,
	`subject_type` text NOT NULL,
	`subject_id` text NOT NULL,
	`spot` text DEFAULT '' NOT NULL,
	`anchor_kind` text,
	`anchor` text,
	`anchor_version` text,
	`flow` text NOT NULL,
	`flow_version` integer,
	`definition` text NOT NULL,
	`state` text DEFAULT 'running' NOT NULL,
	`step_id` text,
	`blocked` integer DEFAULT false NOT NULL,
	`blocked_by` text,
	`version` text,
	`title` text,
	`data` text,
	`given_data` text,
	`approvers` text NOT NULL,
	`batch` text,
	`starter_user_id` text,
	`starter_person_id` text,
	`starter_name` text,
	`starter_email` text,
	`starter_left` integer DEFAULT false NOT NULL,
	`removals` integer DEFAULT 0 NOT NULL,
	`active_key` text,
	`latest_key` text,
	`number` integer NOT NULL,
	`last_number` integer NOT NULL,
	`progress` text NOT NULL,
	`started_at` integer NOT NULL,
	`decided_at` integer,
	`valid_until` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `btap_workflows_run_active_key_unique` ON `btap_workflows_run` (`active_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `btap_workflows_run_latest_key_unique` ON `btap_workflows_run` (`latest_key`);--> statement-breakpoint
CREATE INDEX `btapWorkflowsRun_subjectType_subjectId_flow_number_idx` ON `btap_workflows_run` (`subject_type`,`subject_id`,`flow`,`number`);--> statement-breakpoint
CREATE INDEX `btapWorkflowsRun_orgId_state_blocked_startedAt_idx` ON `btap_workflows_run` (`org_id`,`state`,`blocked`,`started_at`);--> statement-breakpoint
CREATE TABLE `btap_workflows_step` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`key` text NOT NULL,
	`number` integer NOT NULL,
	`state` text NOT NULL,
	`asked` text NOT NULL,
	`led_to` text,
	`response_id` text,
	`votes` text,
	`due_at` integer,
	`opened_at` integer NOT NULL,
	`ended_at` integer,
	FOREIGN KEY (`run_id`) REFERENCES `btap_workflows_run`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `btapWorkflowsStep_runId_number_uidx` ON `btap_workflows_step` (`run_id`,`number`);