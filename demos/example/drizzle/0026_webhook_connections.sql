CREATE TABLE `webhook_connection` (
	`id` text PRIMARY KEY NOT NULL,
	`source` text NOT NULL,
	`org_id` text,
	`description` text,
	`last_received_at` integer,
	`last_refused_at` integer,
	`last_refusal` text,
	`limited_until` integer,
	`created_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`removed_at` integer
);
--> statement-breakpoint
CREATE INDEX `webhookConnection_orgId_createdAt_idx` ON `webhook_connection` (`org_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `webhookConnection_removedAt_idx` ON `webhook_connection` (`removed_at`);--> statement-breakpoint
DROP INDEX `webhookReceivedEvent_source_nextAttemptTime_idx`;--> statement-breakpoint
ALTER TABLE `webhook_received_event` ADD `connection_id` text REFERENCES webhook_connection(id) ON DELETE cascade;--> statement-breakpoint
CREATE INDEX `webhookReceivedEvent_source_nextAttemptTime_orgId_idx` ON `webhook_received_event` (`source`,`next_attempt_time`,`org_id`);--> statement-breakpoint
CREATE INDEX `webhookReceivedEvent_connectionId_createdAt_idx` ON `webhook_received_event` (`connection_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `webhookReceivedEvent_connectionId_status_createdAt_idx` ON `webhook_received_event` (`connection_id`,`status`,`created_at`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_webhook_secret` (
	`id` text PRIMARY KEY NOT NULL,
	`destination_id` text,
	`connection_id` text,
	`encrypted_secret` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer,
	FOREIGN KEY (`destination_id`) REFERENCES `webhook_destination`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`connection_id`) REFERENCES `webhook_connection`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_webhook_secret`("id", "destination_id", "connection_id", "encrypted_secret", "created_at", "expires_at") SELECT "id", "destination_id", NULL, "encrypted_secret", "created_at", "expires_at" FROM `webhook_secret`;--> statement-breakpoint
DROP TABLE `webhook_secret`;--> statement-breakpoint
ALTER TABLE `__new_webhook_secret` RENAME TO `webhook_secret`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `webhookSecret_destinationId_idx` ON `webhook_secret` (`destination_id`);--> statement-breakpoint
CREATE INDEX `webhookSecret_connectionId_idx` ON `webhook_secret` (`connection_id`);