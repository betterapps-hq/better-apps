ALTER TABLE `webhook_destination` ADD `queue` text;--> statement-breakpoint
ALTER TABLE `webhook_destination` ADD `encrypted_credentials` text;--> statement-breakpoint
-- A queue has no address. SQLite can't make a column optional, and a new table in place of this one would take the
-- secrets and deliveries with it. So the addresses move to a new column instead.
ALTER TABLE `webhook_destination` ADD `optional_url` text;--> statement-breakpoint
UPDATE `webhook_destination` SET `optional_url` = `url`;--> statement-breakpoint
ALTER TABLE `webhook_destination` DROP COLUMN `url`;--> statement-breakpoint
ALTER TABLE `webhook_destination` RENAME COLUMN `optional_url` TO `url`;
