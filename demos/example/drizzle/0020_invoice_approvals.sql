CREATE TABLE `workflow` (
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
CREATE UNIQUE INDEX `workflow_by_key` ON `workflow` (`org_id`,`key`);--> statement-breakpoint
CREATE TABLE `workflow_assignment` (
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
	FOREIGN KEY (`run_id`) REFERENCES `workflow_run`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`step_id`) REFERENCES `workflow_step`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `workflow_assignment_code_unique` ON `workflow_assignment` (`code`);--> statement-breakpoint
CREATE INDEX `workflow_assignment_by_step` ON `workflow_assignment` (`step_id`);--> statement-breakpoint
CREATE INDEX `workflow_assignment_by_run` ON `workflow_assignment` (`run_id`);--> statement-breakpoint
CREATE INDEX `workflow_assignment_by_user` ON `workflow_assignment` (`user_id`,`open`,`due_by`);--> statement-breakpoint
CREATE INDEX `workflow_assignment_by_person` ON `workflow_assignment` (`person_id`,`open`,`due_by`);--> statement-breakpoint
CREATE INDEX `workflow_assignment_by_role` ON `workflow_assignment` (`org_id`,`role`,`open`,`due_by`);--> statement-breakpoint
CREATE INDEX `workflow_assignment_by_check` ON `workflow_assignment` (`check`,`open`,`due_by`);--> statement-breakpoint
CREATE TABLE `workflow_log` (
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
	FOREIGN KEY (`run_id`) REFERENCES `workflow_run`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `workflow_log_by_number` ON `workflow_log` (`run_id`,`number`);--> statement-breakpoint
CREATE INDEX `workflow_log_by_org` ON `workflow_log` (`org_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `workflow_response` (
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
	`created_at` integer NOT NULL,
	`retracted_at` integer,
	FOREIGN KEY (`run_id`) REFERENCES `workflow_run`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`step_id`) REFERENCES `workflow_step`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `workflow_response_by_run` ON `workflow_response` (`run_id`);--> statement-breakpoint
CREATE INDEX `workflow_response_by_user` ON `workflow_response` (`user_id`);--> statement-breakpoint
CREATE INDEX `workflow_response_by_person` ON `workflow_response` (`person_id`);--> statement-breakpoint
CREATE TABLE `workflow_run` (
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
CREATE UNIQUE INDEX `workflow_run_active_key_unique` ON `workflow_run` (`active_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `workflow_run_latest_key_unique` ON `workflow_run` (`latest_key`);--> statement-breakpoint
CREATE INDEX `workflow_run_by_record` ON `workflow_run` (`subject_type`,`subject_id`,`flow`,`number`);--> statement-breakpoint
CREATE INDEX `workflow_run_by_org` ON `workflow_run` (`org_id`,`state`,`blocked`,`started_at`);--> statement-breakpoint
CREATE TABLE `workflow_step` (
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
	FOREIGN KEY (`run_id`) REFERENCES `workflow_run`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `workflow_step_by_number` ON `workflow_step` (`run_id`,`number`);