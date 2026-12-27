-- What's there belongs to no organization, so the app starts over with its samples.
DELETE FROM `attachment`;--> statement-breakpoint
DELETE FROM `attachment_file`;--> statement-breakpoint
DELETE FROM `attachment_move`;--> statement-breakpoint
DELETE FROM `attachment_removal`;--> statement-breakpoint
DELETE FROM `reaction`;--> statement-breakpoint
DELETE FROM `reaction_move`;--> statement-breakpoint
DELETE FROM `reaction_removal`;--> statement-breakpoint
DELETE FROM `comment`;--> statement-breakpoint
DELETE FROM `comment_thread`;--> statement-breakpoint
DELETE FROM `workflow_response`;--> statement-breakpoint
DELETE FROM `workflow_assignment`;--> statement-breakpoint
DELETE FROM `workflow_log`;--> statement-breakpoint
DELETE FROM `workflow_step`;--> statement-breakpoint
DELETE FROM `workflow_run`;--> statement-breakpoint
DELETE FROM `workflow`;--> statement-breakpoint
DELETE FROM `short_link_click`;--> statement-breakpoint
DELETE FROM `short_link`;--> statement-breakpoint
DELETE FROM `domain`;--> statement-breakpoint
DELETE FROM `note`;--> statement-breakpoint
DELETE FROM `better_apps_event`;--> statement-breakpoint
DELETE FROM `invoice_event`;--> statement-breakpoint
DELETE FROM `invoice_line`;--> statement-breakpoint
DELETE FROM `invoice`;--> statement-breakpoint
DELETE FROM `account`;--> statement-breakpoint
DELETE FROM `session`;--> statement-breakpoint
DELETE FROM `verification`;--> statement-breakpoint
DELETE FROM `user`;--> statement-breakpoint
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
DROP INDEX `invoice_number_unique`;--> statement-breakpoint
ALTER TABLE `invoice` ADD `org_id` text NOT NULL REFERENCES organization(id);--> statement-breakpoint
CREATE UNIQUE INDEX `invoice_org_number_idx` ON `invoice` (`org_id`,`number`);--> statement-breakpoint
CREATE INDEX `invoice_org_issued_idx` ON `invoice` (`org_id`,`issued_on`);--> statement-breakpoint
DROP INDEX `note_createdAt_idx`;--> statement-breakpoint
ALTER TABLE `note` ADD `org_id` text NOT NULL;--> statement-breakpoint
CREATE INDEX `note_orgId_createdAt_idx` ON `note` (`org_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `session` ADD `active_organization_id` text;