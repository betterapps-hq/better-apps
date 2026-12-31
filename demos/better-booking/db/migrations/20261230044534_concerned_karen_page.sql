CREATE TABLE `demo_seed` (
	`id` text PRIMARY KEY NOT NULL,
	`started_at` integer NOT NULL,
	`alive_at` integer,
	`finished_at` integer
);
--> statement-breakpoint
CREATE TABLE `account` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`user_id` text NOT NULL,
	`access_token` text,
	`refresh_token` text,
	`id_token` text,
	`access_token_expires_at` integer,
	`refresh_token_expires_at` integer,
	`scope` text,
	`password` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `account_user_id_idx` ON `account` (`user_id`);--> statement-breakpoint
CREATE TABLE `invitation` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`email` text NOT NULL,
	`role` text,
	`status` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`inviter_id` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`inviter_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `invitation_organization_idx` ON `invitation` (`organization_id`);--> statement-breakpoint
CREATE TABLE `member` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `member_organization_user_idx` ON `member` (`organization_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `member_user_id_idx` ON `member` (`user_id`);--> statement-breakpoint
CREATE TABLE `organization` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	`logo` text,
	`metadata` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `organization_slug_unique` ON `organization` (`slug`);--> statement-breakpoint
CREATE TABLE `session` (
	`id` text PRIMARY KEY NOT NULL,
	`expires_at` integer NOT NULL,
	`token` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`ip_address` text,
	`user_agent` text,
	`user_id` text NOT NULL,
	`active_organization_id` text,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `session_token_unique` ON `session` (`token`);--> statement-breakpoint
CREATE INDEX `session_user_id_idx` ON `session` (`user_id`);--> statement-breakpoint
CREATE TABLE `user` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`email_verified` integer DEFAULT false NOT NULL,
	`image` text,
	`is_anonymous` integer DEFAULT false,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_email_unique` ON `user` (`email`);--> statement-breakpoint
CREATE TABLE `verification` (
	`id` text PRIMARY KEY NOT NULL,
	`identifier` text NOT NULL,
	`value` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `verification_identifier_idx` ON `verification` (`identifier`);--> statement-breakpoint
CREATE TABLE `btap_attachments_attachment` (
	`id` text PRIMARY KEY NOT NULL,
	`file_id` text NOT NULL,
	`org_id` text DEFAULT '' NOT NULL,
	`subject_type` text NOT NULL,
	`subject_id` text NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`slot` integer DEFAULT 0 NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`file_id`) REFERENCES `btap_attachments_file`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `btapAttachmentsAttachment_subjectType_subjectId_o_ac0db685_uidx` ON `btap_attachments_attachment` (`subject_type`,`subject_id`,`org_id`,`file_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `btapAttachmentsAttachment_subjectType_subjectId_orgId_slot_uidx` ON `btap_attachments_attachment` (`subject_type`,`subject_id`,`org_id`,`slot`);--> statement-breakpoint
CREATE INDEX `btapAttachmentsAttachment_fileId_idx` ON `btap_attachments_attachment` (`file_id`);--> statement-breakpoint
CREATE INDEX `btapAttachmentsAttachment_createdBy_idx` ON `btap_attachments_attachment` (`created_by`);--> statement-breakpoint
CREATE TABLE `btap_attachments_file` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text DEFAULT '' NOT NULL,
	`owner` text,
	`created_by` text NOT NULL,
	`name` text NOT NULL,
	`content_type` text NOT NULL,
	`size` integer NOT NULL,
	`storage_key` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`subject_type` text,
	`target` text,
	`upload_token_hash` text,
	`expires_at` integer,
	`upload_closes_at` integer NOT NULL,
	`etag` text,
	`created_at` integer NOT NULL,
	`uploaded_at` integer
);
--> statement-breakpoint
CREATE INDEX `btapAttachmentsFile_owner_createdAt_idx` ON `btap_attachments_file` (`owner`,`created_at`);--> statement-breakpoint
CREATE INDEX `btapAttachmentsFile_createdBy_status_idx` ON `btap_attachments_file` (`created_by`,`status`);--> statement-breakpoint
CREATE INDEX `btapAttachmentsFile_status_expiresAt_idx` ON `btap_attachments_file` (`status`,`expires_at`);--> statement-breakpoint
CREATE INDEX `btapAttachmentsFile_status_uploadClosesAt_idx` ON `btap_attachments_file` (`status`,`upload_closes_at`);--> statement-breakpoint
CREATE TABLE `btap_attachments_move` (
	`id` text PRIMARY KEY NOT NULL,
	`to_org_id` text DEFAULT '' NOT NULL,
	`deleted` integer DEFAULT false NOT NULL,
	`claim` text NOT NULL,
	`held_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `btapAttachmentsMove_heldAt_idx` ON `btap_attachments_move` (`held_at`);--> statement-breakpoint
CREATE TABLE `btap_attachments_removal` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `btapAttachmentsRemoval_createdAt_idx` ON `btap_attachments_removal` (`created_at`);--> statement-breakpoint
CREATE TABLE `btap_domains_domain` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text DEFAULT '' NOT NULL,
	`hostname` text NOT NULL,
	`slot` integer NOT NULL,
	`kind_slot` integer NOT NULL,
	`claimed_hostname` text,
	`ownership_token` text,
	`kind` text NOT NULL,
	`status` text NOT NULL,
	`certificate` text NOT NULL,
	`records` text,
	`provider_id` text,
	`releasing_at` integer,
	`primary_of` text,
	`error` text,
	`attempts` integer DEFAULT 0 NOT NULL,
	`check_token` text,
	`checking_since` integer,
	`next_check_at` integer,
	`last_checked_at` integer,
	`verified_at` integer,
	`created_at` integer NOT NULL,
	`created_by` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `btap_domains_domain_claimed_hostname_unique` ON `btap_domains_domain` (`claimed_hostname`);--> statement-breakpoint
CREATE UNIQUE INDEX `btap_domains_domain_primary_of_unique` ON `btap_domains_domain` (`primary_of`);--> statement-breakpoint
CREATE INDEX `btapDomainsDomain_orgId_createdAt_idx` ON `btap_domains_domain` (`org_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `btapDomainsDomain_orgId_hostname_uidx` ON `btap_domains_domain` (`org_id`,`hostname`);--> statement-breakpoint
CREATE UNIQUE INDEX `btapDomainsDomain_orgId_slot_uidx` ON `btap_domains_domain` (`org_id`,`slot`);--> statement-breakpoint
CREATE UNIQUE INDEX `btapDomainsDomain_orgId_kind_kindSlot_uidx` ON `btap_domains_domain` (`org_id`,`kind`,`kind_slot`);--> statement-breakpoint
CREATE TABLE `btap_event` (
	`id` text PRIMARY KEY NOT NULL,
	`feature` text NOT NULL,
	`type` text NOT NULL,
	`data` text,
	`actor` text,
	`author` text,
	`silent` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`available_at` integer NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`last_error` text
);
--> statement-breakpoint
CREATE INDEX `btapEvent_availableAt_idx` ON `btap_event` (`available_at`);--> statement-breakpoint
CREATE TABLE `btap_locations_location` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`name` text NOT NULL,
	`address` text NOT NULL,
	`directions` text NOT NULL,
	`schedule_id` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `btapLocationsLocation_orgId_idx` ON `btap_locations_location` (`org_id`);--> statement-breakpoint
CREATE TABLE `btap_locations_room` (
	`id` text PRIMARY KEY NOT NULL,
	`location_id` text NOT NULL,
	`name` text NOT NULL,
	`people` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`location_id`) REFERENCES `btap_locations_location`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `btapLocationsRoom_locationId_idx` ON `btap_locations_room` (`location_id`);--> statement-breakpoint
CREATE TABLE `btap_scheduling_booking` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`idempotency_key` text,
	`user_id` text,
	`name` text,
	`email` text,
	`time_zone` text,
	`is_invited` integer NOT NULL,
	`additional_fields` text,
	`series_id` text,
	`status` text,
	`wait_number` integer,
	`request_id` text,
	`answer_by` integer,
	`reason` text,
	`ended_by` text,
	`ended_by_id` text,
	`last_number` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`series_id`) REFERENCES `btap_scheduling_event_series`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `btap_scheduling_booking_key_unique` ON `btap_scheduling_booking` (`key`);--> statement-breakpoint
