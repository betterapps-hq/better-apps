DROP INDEX `short_link_by_owner`;--> statement-breakpoint
CREATE INDEX `short_link_by_maker` ON `short_link` (`created_by`,`org_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `short_link_by_owner` ON `short_link` (`owner`,`org_id`,`created_at`);