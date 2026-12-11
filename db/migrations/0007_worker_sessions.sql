ALTER TABLE `threads` ADD COLUMN `external_session_id` text;--> statement-breakpoint
CREATE TABLE `worker_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`agent_id` text NOT NULL,
	`thread_id` text NOT NULL,
	`issue_id` text,
	`title` text NOT NULL,
	`role` text DEFAULT 'engineer' NOT NULL,
	`harness` text DEFAULT 'claude' NOT NULL,
	`external_session_id` text,
	`status` text DEFAULT 'working' NOT NULL,
	`summary` text,
	`cwd` text,
	`started_at` integer NOT NULL,
	`finished_at` integer,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`agent_id`) REFERENCES `agents`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`thread_id`) REFERENCES `threads`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`issue_id`) REFERENCES `issues`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `worker_sessions_agent_idx` ON `worker_sessions` (`agent_id`);--> statement-breakpoint
CREATE INDEX `worker_sessions_issue_idx` ON `worker_sessions` (`issue_id`);--> statement-breakpoint
CREATE INDEX `worker_sessions_status_idx` ON `worker_sessions` (`status`);