CREATE UNIQUE INDEX `btap_scheduling_booking_idempotency_key_unique` ON `btap_scheduling_booking` (`idempotency_key`);--> statement-breakpoint
CREATE INDEX `btapSchedulingBooking_userId_idx` ON `btap_scheduling_booking` (`user_id`);--> statement-breakpoint
CREATE INDEX `btapSchedulingBooking_email_idx` ON `btap_scheduling_booking` (`email`);--> statement-breakpoint
CREATE INDEX `btapSchedulingBooking_seriesId_status_waitNumber_answerBy_idx` ON `btap_scheduling_booking` (`series_id`,`status`,`wait_number`,`answer_by`);--> statement-breakpoint
CREATE TABLE `btap_scheduling_event` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`event_type_id` text,
	`series_id` text,
	`position` integer,
	`original_start_time` integer,
	`status` text NOT NULL,
	`title` text NOT NULL,
	`description` text,
	`start_time` integer NOT NULL,
	`end_time` integer NOT NULL,
	`time_zone` text NOT NULL,
	`settings` text NOT NULL,
	`metadata` text,
	`created_by` text,
	`reason` text,
	`ended_by` text,
	`ended_by_id` text,
	`changed_alone` text NOT NULL,
	`next_due_at` integer,
	`last_number` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`event_type_id`) REFERENCES `btap_scheduling_event_type`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`series_id`) REFERENCES `btap_scheduling_event_series`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `btapSchedulingEvent_orgId_startTime_idx` ON `btap_scheduling_event` (`org_id`,`start_time`);--> statement-breakpoint
