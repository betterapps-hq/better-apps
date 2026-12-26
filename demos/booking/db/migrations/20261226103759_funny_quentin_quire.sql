-- void:allow-destructive
DROP INDEX `eventAttendee_orgId_startTime_idx`;--> statement-breakpoint
CREATE INDEX `eventAttendee_orgId_startTime_bookingId_idx` ON `event_attendee` (`org_id`,`start_time`,`booking_id`);