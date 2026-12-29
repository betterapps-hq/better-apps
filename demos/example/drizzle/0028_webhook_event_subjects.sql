CREATE TABLE `webhook_event_subject` (
	`id` text PRIMARY KEY NOT NULL,
	`event_id` text NOT NULL,
	`subject_type` text NOT NULL,
	`subject_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`event_id`) REFERENCES `webhook_event`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `webhookEventSubject_subjectId_subjectType_createdAt_idx` ON `webhook_event_subject` (`subject_id`,`subject_type`,`created_at`);--> statement-breakpoint
CREATE INDEX `webhookEventSubject_eventId_idx` ON `webhook_event_subject` (`event_id`);