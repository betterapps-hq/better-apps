CREATE TABLE `demo_seed` (
	`id` text PRIMARY KEY NOT NULL,
	`started_at` integer NOT NULL,
	`finished_at` integer
);
--> statement-breakpoint
CREATE TABLE `mentions_seen` (
	`user_id` text NOT NULL,
	`org_id` text NOT NULL,
	`seen_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `org_id`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `page` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`title` text NOT NULL,
	`words` text NOT NULL,
	`created_at` integer NOT NULL,
	`changed_at` integer NOT NULL,
	`changed_by` text,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`changed_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `page_org_changed_idx` ON `page` (`org_id`,`changed_at`);--> statement-breakpoint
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
CREATE TABLE `btap_mentions_mention` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text DEFAULT '' NOT NULL,
	`user_id` text NOT NULL,
	`author_id` text,
	`feature` text NOT NULL,
	`subject_type` text NOT NULL,
	`subject_id` text NOT NULL,
	`group_id` text,
	`excerpt` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `btapMentionsMention_userId_orgId_createdAt_idx` ON `btap_mentions_mention` (`user_id`,`org_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `btapMentionsMention_subjectType_subjectId_userId_uidx` ON `btap_mentions_mention` (`subject_type`,`subject_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `btapMentionsMention_feature_groupId_idx` ON `btap_mentions_mention` (`feature`,`group_id`);--> statement-breakpoint
CREATE INDEX `btapMentionsMention_authorId_idx` ON `btap_mentions_mention` (`author_id`);--> statement-breakpoint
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
CREATE INDEX `btapShortLinksLink_forEmail_orgId_idx` ON `btap_short_links_link` (`for_email`,`org_id`);