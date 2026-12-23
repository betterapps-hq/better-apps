DROP INDEX `comment_thread_by_activity`;--> statement-breakpoint
DROP INDEX `comment_thread_by_creation`;--> statement-breakpoint
CREATE INDEX `comment_thread_by_activity` ON `comment_thread` (`subject_type`,`subject_id`,`org_id`,`last_activity_at`);--> statement-breakpoint
CREATE INDEX `comment_thread_by_creation` ON `comment_thread` (`subject_type`,`subject_id`,`org_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `attachment_by_creator` ON `attachment` (`created_by`);