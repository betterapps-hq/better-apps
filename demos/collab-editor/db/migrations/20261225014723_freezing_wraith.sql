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
CREATE TABLE `attachment` (
	`id` text PRIMARY KEY NOT NULL,
	`file_id` text NOT NULL,
	`org_id` text DEFAULT '' NOT NULL,
	`subject_type` text NOT NULL,
	`subject_id` text NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`slot` integer DEFAULT 0 NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`file_id`) REFERENCES `attachment_file`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `attachment_by_file_on_record` ON `attachment` (`subject_type`,`subject_id`,`org_id`,`file_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `attachment_slot` ON `attachment` (`subject_type`,`subject_id`,`org_id`,`slot`);--> statement-breakpoint
CREATE INDEX `attachment_by_file` ON `attachment` (`file_id`);--> statement-breakpoint
CREATE INDEX `attachment_by_creator` ON `attachment` (`created_by`);--> statement-breakpoint
CREATE TABLE `attachment_file` (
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
CREATE INDEX `attachment_file_by_owner` ON `attachment_file` (`owner`,`created_at`);--> statement-breakpoint
CREATE INDEX `attachment_file_by_creator` ON `attachment_file` (`created_by`,`status`);--> statement-breakpoint
CREATE INDEX `attachment_file_by_expiry` ON `attachment_file` (`status`,`expires_at`);--> statement-breakpoint
CREATE INDEX `attachment_file_by_closing` ON `attachment_file` (`status`,`upload_closes_at`);--> statement-breakpoint
CREATE TABLE `attachment_move` (
	`id` text PRIMARY KEY NOT NULL,
	`to_org_id` text DEFAULT '' NOT NULL,
	`deleted` integer DEFAULT false NOT NULL,
	`claim` text NOT NULL,
	`held_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `attachment_move_by_time` ON `attachment_move` (`held_at`);--> statement-breakpoint
CREATE TABLE `attachment_removal` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `attachment_removal_by_time` ON `attachment_removal` (`created_at`);--> statement-breakpoint
CREATE TABLE `better_apps_event` (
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
CREATE INDEX `betterAppsEvent_availableAt_idx` ON `better_apps_event` (`available_at`);--> statement-breakpoint
CREATE TABLE `comment` (
	`id` text PRIMARY KEY NOT NULL,
	`thread_id` text NOT NULL,
	`org_id` text DEFAULT '' NOT NULL,
	`author_type` text NOT NULL,
	`author_id` text NOT NULL,
	`author_name` text,
	`format` text DEFAULT 'text' NOT NULL,
	`body` text,
	`body_text` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	`edited_at` integer,
	`deleted_at` integer,
	`metadata` text,
	FOREIGN KEY (`thread_id`) REFERENCES `comment_thread`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `comment_by_thread` ON `comment` (`thread_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `comment_by_author` ON `comment` (`author_type`,`author_id`);--> statement-breakpoint
CREATE TABLE `comment_thread` (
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
CREATE INDEX `comment_thread_by_activity` ON `comment_thread` (`subject_type`,`subject_id`,`org_id`,`last_activity_at`);--> statement-breakpoint
CREATE INDEX `comment_thread_by_creation` ON `comment_thread` (`subject_type`,`subject_id`,`org_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `mention` (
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
CREATE INDEX `mention_by_user` ON `mention` (`user_id`,`org_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `mention_by_subject` ON `mention` (`subject_type`,`subject_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `mention_by_group` ON `mention` (`feature`,`group_id`);--> statement-breakpoint
CREATE INDEX `mention_by_author` ON `mention` (`author_id`);--> statement-breakpoint
CREATE TABLE `reaction` (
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
CREATE UNIQUE INDEX `reaction_by_user` ON `reaction` (`subject_type`,`subject_id`,`org_id`,`user_id`,`emoji`);--> statement-breakpoint
CREATE UNIQUE INDEX `reaction_slot` ON `reaction` (`subject_type`,`subject_id`,`org_id`,`user_id`,`slot`);--> statement-breakpoint
CREATE INDEX `reaction_by_emoji` ON `reaction` (`subject_type`,`subject_id`,`org_id`,`emoji`,`created_at`);--> statement-breakpoint
CREATE INDEX `reaction_of_user` ON `reaction` (`user_id`);--> statement-breakpoint
CREATE TABLE `reaction_move` (
	`id` text PRIMARY KEY NOT NULL,
	`to_org_id` text DEFAULT '' NOT NULL,
	`deleted` integer DEFAULT false NOT NULL,
	`claim` text NOT NULL,
	`held_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `reaction_move_by_time` ON `reaction_move` (`held_at`);--> statement-breakpoint
CREATE TABLE `reaction_removal` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `reaction_removal_by_time` ON `reaction_removal` (`created_at`);--> statement-breakpoint
CREATE TABLE `short_link` (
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
CREATE UNIQUE INDEX `short_link_code` ON `short_link` (`code`,`scope`);--> statement-breakpoint
CREATE INDEX `short_link_by_owner` ON `short_link` (`owner`,`org_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `short_link_by_maker` ON `short_link` (`created_by`,`org_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `short_link_by_org` ON `short_link` (`org_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `short_link_by_subject` ON `short_link` (`subject_type`,`subject_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `short_link_by_person` ON `short_link` (`for_email`,`org_id`);--> statement-breakpoint
CREATE TABLE `short_link_click` (
	`id` text PRIMARY KEY NOT NULL,
	`link_id` text NOT NULL,
	`clicked_at` integer NOT NULL,
	`host` text,
	`country` text,
	`referrer` text,
	`outcome` text DEFAULT 'opened' NOT NULL,
	`slot` integer NOT NULL,
	FOREIGN KEY (`link_id`) REFERENCES `short_link`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `short_link_click_by_link` ON `short_link_click` (`link_id`,`slot`);