CREATE INDEX `btapSchedulingEvent_eventTypeId_startTime_idx` ON `btap_scheduling_event` (`event_type_id`,`start_time`);--> statement-breakpoint
CREATE INDEX `btapSchedulingEvent_seriesId_startTime_idx` ON `btap_scheduling_event` (`series_id`,`start_time`);--> statement-breakpoint
CREATE UNIQUE INDEX `btapSchedulingEvent_seriesId_position_uidx` ON `btap_scheduling_event` (`series_id`,`position`);--> statement-breakpoint
CREATE TABLE `btap_scheduling_event_attendee` (
	`id` text PRIMARY KEY NOT NULL,
	`event_id` text,
	`booking_id` text,
	`org_id` text NOT NULL,
	`start_time` integer NOT NULL,
	`event_type_id` text,
	`role` text NOT NULL,
	`status` text NOT NULL,
	`wait_number` integer,
	`user_id` text,
	`email` text,
	`answer` text,
	`comment` text,
	`proposed_start_time` integer,
	`proposed_end_time` integer,
	`answered_at` integer,
	`request_id` text,
	`answer_by` integer,
	`reason` text,
	`ended_by` text,
	`ended_by_id` text,
	`attended` integer,
	`busy_from` integer,
	`busy_to` integer,
	`busy_number` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`event_id`) REFERENCES `btap_scheduling_event`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`booking_id`) REFERENCES `btap_scheduling_booking`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `btapSchedulingEventAttendee_eventId_role_status_wa_29f1cb5d_idx` ON `btap_scheduling_event_attendee` (`event_id`,`role`,`status`,`wait_number`,`answer_by`);--> statement-breakpoint
