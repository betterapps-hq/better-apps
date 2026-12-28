CREATE TABLE `webhook_received_event` (
	`id` text PRIMARY KEY NOT NULL,
	`source` text NOT NULL,
	`external_id` text NOT NULL,
	`type` text NOT NULL,
	`org_id` text,
	`payload` text,
	`headers` text NOT NULL,
	`status` text NOT NULL,
	`attempt_count` integer DEFAULT 0 NOT NULL,
	`next_attempt_time` integer,
	`error` text,
	`created_at` integer NOT NULL,
	`handled_at` integer
);
--> statement-breakpoint
CREATE INDEX `webhookReceivedEvent_source_nextAttemptTime_idx` ON `webhook_received_event` (`source`,`next_attempt_time`);--> statement-breakpoint
CREATE INDEX `webhookReceivedEvent_source_createdAt_idx` ON `webhook_received_event` (`source`,`created_at`);--> statement-breakpoint
CREATE INDEX `webhookReceivedEvent_source_status_createdAt_idx` ON `webhook_received_event` (`source`,`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `webhookReceivedEvent_createdAt_idx` ON `webhook_received_event` (`created_at`);--> statement-breakpoint
CREATE INDEX `webhookReceivedEvent_orgId_idx` ON `webhook_received_event` (`org_id`);