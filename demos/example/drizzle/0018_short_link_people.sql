ALTER TABLE `short_link` ADD `metadata` text;--> statement-breakpoint
ALTER TABLE `short_link` ADD `for_email` text;--> statement-breakpoint
ALTER TABLE `short_link` ADD `for_name` text;--> statement-breakpoint
ALTER TABLE `short_link` ADD `sign_in` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX `short_link_by_person` ON `short_link` (`for_email`,`org_id`);