CREATE INDEX `btapSchedulingEventAttendee_userId_startTime_idx` ON `btap_scheduling_event_attendee` (`user_id`,`start_time`);--> statement-breakpoint
CREATE INDEX `btapSchedulingEventAttendee_email_startTime_idx` ON `btap_scheduling_event_attendee` (`email`,`start_time`);--> statement-breakpoint
CREATE INDEX `btapSchedulingEventAttendee_orgId_startTime_bookingId_idx` ON `btap_scheduling_event_attendee` (`org_id`,`start_time`,`booking_id`);--> statement-breakpoint
CREATE INDEX `btapSchedulingEventAttendee_orgId_status_startTime_idx` ON `btap_scheduling_event_attendee` (`org_id`,`status`,`start_time`);--> statement-breakpoint
CREATE INDEX `btapSchedulingEventAttendee_bookingId_startTime_idx` ON `btap_scheduling_event_attendee` (`booking_id`,`start_time`);--> statement-breakpoint
CREATE INDEX `btapSchedulingEventAttendee_eventTypeId_startTime_idx` ON `btap_scheduling_event_attendee` (`event_type_id`,`start_time`);--> statement-breakpoint
CREATE INDEX `btapSchedulingEventAttendee_eventTypeId_userId_createdAt_idx` ON `btap_scheduling_event_attendee` (`event_type_id`,`user_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `btapSchedulingEventAttendee_userId_busyNumber_uidx` ON `btap_scheduling_event_attendee` (`user_id`,`busy_number`);--> statement-breakpoint
CREATE TABLE `btap_scheduling_event_log` (
	`id` text PRIMARY KEY NOT NULL,
	`event_type_id` text,
	`event_id` text,
	`series_id` text,
	`booking_id` text,
	`log_key` text NOT NULL,
	`changed_by` text NOT NULL,
	`user_id` text,
	`type` text NOT NULL,
	`details` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`event_type_id`) REFERENCES `btap_scheduling_event_type`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`event_id`) REFERENCES `btap_scheduling_event`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`series_id`) REFERENCES `btap_scheduling_event_series`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`booking_id`) REFERENCES `btap_scheduling_booking`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `btap_scheduling_event_log_log_key_unique` ON `btap_scheduling_event_log` (`log_key`);--> statement-breakpoint
CREATE INDEX `btapSchedulingEventLog_eventTypeId_idx` ON `btap_scheduling_event_log` (`event_type_id`);--> statement-breakpoint
CREATE INDEX `btapSchedulingEventLog_eventId_idx` ON `btap_scheduling_event_log` (`event_id`);--> statement-breakpoint
CREATE INDEX `btapSchedulingEventLog_seriesId_idx` ON `btap_scheduling_event_log` (`series_id`);--> statement-breakpoint
CREATE INDEX `btapSchedulingEventLog_bookingId_idx` ON `btap_scheduling_event_log` (`booking_id`);--> statement-breakpoint
CREATE INDEX `btapSchedulingEventLog_userId_idx` ON `btap_scheduling_event_log` (`user_id`);--> statement-breakpoint
CREATE TABLE `btap_scheduling_event_resource` (
	`id` text PRIMARY KEY NOT NULL,
	`event_id` text NOT NULL,
	`resource_id` text NOT NULL,
	FOREIGN KEY (`event_id`) REFERENCES `btap_scheduling_event`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`resource_id`) REFERENCES `btap_scheduling_resource`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `btapSchedulingEventResource_eventId_resourceId_uidx` ON `btap_scheduling_event_resource` (`event_id`,`resource_id`);--> statement-breakpoint
CREATE INDEX `btapSchedulingEventResource_resourceId_idx` ON `btap_scheduling_event_resource` (`resource_id`);--> statement-breakpoint
CREATE TABLE `btap_scheduling_event_series` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`event_type_id` text,
	`status` text NOT NULL,
	`title` text NOT NULL,
	`description` text,
	`start_time` text NOT NULL,
	`time_zone` text NOT NULL,
	`recurrence` text NOT NULL,
	`excluded_dates` text,
	`planned_until` text NOT NULL,
	`booked_as_whole` integer NOT NULL,
	`settings` text NOT NULL,
	`metadata` text,
	`created_by` text,
	`first_start_time` integer NOT NULL,
	`last_start_time` integer NOT NULL,
	`next_due_at` integer,
	`last_number` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`event_type_id`) REFERENCES `btap_scheduling_event_type`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `btapSchedulingEventSeries_orgId_lastStartTime_idx` ON `btap_scheduling_event_series` (`org_id`,`last_start_time`);--> statement-breakpoint
CREATE INDEX `btapSchedulingEventSeries_eventTypeId_idx` ON `btap_scheduling_event_series` (`event_type_id`);--> statement-breakpoint
CREATE TABLE `btap_scheduling_event_series_host` (
	`id` text PRIMARY KEY NOT NULL,
	`series_id` text NOT NULL,
	`user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`series_id`) REFERENCES `btap_scheduling_event_series`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `btapSchedulingEventSeriesHost_seriesId_userId_uidx` ON `btap_scheduling_event_series_host` (`series_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `btapSchedulingEventSeriesHost_userId_idx` ON `btap_scheduling_event_series_host` (`user_id`);--> statement-breakpoint
CREATE TABLE `btap_scheduling_event_series_resource` (
	`id` text PRIMARY KEY NOT NULL,
	`series_id` text NOT NULL,
	`resource_id` text NOT NULL,
	FOREIGN KEY (`series_id`) REFERENCES `btap_scheduling_event_series`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`resource_id`) REFERENCES `btap_scheduling_resource`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `btapSchedulingEventSeriesResource_seriesId_resourceId_uidx` ON `btap_scheduling_event_series_resource` (`series_id`,`resource_id`);--> statement-breakpoint
CREATE INDEX `btapSchedulingEventSeriesResource_resourceId_idx` ON `btap_scheduling_event_series_resource` (`resource_id`);--> statement-breakpoint
CREATE TABLE `btap_scheduling_event_type` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`title` text NOT NULL,
	`schedule_id` text,
	`settings` text NOT NULL,
	`metadata` text,
	`created_by` text,
	`archived_at` integer,
	`last_number` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`schedule_id`) REFERENCES `btap_scheduling_schedule`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX `btapSchedulingEventType_orgId_createdAt_idx` ON `btap_scheduling_event_type` (`org_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `btapSchedulingEventType_scheduleId_idx` ON `btap_scheduling_event_type` (`schedule_id`);--> statement-breakpoint
CREATE TABLE `btap_scheduling_event_type_host` (
	`id` text PRIMARY KEY NOT NULL,
	`event_type_id` text NOT NULL,
	`user_id` text NOT NULL,
	`schedule_id` text,
	`is_fixed` integer NOT NULL,
	`group` text,
	`last_turn_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`event_type_id`) REFERENCES `btap_scheduling_event_type`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`schedule_id`) REFERENCES `btap_scheduling_schedule`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `btapSchedulingEventTypeHost_eventTypeId_userId_uidx` ON `btap_scheduling_event_type_host` (`event_type_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `btapSchedulingEventTypeHost_userId_idx` ON `btap_scheduling_event_type_host` (`user_id`);--> statement-breakpoint
CREATE INDEX `btapSchedulingEventTypeHost_scheduleId_idx` ON `btap_scheduling_event_type_host` (`schedule_id`);--> statement-breakpoint
CREATE TABLE `btap_scheduling_event_type_resource` (
	`id` text PRIMARY KEY NOT NULL,
	`event_type_id` text NOT NULL,
	`resource_id` text NOT NULL,
	FOREIGN KEY (`event_type_id`) REFERENCES `btap_scheduling_event_type`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`resource_id`) REFERENCES `btap_scheduling_resource`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `btapSchedulingEventTypeResource_eventTypeId_resourceId_uidx` ON `btap_scheduling_event_type_resource` (`event_type_id`,`resource_id`);--> statement-breakpoint
CREATE INDEX `btapSchedulingEventTypeResource_resourceId_idx` ON `btap_scheduling_event_type_resource` (`resource_id`);--> statement-breakpoint
CREATE TABLE `btap_scheduling_resource` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`schedule_id` text,
	`last_number` integer NOT NULL,
	FOREIGN KEY (`schedule_id`) REFERENCES `btap_scheduling_schedule`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX `btapSchedulingResource_orgId_idx` ON `btap_scheduling_resource` (`org_id`);--> statement-breakpoint
CREATE INDEX `btapSchedulingResource_scheduleId_idx` ON `btap_scheduling_resource` (`schedule_id`);--> statement-breakpoint
CREATE TABLE `btap_scheduling_schedule` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text,
	`org_id` text,
	`name` text NOT NULL,
	`time_zone` text NOT NULL,
	`hours` text NOT NULL,
	`overrides` text NOT NULL,
	`max_per_day` integer,
	`default_key` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `btap_scheduling_schedule_default_key_unique` ON `btap_scheduling_schedule` (`default_key`);--> statement-breakpoint
CREATE INDEX `btapSchedulingSchedule_userId_idx` ON `btap_scheduling_schedule` (`user_id`);--> statement-breakpoint
CREATE INDEX `btapSchedulingSchedule_orgId_idx` ON `btap_scheduling_schedule` (`org_id`);--> statement-breakpoint
CREATE TABLE `btap_short_links_click` (
	`id` text PRIMARY KEY NOT NULL,
	`link_id` text NOT NULL,
	`clicked_at` integer NOT NULL,
	`host` text,
	`country` text,
	`referrer` text,
	`outcome` text DEFAULT 'opened' NOT NULL,
	`slot` integer NOT NULL,
	FOREIGN KEY (`link_id`) REFERENCES `btap_short_links_link`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `btapShortLinksClick_linkId_slot_idx` ON `btap_short_links_click` (`link_id`,`slot`);--> statement-breakpoint
CREATE TABLE `btap_short_links_link` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`scope` text DEFAULT '' NOT NULL,
	`owner` text NOT NULL,
	`org_id` text DEFAULT '' NOT NULL,
	`created_by` text NOT NULL,
	`url` text,
	`subject_type` text,
	`subject_id` text,
	`grants_view` integer DEFAULT false NOT NULL,
	`metadata` text,
	`for_email` text,
	`for_name` text,
	`sign_in` integer DEFAULT false NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`expires_at` integer,
	`expiry_token` text,
	`clicks` integer DEFAULT 0 NOT NULL,
	`last_clicked_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `btapShortLinksLink_code_scope_uidx` ON `btap_short_links_link` (`code`,`scope`);--> statement-breakpoint
CREATE INDEX `btapShortLinksLink_owner_orgId_createdAt_idx` ON `btap_short_links_link` (`owner`,`org_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `btapShortLinksLink_createdBy_orgId_createdAt_idx` ON `btap_short_links_link` (`created_by`,`org_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `btapShortLinksLink_orgId_createdAt_idx` ON `btap_short_links_link` (`org_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `btapShortLinksLink_subjectType_subjectId_createdAt_idx` ON `btap_short_links_link` (`subject_type`,`subject_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `btapShortLinksLink_forEmail_orgId_idx` ON `btap_short_links_link` (`for_email`,`org_id`);