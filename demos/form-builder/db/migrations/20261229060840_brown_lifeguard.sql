CREATE TABLE `form_event` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`form_id` text NOT NULL,
	`response_id` text,
	`number` integer,
	`title` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `form_event_org_idx` ON `form_event` (`org_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `form_event_response_idx` ON `form_event` (`response_id`,`created_at`);--> statement-breakpoint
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
	`url` text,
	`queue` text,
	`encrypted_credentials` text,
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
CREATE TABLE `webhook_received_event` (
	`id` text PRIMARY KEY NOT NULL,
	`source` text NOT NULL,
	`connection_id` text,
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
	`handled_at` integer,
	FOREIGN KEY (`connection_id`) REFERENCES `webhook_connection`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `webhookReceivedEvent_source_nextAttemptTime_orgId_idx` ON `webhook_received_event` (`source`,`next_attempt_time`,`org_id`);--> statement-breakpoint
CREATE INDEX `webhookReceivedEvent_source_createdAt_idx` ON `webhook_received_event` (`source`,`created_at`);--> statement-breakpoint
CREATE INDEX `webhookReceivedEvent_source_status_createdAt_idx` ON `webhook_received_event` (`source`,`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `webhookReceivedEvent_connectionId_createdAt_idx` ON `webhook_received_event` (`connection_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `webhookReceivedEvent_connectionId_status_createdAt_idx` ON `webhook_received_event` (`connection_id`,`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `webhookReceivedEvent_createdAt_idx` ON `webhook_received_event` (`created_at`);--> statement-breakpoint
CREATE INDEX `webhookReceivedEvent_orgId_idx` ON `webhook_received_event` (`org_id`);--> statement-breakpoint
CREATE TABLE `webhook_secret` (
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
CREATE INDEX `webhookSecret_destinationId_idx` ON `webhook_secret` (`destination_id`);--> statement-breakpoint
CREATE INDEX `webhookSecret_connectionId_idx` ON `webhook_secret` (`connection_id`);--> statement-breakpoint
CREATE TABLE `webhook_subscription` (
	`id` text PRIMARY KEY NOT NULL,
	`destination_id` text NOT NULL,
	`event_type` text NOT NULL,
	FOREIGN KEY (`destination_id`) REFERENCES `webhook_destination`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `webhookSubscription_destinationId_eventType_uidx` ON `webhook_subscription` (`destination_id`,`event_type`);