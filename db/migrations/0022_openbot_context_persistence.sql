CREATE TABLE `turn_deliveries` (
	`id` text PRIMARY KEY NOT NULL,
	`thread_id` text NOT NULL,
	`agent_id` text,
	`user_message_id` text NOT NULL,
	`payload` text NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`error` text,
	`created_at` integer NOT NULL,
	`started_at` integer,
	`finished_at` integer,
	FOREIGN KEY (`thread_id`) REFERENCES `threads`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`agent_id`) REFERENCES `agents`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `turn_deliveries_thread_status_idx` ON `turn_deliveries` (`thread_id`,`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `turn_deliveries_status_idx` ON `turn_deliveries` (`status`,`created_at`);--> statement-breakpoint
ALTER TABLE `memories` ADD `tier` text DEFAULT 'essential' NOT NULL;--> statement-breakpoint
CREATE INDEX `memories_tier_idx` ON `memories` (`agent_id`,`tier`,`created_at`);--> statement-breakpoint
ALTER TABLE `threads` ADD `external_session_harness` text;