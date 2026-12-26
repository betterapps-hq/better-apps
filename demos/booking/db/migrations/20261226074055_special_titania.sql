CREATE TABLE `event_resource` (
	`id` text PRIMARY KEY NOT NULL,
	`event_id` text NOT NULL,
	`resource_id` text NOT NULL,
	FOREIGN KEY (`event_id`) REFERENCES `scheduled_event`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`resource_id`) REFERENCES `resource`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `eventResource_eventId_resourceId_uidx` ON `event_resource` (`event_id`,`resource_id`);--> statement-breakpoint
CREATE INDEX `eventResource_resourceId_idx` ON `event_resource` (`resource_id`);--> statement-breakpoint
CREATE TABLE `event_series_resource` (
	`id` text PRIMARY KEY NOT NULL,
	`series_id` text NOT NULL,
	`resource_id` text NOT NULL,
	FOREIGN KEY (`series_id`) REFERENCES `event_series`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`resource_id`) REFERENCES `resource`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `eventSeriesResource_seriesId_resourceId_uidx` ON `event_series_resource` (`series_id`,`resource_id`);--> statement-breakpoint
CREATE INDEX `eventSeriesResource_resourceId_idx` ON `event_series_resource` (`resource_id`);--> statement-breakpoint
CREATE TABLE `event_type_resource` (
	`id` text PRIMARY KEY NOT NULL,
	`event_type_id` text NOT NULL,
	`resource_id` text NOT NULL,
	FOREIGN KEY (`event_type_id`) REFERENCES `event_type`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`resource_id`) REFERENCES `resource`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `eventTypeResource_eventTypeId_resourceId_uidx` ON `event_type_resource` (`event_type_id`,`resource_id`);--> statement-breakpoint
CREATE INDEX `eventTypeResource_resourceId_idx` ON `event_type_resource` (`resource_id`);--> statement-breakpoint
CREATE TABLE `resource` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`schedule_id` text,
	`last_number` integer NOT NULL,
	FOREIGN KEY (`schedule_id`) REFERENCES `schedule`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX `resource_orgId_idx` ON `resource` (`org_id`);--> statement-breakpoint
CREATE INDEX `resource_scheduleId_idx` ON `resource` (`schedule_id`);--> statement-breakpoint
ALTER TABLE `event_series` ADD `excluded_dates` text;