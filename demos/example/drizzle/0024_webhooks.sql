CREATE TABLE `webhook_attempt` (
	`id` text PRIMARY KEY NOT NULL,
	`delivery_id` text NOT NULL,
	`is_manual` integer DEFAULT false NOT NULL,
	`start_time` integer NOT NULL,
	`duration_ms` integer NOT NULL,
	`status_code` integer,
	`error` text,
	`response_body` text,
	FOREIGN KEY (`delivery_id`) REFERENCES `webhook_delivery`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `webhookAttempt_deliveryId_startTime_idx` ON `webhook_attempt` (`delivery_id`,`start_time`);--> statement-breakpoint
CREATE TABLE `webhook_delivery` (
	`id` text PRIMARY KEY NOT NULL,
	`event_id` text NOT NULL,
	`destination_id` text NOT NULL,
	`status` text NOT NULL,
	`attempt_count` integer DEFAULT 0 NOT NULL,
	`next_attempt_time` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`event_id`) REFERENCES `webhook_event`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`destination_id`) REFERENCES `webhook_destination`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `webhookDelivery_eventId_destinationId_uidx` ON `webhook_delivery` (`event_id`,`destination_id`);--> statement-breakpoint
CREATE INDEX `webhookDelivery_destinationId_nextAttemptTime_idx` ON `webhook_delivery` (`destination_id`,`next_attempt_time`);--> statement-breakpoint
CREATE INDEX `webhookDelivery_destinationId_createdAt_idx` ON `webhook_delivery` (`destination_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `webhookDelivery_destinationId_status_createdAt_idx` ON `webhook_delivery` (`destination_id`,`status`,`created_at`);--> statement-breakpoint
CREATE TABLE `webhook_destination` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text,
	`all_orgs` integer DEFAULT false NOT NULL,
	`url` text NOT NULL,
	`description` text,
	`metadata` text,
	`status` text NOT NULL,
	`status_reason` text,
	`failing_since` integer,
	`warned_at` integer,
	`next_send_time` integer,
	`created_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`removed_at` integer
);
--> statement-breakpoint
CREATE INDEX `webhookDestination_orgId_createdAt_idx` ON `webhook_destination` (`org_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `webhookDestination_nextSendTime_idx` ON `webhook_destination` (`next_send_time`);--> statement-breakpoint
CREATE TABLE `webhook_event` (
	`id` text PRIMARY KEY NOT NULL,
	`type` text NOT NULL,
	`org_id` text,
	`author` text,
	`data` text,
	`is_test` integer DEFAULT false NOT NULL,
	`timestamp` integer NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `webhookEvent_createdAt_idx` ON `webhook_event` (`created_at`);--> statement-breakpoint
CREATE INDEX `webhookEvent_orgId_idx` ON `webhook_event` (`org_id`);--> statement-breakpoint
CREATE TABLE `webhook_secret` (
	`id` text PRIMARY KEY NOT NULL,
	`destination_id` text NOT NULL,
	`encrypted_secret` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer,
	FOREIGN KEY (`destination_id`) REFERENCES `webhook_destination`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `webhookSecret_destinationId_idx` ON `webhook_secret` (`destination_id`);--> statement-breakpoint
CREATE TABLE `webhook_subscription` (
	`id` text PRIMARY KEY NOT NULL,
	`destination_id` text NOT NULL,
	`event_type` text NOT NULL,
	FOREIGN KEY (`destination_id`) REFERENCES `webhook_destination`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `webhookSubscription_destinationId_eventType_uidx` ON `webhook_subscription` (`destination_id`,`event_type`);