CREATE TABLE `issue_events` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`type` text NOT NULL,
	`issue_id` text,
	`milestone_id` text,
	`data` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `issue_events_created_idx` ON `issue_events` (`created_at`);
