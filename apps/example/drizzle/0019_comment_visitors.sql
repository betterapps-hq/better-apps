ALTER TABLE `comment_thread` ADD `resolved_by_type` text;--> statement-breakpoint
ALTER TABLE `comment_thread` ADD `created_by_type` text DEFAULT 'user' NOT NULL;