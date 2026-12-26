-- void:allow-destructive
ALTER TABLE `event_series` RENAME COLUMN "data" TO "metadata";--> statement-breakpoint
ALTER TABLE `event_type` RENAME COLUMN "data" TO "metadata";--> statement-breakpoint
ALTER TABLE `scheduled_event` RENAME COLUMN "data" TO "metadata";