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
CREATE TABLE `domain` (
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
CREATE UNIQUE INDEX `domain_claimed_hostname_unique` ON `domain` (`claimed_hostname`);--> statement-breakpoint
CREATE UNIQUE INDEX `domain_primary_of_unique` ON `domain` (`primary_of`);--> statement-breakpoint
CREATE INDEX `domain_by_org` ON `domain` (`org_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `domain_org_hostname` ON `domain` (`org_id`,`hostname`);--> statement-breakpoint
CREATE UNIQUE INDEX `domain_org_slot` ON `domain` (`org_id`,`slot`);--> statement-breakpoint
CREATE UNIQUE INDEX `domain_org_kind_slot` ON `domain` (`org_id`,`kind`,`kind_slot`);--> statement-breakpoint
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